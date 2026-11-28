'use strict';
// View-only demo of the dashboard for the Vercel preview link. There is no dashboard server there, so the
// screens are fed with sample data and nothing can be saved. On any other address this file does nothing.
(() => {
  if (!/(\.vercel\.app|^demo\.localhost)$/.test(location.hostname)) return;

  const real = window.fetch.bind(window);
  const file = async (url) => {
    const res = await real(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not load ${url}`);
    return res.json();
  };
  let loaded;
  const load = () => loaded || (loaded = Promise.all([file('/admin/demo-data.json'), file('/content/site.json')]));
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  window.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, options);
    // every change is refused here, so nothing ever leaves the page
    if ((options.method || 'GET').toUpperCase() !== 'GET') return reply({ error: 'This is a view-only demo: nothing is saved.' }, 403);
    if (url.pathname === '/api/session') return reply({ signedIn: true, needsLogin: false, hasUsers: true, user: 'Demo view' });

    const [sample, site] = await load();
    if (url.pathname === '/api/content') {
      const content = { ...site, games: site.games && site.games.length ? site.games : sample.games, shop: site.shop || sample.shop };
      return reply({ content, revision: 'demo', canUndo: false, canPublish: true });
    }
    if (url.pathname === '/api/orders') return reply(sample.orders);
    if (url.pathname === '/api/insights') {
      const known = sample.games.map((g) => g.id);
      const asked = url.searchParams.get('games');
      const games = asked === null ? '*' : asked.split(',').filter((id) => known.includes(id)).sort().join(',');
      const answer = sample.insights[`${url.searchParams.get('days')}|${games}`] || sample.insights['30|*'];
      return reply(answer);
    }
    return reply({ error: 'Not found' }, 404);
  };

  const note = document.createElement('p');
  note.className = 'demo-note';
  note.textContent = 'Demo view: orders and numbers are made-up samples, and nothing you change is saved.';
  document.querySelector('.workspace').prepend(note);
})();
