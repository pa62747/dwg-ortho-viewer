// app.js — map, drawing list, canvas renderer for the DWG primitives, layers panel, identify.
import { unpack } from './project.js';
// Orthophoto tile services (ArcGIS Online, Web Mercator tiling). Each one gets an on/off switch in the side panel.
const ORTHOS = [
  { title: 'אורתופוטו Sofrim_151226', url: 'https://tiles.arcgis.com/tiles/ra0AGvQ6dcygo9qM/arcgis/rest/services/Sofrim_151226/MapServer' },
  { title: 'אורתופוטו Park_151226', url: 'https://tiles.arcgis.com/tiles/ra0AGvQ6dcygo9qM/arcgis/rest/services/Park_151226/MapServer' },
];
const STRIDE = 7;                       // must match META_STRIDE in dwgcore.js
const R = 6378137, HALF = Math.PI * R;
const drawings = [];                    // { id, bin, title, crs, on, data, ui }

proj4.defs('EPSG:6991', '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +towgs84=-24.0024,-17.1032,-17.8444,-0.33077,-1.85269,1.66969,5.4248 +units=m +no_defs');

// ---------- map ----------
const map = L.map('map', { zoomControl: true, maxZoom: 24, minZoom: 8, preferCanvas: true }).setView([32.1037, 34.8411], 17);
window.__map = map; window.__dwg = () => drawings;
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 24, zIndex: 0, attribution: '© OpenStreetMap' });
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
const bgLayers = [];                    // { title, layer } — orthos first, OSM last
const orthoBounds = [];
ORTHOS.forEach((o, i) => {
  const layer = L.tileLayer(`${o.url}/tile/{z}/{y}/{x}`, { maxNativeZoom: 23, maxZoom: 24, zIndex: 10 + i, attribution: `${o.title} (ArcGIS Online)` }).addTo(map);
  bgLayers.push({ title: o.title, layer });
  fetch(`${o.url}?f=json`).then((r) => r.json()).then((j) => {
    const lods = j.tileInfo?.lods; if (lods?.length) layer.options.maxNativeZoom = Math.max(...lods.map((l) => l.level));
    const e = j.fullExtent || j.initialExtent; const wkid = e?.spatialReference?.latestWkid ?? e?.spatialReference?.wkid;
    if (!e || (wkid !== 3857 && wkid !== 102100)) return;
    const bb = L.latLngBounds([[y2lat(e.ymin), x2lon(e.xmin)], [y2lat(e.ymax), x2lon(e.xmax)]]);
    layer.options.bounds = bb; layer.redraw();      // no tile requests outside the service's area
    orthoBounds.push(bb);
    if (!drawings.some((d) => d.data)) map.fitBounds(orthoBounds.reduce((u, x) => u.extend(x), L.latLngBounds(orthoBounds[0].getSouthWest(), orthoBounds[0].getNorthEast())));
  }).catch(() => {});
});
bgLayers.push({ title: 'OpenStreetMap', layer: osm });
for (const { title, layer } of bgLayers) {
  const li = document.createElement('li');
  const lab = document.createElement('label'); lab.className = 'row';
  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = map.hasLayer(layer);
  cb.onchange = () => { if (cb.checked) layer.addTo(map); else map.removeLayer(layer); };
  lab.append(cb, ' ', title); li.append(lab); document.getElementById('bgList').append(li);
}
const x2lon = (x) => x / R * 180 / Math.PI;
const y2lat = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI;
const lon2x = (lon) => lon * Math.PI / 180 * R;
const lat2y = (lat) => R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));

const $ = (id) => document.getElementById(id);
const toItm = proj4('EPSG:4326', 'EPSG:6991');
map.on('mousemove', (e) => { const p = toItm.forward([e.latlng.lng, e.latlng.lat]); $('coords').textContent = `ITM: ${p[0].toFixed(2)} , ${p[1].toFixed(2)}`; });
$('orthoOpacity').oninput = (e) => { for (const b of bgLayers) b.layer.setOpacity(+e.target.value); };

