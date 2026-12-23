// dwgcore.js — turns a LibreDWG DwgDatabase into flat drawable primitives, exactly as the
// drawing defines them: model space only, blocks expanded with their transforms, ByLayer /
// ByBlock colours resolved, layer on/off/frozen state kept, texts kept as texts.
// No GIS conversion happens here: coordinates stay in the drawing's own units/CRS.

// ---------- AutoCAD Colour Index (ACI) -> RGB ----------
const ACI = (() => {
  const t = new Array(256).fill(0);
  const base = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
  base.forEach((c, i) => (t[i] = c));
  const levels = [255, 165, 127, 76, 38];
  for (let i = 10; i < 250; i++) {
    const hue = Math.floor(i / 10 - 1) * 15;            // 24 hues, 15 degrees apart
    const v = levels[Math.floor((i % 10) / 2)];
    const s = i % 2 ? 0.5 : 1;                           // odd index = pastel shade
    const min = v * (1 - s), sector = Math.floor(hue / 60), f = (hue % 60) / 60;
    const up = min + (v - min) * f, down = v - (v - min) * f;
    const rgb = [[v, up, min], [down, v, min], [min, v, up], [min, down, v], [up, min, v], [v, min, down]][sector];
    t[i] = (Math.floor(rgb[0]) << 16) | (Math.floor(rgb[1]) << 8) | Math.floor(rgb[2]);
  }
  [51, 91, 132, 173, 214, 255].forEach((g, k) => (t[250 + k] = (g << 16) | (g << 8) | g));
  return t;
})();
export const aciToRgb = (i) => ACI[i] ?? 0xffffff;

// ---------- Hebrew SHX fonts ----------
// Israeli SHX fonts store Hebrew as the Latin keys of a Hebrew keyboard, and runs of
// digits / capitals in visual (reversed) order. Decode only texts whose style uses such a font.
const HEB_FONT = /heb|mir|gil|sivan|dan|oron|aron|nm\.shx|^nm$/i;
const RTL_FONT = /mir|^nm(\.shx)?$/i;
const KB = Object.fromEntries([..."qwertyuiopasdfghjkl;'zxcvbnm,./"].map((c, i) => [c, "/'קראטוןםפשדגכעיחלךף,זסבהנמצתץ."[i]]));
export function decodeHebrew(t) {
  if (!t || !/[a-z]/.test(t)) return t;
  let s = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    s += c === '.' && /\d/.test(t[i - 1] || '') && /\d/.test(t[i + 1] || '') ? c : KB[c] ?? c;
  }
  return s.replace(/[A-Z0-9"'%=.\-+/:∅°±]*[A-Z0-9][A-Z0-9"'%=.\-+/:∅°±]*/g, (m) => [...m].reverse().join(''));
}

// Older Hebrew SHX fonts (dimheb, hebtxt...) use DOS code page 862: bytes 0x80-0x9A are א..ת, stored in
// visual order. The reader hands them back as Windows-1252 characters (or raw C1 codes / %%nnn).
const CP1252 = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a };
const dosByte = (c) => { const b = CP1252[c] ?? c.charCodeAt(0); return b >= 0x80 && b <= 0x9a ? b : -1; };
export const hasDosHebrew = (t) => !/[\u05d0-\u05ea]/.test(t) && [...t].some((c) => dosByte(c) >= 0);
export function decodeDosHebrew(t) {
  const s = [...t].map((c) => { const b = dosByte(c); return b >= 0 ? String.fromCharCode(0x5d0 + b - 0x80) : c; }).reverse().join('');
  return s.replace(/[A-Za-z0-9"'%=\-+/:∅°±]*[A-Za-z0-9][A-Za-z0-9"'%=.\-+/:∅°±]*/g, (m) => [...m].reverse().join(''));
}

const specials = (s) => s.replace(/%%(\d{3})/g, (_, n) => String.fromCharCode(+n)).replace(/%%[cC]/g, '∅').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoOkK]/g, '').replace(/%%%/g, '%');

