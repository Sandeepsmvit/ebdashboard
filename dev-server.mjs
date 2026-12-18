// Run the dashboard on your own computer, with the same API as on Netlify:
//   npm install
//   node dev-server.mjs            → http://localhost:8888  (data kept in ./.data/blobs.json)
// First login: admin@local / changeme123  (or set EB_ADMIN_EMAIL / EB_ADMIN_PASSWORD)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +(process.env.PORT || 8888);
const DATA_FILE = path.join(ROOT, '.data', 'blobs.json');
process.env.EB_ADMIN_EMAIL ||= 'admin@local';
process.env.EB_ADMIN_PASSWORD ||= 'changeme123';

// ---- tiny stand-in for Netlify Blobs (same calls the API uses) ----
let DB = {};
try { DB = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { DB = {}; }
const persist = () => { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(DB)); };
const etagOf = (t) => '"' + crypto.createHash('md5').update(t).digest('hex') + '"';
globalThis.__EB_STORE_FACTORY = ({ name }) => {
  const S = (DB[name] ||= {});
  const asType = (v, type) => (type === 'json' ? JSON.parse(v) : v);
  return {
    async get(key, o = {}) { const e = S[key]; return e ? asType(e.data, o.type) : null; },
    async getWithMetadata(key, o = {}) { const e = S[key]; return e ? { data: asType(e.data, o.type), etag: e.etag, metadata: e.metadata || {} } : null; },
    async getMetadata(key) { const e = S[key]; return e ? { etag: e.etag, metadata: e.metadata || {} } : null; },
    async set(key, data, o = {}) {
      const cur = S[key];
      if (o.onlyIfNew && cur) return { modified: false };
      if (o.onlyIfMatch && (!cur || cur.etag !== o.onlyIfMatch)) return { modified: false };
      const text = typeof data === 'string' ? data : String(data); const etag = etagOf(text + Date.now());
      S[key] = { data: text, etag, metadata: o.metadata || {} }; persist(); return { modified: true, etag };
    },
    async setJSON(key, obj, o = {}) { return this.set(key, JSON.stringify(obj), o); },
    async delete(key) { delete S[key]; persist(); },
    async list({ prefix = '' } = {}) { return { blobs: Object.keys(S).filter((k) => k.startsWith(prefix)).map((k) => ({ key: k, etag: S[k].etag })) }; },
  };
};
const { default: api } = await import('./netlify/functions/api.mjs');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/plain; charset=utf-8' };
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost:' + PORT);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
      const r = await api(new Request(url, { method: req.method, headers: req.headers, body }));
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let file = path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(ROOT) || file.includes(`${path.sep}.data`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); res.writeHead(500); res.end(String(e)); }
}).listen(PORT, () => console.log(`EB dashboard on http://localhost:${PORT}  (login ${process.env.EB_ADMIN_EMAIL} / ${process.env.EB_ADMIN_PASSWORD})`));
