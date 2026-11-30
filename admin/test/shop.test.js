'use strict';
// Orders, stock and Paymob. Paymob is faked here: no real keys and no real requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { createServer } = require('../server');
const { signature } = require('../lib/shop');

const SITE = path.resolve(__dirname, '..', '..');
const ENV = { PAYMOB_SECRET_KEY: 'test-secret', PAYMOB_PUBLIC_KEY: 'test-public', PAYMOB_HMAC_SECRET: 'test-hmac', PAYMOB_INTEGRATION_IDS: '111, 222', SITE_URL: 'https://shop.example' };
const mine = { 'x-blissify-admin': '1' };
const shopper = { 'x-blissify-shop': '1' };
const customer = { name: 'Test Customer', phone: '01012345678', email: 'test@example.com', governorate: 'Cairo', city: 'Maadi', address: '10 Test Street, floor 2', notes: '', transferRef: '' };

async function setup(t, { env = ENV, paymob, settings = { deliveryFee: 50, instapayAddress: 'test@instapay', instapayNote: '' }, quantity = 5 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blissify-shop-'));
  for (const f of ['index.html', 'games.html', 'checkout.html', 'assets', 'content']) fs.cpSync(path.join(SITE, f), path.join(root, f), { recursive: true, filter: (s) => !s.includes('backups') });
  const data = JSON.parse(fs.readFileSync(path.join(root, 'content', 'site.json'), 'utf8'));
  data.games = [{ id: 'game-one', name: 'Team Box', description: '', price: 199.5, oldPrice: null, images: [{ src: 'assets/logos/Main.webp', width: 100, height: 40 }] }];
  data.shop = settings;
  fs.writeFileSync(path.join(root, 'content', 'site.json'), JSON.stringify(data, null, 2) + '\n');
  const calls = [];
  const clock = { time: Date.now() };
  const fetchImpl = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    const reply = paymob || { status: 201, body: { client_secret: 'client-abc', intention_order_id: 9000 + calls.length } };
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body };
  };
  const server = createServer({ root, env, fetchImpl, now: () => clock.time, allowNoLogin: true });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const call = (method, url, { body, headers = {} } = {}) => new Promise((ok, no) => {
    const raw = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: url, headers: { ...(raw ? { 'Content-Length': raw.length } : {}), ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString(); let json = null; try { json = JSON.parse(text); } catch { /* page */ } ok({ status: res.statusCode, json, text }); });
    });
    req.on('error', no); req.end(raw);
  });
  if (quantity != null) await call('PUT', '/api/stock', { body: { id: 'game-one', quantity }, headers: mine });
  const order = (method, extra = {}) => call('POST', '/api/shop/orders', { body: { method, items: [{ id: 'game-one', qty: 2 }], customer, ...extra }, headers: shopper });
  const left = async () => (await call('GET', '/api/shop/products')).json.products[0].available;
  const orders = async () => (await call('GET', '/api/orders')).json.orders;
  const callback = (fields, secret = ENV.PAYMOB_HMAC_SECRET) => {
    const obj = { amount_cents: 44900, created_at: '2026-01-01T10:00:00', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 77, integration_id: 111, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 9001 }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, ...fields };
    return call('POST', `/api/shop/paymob?hmac=${signature(obj, secret)}`, { body: { type: 'TRANSACTION', obj } });
  };
  return { root, call, order, left, orders, calls, callback, clock };
}

test('the signature uses the fields in the order Paymob documents', () => {
  const obj = { amount_cents: 100000, created_at: '2024-06-13T11:33:44.592345', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 192036465, integration_id: 4097558, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 217503754 }, owner: 302852, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true };
  const documented = '1000002024-06-13T11:33:44.592345EGPfalsefalse1920364654097558truefalsefalsefalsetruefalse217503754302852false2346MasterCardcardtrue';
  assert.equal(signature(obj, 'k'), crypto.createHmac('sha512', 'k').update(documented).digest('hex'));
});