const view = { lw: 1.5, dim: 0, showText: true, allText: false };
$('lw').onchange = (e) => { view.lw = +e.target.value; redraw(); };
$('dim').onchange = (e) => { view.dim = +e.target.value; redraw(); };
$('showText').onchange = (e) => { view.showText = e.target.checked; redraw(); };
$('allText').onchange = (e) => { view.allText = e.target.checked; redraw(); };

// ---------- canvas layer that draws every loaded drawing ----------
const DwgCanvas = L.Layer.extend({
  onAdd(m) {
    this._c = L.DomUtil.create('canvas', 'dwg-canvas leaflet-zoom-animated');
    m.getPane('overlayPane').appendChild(this._c);
    m.on('moveend zoomend resize', this._reset, this);
    m.on('zoomanim', this._anim, this);
    this._reset();
  },
  onRemove(m) { this._c.remove(); m.off('moveend zoomend resize', this._reset, this); m.off('zoomanim', this._anim, this); },
  _anim(e) {
    if (!this._bounds) return;
    const scale = map.getZoomScale(e.zoom, this._zoom);
    const offset = map._latLngBoundsToNewLayerBounds(this._bounds, e.zoom, e.center).min;
    L.DomUtil.setTransform(this._c, offset, scale);
  },
  _reset() {
    const size = map.getSize(), pad = size.multiplyBy(0.25).round();
    const tl = map.containerPointToLayerPoint(pad.multiplyBy(-1)).round();
    const w = size.x + 2 * pad.x, h = size.y + 2 * pad.y, dpr = window.devicePixelRatio || 1;
    this._bounds = L.latLngBounds(map.containerPointToLatLng(pad.multiplyBy(-1)), map.containerPointToLatLng(size.add(pad)));
    this._zoom = map.getZoom();
    L.DomUtil.setPosition(this._c, tl);
    this._c.style.width = `${w}px`; this._c.style.height = `${h}px`;
    this._c.width = Math.round(w * dpr); this._c.height = Math.round(h * dpr);
    // Web Mercator metres -> canvas pixels: X = k*mx + ox, Y = -k*my + oy
    const scale = map.options.crs.scale(this._zoom), origin = map.getPixelOrigin();
    const k = scale * 0.5 / HALF;
    this._t = { k, ox: scale * 0.5 - origin.x - tl.x, oy: scale * 0.5 - origin.y - tl.y, w, h, dpr };
    draw(this._c.getContext('2d'), this._t);
  },
});
const canvasLayer = new DwgCanvas().addTo(map);
const redraw = () => canvasLayer._map && canvasLayer._reset();

