'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const state = { shop: { orders: [], stock: {}, statuses: [], paymobMissing: [], customers: [] }, savedGames: new Set(), content: null, revision: '', dirty: false, page: 'website', section: 'stats', customerFilter: 'all', orderFilter: 'all', canUndo: false, canPublish: false, busy: false };

  // ---------- small helpers (no innerHTML: text from the user is never treated as HTML) ----------
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node) node[k] = v;
      else node.setAttribute(k, v);
    }
    node.append(...children.filter((c) => c != null && c !== false));
    return node;
  }
  const button = (label, onclick, cls = '') => el('button', { type: 'button', className: `btn ${cls}`, onclick }, label);
  const fileUrl = (p) => '/' + p.split('/').map(encodeURIComponent).join('/');

  async function api(method, path, body, raw) {
    const res = await fetch(path, {
      method, credentials: 'same-origin',
      headers: { 'x-blissify-admin': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      // the browser could not reach the server at all
      throw new Error('The dashboard server is not running. Double-click "start-dashboard.bat" in the website folder, keep its window open, then try again. Your unsaved changes are still here.');
    });
    const data = await res.json().catch(() => ({ error: 'The server is not responding' }));
    if (res.status === 401 && path !== '/api/login') showLogin();
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }

  function message(text, kind = 'error') {
    const m = $('message');
    m.textContent = text || ''; m.hidden = !text; m.className = `message ${kind}`;
    if (text) m.scrollIntoView({ block: 'nearest' });
  }
  function status() {
    $('state').textContent = state.busy ? state.busy : state.dirty ? 'You have unsaved changes' : 'All changes saved';
    $('state').classList.toggle('dirty', state.dirty);
    $('save').disabled = !state.dirty || !!state.busy;
    $('undo').disabled = !state.canUndo || !!state.busy;
    const editing = state.page === 'website' || state.page === 'games' || state.dirty;
    $('save').hidden = !editing; $('undo').hidden = !editing; $('state').hidden = !editing;
    $('publish').hidden = !state.canPublish || !editing;
    $('publish').disabled = state.dirty || !!state.busy;
    $('publish').title = state.dirty ? 'Save first' : '';
  }
  const changed = () => { state.dirty = true; status(); };
  // our own "are you sure?" box: browsers can silently block the built-in confirm() popup
  function ask(text, okLabel) {   // answers from the button click
    return new Promise((resolve) => {
      const d = $('confirm-dialog');
      $('confirm-text').textContent = text;
      $('confirm-ok').textContent = okLabel;
      const done = (answer) => { d.close(); resolve(answer); };
      $('confirm-ok').onclick = () => done(true);
      $('confirm-cancel').onclick = () => done(false);
      d.oncancel = () => resolve(false);   // Esc key
      d.showModal();
    });
  }
  async function work(label, fn) {
    if (state.busy) return;
    state.busy = label; status(); message('');
    try { await fn(); }
    catch (e) { message(e.message); }
    finally { state.busy = false; status(); }
  }

  // ---------- files ----------
  const upload = async (kind, blob, ext) => (await api('POST', `/api/upload?kind=${kind}&ext=${ext}`, blob, true)).path;
  const toBlob = (canvas, type, q) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('Could not convert the picture'))), type, q));

  async function loadCanvas(file, max) {
    let bitmap;
    try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      // svg and a few other formats go through an <img>
      const url = URL.createObjectURL(file);
      try { bitmap = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('The browser cannot open this picture (try JPG or PNG)')); i.src = url; }); }
      finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    }
    const w = bitmap.width || 600, h = bitmap.height || 300, k = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
    return c;
  }
  async function uploadImage(kind, file) {
    const canvas = await loadCanvas(file, 1600);
    const blob = await toBlob(canvas, 'image/webp', 0.84);
    return { src: await upload(kind, blob, 'webp'), width: canvas.width, height: canvas.height };
  }
  async function uploadVideo(kind, file) {
    if (!/\.mp4$/i.test(file.name)) throw new Error('The video must be MP4 (for an iPhone MOV: send it to yourself on WhatsApp and download it)');
    if (file.size > 80e6) throw new Error('The video is larger than 80 MB, make it smaller first');
    const url = URL.createObjectURL(file);
    try {
      const video = el('video', { muted: true, preload: 'auto', playsInline: true });
      await new Promise((ok, no) => {
        const timer = setTimeout(() => no(new Error('The browser cannot play this video')), 20000);
        video.onloadeddata = () => { clearTimeout(timer); ok(); };
        video.onerror = () => { clearTimeout(timer); no(new Error('The browser cannot play this video')); };
        video.src = url;
      });
      await new Promise((ok) => { const timer = setTimeout(ok, 3000); video.onseeked = () => { clearTimeout(timer); ok(); }; video.currentTime = Math.min(0.2, video.duration / 2 || 0); });
      const c = document.createElement('canvas');
      const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      const src = await upload(kind, file, 'mp4');
      const poster = await upload(kind, await toBlob(c, 'image/webp', 0.82), 'webp');
      return { src, poster, width: video.videoWidth, height: video.videoHeight };
    } finally { URL.revokeObjectURL(url); }
  }
  function picker(label, accept, onFile, { multiple = false, cls = '' } = {}) {
    const input = el('input', { type: 'file', accept, multiple, hidden: true });
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      for (const f of files) await onFile(f);
    });
    return el('span', {}, button(label, () => input.click(), cls), input);
  }

  // ---------- form pieces ----------
  function field(label, object, key, { area = false, max = 200, hint = '', type = 'text', oninput } = {}) {
    const input = el(area ? 'textarea' : 'input', { value: object[key] || '', maxLength: max, dir: 'auto', ...(area ? { rows: 3 } : { type }) });
    input.addEventListener('input', () => { object[key] = input.value; changed(); if (oninput) oninput(input.value); });
    return el('label', { className: 'field' }, el('span', {}, label), input, hint ? el('small', {}, hint) : null);
  }
  function tools(array, index, name, min = 1) {
    const move = (to) => { const [x] = array.splice(index, 1); array.splice(to, 0, x); changed(); render(); };
    const up = button('▲', () => move(index - 1), 'icon'), down = button('▼', () => move(index + 1), 'icon');
    up.disabled = index === 0; down.disabled = index === array.length - 1;
    up.setAttribute('aria-label', 'Move up'); down.setAttribute('aria-label', 'Move down');
    return el('div', { className: 'tools' }, up, down, button('Delete', async () => {
      if (array.length <= min) return message('At least one item has to stay');
      if (!(await ask(`Delete ${name} from the website?`, 'Delete'))) return;
      array.splice(index, 1); changed(); render();
      message('Deleted. Press Save to update the website.', 'ok');
    }, 'danger'));
  }
  const card = (title, array, index, name, ...body) => el('section', { className: 'card' }, el('div', { className: 'card-head' }, el('h3', {}, title), tools(array, index, name)), ...body);
  const preview = (m) => m.type === 'video'
    ? el('video', { src: fileUrl(m.src), poster: fileUrl(m.poster), controls: true, preload: 'none', className: 'thumb' })
    : el('img', { src: fileUrl(m.src), alt: '', className: 'thumb', loading: 'lazy' });

  // ---------- 1) numbers ----------
  function statsPanel(c) {
    return [
      el('p', { className: 'hint' }, 'The moving yellow strip. The same lines appear in all three places on the website.'),
      ...c.stats.map((value, i) => {
        const holder = { value };
        return el('div', { className: 'line' }, field(`Line ${i + 1}`, holder, 'value', { max: 80, oninput: (v) => { c.stats[i] = v; } }), tools(c.stats, i, 'this line'));
      }),
      button('+ Add a number or line', () => { c.stats.push('100+ New number'); changed(); render(); }, 'add'),
    ];
  }

  // ---------- 2) partners ----------
  const dialog = () => $('logo-dialog');
  async function addLogo(file) {
    if (state.busy) return;
    let source;
    try { source = await loadCanvas(file, 1200); } catch (e) { return message(e.message); }
    const ctx = source.getContext('2d');
    $('logo-remove').checked = !Logo.hasTransparency(ctx.getImageData(0, 0, source.width, source.height));
    $('logo-tolerance').value = 36; $('logo-scale').value = 100;
    $('logo-name').value = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 80);
    const before = $('logo-before'); before.width = source.width; before.height = source.height; before.getContext('2d').drawImage(source, 0, 0);
    let result = null;
    const redraw = () => {
      result = Logo.prepare(source, { remove: $('logo-remove').checked, tolerance: +$('logo-tolerance').value, scale: +$('logo-scale').value });
      const after = $('logo-after');
      after.width = result ? result.width : 160; after.height = 160;
      if (result) after.getContext('2d').drawImage(result, 0, 0);
      $('logo-ok').disabled = !result;
    };
    ['logo-remove', 'logo-tolerance', 'logo-scale'].forEach((id) => { $(id).oninput = redraw; });
    redraw();
    await new Promise((finished) => {
      const d = dialog();
      $('logo-cancel').onclick = () => { d.close(); finished(); };
      d.oncancel = () => finished();   // Esc key
      $('logo-ok').onclick = async () => {
        const name = $('logo-name').value.trim();
        if (!name) return $('logo-name').focus();
        d.close();
        if (result) {
          await work('Uploading the logo…', async () => {
            const src = await upload('partners', await toBlob(result, 'image/webp', 0.92), 'webp');
            state.content.partners.push({ src, name });
            changed(); render();
          });
        }
        finished();
      };
      d.showModal();
    });
  }
  function partnersPanel(c) {
    return [
      el('p', { className: 'hint' }, `${c.partners.length} companies. You can pick several logos at once; each one is shown to you before it is added.`),
      picker('+ Upload a company logo', 'image/png,image/jpeg,image/webp,image/svg+xml', addLogo, { multiple: true, cls: 'add' }),
      el('div', { className: 'logos' }, ...c.partners.map((p, i) => el('section', { className: 'card logo-card' },
        el('div', { className: 'logo-box' }, el('img', { src: fileUrl(p.src), alt: p.name, loading: 'lazy' })),
        field('Name', p, 'name', { max: 80 }), tools(c.partners, i, p.name)))),
    ];
  }

  // ---------- 3) courses ----------
  function coursesPanel(c) {
    const a = c.academy;
    return [
      el('section', { className: 'card' },
        field('Text under the Academy title', a, 'lead', { area: true, max: 300, hint: 'If the number of courses changes, update it here (Five programs...)' }),
        field('Link of the last Book Now button', a, 'finishLink', { max: 600, type: 'url' })),
      ...a.courses.map((course, i) => card(`Course ${i + 1}`, a.courses, i, course.title,
        field('Course name', course, 'title', { max: 70 }),
        field('Description', course, 'description', { area: true, max: 320 }),
        field('Booking link', course, 'link', { max: 600, type: 'url' }))),
      button('+ Add a course', () => {
        a.courses.push({ title: 'New Course', description: 'Write what this course covers.', link: a.finishLink });
        changed(); render();
      }, 'add'),
      el('p', { className: 'hint' }, 'The course name also appears in the footer (Academy) automatically.'),
    ];
  }

  // ---------- 4) testimonials ----------
  function testimonialsPanel(c) {
    const list = c.testimonials;
    const addFile = (kind) => (file) => work(kind === 'video' ? 'Uploading the video…' : 'Uploading the picture…', async () => {
      if (kind === 'video') list.unshift({ type: 'video', ...(await uploadVideo('testimonials', file)) });
      else list.unshift({ type: 'photo', alt: 'blissify client moment', ...(await uploadImage('testimonials', file)) });
      changed(); render();
    });
    return [
      el('p', { className: 'hint' }, 'Shown in the same order as on the website. New items go first; move them with the arrows.'),
      el('div', { className: 'addbar' },
        button('+ Add a written review', () => { list.unshift({ type: 'quote', text: '', name: '', role: '', size: 'auto' }); changed(); render(); }, 'add'),
        picker('+ Add a photo', 'image/*', addFile('photo'), { cls: 'add' }),
        picker('+ Add a video', 'video/mp4', addFile('video'), { cls: 'add' })),
      ...list.map((t, i) => {
        if (t.type === 'quote') {
          return card(`${i + 1}. Review`, list, i, 'this review',
            field('Review text', t, 'text', { area: true, max: 700 }),
            el('div', { className: 'two' }, field('Name', t, 'name', { max: 70 }), field('Job title / company (optional)', t, 'role', { max: 90 })));
        }
        const video = t.type === 'video';
        return card(`${i + 1}. ${video ? 'Video' : 'Photo'}`, list, i, video ? 'this video' : 'this photo',
          preview(video ? t : { ...t, type: 'image' }),
          picker(video ? 'Change video' : 'Change photo', video ? 'video/mp4' : 'image/*', (file) => work('Uploading…', async () => {
            Object.assign(t, video ? await uploadVideo('testimonials', file) : await uploadImage('testimonials', file));
            changed(); render();
          })),
          video ? null : field('Photo description', t, 'alt', { max: 200 }));
      }),
    ];
  }

  // ---------- 5) services ----------
  function newServiceId(c) {
    let id;
    do { id = `service-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`; } while (c.services.some((s) => s.id === id));
    return id;
  }
  function mediaSlot(service, index) {
    const m = service.media[index];
    return el('div', { className: 'slot' },
      el('strong', {}, index ? 'Second picture' : 'First picture'),
      m ? preview(m) : el('p', { className: 'empty' }, 'Nothing yet'),
      picker(m ? 'Change (photo or video)' : 'Upload a photo or video', 'image/*,video/mp4', (file) => work('Uploading…', async () => {
        const alt = `${service.highlight} ${service.title}`.trim();
        service.media[index] = file.type.startsWith('video/') || /\.mp4$/i.test(file.name)
          ? { type: 'video', alt, ...(await uploadVideo('services', file)) }
          : { type: 'image', alt, position: 'center', ...(await uploadImage('services', file)) };
        changed(); render();
      })));
  }
  function servicesPanel(c) {
    return [
      el('p', { className: 'hint' }, 'The service name is added automatically to the footer (Services) and to the contact form.'),
      ...c.services.map((s, i) => card(`Service ${i + 1}`, c.services, i, `${s.highlight} ${s.title}`,
        el('div', { className: 'two' },
          field('First word of the title (shown in yellow)', s, 'highlight', { max: 30 }),
          field('Rest of the title', s, 'title', { max: 70 })),
        field('Highlight line', s, 'tagline', { max: 90 }),
        field('Description', s, 'lead', { area: true, max: 400 }),
        el('div', { className: 'two' },
          field('Button text', s, 'button', { max: 40 }),
          field('Name in the contact form', s, 'contactName', { max: 40 })),
        el('div', { className: 'two' }, mediaSlot(s, 0), mediaSlot(s, 1)))),
      button('+ Add a new service', () => {
        c.services.push({ id: newServiceId(c), highlight: '', title: '', tagline: '', lead: '', button: 'Contact Us', contactName: '', footerRank: Math.max(...c.services.map((s) => s.footerRank)) + 1, media: [null, null] });
        changed(); render();
        $('panel').lastElementChild.previousElementSibling.scrollIntoView({ behavior: 'smooth' });
      }, 'add'),
    ];
  }

  // ---------- shop data (orders and quantities are saved at once, not with the Save button) ----------
  async function loadShop() { state.shop = await api('GET', '/api/orders'); }

  function stockField(game) {
    if (!state.savedGames.has(game.id)) return el('p', { className: 'hint' }, 'Press Save, then set how many are available.');
    const input = el('input', { type: 'number', min: '0', step: '1', value: state.shop.stock[game.id] || 0 });
    const update = button('Update quantity', () => work('Updating…', async () => {
      const data = await api('PUT', '/api/stock', { id: game.id, quantity: Number(input.value) });
      state.shop.stock = data.stock;
      render();
      message(`Quantity updated: ${data.stock[game.id]} available now.`, 'ok');
    }));
    const left = state.shop.stock[game.id] || 0;
    return el('div', { className: 'line stock' },
      el('label', { className: 'field' }, el('span', {}, left ? 'Available now (goes down with each order)' : 'Available now: sold out on the website'), input), update);
  }

  // write a price, choose one or more governorates, press Apply
  function deliveryPrices(s) {
    if (!s.deliveryFees) s.deliveryFees = {};
    if (!state.picked) state.picked = new Set();
    const all = state.shop.governorates || [];
    const price = el('input', { type: 'number', min: '0', step: 'any', value: state.price || '', placeholder: 'For example 60' });
    price.oninput = () => { state.price = price.value; };
    const chips = all.map((g) => {
      const own = Object.prototype.hasOwnProperty.call(s.deliveryFees, g);
      const chip = el('button', { type: 'button', className: state.picked.has(g) ? 'active' : '' }, own ? `${g} · ${s.deliveryFees[g]} EGP` : g);
      chip.setAttribute('aria-pressed', String(state.picked.has(g)));
      chip.onclick = () => {
        const on = !state.picked.has(g);
        if (on) state.picked.add(g); else state.picked.delete(g);
        chip.className = on ? 'active' : ''; chip.setAttribute('aria-pressed', String(on));
      };
      return chip;
    });
    const done = (text) => { state.picked.clear(); changed(); render(); message(text, 'ok'); };
    return el('div', { className: 'delivery' },
      el('h4', {}, 'Delivery price by governorate'),
      el('label', { className: 'field' }, el('span', {}, '1. Price (EGP)'), price),
      el('p', { className: 'hint' }, '2. Choose the governorates that pay this price (you can choose several):'),
      el('div', { className: 'chips inline' }, ...chips),
      el('div', { className: 'tools' },
        button('Select all', () => { all.forEach((g) => state.picked.add(g)); render(); }),
        button('Clear selection', () => { state.picked.clear(); render(); }),
        button('3. Apply price', () => {
          const value = Number(price.value);
          if (price.value === '' || !(value >= 0)) return message('Write the price first');
          if (!state.picked.size) return message('Choose at least one governorate');
          const n = state.picked.size;
          state.picked.forEach((g) => { s.deliveryFees[g] = value; });
          return done(`${n} governorate(s) now cost ${value} EGP. Press Save to update the website.`);
        }, 'primary'),
        button('Back to the general price', () => {
          if (!state.picked.size) return message('Choose at least one governorate');
          state.picked.forEach((g) => { delete s.deliveryFees[g]; });
          return done('Done. Press Save to update the website.');
        })));
  }

  function shopSettings(c) {
    const s = c.shop;
    const fee = el('input', { type: 'number', min: '0', step: 'any', value: s.deliveryFee });
    fee.oninput = () => { s.deliveryFee = Number(fee.value || 0); changed(); };
    const missing = state.shop.paymobMissing;
    return el('section', { className: 'card' },
      el('h3', {}, 'Payment and delivery'),
      el('label', { className: 'field' }, el('span', {}, 'General delivery fee (EGP), for governorates without their own price'), fee),
      deliveryPrices(s),
      field('InstaPay payment link', s, 'instapayLink', { max: 300, type: 'url', hint: 'From your InstaPay app (https://ipn.eg/...). The customer sees a "Tap here to pay with InstaPay" button that opens it.' }),
      field('InstaPay number', s, 'instapayAddress', { max: 80, hint: 'Optional, shown next to the button. InstaPay is offered when the link or the number is filled.' }),
      el('p', { className: 'hint' }, 'Cash on delivery is off. It is offered only when the .env file has CASH_ON_DELIVERY=1.'),
      el('p', { className: 'hint' }, missing.length ? `Paymob is not offered yet. Missing in the .env file: ${missing.join(', ')}` : 'Paymob is ready.'));
  }

  const STATUS_NAMES = { new: 'New (cash on delivery)', awaiting_transfer: 'Waiting for InstaPay transfer', awaiting_payment: 'Waiting for online payment', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', payment_failed: 'Payment failed', expired: 'Not paid in time' };
  const METHOD_NAMES = { cod: 'Cash on delivery', instapay: 'InstaPay', paymob: 'Paymob (online)' };

  // money received: marked paid, or moved on after an online payment, or cash handed over on delivery
  const isPaid = (o) => o.status === 'paid' || o.status === 'delivered' || (o.status === 'shipped' && o.method !== 'cod');
  // waiting for us: an InstaPay transfer has to be checked, then marked as paid
  const needsApproval = (o) => o.status === 'awaiting_transfer';

  function ordersPanel() {
    const refresh = button('Refresh', () => work('Loading…', async () => { await loadShop(); render(); }), 'add');
    const all = state.shop.orders;
    const main = [['all', 'All', () => true], ['paid', 'Paid', isPaid], ['approval', 'Needs approval', needsApproval]];
    const current = main.find((m) => m[0] === state.orderFilter);
    const match = current ? current[2] : (o) => o.status === state.orderFilter;
    const list = all.filter(match);
    const setStatus = (o, status) => work('Updating…', async () => { state.shop = await api('PUT', '/api/orders', { id: o.id, status }); render(); });

    const chips = el('div', { className: 'chips inline', role: 'group', 'aria-label': 'Which orders' }, ...main.map(([id, label, test]) => {
      const b = el('button', { type: 'button', className: id === state.orderFilter ? 'active' : '', onclick: () => { state.orderFilter = id; render(); } }, `${label} (${all.filter(test).length})`);
      b.setAttribute('aria-pressed', String(id === state.orderFilter));
      return b;
    }));
    const byStatus = el('select', {}, el('option', { value: '' }, 'Filter by status…'),
      ...state.shop.statuses.map((s) => el('option', { value: s }, `${STATUS_NAMES[s] || s} (${all.filter((o) => o.status === s).length})`)));
    byStatus.value = current ? '' : state.orderFilter;
    byStatus.setAttribute('aria-label', 'Filter by status');
    byStatus.onchange = () => { state.orderFilter = byStatus.value || 'all'; render(); };
    const sum = list.reduce((n, o) => n + Math.round(o.total * 100), 0) / 100;

    return [
      el('div', { className: 'filters' }, chips, byStatus, refresh),
      el('p', { className: 'hint' }, 'Newest first. "Needs approval": check that the InstaPay money arrived, then press Mark as paid. "Paid" also counts delivered orders and shipped online orders. Changing a status saves at once; Cancelled puts the quantity back.'),
      el('strong', {}, `${list.length} ${list.length === 1 ? 'order' : 'orders'} · ${amount(sum)}`),
      list.length ? null : el('p', { className: 'empty' }, all.length ? 'No orders in this filter' : 'No orders yet'),
      ...list.map((o) => {
        const select = el('select', {}, ...state.shop.statuses.map((s) => el('option', { value: s }, STATUS_NAMES[s] || s)));
        select.value = o.status;
        select.setAttribute('aria-label', 'Order status');
        select.onchange = async () => {
          if (!(await ask(`Change order ${o.id} to "${STATUS_NAMES[select.value]}"?`, 'Change'))) { select.value = o.status; return; }
          setStatus(o, select.value);
        };
        const approve = needsApproval(o) ? button('Mark as paid', async () => {
          if (await ask(`Did ${amount(o.total)} arrive for order ${o.id}? It will be marked as paid.`, 'Mark as paid')) setStatus(o, 'paid');
        }, 'primary') : null;
        const c = o.customer;
        const row = (label, value) => (value ? el('div', {}, el('b', {}, label + ': '), el('span', { dir: 'auto' }, value)) : null);
        return el('section', { className: 'card order' },
          el('div', { className: 'card-head' }, el('h3', {}, `${o.id} · ${o.total.toLocaleString('en-US')} EGP`), el('div', { className: 'actions' }, approve, select)),
          row('Date', new Date(o.createdAt).toLocaleString('en-GB')),
          row('Products', o.items.map((i) => `${i.qty} x ${i.name}`).join(', ')),
          row('Payment', METHOD_NAMES[o.method]),
          row('InstaPay sent from', c.transferRef),
          row('Customer', c.name), row('Mobile', c.phone), row('Email', c.email),
          row('Address', `${c.address}, ${c.city}, ${c.governorate}`), row('Notes', c.notes),
          row('Warning', [o.amountWarning, o.stockWarning && 'check the quantity: not enough was left'].filter(Boolean).join(' · ')));
      }),
    ];
  }

  // ---------- insights and customers ----------
  const amount = (n) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} EGP`;
  const refreshButton = () => button('Refresh', () => work('Loading…', async () => { await loadShop(); render(); }), 'add');

  const insightsPanel = () => Insights.panel({ el, button, api, message });

  function customersPanel() {
    const everyone = state.shop.customers;
    const groups = [['all', 'Everyone'], ['bought', 'Bought'], ['stuck', 'Stuck at payment'], ['form', 'Filled the form, did not order'], ['cancelled', 'Cancelled']];
    const count = (id) => (id === 'all' ? everyone.length : everyone.filter((p) => p.group === id).length);
    const shown = groups.filter(([id]) => id !== 'cancelled' || count(id));
    if (!shown.some((g) => g[0] === state.customerFilter)) state.customerFilter = 'all';
    const list = state.customerFilter === 'all' ? everyone : everyone.filter((p) => p.group === state.customerFilter);
    const row = (label, value) => (value ? el('div', {}, el('b', {}, label + ': '), el('span', { dir: 'auto' }, value)) : null);
    const basket = (items) => Object.entries(items).map(([name, qty]) => `${qty} x ${name}`).join(', ');
    const badge = (p) => (p.group === 'bought' ? `Bought · ${amount(p.spent)}` : groups.find((g) => g[0] === p.group)[1]);
    return [
      el('div', { className: 'chips inline', role: 'group', 'aria-label': 'Which customers' }, ...shown.map(([id, label]) => {
        const b = el('button', { type: 'button', className: id === state.customerFilter ? 'active' : '', onclick: () => { state.customerFilter = id; render(); } }, `${label} (${count(id)})`);
        b.setAttribute('aria-pressed', String(id === state.customerFilter));
        return b;
      })),
      refreshButton(),
      el('p', { className: 'hint' }, 'Stuck at payment: pressed the order button but the money has not arrived (waiting, failed or too late). Filled the form: typed a mobile number and never pressed the button (kept for 90 days).'),
      list.length ? null : el('p', { className: 'empty' }, 'Nobody here yet'),
      ...list.map((p) => el('section', { className: 'card order' },
        el('div', { className: 'card-head' }, el('h3', { dir: 'auto' }, p.name || p.phone), el('span', { className: `badge ${p.group}` }, badge(p))),
        row('Mobile', p.phone), row('Email', p.email),
        row('Address', [p.address, p.city, p.governorate].filter(Boolean).join(', ')),
        p.group === 'bought' ? row('Bought', basket(p.products))
          : row(p.group === 'form' ? 'Was looking at' : 'Wanted to buy', basket(p.wanted) + (p.wantedValue ? ` (${amount(p.wantedValue)})` : '')),
        p.group === 'bought' ? row('Orders', String(p.orders)) : p.group === 'form' ? null : row('Last status', STATUS_NAMES[p.lastStatus] || p.lastStatus),
        p.group === 'bought' && Object.keys(p.wanted).length ? row('Also tried, not completed', basket(p.wanted)) : null,
        row(p.group === 'form' ? 'Last typed' : 'Last order', new Date(p.lastOrder).toLocaleString('en-GB')))),
    ];
  }

  // ---------- 6) games shop ----------
  const round2 = (n) => Math.round(n * 100) / 100;
  const egp = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} EGP`;

  function priceFields(game) {
    const number = (label, value, props = {}) => {
      const input = el('input', { type: 'number', min: '0', step: 'any', value: value == null ? '' : value, ...props });
      return { input, node: el('label', { className: 'field' }, el('span', {}, label), input) };
    };
    const current = () => (game.oldPrice && game.price && game.oldPrice > game.price ? Math.round((1 - game.price / game.oldPrice) * 100) : '');
    const old = number('Old price (EGP) - optional', game.oldPrice);
    const off = number('Discount %', current(), { max: '99' });
    const now = number('New price (EGP)', game.price);
    const result = el('p', { className: 'hint' });
    const read = (f) => (f.input.value === '' ? null : Number(f.input.value));
    const show = () => {
      result.textContent = !game.price ? 'Write the new price.'
        : game.oldPrice && game.oldPrice <= game.price ? 'The old price must be higher than the new price.'
          : current() ? `On the website: ${current()}% OFF, ${egp(game.oldPrice)} crossed out, ${egp(game.price)}`
            : `On the website: ${egp(game.price)} (no discount)`;
    };
    // the three boxes follow each other: write a price or a discount, the rest is worked out
    // whichever was typed last (a discount or a new price) is kept when the old price changes
    let wanted = null;
    const applyDiscount = () => { game.price = round2(game.oldPrice * (1 - wanted / 100)); now.input.value = game.price; };
    old.input.oninput = () => {
      game.oldPrice = read(old);
      if (wanted && game.oldPrice) applyDiscount();
      off.input.value = wanted || current(); changed(); show();
    };
    now.input.oninput = () => { wanted = null; game.price = read(now); off.input.value = current(); changed(); show(); };
    off.input.oninput = () => {
      const d = read(off);
      if (d === null || d <= 0 || d >= 100) {
        // discount removed: back to the full price
        wanted = null;
        if (game.oldPrice) { game.price = game.oldPrice; game.oldPrice = null; now.input.value = game.price; old.input.value = ''; }
      } else {
        wanted = d;
        // without an old price yet, the price typed so far becomes the old one
        if (!game.oldPrice && game.price) { game.oldPrice = game.price; old.input.value = game.oldPrice; }
        if (game.oldPrice) applyDiscount();
      }
      changed(); show();
    };
    show();
    return el('div', {}, el('div', { className: 'three' }, old.node, off.node, now.node), result);
  }

  function gamePictures(game) {
    return el('div', { className: 'slot' },
      el('strong', {}, 'Pictures (the first one is the main picture, up to 8)'),
      el('div', { className: 'pictures' }, ...game.images.map((m, i) => el('div', { className: 'picture' },
        el('img', { src: fileUrl(m.src), alt: '', className: 'thumb', loading: 'lazy' }),
        tools(game.images, i, 'this picture', 0)))),
      game.images.length ? null : el('p', { className: 'empty' }, 'No pictures yet'),
      picker('+ Add pictures', 'image/*', (file) => {
        if (game.images.length >= 8) return message('A game can have 8 pictures at most');
        return work('Uploading the picture…', async () => {
          game.images.push(await uploadImage('games', file));
          changed(); render();
        });
      }, { multiple: true }));
  }

  // how the game shows on the Games page: its animation, circle colour and extra writing
  function choiceField(label, object, key, options, hint) {
    const select = el('select', {}, ...options.map(([value, name]) => el('option', { value }, name)));
    select.value = object[key] || '';
    select.onchange = () => { object[key] = select.value; changed(); render(); };
    return el('label', { className: 'field' }, el('span', {}, label), select, hint ? el('small', { className: 'hint' }, hint) : null);
  }
  function pageLook(g) {
    for (const key of ['animation', 'colour', 'label', 'note', 'questions']) if (g[key] == null) g[key] = '';
    return [
      choiceField('Animation on the Games page', g, 'animation', [['', 'None: show the photos'], ['double', 'Double Game: cards that turn to their questions'], ['last7', 'The Last 7: the box opens and the cards rise']]),
      choiceField('Circle colour', g, 'colour', [['', 'Automatic'], ['red', 'Red'], ['yellow', 'Yellow'], ['purple', 'Purple']]),
      field('Small label above the name', g, 'label', { max: 40 }),
      field('Highlight lines', g, 'note', { area: true, max: 300, hint: 'One per line. Text before a colon shows in yellow.' }),
      ...(g.animation === 'double' ? [field('Card questions', g, 'questions', { area: true, max: 4000, hint: 'One question per line. Leave empty to use the five starting questions.' })] : []),
    ];
  }

  function gamesPanel(c) {
    return [
      el('p', { className: 'hint' }, 'These show on the Games page of the website. Press Save after editing.'),
      shopSettings(c),
      el('div', { className: 'addbar' },
        button('+ Add a game or product', () => {
          let id;
          do { id = `game-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`; } while (c.games.some((g) => g.id === id));
          c.games.unshift({ id, name: '', description: '', price: null, oldPrice: null, animation: '', colour: '', label: '', note: '', questions: '', images: [] });
          changed(); render();
        }, 'add'),
        el('a', { className: 'btn', href: '/games.html', target: '_blank', rel: 'noopener' }, 'Open the Games page')),
      ...c.games.map((g, i) => {
        const section = el('section', { className: 'card' },
          el('div', { className: 'card-head' }, el('h3', {}, g.name || 'New game'), tools(c.games, i, g.name || 'this game', 0)),
          field('Name', g, 'name', { max: 80 }),
          field('Description', g, 'description', { area: true, max: 1200 }),
          priceFields(g),
          stockField(g),
          gamePictures(g),
          ...pageLook(g));
        return section;
      }),
    ];
  }

  // the sidebar: one "Website" page (with its own sections), then the store pages
  const SECTIONS = [
    ['stats', 'Numbers', statsPanel], ['partners', 'Partners', partnersPanel], ['courses', 'Courses', coursesPanel],
    ['testimonials', 'Testimonials', testimonialsPanel], ['services', 'Services', servicesPanel],
  ];
  const PAGES = [
    ['website', 'Website', null, 'M3 5h18v14H3z M3 9h18 M7 7h.01'],
    ['games', 'Games', gamesPanel, 'M7 8h10a5 5 0 0 1 0 10l-2-2H9l-2 2A5 5 0 0 1 7 8z M8 11v4 M6 13h4 M16 12h.01 M18 14h.01'],
    ['insights', 'Insights', insightsPanel, 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2'],
    ['orders', 'Orders', ordersPanel, 'M6 3h12l2 5v13H4V8z M4 8h16 M9 12h6'],
    ['customers', 'Customers', customersPanel, 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21a7 7 0 0 1 14 0 M17 4a4 4 0 0 1 0 7 M22 21a7 7 0 0 0-5-6.7'],
  ];
  function icon(d) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p);
    return s;
  }
  function open(page, section) {
    state.page = page;
    if (section) state.section = section;
    message(''); render(); window.scrollTo(0, 0);
    // new orders arrive while the page is open
    if (['games', 'orders', 'customers'].includes(page)) loadShop().then(() => { if (state.page === page && !$('panel').contains(document.activeElement)) render(); }).catch((e) => message(e.message));
  }
  function render() {
    if (!state.content.games) state.content.games = [];
    if (!state.content.shop) state.content.shop = { deliveryFee: 0, deliveryFees: {}, instapayAddress: '', instapayLink: '' };
    $('tabs').replaceChildren(...PAGES.flatMap(([id, label, , path]) => {
      const b = el('button', { type: 'button', className: id === state.page ? 'active' : '', onclick: () => open(id) }, icon(path), el('span', {}, label));
      b.setAttribute('aria-current', id === state.page ? 'page' : 'false');
      return id === 'games' ? [el('h4', {}, 'Store'), b] : [b];
    }));
    const current = PAGES.find((p) => p[0] === state.page);
    const website = state.page === 'website';
    $('title').textContent = current[1];
    $('filters').hidden = !website;
    $('filters').replaceChildren(...SECTIONS.map(([id, label]) => {
      const b = el('button', { type: 'button', className: id === state.section ? 'active' : '', onclick: () => open('website', id) }, label);
      b.setAttribute('aria-pressed', String(id === state.section));
      return b;
    }));
    const screen = website ? SECTIONS.find((s) => s[0] === state.section)[2] : current[2];
    const y = window.scrollY;
    $('panel').replaceChildren(...screen(state.content).filter(Boolean));
    window.scrollTo(0, y);
    status();
  }

  // ---------- load / save ----------
  let hasUsers = true;
  function showLogin() {
    $('app').hidden = true; $('login').hidden = false;
    $('login-fields').hidden = !hasUsers; $('no-user').hidden = hasUsers;
    if (hasUsers) $('username').focus();
  }
  async function load() {
    const data = await api('GET', '/api/content');
    Object.assign(state, { content: data.content, revision: data.revision, canUndo: data.canUndo, canPublish: data.canPublish, dirty: false, savedGames: new Set((data.content.games || []).map((g) => g.id)) });
    await loadShop();
    $('login').hidden = true; $('app').hidden = false;
    render();
  }
  $('save').onclick = () => work('Saving…', async () => {
    if (state.content.services.some((s) => !s.media[0] || !s.media[1])) throw new Error('Every service needs two pictures (or videos)');
    const data = await api('PUT', '/api/content', { content: state.content, revision: state.revision });
    Object.assign(state, { content: data.content, revision: data.revision, canUndo: data.canUndo, dirty: false, savedGames: new Set(data.content.games.map((g) => g.id)) });
    render();
    message('Saved. Open the website to see the change.', 'ok');
  });
  $('undo').onclick = async () => {
    if (!(await ask('Put the website back to how it was before the last save?', 'Undo last save'))) return;
    work('Restoring…', async () => {
      const data = await api('POST', '/api/undo');
      Object.assign(state, { content: data.content, revision: data.revision, canUndo: data.canUndo, dirty: false, savedGames: new Set(data.content.games.map((g) => g.id)) });
      render();
      message('The previous version is back.', 'ok');
    });
  };
  $('publish').onclick = async () => {
    if (!(await ask('Publish the changes to GitHub? If the website is connected to it, visitors will see them.', 'Publish'))) return;
    work('Publishing…', async () => {
      const data = await api('POST', '/api/publish');
      message(data.changed ? 'Published to GitHub.' : 'No new changes; the last saved version was pushed.', 'ok');
    });
  };
  $('logout').onclick = async () => { await api('POST', '/api/logout'); showLogin(); };
  $('login').onsubmit = async (e) => {
    e.preventDefault();
    $('login-error').textContent = '';
    try {
      const me = await api('POST', '/api/login', { username: $('username').value, password: $('password').value });
      $('password').value = ''; $('whoami').textContent = me.user; $('logout').hidden = false; await load();
    }
    catch (err) { $('login-error').textContent = err.message; }
  };
  addEventListener('beforeunload', (e) => { if (state.dirty) e.preventDefault(); });

  (async function start() {
    try {
      const s = await api('GET', '/api/session');
      hasUsers = s.hasUsers;
      $('logout').hidden = !s.needsLogin; $('whoami').textContent = s.user;
      if (s.signedIn) await load(); else showLogin();
    } catch (e) { $('app').hidden = false; message(e.message); }
  })();
})();
