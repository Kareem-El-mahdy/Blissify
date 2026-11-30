'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { applyContent, applyGames } = require('../lib/render');
const { validate } = require('../lib/schema');
const { faststart, boxes } = require('../lib/mp4');
const { createServer } = require('../server');

const SITE = path.resolve(__dirname, '..', '..');
const readPage = (root) => fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const readData = (root) => JSON.parse(fs.readFileSync(path.join(root, 'content', 'site.json'), 'utf8'));
const count = (text, part) => text.split(part).length - 1;
const block = (html, name) => html.slice(html.indexOf(`<!-- cms:${name} -->`), html.indexOf(`<!-- /cms:${name} -->`));

// a throw-away copy of the website, so tests never touch the real one
function copySite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blissify-'));
  for (const f of ['index.html', 'games.html', 'checkout.html', 'assets', 'content']) fs.cpSync(path.join(SITE, f), path.join(dir, f), { recursive: true, filter: (s) => !s.includes('backups') });
  return dir;
}

test('the page matches content/site.json (saving without changes changes nothing)', () => {
  const html = readPage(SITE);
  assert.equal(applyContent(html, validate(readData(SITE), SITE)), html);
  const lines = (s) => s.split('\r').join('');
  const shop = lines(fs.readFileSync(path.join(SITE, 'games.html'), 'utf8'));
  assert.equal(lines(applyGames(shop, validate(readData(SITE), SITE))), shop);
});

const game = (extra = {}) => ({ id: 'game-one', name: 'Team Box', description: 'Line one\nLine two', price: 400, oldPrice: 500, images: [{ src: 'assets/logos/Main.webp', width: 100, height: 40 }], ...extra });
const shopPage = () => fs.readFileSync(path.join(SITE, 'games.html'), 'utf8');

test('games: discount, prices and order link', () => {
  const c = readData(SITE);
  c.games = [game(), game({ id: 'game-two', name: 'Cards <b> & "more"', oldPrice: null, price: 1250.5 })];
  const html = applyGames(shopPage(), validate(c, SITE));
  assert.ok(html.includes('20% OFF'));
  assert.ok(html.includes('<del>500 EGP</del>'));
  assert.ok(html.includes('<strong>400 EGP</strong>'));
  assert.ok(html.includes('<strong>1,250.5 EGP</strong>'));
  assert.ok(html.includes('checkout.html?game=game-one'));
  assert.ok(html.includes('Line one\nLine two'), 'line breaks stay');
  assert.ok(html.includes('Cards &lt;b&gt; &amp; &quot;more&quot;') && !html.includes('<b> &'));
  assert.equal(count(html, 'OFF</span>'), 1, 'no badge without an old price');
  c.games = [];
  assert.ok(applyGames(html, validate(c, SITE)).includes('coming soon'));
});

test('games: bad prices and missing pictures are refused', () => {
  for (const extra of [{ price: 0 }, { price: -5 }, { price: '400' }, { oldPrice: 300 }, { oldPrice: 400 }, { images: [] }, { name: '' }, { id: 'game-"x' }]) {
    const c = readData(SITE); c.games = [game(extra)];
    assert.throws(() => validate(c, SITE), JSON.stringify(extra));
  }
});

test('games: saving writes the Games page and undo takes it back', async (t) => {
  const root = copySite();
  const { server, call } = await start({ root });
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const first = (await call('GET', '/api/content')).json;
  first.content.games = [game({ name: 'Saved Game' })];
  assert.equal((await call('PUT', '/api/content', { body: { content: first.content, revision: first.revision }, headers: mine })).status, 200);
  assert.ok((await call('GET', '/games.html')).raw.toString().includes('Saved Game'));
  await call('POST', '/api/undo', { headers: mine });
  assert.ok(!(await call('GET', '/games.html')).raw.toString().includes('Saved Game'));
});

test('text from the dashboard can never become HTML', () => {
  const c = readData(SITE);
  c.stats[0] = '<script>alert(1)</script>';
  c.testimonials.unshift({ type: 'quote', text: '"><img src=x onerror=alert(1)> $& $1', name: 'A', role: '', size: 'auto' });
  c.services[0].contactName = 'X" autofocus="';
  const html = applyContent(readPage(SITE), validate(c, SITE));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('value="X" autofocus'));
  assert.ok(html.includes('$&amp; $1'), 'dollar signs stay as typed');
});

test('adding and deleting shows up everywhere it should', () => {
  const c = readData(SITE);
  c.academy.courses.push({ title: 'People Skills', description: 'A new course.', link: 'https://example.com/book' });
  c.services.push({ ...structuredClone(c.services[0]), id: 'service-new1', highlight: 'Culture', title: 'Design', contactName: 'Culture Design', footerRank: 99 });
  const removed = c.partners.pop();
  const html = applyContent(readPage(SITE), validate(c, SITE));
  assert.ok(block(html, 'courses').includes('People Skills'));
  assert.ok(block(html, 'footer-courses').includes('People Skills'));
  assert.ok(block(html, 'services').includes('id="service-new1"'));
  assert.ok(block(html, 'footer-services').includes('href="#service-new1"'));
  assert.ok(block(html, 'footer-services').includes('Culture Design'));
  assert.ok(block(html, 'contact-services').includes('value="Culture Design"'));
  assert.ok(block(html, 'contact-services').trim().includes('value="Other"'));
  assert.ok(!block(html, 'partners').includes(removed.src));
  // deleting again removes them
  c.services.pop(); c.academy.courses.pop();
  const back = applyContent(html, validate(c, SITE));
  assert.ok(!back.includes('service-new1') && !back.includes('People Skills'));
});

