// Turns a word into an SVG path from a static TrueType font (glyf outlines), with no dependency.
// The font file is read as data only. It lays glyphs out by their advance widths plus a fixed
// tracking; it does not read GPOS kerning (checked against the browser for "Nightjar": see README
// note in build.mjs output). Usage as a script: node tools/wordmark.mjs <font.ttf> <text> [px]
import { readFileSync } from "node:fs";

function open(path) {
  const b = readFileSync(path);
  const tables = {};
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) {
    const o = 12 + i * 16;
    tables[b.toString("latin1", o, o + 4)] = { off: b.readUInt32BE(o + 8), len: b.readUInt32BE(o + 12) };
  }
  for (const t of ["head", "maxp", "cmap", "hhea", "hmtx", "loca", "glyf"]) {
    if (!tables[t]) throw new Error(`font has no ${t} table (needs TrueType outlines)`);
  }
  return { b, t: tables };
}

function cmap({ b, t }) {
  const base = t.cmap.off;
  let best = null;
  for (let i = 0, n = b.readUInt16BE(base + 2); i < n; i++) {
    const o = base + 4 + i * 8;
    const platform = b.readUInt16BE(o);
    const encoding = b.readUInt16BE(o + 2);
    const sub = base + b.readUInt32BE(o + 4);
    const format = b.readUInt16BE(sub);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (unicode && (format === 4 || format === 12) && (!best || format > best.format)) best = { sub, format };
  }
  if (!best) throw new Error("no Unicode cmap (format 4 or 12)");
  const { sub, format } = best;
  if (format === 12) {
    const groups = b.readUInt32BE(sub + 12);
    return (cp) => {
      for (let i = 0; i < groups; i++) {
        const g = sub + 16 + i * 12;
        const start = b.readUInt32BE(g);
        if (cp >= start && cp <= b.readUInt32BE(g + 4)) return b.readUInt32BE(g + 8) + cp - start;
      }
      return 0;
    };
  }
  const segs = b.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14;
  const starts = ends + segs * 2 + 2;
  const deltas = starts + segs * 2;
  const ranges = deltas + segs * 2;
  return (cp) => {
    for (let i = 0; i < segs; i++) {
      if (cp > b.readUInt16BE(ends + i * 2)) continue;
      const start = b.readUInt16BE(starts + i * 2);
      if (cp < start) return 0;
      const delta = b.readInt16BE(deltas + i * 2);
      const range = b.readUInt16BE(ranges + i * 2);
      if (range === 0) return (cp + delta) & 0xffff;
      const g = b.readUInt16BE(ranges + i * 2 + range + (cp - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
}

/** Contours of one glyph in font units: arrays of { x, y, on }. Follows composite glyphs. */
function contours(font, gid, depth = 0) {
  const { b, t } = font;
  const long = b.readInt16BE(t.head.off + 50) === 1;
  const at = (i) => (long ? b.readUInt32BE(t.loca.off + i * 4) : b.readUInt16BE(t.loca.off + i * 2) * 2);
  const start = at(gid);
  if (at(gid + 1) === start) return []; // empty glyph (space)
  let p = t.glyf.off + start;
  const n = b.readInt16BE(p);
  p += 10;
  if (n < 0) {
    if (depth > 4) throw new Error("composite glyph nested too deep");
    const out = [];
    for (;;) {
      const flags = b.readUInt16BE(p);
      const child = b.readUInt16BE(p + 2);
      p += 4;
      let dx, dy;
      if (flags & 1) { dx = b.readInt16BE(p); dy = b.readInt16BE(p + 2); p += 4; }
      else { dx = b.readInt8(p); dy = b.readInt8(p + 1); p += 2; }
      if (!(flags & 2)) throw new Error("composite glyph positioned by points (not supported)");
      let m = [1, 0, 0, 1];
      const f = () => { const v = b.readInt16BE(p) / 16384; p += 2; return v; };
      if (flags & 8) { const s = f(); m = [s, 0, 0, s]; }
      else if (flags & 0x40) { m = [f(), 0, 0, f()]; }
      else if (flags & 0x80) { m = [f(), f(), f(), f()]; }
      for (const c of contours(font, child, depth + 1)) {
        out.push(c.map((q) => ({ x: m[0] * q.x + m[2] * q.y + dx, y: m[1] * q.x + m[3] * q.y + dy, on: q.on })));
      }
      if (!(flags & 0x20)) break;
    }
    return out;
  }
  const ends = [];
  for (let i = 0; i < n; i++) ends.push(b.readUInt16BE(p + i * 2));
  p += n * 2;
  p += 2 + b.readUInt16BE(p); // skip the instructions
  const count = ends[n - 1] + 1;
  const flags = [];
  while (flags.length < count) {
    const f = b[p++];
    flags.push(f);
    if (f & 8) for (let r = b[p++]; r > 0; r--) flags.push(f);
  }
  const read = (short, same) => {
    const out = [];
    let v = 0;
    for (const f of flags) {
      if (f & short) { const d = b[p++]; v += f & same ? d : -d; }
      else if (!(f & same)) { v += b.readInt16BE(p); p += 2; }
      out.push(v);
    }
    return out;
  };
  const xs = read(2, 16);
  const ys = read(4, 32);
  const out = [];
  let s = 0;
  for (const e of ends) {
    const c = [];
    for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
    out.push(c);
    s = e + 1;
  }
  return out;
}

/** One contour as SVG path commands (quadratics), in output units, y down. */
function contourPath(pts, tx) {
  const mid = (a, c) => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, on: true });
  const n = pts.length;
  // Start on an on-curve point; if there is none, start at the midpoint of the first two.
  let first = pts.findIndex((q) => q.on);
  let startPt;
  let seq;
  if (first === -1) {
    startPt = mid(pts[0], pts[1]);
    seq = [...pts.slice(1), pts[0]];
  } else {
    startPt = pts[first];
    seq = [...pts.slice(first + 1), ...pts.slice(0, first)];
  }
  const P = (q) => `${tx.x(q.x)} ${tx.y(q.y)}`;
  let d = `M${P(startPt)}`;
  let ctrl = null;
  for (const q of [...seq, startPt]) {
    if (q.on) {
      d += ctrl ? `Q${P(ctrl)} ${P(q)}` : `L${P(q)}`;
      ctrl = null;
    } else {
      if (ctrl) d += `Q${P(ctrl)} ${P(mid(ctrl, q))}`;
      ctrl = q;
    }
  }
  void n;
  return d + "Z";
}

/**
 * `text` set at `px`, with `tracking` in em between glyphs. The path's origin is the left edge
 * of the first advance on the baseline; `width` is the advance of the whole word.
 */
export function wordmark(fontPath, text, { px = 100, tracking = 0 } = {}) {
  const font = open(fontPath);
  const { b, t } = font;
  const upm = b.readUInt16BE(t.head.off + 18);
  const hMetrics = b.readUInt16BE(t.hhea.off + 34);
  const advance = (gid) => b.readUInt16BE(t.hmtx.off + Math.min(gid, hMetrics - 1) * 4);
  const glyph = cmap(font);
  const k = px / upm;
  const r = (v) => Math.round(v * 100) / 100;
  let pen = 0;
  let d = "";
  let top = 0;
  let bottom = 0;
  const chars = [...text];
  chars.forEach((ch, i) => {
    const gid = glyph(ch.codePointAt(0));
    if (gid === 0) throw new Error(`font has no glyph for "${ch}"`);
    const tx = { x: (v) => r(pen + v * k), y: (v) => r(-v * k) };
    for (const c of contours(font, gid)) {
      for (const q of c) { top = Math.max(top, q.y * k); bottom = Math.min(bottom, q.y * k); }
      d += contourPath(c, tx);
    }
    pen += advance(gid) * k + (i < chars.length - 1 ? tracking * px : 0);
  });
  return { d, width: r(pen), ascent: r(top), descent: r(-bottom), px, upm };
}

if (process.argv[1] && process.argv[1].endsWith("wordmark.mjs")) {
  const w = wordmark(process.argv[2], process.argv[3] ?? "Nightjar", { px: Number(process.argv[4] ?? 100) });
  console.log(JSON.stringify({ width: w.width, ascent: w.ascent, descent: w.descent, upm: w.upm, pathChars: w.d.length }));
}
