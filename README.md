# hostdeploy

Deploy a static site to **Hostinger** (or any FTP/SFTP host) with one command.

```bash
npx hostdeploy
```

Works with anything that builds into a folder of static files: Astro, Vite, React, Vue, Svelte, Next.js (`output: 'export'`), Hugo, Eleventy, plain HTML…

- **Only uploads what changed.** Files are compared by content hash, so a 2-minute upload becomes a few seconds.
- **Safe by default.** `--dry-run` shows the plan first. Nothing on the server is deleted unless you ask for it, and even then `.well-known/`, `.htaccess`, `.user.ini` and `cgi-bin/` are never touched.
- **No broken pages mid-deploy.** Assets go up first, HTML last.
- **Encrypted when possible.** Uses FTPS (FTP over TLS) automatically, or SFTP if your plan has SSH.
- **Pure Node.js.** Works on Windows, macOS and Linux, nothing else to install.

> Not affiliated with or endorsed by Hostinger. It's just a tool that makes deploying there easier.

## Quick start

**1. Create the settings file** (in your project folder):

```bash
npx hostdeploy init
```

This creates a `.env` file and adds it to `.gitignore` so your password never ends up in git.

**2. Fill in your FTP details** in `.env`:

```ini
FTP_HOST=ftp.yourdomain.com
FTP_USER=u123456789
FTP_PASS=your-ftp-password
FTP_DIR=/public_html
```

**3. Build your site, then preview the deploy** (changes nothing):

```bash
npm run build
npx hostdeploy --dry-run
```

**4. Deploy for real:**

```bash
npx hostdeploy
```

### Add it to your project

```bash
npm install -D hostdeploy
```

```json
{
  "scripts": {
    "deploy": "npm run build && hostdeploy --delete"
  }
}
```

Now `npm run deploy` builds and publishes your site.

## Where to find your FTP details on Hostinger

Menu names may change a bit over time, but it goes roughly like this:

1. Log in to **hPanel** and open **Websites**, then **Manage** next to your site.
2. In the side menu, go to **Files → FTP Accounts**.
3. There you'll see:
   - **FTP IP / hostname** → `FTP_HOST` (e.g. `ftp.yourdomain.com` or an IP address)
   - **FTP username** → `FTP_USER` (looks like `u123456789` or `u123456789.yourdomain.com`)
   - **FTP password**: if you don't know it, use **Change FTP password** on the same page → `FTP_PASS`
4. **`FTP_DIR`**:
   - Main domain of your plan: `/public_html`
   - Additional domains on the same plan: `/domains/yourdomain.com/public_html`
   - An extra FTP account whose home is already the site folder: that folder is `/` for it. Deploying there works, but `--delete` refuses to run on `/` for safety, so the main account with the full path is the better choice.

### Using SFTP (recommended if available)

Plans with SSH access (look for **Advanced → SSH Access** in hPanel) can use SFTP, which is fully encrypted:

```ini
FTP_PROTOCOL=sftp
FTP_HOST=123.45.67.89   # the SSH IP shown in hPanel
FTP_PORT=65002          # Hostinger's SSH port
FTP_USER=u123456789
FTP_PASS=your-ssh-password
```

## Options

```
hostdeploy [dir] [options]     upload dir (default: dist) to the server
hostdeploy init                create .env and add it to .gitignore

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
```

The build folder can be passed as an argument (`hostdeploy build`, `hostdeploy out`) or set with `FTP_LOCAL_DIR`.

### Settings

Read from `.env`. Real environment variables take priority, which is handy for CI.

| Variable        | Required | Default                    |
| --------------- | -------- | -------------------------- |
| `FTP_HOST`      | yes      |                            |
| `FTP_USER`      | yes      |                            |
| `FTP_PASS`      | yes      |                            |
| `FTP_DIR`       |          | `/public_html`             |
| `FTP_PROTOCOL`  |          | `ftp` (or `sftp`)          |
| `FTP_PORT`      |          | `21` for FTP, `22` for SFTP |
| `FTP_LOCAL_DIR` |          | `dist`                     |
| `FTP_PARALLEL`  |          | `4`                        |

Values in `.env` are read literally: passwords with `$`, `#` or quotes work as-is. You can wrap a value in quotes, but you don't have to.

## Deploy from GitHub Actions

Add `FTP_HOST`, `FTP_USER` and `FTP_PASS` as repository secrets, then:

```yaml
name: Deploy
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - run: npx hostdeploy --delete
        env:
          FTP_HOST: ${{ secrets.FTP_HOST }}
          FTP_USER: ${{ secrets.FTP_USER }}
          FTP_PASS: ${{ secrets.FTP_PASS }}
```

## How it works

1. Hashes every file in your build folder.
2. Lists the server folder and reads `.hostdeploy.json`, a small file hostdeploy leaves on the server with the hashes of the last deploy.
3. Uploads files that are new, changed size, or changed content, over several connections in parallel (assets first, HTML last).
4. Updates `.hostdeploy.json`.
5. With `--delete`: removes server files that are no longer in your build (except protected and excluded ones) and the empty folders they leave behind.

The first deploy uploads everything; after that only changes go up. If something looks off, `--force` re-uploads everything.

`.hostdeploy.json` lists your file paths and hashes. It's served publicly like any file in `public_html`, but it only describes files that are public anyway. To block it, add to your `.htaccess`:

```apache
<Files ".hostdeploy.json">
  Require all denied
</Files>
```

## Troubleshooting

- **Login failed.** Double-check the username (Hostinger usernames often include the domain: `u123456789.yourdomain.com`). Reset the FTP password in hPanel if unsure.
- **Changes don't show up.** If Hostinger's CDN is enabled, purge its cache in hPanel (**Performance → CDN**). Also try a hard refresh in your browser.
- **"Connected with plain FTP" warning.** The server didn't accept FTPS. Your password traveled unencrypted. Switch to SFTP if your plan supports it.
- **Too many connections.** Lower parallelism: `--parallel 2`.
- **More detail on an error.** Run with `DEBUG=1 npx hostdeploy`.

## License

MIT
