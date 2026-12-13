import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FtpSrv } from 'ftp-srv';
import { deploy, MANIFEST } from '../src/deploy.js';

const PORT = 21000 + Math.floor(Math.random() * 1000);
const base = mkdtempSync(path.join(tmpdir(), 'hostdeploy-'));
const serverRoot = path.join(base, 'server');
const dist = path.join(base, 'dist');
const pub = path.join(serverRoot, 'public_html');
let server;
const quietLog = { trace() {}, debug() {}, info() {}, warn() {}, error() {}, child() { return quietLog; } };

const quiet = { step() {}, info() {}, item() {}, progress() {}, warn() {}, done() {} };
const cfg = (extra = {}) => ({
  host: '127.0.0.1', port: PORT, user: 'u', password: 'p$ss', protocol: 'ftp',
  remote: '/public_html', localDir: dist, parallel: 3, exclude: [],
  dryRun: false, delete: false, force: false, strictTls: false, requireTls: false, ...extra,
});
const put = (rel, body) => { mkdirSync(path.dirname(path.join(dist, rel)), { recursive: true }); writeFileSync(path.join(dist, rel), body); };

before(async () => {
  mkdirSync(serverRoot, { recursive: true });
  server = new FtpSrv({ url: `ftp://127.0.0.1:${PORT}`, pasv_url: '127.0.0.1', pasv_min: PORT + 1000, pasv_max: PORT + 1100, log: quietLog });
  server.on('login', ({ username, password }, resolve, reject) =>
    username === 'u' && password === 'p$ss' ? resolve({ root: serverRoot }) : reject(new Error('bad login')));
  await server.listen();
});
after(async () => { await server.close(); rmSync(base, { recursive: true, force: true }); });

test('first deploy uploads everything and writes the manifest', async () => {
  put('index.html', '<h1>hi</h1>');
  put('_astro/app.abc.js', 'console.log(1)');
  put('blog/post/index.html', 'post');
  const r = await deploy(cfg(), quiet);
  assert.equal(r.uploads, 3);
  assert.equal(readFileSync(path.join(pub, 'blog/post/index.html'), 'utf8'), 'post');
  assert.ok(existsSync(path.join(pub, MANIFEST)));
});

test('second deploy uploads nothing', async () => {
  const r = await deploy(cfg(), quiet);
  assert.deepEqual([r.uploads, r.unchanged], [0, 3]);
});

test('same-size edit is detected by hash', async () => {
  put('index.html', '<h1>yo</h1>');
  const r = await deploy(cfg(), quiet);
  assert.equal(r.uploads, 1);
  assert.equal(readFileSync(path.join(pub, 'index.html'), 'utf8'), '<h1>yo</h1>');
});

test('dry run changes nothing', async () => {
  put('new.txt', 'n');
  const r = await deploy(cfg({ dryRun: true, delete: true }), quiet);
  assert.equal(r.uploads, 1);
  assert.ok(!existsSync(path.join(pub, 'new.txt')));
});

test('--delete removes stale files but keeps protected ones', async () => {
  mkdirSync(path.join(pub, '.well-known/acme'), { recursive: true });
  writeFileSync(path.join(pub, '.well-known/acme/token'), 't');
  writeFileSync(path.join(pub, '.htaccess'), 'RewriteEngine On');
  writeFileSync(path.join(pub, 'default.php'), 'hostinger default');
  rmSync(path.join(dist, 'blog'), { recursive: true });
  const r = await deploy(cfg({ delete: true }), quiet);
  assert.equal(r.deletes, 2); // default.php + blog/post/index.html
  assert.ok(!existsSync(path.join(pub, 'default.php')));
  assert.ok(!existsSync(path.join(pub, 'blog')), 'empty dirs removed');
  assert.ok(existsSync(path.join(pub, '.well-known/acme/token')));
  assert.ok(existsSync(path.join(pub, '.htaccess')));
  assert.ok(existsSync(path.join(pub, 'new.txt')));
});

test('excluded files are neither uploaded nor deleted', async () => {
  put('app.js.map', 'map');
  writeFileSync(path.join(pub, 'keep.map'), 'x');
  const r = await deploy(cfg({ delete: true, exclude: ['*.map'] }), quiet);
  assert.equal(r.uploads, 0);
  assert.ok(!existsSync(path.join(pub, 'app.js.map')));
  assert.ok(existsSync(path.join(pub, 'keep.map')));
});

test('refuses --delete on server root', async () => {
  await assert.rejects(deploy(cfg({ delete: true, remote: '/' }), quiet), /Refusing/);
});

test('wrong password fails', async () => {
  await assert.rejects(deploy(cfg({ password: 'nope' }), quiet));
});
