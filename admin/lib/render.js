'use strict';
const { SCENES } = require('./scenes');
// Turns content/site.json into the HTML blocks of index.html.
// Each block sits between <!-- cms:NAME --> and <!-- /cms:NAME --> comments.

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// file paths are validated by schema.js; spaces must be encoded inside attributes and url()
const url = (p) => esc(String(p).replace(/ /g, '%20'));

const serviceTitle = (s) => [s.highlight, s.title].filter(Boolean).join(' ');
// footer list and contact form share one order (kept from the original page); new services go last
const byFooterRank = (services) => services.map((s, i) => [s, i])
  .sort((a, b) => (a[0].footerRank - b[0].footerRank) || (a[1] - b[1])).map((x) => x[0]);

function stats(content) {
  const items = content.stats;
  // an even number of repeats keeps the endless scroll seamless (it moves by half its width)
  let repeats = Math.ceil(20 / items.length);
  if (repeats % 2) repeats += 1;
  const out = [];
  for (let r = 0; r < repeats; r++) {
    for (const text of items) out.push(`          <div class="textSlide">\n            <h4>${esc(text)}</h4>\n          </div>`);
  }
  return out.join('\n');
}

function partners(content) {
  // each half of the strip needs enough logos to be wider than the screen
  const half = [];
  do { half.push(...content.partners); } while (half.length < 12);
  const logo = (p, alt) => `              <div class="brandLogo"><img src="${url(p.src)}" alt="${esc(alt)}"></div>`;
  return [
    '              <!-- copy 1 -->',
    ...half.map((p, i) => logo(p, i < content.partners.length ? p.name : '')),
    '              <!-- copy 2 (same logos again, so the loop never shows a gap) -->',
    ...half.map((p) => logo(p, '')),
  ].join('\n');
}

function serviceMedia(m, fallbackAlt) {
  const alt = esc(m.alt || fallbackAlt);
  if (m.type === 'video') {
    return `<video src="${url(m.src)}" poster="${url(m.poster)}" muted loop playsinline preload="none" aria-label="${alt}" width="${m.width}" height="${m.height}"></video>`;
  }
  return `<img src="${url(m.src)}" alt="${alt}" loading="lazy" decoding="async" width="${m.width}" height="${m.height}" style="object-fit:cover;object-position:${esc(m.position || 'center')};">`;
}

function services(content) {
  return content.services.map((s, i) => {
    const color = i % 2 ? '#FFC70A' : '#EF4242';
    const flip = i % 2 ? '' : ' svc__row--flip';
    return `  <article id="${esc(s.id)}" class="svc__row${flip}">
    <div class="svc__gallery">
      <div class="svc__brand" aria-hidden="true" style="--s-smile:${color};">
        <span class="svc__shape svc__shape--smile"></span>
      </div>
      <span class="svc__num" aria-hidden="true">${i + 1}</span>
      <figure class="svc__photo svc__photo--a">
        ${serviceMedia(s.media[0], serviceTitle(s))}
      </figure>
      <figure class="svc__photo svc__photo--b">
        ${serviceMedia(s.media[1], serviceTitle(s))}
      </figure>
    </div>
    <div class="svc__body">
      <h3 class="svc__title"><span>${esc(s.highlight)}</span> ${esc(s.title)}</h3>
      <p class="svc__tagline">${esc(s.tagline)}</p>
      <p class="svc__lead">${esc(s.lead)}</p>
      <a class="svc__cta" href="#contactus" data-talk-service="${esc(s.contactName)}">${esc(s.button)}</a>
    </div>
  </article>`;
  }).join('\n\n');
}

function contactTiles(content) {
  const names = byFooterRank(content.services).map((s) => s.contactName).concat('Other');
  return names.map((n) => `              <label class="talk__tile"><input type="checkbox" name="service" value="${esc(n)}">
                <span class="talk__tile-box"><span class="talk__tile-mark" aria-hidden="true"></span><span class="talk__tile-name">${esc(n)}</span></span></label>`).join('\n');
}

function footerServices(content) {
  return byFooterRank(content.services)
    .map((s) => `          <li><a href="#${esc(s.id)}" data-ft-fallback="#services">${esc(serviceTitle(s))}</a></li>`).join('\n');
}

