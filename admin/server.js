'use strict';
// blissify website dashboard. Plain Node, no packages to install.
//   npm run users          -> create your username and password (once)
//   npm run admin          -> http://localhost:5400/admin/   (this computer only)
// Online (on a Node host):  HOST=0.0.0.0 node admin/server.js   (needs an account first)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream');
const { execFile } = require('child_process');
const { validate, Invalid } = require('./lib/schema');
const { applyContent, applyGames } = require('./lib/render');
const mp4 = require('./lib/mp4');
const users = require('./lib/users');
const { createShop } = require('./lib/shop');

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const UPLOAD_KINDS = ['partners', 'services', 'testimonials', 'games'];
const LIMITS = { png: 12e6, jpg: 12e6, webp: 12e6, mp4: 80e6 };
const SESSION_MS = 12 * 3600 * 1000;
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function createServer({ root = path.resolve(__dirname, '..'), env = {}, fetchImpl, now, local = true, allowNoLogin = false } = {}) {
  const shop = createShop({ root, env, fetchImpl, now });
  const orderTimes = new Map();   // ip -> times of recent orders
  const visitTimes = new Map();
  const leadTimes = new Map();
  const slowDown = (map, req, limit) => {
    const forwarded = env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    const ip = forwarded || req.socket.remoteAddress;
    const recent = (map.get(ip) || []).filter((t) => t > Date.now() - 600000);
    if (recent.length >= limit) return false;
    map.set(ip, [...recent, Date.now()]);
    return true;
  };
  const dataFile = path.join(root, 'content', 'site.json');
  const pageFile = path.join(root, 'index.html');
  const gamesFile = path.join(root, 'games.html');
  const backupDir = path.join(root, 'content', 'backups');
  const sessions = new Map();     // token -> { user, stamp, until }
  const attempts = new Map();     // ip -> { n, until }

  const readData = () => fs.readFileSync(dataFile, 'utf8');
  const revision = (raw) => crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);

  const send = (res, status, body, headers = {}) => {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', ...headers });
    res.end(data);
  };
  const readBody = (req, limit) => new Promise((resolve, reject) => {
    if (Number(req.headers['content-length'] || 0) > limit) { req.resume(); return reject(new HttpError(413, 'The file is too large')); }
    const chunks = []; let size = 0, tooBig = false;
    req.on('data', (c) => { size += c.length; if (size > limit) { tooBig = true; chunks.length = 0; } else if (!tooBig) chunks.push(c); });
    req.on('end', () => (tooBig ? reject(new HttpError(413, 'The file is too large')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
  const readJson = async (req, limit = 2e6) => {
    try { return JSON.parse((await readBody(req, limit)).toString('utf8')); }
    catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'The data sent could not be read'); }
  };

  const token = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)blissify_admin=([a-f0-9]{64})/) || [])[1];
  // a session ends when it is old, when its account is removed, or when that password is changed
  const stampOf = (name) => (users.list(root).find((u) => u.username === name) || {}).hash;
  const userOf = (req) => {
    const s = sessions.get(token(req));
    return s && s.until > Date.now() && stampOf(s.user) === s.stamp ? s.user : '';
  };
  const signedIn = (req) => allowNoLogin || !!userOf(req);
  const cookie = (req, value, maxAge) => `blissify_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  // When it runs on a computer, it answers to that computer only (also blocks DNS-rebinding tricks).
  function guard(req) {
    if (local) {
      const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!LOOPBACK.includes(host)) throw new HttpError(403, 'Only allowed from this computer');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // other websites cannot add this header or fake the Origin
      if (req.headers['x-blissify-admin'] !== '1') throw new HttpError(403, 'Request not allowed');
      const origin = req.headers.origin;
      if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) throw new HttpError(403, 'Request not allowed');
    }
  }

  function writeAtomic(file, data) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    try { fs.renameSync(tmp, file); }
    catch { fs.writeFileSync(file, data); fs.rmSync(tmp, { force: true }); }   // Windows: file open elsewhere
  }
  function backup() {
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    fs.copyFileSync(dataFile, path.join(backupDir, `${stamp}.json`));
    const all = fs.readdirSync(backupDir).filter((f) => f.endsWith('.json')).sort();
    for (const old of all.slice(0, -30)) fs.rmSync(path.join(backupDir, old));
  }
  const backups = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((f) => f.endsWith('.json')).sort() : []);

  function write(content) {
    // build both pages first: if anything is wrong, nothing on disk changes
    const html = applyContent(fs.readFileSync(pageFile, 'utf8'), content);
    const gamesHtml = applyGames(fs.readFileSync(gamesFile, 'utf8'), content);
    const raw = JSON.stringify(content, null, 2) + '\n';
    writeAtomic(pageFile, html);
    writeAtomic(gamesFile, gamesHtml);
    writeAtomic(dataFile, raw);
    return revision(raw);
  }

  const git = (args) => new Promise((resolve) => execFile('git', args, { cwd: root, timeout: 120000, windowsHide: true }, (err, out, errOut) => resolve({ ok: !err, out: String(out).trim(), err: String(errOut || (err && err.message) || '').trim() })));
  const canPublish = () => fs.existsSync(path.join(root, '.git'));
  const PUBLISH_PATHS = ['index.html', 'games.html', 'checkout.html', 'content/site.json', 'assets'];
  let publishing = false;
  async function publish() {
    if (!canPublish()) throw new HttpError(400, 'This folder is not a Git repository, so it cannot be published from here');
    if (publishing) throw new HttpError(409, 'Publishing is already running');
    publishing = true;
    try {
      const must = async (args, what) => { const r = await git(args); if (!r.ok) throw new HttpError(500, `${what}: ${r.err.slice(-300)}`); return r; };
      await must(['add', '--', ...PUBLISH_PATHS], 'git add');
      const staged = await git(['diff', '--cached', '--quiet', '--', ...PUBLISH_PATHS]);
      if (!staged.ok) await must(['commit', '-m', 'Update website content from the dashboard', '--', ...PUBLISH_PATHS], 'git commit');
      await must(['push'], 'git push');
      return { published: true, changed: !staged.ok };
    } finally { publishing = false; }
  }

  async function upload(req, query) {
    const kind = query.get('kind'), ext = query.get('ext');
    if (!UPLOAD_KINDS.includes(kind) || !(ext in LIMITS)) throw new HttpError(400, 'This file type is not allowed');
    let data = await readBody(req, LIMITS[ext]);
    const head = data.subarray(0, 12);
    const looksRight = {
      png: head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      jpg: head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff,
      webp: head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP',
      mp4: head.toString('latin1', 4, 8) === 'ftyp',
    }[ext];
    if (!looksRight) throw new HttpError(400, 'The file does not match its type');
    if (ext === 'mp4') {
      try {
        if (mp4.isHevc(data)) throw new HttpError(400, 'This video is HEVC and will not play for many people. Send it to yourself on WhatsApp and download it, or export it as H.264');
        data = mp4.faststart(data);
      } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'The video file is damaged or not supported'); }
    }
    const dir = `assets/uploads/${kind}`;
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    const name = `${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(root, dir, name), data, { flag: 'wx' });
    return { path: `${dir}/${name}` };
  }

  // The public shop: anyone may call these, so each one protects itself.
  async function shopApi(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/shop/products') return send(res, 200, shop.products());
    const one = req.method === 'GET' && url.pathname.match(/^\/api\/shop\/orders\/(BL-[0-9A-F]{16})$/);
    if (one) return send(res, 200, shop.publicOrder(one[1]));
    if (route === 'POST /api/shop/paymob') return send(res, 200, shop.paymobCallback(await readJson(req, 100000), url.searchParams.get('hmac')));
    if (route === 'POST /api/shop/orders' || route === 'POST /api/shop/visit' || route === 'POST /api/shop/lead') {
      const origin = req.headers.origin;
      if (req.headers['x-blissify-shop'] !== '1' || (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host)) throw new HttpError(403, 'Request not allowed');
      if (url.pathname === '/api/shop/visit') {
        if (!slowDown(visitTimes, req, 200)) throw new HttpError(429, 'Too many requests');
        return send(res, 200, shop.visit(await readJson(req, 500)));
      }
      if (url.pathname === '/api/shop/lead') {
        if (!slowDown(leadTimes, req, 60)) throw new HttpError(429, 'Too many requests');
        return send(res, 200, shop.saveLead(await readJson(req, 3000)));
      }
      if (!slowDown(orderTimes, req, 8)) throw new HttpError(429, 'Too many orders from this device. Please try again in a few minutes');
      return send(res, 200, await shop.createOrder(await readJson(req, 10000)));
    }
    throw new HttpError(404, 'Not found');
  }

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/session') return send(res, 200, { signedIn: signedIn(req), needsLogin: !allowNoLogin, hasUsers: users.list(root).length > 0, user: userOf(req) });
    if (route === 'POST /api/login') {
      const forwarded = env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
      const ip = forwarded || req.socket.remoteAddress, a = attempts.get(ip) || { n: 0, until: 0 };
      if (a.n >= 5 && a.until > Date.now()) throw new HttpError(429, 'Too many wrong attempts. Wait 15 minutes');
      const body = await readJson(req, 2000);
      // counted before the slow password check, so many tries at once cannot slip through
      attempts.set(ip, { n: a.until > Date.now() ? a.n + 1 : 1, until: Date.now() + 15 * 60000 });
      const name = await users.check(root, body.username, body.password);
      if (!name) throw new HttpError(401, 'Wrong username or password');
      attempts.delete(ip);
      const t = crypto.randomBytes(32).toString('hex');
      sessions.set(t, { user: name, stamp: stampOf(name), until: Date.now() + SESSION_MS });
      return send(res, 200, { signedIn: true, user: name }, { 'Set-Cookie': cookie(req, t, SESSION_MS / 1000) });
    }
    if (!signedIn(req)) throw new HttpError(401, 'Sign in first');
    if (route === 'POST /api/logout') { sessions.delete(token(req)); return send(res, 200, { signedIn: false }, { 'Set-Cookie': cookie(req, '', 0) }); }
    if (route === 'GET /api/content') {
      const raw = readData();
      return send(res, 200, { content: JSON.parse(raw), revision: revision(raw), canUndo: backups().length > 0, canPublish: canPublish() });
    }
    if (route === 'PUT /api/content') {
      const body = await readJson(req);
      if (body.revision !== revision(readData())) throw new HttpError(409, 'The website was changed somewhere else. Refresh the page and edit again');
      const clean = validate(body.content, root);
      backup();
      const rev = write(clean);
      return send(res, 200, { content: clean, revision: rev, canUndo: true });
    }
    if (route === 'POST /api/undo') {
      const last = backups().pop();
      if (!last) throw new HttpError(400, 'There is nothing to go back to');
      const file = path.join(backupDir, last);
      const clean = validate(JSON.parse(fs.readFileSync(file, 'utf8')), root);
      const rev = write(clean);
      fs.rmSync(file);
      return send(res, 200, { content: clean, revision: rev, canUndo: backups().length > 0 });
    }
    if (route === 'POST /api/upload') return send(res, 200, await upload(req, url.searchParams));
    if (route === 'GET /api/orders') return send(res, 200, shop.adminData());
    if (route === 'GET /api/insights') {
      const days = Number(url.searchParams.get('days'));
      const games = url.searchParams.get('games');
      return send(res, 200, shop.insights({ days: [0, 7, 30, 90].includes(days) ? days : 30, games: games === null ? null : games.split(',').filter(Boolean) }));
    }
    if (route === 'PUT /api/orders') { const b = await readJson(req, 2000); shop.setStatus(b.id, b.status); return send(res, 200, shop.adminData()); }
    if (route === 'PUT /api/stock') { const b = await readJson(req, 2000); return send(res, 200, shop.setStock(b.id, b.quantity)); }
    if (route === 'POST /api/publish') return send(res, 200, await publish());
    throw new HttpError(404, 'Not found');
  }

  // Only the public website and the dashboard screens are served. Code, data and .git are not.
  function serveFile(req, res, pathname) {
    let p;
    try { p = decodeURIComponent(pathname); } catch { throw new HttpError(400, 'bad path'); }
    // /admin, /Admin, /ADMIN/ ... all land on the dashboard
    if (/^\/admin\/?$/i.test(p) && p !== '/admin/') { res.writeHead(302, { Location: '/admin/' }); return res.end(); }
    if (p.endsWith('/')) p += 'index.html';
    let base, rel;
    if (p.startsWith('/admin/')) { base = path.join(__dirname, 'public'); rel = p.slice(7); }
    else {
      if (!/^\/(index\.html|games\.html|checkout\.html|old\/index\.html|(assets|old-assets)\/.+)$/.test(p)) throw new HttpError(404, 'Not found');
      base = root; rel = p.slice(1);
    }
    if (rel.includes('\0') || rel.split(/[\\/]/).some((part) => part === '..' || part.startsWith('.'))) throw new HttpError(404, 'Not found');
    const file = path.join(base, rel);
    let st;
    try { st = fs.statSync(file); } catch { throw new HttpError(404, 'Not found'); }
    if (!st.isFile()) throw new HttpError(404, 'Not found');
    const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    if (p.startsWith('/admin/')) Object.assign(headers, { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; script-src 'self'" });
    let start = 0, end = st.size - 1, status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
      else start = Math.max(0, st.size - Number(range[2]));
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    }
    headers['Content-Length'] = st.size ? end - start + 1 : 0;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !st.size) return res.end();
    // pipeline closes the file even if the browser stops half way (otherwise Windows keeps it locked)
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/shop/')) await shopApi(req, res, url);
      else if (url.pathname.startsWith('/api/')) { guard(req); await api(req, res, url); }
      else if (req.method === 'GET' || req.method === 'HEAD') { if (url.pathname.startsWith('/admin')) guard(req); serveFile(req, res, url.pathname); }
      else throw new HttpError(405, 'Not allowed');
    } catch (e) {
      const status = e.status || (e instanceof Invalid ? 422 : 500);
      if (status === 500) console.error(e);
      if (!res.headersSent) send(res, status, { error: status === 500 && !e.status ? 'The server had a problem' : e.message });
      else res.end();
    }
  });
}

module.exports = { createServer };

if (require.main === module) {
  // secrets (payment keys, password) come from a .env file that is never committed
  const envFile = path.join(path.resolve(process.env.SITE_DIR || path.join(__dirname, '..')), '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 5400);
  const root = path.resolve(process.env.SITE_DIR || path.join(__dirname, '..'));
  const local = LOOPBACK.includes(host);
  const accounts = users.list(root).length;
  if (!local && !accounts) {
    console.error('Create an account first ("npm run users"), then start the dashboard online.');
    process.exit(1);
  }
  const server = createServer({ root, env: process.env, local });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE'
      ? `Port ${port} is busy: the dashboard is probably already running at http://localhost:${port}/admin/`
      : `The dashboard could not start: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`Website:   http://localhost:${port}/`);
    console.log(`Dashboard: http://localhost:${port}/admin/`);
    if (!accounts) console.log('\nNo account yet: double-click add-user.bat (or "npm run users") to create your username and password.\n');
    console.log('Keep this window open while you use the dashboard.');
  });
}