test('the number strip always repeats an even number of times', () => {
  for (const n of [1, 3, 4, 7, 25]) {
    const c = readData(SITE);
    c.stats = Array.from({ length: n }, (_, i) => `item-${i};`);
    const part = block(applyContent(readPage(SITE), validate(c, SITE)), 'stats-1');
    assert.equal(count(part, 'item-0;') % 2, 0);
  }
});

test('bad data is refused', () => {
  const bad = (change) => { const c = readData(SITE); change(c); assert.throws(() => validate(c, SITE)); };
  bad((c) => { c.academy.courses[0].link = 'javascript:alert(1)'; });
  bad((c) => { c.partners[0].src = 'assets/../../secret.png'; });
  bad((c) => { c.partners[0].src = 'content/site.json'; });
  bad((c) => { c.partners[0].src = 'assets/partners/nope.png'; });
  bad((c) => { c.services[1].contactName = c.services[0].contactName; });
  bad((c) => { c.services[0].media[0].position = 'center;background:url(x)'; });
  bad((c) => { c.stats = []; });
  bad((c) => { c.services[0].id = 'x" onclick="y'; });
});

test('videos are re-ordered so they can start before they finish downloading', () => {
  const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  const stco = Buffer.alloc(12); stco.writeUInt32BE(1, 4);
  const ftyp = box('ftyp', Buffer.from('isom0000')), mdat = box('mdat', Buffer.from('VIDEODATA'));
  stco.writeUInt32BE(ftyp.length + 8, 8);   // points at the first byte of the data
  const moov = box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stco', stco))))));
  const out = faststart(Buffer.concat([ftyp, mdat, moov]));
  assert.deepEqual(boxes(out).map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  const at = out.readUInt32BE(out.indexOf('stco') + 12);
  assert.equal(out.toString('latin1', at, at + 9), 'VIDEODATA');
});

// ---------- the server ----------
function start(options) {
  return new Promise((resolve) => {
    const server = createServer({ allowNoLogin: true, ...options }).listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const call = (method, url, { body, headers = {} } = {}) => new Promise((ok, no) => {
        const data = Buffer.isBuffer(body) ? body : body ? Buffer.from(JSON.stringify(body)) : null;
        const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(data ? { 'Content-Length': data.length } : {}), ...headers } }, (res) => {
          const chunks = []; res.on('data', (x) => chunks.push(x));
          res.on('end', () => { const raw = Buffer.concat(chunks); let json; try { json = JSON.parse(raw); } catch { json = null; } ok({ status: res.statusCode, headers: res.headers, raw, json }); });
        });
        req.on('error', no); req.end(data);
      });
      resolve({ server, call, port });
    });
  });
}
const mine = { 'x-blissify-admin': '1' };

test('only the website and the dashboard are served', async (t) => {
  const root = copySite();
  const { server, call } = await start({ root });
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const ok of ['/', '/index.html', '/admin/', '/admin/app.js', '/assets/logos/Main.webp']) assert.equal((await call('GET', ok)).status, 200, ok);
  for (const no of ['/content/site.json', '/admin/server.js', '/admin/lib/schema.js', '/admin/..%2fserver.js', '/assets/..%2fcontent/site.json', '/assets/%2e%2e/content/site.json', '/.git/config', '/package.json', '/assets']) {
    assert.equal((await call('GET', no)).status, 404, no);
  }
  const part = await call('GET', '/assets/videos/services/hr-2.mp4', { headers: { Range: 'bytes=0-9' } });
  assert.equal(part.status, 206);
  assert.equal(part.raw.length, 10);
});

test('save, undo and protection against other websites', async (t) => {
  const root = copySite();
  const { server, call } = await start({ root });
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const first = (await call('GET', '/api/content')).json;
  const original = readPage(root);
  first.content.stats[0] = 'Operating in over 9 countries';
  const body = { content: first.content, revision: first.revision };
  assert.equal((await call('PUT', '/api/content', { body })).status, 403, 'missing header');
  assert.equal((await call('PUT', '/api/content', { body, headers: { ...mine, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('GET', '/api/content', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal(readPage(root), original);
  const saved = await call('PUT', '/api/content', { body, headers: mine });
  assert.equal(saved.status, 200);
  assert.ok(readPage(root).includes('over 9 countries'));
  assert.equal((await call('PUT', '/api/content', { body, headers: mine })).status, 409, 'old revision');
  const invalid = structuredClone(saved.json.content); invalid.academy.courses[0].link = 'nope';
  assert.equal((await call('PUT', '/api/content', { body: { content: invalid, revision: saved.json.revision }, headers: mine })).status, 422);
  assert.equal((await call('POST', '/api/undo', { headers: mine })).status, 200);
  assert.equal(readPage(root), original);
});

test('uploads are checked', async (t) => {
  const root = copySite();
  const { server, call } = await start({ root });
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const good = await call('POST', '/api/upload?kind=partners&ext=png', { body: png, headers: mine });
  assert.equal(good.status, 200);
  assert.match(good.json.path, /^assets\/uploads\/partners\/[0-9a-f-]+\.png$/);
  assert.equal((await call('POST', '/api/upload?kind=partners&ext=png', { body: Buffer.from('<html>'), headers: mine })).status, 400);
  assert.equal((await call('POST', '/api/upload?kind=../x&ext=png', { body: png, headers: mine })).status, 400);
  assert.equal((await call('POST', '/api/upload?kind=partners&ext=svg', { body: png, headers: mine })).status, 400);
  const mp4 = fs.readFileSync(path.join(root, 'assets/videos/services/hr-2.mp4'));
  assert.equal((await call('POST', '/api/upload?kind=services&ext=mp4', { body: mp4, headers: mine })).status, 200);
});

