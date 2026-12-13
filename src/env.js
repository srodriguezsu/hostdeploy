import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Parses a .env file literally: no variable expansion, so passwords with
 * `$`, backticks or `#` survive. Trims whitespace and stray `\r` (common when
 * copying from hPanel) and strips one pair of matching quotes.
 */
export function parseEnv(text) {
  const out = {};
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    const quoted = val.match(/^"(.*)"$/s) || val.match(/^'(.*)'$/s);
    if (quoted) val = quoted[1];
    out[key] = val;
  }
  return out;
}

export function normalizeRemote(dir) {
  let d = path.posix.normalize('/' + dir.trim().replace(/\\/g, '/'));
  if (d.length > 1 && d.endsWith('/')) d = d.slice(0, -1);
  return d;
}

/** Builds the config. Precedence: CLI flags > environment variables > .env file. */
export function loadConfig(opts) {
  const envPath = opts.env ?? '.env';
  let file = {};
  if (existsSync(envPath)) file = parseEnv(readFileSync(envPath, 'utf8'));
  else if (opts.env) throw new Error(`Env file not found: ${opts.env}`);

  const get = (k) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : file[k]) || undefined;

  const protocol = opts.sftp ? 'sftp' : (get('FTP_PROTOCOL') || 'ftp').toLowerCase();
  if (protocol !== 'ftp' && protocol !== 'sftp') throw new Error(`FTP_PROTOCOL must be "ftp" or "sftp", got "${protocol}"`);

  const cfg = {
    host: get('FTP_HOST'),
    user: get('FTP_USER'),
    password: get('FTP_PASS') ?? get('FTP_PASSWORD'),
    protocol,
    port: Number(opts.port ?? get('FTP_PORT')) || (protocol === 'sftp' ? 22 : 21),
    remote: normalizeRemote(opts.remote ?? get('FTP_DIR') ?? '/public_html'),
    localDir: opts.dir ?? get('FTP_LOCAL_DIR') ?? 'dist',
    parallel: Math.max(1, Math.min(10, Number(opts.parallel ?? get('FTP_PARALLEL')) || 4)),
    exclude: opts.exclude ?? [],
    dryRun: !!opts['dry-run'],
    delete: !!opts.delete,
    force: !!opts.force,
    strictTls: !!opts['strict-tls'],
    requireTls: !!opts['require-tls'] || !!opts['strict-tls'],
  };

  const missing = [['FTP_HOST', cfg.host], ['FTP_USER', cfg.user], ['FTP_PASS', cfg.password]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    throw new Error(
      `Missing ${missing.join(', ')}.\n` +
      `  Put them in ${envPath} (run "npx hostdeploy init" to create one) or set them as environment variables.`,
    );
  }
  return cfg;
}
