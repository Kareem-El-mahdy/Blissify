'use strict';
// Logo preparation in the browser: remove a plain background, trim the empty margins and
// place the logo on a 160px high transparent canvas (the same shape as the existing partner logos).
(function (global) {
  const HEIGHT = 160;

  const distance = (d, i, c) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);

  // colour of the background = the most common colour along the edges
  function edgeColor(d, w, h) {
    const count = new Map();
    const add = (x, y) => {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 200) return;
      const key = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`;
      const e = count.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += d[i]; e.g += d[i + 1]; e.b += d[i + 2];
      count.set(key, e);
    };
    for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
    for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
    const best = [...count.values()].sort((a, b) => b.n - a.n)[0];
    return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : null;
  }

  function hasTransparency(image) {
    const d = image.data;
    let clear = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 20) clear++;
    return clear > d.length / 4 * 0.03;
  }

  // flood fill from the edges: only background that touches the border is removed,
  // so white details inside the logo stay
  function removeBackground(image, tolerance) {
    const { data: d, width: w, height: h } = image;
    const color = edgeColor(d, w, h);
    if (!color) return image;
    const done = new Uint8Array(w * h), stack = [];
    const soft = tolerance * 1.6;
    const visit = (p) => {
      if (done[p]) return;
      done[p] = 1;
      const i = p * 4, dist = distance(d, i, color);
      if (d[i + 3] < 10 || dist <= tolerance) { d[i + 3] = 0; stack.push(p); }
      else if (dist < soft) d[i + 3] = Math.round(d[i + 3] * (dist - tolerance) / (soft - tolerance));   // smooth edge
    };
    for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
    while (stack.length) {
      const p = stack.pop(), x = p % w;
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p < w * (h - 1)) visit(p + w);
    }
    return image;
  }

  function bounds(image) {
    const { data: d, width: w, height: h } = image;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  // source: canvas with the original picture. Returns the finished canvas (or null if nothing is left).
  function prepare(source, { remove, tolerance, scale }) {
    const work = document.createElement('canvas');
    work.width = source.width; work.height = source.height;
    const ctx = work.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
    const image = ctx.getImageData(0, 0, work.width, work.height);
    if (remove) removeBackground(image, tolerance);
    ctx.putImageData(image, 0, 0);
    const box = bounds(image);
    if (!box) return null;
    // similar visual weight for wide and square logos
    let k = Math.sqrt(19000 / (box.w * box.h)) * (scale / 100);
    k = Math.min(k, 150 / box.h, 390 / box.w);
    const w = Math.max(1, Math.round(box.w * k)), h = Math.max(1, Math.round(box.h * k));
    const out = document.createElement('canvas');
    out.width = w + 12; out.height = HEIGHT;
    const o = out.getContext('2d');
    o.imageSmoothingQuality = 'high';
    o.drawImage(work, box.x, box.y, box.w, box.h, 6, Math.round((HEIGHT - h) / 2), w, h);
    return out;
  }

  global.Logo = { prepare, hasTransparency, removeBackground };
})(window);
