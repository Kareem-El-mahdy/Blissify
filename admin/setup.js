'use strict';
// ONE TIME ONLY: reads the current index.html into content/site.json and adds the cms markers.
// It refuses to run again once content/site.json exists.
const fs = require('fs');
const path = require('path');
const { validate } = require('./lib/schema');
const { applyContent } = require('./lib/render');

const decode = (s) => s.replace(/&amp;|&lt;|&gt;|&quot;|&#39;|&rsquo;|&lsquo;|&nbsp;/g, (m) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&rsquo;': '’', '&lsquo;': '‘', '&nbsp;': ' ' }[m]));
const clean = (s) => decode(s.replace(/\s+/g, ' ').trim());
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? decode(m[1]) : ''; };
const path_ = (v) => decodeURIComponent(v);

// start/end of the inside of the element whose opening tag matches `open`
function inner(html, open, from = 0) {
  const re = new RegExp(open, 'g'); re.lastIndex = from;
  const m = re.exec(html);
  if (!m) throw new Error('not found: ' + open);
  const tag = m[0].match(/^<([a-z0-9]+)/)[1];
  const walk = new RegExp(`<${tag}\\b[^>]*>|</${tag}>`, 'g');
  walk.lastIndex = m.index;
  let depth = 0, t;
  while ((t = walk.exec(html))) {
    depth += t[0][1] === '/' ? -1 : 1;
    if (depth === 0) return { start: m.index + m[0].length, end: t.index };
  }
  throw new Error('unclosed: ' + open);
}

