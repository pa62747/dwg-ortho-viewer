// Minimal static server for local preview: node tools/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const port = +process.argv[2] || 8765;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.dwg': 'application/octet-stream', '.wasm': 'application/wasm', '.png': 'image/png' };
createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = normalize(join(root, p));
    if (!f.startsWith(root) || /node_modules|[\\/]\.git/.test(f)) throw new Error('forbidden');
    const st = await stat(f);
    const headers = { 'content-type': TYPES[extname(f).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, etag: `"${st.size}-${st.mtimeMs}"` };
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : await readFile(f));
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, () => console.log(`http://localhost:${port}/`));
