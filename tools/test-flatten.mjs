// Node check of js/dwgcore.js against real drawings: counts, extent, unhandled types, text samples.
import { readFileSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { flattenDwg, META_STRIDE } from '../js/dwgcore.js';
const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
for (const path of process.argv.slice(2)) {
  const t0 = Date.now();
  const dwg = lib.dwg_read_data(readFileSync(path), Dwg_File_Type.DWG);
  const db = lib.convert(dwg); lib.dwg_free(dwg);
  const t1 = Date.now();
  const r = flattenDwg(db);
  console.log('=====', path.split(/[\\/]/).pop(), `read ${t1 - t0} ms, flatten ${Date.now() - t1} ms`);
  console.log(' top entities', r.stats.entities, 'primitives', r.meta.length / META_STRIDE, 'vertices', r.coords.length / 2, 'texts', r.texts.length);
  console.log(' extent', r.extent.map((v) => v.toFixed(1)).join(', '));
  console.log(' unhandled', JSON.stringify(r.stats.unhandled));
  console.log(' layers used', r.layers.filter((l) => l.count).length, '/', r.layers.length, ' hidden:', r.layers.filter((l) => l.off || l.frozen).map((l) => l.name).join(', ').slice(0, 300));
  const heb = r.texts.filter((t) => t.heb).slice(0, 12).map((t) => t.s);
  console.log(' hebrew samples', JSON.stringify(heb));
  console.log(' other samples', JSON.stringify(r.texts.filter((t) => !t.heb).slice(0, 10).map((t) => t.s)));
  const json = JSON.stringify({ layers: r.layers, texts: r.texts.length, info: r.info.length });
  console.log(' approx payload MB', ((r.coords.byteLength + r.meta.byteLength + JSON.stringify(r.texts).length + JSON.stringify(r.info).length + json.length) / 1e6).toFixed(1));
}
