// EB dashboard API — runs as a Netlify Function, stores everything in Netlify Blobs.
// No outside service: the browser only ever talks to this site (/api/...).
//
// Setup (Netlify → Site configuration → Environment variables):
//   EB_ADMIN_EMAIL     first admin login (e.g. you@company.com)
//   EB_ADMIN_PASSWORD  its password (change it after first login from the app)
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';

// dev-server.mjs swaps in a local store so the site can run on a laptop (globalThis.__EB_STORE_FACTORY)
const open = (name) => (globalThis.__EB_STORE_FACTORY || getStore)({ name, consistency: 'strong' });
const DATA = () => open('eb-data');
const SYS = () => open('eb-system');
const TOKEN_DAYS = 7;
const MAX_FAILS = 8;
const LOCK_MIN = 15;

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const err = (status, message) => json({ error: message }, status);
const b64u = (s) => Buffer.from(s).toString('base64url');
const normEmail = (e) => String(e || '').trim().toLowerCase();
const validKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 200 && /^[A-Za-z0-9/_\-.]+$/.test(k) && !k.includes('..');
const hashPw = (pw, salt) => crypto.pbkdf2Sync(String(pw), salt, 120000, 32, 'sha256').toString('hex');
const newUser = (email, password, role) => { const salt = crypto.randomBytes(16).toString('hex'); return { email, salt, hash: hashPw(password, salt), role, created: new Date().toISOString() }; };

async function secret() {
  const s = SYS();
  let v = await s.get('secret', { type: 'text' });
  if (!v) { await s.set('secret', crypto.randomBytes(32).toString('hex'), { onlyIfNew: true }); v = await s.get('secret', { type: 'text' }); }
  return v;
}
async function loadUsers() {
  const s = SYS();
  const list = (await s.get('users', { type: 'json' })) || [];
  // first admin comes from environment variables (added once, never overwritten)
  const email = normEmail(process.env.EB_ADMIN_EMAIL), pw = process.env.EB_ADMIN_PASSWORD || '';
  if (email && pw && !list.some((u) => u.email === email)) { list.push(newUser(email, pw, 'admin')); await s.setJSON('users', list); }
  return list;
}
const saveUsers = (list) => SYS().setJSON('users', list);
async function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
  return body + '.' + sig;
}
async function auth(req) {
  const h = req.headers.get('authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [body, sig] = tok.split('.');
  if (!body || !sig) return null;
  const good = crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!p.exp || p.exp < Date.now()) return null;
  const u = (await loadUsers()).find((x) => x.email === p.email);
  if (!u || (u.pwv || 0) !== (p.pwv || 0)) return null; // removed user or password changed → token no longer valid
  return { email: u.email, role: u.role };
}