test('a game is sold out until a quantity is set; other websites cannot order', async (t) => {
  const s = await setup(t, { quantity: null });
  assert.equal(await s.left(), 0);
  assert.equal((await s.order('cod')).status, 409);
  await s.call('PUT', '/api/stock', { body: { id: 'game-one', quantity: 3 }, headers: mine });
  assert.equal(await s.left(), 3);
  const body = { method: 'cod', items: [{ id: 'game-one', qty: 1 }], customer };
  assert.equal((await s.call('POST', '/api/shop/orders', { body })).status, 403);
  assert.equal((await s.call('POST', '/api/shop/orders', { body, headers: { ...shopper, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await s.call('PUT', '/api/stock', { body: { id: 'game-one', quantity: 99 } })).status, 403);
  assert.equal((await s.call('PUT', '/api/stock', { body: { id: 'game-one', quantity: -1 }, headers: mine })).status, 422);
  assert.equal(await s.left(), 3);
});

test('cash on delivery: our price, delivery fee, stock goes down, cancel gives it back', async (t) => {
  const s = await setup(t);
  const done = await s.order('cod', { items: [{ id: 'game-one', qty: 2, price: 1 }], total: 1 });
  assert.equal(done.status, 200);
  assert.equal(done.json.total, 449);
  assert.equal(await s.left(), 3);
  const [saved] = await s.orders();
  assert.equal(saved.status, 'new');
  assert.equal(saved.customer.phone, '01012345678');
  for (const url of ['/data/orders.json', '/data/stock.json', '/.env', '/assets/..%2fdata/orders.json']) assert.equal((await s.call('GET', url)).status, 404, url);
  const status = (await s.call('GET', `/api/shop/orders/${saved.id}`)).json;
  assert.deepEqual(Object.keys(status).sort(), ['method', 'orderId', 'status', 'total'], 'no customer details in public answers');
  await s.call('PUT', '/api/orders', { body: { id: saved.id, status: 'cancelled' }, headers: mine });
  assert.equal(await s.left(), 5);
  await s.call('PUT', '/api/orders', { body: { id: saved.id, status: 'shipped' }, headers: mine });
  assert.equal(await s.left(), 3);
});

test('wrong details are refused and nothing is taken from stock', async (t) => {
  const s = await setup(t, { settings: { deliveryFee: 0, instapayAddress: '', instapayNote: '' } });
  for (const bad of [{ phone: '12345' }, { email: 'nope' }, { governorate: 'Paris' }, { name: '' }, { address: 'x' }]) {
    assert.equal((await s.order('cod', { customer: { ...customer, ...bad } })).status, 422, JSON.stringify(bad));
  }
  assert.equal((await s.order('instapay')).status, 422, 'InstaPay not set up');
  assert.equal((await s.order('free')).status, 422);
  assert.equal((await s.order('cod', { items: [{ id: 'game-one', qty: 6 }] })).status, 409);
  assert.equal(await s.left(), 5);
});

test('InstaPay waits for the transfer and shows where to send it', async (t) => {
  const s = await setup(t);
  const done = await s.order('instapay');
  assert.equal(done.json.instapay.address, 'test@instapay');
  assert.equal((await s.orders())[0].status, 'awaiting_transfer');
});

test('too many orders from one device are slowed down', async (t) => {
  const s = await setup(t, { quantity: 100 });
  for (let i = 0; i < 8; i++) assert.equal((await s.order('cod')).status, 200);
  assert.equal((await s.order('cod')).status, 429);
});

test('Paymob: the request, the redirect and a signed confirmation', async (t) => {
  const s = await setup(t);
  const done = await s.order('paymob');
  assert.equal(done.status, 200);
  const [sent] = s.calls;
  assert.equal(sent.url, 'https://accept.paymob.com/v1/intention/');
  assert.equal(sent.options.headers.Authorization, 'Token test-secret');
  assert.equal(sent.body.amount, 44900);
  assert.equal(sent.body.currency, 'EGP');
  assert.deepEqual(sent.body.payment_methods, [111, 222]);
  assert.equal(sent.body.items.reduce((n, i) => n + i.amount * i.quantity, 0), 44900);
  assert.equal(sent.body.billing_data.phone_number, '01012345678');
  assert.equal(sent.body.special_reference, done.json.orderId);
  assert.equal(sent.body.notification_url, 'https://shop.example/api/shop/paymob');
  assert.equal(done.json.redirect, 'https://eg.checkout.paymob.com/?publicKey=test-public&clientSecret=client-abc');
  assert.ok(!JSON.stringify(done.json).includes('test-secret'));
  assert.equal(await s.left(), 3, 'reserved while paying');

  assert.equal((await s.callback({}, 'wrong-secret')).status, 401);
  assert.equal((await s.call('POST', '/api/shop/paymob', { body: { obj: {} } })).status, 401);
  assert.equal((await s.orders())[0].status, 'awaiting_payment');
  assert.equal((await s.callback({ pending: true })).status, 200);
  assert.equal((await s.orders())[0].status, 'awaiting_payment');
  assert.equal((await s.callback({})).status, 200);
  assert.equal((await s.orders())[0].status, 'paid');
  await s.callback({ success: false });
  assert.equal((await s.orders())[0].status, 'paid', 'a later failed try does not undo a payment');
  assert.equal(await s.left(), 3);
});

test('Paymob: failed payment frees the stock, wrong amount is not marked paid', async (t) => {
  const s = await setup(t);
  await s.order('paymob');
  await s.callback({ success: false });
  assert.equal((await s.orders())[0].status, 'payment_failed');
  assert.equal(await s.left(), 5);
  await s.callback({ success: true });
  assert.equal((await s.orders())[0].status, 'paid', 'second try inside the checkout works');
  assert.equal(await s.left(), 3);
  await s.order('paymob');
  await s.callback({ order: { id: 9002 }, amount_cents: 100 });
  const [latest] = await s.orders();
  assert.equal(latest.status, 'awaiting_payment');
  assert.match(latest.amountWarning, /Paid 1 EGP/);
});

test('Paymob: unpaid orders expire; a late payment still counts', async (t) => {
  const s = await setup(t);
  await s.order('paymob');
  s.clock.time += 61 * 60000;
  assert.equal(await s.left(), 5);
  assert.equal((await s.orders())[0].status, 'expired');
  await s.callback({});
  assert.equal((await s.orders())[0].status, 'paid');
  assert.equal(await s.left(), 3);
});

test('Paymob: an error from Paymob frees the stock; without keys it is not offered', async (t) => {
  const broken = await setup(t, { paymob: { status: 401, body: { detail: 'no' } } });
  const quiet = console.error; console.error = () => {};
  const answer = await broken.order('paymob');
  console.error = quiet;
  assert.equal(answer.status, 502);
  assert.equal(await broken.left(), 5);
  const none = await setup(t, { env: {} });
  assert.equal((await none.call('GET', '/api/shop/products')).json.methods.paymob, false);
  assert.equal((await none.order('paymob')).status, 422);
});

test('insights: visitors, form starts, buyers and customers', async (t) => {
  const s = await setup(t, { quantity: 20 });
  const visit = (step, visitor, game = 'game-one', headers = shopper) => s.call('POST', '/api/shop/visit', { body: { step, game, visitor }, headers });
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(24));
  for (const v of [a, b, c, a]) assert.equal((await visit('page', v)).status, 200);
  for (const v of [a, b, b]) await visit('game', v);
  await visit('form', a);
  assert.equal((await visit('game', a, 'game-nope')).status, 404);
  assert.equal((await visit('game', a, '__proto__')).status, 404);
  assert.equal((await visit('game', '<script>')).status, 422);
  assert.equal((await visit('page', a, 'game-one', {})).status, 403);

  await s.order('cod');                                                         // buys 2
  await s.order('cod', { customer: { ...customer, phone: '+201012345678', city: 'Nasr City' } });   // same person again
  await s.order('instapay', { customer: { ...customer, phone: '01122223333', name: 'Not Paid' } }); // not paid yet

  const read = async (query) => (await s.call('GET', `/api/insights?${query}`)).json;
  const insights = await read('days=30');
  assert.deepEqual(insights.totals, { pageVisitors: 3, gameVisitors: 2, started: 1, registered: 2, buyers: 1, units: 4, sales: 798 });
  assert.deepEqual(insights.games[0], { id: 'game-one', name: 'Team Box', index: 0, visitors: 2, started: 1, registered: 2, buyers: 1, units: 4, sales: 798 });
  assert.equal(insights.daily.length, 30);
  assert.deepEqual(insights.daily.at(-1).values['game-one'], { visitors: 2, started: 1, registered: 2, buyers: 1, units: 4, sales: 798 });
  assert.equal((await read('days=30&games=')).games.length, 0);
  assert.equal((await read('days=30&games=game-nope')).totals.sales, 0);

  s.clock.time += 10 * 86400000;
  await visit('game', a);                                                       // the same person, another day
  await s.order('cod', { items: [{ id: 'game-one', qty: 1 }] });
  const week = await read('days=7');
  assert.equal(week.daily.length, 7);
  assert.deepEqual([week.totals.sales, week.totals.units, week.totals.gameVisitors], [199.5, 1, 1]);
  const ever = await read('days=0');
  assert.equal(ever.daily.length, 11);
  assert.deepEqual(ever.daily.at(-1).values['game-one'], { visitors: 1, started: 0, registered: 1, buyers: 1, units: 1, sales: 199.5 });
  assert.deepEqual(ever.daily[5].values, {}, 'a quiet day');
  assert.deepEqual([ever.totals.sales, ever.totals.gameVisitors, ever.totals.buyers], [997.5, 2, 1]);

  assert.deepEqual(ever.store, {
    revenue: 1147.5, delivery: 150, orders: 3, average: 382.5, visitors: 3, buyers: 1, conversion: 33.3,
    waiting: { orders: 1, amount: 449 }, lost: 0, methods: { paymob: 0, instapay: 0, cod: 3 }, best: { name: 'Team Box', units: 5 }, soldOut: 0,
  });
  assert.deepEqual((await read('days=0&games=')).store, ever.store, 'the game filter does not change the store numbers');

  const data = (await s.call('GET', '/api/orders')).json;
  assert.equal(data.customers.length, 2);
  const other = data.customers.find((p) => !p.bought);
  assert.deepEqual([other.name, other.wanted, other.wantedValue, other.lastStatus, other.spent, other.group], ['Not Paid', { 'Team Box': 2 }, 449, 'awaiting_transfer', 0, 'stuck']);
  data.customers = data.customers.filter((p) => p.bought);
  assert.equal(data.customers[0].orders, 3);
  assert.equal(data.customers[0].city, 'Maadi', 'newest details');
  assert.deepEqual(data.customers[0].products, { 'Team Box': 5 });
  assert.equal(data.customers[0].spent, 1147.5);
  assert.equal((await s.call('GET', '/data/stats.json')).status, 404);
});

test('InstaPay shows only the number', async (t) => {
  const s = await setup(t);
  assert.deepEqual((await s.call('GET', '/api/shop/products')).json.methods.instapay, { address: 'test@instapay' });
});

test('customers: filled the form, stuck at payment, bought and cancelled are kept apart', async (t) => {
  const s = await setup(t, { quantity: 20 });
  const lead = (extra = {}, headers = shopper) => s.call('POST', '/api/shop/lead', { body: { game: 'game-one', qty: 3, phone: '01055555555', name: 'Half Way', email: '', governorate: 'Giza', city: '', address: '', ...extra }, headers });
  assert.equal((await lead({}, {})).status, 403);
  assert.equal((await lead({ phone: '010' })).status, 422);
  assert.equal((await lead({ game: 'game-nope' })).status, 404);
  assert.equal((await lead()).status, 200);
  assert.equal((await lead({ phone: '+201055555555', city: 'Dokki' })).status, 200);
  const people = async () => (await s.call('GET', '/api/orders')).json.customers;
  let list = await people();
  assert.equal(list.length, 1, 'the same number is one person');
  assert.deepEqual([list[0].group, list[0].name, list[0].city, list[0].wanted], ['form', 'Half Way', 'Dokki', { 'Team Box': 3 }]);
  assert.equal(await s.left(), 20, 'typing does not reserve stock');
  assert.equal((await s.call('GET', '/data/leads.json')).status, 404);

  await s.order('instapay', { customer: { ...customer, phone: '01055555555' } });
  list = await people();
  assert.deepEqual(list.map((p) => p.group), ['stuck']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, 'data', 'leads.json'), 'utf8')), [], 'the unfinished form is removed');
  const [order] = await s.orders();
  await s.call('PUT', '/api/orders', { body: { id: order.id, status: 'cancelled' }, headers: mine });
  assert.equal((await people())[0].group, 'cancelled');
  await s.call('PUT', '/api/orders', { body: { id: order.id, status: 'paid' }, headers: mine });
  assert.equal((await people())[0].group, 'bought');

  await lead({ phone: '01066666666' });
  s.clock.time += 91 * 86400000;
  assert.ok(!(await people()).some((p) => p.group === 'form'), 'old unfinished forms are forgotten');
});
