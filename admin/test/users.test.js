'use strict';
// The dashboard is closed: every account needs a username and password. The accounts here are throw-away test ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { createServer } = require('../server');
const users = require('../lib/users');

const SITE = path.resolve(__dirname, '..', '..');
const PASS = `test-${crypto.randomBytes(8).toString('hex')}`;
const mine = { 'x-blissify-admin': '1' };

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blissify-users-'));
  for (const f of ['index.html', 'games.html', 'checkout.html', 'assets', 'content']) fs.cpSync(path.join(SITE, f), path.join(root, f), { recursive: true, filter: (s) => !s.includes('backups') });
  const server = createServer({ root });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const call = (method, url, { headers = {}, body } = {}) => new Promise((ok, no) => {
    const raw = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: url, headers: { ...(raw ? { 'Content-Length': raw.length } : {}), ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString(); let json = null; try { json = JSON.parse(text); } catch { /* page */ } ok({ status: res.statusCode, headers: res.headers, json, text }); });
    });
    req.on('error', no); req.end(raw);
  });
  const signIn = (username, password) => call('POST', '/api/login', { headers: mine, body: { username, password } });
  return { root, call, signIn };
}

test('with no account the dashboard is locked; the website and shop stay open', async (t) => {
  const { call, signIn } = await setup(t);
  for (const url of ['/api/content', '/api/orders', '/api/insights']) assert.equal((await call('GET', url)).status, 401, url);
  for (const [method, url] of [['PUT', '/api/content'], ['PUT', '/api/stock'], ['PUT', '/api/orders'], ['POST', '/api/upload?kind=games&ext=png'], ['POST', '/api/publish'], ['POST', '/api/undo']]) {
    assert.equal((await call(method, url, { headers: mine, body: {} })).status, 401, url);
  }
  assert.deepEqual((await call('GET', '/api/session')).json, { signedIn: false, needsLogin: true, hasUsers: false, user: '' });
  assert.equal((await signIn('', '')).status, 401);
  for (const url of ['/', '/games.html', '/api/shop/products']) assert.equal((await call('GET', url)).status, 200, url);
  for (const url of ['/admin', '/Admin', '/ADMIN/']) assert.equal((await call('GET', url)).headers.location, '/admin/', url);
  assert.equal((await call('GET', '/admin/')).status, 200);
});

test('sign in with username and password; sign out; removed accounts are thrown out', async (t) => {
  const { root, call, signIn } = await setup(t);
  await users.add(root, 'Team.Member', PASS);
  assert.ok(!fs.readFileSync(path.join(root, 'data', 'users.json'), 'utf8').includes(PASS), 'only a hash is stored');
  assert.equal((await call('GET', '/data/users.json')).status, 404);
  assert.equal((await signIn('team.member', 'wrong-password')).status, 401);
  assert.equal((await signIn('someone-else', PASS)).status, 401);
  assert.equal((await call('POST', '/api/login', { body: { username: 'team.member', password: PASS } })).status, 403, 'other sites cannot sign in');
  const ok = await signIn(' TEAM.member ', PASS);
  assert.equal(ok.status, 200);
  assert.match(ok.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const Cookie = ok.headers['set-cookie'][0].split(';')[0];
  assert.equal((await call('GET', '/api/content', { headers: { Cookie } })).status, 200);
  assert.equal((await call('GET', '/api/session', { headers: { Cookie } })).json.user, 'team.member');
  await call('POST', '/api/logout', { headers: { ...mine, Cookie } });
  assert.equal((await call('GET', '/api/content', { headers: { Cookie } })).status, 401);

  const again = (await signIn('team.member', PASS)).headers['set-cookie'][0].split(';')[0];
  users.remove(root, 'team.member');
  assert.equal((await call('GET', '/api/content', { headers: { Cookie: again } })).status, 401);
});

test('changing a password signs old sessions out', async (t) => {
  const { root, call, signIn } = await setup(t);
  await users.add(root, 'owner', PASS);
  const Cookie = (await signIn('owner', PASS)).headers['set-cookie'][0].split(';')[0];
  assert.equal((await users.add(root, 'owner', `${PASS}-new`)).changed, true);
  assert.equal((await call('GET', '/api/content', { headers: { Cookie } })).status, 401);
  assert.equal((await signIn('owner', PASS)).status, 401);
  assert.equal((await signIn('owner', `${PASS}-new`)).status, 200);
});

test('five wrong tries lock sign-in for a while', async (t) => {
  const { root, signIn } = await setup(t);
  await users.add(root, 'owner', PASS);
  for (let i = 0; i < 5; i++) assert.equal((await signIn('owner', 'wrong-password')).status, 401);
  assert.equal((await signIn('owner', PASS)).status, 429);
});

test('weak usernames and passwords are refused', async (t) => {
  const { root } = await setup(t);
  await assert.rejects(users.add(root, 'ab', PASS));
  await assert.rejects(users.add(root, 'has space', PASS));
  await assert.rejects(users.add(root, 'owner', 'short'));
  assert.deepEqual(users.list(root), []);
});
