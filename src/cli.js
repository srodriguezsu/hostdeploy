import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { deploy } from './deploy.js';
import { loadConfig } from './env.js';
import { init } from './init.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `hostdeploy ${pkg.version}
Deploy a static site folder to Hostinger (or any FTP/SFTP host).

Usage
  hostdeploy [dir] [options]     upload dir (default: dist) to the server
  hostdeploy init                create .env and add it to .gitignore

Options
  -n, --dry-run          show what would change, change nothing
  -d, --delete           delete server files that no longer exist locally
                         (.well-known, .htaccess, .user.ini, cgi-bin are kept)
  -r, --remote <path>    server folder (default: FTP_DIR or /public_html)
      --sftp             use SFTP instead of FTP (Hostinger: port 65002)
  -p, --port <n>         port (default 21 for FTP, 22 for SFTP)
  -x, --exclude <glob>   skip matching files; repeatable (e.g. -x "*.map")
  -j, --parallel <n>     parallel uploads, 1-10 (default 4)
  -f, --force            upload everything, even unchanged files
  -e, --env <file>       read settings from this file (default .env)
      --require-tls      never fall back to unencrypted FTP
      --strict-tls       also verify the FTPS certificate
  -h, --help             show this help
  -v, --version          show version

Settings (from .env or environment variables)
  FTP_HOST, FTP_USER, FTP_PASS   required
  FTP_DIR, FTP_PORT, FTP_PROTOCOL (ftp|sftp), FTP_LOCAL_DIR, FTP_PARALLEL

Docs: ${pkg.homepage ?? 'https://www.npmjs.com/package/hostdeploy'}`;

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const color = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = color(2), green = color(32), red = color(31), yellow = color(33), cyan = color(36);

const log = {
  step: (m) => console.log(dim(m)),
  info: (m) => console.log(m),
  item: (sign, rel) => console.log(`  ${sign === '+' ? green('+') : red('-')} ${rel}`),
  progress: (i, n, rel) => console.log(`  ${cyan(`[${String(i).padStart(String(n).length)}/${n}]`)} ${rel}`),
  warn: (m) => console.warn(yellow(`! ${m}`)),
  done: (m) => console.log(green(`✓ ${m}`)),
};

function explain(err) {
  if (err.code === 530) return 'Login failed: check FTP_USER and FTP_PASS. (Hostinger usernames look like u123456789 or u123456789.yourdomain.com.)';
  if (err.code === 'ENOTFOUND') return `Host not found: ${err.hostname ?? 'check FTP_HOST'}.`;
  if (err.code === 'ECONNREFUSED') return 'Connection refused: check FTP_HOST and the port (FTP 21; Hostinger SFTP 65002).';
  if (err.code === 'ETIMEDOUT' || /timeout/i.test(err.message)) return `Connection timed out: ${err.message}`;
  if (/authentication/i.test(err.message)) return 'Login failed: check FTP_USER and FTP_PASS.';
  return err.message;
}

export async function main(argv) {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean', short: 'n' },
        delete: { type: 'boolean', short: 'd' },
        remote: { type: 'string', short: 'r' },
        sftp: { type: 'boolean' },
        port: { type: 'string', short: 'p' },
        exclude: { type: 'string', short: 'x', multiple: true },
        parallel: { type: 'string', short: 'j' },
        force: { type: 'boolean', short: 'f' },
        env: { type: 'string', short: 'e' },
        'require-tls': { type: 'boolean' },
        'strict-tls': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    console.error(red(`✖ ${err.message}`) + '\n  Run "hostdeploy --help" for usage.');
    return 2;
  }
  const { values, positionals } = args;

  if (values.help) return console.log(HELP), 0;
  if (values.version) return console.log(pkg.version), 0;
  if (positionals[0] === 'init') return init(log), 0;
  if (positionals.length > 1) {
    console.error(red('✖ Expected at most one folder.') + '\n  Run "hostdeploy --help" for usage.');
    return 2;
  }

  try {
    const cfg = loadConfig({ ...values, dir: positionals[0] });
    const started = Date.now();
    const r = await deploy(cfg, log);
    if (!r.dryRun) {
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      log.done(`Deployed to ${cfg.host}:${cfg.remote} in ${secs}s.`);
      if (r.uploads || r.deletes) {
        log.step('Hostinger CDN on? Purge its cache in hPanel (Performance -> CDN) to see changes right away.');
      }
    }
    return 0;
  } catch (err) {
    console.error(red(`✖ ${explain(err)}`));
    if (process.env.DEBUG) console.error(err);
    return 1;
  }
}
