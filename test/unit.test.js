import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRemote, parseEnv } from '../src/env.js';
import { matcher } from '../src/glob.js';

test('parseEnv keeps passwords literal and trims hPanel copy-paste noise', () => {
  const env = parseEnv('# c\nFTP_HOST= ftp.example.com \r\nFTP_PASS=a$b`c#d\nFTP_USER="u123"\nexport FTP_DIR=\'/public_html\'\nbad line\n');
  assert.deepEqual(env, { FTP_HOST: 'ftp.example.com', FTP_PASS: 'a$b`c#d', FTP_USER: 'u123', FTP_DIR: '/public_html' });
});

test('normalizeRemote', () => {
  assert.equal(normalizeRemote('public_html/'), '/public_html');
  assert.equal(normalizeRemote('/domains/x.com/public_html'), '/domains/x.com/public_html');
  assert.equal(normalizeRemote('/'), '/');
});

test('matcher', () => {
  const m = matcher(['.well-known/', '*.map', 'assets/raw/**', '.htaccess']);
  assert.ok(m('.well-known/acme/x'));
  assert.ok(m('a/b/c.js.map'));
  assert.ok(m('assets/raw/x/y.png'));
  assert.ok(m('.htaccess'));
  assert.ok(!m('index.html'));
  assert.ok(!m('assets/rawx/y.png'));
});