function courses(content) {
  return content.academy.courses.map((c, i) => {
    const deco = i === 0 ? '<span class="acad__deco acad__deco--smile" aria-hidden="true"></span>'
      : i === 3 ? '<span class="acad__deco acad__deco--eyes" aria-hidden="true"><img src="assets/logos/smile.webp" alt=""></span>' : '';
    return `<div class="acad__step">${deco}<article class="acad__course" aria-labelledby="acad-course-${i + 1}"><span class="acad__num">${i + 1}</span><h3 id="acad-course-${i + 1}">${esc(c.title)}</h3><p>${esc(c.description)}</p><a class="acad__book acad__course-book" href="${esc(c.link)}" target="_blank" rel="noopener" data-academy-course="${esc(c.title)}" aria-label="Book ${esc(c.title)}">Book Now</a></article><span class="acad__node" aria-hidden="true"></span></div>`;
  }).join('\n');
}

function footerCourses(content) {
  return content.academy.courses
    .map((c) => `            <li><a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.title)}</a></li>`).join('\n');
}

function quoteSize(q) {
  if (q.size !== 'auto') return q.size;
  const n = q.text.length;
  if (n > 260) return 'wide';
  if (n < 105) return 's';
  if (n < 190) return 'm';
  return '';
}

function testimonials(content) {
  let video = 0;
  return content.testimonials.map((t) => {
    if (t.type === 'photo') {
      return `              <li class="tst__card tst__card--photo">
                <img src="${url(t.src)}" alt="${esc(t.alt)}" loading="lazy" decoding="async" width="${t.width}" height="${t.height}">
              </li>`;
    }
    if (t.type === 'video') {
      video += 1;
      return `              <li class="tst__card tst__card--photo tst__card--video">
                <video src="${url(t.src)}" poster="${url(t.poster)}" muted loop playsinline preload="none" data-tst-video aria-label="Client feedback video ${video}" width="${t.width}" height="${t.height}"></video>
                <button class="tst__play" type="button" aria-label="Watch client feedback video ${video}">&#9654;</button>
              </li>`;
    }
    const size = quoteSize(t);
    const card = size === 'wide' ? ' tst__card--wide' : '';
    const text = size === 'm' || size === 's' ? ` tst__quote--${size}` : '';
    const role = t.role ? `\n                    <span class="tst__role">${esc(t.role)}</span>` : '';
    return `              <li class="tst__card tst__card--quote${card}">
                <span class="tst__mark" aria-hidden="true">&ldquo;</span>
                <blockquote class="tst__quote${text}">${esc(t.text)}</blockquote>
                <div class="tst__foot">
                  <p class="tst__who">
                    <span class="tst__name">${esc(t.name)}</span>${role}
                  </p>
                  <span class="tst__mark tst__mark--end" aria-hidden="true">&rdquo;</span>
                </div>
              </li>`;
  }).join('\n');
}

const BLOCKS = {
  'stats-1': stats,
  'stats-2': stats,
  'stats-3': stats,
  partners,
  services,
  'contact-services': contactTiles,
  'footer-services': footerServices,
  courses,
  'footer-courses': footerCourses,
  'academy-lead': (c) => esc(c.academy.lead),
  testimonials,
};

