import { readFileSync } from 'node:fs';
import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web';
import { decodeHebrew } from '../js/dwgcore.js';
const lib = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm/');
for (const f of process.argv.slice(2)) {
  const dwg = lib.dwg_read_data(readFileSync(f), Dwg_File_Type.DWG); const db = lib.convert(dwg); lib.dwg_free(dwg);
  const fonts = new Map(db.tables.STYLE.entries.map(s => [s.name.toUpperCase(), (s.font || '').toLowerCase()]));
  const per = {};
  const walk = (ents) => { for (const e of ents) { const t = e.type === 'ATTRIB' ? e.text : e; if ((e.type === 'TEXT' || e.type === 'ATTRIB') && t?.styleName && /[a-z]/.test(t.text)) { const k = fonts.get(t.styleName.toUpperCase()); (per[k] ||= new Set()).add(t.text); } if (e.attribs) walk(e.attribs); } };
  for (const b of db.tables.BLOCK_RECORD.entries) walk(b.entries || b.entities || []);
  for (const [k, s] of Object.entries(per)) if (/mir|sivan|gil|simpheb|atir|autoiron|nm|techno|michal|romant/.test(k)) console.log(k, '=>', [...s].slice(0, 4).map(x => JSON.stringify(x) + ' -> ' + decodeHebrew(x)).join('  ;  '));
}
