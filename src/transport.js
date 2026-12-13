import { Client } from 'basic-ftp';
import { Readable, Writable } from 'node:stream';

/**
 * Common interface over FTP(S) and SFTP. All paths are absolute remote paths.
 * One connection handles one operation at a time; open several for parallelism.
 */
export function connect(cfg) {
  return cfg.protocol === 'sftp' ? connectSftp(cfg) : connectFtp(cfg);
}

async function connectFtp(cfg) {
  const opts = { host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password };
  // Try explicit TLS first (Hostinger supports it); fall back to plain FTP unless told not to.
  const tls = new Client(30_000);
  try {
    await tls.access({ ...opts, secure: true, secureOptions: { rejectUnauthorized: cfg.strictTls } });
    return wrapFtp(tls, true);
  } catch (err) {
    tls.close();
    if (cfg.requireTls || err.code === 530) throw err;
  }
  const plain = new Client(30_000);
  try {
    await plain.access({ ...opts, secure: false });
  } catch (err) {
    plain.close();
    throw err;
  }
  return wrapFtp(plain, false);
}

function wrapFtp(c, secure) {
  return {
    protocol: 'ftp',
    secure,
    async list(dir) {
      return (await c.list(dir))
        .filter((f) => f.name !== '.' && f.name !== '..')
        .map((f) => ({ name: f.name, isDir: f.isDirectory, size: f.size }));
    },
    async mkdir(dir) {
      await c.ensureDir(dir);
    },
    async upload(local, remote) {
      await c.uploadFrom(local, remote);
    },
    async read(remote) {
      const chunks = [];
      const sink = new Writable({ write(chunk, _enc, cb) { chunks.push(chunk); cb(); } });
      try {
        await c.downloadTo(sink, remote);
      } catch (err) {
        if (err.code === 550) return null; // not found
        throw err;
      }
      return Buffer.concat(chunks);
    },
    async write(remote, buf) {
      await c.uploadFrom(Readable.from(buf), remote);
    },
    async remove(remote) {
      await c.remove(remote);
    },
    async rmdirEmpty(dir) {
      await c.removeEmptyDir(dir);
    },
    async close() {
      c.close();
    },
  };
}

async function connectSftp(cfg) {
  const { default: SftpClient } = await import('ssh2-sftp-client');
  const s = new SftpClient();
  await s.connect({
    host: cfg.host,
    port: cfg.port,
    username: cfg.user,
    password: cfg.password,
    readyTimeout: 30_000,
  });
  return {
    protocol: 'sftp',
    secure: true,
    async list(dir) {
      return (await s.list(dir)).map((f) => ({ name: f.name, isDir: f.type === 'd', size: f.size }));
    },
    async mkdir(dir) {
      if (!(await s.exists(dir))) await s.mkdir(dir, true);
    },
    async upload(local, remote) {
      await s.fastPut(local, remote);
    },
    async read(remote) {
      if (!(await s.exists(remote))) return null;
      return s.get(remote);
    },
    async write(remote, buf) {
      await s.put(buf, remote);
    },
    async remove(remote) {
      await s.delete(remote);
    },
    async rmdirEmpty(dir) {
      await s.rmdir(dir, false);
    },
    async close() {
      await s.end();
    },
  };
}