const hex = (rgb) => `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}`;
function visibleLayers(d) {
  const v = new Uint8Array(d.data.layers.length);
  d.data.layers.forEach((l, i) => (v[i] = l.visible ? 1 : 0));
  return v;
}
function draw(ctx, t) {
  ctx.setTransform(t.dpr, 0, 0, t.dpr, 0, 0);
  ctx.clearRect(0, 0, t.w, t.h);
  const { k, ox, oy, w, h } = t;
  const vx0 = -ox / k, vx1 = (w - ox) / k, vy1 = oy / k, vy0 = (oy - h) / k; // view extent in metres
  for (const d of drawings) {
    if (!d.data || !d.on) continue;
    const { coords: c, meta, bbox, texts } = d.data;
    const vis = visibleLayers(d);
    if (view.dim > 0 && d.data.extent3857) {            // darken the ortho under the drawing so CAD colours read as in CAD
      const [x0, y0, x1, y1] = d.data.extent3857, m = 30;
      ctx.fillStyle = `rgba(0,0,0,${view.dim})`;
      ctx.fillRect(k * (x0 - m) + ox, -k * (y1 + m) + oy, k * (x1 - x0 + 2 * m), k * (y1 - y0 + 2 * m));
    }
    ctx.lineWidth = view.lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const n = meta.length / STRIDE;
    let lastColor = -1, open = false;
    const flush = () => { if (open) { ctx.stroke(); open = false; } };
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, li = meta[o + 2], tl = meta[o + 3];
      if (!vis[li] || !vis[tl]) continue;
      if (bbox[i * 4 + 2] < vx0 || bbox[i * 4] > vx1 || bbox[i * 4 + 3] < vy0 || bbox[i * 4 + 1] > vy1) continue;
      const s = meta[o], cnt = meta[o + 1], rgb = meta[o + 4], fl = meta[o + 5];
      if (fl & 8) { flush(); ctx.fillStyle = hex(rgb); const x = k * c[2 * s] + ox, y = -k * c[2 * s + 1] + oy; ctx.fillRect(x - 1.5, y - 1.5, 3, 3); continue; }
      if (fl & 2 || fl & 4) {
        flush();
        ctx.beginPath();
        for (let j = s; j < s + cnt; j++) { const x = k * c[2 * j] + ox, y = -k * c[2 * j + 1] + oy; j === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
        ctx.closePath();
        ctx.fillStyle = hex(rgb);
        ctx.globalAlpha = fl & 2 ? 1 : 0.3; ctx.fill('evenodd'); ctx.globalAlpha = 1;
        if (fl & 4) { ctx.strokeStyle = hex(rgb); ctx.stroke(); lastColor = rgb; }
        continue;
      }
      if (rgb !== lastColor) { flush(); ctx.strokeStyle = hex(rgb); lastColor = rgb; }
      if (!open) { ctx.beginPath(); open = true; }
      for (let j = s; j < s + cnt; j++) { const x = k * c[2 * j] + ox, y = -k * c[2 * j + 1] + oy; j === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    }
    flush();
    if (!view.showText) continue;
    const minPx = view.allText ? 0.8 : 3;
    for (const tx of texts) {
      if (!vis[tx.l] || !vis[tx.tl]) continue;
      const px = tx.h * k;
      if (px < minPx) continue;
      const x = k * tx.x + ox, y = -k * tx.y + oy;
      const reach = px * Math.max(4, tx.s.length) * 1.2;
      if (x < -reach || x > w + reach || y < -reach || y > h + reach) continue;
      drawText(ctx, tx, x, y, px, k);
    }
  }
}
const BASE = ['alphabetic', 'bottom', 'middle', 'top'], ALIGN = ['left', 'center', 'right'];
function drawText(ctx, tx, x, y, px, k) {
  const fontPx = px / 0.72;                              // CAD text height = capital height
  const lines = tx.s.split('\n');
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-tx.r);
  ctx.font = `${fontPx}px Arial, "Segoe UI", sans-serif`;
  ctx.fillStyle = hex(tx.c);
  ctx.direction = tx.heb ? 'rtl' : 'ltr';                // the page is RTL; CAD text is LTR unless decoded Hebrew
  ctx.textAlign = ALIGN[tx.ha] || 'left';
  ctx.textBaseline = BASE[tx.va] || 'alphabetic';
  let sx = tx.wf || 1;
  if (tx.fw > 0 && lines.length === 1) { const mw = ctx.measureText(lines[0]).width; if (mw > 0) sx = tx.fw * k / mw; }
  if (sx !== 1) ctx.scale(sx, 1);
  const lh = px * 1.667, nL = lines.length;
  const y0 = tx.va === 3 ? 0 : tx.va === 2 ? -(nL - 1) * lh / 2 : -(nL - 1) * lh;
  lines.forEach((ln, i) => ctx.fillText(ln, 0, y0 + i * lh));
  ctx.restore();
}

// ---------- drawings ----------
// The site only reads display data published by the repo owner (data/); visitors cannot add anything.