function stripMText(s) {
  return s
    .replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
    .replace(/\\S([^;]*?)[\^#/]([^;]*?);/g, '$1/$2')
    .replace(/\\[fFHhCcWwQqTtAap][^;]*;/g, '')
    .replace(/\\[LlOoKkNn]/g, '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\([\\{}])/g, '\u0001$1').replace(/[{}]/g, '').replace(/\u0001/g, '');
}

// ---------- 2D affine matrices [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f ----------
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const MIRROR = [-1, 0, 0, 1, 0, 0];
const ocs = (m, e) => (e?.extrusionDirection?.z ?? 1) < 0 ? mul(m, MIRROR) : m; // arbitrary-axis rule for (0,0,-1)

// ---------- curve helpers (local coordinates) ----------
function arcPts(cx, cy, r, a0, a1, out) {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += 2 * Math.PI;
  const n = Math.max(4, Math.min(180, Math.ceil(sweep / (2 * Math.PI) * 96)));
  for (let k = 0; k <= n; k++) { const a = a0 + sweep * k / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  return out;
}
function bulgePts(x1, y1, x2, y2, b, out) {      // appends the arc's interior points (not the end points)
  const th = 4 * Math.atan(b), dx = x2 - x1, dy = y2 - y1, c = Math.hypot(dx, dy);
  if (c === 0) return;
  const r = c / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const cx = mx - h * dy / c, cy = my + h * dx / c;
  const a0 = Math.atan2(y1 - cy, x1 - cx);
  const n = Math.max(2, Math.min(96, Math.ceil(Math.abs(th) / (2 * Math.PI) * 96)));
  const rr = Math.abs(r);
  for (let k = 1; k < n; k++) { const a = a0 + th * k / n; out.push(cx + rr * Math.cos(a), cy + rr * Math.sin(a)); }
}
function vertsWithBulge(vs, closed) {
  const out = [];
  const n = vs.length;
  for (let i = 0; i < n; i++) {
    const v = vs[i]; out.push(v.x, v.y);
    const w = i + 1 < n ? vs[i + 1] : closed ? vs[0] : null;
    if (w && v.bulge) bulgePts(v.x, v.y, w.x, w.y, v.bulge, out);
  }
  if (closed && n > 1) out.push(vs[0].x, vs[0].y);
  return out;
}
function ellipsePts(cx, cy, mx, my, ratio, t0, t1, out) {
  let sweep = t1 - t0;
  while (sweep <= 0) sweep += 2 * Math.PI;
  const n = Math.max(8, Math.min(180, Math.ceil(sweep / (2 * Math.PI) * 96)));
  const nx = -my * ratio, ny = mx * ratio;
  for (let k = 0; k <= n; k++) { const t = t0 + sweep * k / n, c = Math.cos(t), s = Math.sin(t); out.push(cx + mx * c + nx * s, cy + my * c + ny * s); }
  return out;
}
function splinePts(deg, knots, cps, weights) {    // NURBS by de Boor
  const n = cps.length;
  if (!n) return [];
  if (!knots || knots.length !== n + deg + 1) return cps.flatMap((p) => [p.x, p.y]);
  const w = (i) => (weights && weights.length === n ? weights[i] : cps[i].weight ?? 1);
  const lo = knots[deg], hi = knots[n], steps = Math.min(400, Math.max(16, n * 8)), out = [];
  for (let s = 0; s <= steps; s++) {
    const u = s === steps ? hi : lo + (hi - lo) * s / steps;
    let k = deg; while (k < n - 1 && u >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) { const p = cps[k - deg + j], ww = w(k - deg + j); d.push([p.x * ww, p.y * ww, ww]); }
    for (let r = 1; r <= deg; r++)
      for (let j = deg; j >= r; j--) {
        const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i], a = den ? (u - knots[i]) / den : 0;
        d[j] = [0, 1, 2].map((q) => (1 - a) * d[j - 1][q] + a * d[j][q]);
      }
    out.push(d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]);
  }
  return out;
}

// ---------- main ----------
// opts.maxDepth: block nesting guard. Returns { layers, coords, meta, texts, info, extent, stats }.
// meta: Int32Array of 6 per primitive [start, count, layer, topLayer, rgb, flags]
//   flags: 1 closed, 2 solid fill, 4 pattern hatch (semi-transparent fill), 8 point
export function flattenDwg(db, opts = {}) {
  const maxDepth = opts.maxDepth ?? 16;
  const layers = [], layerIdx = new Map();
  for (const L of db.tables.LAYER.entries) {
    const ai = Math.abs(L.colorIndex ?? 7);
    const rgb = ai >= 1 && ai <= 255 ? aciToRgb(ai) : (L.color ?? 0xffffff) & 0xffffff;   // ACI, else true colour
    layerIdx.set(L.name, layers.length);
    layers.push({ name: L.name, rgb, off: !!L.off || (L.colorIndex ?? 0) < 0, frozen: !!L.frozen, count: 0 });
  }
  const layerOf = (name) => {
    if (!layerIdx.has(name)) { layerIdx.set(name, layers.length); layers.push({ name, rgb: 0xffffff, off: false, frozen: false, count: 0 }); }
    return layerIdx.get(name);
  };
  const styleFont = new Map();
  for (const s of db.tables.STYLE.entries) styleFont.set((s.name || '').toUpperCase(), { font: (s.font || '').toLowerCase(), wf: s.widthFactor || 1 });
  const blocks = new Map();
  let modelId = null;
  for (const b of db.tables.BLOCK_RECORD.entries) {
    blocks.set(b.name, b);
    if (/^\*model_space$/i.test(b.name)) modelId = b.handle;
  }
  const model = blocks.get('*Model_Space') || [...blocks.values()].find((b) => /^\*model_space$/i.test(b.name));
  let top = model?.entities?.length ? model.entities : db.entities.filter((e) => !e.isInPaperSpace && (modelId == null || e.ownerBlockRecordSoftId == null || e.ownerBlockRecordSoftId === modelId));

  const coords = [], meta = [], texts = [], info = [];
  const stats = { unhandled: {}, entities: 0, primitives: 0, texts: 0 };
  let ex0 = Infinity, ey0 = Infinity, ex1 = -Infinity, ey1 = -Infinity;
  let cur = null; // context of current top-level entity

  const colorOf = (e, ctx, li) => {
    const ci = e.colorIndex ?? 256;
    if (ci === 0) return ctx.byBlock;                          // ByBlock
    if (ci === 256) return layers[li].rgb;                     // ByLayer
    if (e.color != null && e.color >= 0 && e.color <= 0xffffff) return e.color; // true colour
    return aciToRgb(Math.abs(ci));
  };
  const emit = (m, pts, li, ctx, rgb, flags) => {
    if (pts.length < 2) return;
    const start = coords.length / 2;
    for (let i = 0; i < pts.length; i += 2) {
      const x = m[0] * pts[i] + m[2] * pts[i + 1] + m[4], y = m[1] * pts[i] + m[3] * pts[i + 1] + m[5];
      if (!isFinite(x) || !isFinite(y)) continue;
      coords.push(x, y);
      if (x < ex0) ex0 = x; if (x > ex1) ex1 = x; if (y < ey0) ey0 = y; if (y > ey1) ey1 = y;
    }
    const count = coords.length / 2 - start;
    if (!count) return;
    meta.push(start, count, li, ctx.topLayer, rgb, flags, cur);
    layers[li].count++; stats.primitives++;
  };
  const emitText = (m, x, y, h, rot, raw, style, ha, va, wf, li, ctx, rgb, fitW, isM) => {
    if (raw == null || raw === '') return;
    const sf = styleFont.get((style || 'STANDARD').toUpperCase()) || { font: '', wf: 1 };
    let s = specials(isM ? stripMText(raw) : raw);
    const dos = HEB_FONT.test(sf.font) && hasDosHebrew(s);
    const heb = dos || (HEB_FONT.test(sf.font) && /[a-z]/.test(s));  // heb = decoded, logical RTL order
    if (heb) s = s.split('\n').map(dos ? decodeDosHebrew : decodeHebrew).join('\n');
    // fonts whose glyphs advance right-to-left (measured in AutoCAD with TEXTBOX): a left-justified
    // text in them extends to the LEFT of its insertion point
    if (heb && ha === 0 && !fitW && RTL_FONT.test(sf.font)) ha = 2;
    const X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5];
    const dx = m[0] * Math.cos(rot) + m[2] * Math.sin(rot), dy = m[1] * Math.cos(rot) + m[3] * Math.sin(rot);
    const sy = Math.hypot(m[2], m[3]);
    texts.push({ x: X, y: Y, h: h * sy, r: Math.atan2(dy, dx), s, ha, va, wf: (wf || 1) * (sf.wf || 1), fw: fitW ? fitW * Math.hypot(dx, dy) : 0, l: li, tl: ctx.topLayer, c: rgb, i: cur, heb });
    layers[li].count++; stats.texts++;
  };

  function textEntity(e, m, li, ctx, rgb) {
    const t = e.text != null && typeof e.text === 'object' ? e.text : e;
    const ha = t.halign ?? 0, va = t.valign ?? 0;
    let p = t.startPoint, rot = t.rotation || 0, fitW = 0, H = ha, V = va;
    if (ha === 3 || ha === 5) {                                   // aligned / fit: between the two points
      const q = t.endPoint; rot = Math.atan2(q.y - p.y, q.x - p.x); fitW = Math.hypot(q.x - p.x, q.y - p.y); H = 0;
    } else if (ha !== 0 || va !== 0) {
      p = (e.type === 'ATTRIB' ? e.alignmentPoint : null) || t.endPoint || p;
      if (ha === 4) { H = 1; V = 2; }
    }
    if (!p) return;
    emitText(m, p.x, p.y, t.textHeight || 1, rot, t.text, t.styleName, H, V, t.xScale, li, ctx, rgb, fitW, false);
  }

  function draw(e, M, ctx, depth) {
    if (e.isVisible === false) return;
    const li = e.layer === '0' && ctx.blockLayer != null ? ctx.blockLayer : layerOf(e.layer ?? '0');
    const rgb = colorOf(e, ctx, li);
    const m = ocs(M, e);
    switch (e.type) {
      case 'LINE': emit(M, [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y], li, ctx, rgb, 0); break;
      case 'LWPOLYLINE': {
        const closed = (e.flag & 1) === 1;
        emit(m, vertsWithBulge(e.vertices || [], closed), li, ctx, rgb, closed ? 1 : 0); break;
      }
      case 'POLYLINE2D': case 'POLYLINE3D': {
        const vs = (e.vertices || []).filter((v) => !(v.flag & 16));     // skip spline frame control points
        const closed = (e.flag & 1) === 1;
        emit(e.type === 'POLYLINE2D' ? m : M, vertsWithBulge(vs, closed), li, ctx, rgb, closed ? 1 : 0); break;
      }
      case 'ARC': emit(m, arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle, []), li, ctx, rgb, 0); break;
      case 'CIRCLE': emit(m, arcPts(e.center.x, e.center.y, e.radius, 0, 2 * Math.PI, []), li, ctx, rgb, 1); break;
      case 'ELLIPSE': emit(M, ellipsePts(e.center.x, e.center.y, e.majorAxisEndPoint.x, e.majorAxisEndPoint.y, e.axisRatio, e.startAngle, e.endAngle, []), li, ctx, rgb, 0); break;
      case 'SPLINE': {
        const pts = e.controlPoints?.length ? splinePts(e.degree, e.knots, e.controlPoints, e.weights) : (e.fitPoints || []).flatMap((p) => [p.x, p.y]);
        emit(M, pts, li, ctx, rgb, e.flag & 1 ? 1 : 0); break;
      }
      case 'SOLID': case 'TRACE': case '3DFACE': {
        const c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3];
        const pts = e.type === '3DFACE' ? [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3, e.corner1] : [c[0], c[1], c[3], c[2], c[0]];
        emit(e.type === '3DFACE' ? M : m, pts.flatMap((p) => [p.x, p.y]), li, ctx, rgb, e.type === '3DFACE' ? 1 : 3); break;
      }
      case 'POINT': emit(M, [e.position.x, e.position.y], li, ctx, rgb, 8); break;
      case 'LEADER': emit(M, (e.vertices || []).flatMap((p) => [p.x, p.y]), li, ctx, rgb, 0); break;
      case 'HATCH': {
        const solid = e.solidFill === 1 || /^solid$/i.test(e.patternName || '');
        for (const bp of e.boundaryPaths || []) {
          let pts = [];
          if (bp.vertices) pts = vertsWithBulge(bp.vertices, true);
          else for (const ed of bp.edges || []) {
            if (ed.start && ed.end && ed.center == null) pts.push(ed.start.x, ed.start.y, ed.end.x, ed.end.y);
            else if (ed.radius != null) {
              const ccw = ed.isCCW !== false;
              const seg = arcPts(ed.center.x, ed.center.y, ed.radius, ccw ? ed.startAngle : -ed.endAngle, ccw ? ed.endAngle : -ed.startAngle, []);
              if (!ccw) for (let i = 1; i < seg.length; i += 2) seg[i] = 2 * ed.center.y - seg[i];
              pts.push(...seg);
            } else if (ed.lengthOfMinorAxis != null) {
              const ratio = ed.lengthOfMinorAxis; // stored as ratio in DWG
              pts.push(...ellipsePts(ed.center.x, ed.center.y, ed.end.x, ed.end.y, ratio, ed.startAngle, ed.endAngle, []));
            } else if (ed.controlPoints) pts.push(...splinePts(ed.degree, ed.knots, ed.controlPoints, null));
          }
          emit(m, pts, li, ctx, rgb, solid ? 3 : 5);
        }
        break;
      }
      case 'TEXT': textEntity(e, m, li, ctx, rgb); break;
      case 'MTEXT': {
        const p = e.insertionPoint, ap = (e.attachmentPoint || 1) - 1;
        let rot = e.rotation || 0;
        if (e.direction && (e.direction.x || e.direction.y)) rot = Math.atan2(e.direction.y, e.direction.x);
        emitText(m, p.x, p.y, e.textHeight || 1, rot, e.text, e.styleName, ap % 3, [3, 2, 1][Math.floor(ap / 3)] ?? 3, 1, li, ctx, rgb, 0, true);
        break;
      }
      case 'INSERT': case 'DIMENSION': {
        const b = blocks.get(e.name);
        const sub = { topLayer: ctx.topLayer, blockLayer: li, byBlock: rgb };
        if (b && depth < maxDepth) {
          if (e.type === 'DIMENSION') for (const c of b.entities || []) draw(c, M, sub, depth + 1);
          else {
            const bp = b.basePoint || { x: 0, y: 0 };
            const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
              const cs = Math.cos(e.rotation || 0), sn = Math.sin(e.rotation || 0);
              const sx = e.xScale ?? 1, sy = e.yScale ?? 1;
              const ox = c * (e.columnSpacing || 0), oy = r * (e.rowSpacing || 0);
              const local = [cs * sx, sn * sx, -sn * sy, cs * sy,
                e.insertionPoint.x + cs * ox - sn * oy, e.insertionPoint.y + sn * ox + cs * oy];
              const BM = mul(m, mul(local, [1, 0, 0, 1, -bp.x, -bp.y]));
              for (const c2 of b.entities || []) if (c2.type !== 'ATTDEF') draw(c2, BM, sub, depth + 1);
            }
          }
        } else if (e.type === 'DIMENSION' && e.textPoint) {
          const txt = e.text && e.text !== '<>' ? e.text.replace('<>', (e.measurement ?? '').toFixed?.(2) ?? '') : (e.measurement ?? 0).toFixed(2);
          emitText(m, e.textPoint.x, e.textPoint.y, 1, e.textRotation || 0, txt, e.styleName, 1, 2, 1, li, ctx, rgb, 0, true);
        }
        for (const a of e.attribs || []) if (!((a.flags ?? a.text?.flags ?? 0) & 1)) draw(a, M, ctx, depth + 1);
        break;
      }
      case 'MULTILEADER': {
        for (const sec of e.leaderSections || []) {
          for (const ll of sec.leaderLines || []) {
            const pts = (ll.vertices || []).flatMap((p) => [p.x, p.y]);
            if (sec.lastLeaderLinePoint) pts.push(sec.lastLeaderLinePoint.x, sec.lastLeaderLinePoint.y);
            emit(M, pts, li, ctx, rgb, 0);
          }
        }
        if (e.textContent && e.textAnchor) {
          const d = e.textDirection;
          const rot = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : e.textRotation || 0;
          const ap = Math.max(0, (e.textAttachmentPoint || 1) - 1);
          emitText(M, e.textAnchor.x, e.textAnchor.y, e.textHeight || 1, rot, e.textContent, 'STANDARD', ap % 3, [3, 2, 1][Math.floor(ap / 3)] ?? 3, 1, li, ctx, rgb, 0, true);
        }
        break;
      }
      case 'ATTRIB': textEntity(e, m, li, ctx, rgb); break;
      case 'IMAGE': case 'OLE2FRAME': case 'OLEFRAME': case 'WIPEOUT': stats.unhandled[e.type] = (stats.unhandled[e.type] || 0) + 1; break;
      case 'ATTDEF': case 'VIEWPORT': break;
      default: stats.unhandled[e.type] = (stats.unhandled[e.type] || 0) + 1;
    }
  }

  for (const e of top) {
    if (e.isInPaperSpace) continue;
    stats.entities++;
    cur = info.length;
    const li = layerOf(e.layer ?? '0');
    const rec = { h: e.handle, t: e.type, l: li };
    if (e.type === 'INSERT') { rec.b = e.name; const at = (e.attribs || []).map((a) => [a.tag, a.text?.text ?? '']); if (at.length) rec.a = at; }
    if (e.type === 'TEXT' || e.type === 'MTEXT') rec.s = typeof e.text === 'string' ? e.text : e.text?.text;
    if (e.type === 'DIMENSION' && e.measurement != null) rec.v = e.measurement;
    info.push(rec);
    draw(e, I, { topLayer: li, blockLayer: null, byBlock: 0xffffff }, 0);
  }
  return { layers, coords: Float64Array.from(coords), meta: Int32Array.from(meta), texts, info, extent: [ex0, ey0, ex1, ey1], stats };
}
export const META_STRIDE = 7;
