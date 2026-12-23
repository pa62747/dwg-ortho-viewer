// Probe: can LibreDWG (WASM) read the drawings, and what does it return?
import { readFileSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';

const libredwg = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
for (const path of process.argv.slice(2)) {
  const t0 = Date.now();
  try {
    const buf = readFileSync(path);
    const dwg = libredwg.dwg_read_data(buf, Dwg_File_Type.DWG);
    const db = libredwg.convert(dwg);
    libredwg.dwg_free(dwg);
    const types = {};
    for (const e of db.entities) types[e.type] = (types[e.type] || 0) + 1;
    console.log('=====', path.split(/[\\/]/).pop(), `${Date.now() - t0} ms`);
    console.log(' header keys sample:', Object.keys(db.header).slice(0, 8).join(','), '| codepage:', db.header.DWGCODEPAGE, '| version', db.header.ACADVER);
    console.log(' top-level keys:', Object.keys(db).join(','));
    console.log(' model entities:', db.entities.length, JSON.stringify(types));
    console.log(' layers:', db.tables.LAYER.entries.length, ' blocks:', db.tables.BLOCK_RECORD.entries.length, ' styles:', db.tables.STYLE.entries.map(s => `${s.name}=${s.font}`).slice(0, 12).join(' ; '));
    const lay = db.tables.LAYER.entries[1];
    console.log(' layer sample:', JSON.stringify(lay).slice(0, 300));
    const txt = db.entities.filter(e => e.type === 'TEXT').slice(0, 3);
    for (const e of txt) console.log(' TEXT:', JSON.stringify(e).slice(0, 400));
    const ins = db.entities.find(e => e.type === 'INSERT');
    if (ins) console.log(' INSERT:', JSON.stringify(ins).slice(0, 500));
    const lw = db.entities.find(e => e.type === 'LWPOLYLINE');
    if (lw) console.log(' LWPOLYLINE:', JSON.stringify(lw).slice(0, 300));
    const blk = db.tables.BLOCK_RECORD.entries.find(b => b.entities && b.entities.length > 5);
    if (blk) console.log(' BLOCK_RECORD sample keys:', Object.keys(blk).join(','), 'n', blk.entities.length);
  } catch (err) {
    console.log('=====', path, 'FAILED', err && err.message);
  }
}
