// Builds the site's display data from the ORIGINAL DWG files, which stay on this computer.
//   node tools/build-data.mjs            (reads drawings/*.dwg -> writes data/*.bin + data/manifest.json)
// drawings/ is git-ignored: the DWG files themselves are never published.
// Titles / crs / autoload edited in data/manifest.json are kept on the next build.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import proj4 from 'proj4';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { flattenDwg } from '../js/dwgcore.js';
import { projectResult, pack } from '../js/project.js';

const root = new URL('..', import.meta.url);
const src = new URL('drawings/', root), out = new URL('data/', root);
if (!existsSync(out)) mkdirSync(out);
const manPath = new URL('manifest.json', out);
const old = existsSync(manPath) ? JSON.parse(readFileSync(manPath, 'utf8')).drawings : [];
const prevBySrc = new Map(old.map((d) => [d.src, d]));
const files = readdirSync(src).filter((f) => /\.dwg$/i.test(f)).sort((a, b) => a.localeCompare(b, 'he'));
const lib = await LibreDwg.create(new URL('node_modules/@mlightcad/libredwg-web/wasm/', root).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const drawings = [];
for (const file of files) {
  const bytes = readFileSync(new URL(file, src));
  const hash = createHash('sha256').update(bytes).digest('hex');
  const prev = prevBySrc.get(file) || {};
  const crs = prev.crs || 'EPSG:6991';
  const id = 'd' + createHash('sha1').update(file).digest('hex').slice(0, 10);
  const binName = `${id}.bin`;
  const entry = { id, src: file, title: prev.title || file.replace(/\.dwg$/i, ''), crs, bin: binName, hash, ...(prev.autoload ? { autoload: true } : {}), ...(prev.note ? { note: prev.note } : {}) };
  if (prev.hash === hash && prev.crs === crs && prev.core === CORE() && existsSync(new URL(binName, out))) {
    console.log('unchanged', file); drawings.push({ ...prev, ...entry, core: CORE(), entities: prev.entities, texts: prev.texts }); continue;
  }
  const t0 = Date.now();
  const dwg = lib.dwg_read_data(bytes, Dwg_File_Type.DWG);
  if (dwg == null) { console.error('FAILED to read', file); continue; }
  const db = lib.convert(dwg); lib.dwg_free(dwg);
  const r = projectResult(flattenDwg(db), proj4, crs);
  const gz = gzipSync(pack(r), { level: 9 });
  writeFileSync(new URL(binName, out), gz);
  console.log(`built ${file} -> data/${binName}  ${(gz.length / 1e6).toFixed(2)} MB  ${r.stats.entities} entities, ${r.texts.length} texts  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  drawings.push({ ...entry, core: CORE(), entities: r.stats.entities, texts: r.texts.length });
}
// remove data files of drawings that no longer exist
const keep = new Set(drawings.map((d) => d.bin).concat('manifest.json'));
for (const f of readdirSync(out)) if (!keep.has(f)) { rmSync(new URL(f, out)); console.log('removed', f); }
writeFileSync(manPath, JSON.stringify({ drawings }, null, 2) + '\n', 'utf8');
console.log(`manifest: ${drawings.length} drawings`);
function CORE() { return 'core-5'; }   // bump when dwgcore/project output changes
