import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { matcher } from './glob.js';
import { connect } from './transport.js';

export const MANIFEST = '.hostdeploy.json';

/** Never deleted from the server, even with --delete (still uploaded if present locally). */
const PROTECTED = ['.well-known/', '.htaccess', '.user.ini', 'cgi-bin/', MANIFEST];

const rjoin = (root, rel) => path.posix.join(root, rel);

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

async function walkLocal(root, isExcluded) {
  const files = new Map();
  async function walk(dir) {
    for (const ent of await readdir(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const st = ent.isSymbolicLink() ? await stat(abs) : ent;
      if (st.isDirectory()) await walk(abs);
      else if (st.isFile() && !isExcluded(rel) && rel !== MANIFEST) {
        files.set(rel, { abs, size: (await stat(abs)).size, hash: await sha256(abs) });
      }
    }
  }
  await walk(root);
  return files;
}

async function walkRemote(conn, root) {
  const files = new Map();
  const dirs = new Set();
  async function walk(rel) {
    let entries;
    try {
      entries = await conn.list(rel ? rjoin(root, rel) : root);
    } catch (err) {
      if (!rel) return; // remote root doesn't exist yet: nothing there
      throw err;
    }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDir) {
        dirs.add(child);
        await walk(child);
      } else files.set(child, e.size);
    }
  }
  await walk('');
  return { files, dirs };
}

/** Runs tasks over `n` parallel connections, reconnecting and retrying failed ones. */
async function runPool(cfg, tasks, n, fn) {
  let next = 0;
  let failure = null;
  let opened = 0;
  async function worker() {
    let conn;
    try {
      conn = await connect(cfg);
      opened++;
    } catch {
      return; // server refused an extra connection: the other workers carry on
    }
    try {
      while (next < tasks.length && !failure) {
        const task = tasks[next++];
        for (let attempt = 1; ; attempt++) {
          try {
            await fn(conn, task);
            break;
          } catch (err) {
            if (attempt >= 3) throw err;
            await conn.close().catch(() => {});
            conn = await connect(cfg);
          }
        }
      }
    } catch (err) {
      failure ??= err;
    } finally {
      await conn.close().catch(() => {});
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  if (failure) throw failure;
  if (tasks.length && !opened) throw new Error('Could not open any upload connection.');
}

export async function deploy(cfg, log) {
  const localRoot = path.resolve(cfg.localDir);
  if (!existsSync(localRoot) || !statSync(localRoot).isDirectory()) {
    throw new Error(`Local folder not found: ${cfg.localDir}\n  Build your site first, or pass the right folder: hostdeploy <dir>`);
  }
  if (cfg.delete && cfg.remote === '/') {
    throw new Error('Refusing to use --delete on the server root "/". Set FTP_DIR (e.g. /public_html).');
  }

  const isExcluded = matcher(cfg.exclude);
  const isProtected = matcher(PROTECTED);

  log.step(`Hashing ${cfg.localDir}/ ...`);
  const local = await walkLocal(localRoot, isExcluded);
  if (!local.size) throw new Error(`${cfg.localDir}/ is empty. Did the build run?`);

  log.step(`Connecting to ${cfg.host}:${cfg.port} (${cfg.protocol.toUpperCase()}) ...`);
  let main = await connect(cfg);
  if (main.protocol === 'ftp' && !main.secure) {
    log.warn('Server does not support FTPS: connected with plain FTP (password sent unencrypted). Use --require-tls to forbid this.');
  }

  try {
    log.step(`Reading ${cfg.remote} ...`);
    const remote = await walkRemote(main, cfg.remote);
    let manifest = {};
    try {
      const buf = await main.read(rjoin(cfg.remote, MANIFEST));
      if (buf) manifest = JSON.parse(buf.toString('utf8')).files ?? {};
    } catch {
      manifest = {};
    }

    const uploads = [...local]
      .filter(([rel, f]) => cfg.force || remote.files.get(rel) !== f.size || manifest[rel] !== f.hash)
      // Assets first, HTML last: pages never point at files that aren't there yet.
      .sort(([a], [b]) => Number(a.endsWith('.html')) - Number(b.endsWith('.html')) || a.localeCompare(b));

    const deletes = cfg.delete
      ? [...remote.files.keys()].filter((rel) => !local.has(rel) && !isProtected(rel) && !isExcluded(rel)).sort()
      : [];

    const unchanged = local.size - uploads.length;
    for (const [rel] of uploads) log.item('+', rel);
    for (const rel of deletes) log.item('-', rel);
    log.info(`${uploads.length} to upload, ${deletes.length} to delete, ${unchanged} unchanged.`);

    if (cfg.dryRun) {
      log.done('Dry run: nothing was changed on the server.');
      return { uploads: uploads.length, deletes: deletes.length, unchanged, dryRun: true };
    }

    if (uploads.length) {
      const needed = new Set();
      for (const [rel] of uploads) {
        for (let d = path.posix.dirname(rel); d !== '.'; d = path.posix.dirname(d)) needed.add(d);
      }
      await main.mkdir(cfg.remote);
      for (const d of [...needed].filter((d) => !remote.dirs.has(d)).sort((a, b) => a.length - b.length)) {
        await main.mkdir(rjoin(cfg.remote, d));
      }

      let done = 0;
      await runPool(cfg, uploads, cfg.parallel, async (conn, [rel, f]) => {
        await conn.upload(f.abs, rjoin(cfg.remote, rel));
        log.progress(++done, uploads.length, rel);
      });
    }

    // The main connection may have idled out during a long upload.
    await main.close().catch(() => {});
    main = await connect(cfg);

    const files = Object.fromEntries([...local].map(([rel, f]) => [rel, f.hash]));
    const body = JSON.stringify({ tool: 'hostdeploy', updated: new Date().toISOString(), files }, null, 1);
    await main.write(rjoin(cfg.remote, MANIFEST), Buffer.from(body));

    if (deletes.length) {
      for (const rel of deletes) await main.remove(rjoin(cfg.remote, rel));
      const localDirs = new Set();
      for (const rel of local.keys()) {
        for (let d = path.posix.dirname(rel); d !== '.'; d = path.posix.dirname(d)) localDirs.add(d);
      }
      const stale = [...remote.dirs]
        .filter((d) => !localDirs.has(d) && !isProtected(d + '/x') && !isExcluded(d + '/x'))
        .sort((a, b) => b.length - a.length);
      for (const d of stale) await main.rmdirEmpty(rjoin(cfg.remote, d)).catch(() => {}); // keep non-empty ones
    }

    return { uploads: uploads.length, deletes: deletes.length, unchanged, dryRun: false };
  } finally {
    await main.close().catch(() => {});
  }
}
