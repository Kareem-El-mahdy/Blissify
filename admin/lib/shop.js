'use strict';
// Orders, stock and payments. Orders and stock live in data/ (never committed, never served).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const METHODS = ['paymob', 'instapay', 'cod'];
const ACTIVE = ['new', 'awaiting_transfer', 'awaiting_payment', 'paid', 'shipped', 'delivered'];   // these hold stock
const INACTIVE = ['cancelled', 'payment_failed', 'expired'];
const STATUSES = [...ACTIVE, ...INACTIVE];
const PAY_WINDOW_MS = 60 * 60000;     // an unpaid online order frees its stock after this
const MAX_QTY = 10;
const MAX_OPEN_ORDERS = 10;     // unfinished orders one mobile number may place in a day
const BOUGHT = ['new', 'paid', 'shipped', 'delivered'];   // "new" = confirmed cash on delivery
const MAX_VISITORS = 20000;   // per counter and day, so the file cannot grow without end
const KEEP_DAYS = 400;
const LEAD_DAYS = 90;         // unfinished forms are forgotten after this
const MAX_LEADS = 3000;
const PHONE = /^(\+?2)?01[0125]\d{8}$/;
const STUCK = ['awaiting_payment', 'awaiting_transfer', 'payment_failed', 'expired'];
const EGYPT_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (time) => EGYPT_DAY.format(new Date(time));
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const phoneOf = (order) => order.customer.phone.replace(/^\+?2(?=01)/, '');
const GOVERNORATES = ['Cairo', 'Giza', 'Alexandria', 'Qalyubia', 'Sharqia', 'Dakahlia', 'Beheira', 'Gharbia', 'Monufia', 'Kafr El Sheikh', 'Damietta', 'Port Said', 'Ismailia', 'Suez', 'Fayoum', 'Beni Suef', 'Minya', 'Assiut', 'Sohag', 'Qena', 'Luxor', 'Aswan', 'Red Sea', 'New Valley', 'Matrouh', 'North Sinai', 'South Sinai'];
// order of the signed fields, from Paymob's "HMAC transaction callback" page
const HMAC_FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];

class ShopError extends Error { constructor(status, message) { super(message); this.status = status; } }

function paymobConfig(env) {
  const ids = String(env.PAYMOB_INTEGRATION_IDS || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => (/^\d+$/.test(s) ? Number(s) : s));
  const config = {
    secretKey: env.PAYMOB_SECRET_KEY || '', publicKey: env.PAYMOB_PUBLIC_KEY || '', hmacSecret: env.PAYMOB_HMAC_SECRET || '', integrationIds: ids,
    siteUrl: String(env.SITE_URL || '').replace(/\/+$/, ''),
    baseUrl: env.PAYMOB_BASE_URL || 'https://accept.paymob.com', checkoutUrl: env.PAYMOB_CHECKOUT_URL || 'https://eg.checkout.paymob.com/',
  };
  config.missing = [
    !config.secretKey && 'PAYMOB_SECRET_KEY', !config.publicKey && 'PAYMOB_PUBLIC_KEY', !config.hmacSecret && 'PAYMOB_HMAC_SECRET',
    !ids.length && 'PAYMOB_INTEGRATION_IDS', !/^https:\/\//.test(config.siteUrl) && 'SITE_URL (your https address)',
  ].filter(Boolean);
  return config;
}

function signature(obj, secret) {
  const value = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  return crypto.createHmac('sha512', secret).update(HMAC_FIELDS.map((f) => String(value(f))).join('')).digest('hex');
}

