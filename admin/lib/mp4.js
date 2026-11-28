'use strict';
// Small MP4 helpers: check the codec, and move the "moov" box to the start (faststart),
// so phones can start playing a video while it is still downloading.

function boxes(buf) {
  const out = [];
  for (let p = 0; p + 8 <= buf.length;) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    if (size === 1) { if (p + 16 > buf.length) throw new Error('bad mp4'); size = Number(buf.readBigUInt64BE(p + 8)); }
    if (size === 0) size = buf.length - p;
    if (size < 8 || p + size > buf.length) throw new Error('bad mp4');
    out.push({ type, start: p, size });
    p += size;
  }
  return out;
}

const isHevc = (buf) => {
  const moov = boxes(buf).find((b) => b.type === 'moov');
  if (!moov) throw new Error('bad mp4');
  const m = buf.subarray(moov.start, moov.start + moov.size);
  return m.includes('hvc1') || m.includes('hev1');
};

function faststart(buf) {
  const top = boxes(buf);
  const find = (t) => top.find((b) => b.type === t);
  const ftyp = find('ftyp'), moov = find('moov'), mdat = find('mdat');
  if (!ftyp || !moov || !mdat) throw new Error('bad mp4');
  if (moov.start < mdat.start) return buf;
  // new order: ftyp, moov, then everything else in its old order
  const rest = top.filter((b) => b !== ftyp && b !== moov);
  let offset = ftyp.size + moov.size, newMdatStart = 0;
  for (const b of rest) { if (b === mdat) newMdatStart = offset; offset += b.size; }
  const delta = newMdatStart - mdat.start;
  const m = Buffer.from(buf.subarray(moov.start, moov.start + moov.size));
  (function walk(from, to) {
    for (let p = from; p + 8 <= to;) {
      const size = m.readUInt32BE(p), type = m.toString('latin1', p + 4, p + 8);
      if (size < 8 || p + size > to) throw new Error('bad mp4');
      if (['trak', 'mdia', 'minf', 'stbl'].includes(type)) walk(p + 8, p + size);
      else if (type === 'stco' || type === 'co64') {
        const wide = type === 'co64', n = m.readUInt32BE(p + 12);
        for (let i = 0; i < n; i++) {
          const o = p + 16 + i * (wide ? 8 : 4);
          if (wide) m.writeBigUInt64BE(m.readBigUInt64BE(o) + BigInt(delta), o);
          else m.writeUInt32BE(m.readUInt32BE(o) + delta, o);
        }
      }
      p += size;
    }
  })(8, m.length);
  const cut = (b) => buf.subarray(b.start, b.start + b.size);
  return Buffer.concat([cut(ftyp), m, ...rest.map(cut)]);
}

module.exports = { faststart, isHevc, boxes };