function extract(html) {
  const cut = (r) => html.slice(r.start, r.end);
  const regions = {};

  let from = 0, statsSource = '';
  for (let i = 1; i <= 3; i++) {
    regions[`stats-${i}`] = inner(html, '<div class="textSliderTrack">', from);
    from = regions[`stats-${i}`].end;
    if (i === 1) statsSource = cut(regions['stats-1']);
  }
  const stats = [...new Set([...statsSource.matchAll(/<h4>([\s\S]*?)<\/h4>/g)].map((m) => clean(m[1])))];

  regions.partners = inner(html, '<div class="d-flex partt">');
  const seen = new Set();
  const partners = [...cut(regions.partners).matchAll(/<img [^>]*>/g)]
    .map((m) => ({ src: path_(attr(m[0], 'src')), name: attr(m[0], 'alt') }))
    .filter((p) => p.name && !seen.has(p.src) && seen.add(p.src));

  // services
  const first = html.indexOf('<article id="service-');
  const comment = html.lastIndexOf('<!-- 01 -->', first);
  const sectionEnd = html.indexOf('</section>', first);
  regions.services = { start: comment > 0 && first - comment < 100 ? comment : first, end: html.lastIndexOf('</article>', sectionEnd) + '</article>'.length };
  const footerBlock = inner(html, '<ul class="ft__list">', html.indexOf('id="ft-services"'));
  regions['footer-services'] = footerBlock;
  const footerOrder = [...cut(footerBlock).matchAll(/href="#(service-[a-z0-9-]+)"/g)].map((m) => m[1]);
  const services = [...cut(regions.services).matchAll(/<article id="(service-[a-z0-9-]+)"[\s\S]*?<\/article>/g)].map((m) => {
    const a = m[0];
    const pick = (re) => clean((a.match(re) || [])[1] || '');
    const media = [...a.matchAll(/<figure[\s\S]*?(<(?:img|video) [^>]*>)/g)].map((f) => {
      const t = f[1], base = { src: path_(attr(t, 'src')), alt: attr(t, t.startsWith('<video') ? 'aria-label' : 'alt'), width: +attr(t, 'width'), height: +attr(t, 'height') };
      if (t.startsWith('<video')) return { type: 'video', ...base, poster: path_(attr(t, 'poster')) };
      const pos = (attr(t, 'style').match(/object-position:\s*([^;]+)/) || [])[1];
      return { type: 'image', ...base, position: (pos || 'center').trim() };
    });
    return {
      id: m[1],
      highlight: pick(/<h3 class="svc__title"><span>([\s\S]*?)<\/span>/),
      title: pick(/<h3 class="svc__title"><span>[\s\S]*?<\/span>([\s\S]*?)<\/h3>/),
      tagline: pick(/<p class="svc__tagline">([\s\S]*?)<\/p>/),
      lead: pick(/<p class="svc__lead">([\s\S]*?)<\/p>/),
      button: pick(/<a class="svc__cta"[^>]*>([\s\S]*?)<\/a>/),
      contactName: decode((a.match(/data-talk-service="([^"]*)"/) || [])[1] || ''),
      footerRank: Math.max(0, footerOrder.indexOf(m[1])),
      media,
    };
  });
  regions['contact-services'] = inner(html, '<div class="talk__tiles">');

  // academy
  regions['academy-lead'] = inner(html, '<p class="acad__lead">');
  regions.courses = inner(html, '<div class="acad__steps">');
  regions['footer-courses'] = inner(html, '<ul class="ft__list">', html.indexOf('id="ft-academy"'));
  const courses = [...cut(regions.courses).matchAll(/<article class="acad__course"[\s\S]*?<\/article>/g)].map((m) => ({
    title: clean(m[0].match(/<h3[^>]*>([\s\S]*?)<\/h3>/)[1]),
    description: clean(m[0].match(/<p>([\s\S]*?)<\/p>/)[1]),
    link: decode(m[0].match(/href="([^"]*)"/)[1]),
  }));
  const academy = {
    lead: clean(cut(regions['academy-lead'])),
    finishLink: decode(html.match(/<a class="acad__book acad__final-book" href="([^"]*)"/)[1]),
    courses,
  };

  // testimonials
  regions.testimonials = inner(html, '<ul class="tst__track" id="tst-track"[^>]*>');
  const testimonials = [...cut(regions.testimonials).matchAll(/<li class="(tst__card[^"]*)">([\s\S]*?)<\/li>/g)].map((m) => {
    const [, cls, body] = m;
    const video = body.match(/<video [^>]*>/), img = body.match(/<img [^>]*>/);
    if (video) return { type: 'video', src: path_(attr(video[0], 'src')), poster: path_(attr(video[0], 'poster')), width: +attr(video[0], 'width'), height: +attr(video[0], 'height') };
    if (img) return { type: 'photo', src: path_(attr(img[0], 'src')), alt: attr(img[0], 'alt'), width: +attr(img[0], 'width'), height: +attr(img[0], 'height') };
    const size = cls.includes('--wide') ? 'wide' : (body.match(/tst__quote--(s|m)\b/) || [])[1] || '';
    return {
      type: 'quote',
      text: clean(body.match(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/)[1]),
      name: clean(body.match(/<span class="tst__name">([\s\S]*?)<\/span>/)[1]),
      role: clean((body.match(/<span class="tst__role">([\s\S]*?)<\/span>/) || [])[1] || ''),
      size,
    };
  });

  return { content: { version: 1, stats, partners, academy, testimonials, services }, regions };
}

function addMarkers(html, regions) {
  let out = html;
  // from the end of the file to the start, so earlier positions stay valid
  for (const [name, r] of Object.entries(regions).sort((a, b) => b[1].start - a[1].start)) {
    out = out.slice(0, r.start) + `<!-- cms:${name} -->` + out.slice(r.start, r.end) + `<!-- /cms:${name} -->` + out.slice(r.end);
  }
  return out;
}

function run(root) {
  const page = path.join(root, 'index.html'), data = path.join(root, 'content', 'site.json');
  if (fs.existsSync(data)) throw new Error('content/site.json already exists: setup runs only once');
  const html = fs.readFileSync(page, 'utf8');
  if (html.includes('<!-- cms:')) throw new Error('index.html already has cms markers');
  const { content, regions } = extract(html);
  const checked = validate(content, root);
  const next = applyContent(addMarkers(html, regions), checked);
  fs.mkdirSync(path.dirname(data), { recursive: true });
  fs.writeFileSync(data, JSON.stringify(checked, null, 2) + '\n');
  fs.writeFileSync(page, next);
  return checked;
}

module.exports = { extract, addMarkers, run };
if (require.main === module) {
  const c = run(path.resolve(process.argv[2] || path.join(__dirname, '..')));
  console.log(`done: ${c.stats.length} stats, ${c.partners.length} partners, ${c.academy.courses.length} courses, ${c.testimonials.length} testimonials, ${c.services.length} services`);
}
