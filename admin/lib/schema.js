'use strict';
// Checks and cleans the content sent by the dashboard. Anything unexpected is rejected.
const fs = require('fs');
const path = require('path');

class Invalid extends Error {}
const fail = (where, why) => { throw new Invalid(`${where}: ${why}`); };

function text(v, where, { max = 200, optional = false } = {}) {
  if (v == null || v === '') { if (optional) return ''; fail(where, 'is required'); }
  if (typeof v !== 'string') fail(where, 'must be text');
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s && !optional) fail(where, 'is required');
  if (s.length > max) fail(where, `is longer than ${max} characters`);
  return s;
}
// like text(), but keeps line breaks
function paragraph(v, where, max) {
  if (v == null) return '';
  if (typeof v !== 'string') fail(where, 'must be text');
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > max) fail(where, `is longer than ${max} characters`);
  return s;
}
function price(v, where) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1e7) fail(where, 'must be a price above 0');
  return Math.round(v * 100) / 100;
}
function link(v, where) {
  const s = text(v, where, { max: 600 });
  let u;
  try { u = new URL(s); } catch { fail(where, 'is not a valid link'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') fail(where, 'the link must start with https://');
  return s;
}
function file(v, where, kinds, root) {
  if (typeof v !== 'string' || !/^assets\/[A-Za-z0-9 _().\/-]+$/.test(v) || v.split('/').includes('..')) fail(where, 'this file path is not allowed');
  if (!kinds.includes(path.extname(v).slice(1).toLowerCase())) fail(where, 'this file type is not allowed');
  if (root && !fs.existsSync(path.join(root, v))) fail(where, 'the file does not exist');
  return v;
}
function size(v, where) {
  if (!Number.isInteger(v) || v < 1 || v > 12000) fail(where, 'wrong picture size');
  return v;
}
function list(v, where, min, max) {
  if (!Array.isArray(v) || v.length < min) fail(where, `needs at least ${min} item(s)`);
  if (v.length > max) fail(where, `has more than ${max} items`);
  return v;
}
const obj = (v, where) => (v && typeof v === 'object' && !Array.isArray(v) ? v : fail(where, 'wrong data'));
function choice(v, where, allowed) {
  const s = v == null ? '' : v;
  return allowed.includes(s) ? s : fail(where, 'choose one from the list');
}
const { GOVERNORATES } = require('./shop');
const IMAGES = ['png', 'jpg', 'jpeg', 'webp'];
const VIDEOS = ['mp4'];

function media(m, where, root) {
  obj(m, where);
  if (m.type === 'video') {
    return { type: 'video', src: file(m.src, where, VIDEOS, root), poster: file(m.poster, where, IMAGES, root), alt: text(m.alt, where, { optional: true }), width: size(m.width, where), height: size(m.height, where) };
  }
  if (m.type !== 'image') fail(where, 'choose a photo or a video');
  const position = m.position || 'center';
  if (!/^(center|\d{1,3}% \d{1,3}%)$/.test(position)) fail(where, 'wrong picture position');
  return { type: 'image', src: file(m.src, where, IMAGES, root), alt: text(m.alt, where, { optional: true }), width: size(m.width, where), height: size(m.height, where), position };
}

// root = website folder (used to check that files exist). Returns a clean copy.
function validate(input, root) {
  obj(input, 'content');
  const stats = list(input.stats, 'Numbers', 1, 30).map((s, i) => text(s, `Number ${i + 1}`, { max: 80 }));
  const partners = list(input.partners, 'Partners', 1, 200).map((p, i) => {
    const w = `Partner ${i + 1}`; obj(p, w);
    return { src: file(p.src, w, IMAGES, root), name: text(p.name, `${w} (name)`, { max: 80 }) };
  });
  const a = obj(input.academy, 'Academy');
  const academy = {
    lead: text(a.lead, 'Academy text', { max: 300 }),
    finishLink: link(a.finishLink, 'Last booking button link'),
    courses: list(a.courses, 'Courses', 1, 40).map((c, i) => {
      const w = `Course ${i + 1}`; obj(c, w);
      return { title: text(c.title, `${w} (title)`, { max: 70 }), description: text(c.description, `${w} (description)`, { max: 320 }), link: link(c.link, `${w} (booking link)`) };
    }),
  };
  const testimonials = list(input.testimonials, 'Testimonials', 1, 100).map((t, i) => {
    const w = `Testimonial ${i + 1}`; obj(t, w);
    if (t.type === 'photo') return { type: 'photo', src: file(t.src, w, IMAGES, root), alt: text(t.alt, w, { optional: true }), width: size(t.width, w), height: size(t.height, w) };
    if (t.type === 'video') return { type: 'video', src: file(t.src, w, VIDEOS, root), poster: file(t.poster, w, IMAGES, root), width: size(t.width, w), height: size(t.height, w) };
    if (t.type !== 'quote') fail(w, 'unknown type');
    const s = t.size == null ? 'auto' : t.size;
    if (!['auto', '', 's', 'm', 'wide'].includes(s)) fail(w, 'unknown size');
    return { type: 'quote', text: text(t.text, `${w} (text)`, { max: 700 }), name: text(t.name, `${w} (name)`, { max: 70 }), role: text(t.role, `${w} (job title)`, { max: 90, optional: true }), size: s };
  });
  const ids = new Set(), names = new Set(['other']);
  const services = list(input.services, 'Services', 1, 20).map((s, i) => {
    const w = `Service ${i + 1}`; obj(s, w);
    if (typeof s.id !== 'string' || !/^service-[a-z0-9-]{1,50}$/.test(s.id) || ids.has(s.id)) fail(w, 'wrong or repeated service id');
    ids.add(s.id);
    const contactName = text(s.contactName, `${w} (contact form name)`, { max: 40 });
    if (contactName.includes(',') || names.has(contactName.toLowerCase())) fail(`${w} (contact form name)`, 'must be a different name, without commas');
    names.add(contactName.toLowerCase());
    const m = list(s.media, `${w} (pictures)`, 2, 2);
    return {
      id: s.id,
      highlight: text(s.highlight, `${w} (first word of the title)`, { max: 30 }),
      title: text(s.title, `${w} (rest of the title)`, { max: 70 }),
      tagline: text(s.tagline, `${w} (highlight line)`, { max: 90 }),
      lead: text(s.lead, `${w} (description)`, { max: 400 }),
      button: text(s.button, `${w} (button)`, { max: 40 }),
      contactName,
      footerRank: Number.isInteger(s.footerRank) && s.footerRank >= 0 && s.footerRank < 1000 ? s.footerRank : 999,
      media: [media(m[0], `${w} (first picture)`, root), media(m[1], `${w} (second picture)`, root)],
    };
  });
  const gameIds = new Set();
  const games = (input.games == null ? [] : list(input.games, 'Games', 0, 100)).map((g, i) => {
    const w = `Game ${i + 1}`; obj(g, w);
    if (typeof g.id !== 'string' || !/^game-[a-z0-9-]{1,50}$/.test(g.id) || gameIds.has(g.id)) fail(w, 'wrong or repeated game id');
    gameIds.add(g.id);
    const now = price(g.price, `${w} (new price)`);
    const old = g.oldPrice == null ? null : price(g.oldPrice, `${w} (old price)`);
    if (old !== null && old <= now) fail(`${w} (old price)`, 'must be higher than the new price (or leave it empty)');
    return {
      id: g.id,
      name: text(g.name, `${w} (name)`, { max: 80 }),
      description: paragraph(g.description, `${w} (description)`, 1200),
      price: now,
      oldPrice: old,
      // how it shows on the Games page
      animation: choice(g.animation, `${w} (animation)`, ['', 'double', 'last7']),
      colour: choice(g.colour, `${w} (circle colour)`, ['', 'red', 'yellow', 'purple']),
      label: text(g.label, `${w} (small label)`, { max: 40, optional: true }),
      note: paragraph(g.note, `${w} (highlight lines)`, 300),
      questions: paragraph(g.questions, `${w} (card questions)`, 4000),
      images: list(g.images, `${w} (pictures)`, 1, 8).map((m, j) => {
        const where = `${w} (picture ${j + 1})`; obj(m, where);
        return { src: file(m.src, where, IMAGES, root), width: size(m.width, where), height: size(m.height, where) };
      }),
    };
  });
  const sh = input.shop == null ? {} : obj(input.shop, 'Shop settings');
  const fee = sh.deliveryFee == null ? 0 : sh.deliveryFee;
  if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > 10000) fail('Delivery fee', 'must be 0 or more');
  const own = sh.deliveryFees == null ? {} : obj(sh.deliveryFees, 'Delivery prices');
  const deliveryFees = {};
  for (const [governorate, value] of Object.entries(own)) {
    if (!GOVERNORATES.includes(governorate)) fail('Delivery prices', 'unknown governorate');
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000) fail(`Delivery price of ${governorate}`, 'must be a number, 0 or more');
    deliveryFees[governorate] = Math.round(value * 100) / 100;
  }
  const instapayLink = text(sh.instapayLink, 'InstaPay payment link', { max: 300, optional: true });
  if (instapayLink && !/^https:\/\/[^\s"'<>]+$/.test(instapayLink)) fail('InstaPay payment link', 'must start with https://');
  const shop = {
    deliveryFee: Math.round(fee * 100) / 100,
    deliveryFees,
    instapayAddress: text(sh.instapayAddress, 'InstaPay address', { max: 80, optional: true }),
    instapayLink,
  };
  return { version: 1, stats, partners, academy, testimonials, services, games, shop };
}

module.exports = { validate, Invalid };