// "abc", W/"abc", "abc-df", abc → abc (edges and browsers decorate ETags differently)
const normTag = (e) => String(e || '').trim().replace(/^W\//, '').replace(/"/g, '').replace(/[-;](df|gzip|br|zstd)$/i, '');

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/(\.netlify\/functions\/)?api\/?/, '').replace(/\/$/, '');
  const m = req.method;
  try {
    if (route === 'health') { const list = await loadUsers(); return json({ ok: true, backend: 'netlify-blobs', users: list.length }); }

    if (route === 'login' && m === 'POST') {
      const { email, password } = await req.json().catch(() => ({}));
      const e = normEmail(email); const s = SYS(); const fk = 'fail/' + crypto.createHash('sha256').update(e).digest('hex').slice(0, 32);
      const f = (await s.get(fk, { type: 'json' })) || { n: 0, until: 0 };
      if (f.until > Date.now()) return err(429, `Too many wrong passwords. Try again in ${Math.ceil((f.until - Date.now()) / 60000)} min.`);
      const u = (await loadUsers()).find((x) => x.email === e);
      const ok = u && crypto.timingSafeEqual(Buffer.from(hashPw(password || '', u.salt)), Buffer.from(u.hash));
      if (!ok) { const n = f.n + 1; await s.setJSON(fk, n >= MAX_FAILS ? { n: 0, until: Date.now() + LOCK_MIN * 60000 } : { n, until: 0 }); return err(401, 'Wrong email or password.'); }
      if (f.n) await s.delete(fk);
      const token = await sign({ email: u.email, pwv: u.pwv || 0, exp: Date.now() + TOKEN_DAYS * 86400000 });
      return json({ token, email: u.email, role: u.role });
    }

    const me = await auth(req);
    if (!me) return err(401, 'Please sign in again.');

    if (route === 'me') return json(me);

    if (route === 'password' && m === 'POST') {
      const { current, next } = await req.json().catch(() => ({}));
      if (!next || String(next).length < 8) return err(400, 'New password must be at least 8 characters.');
      const list = await loadUsers(); const u = list.find((x) => x.email === me.email);
      if (!crypto.timingSafeEqual(Buffer.from(hashPw(current || '', u.salt)), Buffer.from(u.hash))) return err(400, 'Current password is wrong.');
      u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPw(next, u.salt); u.pwv = (u.pwv || 0) + 1; await saveUsers(list);
      return json({ token: await sign({ email: u.email, pwv: u.pwv, exp: Date.now() + TOKEN_DAYS * 86400000 }) });
    }

    if (route === 'users') {
      if (me.role !== 'admin') return err(403, 'Only an admin can manage users.');
      const list = await loadUsers();
      if (m === 'GET') return json(list.map(({ email, role, created }) => ({ email, role, created })));
      if (m === 'POST') {
        const { email, password, role } = await req.json().catch(() => ({}));
        const e = normEmail(email);
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return err(400, 'Enter a valid email.');
        if (!password || String(password).length < 8) return err(400, 'Password must be at least 8 characters.');
        const r = role === 'admin' ? 'admin' : 'user';
        const i = list.findIndex((x) => x.email === e);
        if (i >= 0) { const pwv = (list[i].pwv || 0) + 1; list[i] = Object.assign(newUser(e, password, r), { pwv, created: list[i].created }); } else list.push(newUser(e, password, r));
        await saveUsers(list); return json({ ok: true });
      }
      if (m === 'DELETE') {
        const e = normEmail(url.searchParams.get('email'));
        if (e === me.email) return err(400, 'You cannot remove yourself.');
        await saveUsers(list.filter((x) => x.email !== e)); return json({ ok: true });
      }
    }

    // ---- data: JSON documents ("chunks") with optimistic concurrency ----
    const store = DATA();
    if (route === 'list' && m === 'GET') {
      const prefix = url.searchParams.get('prefix') || '';
      const { blobs } = await store.list({ prefix });
      return json({ blobs: blobs.map((b) => ({ key: b.key, etag: b.etag })) });
    }
    const key = url.searchParams.get('key');
    if (['get', 'put', 'del'].includes(route) && !validKey(key)) return err(400, 'Bad key.');
    if (route === 'get' && m === 'GET') {
      const r = await store.getWithMetadata(key, { type: 'text' });
      if (!r) return err(404, 'Not found.');
      // the version travels in x-eb-etag: Netlify's edge may rewrite the standard ETag header (e.g. when it compresses the response)
      return new Response(r.data, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'x-eb-etag': r.etag || '', 'cache-control': 'private, no-store', 'x-eb-meta': JSON.stringify(r.metadata || {}) } });
    }
    if (route === 'put' && (m === 'PUT' || m === 'POST')) {
      const text = await req.text();
      try { JSON.parse(text); } catch { return err(400, 'Body must be JSON.'); }
      const base = url.searchParams.get('base') || '';
      const meta = { by: me.email, at: new Date().toISOString() };
      const cur = await store.getMetadata(key);
      const conflict = () => json({ error: 'Changed by someone else — reload and try again.', etag: cur ? cur.etag : null }, 409);
      let res;
      if (!cur) { if (base && base !== 'new') return conflict(); res = await store.set(key, text, { metadata: meta, onlyIfNew: true }); }
      else { if (normTag(cur.etag) !== normTag(base)) return conflict(); res = await store.set(key, text, { metadata: meta, onlyIfMatch: cur.etag }); }
      if (res && res.modified === false) { const now = await store.getMetadata(key); return json({ error: 'Changed by someone else — reload and try again.', etag: now ? now.etag : null }, 409); }
      const etag = (res && res.etag) || ((await store.getMetadata(key)) || {}).etag || '';
      return json({ etag });
    }
    if (route === 'del' && (m === 'DELETE' || m === 'POST')) { await store.delete(key); return json({ ok: true }); }

    return err(404, 'Unknown API route.');
  } catch (e) {
    console.error(e);
    return err(500, 'Server error: ' + (e && e.message ? e.message : String(e)));
  }
};

export const config = { path: '/api/*' };