function createShop({ root, env = {}, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  const dir = path.join(root, 'data');
  const paymob = paymobConfig(env);

  // every read+change+write below runs without "await" in between, so two orders cannot mix
  const read = (name, empty) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return empty; throw e; }     // a damaged file must never be silently replaced
  };
  const write = (name, data) => {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name), tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    try { fs.renameSync(tmp, file); }
    catch { fs.copyFileSync(tmp, file); fs.rmSync(tmp, { force: true }); }
  };
  const content = () => JSON.parse(fs.readFileSync(path.join(root, 'content', 'site.json'), 'utf8'));
  const orders = () => read('orders.json', []);
  const stock = () => read('stock.json', {});
  const settings = (c) => ({ deliveryFee: 0, deliveryFees: {}, instapayAddress: '', instapayLink: '', ...(c.shop || {}) });
  // a governorate can have its own delivery price; the others pay the general one
  const feeFor = (info, governorate) => (Object.hasOwn(info.deliveryFees, governorate) ? info.deliveryFees[governorate] : info.deliveryFee);
  const statsData = () => { const s = read('stats.json', {}); return s.days ? s : { days: {} }; };   // older files had no days

  // moves an order to another status and gives back / takes the stock it holds
  function move(order, status, levels) {
    const held = ACTIVE.includes(order.status), holds = ACTIVE.includes(status);
    if (held !== holds) {
      for (const item of order.items) {
        const left = levels[item.id] || 0;
        if (holds) { if (left < item.qty) order.stockWarning = true; levels[item.id] = Math.max(0, left - item.qty); }
        else levels[item.id] = left + item.qty;
      }
    }
    order.status = status;
    order.updatedAt = new Date(now()).toISOString();
  }

  function expire() {
    const list = orders(), levels = stock();
    const late = list.filter((o) => o.status === 'awaiting_payment' && now() - Date.parse(o.createdAt) > PAY_WINDOW_MS);
    if (!late.length) return;
    late.forEach((o) => move(o, 'expired', levels));
    write('orders.json', list); write('stock.json', levels);
  }

  // Anonymous counting: a random id kept in the visitor's browser. No names, no IP addresses.
  function visit(body) {
    const { step, game, visitor } = body || {};
    if (!['page', 'game', 'form'].includes(step) || !/^[a-f0-9]{24}$/.test(visitor || '')) throw new ShopError(422, 'Not counted');
    if (step !== 'page' && !(content().games || []).some((g) => g.id === game)) throw new ShopError(404, 'Unknown product');
    const stats = statsData(), today = dayOf(now());
    if (!Object.hasOwn(stats.days, today)) stats.days[today] = { page: [], games: {} };
    const record = stats.days[today];
    let list = record.page;
    if (step !== 'page') {
      if (!Object.hasOwn(record.games, game)) record.games[game] = { visitors: [], started: [] };
      list = record.games[game][step === 'game' ? 'visitors' : 'started'];
    }
    if (!list.includes(visitor) && list.length < MAX_VISITORS) {
      list.push(visitor);
      const oldest = addDays(today, -KEEP_DAYS);
      for (const d of Object.keys(stats.days)) if (d < oldest) delete stats.days[d];
      write('stats.json', stats);
    }
    return { ok: true };
  }

  // ---- people who typed their details but have not ordered (the checkout page says it saves them) ----
  const leads = () => read('leads.json', []).filter((l) => now() - Date.parse(l.updatedAt) < LEAD_DAYS * 86400000);

  function saveLead(body) {
    const b = body && typeof body === 'object' ? body : {};
    const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
    const typed = clean(b.phone, 20).replace(/[\s-]/g, '');
    if (!PHONE.test(typed)) throw new ShopError(422, 'Not saved');     // nothing is kept without a mobile number
    const game = (content().games || []).find((g) => g.id === b.game);
    if (!game) throw new ShopError(404, 'Unknown product');
    const phone = typed.replace(/^\+?2(?=01)/, '');
    const list = leads();
    const lead = list.find((l) => l.phone === phone) || { phone, wanted: {} };
    Object.assign(lead, { name: clean(b.name, 60), email: clean(b.email, 80), governorate: GOVERNORATES.includes(b.governorate) ? b.governorate : '', city: clean(b.city, 60), address: clean(b.address, 200), updatedAt: new Date(now()).toISOString() });
    lead.wanted[game.name] = Number.isInteger(b.qty) && b.qty >= 1 && b.qty <= MAX_QTY ? b.qty : 1;
    write('leads.json', [...list.filter((l) => l !== lead), lead].slice(-MAX_LEADS));
    return { ok: true };
  }

  // Numbers for a period (days = 0 means everything) and for the chosen games (null = all).
  function insights({ days = 30, games = null } = {}) {
    expire();
    const list = orders(), stats = statsData(), today = dayOf(now());
    const all = new Map((content().games || []).map((g) => [g.id, g.name]));
    for (const o of list) for (const i of o.items) if (!all.has(i.id)) all.set(i.id, i.name);   // deleted games keep their history
    const allGames = [...all].map(([id, name], index) => ({ id, name, index }));
    const chosen = allGames.filter((g) => games === null || games.includes(g.id));

    const earliest = [...Object.keys(stats.days), ...list.map((o) => dayOf(o.createdAt))].sort()[0] || today;
    let from = days ? addDays(today, 1 - days) : earliest;
    if (from > today) from = today;
    if (from < addDays(today, 1 - KEEP_DAYS)) from = addDays(today, 1 - KEEP_DAYS);
    const daily = [];
    for (let d = from; d <= today; d = addDays(d, 1)) daily.push({ date: d, values: {} });
    const byDate = new Map(daily.map((r) => [r.date, r]));

    const rows = new Map(chosen.map((g) => [g.id, { ...g, visitors: new Set(), started: new Set(), registered: new Set(), buyers: new Set(), units: 0, sales: 0 }]));
    const page = new Set();
    const empty = () => ({ visitors: 0, started: 0, registered: 0, buyers: 0, units: 0, sales: 0 });
    const cell = (entry, id) => entry.values[id] || (entry.values[id] = empty());
    const seen = new Set();      // day + game + person, so a person counts once a day
    const once = (key) => !seen.has(key) && !!seen.add(key);
    for (const [d, record] of Object.entries(stats.days)) {
      if (!byDate.has(d)) continue;
      record.page.forEach((v) => page.add(v));
      for (const [id, s] of Object.entries(record.games)) {
        const row = rows.get(id);
        if (!row) continue;
        s.visitors.forEach((v) => row.visitors.add(v)); s.started.forEach((v) => row.started.add(v));
        Object.assign(cell(byDate.get(d), id), { visitors: s.visitors.length, started: s.started.length });
      }
    }
    for (const o of list) {
      const entry = byDate.get(dayOf(o.createdAt));
      if (!entry) continue;
      for (const item of o.items) {
        const row = rows.get(item.id);
        if (!row) continue;
        row.registered.add(phoneOf(o));
        const value = cell(entry, item.id);
        if (once(`r|${entry.date}|${item.id}|${phoneOf(o)}`)) value.registered += 1;
        if (!BOUGHT.includes(o.status)) continue;
        const cents = Math.round(item.price * 100) * item.qty;
        row.buyers.add(phoneOf(o)); row.units += item.qty; row.sales += cents;
        if (once(`b|${entry.date}|${item.id}|${phoneOf(o)}`)) value.buyers += 1;
        value.units += item.qty; value.sales = (Math.round(value.sales * 100) + cents) / 100;
      }
    }
    // numbers about the whole store in this period (the chosen games do not change them)
    const everyone = new Set();
    for (const [d, record] of Object.entries(stats.days)) {
      if (!byDate.has(d)) continue;
      record.page.forEach((v) => everyone.add(v));
      Object.values(record.games).forEach((s) => s.visitors.forEach((v) => everyone.add(v)));
    }
    const inPeriod = list.filter((o) => byDate.has(dayOf(o.createdAt)));
    const done = inPeriod.filter((o) => BOUGHT.includes(o.status));
    const waiting = inPeriod.filter((o) => o.status === 'awaiting_payment' || o.status === 'awaiting_transfer');
    const lost = inPeriod.filter((o) => INACTIVE.includes(o.status));
    const total = (some, key) => some.reduce((n, o) => n + Math.round(o[key] * 100), 0) / 100;
    const sold = new Map();
    done.forEach((o) => o.items.forEach((i) => sold.set(i.name, (sold.get(i.name) || 0) + i.qty)));
    const [best] = [...sold].sort((a, b) => b[1] - a[1]);
    const buyerCount = new Set(done.map(phoneOf)).size;
    const levels = stock();
    const store = {
      revenue: total(done, 'total'), delivery: total(done, 'deliveryFee'), orders: done.length,
      average: done.length ? Math.round((total(done, 'total') / done.length) * 100) / 100 : 0,
      visitors: everyone.size, buyers: buyerCount,
      conversion: everyone.size ? Math.min(100, Math.round((buyerCount / everyone.size) * 1000) / 10) : null,
      waiting: { orders: waiting.length, amount: total(waiting, 'total') },
      lost: lost.length,
      methods: Object.fromEntries(METHODS.map((m) => [m, done.filter((o) => o.method === m).length])),
      best: best ? { name: best[0], units: best[1] } : null,
      soldOut: (content().games || []).filter((g) => !levels[g.id]).length,
    };
    const people = (key) => new Set([...rows.values()].flatMap((r) => [...r[key]])).size;
    const sum = (key) => [...rows.values()].reduce((n, r) => n + r[key], 0);
    return {
      from, to: today, allGames, daily, store,
      totals: { pageVisitors: page.size, gameVisitors: people('visitors'), started: people('started'), registered: people('registered'), buyers: people('buyers'), units: sum('units'), sales: sum('sales') / 100 },
      games: [...rows.values()].map((r) => ({ ...r, visitors: r.visitors.size, started: r.started.size, registered: r.registered.size, buyers: r.buyers.size, sales: r.sales / 100 })),
    };
  }

  // Everyone who left details, newest first. "group" is: bought, stuck (ordered but payment not finished),
  // cancelled, or form (typed the details and never pressed the order button).
  function customers(list, unfinished) {
    const people = new Map();
    for (const o of list) {       // oldest first, so the newest details win
      const phone = phoneOf(o);
      const p = people.get(phone) || { phone, bought: false, stuck: false, orders: 0, spent: 0, products: {}, wanted: {}, wantedValue: 0 };
      const { name, email, governorate, city, address } = o.customer;
      Object.assign(p, { name, email, governorate, city, address, lastOrder: o.createdAt, lastStatus: o.status });
      const done = BOUGHT.includes(o.status);
      const basket = done ? p.products : p.wanted;
      for (const item of o.items) basket[item.name] = (basket[item.name] || 0) + item.qty;
      if (done) { p.bought = true; p.orders += 1; p.spent += Math.round(o.total * 100); }
      else { p.wantedValue += Math.round(o.total * 100); if (STUCK.includes(o.status)) p.stuck = true; }
      people.set(phone, p);
    }
    for (const l of unfinished) {
      if (people.has(l.phone)) continue;
      const { phone, name, email, governorate, city, address, wanted, updatedAt } = l;
      people.set(phone, { phone, name, email, governorate, city, address, wanted, group: 'form', bought: false, orders: 0, spent: 0, products: {}, wantedValue: 0, lastOrder: updatedAt });
    }
    return [...people.values()].map(({ stuck, ...p }) => ({ ...p, group: p.group || (p.bought ? 'bought' : stuck ? 'stuck' : 'cancelled'), spent: p.spent / 100, wantedValue: p.wantedValue / 100 }))
      .sort((a, b) => b.lastOrder.localeCompare(a.lastOrder));
  }

  function products() {
    expire();
    const c = content(), s = settings(c), levels = stock();
    return {
      products: (c.games || []).map((g) => ({ id: g.id, name: g.name, description: g.description || '', price: g.price, oldPrice: g.oldPrice, image: g.images[0].src, images: g.images.map((m) => m.src), available: levels[g.id] || 0 })),
      deliveryFee: s.deliveryFee, deliveryFees: s.deliveryFees,
      methods: { cod: env.CASH_ON_DELIVERY === '1',      // off unless the .env file turns it on
        instapay: s.instapayAddress || s.instapayLink ? { address: s.instapayAddress, link: s.instapayLink } : null, paymob: !paymob.missing.length },
      governorates: GOVERNORATES, maxQuantity: MAX_QTY,
    };
  }

  function customerOf(input) {
    const c = input && typeof input === 'object' ? input : {};
    const text = (key, label, min, max) => {
      const v = typeof c[key] === 'string' ? c[key].replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
      if (v.length < min) throw new ShopError(422, `Please write your ${label}`);
      if (v.length > max) throw new ShopError(422, `The ${label} is too long`);
      return v;
    };
    const out = {
      name: text('name', 'name', 3, 60),
      phone: text('phone', 'mobile number', 1, 20).replace(/[\s-]/g, ''),
      email: text('email', 'email', 5, 80),
      governorate: text('governorate', 'governorate', 1, 30),
      city: text('city', 'city or area', 2, 60),
      address: text('address', 'full address', 8, 200),
      notes: text('notes', 'notes', 0, 300),
      transferRef: text('transferRef', 'transfer reference', 0, 80),
    };
    if (!/^(\+?2)?01[0125]\d{8}$/.test(out.phone)) throw new ShopError(422, 'Write a valid Egyptian mobile number (01xxxxxxxxx)');
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(out.email)) throw new ShopError(422, 'Write a valid email address');
    if (!GOVERNORATES.includes(out.governorate)) throw new ShopError(422, 'Choose your governorate');
    return out;
  }

  async function startPayment(order) {
    const [first, ...rest] = order.customer.name.split(' ');
    const cents = Math.round(order.total * 100);
    const summary = order.items.map((i) => `${i.qty} x ${i.name}`).join(', ');
    const res = await fetchImpl(`${paymob.baseUrl}/v1/intention/`, {
      method: 'POST',
      headers: { Authorization: `Token ${paymob.secretKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        amount: cents, currency: 'EGP', payment_methods: paymob.integrationIds,
        items: [{ name: summary.slice(0, 50), amount: cents, quantity: 1, description: `${summary} (order ${order.id})`.slice(0, 255) }],
        billing_data: { first_name: first.slice(0, 50), last_name: (rest.join(' ') || first).slice(0, 50), email: order.customer.email, phone_number: order.customer.phone, city: order.customer.city, state: order.customer.governorate, street: order.customer.address.slice(0, 100), country: 'EG' },
        special_reference: order.id,
        notification_url: `${paymob.siteUrl}/api/shop/paymob`,
        redirection_url: `${paymob.siteUrl}/index.html?payment=return&ref=${order.id}`,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.client_secret || !data.intention_order_id) throw new Error(`Paymob answered ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
    return { paymobOrderId: data.intention_order_id, redirect: `${paymob.checkoutUrl}?publicKey=${encodeURIComponent(paymob.publicKey)}&clientSecret=${encodeURIComponent(data.client_secret)}` };
  }

  async function createOrder(body) {
    expire();
    const info = products();
    const method = body && body.method;
    if (!METHODS.includes(method) || !info.methods[method]) throw new ShopError(422, 'Choose a payment method');
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 20) throw new ShopError(422, 'Your order is empty');
    const customer = customerOf(body.customer);
    if (method === 'instapay') {
      // we match the transfer by where it came from
      const from = customer.transferRef.replace(/\s+/g, '');
      if (!PHONE.test(from.replace(/-/g, '')) && !/^[^\s@<>"]{2,50}@[A-Za-z0-9.-]{2,30}$/.test(from)) throw new ShopError(422, 'Write the mobile number or InstaPay address you sent the money from');
      customer.transferRef = from;
    }
    const phone = customer.phone.replace(/^\+?2(?=01)/, '');
    const open = orders().filter((o) => phoneOf(o) === phone && ['new', 'awaiting_transfer', 'awaiting_payment'].includes(o.status) && now() - Date.parse(o.createdAt) < 86400000);
    if (open.length >= MAX_OPEN_ORDERS) throw new ShopError(429, 'You already have several orders waiting. Please contact us to add more');
    const levels = stock(), seen = new Set();
    // prices always come from the website's own data, never from the browser
    const items = body.items.map((i) => {
      const p = info.products.find((x) => x.id === (i && i.id));
      if (!p || seen.has(p.id)) throw new ShopError(422, 'This product is no longer available');
      seen.add(p.id);
      if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > MAX_QTY) throw new ShopError(422, `Choose a quantity from 1 to ${MAX_QTY}`);
      if ((levels[p.id] || 0) < i.qty) throw new ShopError(409, levels[p.id] ? `Only ${levels[p.id]} left of ${p.name}` : `${p.name} is sold out`);
      return { id: p.id, name: p.name, qty: i.qty, price: p.price };
    });
    const subtotal = items.reduce((n, i) => n + Math.round(i.price * 100) * i.qty, 0) / 100;
    const deliveryFee = feeFor(info, customer.governorate);
    const order = {
      id: `BL-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, createdAt: new Date(now()).toISOString(),
      method, status: 'cancelled', items, subtotal, deliveryFee, total: Math.round((subtotal + deliveryFee) * 100) / 100, customer,
    };
    move(order, { cod: 'new', instapay: 'awaiting_transfer', paymob: 'awaiting_payment' }[method], levels);
    const list = orders(); list.push(order);
    write('stock.json', levels); write('orders.json', list);
    write('leads.json', leads().filter((l) => l.phone !== phoneOf(order)));

    const answer = { orderId: order.id, method, total: order.total };
    if (method === 'instapay') answer.instapay = info.methods.instapay;
    if (method === 'paymob') {
      try {
        const payment = await startPayment(order);
        change(order.id, (o) => { o.paymobOrderId = payment.paymobOrderId; });
        answer.redirect = payment.redirect;
      } catch (e) {
        console.error('Paymob:', e.message);
        change(order.id, (o, l) => move(o, 'payment_failed', l));
        throw new ShopError(502, 'Online payment is not available right now. Please choose another payment method.');
      }
    }
    return answer;
  }

  function change(id, fn) {
    const list = orders(), levels = stock(), order = list.find((o) => o.id === id);
    if (!order) throw new ShopError(404, 'Order not found');
    fn(order, levels);
    write('orders.json', list); write('stock.json', levels);
    return order;
  }

  // Paymob's server tells us the result. Only a correctly signed message can change an order.
  function paymobCallback(body, hmac) {
    const obj = body && body.obj;
    if (!paymob.hmacSecret || !obj || typeof hmac !== 'string') throw new ShopError(401, 'Not signed');
    const expected = Buffer.from(signature(obj, paymob.hmacSecret)), given = Buffer.from(hmac.toLowerCase());
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw new ShopError(401, 'Wrong signature');
    const found = orders().find((o) => o.paymobOrderId != null && String(o.paymobOrderId) === String(obj.order && obj.order.id));
    if (!found) return { ignored: 'unknown order' };
    const yes = (v) => v === true || v === 'true';
    if (yes(obj.pending) || yes(obj.is_refunded) || yes(obj.is_voided)) return { ignored: 'nothing to change' };
    if (!['awaiting_payment', 'payment_failed', 'expired'].includes(found.status)) return { ignored: 'already handled' };
    change(found.id, (o, levels) => {
      o.transactionId = obj.id;
      if (!yes(obj.success)) return move(o, 'payment_failed', levels);
      if (Number(obj.amount_cents) !== Math.round(o.total * 100) || obj.currency !== 'EGP') { o.amountWarning = `Paid ${obj.amount_cents / 100} ${obj.currency}`; return undefined; }
      return move(o, 'paid', levels);
    });
    return { ok: true };
  }

  return {
    paymobMissing: paymob.missing,
    products, createOrder, paymobCallback, visit, saveLead, insights,
    publicOrder(id) {
      expire();
      const o = orders().find((x) => x.id === id);
      if (!o) throw new ShopError(404, 'Order not found');
      return { orderId: o.id, status: o.status, method: o.method, total: o.total };
    },
    adminData() { expire(); const list = orders(); return { customers: customers(list, leads()), orders: list.slice().reverse(), stock: stock(), statuses: STATUSES, paymobMissing: paymob.missing, governorates: GOVERNORATES }; },
    setStatus(id, status) {
      if (!STATUSES.includes(status)) throw new ShopError(422, 'Unknown status');
      return change(id, (o, levels) => move(o, status, levels));
    },
    setStock(id, quantity) {
      if (!(content().games || []).some((g) => g.id === id)) throw new ShopError(404, 'Save the game first, then set its quantity');
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > 100000) throw new ShopError(422, 'The quantity must be a whole number, 0 or more');
      const levels = stock(); levels[id] = quantity; write('stock.json', levels);
      return { stock: levels };
    },
  };
}

module.exports = { createShop, signature, ShopError, STATUSES, GOVERNORATES };