function addDrawingRow(d) {
  const li = document.createElement('li');
  li.innerHTML = `<div class="dname"><input type="checkbox"><span class="t"></span><button class="zoom" type="button" title="התמקד בשרטוט" disabled>⌖</button></div><div class="dmeta"></div><progress hidden></progress>`;
  li.querySelector('.t').textContent = d.title;
  const cb = li.querySelector('input'), meta = li.querySelector('.dmeta'), prog = li.querySelector('progress'), zoomBtn = li.querySelector('.zoom');
  meta.innerHTML = '<bdi></bdi>'; meta.firstChild.textContent = d.note || (d.entities ? `${d.entities.toLocaleString()} ישויות` : '');
  cb.onchange = () => {
    d.on = cb.checked;
    if (d.on && !d.data && !d.loading) load(d);
    if (d.on && d.data) showLayers(d);
    redraw();
  };
  zoomBtn.onclick = () => zoomTo(d);
  d.ui = { li, cb, meta, prog, zoomBtn };
  $('drawings').appendChild(li);
}
function zoomTo(d) {
  const e = d.data?.extent3857;
  if (e) map.fitBounds([[y2lat(e[1]), x2lon(e[0])], [y2lat(e[3]), x2lon(e[2])]], { padding: [20, 20] });
}
function loaded(d, r, how) {
  const { meta, prog } = d.ui;
  d.loading = false; prog.hidden = true;
  r.layers.forEach((l) => (l.visible = !(l.off || l.frozen)));
  d.data = r;
  const un = Object.entries(r.stats.unhandled || {}).map(([t, c]) => `${t}×${c}`).join(', ');
  meta.textContent = `${r.stats.entities.toLocaleString()} ישויות · ${r.texts.length.toLocaleString()} טקסטים${how ? ` · ${how}` : ''}${un ? ` · לא מוצג: ${un}` : ''}`;
  d.ui.zoomBtn.disabled = false;
  if (d.on) { showLayers(d); if (!drawings.some((o) => o !== d && o.data && o.on)) zoomTo(d); redraw(); }
}
function failed(d, msg) {
  const { meta, prog } = d.ui;
  d.loading = false; prog.hidden = true;
  meta.textContent = `שגיאה: ${msg}`; meta.classList.add('err'); d.ui.cb.checked = d.on = false;
}
async function loadPublished(d) {
  const { meta, prog } = d.ui;
  try {
    const resp = await fetch(new URL(`data/${d.bin}`, location.href), { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const total = +resp.headers.get('content-length') || 0, reader = resp.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      meta.textContent = `טוען ${(got / 1e6).toFixed(1)}${total ? `/${(total / 1e6).toFixed(1)}` : ''} MB`;
      if (total) { prog.max = total; prog.value = got; }
    }
    let bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b)      // gzip (servers may already have decoded it)
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    loaded(d, unpack(bytes), '');
  } catch (err) { failed(d, err.message || String(err)); }
}
function load(d) {
  d.loading = true;
  const { meta, prog } = d.ui;
  meta.classList.remove('err');
  prog.hidden = false; prog.removeAttribute('value');
  loadPublished(d);
}

// ---------- layers panel ----------
let layersOf = null;
function showLayers(d) {
  layersOf = d;
  $('layersSec').hidden = false;
  $('layersOf').textContent = `– ${d.title}`;
  renderLayers();
}
function renderLayers() {
  const d = layersOf, ul = $('layers'), f = $('layerFilter').value.trim().toLowerCase();
  ul.innerHTML = '';
  d.data.layers.map((l, i) => [l, i]).filter(([l]) => l.count && (!f || l.name.toLowerCase().includes(f)))
    .sort((a, b) => a[0].name.localeCompare(b[0].name, 'he'))
    .forEach(([l]) => {
      const li = document.createElement('li');
      if (l.off || l.frozen) li.className = 'cadoff';
      li.innerHTML = `<input type="checkbox"><span class="sw"></span><span class="nm"></span><span class="n"></span>`;
      li.querySelector('.sw').style.background = hex(l.rgb);
      li.querySelector('.nm').textContent = l.name;
      li.querySelector('.n').textContent = l.count + (l.frozen ? ' · מוקפאת' : l.off ? ' · כבויה' : '');
      const cb = li.querySelector('input'); cb.checked = l.visible;
      cb.onchange = () => { l.visible = cb.checked; redraw(); };
      ul.appendChild(li);
    });
}
$('layerFilter').oninput = renderLayers;
$('layersAll').onclick = () => { layersOf.data.layers.forEach((l) => (l.visible = true)); renderLayers(); redraw(); };
$('layersNone').onclick = () => { layersOf.data.layers.forEach((l) => (l.visible = false)); renderLayers(); redraw(); };
$('layersCad').onclick = () => { layersOf.data.layers.forEach((l) => (l.visible = !(l.off || l.frozen))); renderLayers(); redraw(); };

