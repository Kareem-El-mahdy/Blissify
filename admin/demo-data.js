'use strict';
// Rebuilds public/demo-data.json: made-up games, orders and visits for the view-only dashboard shown on
// a static host. It runs the real shop code on a temporary folder; your own orders are never read.
//   node admin/demo-data.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createShop } = require('./lib/shop');

const SITE = path.resolve(__dirname, '..');
const DAY = 86400000;
const picture = (src) => [{ src, width: 1600, height: 1067 }];
const games = [
  { id: 'game-sample-box', name: 'Sample Team Box', description: 'A made-up product, shown only in this demo.', price: 450, oldPrice: 600, images: picture('assets/photos/hero/05-team.webp') },
  { id: 'game-sample-cards', name: 'Sample Card Game', description: 'A made-up product, shown only in this demo.', price: 250, oldPrice: null, images: picture('assets/photos/hero/07-meeting.webp') },
];
const settings = { deliveryFee: 60, instapayAddress: 'demo@instapay' };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blissify-demo-'));
  try {
    const content = JSON.parse(fs.readFileSync(path.join(SITE, 'content', 'site.json'), 'utf8'));
    fs.mkdirSync(path.join(root, 'content'));
    fs.writeFileSync(path.join(root, 'content', 'site.json'), JSON.stringify({ ...content, games, shop: settings }));
    const today = Date.now();
    let time = today - 29 * DAY;
    const shop = createShop({ root, now: () => time });
    games.forEach((g, i) => shop.setStock(g.id, [60, 45][i]));

    let person = 0, order = 0;
    for (let d = 29; d >= 0; d--) {
      time = today - d * DAY - 3 * 3600000;
      const visitors = 9 + ((29 - d) * 7) % 13;
      for (let v = 0; v < visitors; v++) {
        const visitor = (d * 100 + v + 1).toString(16).padStart(24, '0'), game = games[(v + d) % 3 === 0 ? 1 : 0].id;
        shop.visit({ step: 'page', visitor });
        if (v % 4 !== 3) shop.visit({ step: 'game', game, visitor });
        if (v % 5 === 0) shop.visit({ step: 'form', game, visitor });
      }
      const customer = (n) => ({ name: `Sample Customer ${n}`, phone: `010000000${String(n).padStart(2, '0')}`, email: `sample${n}@example.com`, governorate: n % 2 ? 'Cairo' : 'Giza', city: 'Sample city', address: `${n} Sample Street`, notes: '', transferRef: '' });
      for (let k = 0; k < [1, 0, 2, 1, 0, 1][d % 6]; k++) {
        person += 1; order += 1;
        const method = order % 3 === 0 ? 'instapay' : 'cod';
        const done = await shop.createOrder({ method, customer: customer(person), items: [{ id: games[order % 4 === 0 ? 1 : 0].id, qty: 1 + (order % 5 === 0 ? 1 : 0) }] });
        if (d > 2) {
          const status = order % 9 === 0 ? 'cancelled' : method === 'instapay' ? (order % 2 ? 'paid' : 'delivered') : order % 2 ? 'delivered' : 'shipped';
          shop.setStatus(done.orderId, status);
        }
      }
      if (d % 4 === 1) { person += 1; shop.saveLead({ ...customer(person), game: games[d % 2].id, qty: 1 }); }
    }
    time = today;

    const ids = games.map((g) => g.id);
    const subsets = [null, [], [ids[0]], [ids[1]], ids];
    const insights = {};
    for (const days of [0, 7, 30, 90]) {
      for (const chosen of subsets) insights[`${days}|${chosen === null ? '*' : [...chosen].sort().join(',')}`] = shop.insights({ days, games: chosen });
    }
    const out = { note: 'Made-up sample data for the view-only demo. Not real customers.', games, shop: settings, orders: shop.adminData(), insights };
    fs.writeFileSync(path.join(__dirname, 'public', 'demo-data.json'), JSON.stringify(out) + '\n');
    console.log(`public/demo-data.json written: ${out.orders.orders.length} sample orders, ${out.orders.customers.length} sample customers`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
