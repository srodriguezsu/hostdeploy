import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const TEMPLATE = `# hostdeploy settings. Keep this file out of git (it holds your password).
# Hostinger: hPanel -> Websites -> Manage -> Files -> FTP Accounts
FTP_HOST=
FTP_USER=
FTP_PASS=

# Folder on the server. Main domain: /public_html
# Other domains on the same plan: /domains/example.com/public_html
FTP_DIR=/public_html

# Local build folder (default: dist)
# FTP_LOCAL_DIR=dist

# Use SFTP instead of FTP (Hostinger: plans with SSH access, port 65002)
# FTP_PROTOCOL=sftp
# FTP_PORT=65002
`;

export function init(log) {
  if (existsSync('.env') && /^\s*FTP_HOST\s*=/m.test(readFileSync('.env', 'utf8'))) {
    log.info('.env already has FTP settings: left untouched.');
  } else if (existsSync('.env')) {
    appendFileSync('.env', '\n' + TEMPLATE);
    log.done('Added FTP settings to .env');
  } else {
    writeFileSync('.env', TEMPLATE);
    log.done('Created .env');
  }

  const gi = existsSync('.gitignore') ? readFileSync('.gitignore', 'utf8') : '';
  if (!/^\/?\.env\s*$/m.test(gi)) {
    appendFileSync('.gitignore', (gi && !gi.endsWith('\n') ? '\n' : '') + '.env\n');
    log.done('Added .env to .gitignore');
  }

  log.info(
    '\nNext steps:\n' +
    '  1. Fill in FTP_HOST, FTP_USER and FTP_PASS in .env\n' +
    '  2. Add a script to package.json, e.g.  "deploy": "npm run build && hostdeploy"\n' +
    '  3. Try it safely first:  npx hostdeploy --dry-run',
  );
}
