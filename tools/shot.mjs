// Headless check: open the viewer, load a drawing, wait for it, take screenshots.
// node tools/shot.mjs <url> <outdir> [lat lng zoom]...
import puppeteer from 'puppeteer-core';
const [url, out, ...views] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1500,950'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 950 });
page.on('console', (m) => console.log('console:', m.type(), m.text()));
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => [...document.querySelectorAll('#drawings .dmeta')].some((m) => /טקסטים|שגיאה/.test(m.textContent)), { timeout: 400000, polling: 1000 });
console.log('loaded after', Date.now() - t0, 'ms:', await page.$$eval('#drawings .dmeta', (els) => els.map((e) => e.textContent).join(' | ')));
await new Promise((r) => setTimeout(r, 4000));
await page.screenshot({ path: `${out}/shot_0.png` });
for (let i = 0; i < views.length; i += 3) {
  await page.evaluate((lat, lng, z) => window.__map.setView([lat, lng], z, { animate: false }), +views[i], +views[i + 1], +views[i + 2]);
  await new Promise((r) => setTimeout(r, 5000));
  await page.screenshot({ path: `${out}/shot_${i / 3 + 1}.png` });
}
await browser.close();
