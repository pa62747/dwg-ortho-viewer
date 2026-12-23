// project.js — shared by the browser worker and the Node build script.
// Projects a flattenDwg() result to Web Mercator and adds culling boxes + a robust extent.
import { META_STRIDE } from './dwgcore.js';

export const CRS_DEFS = {
  'EPSG:6991': '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +towgs84=-24.0024,-17.1032,-17.8444,-0.33077,-1.85269,1.66969,5.4248 +units=m +no_defs',
  'EPSG:2039': '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +towgs84=23.772,17.49,17.859,-0.3132,-1.85274,1.67299,-5.4262 +units=m +no_defs',
};

export function projectResult(r, proj4, crs) {
  for (const [k, v] of Object.entries(CRS_DEFS)) proj4.defs(k, v);
  const tr = proj4(crs, 'EPSG:3857');
  const c = r.coords;
  for (let i = 0; i < c.length; i += 2) { const p = tr.forward([c[i], c[i + 1]]); c[i] = p[0]; c[i + 1] = p[1]; }
  for (const t of r.texts) {
    const a = tr.forward([t.x, t.y]), b = tr.forward([t.x + Math.cos(t.r) * t.h, t.y + Math.sin(t.r) * t.h]);
    const k = Math.hypot(b[0] - a[0], b[1] - a[1]) / t.h;
    t.ox = t.x; t.oy = t.y;
    t.x = a[0]; t.y = a[1]; t.r = Math.atan2(b[1] - a[1], b[0] - a[0]); t.h *= k; t.fw *= k;
  }
  addIndex(r);
  const xs = [], ys = [], step = Math.max(1, Math.floor(c.length / 2 / 20000));
  for (let i = 0; i < c.length; i += 2 * step) { xs.push(c[i]); ys.push(c[i + 1]); }
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(arr.length * f))];
  r.extent3857 = xs.length ? [q(xs, 0.02), q(ys, 0.02), q(xs, 0.98), q(ys, 0.98)] : null;
  return r;
}

// per-primitive bounding boxes for fast culling
export function addIndex(r) {
  const c = r.coords, n = r.meta.length / META_STRIDE, bb = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = r.meta[i * META_STRIDE], cnt = r.meta[i * META_STRIDE + 1];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let j = s; j < s + cnt; j++) { const x = c[2 * j], y = c[2 * j + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    bb[i * 4] = x0; bb[i * 4 + 1] = y0; bb[i * 4 + 2] = x1; bb[i * 4 + 3] = y1;
  }
  r.bbox = bb;
  return r;
}

// ---------- packed display-data format (.bin, gzip) ----------
// [u32 magic 'DWV1'][u32 jsonLen][json][pad to 4][Int32 meta][Float32 coords relative to origin]
// Coordinates are stored as float32 offsets from an origin -> sub-millimetre precision over a few km.
const MAGIC = 0x31565744;
export function pack(r) {
  const [ox, oy] = [Math.floor(r.extent3857?.[0] ?? 0), Math.floor(r.extent3857?.[1] ?? 0)];
  const head = { v: 1, origin: [ox, oy], layers: r.layers, texts: r.texts.map(stripText), info: r.info, extent3857: r.extent3857, stats: r.stats, nMeta: r.meta.length, nCoords: r.coords.length };
  const json = new TextEncoder().encode(JSON.stringify(head));
  const jl = Math.ceil(json.length / 4) * 4;
  const buf = new ArrayBuffer(8 + jl + r.meta.length * 4 + r.coords.length * 4);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, json.length, true);
  new Uint8Array(buf, 8, json.length).set(json);
  new Int32Array(buf, 8 + jl, r.meta.length).set(r.meta);
  const f = new Float32Array(buf, 8 + jl + r.meta.length * 4, r.coords.length);
  for (let i = 0; i < r.coords.length; i += 2) { f[i] = r.coords[i] - ox; f[i + 1] = r.coords[i + 1] - oy; }
  return new Uint8Array(buf);
}
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
function stripText(t) {
  return { x: round(t.x, 3), y: round(t.y, 3), h: round(t.h, 4), r: round(t.r, 5), s: t.s, ha: t.ha, va: t.va, wf: round(t.wf, 3), fw: round(t.fw, 3), l: t.l, tl: t.tl, c: t.c, i: t.i, heb: t.heb ? 1 : 0, ox: round(t.ox, 2), oy: round(t.oy, 2) };
}
export function unpack(bytes) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('קובץ נתונים לא תקין');
  const jlen = dv.getUint32(4, true), jl = Math.ceil(jlen / 4) * 4;
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jlen)));
  const meta = new Int32Array(buf, 8 + jl, head.nMeta);
  const f = new Float32Array(buf, 8 + jl + head.nMeta * 4, head.nCoords);
  const coords = new Float64Array(head.nCoords);
  const [ox, oy] = head.origin;
  for (let i = 0; i < f.length; i += 2) { coords[i] = f[i] + ox; coords[i + 1] = f[i + 1] + oy; }
  return addIndex({ ...head, meta, coords });
}
