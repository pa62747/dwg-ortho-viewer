// Headless check of click-to-identify: node tools/click-test.mjs <url> <screenshot.png>
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', protocolTimeout: 900000 });
const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 950 });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto(process.argv[2]);
await page.waitForFunction(() => [...document.querySelectorAll('#drawings .dmeta')].some((m) => /טקסטים/.test(m.textContent)), { timeout: 400000, polling: 1000 });
await page.evaluate(() => window.__map.setView([32.103135, 34.841290], 22, { animate: false }));
await new Promise((r) => setTimeout(r, 3000));
// a vertex of a visible line primitive, as a screen pixel
const linePx = await page.evaluate(() => {
  const m = window.__map, d = window.__dwg().find((x) => x.data && x.on), { meta, coords } = d.data, R = 6378137;
  const b = m.getBounds();
  for (let i = 0; i < meta.length / 7; i++) {
    if (meta[i * 7 + 5] !== 0 || !d.data.layers[meta[i * 7 + 2]].visible) continue;
    const s = meta[i * 7], x = coords[2 * s], y = coords[2 * s + 1];
    const ll = L.latLng((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI, x / R * 180 / Math.PI);
    if (!b.pad(-0.2).contains(ll)) continue;
    const p = m.latLngToContainerPoint(ll); return [Math.round(p.x), Math.round(p.y)];
  }
});
console.log('line vertex at', linePx);
for (const [x, y] of [linePx, [960, 180], [300, 900]]) {
  await page.mouse.click(x, y);
  await new Promise((r) => setTimeout(r, 800));
  const txt = await page.$eval('.leaflet-popup-content', (e) => e.innerText).catch(() => 'NO POPUP');
  console.log('popup @', x, y, ':', txt.replace(/\n/g, ' | '));
  if (x === 960) await page.screenshot({ path: process.argv[3] });
  await page.evaluate(() => window.__map.closePopup());
}
await browser.close();
