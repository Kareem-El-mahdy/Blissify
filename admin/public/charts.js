'use strict';
// The Insights screen: filters, daily charts, the share donut and the tables. Plain SVG, no libraries.
(function (global) {
  // validated for colour-blind separation on white: red, indigo, amber, teal, purple
  const COLORS = ['#ef4242', '#4b45c6', '#d99a00', '#0f9d8a', '#8a4fd3'];
  const OTHER = '#9a98b5';
  const CHARTS = [['daily', 'Per day'], ['share', 'Share by game']];
  const MEASURES = [['sales', 'Sales (EGP)'], ['units', 'Units sold']];
  const RANGES = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [0, 'All time']];

  const choice = { days: 30, games: null, measure: 'sales', charts: CHARTS.map((c) => c[0]) };   // games: null = all
  try {
    const saved = JSON.parse(localStorage.getItem('blissify-insights-2') || '{}');
    if (RANGES.some((r) => r[0] === saved.days)) choice.days = saved.days;
    if (Array.isArray(saved.charts)) choice.charts = saved.charts.filter((c) => CHARTS.some((x) => x[0] === c));
    if (MEASURES.some((m) => m[0] === saved.measure)) choice.measure = saved.measure;
  } catch { /* private window: defaults are fine */ }
  const remember = () => { try { localStorage.setItem('blissify-insights-2', JSON.stringify({ days: choice.days, measure: choice.measure, charts: choice.charts })); } catch { /* ignore */ } };

  const number = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const money = (n) => `${number(n)} EGP`;
  const short = (n) => (n >= 1000 ? `${number(Math.round(n / 100) / 10)}K` : number(n));
  const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  function svg(tag, attrs = {}, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.append(...children);
    return node;
  }

  function panel({ el, button, api, message }) {
    const only = new Set();      // colours picked in the daily chart (empty = all)
    let tableDay = 'total';      // 'total' or one date
    let tableGames = null;       // games shown in the table (null = all)
    const output = el('div', { className: 'insights' });
    let ticket = 0, data = null;

    // ---------- filters ----------
    function dropdown(label, items, isOn, toggle, summary) {
      const head = el('summary', {});
      const list = el('div', { className: 'drop-list' });
      const refresh = () => {
        head.textContent = `${label}: ${summary()}`;
        list.replaceChildren(...items().map(([id, name, color]) => {
          const box = el('input', { type: 'checkbox', checked: isOn(id) });
          box.onchange = () => { toggle(id, box.checked); refresh(); };
          const dot = color ? el('i', { className: 'dot' }) : null;
          if (dot) dot.style.background = color;
          return el('label', {}, box, dot, el('span', { dir: 'auto' }, name));
        }));
      };
      refresh();
      return { node: el('details', { className: 'drop' }, head, list), refresh };
    }
    const allGames = () => (data ? data.allGames : []);
    const colorOf = (index) => (index < COLORS.length ? COLORS[index] : OTHER);
    const gamesDrop = dropdown('Games',
      () => [['all', 'All games'], ...allGames().map((g) => [g.id, g.name, colorOf(g.index)])],
      (id) => (id === 'all' ? choice.games === null : choice.games === null || choice.games.includes(id)),
      (id, on) => {
        if (id === 'all') choice.games = on ? null : [];
        else {
          const now = new Set(choice.games === null ? allGames().map((g) => g.id) : choice.games);
          if (on) now.add(id); else now.delete(id);
          choice.games = now.size === allGames().length ? null : [...now];
        }
        load();
      },
      () => {
        if (choice.games === null) return 'All';
        if (choice.games.length === 1) return (allGames().find((g) => g.id === choice.games[0]) || { name: '1' }).name;
        return `${choice.games.length} selected`;
      });
    const chartsDrop = dropdown('Charts', () => CHARTS,
      (id) => choice.charts.includes(id),
      (id, on) => { choice.charts = CHARTS.map((c) => c[0]).filter((c) => (c === id ? on : choice.charts.includes(c))); remember(); draw(); },
      () => (choice.charts.length === CHARTS.length ? 'All' : `${choice.charts.length} selected`));
    const range = el('select', {}, ...RANGES.map(([v, name]) => el('option', { value: v }, name)));
    range.value = choice.days;
    range.setAttribute('aria-label', 'Period');
    range.onchange = () => { choice.days = Number(range.value); remember(); load(); };
    const measure = el('select', {}, ...MEASURES.map(([v, name]) => el('option', { value: v }, `Show: ${name}`)));
    measure.value = choice.measure;
    measure.setAttribute('aria-label', 'What to show');
    measure.onchange = () => { choice.measure = measure.value; remember(); draw(); };
    const filters = el('div', { className: 'filters' }, range, measure, gamesDrop.node, chartsDrop.node, button('Refresh', () => load()));

    // ---------- loading ----------
    async function load() {
      const mine = ++ticket;
      output.classList.add('loading');
      try {
        const query = `days=${choice.days}${choice.games === null ? '' : `&games=${choice.games.join(',')}`}`;
        const answer = await api('GET', `/api/insights?${query}`);
        if (mine !== ticket) return;
        data = answer;
        gamesDrop.refresh();
        draw();
      } catch (e) { message(e.message); }
      finally { if (mine === ticket) output.classList.remove('loading'); }
    }

    // one series per game (the sixth and later share one grey "Other games" series)
    function series() {
      const own = data.games.filter((g) => g.index < COLORS.length).map((g) => ({ name: g.name, color: colorOf(g.index), ids: [g.id] }));
      const rest = data.games.filter((g) => g.index >= COLORS.length);
      if (rest.length) own.push({ name: rest.length === 1 ? rest[0].name : 'Other games', color: OTHER, ids: rest.map((g) => g.id) });
      return own;
    }
    const valueOf = (row, s, key) => s.ids.reduce((n, id) => n + ((row.values[id] || {})[key] || 0), 0);

    // the legend is also the colour filter: click a colour to see only it, click again to bring the rest back
    function legend(all, picked, redraw) {
      if (all.length < 2) return null;
      const items = all.map((s) => {
        const dot = el('i', { className: 'dot' });
        dot.style.background = s.color;
        const b = el('button', { type: 'button', className: picked.includes(s) ? '' : 'off', onclick: () => {
          const key = s.ids[0];
          if (only.has(key)) only.delete(key); else only.add(key);
          if (only.size >= all.length) only.clear();
          redraw();
        } }, dot, el('span', { dir: 'auto' }, s.name));
        b.setAttribute('aria-pressed', String(only.has(s.ids[0])));
        return el('li', {}, b);
      });
      if (only.size) items.push(el('li', {}, el('button', { type: 'button', className: 'reset', onclick: () => { only.clear(); redraw(); } }, 'Show all')));
      return el('div', {}, el('ul', { className: 'legend' }, ...items), el('small', { className: 'hint' }, 'Click a colour to show only that game.'));
    }

    // ---------- stacked bars, one column per day ----------
    function bars(title, key, format, whole) {
      const all = series(), rows = data.daily;
      const chosen = all.filter((s) => only.has(s.ids[0]));
      const list = chosen.length ? chosen : all;
      const totals = rows.map((r) => list.reduce((n, s) => n + valueOf(r, s, key), 0));
      const peak = Math.max(0, ...totals);
      const box = el('div', { className: 'plot' }), tip = el('div', { className: 'tip', hidden: true });
      const redraw = () => { const next = bars(title, key, format, whole); card.replaceWith(next); next.paint(); };
      const card = el('section', { className: 'card chart' }, el('h3', {}, title), legend(all, list, redraw),
        peak ? null : el('p', { className: 'hint' }, 'No sales in this period yet.'), el('div', { className: 'chart-wrap' }, box, tip), table(list, key, format));

      card.paint = () => {
        const left = 52, right = 26, top = 12, bottom = 26, height = 260;
        const width = Math.max(box.clientWidth || 600, rows.length * 9 + left + right);
        const step = peak ? niceStep(peak / 4, whole) : 1;
        const max = peak ? step * Math.ceil(peak / step) : 4;
        const plotH = height - top - bottom, band = (width - left - right) / rows.length;
        const thick = Math.max(3, Math.min(24, band * 0.65));
        const y = (v) => top + plotH - (v / max) * plotH;
        const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}, one column per day` });
        for (let v = 0; v <= max + 1e-9; v += step) {
          root.append(svg('line', { x1: left, x2: width - right, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }),
            svg('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, short(Math.round(v * 100) / 100)));
        }
        const every = Math.max(1, Math.ceil(62 / band));
        rows.forEach((row, i) => {
          const cx = left + band * i + band / 2;
          const parts = list.map((s) => ({ s, v: valueOf(row, s, key) })).filter((p) => p.v > 0);
          const column = svg('g', { class: 'column' });
          let base = 0;
          parts.forEach((p, n) => {
            const bottomY = y(base) - (n ? 2 : 0), topY = Math.min(y(base + p.v), bottomY - 1), x = cx - thick / 2;
            const r = n === parts.length - 1 ? Math.min(4, thick / 2, bottomY - topY) : 0;   // rounded top only
            column.append(svg('path', { fill: p.s.color, d: `M${x} ${bottomY}V${topY + r}Q${x} ${topY} ${x + r} ${topY}H${x + thick - r}Q${x + thick} ${topY} ${x + thick} ${topY + r}V${bottomY}Z` }));
            base += p.v;
          });
          const hit = svg('rect', { x: left + band * i, y: top, width: band, height: plotH, class: 'hit', tabindex: 0, 'aria-label': `${day(row.date)}: ${format(totals[i])}` });
          const show = () => {
            tip.replaceChildren(el('strong', {}, `${day(row.date)} · ${format(totals[i])}`), ...(all.length > 1 ? parts.map((p) => {
              const key_ = el('i', { className: 'key' });
              key_.style.background = p.s.color;
              return el('div', {}, key_, el('b', {}, format(p.v)), el('span', { dir: 'auto' }, p.s.name));
            }) : []));
            tip.hidden = false;
            const visible = cx - box.scrollLeft;
            tip.style.left = `${Math.max(0, Math.min(visible + 10, box.clientWidth - tip.offsetWidth - 4))}px`;
            tip.style.top = '8px';
          };
          const hide = () => { tip.hidden = true; };
          hit.addEventListener('pointerenter', show); hit.addEventListener('focus', show);
          hit.addEventListener('pointerleave', hide); hit.addEventListener('blur', hide);
          root.append(column, hit);
          if ((rows.length - 1 - i) % every === 0) root.append(svg('text', { x: cx, y: height - 8, 'text-anchor': 'middle', class: 'tick' }, day(row.date)));
        });
        box.replaceChildren(root);
        box.scrollLeft = box.scrollWidth;      // newest days in view
      };
      return card;
    }
    function niceStep(raw, whole) {
      const power = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw);
      return whole ? Math.max(1, Math.ceil(step)) : step;
    }
    function table(list, key, format) {
      const rows = data.daily.filter((r) => list.some((s) => valueOf(r, s, key)));
      if (!rows.length) return null;
      return el('details', { className: 'numbers' }, el('summary', {}, 'Show the numbers'), el('div', { className: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Day'), ...list.map((s) => el('th', { dir: 'auto' }, s.name)))),
        el('tbody', {}, ...rows.slice().reverse().map((r) => el('tr', {}, el('th', { scope: 'row' }, day(r.date)), ...list.map((s) => el('td', {}, format(valueOf(r, s, key))))))))));
    }

    // ---------- donut: each game's share of sales ----------
    function donut() {
      const sales = choice.measure === 'sales';
      const format = sales ? money : number, unit = sales ? 'EGP sales' : 'units sold';
      const title = sales ? 'Share of sales' : 'Share of units sold';
      const list = series().map((s) => ({ ...s, value: data.daily.reduce((n, r) => n + valueOf(r, s, choice.measure), 0) }));
      const total = list.reduce((n, s) => n + s.value, 0);
      const card = el('section', { className: 'card chart' }, el('h3', {}, title));
      if (!total) {
        // an empty grey ring, so the chart is visible before the first sale
        const empty = svg('svg', { width: 220, height: 220, viewBox: '0 0 220 220', role: 'img', 'aria-label': 'No sales yet' },
          svg('circle', { cx: 110, cy: 110, r: 85, fill: 'none', stroke: '#ecebf5', 'stroke-width': 38 }),
          svg('text', { x: 110, y: 108, 'text-anchor': 'middle', class: 'total' }, '0'),
          svg('text', { x: 110, y: 128, 'text-anchor': 'middle', class: 'tick' }, unit));
        card.append(el('div', { className: 'donut' }, empty, el('p', { className: 'hint' }, 'No sales in this period yet. Each game gets its own colour and share here.')));
        return card;
      }
      const shown = list.map((s) => Math.floor((s.value / total) * 100));
      list.map((s, i) => [(s.value / total) * 100 - shown[i], i]).sort((a, b) => b[0] - a[0])
        .slice(0, 100 - shown.reduce((n, v) => n + v, 0)).forEach(([, i]) => { shown[i] += 1; });
      list.forEach((s, i) => { s.percent = shown[i]; });
      const size = 220, c = size / 2, R = 104, r = 66;
      const root = svg('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': `${title} by game` });
      const at = (radius, a) => `${c + radius * Math.sin(a)} ${c - radius * Math.cos(a)}`;
      let angle = 0;
      for (const s of list.filter((x) => x.value > 0)) {
        const sweep = (s.value / total) * Math.PI * 2, end = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
        const big = sweep > Math.PI ? 1 : 0;
        const slice = svg('path', { fill: s.color, class: 'slice', d: `M${at(R, angle)}A${R} ${R} 0 ${big} 1 ${at(R, end)}L${at(r, end)}A${r} ${r} 0 ${big} 0 ${at(r, angle)}Z` },
          svg('title', {}, `${s.name}: ${format(s.value)} (${s.percent}%)`));
        root.append(slice);
        if (sweep > 0.45) {
          const [x, y] = at((R + r) / 2, angle + sweep / 2).split(' ');
          root.append(svg('text', { x, y: Number(y) + 4, 'text-anchor': 'middle', class: s.color === '#d99a00' ? 'pct dark' : 'pct' }, `${s.percent}%`));
        }
        angle += sweep;
      }
      root.append(svg('text', { x: c, y: c - 2, 'text-anchor': 'middle', class: 'total' }, short(total)), svg('text', { x: c, y: c + 18, 'text-anchor': 'middle', class: 'tick' }, unit));
      card.append(el('div', { className: 'donut' }, root, el('ul', { className: 'shares' }, ...list.map((s) => {
        const dot = el('i', { className: 'dot' });
        dot.style.background = s.color;
        return el('li', {}, dot, el('span', { dir: 'auto' }, s.name), el('b', {}, `${s.percent}%`), el('small', {}, format(s.value)));
      }))));
      return card;
    }

    // the table: one line per game, for the whole period or one chosen day
    function gameTable() {
      const columns = ['Game', 'Visitors', 'Started', 'Details', 'Buyers', 'Units', 'Sales (EGP)'];
      const keys = ['visitors', 'started', 'registered', 'buyers', 'units', 'sales'];
      const busy = data.daily.filter((r) => Object.keys(r.values).length).reverse();
      if (tableDay !== 'total' && !busy.some((r) => r.date === tableDay)) tableDay = 'total';
      const holder = el('div', {});

      const shown = () => {
        const picked = tableGames === null ? data.games : data.games.filter((g) => tableGames.includes(g.id));
        return picked;
      };
      function fill() {
        const games = shown();
        const record = tableDay === 'total' ? null : busy.find((r) => r.date === tableDay);
        const rows = games.map((g) => ({ name: g.name, v: record ? record.values[g.id] || {} : g }));
        const total = Object.fromEntries(keys.map((k) => [k, Math.round(rows.reduce((n, r) => n + (r.v[k] || 0), 0) * 100) / 100]));
        const line = (name, v, cls) => el('tr', { className: cls || '' }, el('th', { scope: 'row', dir: 'auto' }, name), ...keys.map((k) => el('td', {}, number(v[k]))));
        holder.replaceChildren(games.length ? el('div', { className: 'table-wrap' }, el('table', { className: 'games' },
          el('thead', {}, el('tr', {}, ...columns.map((c) => el('th', { scope: 'col' }, c)))),
          el('tbody', {}, ...rows.map((r) => line(r.name, r.v))),
          rows.length > 1 ? el('tfoot', {}, line('Total', total, 'total-row')) : null))
          : el('p', { className: 'hint' }, 'Choose at least one game.'));
      }

      const gamesDrop = dropdown('Games',
        () => [['all', 'All games'], ...data.games.map((g) => [g.id, g.name, colorOf(g.index)])],
        (id) => (id === 'all' ? tableGames === null : tableGames === null || tableGames.includes(id)),
        (id, on) => {
          if (id === 'all') tableGames = on ? null : [];
          else {
            const now = new Set(tableGames === null ? data.games.map((g) => g.id) : tableGames);
            if (on) now.add(id); else now.delete(id);
            tableGames = data.games.every((g) => now.has(g.id)) ? null : [...now];
          }
          fill();
        },
        () => {
          if (tableGames === null) return 'All';
          const list = shown();
          return list.length === 1 ? list[0].name : `${list.length} selected`;
        });
      const picker = el('select', {}, el('option', { value: 'total' }, 'Total (whole period)'),
        ...busy.map((r) => el('option', { value: r.date }, day(r.date))));
      picker.value = tableDay;
      picker.setAttribute('aria-label', 'Which day');
      picker.onchange = () => { tableDay = picker.value; fill(); };

      fill();
      return el('section', { className: 'card chart' }, el('div', { className: 'card-head' }, el('h3', {}, 'By game'),
        el('div', { className: 'filters' }, picker, gamesDrop.node)), holder);
    }

    function draw() {
      if (!data) return;
      const s = data.store;
      const tile = (label, value, note, cls = '') => el('div', { className: `tile ${cls}` }, el('span', {}, label), el('strong', { dir: 'auto' }, value), el('small', {}, note));
      const period = (RANGES.find((r) => r[0] === choice.days) || RANGES[1])[1].toLowerCase();
      const daily = () => (choice.measure === 'sales' ? bars('Sales per day (EGP)', 'sales', money, false) : bars('Units sold per day', 'units', number, true));
      const charts = choice.charts.map((c) => (c === 'daily' ? daily() : donut()));
      output.replaceChildren(...[
        el('h3', {}, `Whole store · ${period}`),
        el('div', { className: 'tiles' },
          tile('Total orders value', money(s.revenue), `including ${money(s.delivery)} delivery`),
          tile('Orders', number(s.orders), `cash ${s.methods.cod} · InstaPay ${s.methods.instapay} · Paymob ${s.methods.paymob}`),
          tile('Average order', money(s.average), 'per order'),
          tile('Visitors', number(s.visitors), 'opened the store'),
          tile('Visitors who buy', s.conversion === null ? '-' : `${number(s.conversion)}%`, `${number(s.buyers)} bought`),
          tile('Waiting for payment', number(s.waiting.orders), money(s.waiting.amount)),
          tile('Cancelled or failed', number(s.lost), 'orders'),
          tile('Best seller', s.best ? s.best.name : '-', s.best ? `${number(s.best.units)} sold` : 'nothing sold yet', 'text'),
          tile('Sold out now', number(s.soldOut), 'games with no quantity')),
        data.allGames.length ? null : el('p', { className: 'hint' }, 'No games yet. Add one in the Games page: the charts below fill up as orders arrive.'),
        data.allGames.length && !data.games.length ? el('p', { className: 'empty' }, 'Choose at least one game') : null,
        ...(data.games.length || !data.allGames.length ? charts : []),
        data.games.length ? gameTable() : null,
        el('p', { className: 'hint' }, 'The numbers at the top are for the whole store; the numbers of each game are in the table. "Bought" means cash-on-delivery orders and paid orders. In the table total, someone who visited two games counts once for each.'),
      ].filter(Boolean));
      for (const card of charts) if (card.paint) card.paint();
    }

    load();
    return [filters, output];
  }

  // dropdowns close when you click elsewhere
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.drop[open]').forEach((d) => { if (e.target.isConnected && !d.contains(e.target)) d.open = false; });
  });
  let timer;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => document.querySelectorAll('.insights .chart').forEach((c) => { if (c.paint) c.paint(); }), 150);
  });

  global.Insights = { panel };
})(window);