// ---------- identify ----------
map.on('click', (e) => {
  const mx = lon2x(e.latlng.lng), my = lat2y(e.latlng.lat);
  const k = map.options.crs.scale(map.getZoom()) * 0.5 / HALF, tol = 6 / k;
  let best = null;
  for (const d of drawings) {
    if (!d.data || !d.on) continue;
    const { coords: c, meta, bbox, texts, info } = d.data, vis = visibleLayers(d);
    for (let i = 0; i < meta.length / STRIDE; i++) {
      const o = i * STRIDE;
      if (!vis[meta[o + 2]] || !vis[meta[o + 3]]) continue;
      if (bbox[i * 4 + 2] < mx - tol || bbox[i * 4] > mx + tol || bbox[i * 4 + 3] < my - tol || bbox[i * 4 + 1] > my + tol) continue;
      const s = meta[o], cnt = meta[o + 1];
      let dist = cnt === 1 ? Math.hypot(c[2 * s] - mx, c[2 * s + 1] - my) : Infinity;
      for (let j = s; j < s + cnt - 1; j++) dist = Math.min(dist, segDist(mx, my, c[2 * j], c[2 * j + 1], c[2 * j + 2], c[2 * j + 3]));
      if ((meta[o + 5] & 6) && dist > tol && inside(mx, my, c, s, cnt)) dist = tol * 0.9;
      if (dist <= tol && (!best || dist < best.dist)) best = { dist, d, i: meta[o + 6], layer: meta[o + 2] };
    }
    for (const t of texts) {
      if (!vis[t.l] || !vis[t.tl]) continue;
      // click in the text's own frame (u along the baseline, v up) against its approximate box
      const dx = mx - t.x, dy = my - t.y, cs = Math.cos(t.r), sn = Math.sin(t.r);
      const u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
      const lines = t.s.split('\n'), wdt = t.fw || Math.max(...lines.map((l) => l.length)) * t.h * 0.85 * (t.wf || 1);
      const hgt = t.h * (1 + (lines.length - 1) * 1.667);
      const u0 = t.ha === 1 ? -wdt / 2 : t.ha === 2 ? -wdt : 0;
      const v0 = t.va === 3 ? -hgt : t.va === 2 ? -hgt / 2 : t.h - hgt;
      if (u >= u0 - tol && u <= u0 + wdt + tol && v >= v0 - tol && v <= v0 + hgt + tol) {
        const dist = tol * 0.5;                          // prefer a text under the cursor over a nearby line
        if (!best || dist < best.dist) best = { dist, d, i: t.i, layer: t.l, text: t };
      }
    }
  }
  if (!best) return;
  const inf = best.d.data.info[best.i] || {}, L_ = best.d.data.layers;
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const rows = [['שרטוט', best.d.title], ['ישות', inf.t], ['שכבה', L_[inf.l]?.name], ['Handle', inf.h]];
  if (best.layer !== inf.l) rows.push(['שכבת רכיב', L_[best.layer]?.name]);
  if (inf.b) rows.push(['בלוק', inf.b]);
  if (best.text) rows.push(['טקסט', best.text.s]);
  if (inf.v != null) rows.push(['מידה', (+inf.v).toFixed(3)]);
  for (const [tag, val] of inf.a || []) rows.push([tag, val]);
  if (best.text?.ox != null) rows.push(['X,Y', `${best.text.ox.toFixed(2)}, ${best.text.oy.toFixed(2)}`]);
  L.popup({ maxWidth: 360 }).setLatLng(e.latlng).setContent(`<table>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>`).openOn(map);
});
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L2)) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}
function inside(px, py, c, s, cnt) {
  let ins = false;
  for (let i = s, j = s + cnt - 1; i < s + cnt; j = i++) {
    const xi = c[2 * i], yi = c[2 * i + 1], xj = c[2 * j], yj = c[2 * j + 1];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

// ---------- drawing list ----------
fetch('data/manifest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).then((list) => {
  const want = new URLSearchParams(location.search).get('d');
  for (const it of list.drawings || list) {
    const d = { id: it.id, bin: it.bin, title: it.title, crs: it.crs, note: it.note, entities: it.entities, on: false };
    drawings.push(d); addDrawingRow(d);
    if (it.autoload || (want && (want === it.id || want === it.title))) { d.on = true; d.ui.cb.checked = true; load(d); }
  }
  if (!drawings.length) $('drawings').innerHTML = '<li class="dmeta">אין עדיין שרטוטים.</li>';
}).catch(() => {});