const money = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} EGP`;
const discountOf = (g) => (g.oldPrice ? Math.round((1 - g.price / g.oldPrice) * 100) : 0);

// circle colour on the Games page, and the writing that reads on it
const COLOURS = { red: ['#ef4242', '#ffffff'], yellow: ['#ffc70a', '#1b1851'], purple: ['#4b45c6', '#ffffff'] };
// "Designed for: managers" shows the part before the colon in yellow
const noteLine = (line) => { const i = line.indexOf(':'); return i > 0 && i < 40 ? `<b>${esc(line.slice(0, i + 1))}</b>${esc(line.slice(i + 1))}` : `<b>${esc(line)}</b>`; };

function games(content) {
  if (!content.games || !content.games.length) return '    <p class="empty">New games are coming soon.</p>';
  const list = content.games.map((g, i) => ({ g, scene: SCENES[g.animation], colour: COLOURS[g.colour] || Object.values(COLOURS)[i % 3] }));
  const scenes = list.map(({ g, scene }) => {
    const [main] = g.images;
    return `      <div class="scene" data-for="${esc(g.id)}">${scene ? scene.make(g, esc)
      : `<img class="plain" src="${url(main.src)}" data-first="${url(main.src)}" alt="${esc(g.name)}" width="${main.width}" height="${main.height}">`}</div>`;
  }).join('\n');
  const details = list.map(({ g, scene, colour }, i) => {
    const off = discountOf(g);
    const label = g.label ? `\n        <p class="game__label">${esc(g.label)}</p>` : '';
    const text = g.description ? `\n        <p class="game__text">${esc(g.description)}</p>` : '';
    const note = g.note ? `\n        <p class="game__note">${g.note.split('\n').filter(Boolean).map(noteLine).join('<br>')}</p>` : '';
    const photos = [...(scene ? ['<button type="button" aria-pressed="true" aria-label="Animation" data-photo="">&#9654;</button>'] : []),
      ...g.images.map((m, n) => `<button type="button" aria-pressed="${!scene && n === 0}" aria-label="Photo ${n + 1}" data-photo="${url(m.src)}"><img src="${url(m.src)}" alt="" loading="lazy"></button>`)];
    const thumbs = photos.length < 2 ? '' : `\n        <div class="game__thumbs">${photos.join('')}</div>`;
    const old = off > 0 ? `<del>${money(g.oldPrice)}</del><span class="show-off">${off}% OFF</span>` : '';
    return `    <article class="game${i ? '' : ' active'}" id="${esc(g.id)}" data-colour="${colour[0]}" data-ink="${colour[1]}">
      <div class="game__cost"><p class="price"><strong>${money(g.price)}</strong>${old}</p></div>
      <div class="game__info">${label}
        <h2>${esc(g.name)}</h2>${text}${note}${thumbs}
        <p class="game__stock" hidden></p>
        <a class="btn" href="checkout.html?game=${esc(g.id)}">Order now</a>
      </div>
    </article>`;
  }).join('\n');
  const dock = list.map(({ g, scene }, i) =>
    `      <button type="button" data-game="${esc(g.id)}" aria-pressed="${i === 0}"><span class="mini">${scene ? scene.mini : `<img src="${url(g.images[0].src)}" alt="" loading="lazy">`}</span>${esc(g.name)}</button>`).join('\n');
  const [first] = list;
  return `    <div class="show-disc" style="--from:${first.colour[0]};--to:${first.colour[0]}"></div>
    <div class="stage" style="--ink:${first.colour[1]}">
${scenes}
      <img class="viewer" alt="">
    </div>
${details}
    <nav class="dock" aria-label="All games">
${dock}
    </nav>`;
}

function fill(html, blocks, content, page) {
  let out = html;
  for (const [name, make] of Object.entries(blocks)) {
    const open = `<!-- cms:${name} -->`, close = `<!-- /cms:${name} -->`;
    const a = out.indexOf(open), b = out.indexOf(close);
    if (a < 0 || b < a || out.indexOf(open, a + 1) >= 0) throw new Error(`${page}: marker "cms:${name}" is missing or repeated`);
    const inline = name === 'academy-lead';
    const body = make(content);
    out = out.slice(0, a + open.length) + (inline ? body : `\n${body}\n`) + out.slice(b);
  }
  return out;
}

const applyGames = (html, content) => fill(html, { games }, content, 'games.html');

// Returns the new home page. Throws (and changes nothing) if a marker is missing.
function applyContent(html, content) {
  const out = fill(html, BLOCKS, content, 'index.html');
  // the big "Book Now" button at the end of the academy path
  const finish = /(<a class="acad__book acad__final-book" href=")[^"]*(")/;
  if (!finish.test(out)) throw new Error('index.html: academy finish button not found');
  return out.replace(finish, (m, x, y) => x + esc(content.academy.finishLink) + y);
}

module.exports = { applyContent, applyGames, discountOf, esc, quoteSize, BLOCKS };
