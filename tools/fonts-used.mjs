import { readFileSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
for (const f of process.argv.slice(2)) {
  const dwg = lib.dwg_read_data(readFileSync(f), Dwg_File_Type.DWG); const db = lib.convert(dwg); lib.dwg_free(dwg);
  const fonts = new Map(db.tables.STYLE.entries.map(s => [s.name.toUpperCase(), (s.font || '').toLowerCase()]));
  const use = {};
  const walk = (ents) => { for (const e of ents) { const t = e.type === 'ATTRIB' ? e.text : e; if ((e.type === 'TEXT' || e.type === 'ATTRIB' || e.type === 'MTEXT') && t?.styleName) { const k = fonts.get(t.styleName.toUpperCase()); const lc = /[a-z]/.test(typeof t.text === 'string' ? t.text : ''); use[k] = use[k] || [0, 0]; use[k][0]++; if (lc) use[k][1]++; } if (e.attribs) walk(e.attribs); } };
  for (const b of db.tables.BLOCK_RECORD.entries) walk(b.entities || []);
  console.log(f.split(/[\\/]/).pop(), JSON.stringify(use));
}
