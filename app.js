/* EB Monthly Cost Dashboard v2 — UI + storage. All calculation rules live in engine.js */
(function () {
  'use strict';
  const E = window.EBEngine, CFG = window.EB_CONFIG || {};
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (v) => (v == null || isNaN(v) ? '' : Math.round(v).toLocaleString('en-IN'));
  const dec = (v, d) => (v == null || !isFinite(v) ? '' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const short = (v) => { const a = Math.abs(v || 0); return a >= 1e7 ? '₹' + (v / 1e7).toFixed(2) + ' Cr' : a >= 1e5 ? '₹' + (v / 1e5).toFixed(2) + ' L' : '₹' + inr(v); };
  const ML = E.monthLabel; const fd = (s) => (s ? E.fmtDate(E.fromIso(s)) : '');
  const todayIso = () => new Date().toISOString().slice(0, 10);
  const thisYm = () => todayIso().slice(0, 7);
  const DEF_SETTINGS = { fixRate: true, amountField: 'smart', normalMin: 27, normalMax: 35, overlap: 'trim', rateMin: 3, rateMax: 25, jumpPct: 50, newStoreAdd: 30000, frProrate: true, provisionScopes: ['Zepto', 'LL reimbursement', 'Information NA'] };
  const DEF_F = { region: '', city: '', status: '', scope: '', type: '', q: '', from: '', to: '', measure: 'final', mode: 'calendar' };
  const MTYPES = { ll_bill: 'LL / landlord bill', other_bill: 'Other bill (not in dump)', fr: 'FR reimbursement', power_na: 'Power NA (on DG) for the month' };
  const STATUSES = ['Live', 'Upcoming', 'Dark Mode', 'Temp Closed', 'Perm. Closed'];
  const S = {
    cloud: false, user: null,
    bills: [], stores: [], meters: [], manual: [], uploads: [], pending: null,
    settings: Object.assign({}, DEF_SETTINGS, safeJSON(localStorage.getItem('eb_settings'))),
    F: Object.assign({}, DEF_F), tab: 'dash', charts: [], recon: null, dlMonth: null, C: null, pivotSort: { col: 'total', dir: -1 }, billsPage: 0, billsOnly: 'all', chk: 'control', chart: null, editManual: null,
  };
  const normRegion = (v) => String(v || '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => (m.length > 3 ? a + b.toLowerCase() : m));
  function safeJSON(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
  function toast(msg, ms) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms || 3200); }

  // ======================= storage =======================
  // On Netlify: the site's own /api function + Netlify Blobs (nothing else to reach). Data is kept as JSON documents:
  // bills/<YYYY-MM> (one per bill month), stores, meters, manual, uploads. Opened without the function → demo (in this tab only).
  const T = { bills: 'key', stores: 'store_code', meters: 'ca', manual: 'id', uploads: 'id' };
  const chunkOf = (n, r) => (n !== 'bills' ? n : 'bills/' + ((r.bill_month || r.period_to || '').slice(0, 7) || 'none'));
  const MEM = {}; // chunk key → { etag, rows: Map(pk → row) }
  const API = {
    token: localStorage.getItem('eb_token') || '',
    async call(path, opt) {
      opt = opt || {}; const h = Object.assign({}, opt.headers || {}); if (API.token) h.authorization = 'Bearer ' + API.token;
      const r = await fetch('/api/' + path, Object.assign({}, opt, { headers: h, cache: 'no-cache' }));
      if (r.status === 401 && path !== 'login') { signedOut('Your session ended — please sign in again.'); throw Object.assign(new Error('Please sign in again.'), { status: 401 }); }
      return r;
    },
    async json(path, opt) { const r = await API.call(path, opt); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed (' + r.status + ')'), { status: r.status, body: j }); return j; },
  };
  async function fetchChunk(key) {
    if (!S.cloud) { if (!MEM[key]) MEM[key] = { etag: 'local', rows: new Map() }; return; }
    const r = await API.call('get?key=' + encodeURIComponent(key));
    if (r.status === 404) { MEM[key] = { etag: 'new', rows: new Map() }; return; }
    if (!r.ok) throw new Error('Could not load ' + key + ' (' + r.status + ')');
    const arr = await r.json(); const pk = T[key.split('/')[0]];
    MEM[key] = { etag: r.headers.get('etag') || 'new', rows: new Map(arr.map((x) => [x[pk], x])) };
  }
  async function saveChunk(key, apply) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!MEM[key]) await fetchChunk(key);
      const c = MEM[key]; const rows = new Map(c.rows); apply(rows);
      if (!S.cloud) { MEM[key] = { etag: 'local', rows }; return; }
      const body = JSON.stringify([...rows.values()]);
      if (body.length > 5.5e6) throw new Error('Too much data in one block (' + key + '). Ask for the storage to be split further.');
      try { const j = await API.json('put?key=' + encodeURIComponent(key) + '&base=' + encodeURIComponent(c.etag || 'new'), { method: 'PUT', body, headers: { 'content-type': 'application/json' } }); MEM[key] = { etag: j.etag, rows }; return; }
      catch (e) { if (e.status === 409) { await fetchChunk(key); continue; } throw e; }
    }
    throw new Error('Someone else is changing the same data right now — please try again.');
  }
  const chunksOf = (n) => Object.keys(MEM).filter((k) => (n === 'bills' ? k.startsWith('bills/') : k === n));
  const DB = {
    async all(n) {
      if (S.cloud) {
        const keys = n === 'bills' ? (await API.json('list?prefix=bills/')).blobs.map((x) => x.key) : [n];
        for (let i = 0; i < keys.length; i += 4) await Promise.all(keys.slice(i, i + 4).map(fetchChunk));
        if (n === 'bills') for (const k of chunksOf('bills')) if (!keys.includes(k)) delete MEM[k];
      } else if (!MEM[n] && n !== 'bills') await fetchChunk(n);
      return chunksOf(n).flatMap((k) => [...MEM[k].rows.values()]).map((r) => Object.assign({}, r));
    },
    async upsert(n, rows, onProgress) {
      const pk = T[n]; const groups = new Map();
      rows.forEach((r) => { const ck = chunkOf(n, r); if (!groups.has(ck)) groups.set(ck, []); groups.get(ck).push(r); });
      let i = 0;
      for (const [ck, list] of groups) { await saveChunk(ck, (m) => list.forEach((r) => m.set(r[pk], Object.assign({}, m.get(r[pk]) || {}, r)))); onProgress && onProgress(++i / groups.size); }
    },
    async insert(n, row) { const o = Object.assign({ id: Date.now() * 100 + Math.floor(Math.random() * 100), created_at: new Date().toISOString(), uploaded_at: new Date().toISOString() }, row); await DB.upsert(n, [o]); return o; },
    async update(n, key, patch) { for (const ck of chunksOf(n)) if (MEM[ck].rows.has(key)) await saveChunk(ck, (m) => { if (m.has(key)) m.set(key, Object.assign({}, m.get(key), patch)); }); },
    async delWhere(n, col, val) {
      for (const ck of chunksOf(n)) if ([...MEM[ck].rows.values()].some((r) => r[col] === val)) await saveChunk(ck, (m) => { for (const [k, r] of [...m]) if (r[col] === val) m.delete(k); });
    },
  };
  async function loadData() {
    $('#dataInfo').textContent = 'Loading…';
    try {
      const [bills, stores, meters, manual, uploads] = await Promise.all(['bills', 'stores', 'meters', 'manual', 'uploads'].map((n) => DB.all(n)));
      S.bills = bills.map((b) => Object.assign(b, { days: +b.days })); S.stores = stores.map((x) => Object.assign(x, { region: normRegion(x.region) })); S.meters = meters; S.manual = manual;
      S.uploads = uploads.sort((a, b) => b.id - a.id);
    } catch (e) { toast('Could not load data: ' + (e.message || e), 7000); console.error(e); }
    recompute();
  }

  // ======================= compute =======================
  function manualToBill(e) {
    const f = E.fromIso(e.period_from), t = E.fromIso(e.period_to);
    return { key: 'M' + e.id, ca: e.ca || ('MAN-' + e.store_code + '-' + e.id), store_code: e.store_code, site_id: e.store_code, branch_name: '', board: 'Manual: ' + (MTYPES[e.entry_type] || e.entry_type),
      bill_no: 'manual #' + e.id, bill_month: null, period_from: e.period_from, period_to: e.period_to, days: t - f, period_src: 'manual', units: +e.units || 0, abdd: +e.amount || 0, current_amt: +e.amount || 0,
      arrear: null, pdf_link: e.link || null, bill_flags: e.remarks || '', uploaded_on: (e.created_at || '').slice(0, 10), source: 'manual' };
  }
  function recompute() {
    const mBills = S.manual.filter((e) => (e.entry_type === 'll_bill' || e.entry_type === 'other_bill') && e.period_from && e.period_to && e.period_to > e.period_from).map(manualToBill);
    const dd = E.dedupe(S.bills.concat(mBills));
    const al = E.allocate(dd.bills, Object.assign({}, S.settings, { mode: S.F.mode }));
    const meterMap = new Map(S.meters.map((m) => [m.ca, m.store_code]));
    const ch = E.runChecks(dd.bills, al, null, S.settings);
    const bms = dd.bills.map((b) => b.bill_month).filter(Boolean).sort();
    const first = bms[0] ? bms[0].slice(0, 7) : thisYm(); const [fy, fm] = first.split('-').map(Number);
    const startYm = E.ymKey(fm === 1 ? fy - 1 : fy, fm === 1 ? 12 : fm - 1);
    let endYm = thisYm(); for (const l of al.lines) if (l.ym > endYm) endYm = l.ym;
    const months = []; for (let ym = startYm; ym <= endYm;) { months.push(ym); const [y, m] = ym.split('-').map(Number); ym = E.ymKey(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1); }
    const SM = E.buildStoreMonths({ bills: dd.bills, alloc: al, stores: S.stores, meters: meterMap, manual: S.manual, months, settings: S.settings });
    const recBy = new Map(); for (const r of SM.recs) { let m = recBy.get(r.sc); if (!m) recBy.set(r.sc, (m = new Map())); m.set(r.ym, r); }
    const meterCount = new Map(); for (const m of S.meters) meterCount.set(m.store_code, (meterCount.get(m.store_code) || 0) + 1);
    const casOf = new Map(); for (const m of S.meters) { if (!casOf.has(m.store_code)) casOf.set(m.store_code, []); casOf.get(m.store_code).push(m.ca_raw || m.ca); }
    const billsOf = new Map(); for (const b of dd.bills) { const sc = SM.storeOfBill.get(b.key); if (!billsOf.has(sc)) billsOf.set(sc, []); billsOf.get(sc).push(b); }
    const byKey = new Map(dd.bills.map((b) => [b.key, b]));
    const caStore = new Map(); for (const b of dd.bills) caStore.set(b.ca, SM.storeOfBill.get(b.key));
    const share = {}; let focusYm = months[0];
    for (const ym of months) { const rs = SM.recs.filter((r) => r.ym === ym && r.status === 'Live' && ['Zepto', 'LL reimbursement', 'Information NA'].includes(r.scope)); const got = rs.filter((r) => r.billStatus === 'Bill received').length; share[ym] = rs.length ? got / rs.length : 0; if (share[ym] >= 0.5) focusYm = ym; }
    S.C = { share, focusYm, caStore, dd, al, ch, SM, recBy, months, meterCount, casOf, billsOf, byKey, firstBillMonth: bms[0], lastBillMonth: bms[bms.length - 1], startYm };
    setupFilters(); updateHeader(); render();
  }
  const storeOf = (sc) => S.C.SM.stores.get(sc) || {};
  const rec = (sc, ym) => { const m = S.C.recBy.get(sc); return m && m.get(ym); };

  // ======================= filters =======================
  function opts(sel, values, cur) { sel.innerHTML = '<option value="">All</option>' + values.map((v) => '<option' + (v === cur ? ' selected' : '') + ' value="' + esc(v) + '">' + esc(v) + '</option>').join(''); }
  const curStatus = (s) => (s.unmapped ? 'Not in store master' : E.normStatus(s.status));
  function setupFilters() {
    const C = S.C, F = S.F; const ss = [...C.SM.stores.values()];
    const uniq = (f) => [...new Set(ss.map(f).filter(Boolean))].sort();
    opts($('#fRegion'), uniq((s) => s.region), F.region); opts($('#fCity'), uniq((s) => s.city), F.city);
    opts($('#fStatus'), uniq(curStatus), F.status); opts($('#fScope'), E.SCOPES, F.scope); opts($('#fType'), uniq((s) => s.store_type), F.type);
    $('#fSearch').value = F.q;
    $$('#fMeasure button').forEach((b) => b.classList.toggle('on', b.dataset.v === F.measure));
    $$('#fMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === F.mode));
    const months = C.months;
    if (!F.from || F.fromAuto || !months.includes(F.from)) { F.from = C.firstBillMonth && months.includes(C.firstBillMonth.slice(0, 7)) ? C.firstBillMonth.slice(0, 7) : months[0]; F.fromAuto = true; }
    // To = latest month (a new month appears automatically when it starts); KPIs use the latest month with most bills in
    if (!F.to || F.toAuto || !months.includes(F.to)) { F.to = months[months.length - 1]; F.toAuto = true; }
    const mo = (cur) => months.map((m) => '<option value="' + m + '"' + (m === cur ? ' selected' : '') + '>' + ML(m) + '</option>').join('');
    $('#fFrom').innerHTML = mo(F.from); $('#fTo').innerHTML = mo(F.to);
  }
  function bindFilters() {
    const on = (id, k) => $(id).addEventListener('change', (e) => { S.F[k] = e.target.value; S.billsPage = 0; render(); });
    on('#fRegion', 'region'); on('#fCity', 'city'); on('#fStatus', 'status'); on('#fScope', 'scope'); on('#fType', 'type');
    $('#fFrom').addEventListener('change', (e) => { S.F.from = e.target.value; S.F.fromAuto = false; render(); });
    $('#fTo').addEventListener('change', (e) => { S.F.to = e.target.value; S.F.toAuto = false; render(); });
    let t; $('#fSearch').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { S.F.q = e.target.value.trim(); S.billsPage = 0; render(); }, 250); });
    $('#fMeasure').addEventListener('click', (e) => { const v = e.target.dataset.v; if (!v) return; S.F.measure = v; setupFilters(); render(); });
    $('#fMode').addEventListener('click', (e) => { const v = e.target.dataset.v; if (!v || v === S.F.mode) return; S.F.mode = v; recompute(); });
    $('#resetF').addEventListener('click', () => { const mode = S.F.mode; S.F = Object.assign({}, DEF_F, { mode }); recompute(); });
  }
  function passes(s) {
    const F = S.F;
    if (F.region && s.region !== F.region) return false;
    if (F.city && s.city !== F.city) return false;
    if (F.status && curStatus(s) !== F.status) return false;
    if (F.scope && E.normScope(s.eb_scope) !== F.scope) return false;
    if (F.type && s.store_type !== F.type) return false;
    if (F.q) { const q = F.q.toLowerCase(); const cas = (S.C.casOf.get(s.store_code) || s.cas || []).join(' '); if (![s.store_name, s.store_code, s.city, cas].some((x) => String(x || '').toLowerCase().includes(q))) return false; }
    return true;
  }
  const rangeMonths = () => S.C.months.filter((m) => m >= S.F.from && m <= S.F.to);
  const focusMonth = () => { const ms = rangeMonths(); const f = ms.filter((m) => m <= S.C.focusYm); return f.length ? f[f.length - 1] : ms[ms.length - 1]; };
  const pendingTag = (m) => (S.C.share[m] < 0.5 ? '<div class="small muted" style="font-weight:400">bills pending</div>' : '');
  const fStores = () => [...S.C.SM.stores.values()].filter(passes);
  const mval = (r) => (!r ? 0 : S.F.measure === 'units' ? r.units : S.F.measure === 'actual' ? r.actual : r.final);
  function updateHeader() {
    const C = S.C; const nStores = S.stores.length;
    $('#dataInfo').textContent = (C.dd.bills.length ? inr(C.dd.bills.length) + ' bills · ' + (C.firstBillMonth ? 'bill months ' + ML(C.firstBillMonth.slice(0, 7)) + ' → ' + ML(C.lastBillMonth.slice(0, 7)) + ' · ' : '') : 'No bills yet · ') + inr(nStores) + ' stores in master';
    const issues = ['gaps', 'overlaps', 'rate', 'jumps'].reduce((s, k) => s + C.ch[k].length, 0) + C.dd.duplicates.length;
    $('#chkCount').textContent = inr(issues); $('#chkCount').className = 'pill ' + (issues ? 'warn' : 'good');
  }

  // ======================= render =======================
  function render() {
    $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
    $$('main > section').forEach((s) => s.classList.toggle('hidden', s.id !== 'tab-' + S.tab));
    $('#filters').classList.toggle('hidden', ['upload', 'manual', 'recon'].includes(S.tab));
    if (!S.C) return;
    if (!S.C.dd.bills.length && !S.stores.length && ['dash', 'summary', 'pivot', 'bills', 'checks', 'downloads'].includes(S.tab)) { $('#tab-' + S.tab).innerHTML = '<div class="card" style="text-align:center;padding:40px"><h2>No data yet</h2><p class="sub">Upload the Bill Download dump and the store master to start.</p><button class="btn primary" onclick="document.getElementById(\'goUpload\').click()">⬆ Upload</button></div>'; return; }
    ({ dash: renderDash, downloads: renderDownloads, recon: renderRecon, summary: renderSummary, pivot: renderPivot, bills: renderBills, manual: renderManual, stores: renderStores, checks: renderChecks, upload: renderUpload })[S.tab]();
  }

  // ---------- summary ----------
  const isLive = (r) => r.status === 'Live';
  const scopeIn = (...a) => (r) => a.includes(r.scope);
  const SUM_ROWS = () => [
    { sec: 'Stores (unique store count)' },
    { l: 'Total Live Stores', k: 'n', p: isLive, b: 1 },
    { l: 'Franchise', k: 'n', i: 1, p: (r) => isLive(r) && r.scope === 'Franchise' },
    { l: 'Power NA (on DG)', k: 'n', i: 1, p: (r) => isLive(r) && r.scope === 'Power NA (on DG)' },
    { l: 'Zepto & LL Scope Stores', k: 'n', i: 1, p: (r) => isLive(r) && scopeIn('Zepto', 'LL reimbursement', 'Information NA')(r), b: 1 },
    { l: 'Zepto', k: 'n', i: 2, p: (r) => isLive(r) && r.scope === 'Zepto' },
    { l: 'LL reimbursement', k: 'n', i: 2, p: (r) => isLive(r) && r.scope === 'LL reimbursement' },
    { l: 'Information NA', k: 'n', i: 2, p: (r) => isLive(r) && r.scope === 'Information NA' },
    { l: 'Meters on live stores', k: 'sum', p: isLive, v: (r) => S.C.meterCount.get(r.sc) || 0 },
    { sec: 'Bill status · Zepto & LL scope stores' },
    { l: 'Zepto – bill received', k: 'n', p: (r) => isLive(r) && r.scope === 'Zepto' && r.billStatus === 'Bill received' },
    { l: 'LL reimbursement – bill received', k: 'n', p: (r) => isLive(r) && r.scope === 'LL reimbursement' && r.billStatus === 'Bill received' },
    { l: 'Information NA – bill received', k: 'n', p: (r) => isLive(r) && r.scope === 'Information NA' && r.billStatus === 'Bill received' },
    { l: 'Short period bill (rest estimated)', k: 'n', p: (r) => isLive(r) && r.billStatus === 'Short period bill' },
    { l: 'First bill not received', k: 'n', p: (r) => isLive(r) && r.billStatus === 'First bill not received' },
    { l: 'Bill not received', k: 'n', p: (r) => isLive(r) && r.billStatus === 'Bill not received' },
    { sec: 'Bills received (whole bill in the month with most of its days)' },
    { l: 'Total Amount Received (Rs.)', k: 'sum', p: (r) => r.nBills > 0, v: (r) => r.received, b: 1 },
    { l: 'Total Units Billed (kWh/kVAh)', k: 'sum', p: (r) => r.nBills > 0, v: (r) => r.recUnits },
    { l: 'Avg Unit per store', k: 'avg', p: (r) => r.nBills > 0, v: (r) => r.recUnits },
    { l: 'Avg Bill per store (Rs.)', k: 'avg', p: (r) => r.nBills > 0, v: (r) => r.received },
    { sec: 'Actual cost of the month (every day in its own month) · Live stores' },
    { l: 'Actual Monthly Amount Paid - Live', k: 'sum', p: (r) => isLive(r) && r.actual !== 0, v: (r) => r.actual, b: 1 },
    { l: 'Actual Monthly Units - Live', k: 'sum', p: (r) => isLive(r) && r.units !== 0, v: (r) => r.units },
    { l: 'Avg Unit per store (Actual)', k: 'avg', p: (r) => isLive(r) && r.actual > 0, v: (r) => r.units },
    { l: 'Avg Bill per store (Rs.) (Actual)', k: 'avg', p: (r) => isLive(r) && r.actual > 0, v: (r) => r.actual },
    { l: 'Estimated Amount for Bills not received / short period', k: 'sum', p: (r) => r.provision > 0, v: (r) => r.provision },
    { l: 'FR Reimbursement', k: 'sum', p: (r) => r.fr > 0, v: (r) => r.fr },
    { l: 'Total Amount (Inc missing stores) - Live', k: 'sum', p: isLive, v: (r) => r.final, b: 2 },
    { l: 'MoM change', k: 'mom' },
    { l: 'Bills of stores not live that month (closed / upcoming / dark)', k: 'sum', p: (r) => !isLive(r) && r.status !== 'Not in store master' && r.actual !== 0, v: (r) => r.actual, muted: 1 },
    { l: 'Bills of CA nos not in store master', k: 'sum', p: (r) => r.status === 'Not in store master' && r.actual !== 0, v: (r) => r.actual, muted: 1 },
    { sec: 'Charges inside the bills received' },
    { l: 'ASD Charges (Amount)', k: 'sum', p: (r) => r.asd !== 0, v: (r) => r.asd },
    { l: 'Arrears', k: 'sum', p: (r) => r.arrear !== 0, v: (r) => r.arrear },
    { l: 'PF penalty', k: 'sum', p: (r) => r.pf !== 0, v: (r) => r.pf },
    { l: 'Late Payment Charges', k: 'sum', p: (r) => r.late !== 0, v: (r) => r.late },
    { l: 'Excess load surcharge', k: 'sum', p: (r) => r.excess !== 0, v: (r) => r.excess },
    { l: 'TOD Charges', k: 'sum', p: (r) => r.tod !== 0, v: (r) => r.tod },
  ];
  const STATUS_ROWS = [
    { l: 'Live', p: (r) => r.status === 'Live', b: 1 }, { l: 'Dark Mode', p: (r) => r.status === 'Dark Mode' }, { l: 'Temp Closed', p: (r) => r.status === 'Temp Closed' },
    { l: 'Upcoming', p: (r) => r.status === 'Upcoming' }, { l: 'Closed', p: (r) => r.status === 'Closed' },
    { l: 'New launches in the month', p: (r) => r.launchMonth },
    { l: 'Unique stores in master', p: (r) => r.status !== 'Not in store master' },
    { l: 'Meters (CA nos) on live stores', p: (r) => r.status === 'Live', v: (r) => S.C.meterCount.get(r.sc) || 0 },
    { l: 'CA nos with bills but not in master', p: (r) => r.status === 'Not in store master' && r.billKeys.length > 0 },
  ];
  function cellValue(row, recs) {
    const sel = recs.filter(row.p);
    if (row.k === 'n') return { v: sel.length, sel };
    const tot = sel.reduce((s, r) => s + row.v(r), 0);
    if (row.k === 'avg') return { v: sel.length ? tot / sel.length : 0, sel };
    return { v: tot, sel };
  }
  function recsFor(ym) { const ok = new Set(fStores().map((s) => s.store_code)); return S.C.SM.recs.filter((r) => r.ym === ym && ok.has(r.sc)); }
  function summaryData(months) {
    const rows = SUM_ROWS(); const R = {}; months.forEach((m) => (R[m] = recsFor(m)));
    const grid = rows.map((row) => (row.sec || row.k === 'mom' ? null : months.map((m) => cellValue(row, R[m]))));
    const totIdx = rows.findIndex((r) => r.l === 'Total Amount (Inc missing stores) - Live');
    const tot = months.map((_, j) => grid[totIdx][j].v);
    return { rows, R, grid, tot };
  }
  function summaryAoa(months) {
    const { rows, grid, tot } = summaryData(months);
    return [['Particulars', ...months.map(ML)], ...rows.map((row, i) => row.sec ? [row.sec] : row.k === 'mom' ? [row.l, ...months.map((m, j) => (j && tot[j - 1] ? +((tot[j] - tot[j - 1]) / tot[j - 1] * 100).toFixed(1) + '%' : ''))] : [' '.repeat((row.i || 0) * 4) + row.l, ...grid[i].map((c) => (row.k === 'avg' ? Math.round(c.v) : Math.round(c.v)))])];
  }
  function statusAoa(months) {
    const R = months.map((m) => recsFor(m));
    return [['Status', ...months.map(ML)], ...STATUS_ROWS.map((row) => [row.l, ...R.map((rs) => { const sel = rs.filter(row.p); return row.v ? sel.reduce((s, r) => s + row.v(r), 0) : sel.length; })])];
  }
  function renderSummary() {
    const months = rangeMonths(); const { rows, R, grid, tot } = summaryData(months);
    const focus = focusMonth(); const fi = months.indexOf(focus); const get = (l) => grid[rows.findIndex((r) => r.l === l)][fi];
    const fmt = (row, v) => (row.k === 'n' ? inr(v) : row.k === 'avg' ? inr(v) : inr(v));
    const stRecs = months.map((m) => R[m]);
    $('#tab-summary').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="l">Total EB (incl. estimate) · ${ML(focus)}</div><div class="v">${short(tot[fi] || 0)}</div><div class="d">${fi > 0 && tot[fi - 1] ? ((tot[fi] - tot[fi - 1]) / tot[fi - 1] * 100 > 0 ? '▲ ' : '▼ ') + Math.abs((tot[fi] - tot[fi - 1]) / tot[fi - 1] * 100).toFixed(1) + '% vs ' + ML(months[fi - 1]) : ''}</div></div>
        <div class="kpi"><div class="l">Actual (from bills) · ${ML(focus)}</div><div class="v">${short(get('Actual Monthly Amount Paid - Live').v)}</div><div class="d">${inr(get('Actual Monthly Units - Live').v)} units</div></div>
        <div class="kpi"><div class="l">Estimated · ${ML(focus)}</div><div class="v">${short(get('Estimated Amount for Bills not received / short period').v)}</div><div class="d">${inr(get('Estimated Amount for Bills not received / short period').sel.length)} stores, city-wise average</div></div>
        <div class="kpi"><div class="l">Live stores · ${ML(focus)}</div><div class="v">${inr(get('Total Live Stores').v)}</div><div class="d">${inr(get('Meters on live stores').v)} meters</div></div>
        <div class="kpi"><div class="l">Bills received · ${ML(focus)}</div><div class="v">${inr(get('Zepto – bill received').v + get('LL reimbursement – bill received').v + get('Information NA – bill received').v)}</div><div class="d">${inr(get('Bill not received').v + get('First bill not received').v)} not received · ${inr(get('Short period bill (rest estimated)').v)} short</div></div>
      </div>
      <div class="card"><h2>Month-on-month EB cost</h2><p class="sub">Actual from bills + estimate for missing days + FR reimbursement = total for live stores.</p>
        <div class="legend"><span><i class="sw" style="background:#257de0"></i>Actual</span><span><i class="sw" style="background:#f47230"></i>Estimated</span><span><i class="sw" style="background:#00b894"></i>FR reimbursement</span></div>
        <div class="chartbox"><canvas id="sumChart" aria-label="Monthly EB cost stacked bar chart"></canvas></div></div>
      <div class="card"><div class="row"><div><h2>Monthly bill summary</h2><p class="sub">Click any number to see the stores behind it. Filters above (region, status, EB scope, store type…) apply.</p></div><div class="spacer"></div><button class="btn sm" id="xSum">Export Excel</button></div>
        <div class="tablewrap" style="max-height:none"><table class="sumt"><thead><tr><th class="sticky">Particulars</th>${months.map((m) => `<th class="num">${ML(m)}${pendingTag(m)}</th>`).join('')}</tr></thead><tbody>
        ${rows.map((row, i) => row.sec ? `<tr class="sec"><td class="sticky" colspan="${months.length + 1}">${esc(row.sec)}</td></tr>`
          : row.k === 'mom' ? `<tr><td class="sticky muted" style="padding-left:24px">${esc(row.l)}</td>${months.map((m, j) => { const d = j && tot[j - 1] ? (tot[j] - tot[j - 1]) / tot[j - 1] * 100 : null; return `<td class="num muted">${d == null ? '' : (d > 0 ? '+' : '') + d.toFixed(1) + '%'}</td>`; }).join('')}</tr>`
          : `<tr class="${row.b === 2 ? 'grand' : row.b ? 'bold' : ''}${row.muted ? ' mutedrow' : ''}"><td class="sticky" style="padding-left:${10 + (row.i || 0) * 18}px">${esc(row.l)}</td>${months.map((m, j) => `<td class="num drill" data-r="${i}" data-m="${m}">${fmt(row, grid[i][j].v)}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div></div>
      <div class="card"><div class="row"><div><h2>Store status month on month</h2><p class="sub">Status each month from launch date, closed date and status in the store master. Unique store count. Click to drill.</p></div><div class="spacer"></div><button class="btn sm" id="xSt">Export Excel</button></div>
        <div class="tablewrap"><table><thead><tr><th class="sticky">Status</th>${months.map((m) => `<th class="num">${ML(m)}</th>`).join('')}</tr></thead><tbody>
        ${STATUS_ROWS.map((row, i) => `<tr class="${row.b ? 'bold' : ''}"><td class="sticky">${esc(row.l)}</td>${months.map((m, j) => { const sel = stRecs[j].filter(row.p); const v = row.v ? sel.reduce((s, r) => s + row.v(r), 0) : sel.length; return `<td class="num drill" data-s="${i}" data-m="${m}">${inr(v)}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table></div></div>`;
    // chart
    if (S.chart) S.chart.destroy();
    const ser = (f) => months.map((m) => R[m].filter(isLive).reduce((s, r) => s + f(r), 0));
    S.chart = new Chart($('#sumChart'), {
      type: 'bar', data: { labels: months.map(ML), datasets: [
        { label: 'Actual', data: ser((r) => r.actual), backgroundColor: '#257de0', borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 46 },
        { label: 'Estimated', data: ser((r) => r.provision), backgroundColor: '#f47230', borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 46 },
        { label: 'FR reimbursement', data: ser((r) => r.fr), backgroundColor: '#00b894', borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 46 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => c.dataset.label + ': ₹' + inr(c.raw), footer: (items) => 'Total: ₹' + inr(items.reduce((s, i) => s + i.raw, 0)) } } },
        scales: { x: { stacked: true, grid: { display: false }, ticks: { color: '#5c6370' } }, y: { stacked: true, grid: { color: '#eef0f3' }, ticks: { color: '#5c6370', callback: (v) => (v >= 1e7 ? (v / 1e7).toFixed(1) + ' Cr' : (v / 1e5).toFixed(0) + ' L') } } } },
    });
    $$('#tab-summary td.drill[data-r]').forEach((td) => (td.onclick = () => { const row = rows[+td.dataset.r]; const m = td.dataset.m; openDrill(row.l + ' · ' + ML(m), cellValue(row, R[m]).sel, row.v || ((r) => r.final), m); }));
    $$('#tab-summary td.drill[data-s]').forEach((td) => (td.onclick = () => { const row = STATUS_ROWS[+td.dataset.s]; const m = td.dataset.m; openDrill(row.l + ' · ' + ML(m), R[m].filter(row.p), (r) => r.final, m); }));
    $('#xSum').onclick = () => exportAoa(summaryAoa(months), 'EB monthly bill summary');
    $('#xSt').onclick = () => exportAoa(statusAoa(months), 'EB store status by month');
  }

  // ---------- drill + store drawers ----------
  function drawer(html) {
    $('#drawerHost').innerHTML = `<div class="scrim"></div><div class="drawer" role="dialog">${html}</div>`;
    const close = () => ($('#drawerHost').innerHTML = ''); $('.scrim').onclick = close; $('#dClose').onclick = close;
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
  }
  function openDrill(title, recs, vf, ym) {
    const list = recs.map((r) => ({ r, s: storeOf(r.sc), v: vf(r) })).sort((a, b) => b.v - a.v);
    drawer(`<div class="dh"><div><h2 style="margin:0">${esc(title)}</h2><div class="small muted">${inr(list.length)} stores · total ${inr(list.reduce((s, x) => s + x.v, 0))}. Click a store for its bills and links.</div></div><div class="spacer"></div><button class="btn sm" id="xDrill">Export</button><button class="btn sm" id="dClose">Close ✕</button></div>
      <div class="db"><div class="tablewrap"><table id="tDrill"><thead><tr><th>Store</th><th>City</th><th>Region</th><th>EB scope</th><th>Status</th><th>Bill status</th><th class="num">Value</th><th class="num">Actual ₹</th><th class="num">Estimated ₹</th><th class="num">Final ₹</th><th class="num">Days billed</th></tr></thead><tbody>
      ${list.slice(0, 2000).map((x) => `<tr data-sc="${esc(x.r.sc)}" style="cursor:pointer"><td>${esc(x.s.store_name)}<div class="small muted">${esc(x.s.unmapped ? 'CA ' + x.r.sc.slice(3) : x.s.store_code)}</div></td><td>${esc(x.s.city)}</td><td>${esc(x.s.region)}</td><td>${esc(x.r.scope)}</td><td>${esc(x.r.status)}</td><td>${esc(x.r.billStatus)}</td><td class="num"><b>${inr(x.v)}</b></td><td class="num">${inr(x.r.actual)}</td><td class="num">${inr(x.r.provision)}</td><td class="num">${inr(x.r.final)}</td><td class="num">${x.r.covered}/${x.r.liveDays || x.r.dim}</td></tr>`).join('')}
      </tbody></table></div></div>`);
    $$('#tDrill tbody tr').forEach((tr) => (tr.onclick = () => openStore(tr.dataset.sc, ym)));
    $('#xDrill').onclick = () => exportAoa([['Store', 'Store code', 'City', 'Region', 'EB scope', 'Status', 'Bill status', 'Value', 'Actual', 'Estimated', 'FR', 'Final', 'Days billed', 'Live days'], ...list.map((x) => [x.s.store_name, x.s.store_code, x.s.city, x.s.region, x.r.scope, x.r.status, x.r.billStatus, Math.round(x.v), Math.round(x.r.actual), Math.round(x.r.provision), Math.round(x.r.fr), Math.round(x.r.final), x.r.covered, x.r.liveDays])], title);
  }
  const linkList = (keys) => [...new Set(keys)].map((k) => S.C.byKey.get(k)).filter((b) => b && b.pdf_link).map((b) => `<a href="${esc(b.pdf_link)}" target="_blank" rel="noopener">${fd(b.period_from)}→${fd(b.period_to)}</a>`).join('<br>');
  function openStore(sc, focusYm) {
    const s = storeOf(sc); const months = S.C.months.filter((m) => { const r = rec(sc, m); return r && (r.status !== 'Upcoming' && (r.status !== 'Closed' || r.actual)); });
    const bills = (S.C.billsOf.get(sc) || []).slice().sort((a, b) => (a.period_from < b.period_from ? -1 : 1));
    drawer(`<div class="dh"><div><h2 style="margin:0">${esc(s.store_name)}</h2><div class="small muted">${esc(s.unmapped ? 'Not in store master' : s.store_code)} · ${esc(s.city)} ${s.region ? '· ' + esc(s.region) : ''} · ${esc(E.normScope(s.eb_scope))} · ${esc(curStatus(s))}${s.store_type ? ' · ' + esc(s.store_type) : ''}${s.colocation ? ' · ' + esc(s.colocation) : ''}${s.ownership ? ' · ' + esc(s.ownership) : ''}${s.project_code ? ' · ' + esc(s.project_code) : ''}${s.launch_date ? ' · launched ' + fd(s.launch_date) : ''}${s.closed_date ? ' · closed ' + fd(s.closed_date) : ''}<br>CA nos: ${esc((S.C.casOf.get(sc) || s.cas || []).join(', ') || '—')}</div></div><div class="spacer"></div>${s.unmapped ? '' : '<button class="btn sm" id="dEdit">Edit store</button>'}<button class="btn sm" id="dClose">Close ✕</button></div>
      <div class="db"><h3 style="margin-top:0">Month-wise</h3><div class="tablewrap"><table><thead><tr><th>Month</th><th>Status</th><th>Bill status</th><th class="num">Days billed / live</th><th class="num">Actual ₹</th><th class="num">Actual units</th><th class="num">Estimated ₹</th><th class="num">FR ₹</th><th class="num">Final ₹</th><th class="num">Bills received ₹ (whole)</th><th class="num">Units billed</th><th>Bill links</th></tr></thead><tbody>
      ${months.map((m) => { const r = rec(sc, m); return `<tr${m === focusYm ? ' style="background:var(--accent-soft)"' : ''}><td>${ML(m)}</td><td>${esc(r.status)}</td><td>${esc(r.billStatus)}</td><td class="num${r.status === 'Live' && r.covered < r.liveDays - 1 ? ' partial' : ''}">${r.covered} / ${r.liveDays}</td><td class="num">${inr(r.actual)}</td><td class="num">${inr(r.units)}</td><td class="num" title="${esc(r.avgBasis || '')}">${inr(r.provision)}${r.provision ? `<div class="small muted">${r.missingDays}d × ${esc(r.avgBasis)}</div>` : ''}</td><td class="num">${inr(r.fr)}</td><td class="num"><b>${inr(r.final)}</b></td><td class="num">${inr(r.received)}</td><td class="num">${inr(r.recUnits)}</td><td class="small">${linkList(r.billKeys)}</td></tr>`; }).join('')}
      </tbody></table></div><h3>Bills</h3><div class="tablewrap"><table><thead>${billHead(false)}</thead><tbody>${bills.map((b) => billRow(b, false)).join('') || '<tr><td colspan="16" class="muted">No bills</td></tr>'}</tbody></table></div></div>`);
    if (!s.unmapped) $('#dEdit').onclick = () => editStore(sc);
  }

  // ---------- pivot ----------
  function renderPivot() {
    const months = rangeMonths(); const mlabel = { final: 'Final ₹ (actual + estimate + FR)', actual: 'Actual ₹', units: 'Actual units' }[S.F.measure];
    let rows = fStores().map((s) => { const v = months.map((m) => mval(rec(s.store_code, m))); return { s, v, total: v.reduce((a, b) => a + b, 0) }; })
      .filter((x) => x.total !== 0 || months.some((m) => { const r = rec(x.s.store_code, m); return r && r.status === 'Live'; }));
    const { col, dir } = S.pivotSort;
    rows.sort((a, b) => { let x, y; if (col === 'total') { x = a.total; y = b.total; } else if (['store_name', 'city', 'region'].includes(col)) { x = String(a.s[col] || '').toLowerCase(); y = String(b.s[col] || '').toLowerCase(); } else { const i = months.indexOf(col); x = a.v[i]; y = b.v[i]; } return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    const LIM = 2000; const colTot = months.map((_, i) => rows.reduce((s, r) => s + r.v[i], 0));
    const arrow = (c) => (S.pivotSort.col === c ? (S.pivotSort.dir > 0 ? ' ▲' : ' ▼') : '');
    $('#tab-pivot').innerHTML = `<div class="card"><div class="row"><div><h2>Store × month · ${mlabel}</h2><p class="sub">${inr(rows.length)} stores. Click a store for month-wise detail, bill links and charges. Change “Show” above for actual / units.</p></div><div class="spacer"></div><button class="btn sm" id="xPivot">Export Excel</button></div>
      <div class="legend"><span><i class="sw" style="background:var(--partial)"></i>Bills cover fewer days than the store was live — rest estimated</span><span><i class="sw" style="background:#f3f4f6"></i>Not live that month</span></div>
      <div class="tablewrap"><table id="tPivot"><thead><tr><th class="sticky" data-s="store_name">Store${arrow('store_name')}</th><th data-s="city">City${arrow('city')}</th><th data-s="region">Region${arrow('region')}</th>${months.map((m) => `<th class="num" data-s="${m}">${ML(m)}${arrow(m)}</th>`).join('')}<th class="num" data-s="total">Total${arrow('total')}</th></tr></thead><tbody>
      ${rows.slice(0, LIM).map((x) => `<tr data-sc="${esc(x.s.store_code)}" style="cursor:pointer"><td class="sticky">${esc(x.s.store_name)}<div class="small muted">${esc(x.s.unmapped ? 'CA ' + x.s.store_code.slice(3) + ' · not in master' : x.s.store_code)}</div></td><td class="small">${esc(x.s.city)}</td><td class="small">${esc(x.s.region)}</td>${months.map((m, i) => { const r = rec(x.s.store_code, m); if (!r) return '<td class="none">—</td>'; const cls = r.status !== 'Live' && r.status !== 'Not in store master' ? ' notlive' : r.status === 'Live' && r.covered < r.liveDays - 1 ? ' partial' : ''; return `<td class="num${cls}" title="${esc(r.status + ' · ' + (r.billStatus || '') + ' · ' + r.covered + ' of ' + r.liveDays + ' live days billed')}">${x.v[i] ? inr(x.v[i]) : r.status === 'Live' ? '0' : '—'}</td>`; }).join('')}<td class="num"><b>${inr(x.total)}</b></td></tr>`).join('')}
      </tbody><tfoot><tr><td class="sticky">Total</td><td></td><td></td>${colTot.map((v) => `<td class="num">${inr(v)}</td>`).join('')}<td class="num">${inr(colTot.reduce((a, b) => a + b, 0))}</td></tr></tfoot></table></div>
      ${rows.length > LIM ? `<p class="small muted">Showing first ${LIM} — narrow filters or export for all.</p>` : ''}</div>`;
    $$('#tPivot thead th').forEach((th) => (th.onclick = () => { const c = th.dataset.s; S.pivotSort = { col: c, dir: S.pivotSort.col === c ? -S.pivotSort.dir : (['store_name', 'city', 'region'].includes(c) ? 1 : -1) }; renderPivot(); }));
    $$('#tPivot tbody tr').forEach((tr) => (tr.onclick = () => openStore(tr.dataset.sc)));
    $('#xPivot').onclick = () => exportAoa([['Store', 'Store code', 'City', 'Region', 'EB scope', 'Store type', 'Status', ...months.map(ML), 'Total'], ...rows.map((x) => [x.s.store_name, x.s.store_code, x.s.city, x.s.region, E.normScope(x.s.eb_scope), x.s.store_type, curStatus(x.s), ...x.v.map((v) => Math.round(v)), Math.round(x.total)])], 'EB store by month ' + S.F.measure);
  }

  // ---------- bills ----------
  function splitText(pb) {
    if (!pb) return '';
    if (pb.alloc.length === 1) return `<b>${ML(pb.alloc[0].ym)}</b> whole bill` + (pb.parts.length > 1 ? ' <span class="muted">(RAW EB style)</span>' : '');
    return pb.alloc.map((a) => `<b>${ML(a.ym)}</b> ${a.days}d ₹${inr(pb.amt * a.share)}`).join(' · ');
  }
  const billHead = (withStore) => `<tr>${withStore ? '<th>Store / CA</th>' : '<th>CA no.</th>'}<th>Bill month</th><th>Period (from → to)</th><th class="num">Days</th><th class="num">Total charges (before due)</th><th class="num">Current bill</th><th class="num">Arrear</th><th class="num">Amount used ₹</th><th class="num">Total units</th><th>Put into month(s)</th><th class="num">PF pen.</th><th class="num">Late fee</th><th class="num">Excess load</th><th class="num">TOD</th><th class="num">ASD</th><th>Notes</th><th>Link</th></tr>`;
  function billRow(b, withStore) {
    const pb = S.C.al.perBill.get(b.key); const s = storeOf(S.C.SM.storeOfBill.get(b.key));
    const src = { reading: '', expense: '<span class="pill">expense period</span>', days: '<span class="pill">days of bill</span>', assumed: '<span class="pill warn">period assumed</span>', manual: '<span class="pill info">manual</span>' }[b.period_src] || '';
    const notes = [pb && pb.note, pb && pb.eff.trimmed ? 'Overlaps earlier bill by ' + pb.eff.trimmed + ' days – counted from ' + E.fmtDate(pb.eff.from) : '', pb && pb.eff.inside ? 'Whole period already billed – check double count' : '', b.bill_flags].filter(Boolean);
    const z = (v) => (v ? inr(v) : '');
    return `<tr>${withStore ? `<td>${esc(s.store_name || b.site_id)}<div class="small muted">${esc(b.ca)}</div></td>` : `<td class="small">${esc(b.ca)}</td>`}<td>${b.bill_month ? ML(b.bill_month.slice(0, 7)) : ''}</td><td class="small">${fd(b.period_from)} → ${fd(b.period_to)} ${src}</td><td class="num">${b.days}</td><td class="num">${inr(b.abdd)}</td><td class="num">${inr(b.current_amt)}</td><td class="num">${z(b.arrear)}</td><td class="num"><b>${inr(pb ? pb.amt : 0)}</b></td><td class="num">${inr(b.units)}</td><td class="split">${splitText(pb)}</td><td class="num">${z(b.pf_penalty)}</td><td class="num">${z(b.late_fee)}</td><td class="num">${z(b.excess_load)}</td><td class="num">${z(b.tod)}</td><td class="num">${z(b.asd)}</td><td class="small">${notes.map(esc).join('<br>')}</td><td>${b.pdf_link ? `<a href="${esc(b.pdf_link)}" target="_blank" rel="noopener">PDF</a>` : ''}</td></tr>`;
  }
  function renderBills() {
    const set = new Set(rangeMonths()); const ok = new Set(fStores().map((s) => s.store_code));
    let list = S.C.dd.bills.filter((b) => ok.has(S.C.SM.storeOfBill.get(b.key))).filter((b) => { const pb = S.C.al.perBill.get(b.key); return pb && pb.alloc.some((a) => set.has(a.ym)); });
    if (S.billsOnly === 'split') list = list.filter((b) => S.C.al.perBill.get(b.key).alloc.length > 1);
    if (S.billsOnly === 'notes') list = list.filter((b) => { const pb = S.C.al.perBill.get(b.key); return pb.note || pb.eff.trimmed || pb.eff.inside || b.period_src === 'assumed'; });
    if (S.billsOnly === 'manual') list = list.filter((b) => b.source === 'manual');
    list.sort((a, b) => (a.ca < b.ca ? -1 : a.ca > b.ca ? 1 : a.period_from < b.period_from ? -1 : 1));
    const P = 100; const pages = Math.max(1, Math.ceil(list.length / P)); S.billsPage = Math.min(S.billsPage, pages - 1);
    $('#tab-bills').innerHTML = `<div class="card"><div class="row"><div><h2>Bills, charges and how each was split</h2><p class="sub">${inr(list.length)} bills touching ${ML(S.F.from)} → ${ML(S.F.to)}.</p></div><div class="spacer"></div>
      <div class="seg" id="bOnly"><button data-v="all">All</button><button data-v="split">Split across months</button><button data-v="notes">With notes</button><button data-v="manual">Manual / LL</button></div><button class="btn sm" id="xBills">Export Excel</button></div>
      <div class="tablewrap"><table><thead>${billHead(true)}</thead><tbody>${list.slice(S.billsPage * P, S.billsPage * P + P).map((b) => billRow(b, true)).join('')}</tbody></table></div>
      <div class="pager"><button class="btn sm" id="pPrev" ${S.billsPage ? '' : 'disabled'}>‹ Prev</button>Page ${S.billsPage + 1} of ${pages}<button class="btn sm" id="pNext" ${S.billsPage < pages - 1 ? '' : 'disabled'}>Next ›</button></div></div>`;
    $$('#bOnly button').forEach((b) => { b.classList.toggle('on', b.dataset.v === S.billsOnly); b.onclick = () => { S.billsOnly = b.dataset.v; S.billsPage = 0; renderBills(); }; });
    $('#pPrev').onclick = () => { S.billsPage--; renderBills(); }; $('#pNext').onclick = () => { S.billsPage++; renderBills(); };
    $('#xBills').onclick = () => exportAoa([['Store', 'Store code', 'CA no.', 'City', 'Region', 'Board', 'Bill month', 'Period from', 'Period to', 'Days', 'Period source', 'Total charges (before due)', 'Current bill amount', 'Arrear', 'Amount used', 'Total units', 'Split into months', 'Energy', 'Fixed', 'PF penalty', 'Late fee', 'Excess load', 'TOD', 'ASD', 'Notes', 'Link'],
      ...list.map((b) => { const pb = S.C.al.perBill.get(b.key); const s = storeOf(S.C.SM.storeOfBill.get(b.key)); return [s.store_name, s.unmapped ? '' : s.store_code, b.ca, s.city, s.region, b.board, b.bill_month ? ML(b.bill_month.slice(0, 7)) : '', b.period_from, b.period_to, b.days, b.period_src, b.abdd, b.current_amt, b.arrear, Math.round(pb.amt), b.units, pb.alloc.map((a) => ML(a.ym) + ' ' + a.days + 'd ' + Math.round(pb.amt * a.share)).join(' | '), b.energy, b.fixed, b.pf_penalty, b.late_fee, b.excess_load, b.tod, b.asd, [pb.note, b.bill_flags].filter(Boolean).join('; '), b.pdf_link || '']; })], 'EB bills and splits');
  }

  // ---------- manual entries (LL bills etc.) ----------
  function storeOptions() { return S.stores.slice().sort((a, b) => String(a.store_name).localeCompare(String(b.store_name))).map((s) => `<option value="${esc(s.store_code)}">${esc(s.store_name)} · ${esc(E.normScope(s.eb_scope))}</option>`).join(''); }
  function renderManual() {
    const e = S.editManual || { entry_type: 'll_bill' };
    const list = S.manual.slice().sort((a, b) => (b.id || 0) - (a.id || 0));
    const nm = (sc) => (S.stores.find((s) => s.store_code === sc) || {}).store_name || '';
    $('#tab-manual').innerHTML = `<div class="grid2"><div class="card"><h2>${e.id ? 'Edit entry #' + e.id : 'Add LL bill / manual entry'}</h2><p class="sub">For bills that don’t come in the dump (landlord / LL reimbursement), FR reimbursement amounts and months a store ran on DG. Bills are split by days into months exactly like dump bills.</p>
      <form id="mForm"><div class="formgrid">
        <div class="field"><label>Type</label><select id="mType">${Object.entries(MTYPES).map(([k, v]) => `<option value="${k}"${k === e.entry_type ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Store code</label><input id="mStore" list="storeList" required value="${esc(e.store_code || '')}" placeholder="type store name or code"><datalist id="storeList">${storeOptions()}</datalist></div>
        <div class="field b-only"><label>Consumer no. (optional)</label><input id="mCa" value="${esc(e.ca || '')}"></div>
        <div class="field b-only"><label>Bill period from</label><input id="mFrom" type="date" value="${esc(e.period_from || '')}"></div>
        <div class="field b-only"><label>Bill period to (next bill’s start date)</label><input id="mTo" type="date" value="${esc(e.period_to || '')}"></div>
        <div class="field m-only"><label>Month</label><input id="mMonth" type="month" value="${esc((e.month || '').slice(0, 7))}"></div>
        <div class="field a-only"><label>Amount ₹</label><input id="mAmt" type="number" step="0.01" value="${esc(e.amount == null ? '' : e.amount)}"></div>
        <div class="field b-only"><label>Units</label><input id="mUnits" type="number" step="0.01" value="${esc(e.units == null ? '' : e.units)}"></div>
        <div class="field b-only" style="grid-column:1/-1"><label>Bill / invoice link</label><input id="mLink" type="url" value="${esc(e.link || '')}" placeholder="https://…"></div>
        <div class="field" style="grid-column:1/-1"><label>Remarks</label><input id="mRem" value="${esc(e.remarks || '')}"></div>
      </div><div class="err" id="mErr"></div><div class="row"><button class="btn primary" type="submit">${e.id ? 'Save changes' : 'Add entry'}</button>${e.id ? '<button class="btn" type="button" id="mCancel">Cancel edit</button>' : ''}</div></form></div>
      <div class="card"><h2>Bulk upload</h2><p class="sub">Excel with columns: Type (LL bill / Other bill / FR reimbursement / Power NA), Store Code, Consumer No, Period From, Period To, Month, Amount, Units, Bill Link, Remarks.</p>
        <div class="row"><button class="btn" id="mTpl">Download template</button></div><div class="drop" id="mDrop" style="margin-top:12px"><b>Drop filled template</b> or click</div><input type="file" id="mFile" accept=".xlsx,.xls,.csv" class="hidden"><div id="mRes"></div></div></div>
      <div class="card"><div class="row"><h2>Entries (${inr(list.length)})</h2><div class="spacer"></div><button class="btn sm" id="xMan">Export Excel</button></div>
      <div class="tablewrap"><table><thead><tr><th>#</th><th>Type</th><th>Store</th><th>CA</th><th>Period / month</th><th class="num">Amount</th><th class="num">Units</th><th>Link</th><th>Remarks</th><th>By</th><th></th></tr></thead><tbody>
      ${list.map((m) => `<tr><td>${m.id}</td><td>${esc(MTYPES[m.entry_type] || m.entry_type)}</td><td>${esc(nm(m.store_code))}<div class="small muted">${esc(m.store_code)}</div></td><td class="small">${esc(m.ca || '')}</td><td class="small">${m.period_from ? fd(m.period_from) + ' → ' + fd(m.period_to) : m.month ? ML(m.month.slice(0, 7)) : ''}</td><td class="num">${inr(m.amount)}</td><td class="num">${inr(m.units)}</td><td>${m.link ? `<a href="${esc(m.link)}" target="_blank" rel="noopener">link</a>` : ''}</td><td class="small">${esc(m.remarks || '')}</td><td class="small muted">${esc(m.created_by || '')}</td><td class="row"><button class="btn sm" data-edit="${m.id}">Edit</button><button class="btn sm danger" data-mdel="${m.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="11" class="muted">No entries yet</td></tr>'}
      </tbody></table></div></div>`;
    const sync = () => { const t = $('#mType').value; const bill = t === 'll_bill' || t === 'other_bill'; $$('.b-only').forEach((x) => x.classList.toggle('hidden', !bill)); $$('.m-only').forEach((x) => x.classList.toggle('hidden', bill)); $$('.a-only').forEach((x) => x.classList.toggle('hidden', t === 'power_na')); };
    $('#mType').onchange = sync; sync();
    if ($('#mCancel')) $('#mCancel').onclick = () => { S.editManual = null; renderManual(); };
    $('#mForm').onsubmit = async (ev) => {
      ev.preventDefault(); const t = $('#mType').value; const bill = t === 'll_bill' || t === 'other_bill';
      const row = { entry_type: t, store_code: $('#mStore').value.trim(), ca: $('#mCa').value.trim() || null, period_from: bill ? $('#mFrom').value || null : null, period_to: bill ? $('#mTo').value || null : null,
        month: !bill && $('#mMonth').value ? $('#mMonth').value + '-01' : null, amount: t === 'power_na' ? null : +$('#mAmt').value || 0, units: bill ? +$('#mUnits').value || 0 : null, link: bill ? $('#mLink').value.trim() || null : null, remarks: $('#mRem').value.trim() || null };
      const err = validateManual(row); if (err) { $('#mErr').textContent = err; return; }
      try { if (S.editManual && S.editManual.id) { await DB.update('manual', S.editManual.id, row); } else { row.created_by = S.user ? S.user.email : 'demo'; await DB.insert('manual', row); } S.editManual = null; toast('Saved'); await loadData(); } catch (er) { $('#mErr').textContent = er.message || String(er); }
    };
    $$('[data-edit]').forEach((b) => (b.onclick = () => { S.editManual = S.manual.find((m) => String(m.id) === b.dataset.edit); renderManual(); window.scrollTo(0, 0); }));
    $$('[data-mdel]').forEach((b) => (b.onclick = async () => { if (!confirm('Delete entry #' + b.dataset.mdel + '?')) return; try { await DB.delWhere('manual', 'id', S.manual.find((m) => String(m.id) === b.dataset.mdel).id); toast('Deleted'); await loadData(); } catch (er) { toast(er.message || String(er), 6000); } }));
    $('#mTpl').onclick = () => exportAoa([['Type', 'Store Code', 'Consumer No', 'Period From', 'Period To', 'Month', 'Amount', 'Units', 'Bill Link', 'Remarks'], ['LL bill', 'BLR_EXAMPLE_P01R0CC', '', '2026-11-01', '2026-12-01', '', 45000, 4200, 'https://…', 'Landlord invoice Nov'], ['FR reimbursement', 'NOD_EXAMPLE_N01R0FF', '', '', '', '2026-11', 30000, '', '', ''], ['Power NA', 'HYD_EXAMPLE_P01R0CC', '', '', '', '2026-11', '', '', '', 'On DG full month']], 'EB manual entries template');
    $('#xMan').onclick = () => exportAoa([['#', 'Type', 'Store Code', 'Store', 'Consumer No', 'Period From', 'Period To', 'Month', 'Amount', 'Units', 'Link', 'Remarks', 'By'], ...list.map((m) => [m.id, MTYPES[m.entry_type], m.store_code, nm(m.store_code), m.ca, m.period_from, m.period_to, m.month ? m.month.slice(0, 7) : '', m.amount, m.units, m.link, m.remarks, m.created_by])], 'EB manual entries');
    dropZone($('#mDrop'), $('#mFile'), handleManualFile);
  }
  function validateManual(r) {
    if (!r.store_code) return 'Store code is needed.';
    if (!S.stores.some((s) => s.store_code === r.store_code)) return 'Store code “' + r.store_code + '” is not in the store master — add the store first.';
    if (r.entry_type === 'll_bill' || r.entry_type === 'other_bill') { if (!r.period_from || !r.period_to) return 'Bill period from and to are needed.'; if (r.period_to <= r.period_from) return 'Period “to” must be after “from”.'; if (!(r.amount > 0)) return 'Amount is needed.'; }
    else { if (!r.month) return 'Month is needed.'; if (r.entry_type === 'fr' && !(r.amount > 0)) return 'Amount is needed.'; }
    return '';
  }
  async function handleManualFile(file) {
    const box = $('#mRes'); box.innerHTML = '<p class="muted">Reading…</p>';
    try {
      const rows = sheetWithHeader(await readWorkbook(file), ['storecode']); if (!rows) { box.innerHTML = '<p class="err">Need a “Store Code” column.</p>'; return; }
      const g = (r, ...ks) => { for (const k of Object.keys(r)) if (ks.includes(E.norm(k))) return r[k]; return null; };
      const typ = (v) => { const s = String(v || '').toLowerCase(); return /fr|franch/.test(s) ? 'fr' : /power|dg/.test(s) ? 'power_na' : /other/.test(s) ? 'other_bill' : 'll_bill'; };
      const ok = [], bad = [];
      rows.forEach((r, i) => {
        const t = typ(g(r, 'type')); const mon = g(r, 'month'); const bm = E.parseBillMonth(mon instanceof Date ? mon : mon);
        const o = { entry_type: t, store_code: String(g(r, 'storecode') || '').trim(), ca: g(r, 'consumerno', 'consumerid', 'cano') ? E.cleanCA(g(r, 'consumerno', 'consumerid', 'cano')) : null,
          period_from: E.iso(E.parseDate(g(r, 'periodfrom'))), period_to: E.iso(E.parseDate(g(r, 'periodto'))), month: bm ? E.ymKey(bm.y, bm.m) + '-01' : null,
          amount: E.num(g(r, 'amount')), units: E.num(g(r, 'units')), link: g(r, 'billlink', 'link') || null, remarks: g(r, 'remarks') || null, created_by: S.user ? S.user.email : 'demo' };
        if (t === 'll_bill' || t === 'other_bill') { o.month = null; } else { o.period_from = o.period_to = null; }
        if (!o.store_code) return; const e = validateManual(o); if (e) bad.push('Row ' + (i + 2) + ': ' + e); else ok.push(o);
      });
      box.innerHTML = `<p>${inr(ok.length)} entries ready${bad.length ? `, <span class="err">${inr(bad.length)} with problems</span>` : ''}.</p>${bad.length ? `<div class="small err">${bad.slice(0, 15).map(esc).join('<br>')}</div>` : ''}<div class="row"><button class="btn primary" id="mSave" ${ok.length ? '' : 'disabled'}>Add ${inr(ok.length)} entries</button></div>`;
      $('#mSave').onclick = async (ev) => { ev.target.disabled = true; try { for (const o of ok) await DB.insert('manual', o); toast('Added ' + ok.length + ' entries'); await loadData(); } catch (er) { toast(er.message || String(er), 7000); ev.target.disabled = false; } };
    } catch (er) { box.innerHTML = '<p class="err">' + esc(er.message || er) + '</p>'; }
  }

  // ---------- store master ----------
  // Store master fields: [key, Excel header, level (s = store, m = meter / consumer no.), header aliases, type]
  const SF = [
    ['region', 'Region', 's', ['region'], ''], ['city', 'City', 's', ['city'], ''], ['store_name', 'Store Name', 's', ['storename'], ''], ['store_code', 'Store Code', 's', ['storecode'], ''],
    ['project_code', 'Project Code', 's', ['projectcode'], ''], ['launch_date', 'Launch date', 's', ['launchdate'], 'date'], ['launch_month', 'Launch Month', 's', ['launchmonth'], 'month'],
    ['closed_date', 'Closed date', 's', ['closeddate'], 'date'], ['closed_month', 'Closed Month', 's', ['closedmonth'], 'month'],
    ['raw_status', 'Store status', 's', ['storestatus'], ''], ['status', 'Store Final Status', 's', ['storefinalstatus', 'storestatus'], ''],
    ['ownership', 'Store owned by/Franchise/inhouse', 's', ['storeownedbyfranchiseinhouse', 'storeownedby', 'ownership'], ''],
    ['store_type', 'Store Type', 's', ['storetype'], ''], ['colocation', 'Standalone Co-located', 's', ['standalonecolocated', 'standaloneorcolocated', 'colocation'], ''],
    ['cafe', 'Cafe (Yes/No)', 's', ['cafeyesno', 'cafe'], ''], ['cafe_status', 'Cafe Status', 's', ['cafestatus'], ''], ['cafe_launch_month', 'Cafe Launch month', 's', ['cafelaunchmonth'], 'month'], ['cafe_closure_month', 'Cafe Closure Month', 's', ['cafeclosuremonth'], 'month'],
    ['pharma', 'Pharma (Yes/No)', 's', ['pharmayesno', 'pharma'], ''], ['pharma_status', 'Pharma Status', 's', ['pharmastatus'], ''],
    ['meter_count', 'Meter count', 's', ['metercount'], 'num'],
    ['cycle', 'Cycle', 'm', ['cycle', 'billingcycle'], ''], ['eb_board', 'EB Board Name / Landlord Name', 'm', ['ebboardnamelandlordname', 'ebboardname', 'boardname', 'landlordname'], ''],
    ['billing_unit', 'Billing done in KWH/KVAH', 'm', ['billingdoneinkwhkvah', 'billingunit'], ''], ['ca', 'Consumer No.', 'm', ['consumerno', 'consumernos', 'consumerid', 'consumernumber', 'cano'], 'ca'],
    ['mf', 'MF', 'm', ['mf', 'multiplyingfactor'], 'num'], ['load_agreement', 'Load As per Agreement', 'm', ['loadasperagreement'], ''], ['sanctioned_load', 'Sanctioned Load', 'm', ['sanctionedload'], ''],
    ['eb_scope', 'EB Scope', 's', ['ebscope'], ''], ['status_since', 'Status Since', 's', ['statussince'], 'date'],
    ['fr_amount', 'FR Monthly Amount', 's', ['frmonthlyamount', 'framount'], 'num'], ['remarks', 'Remarks', 's', ['remarks'], ''],
  ];
  const SF_MAIN = 28; // the 28 RAW EB store columns; the rest are optional extras
  // a consumer no. has digits and only letters / digits / dashes (landlord names, “LL reimbursement”, “Common for DH&SS” are not)
  const isCaNo = (x) => x.length >= 3 && /\d/.test(x) && /^[A-Za-z0-9-]+$/.test(x) && (x.match(/\d/g) || []).length >= x.length / 2;
  const STORE_KEYS = ['store_code', 'store_name', 'region', 'city', 'project_code', 'status', 'raw_status', 'status_since', 'eb_scope', 'store_type', 'ownership', 'colocation', 'launch_date', 'launch_month', 'closed_date', 'closed_month', 'cafe', 'cafe_status', 'cafe_launch_month', 'cafe_closure_month', 'pharma', 'pharma_status', 'meter_count', 'fr_amount', 'remarks'];
  const METER_KEYS = ['ca', 'ca_raw', 'store_code', 'cycle', 'eb_board', 'billing_unit', 'mf', 'load_agreement', 'sanctioned_load'];
  const pick = (o, keys) => { const r = {}; keys.forEach((k) => (r[k] = o[k] === undefined || o[k] === '' ? null : o[k])); return r; };
  const metersOf = (sc) => S.meters.filter((m) => m.store_code === sc);
  /** one row per consumer no. (stores without a consumer no. get one row) — same columns as the bulk upload */
  function storeMasterAoa(list) {
    const out = [SF.map((f) => f[1])];
    for (const s of list || S.stores) {
      const ms = metersOf(s.store_code); const rows = ms.length ? ms : [{}];
      for (const m of rows) out.push(SF.map(([k, , lvl, , type]) => { const v = k === 'ca' ? m.ca_raw || m.ca : lvl === 'm' ? m[k] : type === 'month' ? (s[k] ? ML(String(s[k]).slice(0, 7)) : '') : type === 'date' ? (s[k] ? E.fmtDate(E.fromIso(s[k])) : '') : s[k]; return v == null ? '' : v; }));
    }
    return out;
  }
  function renderStores() {
    const list = S.stores.filter((s) => passes(Object.assign({ unmapped: false }, s))).sort((a, b) => String(a.store_name).localeCompare(String(b.store_name)));
    const cnt = {}; list.forEach((s) => { const k = E.normStatus(s.status); cnt[k] = (cnt[k] || 0) + 1; });
    $('#tab-stores').innerHTML = `<div class="card"><div class="row"><div><h2>Store master · ${inr(list.length)} stores · ${inr(list.reduce((n, s) => n + (S.C.meterCount.get(s.store_code) || 0), 0))} consumer nos</h2><p class="sub">${Object.entries(cnt).map(([k, v]) => esc(k) + ' ' + inr(v)).join(' · ')}. Click a store to edit. Launch / closed dates drive the month-wise status.</p></div><div class="spacer"></div>
      <button class="btn primary" id="sAdd">+ Add store</button></div></div>
      <div class="card"><h2>Bulk update from Excel</h2><p class="sub">One row per consumer no. (like RAW EB). Columns: the 28 RAW EB store columns (${SF.slice(0, SF_MAIN).map((f) => esc(f[1])).join(', ')}) — plus optional EB Scope, Status Since, FR Monthly Amount, Remarks. Excel, CSV or tab-separated .txt. Rows are matched on <b>Store Code</b>; only the columns in your file are changed, <b>blank cells leave the old value</b>. New store codes are added. Your RAW EB sheet also works as it is.</p>
        <div class="row"><button class="btn" id="sTpl">Download blank template</button><button class="btn" id="xStores">Download Store RAW dump (all columns — edit & re-upload)</button></div>
        <div class="drop" id="sDrop" style="margin-top:12px"><b>Drop the filled Excel</b> or click to choose</div><input type="file" id="storeFile" accept=".xlsx,.xls,.csv,.txt,.tsv" class="hidden"><div id="storeResult"></div></div>
      <div class="card"><div class="tablewrap"><table id="tStores"><thead><tr><th>Store</th><th>Project code</th><th>Region</th><th>City</th><th>Status</th><th>EB scope</th><th>Store type</th><th>Owned by</th><th>Standalone / Co-located</th><th>Cafe / Pharma</th><th>Launch</th><th>Closed</th><th class="num">Meters</th><th>Consumer nos</th><th class="num">FR / month</th></tr></thead><tbody>
      ${list.slice(0, 3000).map((s) => { const n = S.C.meterCount.get(s.store_code) || 0; const bad = s.meter_count != null && s.meter_count !== '' && +s.meter_count !== n; return `<tr data-sc="${esc(s.store_code)}" style="cursor:pointer"><td>${esc(s.store_name)}<div class="small muted">${esc(s.store_code)}</div></td><td class="small">${esc(s.project_code || '')}</td><td>${esc(s.region)}</td><td>${esc(s.city)}</td><td>${esc(E.normStatus(s.status))}${s.status_since ? `<div class="small muted">since ${fd(s.status_since)}</div>` : ''}</td><td>${esc(E.normScope(s.eb_scope))}</td><td>${esc(s.store_type)}</td><td>${esc(s.ownership || '')}</td><td class="small">${esc(s.colocation || '')}</td><td class="small">${esc([s.cafe && /^y/i.test(s.cafe) ? 'Cafe' + (s.cafe_status ? ' (' + s.cafe_status + ')' : '') : '', s.pharma && /^y/i.test(s.pharma) ? 'Pharma' + (s.pharma_status ? ' (' + s.pharma_status + ')' : '') : ''].filter(Boolean).join(', '))}</td><td class="small">${fd(s.launch_date)}</td><td class="small">${fd(s.closed_date)}</td><td class="num${bad ? ' partial' : ''}" title="${bad ? 'Meter count says ' + s.meter_count + ' but ' + n + ' consumer nos are listed' : ''}">${inr(n)}${bad ? ' / ' + esc(s.meter_count) : ''}</td><td class="small">${esc((S.C.casOf.get(s.store_code) || []).join(', '))}</td><td class="num">${s.fr_amount ? inr(s.fr_amount) : ''}</td></tr>`; }).join('') || '<tr><td colspan="15" class="muted">No stores — use bulk update or + Add store.</td></tr>'}
      </tbody></table></div></div>`;
    $('#sAdd').onclick = () => editStore(null);
    dropZone($('#sDrop'), $('#storeFile'), handleStores);
    $$('#tStores tbody tr').forEach((tr) => (tr.onclick = () => editStore(tr.dataset.sc)));
    $('#sTpl').onclick = () => exportBook([['Store master', [SF.map((f) => f[1]), ['South 1', 'Bengaluru', 'BLR-Example', 'BLR_EXAMPL_P01R0CC', 'PRJ-001', '2026-12-01', 'Dec-26', '', 'COCO', 'DH+Cafe', 'Standalone', 1, 'Monthly', 'BESCOM', 'KWH', '1234567890', 1, '30 KW', '34 KW', 'Live', 'Zepto', '', '', '']]]], 'EB store master template');
    $('#xStores').onclick = () => exportBook([['Store RAW', storeMasterAoa()]], 'Store RAW dump ' + todayIso());
  }
  function editStore(sc) {
    const s = sc ? S.stores.find((x) => x.store_code === sc) : { status: 'Live', eb_scope: 'Zepto' };
    const ms = sc ? metersOf(sc) : [];
    const types = [...new Set(S.stores.map((x) => x.store_type).filter(Boolean))].sort();
    const regions = [...new Set(S.stores.map((x) => x.region).filter(Boolean))].sort();
    const mRow = (m) => `<tr><td><input class="mCa" value="${esc(m.ca_raw || m.ca || '')}" placeholder="Consumer no."></td><td><input class="mBoard" value="${esc(m.eb_board || '')}"></td><td><select class="mUnit">${['', 'KWH', 'KVAH'].map((u) => `<option${String(m.billing_unit || '').toUpperCase() === u ? ' selected' : ''}>${u}</option>`).join('')}</select></td><td><input class="mMf" type="number" step="any" value="${esc(m.mf == null ? '' : m.mf)}" style="width:70px"></td><td><input class="mLoad" value="${esc(m.load_agreement || '')}" style="width:100px"></td><td><input class="mSanc" value="${esc(m.sanctioned_load || '')}" style="width:100px"></td><td><input class="mCyc" list="cycList" value="${esc(m.cycle || '')}" style="width:110px"></td><td><button type="button" class="btn sm danger mDel">✕</button></td></tr>`;
    drawer(`<div class="dh"><div><h2 style="margin:0">${sc ? 'Edit store' : 'Add store'}</h2><div class="small muted">${sc ? esc(sc) : 'New store'}</div></div><div class="spacer"></div>${sc ? '<button class="btn sm danger" id="sDel">Delete store</button>' : ''}<button class="btn sm" id="dClose">Close ✕</button></div>
      <div class="db"><form id="sForm"><div class="formgrid">
        <div class="field"><label>Store code *</label><input id="sCode" required value="${esc(s.store_code || '')}" ${sc ? 'readonly' : ''}></div>
        <div class="field"><label>Store name *</label><input id="sName" required value="${esc(s.store_name || '')}"></div>
        <div class="field"><label>Project code</label><input id="sProj" value="${esc(s.project_code || '')}"></div>
        <div class="field"><label>Region</label><input id="sRegion" list="regList" value="${esc(s.region || '')}"><datalist id="regList">${regions.map((r) => `<option value="${esc(r)}">`).join('')}</datalist></div>
        <div class="field"><label>City</label><input id="sCity" value="${esc(s.city || '')}"></div>
        <div class="field"><label>Store status</label><select id="sStatus">${STATUSES.map((v) => `<option${E.normStatus(s.status) === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Status since (Dark Mode / Temp Closed)</label><input id="sSince" type="date" value="${esc(s.status_since || '')}"></div>
        <div class="field"><label>EB scope</label><select id="sScope">${E.SCOPES.map((v) => `<option${E.normScope(s.eb_scope) === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Store type</label><input id="sType" list="typeList" value="${esc(s.store_type || '')}"><datalist id="typeList">${types.map((r) => `<option value="${esc(r)}">`).join('')}</datalist></div>
        <div class="field"><label>Store owned by / Franchise / inhouse</label><input id="sOwn" list="ownList" value="${esc(s.ownership || '')}"><datalist id="ownList"><option value="COCO"><option value="COFO"><option value="FOFO"><option value="Inhouse"></datalist></div>
        <div class="field"><label>Standalone / Co-located</label><select id="sColo">${['', 'Standalone', 'Co-located'].map((v) => `<option${String(s.colocation || '').toLowerCase() === v.toLowerCase() ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Store status (as in RAW, e.g. Launched / Relocated)</label><input id="sRaw" value="${esc(s.raw_status || '')}"></div>
        <div class="field"><label>Cafe (Yes/No)</label><select id="sCafe">${['', 'Yes', 'No'].map((v) => `<option${String(s.cafe || '').toLowerCase() === v.toLowerCase() ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Cafe status</label><input id="sCafeSt" list="stList" value="${esc(s.cafe_status || '')}"><datalist id="stList"><option value="Active"><option value="Discontinued"><option value="Temp Closed"></datalist></div>
        <div class="field"><label>Cafe launch month</label><input id="sCafeL" type="month" value="${esc((s.cafe_launch_month || '').slice(0, 7))}"></div>
        <div class="field"><label>Cafe closure month</label><input id="sCafeC" type="month" value="${esc((s.cafe_closure_month || '').slice(0, 7))}"></div>
        <div class="field"><label>Pharma (Yes/No)</label><select id="sPh">${['', 'Yes', 'No'].map((v) => `<option${String(s.pharma || '').toLowerCase() === v.toLowerCase() ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Pharma status</label><input id="sPhSt" list="stList" value="${esc(s.pharma_status || '')}"></div>
        <div class="field"><label>Launch date</label><input id="sLaunch" type="date" value="${esc(s.launch_date || '')}"></div>
        <div class="field"><label>Closed date</label><input id="sClosed" type="date" value="${esc(s.closed_date || '')}"></div>
        <div class="field"><label>Meter count (as per records)</label><input id="sMc" type="number" value="${esc(s.meter_count == null ? '' : s.meter_count)}"></div>
        <div class="field"><label>FR reimbursement per month ₹</label><input id="sFr" type="number" value="${esc(s.fr_amount || '')}"></div>
        <div class="field" style="grid-column:1/-1"><label>Remarks</label><input id="sRem" value="${esc(s.remarks || '')}"></div>
      </div>
      <h3>Consumer nos / meters</h3><datalist id="cycList"><option value="Monthly"><option value="Bi-Monthly"><option value="Quarterly"></datalist>
      <div class="tablewrap"><table id="mTbl"><thead><tr><th>Consumer No.</th><th>EB Board / Landlord</th><th>KWH/KVAH</th><th>MF</th><th>Load as per agreement</th><th>Sanctioned load</th><th>Cycle</th><th></th></tr></thead><tbody>${(ms.length ? ms : [{}]).map(mRow).join('')}</tbody></table></div>
      <button type="button" class="btn sm" id="mAdd" style="margin-top:8px">+ Add consumer no.</button>
      <div class="err" id="sErr"></div><button class="btn primary" type="submit">Save store</button></form></div>`);
    const bindDel = () => $$('#mTbl .mDel').forEach((b) => (b.onclick = () => b.closest('tr').remove()));
    bindDel(); $('#mAdd').onclick = () => { $('#mTbl tbody').insertAdjacentHTML('beforeend', mRow({})); bindDel(); };
    $('#sForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const row = { store_code: $('#sCode').value.trim(), store_name: $('#sName').value.trim(), project_code: $('#sProj').value.trim() || null, region: normRegion($('#sRegion').value), city: $('#sCity').value.trim(), status: $('#sStatus').value, status_since: $('#sSince').value || null, eb_scope: $('#sScope').value, store_type: $('#sType').value.trim(), ownership: $('#sOwn').value.trim(), colocation: $('#sColo').value || null, launch_date: $('#sLaunch').value || null, launch_month: $('#sLaunch').value ? $('#sLaunch').value.slice(0, 7) + '-01' : (s.launch_month || null), closed_date: $('#sClosed').value || null, closed_month: $('#sClosed').value ? $('#sClosed').value.slice(0, 7) + '-01' : (s.closed_month || null), raw_status: $('#sRaw').value.trim() || null, cafe: $('#sCafe').value || null, cafe_status: $('#sCafeSt').value.trim() || null, cafe_launch_month: $('#sCafeL').value ? $('#sCafeL').value + '-01' : null, cafe_closure_month: $('#sCafeC').value ? $('#sCafeC').value + '-01' : null, pharma: $('#sPh').value || null, pharma_status: $('#sPhSt').value.trim() || null, meter_count: $('#sMc').value === '' ? null : +$('#sMc').value, fr_amount: +$('#sFr').value || null, remarks: $('#sRem').value.trim() || null };
      if (!sc && S.stores.some((x) => x.store_code === row.store_code)) { $('#sErr').textContent = 'Store code already exists.'; return; }
      if (row.status === 'Perm. Closed' && !row.closed_date) { $('#sErr').textContent = 'Please add the closed date for a closed store (needed for month-wise status).'; return; }
      const meters = $$('#mTbl tbody tr').map((tr) => { const raw = E.cleanCA($('.mCa', tr).value); return isCaNo(raw) ? { ca: E.caMatchKey(raw), ca_raw: raw, store_code: row.store_code, eb_board: $('.mBoard', tr).value.trim() || null, billing_unit: $('.mUnit', tr).value || null, mf: $('.mMf', tr).value === '' ? null : +$('.mMf', tr).value, load_agreement: $('.mLoad', tr).value.trim() || null, sanctioned_load: $('.mSanc', tr).value.trim() || null, cycle: $('.mCyc', tr).value.trim() || null } : null; }).filter(Boolean);
      const moved = meters.filter((m) => { const o = S.meters.find((x) => x.ca === m.ca); return o && o.store_code !== row.store_code; }).map((m) => m.ca_raw);
      if (moved.length && !confirm('These consumer nos are on another store and will move here: ' + moved.join(', ') + '. Continue?')) return;
      try {
        await DB.upsert('stores', [pick(row, STORE_KEYS)]); await DB.delWhere('meters', 'store_code', row.store_code);
        if (meters.length) await DB.upsert('meters', meters.map((m) => pick(m, METER_KEYS)));
        $('#drawerHost').innerHTML = ''; toast('Store saved'); await loadData();
      } catch (er) { $('#sErr').textContent = er.message || String(er); }
    };
    if (sc) $('#sDel').onclick = async () => { if (!confirm('Delete store ' + sc + ' and its consumer nos from the master? Bills stay, they will show as “not in store master”.')) return; try { await DB.delWhere('meters', 'store_code', sc); await DB.delWhere('stores', 'store_code', sc); $('#drawerHost').innerHTML = ''; toast('Store deleted'); await loadData(); } catch (er) { toast(er.message || String(er), 6000); } };
  }
  /** Bulk update: match on Store Code, change only the columns present, blank cell = keep old value. */
  async function handleStores(file) {
    const box = $('#storeResult'); box.innerHTML = '<p class="muted">Reading…</p>';
    try {
      const wbk = /\.(txt|tsv)$/i.test(file.name) ? XLSX.read(await file.text(), { type: 'string', raw: true, FS: '\t' }) : await readWorkbook(file);
      const rows = sheetWithHeader(wbk, ['storecode']); if (!rows || !rows.length) { box.innerHTML = '<p class="err">Need a “Store Code” column.</p>'; return; }
      const hs = Object.keys(rows[0]); const nh = hs.map(E.norm); const H = {};
      for (const [k, , , al] of SF) for (const a of al) { const i = nh.indexOf(a); if (i >= 0 && !H[k]) { H[k] = hs[i]; break; } }
      if (H.status && H.raw_status && H.status === H.raw_status && nh.includes('storefinalstatus')) H.status = hs[nh.indexOf('storefinalstatus')];
      const today = todayIso(); const txt = (v) => (v == null ? '' : v instanceof Date ? E.iso(E.parseDate(v)) : String(v).trim());
      const conv = (k, type, v) => {
        if (v == null || v === '') return undefined;
        if (type === 'date') { const d = E.iso(E.parseDate(v)); return d || undefined; }
        if (type === 'month') { const m = E.parseBillMonth(v); return m ? E.ymKey(m.y, m.m) + '-01' : undefined; }
        if (type === 'num') { const n = E.num(v); return n == null ? undefined : n; }
        const t = txt(v); if (!t) return undefined;
        if (k === 'status') return E.normStatus(t); if (k === 'eb_scope') return E.normScope(t); if (k === 'region') return normRegion(t);
        if (k === 'billing_unit') return /kvah/i.test(t) ? 'KVAH' : /kwh/i.test(t) ? 'KWH' : t;
        return t;
      };
      const sp = new Map(), mp = new Map(); let noCode = 0; const badDates = []; const notCa = [];
      const liveRank = (code) => { const p = sp.get(code) || {}; const o = S.stores.find((x) => x.store_code === code) || {}; const st = E.normStatus(p.status || o.status || p.raw_status || ''); return st === 'Live' ? 2 : st === 'Perm. Closed' ? 0 : 1; };
      rows.forEach((r, i) => {
        const code = txt(r[H.store_code]); if (!code) { if (Object.values(r).some((v) => v != null && v !== '')) noCode++; return; }
        const p = sp.get(code) || {};
        for (const [k, , lvl, , type] of SF) { if (lvl !== 's' || !H[k] || k === 'store_code') continue; const raw = r[H[k]]; const v = conv(k, type, raw); if (v === undefined) { if ((type === 'date' || type === 'month') && raw != null && String(raw).trim()) badDates.push('Row ' + (i + 2) + ' ' + SF.find((f) => f[0] === k)[1] + ': “' + raw + '”'); continue; } if (p[k] === undefined) p[k] = v; }
        // 8/6/2025: day/month order unclear → use the Launch Month / Closed Month column to decide
        for (const [dk, mk] of [['launch_date', 'launch_month'], ['closed_date', 'closed_month']]) {
          const raw = H[dk] ? String(r[H[dk]] == null ? '' : r[H[dk]]) : ''; const mm = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/.exec(raw.trim());
          if (mm && p[dk] && p[mk] && p[dk].slice(0, 7) !== p[mk].slice(0, 7)) { const y = +mm[3] < 100 ? 2000 + +mm[3] : +mm[3]; const alt = E.iso(E.parseDate(y + '-' + String(mm[1]).padStart(2, '0') + '-' + String(mm[2]).padStart(2, '0'))); if (alt && alt.slice(0, 7) === p[mk].slice(0, 7)) p[dk] = alt; }
        }
        if (p.status === undefined && p.raw_status) { const ns = E.normStatus(p.raw_status); if (STATUSES.includes(ns)) p.status = ns; }
        sp.set(code, p);
        if (H.ca) {
          const cell = String(r[H.ca] == null ? '' : typeof r[H.ca] === 'number' ? Math.round(r[H.ca]) : r[H.ca]).trim();
          const toks = cell.split(/[\n,;\/|&]+/).map((x) => E.cleanCA(x)).filter(Boolean);
          const good = toks.filter(isCaNo);
          if (cell && !good.length && !/^[-–—0]*$/.test(cell)) notCa.push({ code, text: cell });
          good.forEach((raw) => {
            const m = { ca: E.caMatchKey(raw), ca_raw: raw, store_code: code };
            for (const [k, , lvl, , type] of SF) { if (lvl !== 'm' || k === 'ca' || !H[k]) continue; const v = conv(k, type, r[H[k]]); if (v !== undefined) m[k] = v; }
            const prev = mp.get(m.ca);
            // same consumer no. under two stores (relocation): keep it on the live store
            if (prev && prev.store_code !== code && liveRank(prev.store_code) > liveRank(code)) return;
            mp.set(m.ca, Object.assign(prev && prev.store_code === code ? prev : {}, m));
          });
        }
      });
      // merge with what is saved
      const oldS = new Map(S.stores.map((x) => [x.store_code, x])); const oldM = new Map(S.meters.map((x) => [x.ca, x]));
      let nNew = 0, nUpd = 0, nSame = 0, fromMonth = 0, autoClosed = 0;
      const storesOut = [...sp].map(([code, p]) => {
        const o = oldS.get(code);
        if (!p.launch_date && p.launch_month && !(o && o.launch_date)) { p.launch_date = p.launch_month; fromMonth++; }
        if (p.launch_date && !p.launch_month) p.launch_month = p.launch_date.slice(0, 7) + '-01';
        if (!H.status && p.closed_date && p.closed_date <= today && (!o || E.normStatus(o.status) !== 'Perm. Closed')) { p.status = 'Perm. Closed'; autoClosed++; }
        const base = o ? Object.assign({}, o) : { store_code: code, store_name: code, status: p.closed_date && p.closed_date <= today ? 'Perm. Closed' : p.launch_date && p.launch_date > today ? 'Upcoming' : 'Live', eb_scope: 'Information NA' };
        const merged = Object.assign(base, p); if (!o) nNew++; else if (STORE_KEYS.some((k) => String(o[k] == null ? '' : o[k]) !== String(merged[k] == null ? '' : merged[k]))) nUpd++; else nSame++;
        return pick(merged, STORE_KEYS);
      });
      let mNew = 0, mMoved = 0, mUpd = 0;
      const metersOut = [...mp.values()].map((m) => { const o = oldM.get(m.ca); if (!o) mNew++; else if (o.store_code !== m.store_code) mMoved++; else mUpd++; return pick(Object.assign({}, o || {}, m), METER_KEYS); });
      const inFile = new Set(sp.keys()); const stale = H.ca ? S.meters.filter((m) => inFile.has(m.store_code) && !mp.has(m.ca)) : [];
      const mcBad = storesOut.filter((x) => { if (x.meter_count == null) return false; const n = metersOut.filter((m) => m.store_code === x.store_code).length + S.meters.filter((m) => m.store_code === x.store_code && !mp.has(m.ca)).length; return n !== +x.meter_count; }).length;
      const found = SF.filter((f) => H[f[0]]).map((f) => f[1]); const missing = SF.slice(0, SF_MAIN).filter((f) => !H[f[0]]).map((f) => f[1]);
      box.innerHTML = `<div class="card" style="background:var(--surface-2);margin-top:12px">
        <div class="kpis"><div class="kpi"><div class="l">Stores in file</div><div class="v">${inr(storesOut.length)}</div><div class="d">${inr(nNew)} new · ${inr(nUpd)} changed · ${inr(nSame)} no change</div></div>
        <div class="kpi"><div class="l">Consumer nos in file</div><div class="v">${inr(metersOut.length)}</div><div class="d">${inr(mNew)} new · ${inr(mMoved)} moved to another store · ${inr(mUpd)} updated</div></div>
        <div class="kpi"><div class="l">Notes</div><div class="v" style="font-size:16px">${inr(fromMonth)} launch dates taken from Launch Month</div><div class="d">${inr(autoClosed)} stores set to Perm. Closed from Closed date · ${inr(mcBad)} meter count ≠ consumer nos${noCode ? ' · ' + inr(noCode) + ' rows without Store Code skipped' : ''}</div></div></div>
        <p class="small">Columns used: ${found.map(esc).join(', ')}.${missing.length ? ` <span class="muted">Not in file (left unchanged): ${missing.map(esc).join(', ')}.</span>` : ''}</p>
        ${notCa.length ? `<p class="small muted">${inr(notCa.length)} “Consumer No.” cells are not numbers (landlord names, notes) and were not saved as meters: ${notCa.slice(0, 6).map((x) => esc(x.code + ': ' + x.text)).join('; ')}${notCa.length > 6 ? '…' : ''}</p>` : ''}
        ${badDates.length ? `<p class="small err">${inr(badDates.length)} dates could not be read and were left unchanged: ${badDates.slice(0, 8).map(esc).join('; ')}${badDates.length > 8 ? '…' : ''}</p>` : ''}
        ${stale.length ? `<label class="small"><input type="checkbox" id="sStale"> Also remove ${inr(stale.length)} consumer nos that these stores have today but are not in the file</label>` : ''}
        <div class="row" style="margin-top:10px"><button class="btn primary" id="saveStores">Save to store master</button><button class="btn" id="cancelStores">Cancel</button><div class="progress" style="flex:1"><div id="stBar"></div></div></div></div>`;
      $('#cancelStores').onclick = () => (box.innerHTML = '');
      $('#saveStores').onclick = async (ev) => {
        ev.target.disabled = true;
        try {
          await DB.upsert('stores', storesOut, (p) => ($('#stBar').style.width = p * 50 + '%'));
          if (metersOut.length) await DB.upsert('meters', metersOut, (p) => ($('#stBar').style.width = 50 + p * 45 + '%'));
          if ($('#sStale') && $('#sStale').checked) for (const m of stale) await DB.delWhere('meters', 'ca', m.ca);
          toast('Store master updated: ' + inr(storesOut.length) + ' stores, ' + inr(metersOut.length) + ' consumer nos'); await loadData();
        } catch (er) { toast('Save failed: ' + (er.message || er), 7000); ev.target.disabled = false; }
      };
    } catch (er) { console.error(er); box.innerHTML = '<p class="err">' + esc(er.message || er) + '</p>'; }
  }

  // ---------- checks ----------
  function checkDefs() {
    const C = S.C; const ok = new Set(fStores().map((s) => s.store_code)); const inF = (b) => ok.has(C.SM.storeOfBill.get(b.key)); const ST = (b) => storeOf(C.SM.storeOfBill.get(b.key)).store_name || '';
    const focus = focusMonth(); const amt = (b) => inr(C.al.perBill.get(b.key).amt); const ctl = C.ch.control;
    const B = (b) => [ST(b), b.ca, b.bill_month ? ML(b.bill_month.slice(0, 7)) : '', fd(b.period_from) + ' → ' + fd(b.period_to), b.days]; const BH = ['Store', 'CA no.', 'Bill month', 'Period', 'Days'];
    const fr = C.SM.recs.filter((r) => r.ym === focus && ok.has(r.sc));
    const noBill = fr.filter((r) => r.status === 'Live' && (r.billStatus === 'Bill not received' || r.billStatus === 'First bill not received'));
    const unm = [...C.SM.stores.values()].filter((s) => s.unmapped && passes(s));
    const noLaunch = S.stores.filter((s) => E.normStatus(s.status) === 'Live' && !s.launch_date && passes(s));
    const mcBad = S.stores.filter((s) => s.meter_count != null && s.meter_count !== '' && +s.meter_count !== (C.meterCount.get(s.store_code) || 0) && passes(s));
    const noCa = S.stores.filter((s) => E.normStatus(s.status) === 'Live' && !(C.meterCount.get(s.store_code) > 0) && ['Zepto', 'LL reimbursement'].includes(E.normScope(s.eb_scope)) && passes(s));
    const jumps = C.ch.jumps.filter((j) => ok.has(C.caStore.get(j.ca))).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    return [
      { id: 'control', t: 'Control total', lvl: Math.abs(ctl.diff) < 1 ? 'good' : 'bad', n: Math.abs(ctl.diff) < 1 ? '✓' : inr(ctl.diff), x: 'Every rupee of every bill lands in some month — nothing lost, nothing double.', head: ['Check', 'Value'],
        rows: [['Bills counted (dump + manual, duplicates removed)', inr(ctl.bills)], ['Sum of bill amounts used ₹', inr(ctl.billTotal)], ['Sum of month-wise amounts ₹', inr(ctl.allocTotal)], ['Difference ₹', dec(ctl.diff, 2)], ['Duplicate / revised bills left out', inr(C.dd.duplicates.length)]].concat(S.pending ? [['Rows skipped in last file (blank / zero amount)', inr(S.pending.skipped.length)]] : []) },
      { id: 'nobill', t: `Live stores with no bill · ${ML(focus)}`, lvl: 'warn', n: noBill.length, x: 'No bill covers any day of this month — estimated at city-wise average.', head: ['Store', 'Store code', 'City', 'EB scope', 'Bill status', 'Estimated ₹', 'Average used'], rows: noBill.map((r) => { const s = storeOf(r.sc); return [s.store_name, s.store_code, s.city, r.scope, r.billStatus, inr(r.provision), r.avgBasis || '']; }) },
      { id: 'short', t: `Short period · ${ML(focus)}`, lvl: 'warn', n: fr.filter((r) => r.billStatus === 'Short period bill').length, x: 'Bills cover only part of the month; the remaining days are estimated.', head: ['Store', 'Store code', 'Days billed / live', 'Actual ₹', 'Estimated ₹', 'Final ₹'], rows: fr.filter((r) => r.billStatus === 'Short period bill').map((r) => { const s = storeOf(r.sc); return [s.store_name, s.store_code, r.covered + ' / ' + r.liveDays, inr(r.actual), inr(r.provision), inr(r.final)]; }) },
      { id: 'unmapped', t: 'CA nos not in store master', lvl: unm.length ? 'warn' : 'good', n: unm.length, x: 'Bills arrive for these consumer nos but no store has them. Add them to a store.', head: ['Name in dump', 'CA no.', 'Board', 'State', 'Bills'], rows: unm.map((s) => [s.store_name, s.store_code.slice(3), s.board, s.city, (C.billsOf.get(s.store_code) || []).length]) },
      { id: 'nolaunch', t: 'Live stores without launch date', lvl: noLaunch.length ? 'warn' : 'good', n: noLaunch.length, x: 'Month-wise status needs a launch date; until then the first bill date is used.', head: ['Store', 'Store code', 'City'], rows: noLaunch.map((s) => [s.store_name, s.store_code, s.city]) },
      { id: 'noca', t: 'Live Zepto/LL stores with no consumer no.', lvl: noCa.length ? 'warn' : 'good', n: noCa.length, x: 'Bills can’t be matched until a consumer no. is added.', head: ['Store', 'Store code', 'City', 'EB scope'], rows: noCa.map((s) => [s.store_name, s.store_code, s.city, E.normScope(s.eb_scope)]) },
      { id: 'metercount', t: 'Meter count ≠ consumer nos', lvl: mcBad.length ? 'warn' : 'good', n: mcBad.length, x: 'Meter count in the store master differs from the number of consumer nos listed — a meter’s bills may be missing.', head: ['Store', 'Store code', 'City', 'Meter count', 'Consumer nos listed', 'Consumer nos'], rows: mcBad.map((s) => [s.store_name, s.store_code, s.city, s.meter_count, C.meterCount.get(s.store_code) || 0, (C.casOf.get(s.store_code) || []).join(', ')]) },
      { id: 'dups', t: 'Duplicate / revised bills', lvl: C.dd.duplicates.length ? 'warn' : 'good', n: C.dd.duplicates.filter((d) => inF(d.kept)).length, x: 'Same CA and same closing reading date twice. Latest uploaded kept.', head: ['Store', 'CA no.', 'Period', 'Kept ₹ (uploaded)', 'Left out ₹ (uploaded)'],
        rows: C.dd.duplicates.filter((d) => inF(d.kept)).map((d) => [ST(d.kept), d.kept.ca, fd(d.kept.period_from) + ' → ' + fd(d.kept.period_to), inr(d.kept.abdd || d.kept.current_amt) + ' (' + fd(d.kept.uploaded_on) + ')', inr(d.dropped.abdd || d.dropped.current_amt) + ' (' + fd(d.dropped.uploaded_on) + ')']) },
      { id: 'gaps', t: 'Missing bill periods', lvl: 'warn', n: C.ch.gaps.filter((g) => inF(g.next)).length, x: 'Days between two bills of the same CA with no bill (estimated meanwhile).', head: ['Store', 'CA no.', 'Missing from', 'Missing to', 'Days'], rows: C.ch.gaps.filter((g) => inF(g.next)).map((g) => [ST(g.next), g.ca, E.fmtDate(g.gapFrom), E.fmtDate(g.gapTo - 1), g.days]) },
      { id: 'rebills', t: 'Re-bills over an already billed period', lvl: 'info', n: C.ch.rebills.filter((r) => inF(r.bill)).length, x: 'Only the new days are counted (e.g. BESCOM 10-Jun→10-Aug after 10-Jun→10-Jul).', head: BH.concat(['Overlap days', 'Amount used ₹']), rows: C.ch.rebills.filter((r) => inF(r.bill)).map((r) => B(r.bill).concat([r.days, amt(r.bill)])) },
      { id: 'overlaps', t: 'Possible double count', lvl: 'bad', n: C.ch.overlaps.filter((r) => inF(r.bill)).length, x: 'Whole bill period already covered by another bill. Check if it is a supplementary / arrear bill.', head: BH.concat(['Amount used ₹']), rows: C.ch.overlaps.filter((r) => inF(r.bill)).map((r) => B(r.bill).concat([amt(r.bill)])) },
      { id: 'long', t: 'Long / short bills split by days', lvl: 'info', n: C.ch.longBills.concat(C.ch.veryLong, C.ch.shortBills).filter(inF).length, x: 'Under 25 or over 35 days. Over 120 days marked ⚠ for review.', head: BH.concat(['Amount used ₹', 'Put into']), rows: C.ch.veryLong.concat(C.ch.longBills, C.ch.shortBills).filter(inF).map((b) => B(b).concat([amt(b) + (C.ch.veryLong.includes(b) ? ' ⚠' : ''), C.al.perBill.get(b.key).alloc.map((a) => ML(a.ym) + ' ' + a.days + 'd').join(', ')])) },
      { id: 'assumed', t: 'Bill period assumed', lvl: 'warn', n: C.ch.assumed.filter(inF).length, x: 'No reading dates in the dump (Gujarat, APCPDCL…) — taken as the month(s) before the bill month.', head: BH.concat(['Board', 'Amount used ₹']), rows: C.ch.assumed.filter(inF).map((b) => B(b).concat([b.board, amt(b)])) },
      { id: 'amount', t: 'Amount adjusted (arrears / credit)', lvl: 'info', n: C.ch.amountNotes.filter((a) => inF(a.bill)).length, x: 'Old dues / credits kept out so only this period’s cost is counted.', head: ['Store', 'CA no.', 'Period', 'Total charges', 'Current bill', 'Arrear', 'Used ₹', 'Why'], rows: C.ch.amountNotes.filter((a) => inF(a.bill)).map((a) => [ST(a.bill), a.bill.ca, fd(a.bill.period_from) + ' → ' + fd(a.bill.period_to), inr(a.bill.abdd), inr(a.bill.current_amt), inr(a.bill.arrear), amt(a.bill), a.note]) },
      { id: 'rate', t: 'Unusual ₹ per unit', lvl: 'warn', n: C.ch.rate.filter((r) => inF(r.bill)).length, x: `Outside ₹${S.settings.rateMin}–${S.settings.rateMax} per unit.`, head: BH.concat(['Amount ₹', 'Units', '₹/unit']), rows: C.ch.rate.filter((r) => inF(r.bill)).map((r) => B(r.bill).concat([amt(r.bill), inr(r.bill.units), dec(r.rate, 2)])) },
      { id: 'jumps', t: `Month-on-month change > ${S.settings.jumpPct}%`, lvl: 'warn', n: jumps.length, x: 'Per CA, both months fully billed, cost moved a lot. Worth a look before sharing.', head: ['Store', 'CA no.', 'From', 'To', 'Before ₹', 'After ₹', 'Change'], rows: jumps.map((j) => [storeOf(C.caStore.get(j.ca)).store_name, j.ca, ML(j.from), ML(j.to), inr(j.a), inr(j.b), (j.pct > 0 ? '+' : '') + j.pct.toFixed(0) + '%']) },
    ];
  }
  function renderChecks() {
    const defs = checkDefs(); const sel = defs.find((d) => d.id === S.chk) || defs[0]; const ico = { good: '✓', warn: '!', bad: '!', info: 'i' }; const LIM = 1000;
    $('#tab-checks').innerHTML = `<div class="checks">${defs.map((d) => `<div class="chk${d.id === sel.id ? ' sel' : ''}" data-id="${d.id}" tabindex="0"><div class="ic ${d.lvl}" aria-hidden="true">${ico[d.lvl]}</div><div><div class="t">${esc(d.t)}</div><div class="c">${typeof d.n === 'number' ? inr(d.n) : esc(d.n)}</div><div class="x">${esc(d.x)}</div></div></div>`).join('')}</div>
      <div class="card"><div class="row"><h2>${esc(sel.t)}</h2><div class="spacer"></div><button class="btn sm" id="xChk">Export Excel</button></div><p class="sub">${esc(sel.x)}</p>
      <div class="tablewrap"><table><thead><tr>${sel.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${sel.rows.slice(0, LIM).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${sel.head.length}" class="muted">Nothing to show</td></tr>`}</tbody></table></div>
      ${sel.rows.length > LIM ? `<p class="small muted">Showing ${LIM} of ${inr(sel.rows.length)} — export for all.</p>` : ''}</div>`;
    $$('.chk').forEach((c) => { const go = () => { S.chk = c.dataset.id; renderChecks(); }; c.onclick = go; c.onkeydown = (e) => { if (e.key === 'Enter') go(); }; });
    $('#xChk').onclick = () => exportAoa([sel.head, ...sel.rows], 'EB check - ' + sel.t);
  }

  // ---------- upload & settings ----------
  function readWorkbook(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = (e) => { try { res(XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true })); } catch (er) { rej(er); } }; r.onerror = rej; r.readAsArrayBuffer(file); }); }
  function sheetWithHeader(wb, mustHave) {
    for (const n of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null, raw: true, blankrows: false });
      for (let i = 0; i < Math.min(15, aoa.length); i++) { const h = (aoa[i] || []).map((x) => E.norm(x)); if (mustHave.some((m) => h.includes(m))) { const head = aoa[i].map((x, j) => (x == null || x === '' ? 'col' + j : String(x).trim())); return aoa.slice(i + 1).map((r) => { const o = {}; head.forEach((k, j) => { if (!(k in o)) o[k] = r[j] == null ? null : r[j]; }); return o; }); } }
    }
    return null;
  }
  async function handleDump(file) {
    const box = $('#dumpResult'); box.innerHTML = '<p class="muted">Reading ' + esc(file.name) + '…</p>';
    try {
      const rows = sheetWithHeader(await readWorkbook(file), ['consumerid']);
      if (!rows) { box.innerHTML = '<p class="err">Could not find a “Consumer ID” column. Is this the Bill Download dump?</p>'; return; }
      const p = E.parseDump(rows); const d = E.dedupe(p.bills);
      const byKey = new Map(); for (const b of p.bills) { const o = byKey.get(b.key); if (!o || (b.uploaded_on || '') >= (o.uploaded_on || '')) byKey.set(b.key, b); }
      const toSave = [...byKey.values()];
      const existing = new Map(S.bills.map((b) => [b.key, b])); let nNew = 0, nChanged = 0, nSame = 0;
      for (const b of toSave) { const o = existing.get(b.key); if (!o) nNew++; else if (Math.round(o.abdd || 0) !== Math.round(b.abdd || 0) || Math.round(o.current_amt || 0) !== Math.round(b.current_amt || 0)) nChanged++; else nSame++; }
      const al = E.allocate(d.bills, Object.assign({}, S.settings, { mode: S.F.mode })); let total = 0; for (const v of al.perBill.values()) total += v.amt;
      const bm = d.bills.map((b) => b.bill_month).filter(Boolean).sort();
      const meterSet = new Set(S.meters.map((m) => m.ca)); const unm = new Set(d.bills.filter((b) => !meterSet.has(E.caMatchKey(b.ca))).map((b) => b.ca));
      const reasons = {}; p.skipped.forEach((s) => (reasons[s.reason] = (reasons[s.reason] || 0) + 1));
      S.pending = Object.assign({}, p, { bills: toSave, total });
      box.innerHTML = `<div class="kpis" style="margin-top:14px">
        <div class="kpi"><div class="l">Rows in file</div><div class="v">${inr(p.rowsRead)}</div></div>
        <div class="kpi"><div class="l">Bills to save</div><div class="v">${inr(toSave.length)}</div><div class="d">${inr(nNew)} new · ${inr(nChanged)} changed · ${inr(nSame)} already saved</div></div>
        <div class="kpi"><div class="l">Rows skipped</div><div class="v">${inr(p.skipped.length)}</div><div class="d">${Object.entries(reasons).map(([k, v]) => esc(k) + ': ' + v).join(' · ') || 'none'}</div></div>
        <div class="kpi"><div class="l">Bill months</div><div class="v" style="font-size:18px">${bm.length ? ML(bm[0].slice(0, 7)) + ' → ' + ML(bm[bm.length - 1].slice(0, 7)) : '–'}</div><div class="d">${inr(d.duplicates.length)} duplicate / revised bills</div></div>
        <div class="kpi"><div class="l">CA nos not in store master</div><div class="v">${inr(unm.size)}</div><div class="d">${S.meters.length ? 'add them in Store master' : 'upload store master first'}</div></div></div>
        ${p.missingColumns.length ? `<p class="err">Missing columns: ${p.missingColumns.map(esc).join(', ')}</p>` : ''}
        <div class="row"><button class="btn primary" id="saveDump">${S.cloud ? 'Save & update dashboard' : 'Load into dashboard'}</button><button class="btn" id="cancelDump">Cancel</button><span class="small muted">Re-uploading the same bills is safe — they are overwritten, never added twice.</span></div>
        <div class="progress"><div id="upBar"></div></div>`;
      $('#cancelDump').onclick = () => { S.pending = null; box.innerHTML = ''; };
      $('#saveDump').onclick = async (e) => {
        e.target.disabled = true;
        try {
          const up = await DB.insert('uploads', { file_name: file.name, uploaded_by: S.user ? S.user.email : 'demo', rows_read: p.rowsRead, bills_saved: 0, total_amount: Math.round(total), skipped: p.skipped.length });
          await DB.upsert('bills', toSave.map(({ _row, ...b }) => Object.assign(b, { upload_id: up.id })), (f) => ($('#upBar').style.width = Math.round(f * 100) + '%'));
          await DB.update('uploads', up.id, { bills_saved: toSave.length });
          toast('Saved ' + inr(toSave.length) + ' bills'); S.tab = 'dash'; await loadData();
        } catch (er) { console.error(er); toast('Save failed: ' + (er.message || er), 7000); e.target.disabled = false; }
      };
    } catch (er) { console.error(er); box.innerHTML = '<p class="err">Could not read the file: ' + esc(er.message || er) + '</p>'; }
  }
  function dropZone(el, input, fn) {
    el.onclick = () => input.click(); input.onchange = () => input.files[0] && fn(input.files[0]);
    el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); e.dataTransfer.files[0] && fn(e.dataTransfer.files[0]); };
  }
  function renderUpload() {
    const st = S.settings;
    $('#tab-upload').innerHTML = `
      <div class="card"><h2>Upload the Bill Download dump</h2><p class="sub">The .xlsx you download (BillDetails_…). Matched to stores by <b>Consumer ID (CA no.)</b> through the store master.</p>
        <div class="drop" id="dumpDrop" tabindex="0"><b>Drop the .xlsx here</b> or click to choose<div class="small muted">Read in your browser · only the bill fields needed are saved</div></div><input type="file" id="dumpFile" accept=".xlsx,.xls,.csv" class="hidden"><div id="dumpResult"></div></div>
      <div class="card"><h2>Calculation settings</h2><p class="sub">Saved in this browser. Apply to recalculate.</p>
        <div class="row" style="align-items:flex-end;gap:16px">
          <div class="field"><label>Amount to use</label><select id="sAmt"><option value="smart">Smart: total charges, minus arrears / credits</option><option value="abdd">Always Amount Before Due Date</option><option value="current">Always Current Bill Amount</option></select></div>
          <div class="field"><label>Overlapping re-bills</label><select id="sOv"><option value="trim">Count only the new days</option><option value="none">Count full period</option></select></div>
          <div class="field"><label>New store launch-month add ₹</label><input id="sNew" type="number" style="width:110px" value="${st.newStoreAdd}"></div>
          <div class="field"><label>Estimate missing days for</label><div class="row">${['Zepto', 'LL reimbursement', 'Information NA'].map((s) => `<label class="small"><input type="checkbox" class="sPs" value="${s}" ${st.provisionScopes.includes(s) ? 'checked' : ''}> ${s}</label>`).join('')}</div></div>
          <div class="field"><label>FR in launch / close month</label><select id="sFrp"><option value="1">Pro-rata by live days</option><option value="0">Full month</option></select></div>
          <div class="field"><label>Bills above max ₹/unit</label><select id="sFix"><option value="1">Use usual daily cost</option><option value="0">Keep bill amount</option></select></div>
          <div class="field"><label>₹/unit allowed</label><div class="row"><input id="sRmin" type="number" style="width:60px" value="${st.rateMin}"> to <input id="sRmax" type="number" style="width:60px" value="${st.rateMax}"></div></div>
          <div class="field"><label>RAW-EB-style normal bill days</label><div class="row"><input id="sMin" type="number" style="width:60px" value="${st.normalMin}"> to <input id="sMax" type="number" style="width:60px" value="${st.normalMax}"></div></div>
          <div class="field"><button class="btn primary" id="sApply">Apply</button></div><div class="field"><button class="btn" id="sReset">Defaults</button></div>
        </div></div>
      <div class="card"><h2>How the numbers are worked out</h2><ol class="rules">
        <li><b>Bill period</b> = Previous Reading Date → Current Reading Date (closing date = next bill’s first day). No dates in dump → Expense Period → Current Reading Date − Days of Bill → month(s) before the Bill Month (“period assumed”). Swapped dates are corrected.</li>
        <li><b>Amount</b> = Amount Before Due Date (RAW EB Total Charges). Bill carrying old dues (Arrear, or before-due amount far above Current Bill Amount) or credit → Current Bill Amount, so old dues aren’t counted twice.</li>
        <li><b>Every day goes to its own month</b>: cost per day = bill amount ÷ bill days; a 32-day bill from 31-Oct puts 1 day in Oct, 30 in Nov, 1 in Dec. (Switch “Split” to RAW EB style to put a normal ${st.normalMin}–${st.normalMax} day bill wholly into its main month.)</li>
        <li><b>Missing days</b> (no bill yet, short bill, gap between bills) for live ${esc(st.provisionScopes.join(' / '))} stores = <b>city-wise average</b> full-month bill ÷ days in month × missing days. City average = average actual of stores in that city with the full month billed; if the city has fewer than 2, the region, then all-India average; if the month has none yet, the latest earlier month. Launch month with no bill: + ₹${inr(st.newStoreAdd)}.</li>
        <li><b>Wrong amounts</b>: a bill above ₹${st.rateMax}/unit that is also over 2.5× that CA’s usual daily cost (e.g. ₹54 L for 13,477 units) is taken as usual daily cost × bill days, and listed in Checks → Amount adjusted.</li>
        <li><b>Franchise</b>: FR reimbursement per month (store master or manual entry) when no bill. <b>Power NA (on DG)</b>: no estimate.</li>
        <li><b>Store status each month</b> from launch date, closed date, and Dark Mode / Temp Closed “since” date. Only live days are estimated.</li>
        <li><b>Multi-meter stores</b>: store days billed = best-covered meter; all meters’ bills added to actual.</li>
        <li><b>Total Amount Received</b> puts each whole bill in the month holding most of its days; <b>Actual</b> is the day-wise cost.</li>
        <li><b>Control total</b>: sum of months = sum of bills (Checks).</li></ol></div>
      ${S.cloud ? `<div class="card"><h2>Users</h2>
        <div class="grid2"><div><h3 style="margin-top:0">Change my password</h3><form id="pwForm" class="row" style="align-items:flex-end"><div class="field"><label>Current password</label><input id="pwCur" type="password" autocomplete="current-password" required></div><div class="field"><label>New password (8+ characters)</label><input id="pwNew" type="password" autocomplete="new-password" minlength="8" required></div><div class="field"><button class="btn primary">Change</button></div></form><div class="err" id="pwErr"></div></div>
        ${S.user && S.user.role === 'admin' ? `<div><h3 style="margin-top:0">Add user / reset password</h3><form id="uForm" class="row" style="align-items:flex-end"><div class="field"><label>Email</label><input id="uEmail" type="email" required></div><div class="field"><label>Password (8+)</label><input id="uPw" type="text" minlength="8" required></div><div class="field"><label>Role</label><select id="uRole"><option value="user">User</option><option value="admin">Admin</option></select></div><div class="field"><button class="btn primary">Save user</button></div></form><div class="err" id="uErr"></div><div class="tablewrap" style="max-height:260px"><table><thead><tr><th>Email</th><th>Role</th><th>Added</th><th></th></tr></thead><tbody id="uList"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div></div>` : '<div class="small muted">Only an admin can add or remove users.</div>'}</div></div>` : ''}
      <div class="card"><h2>Upload history</h2><div class="tablewrap"><table><thead><tr><th>When</th><th>File</th><th>By</th><th class="num">Rows</th><th class="num">Bills saved</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${S.uploads.map((u) => `<tr><td>${esc(new Date(u.uploaded_at).toLocaleString('en-IN'))}</td><td>${esc(u.file_name)}</td><td>${esc(u.uploaded_by)}</td><td class="num">${inr(u.rows_read)}</td><td class="num">${inr(u.bills_saved)}</td><td class="num">${inr(u.total_amount)}</td><td><button class="btn sm danger" data-del="${u.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No uploads yet</td></tr>'}
      </tbody></table></div><p class="small muted">Delete removes the bills last saved by that upload.</p></div>`;
    $('#sAmt').value = st.amountField; $('#sOv').value = st.overlap; $('#sFrp').value = st.frProrate ? '1' : '0'; $('#sFix').value = st.fixRate === false ? '0' : '1';
    dropZone($('#dumpDrop'), $('#dumpFile'), handleDump);
    $('#sApply').onclick = () => { S.settings = Object.assign({}, S.settings, { amountField: $('#sAmt').value, overlap: $('#sOv').value, newStoreAdd: +$('#sNew').value || 0, provisionScopes: $$('.sPs').filter((x) => x.checked).map((x) => x.value), frProrate: $('#sFrp').value === '1', fixRate: $('#sFix').value === '1', rateMin: +$('#sRmin').value, rateMax: +$('#sRmax').value, normalMin: +$('#sMin').value || 27, normalMax: +$('#sMax').value || 35 }); localStorage.setItem('eb_settings', JSON.stringify(S.settings)); recompute(); toast('Settings applied'); };
    $('#sReset').onclick = () => { S.settings = Object.assign({}, DEF_SETTINGS); localStorage.removeItem('eb_settings'); recompute(); };
    if (S.cloud) {
      $('#pwForm').onsubmit = async (e) => { e.preventDefault(); $('#pwErr').textContent = ''; try { const j = await API.json('password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: $('#pwCur').value, next: $('#pwNew').value }) }); API.token = j.token; localStorage.setItem('eb_token', j.token); $('#pwCur').value = $('#pwNew').value = ''; toast('Password changed'); } catch (er) { $('#pwErr').textContent = er.message; } };
      if ($('#uForm')) {
        const loadUsers = async () => { try { const list = await API.json('users'); $('#uList').innerHTML = list.map((u) => `<tr><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td class="small">${esc((u.created || '').slice(0, 10))}</td><td>${u.email === S.user.email ? '<span class="small muted">you</span>' : `<button class="btn sm danger" data-urm="${esc(u.email)}">Remove</button>`}</td></tr>`).join(''); $$('[data-urm]').forEach((b) => (b.onclick = async () => { if (!confirm('Remove ' + b.dataset.urm + '? They will be signed out.')) return; try { await API.json('users?email=' + encodeURIComponent(b.dataset.urm), { method: 'DELETE' }); loadUsers(); } catch (er) { $('#uErr').textContent = er.message; } })); } catch (er) { $('#uErr').textContent = er.message; } };
        loadUsers();
        $('#uForm').onsubmit = async (e) => { e.preventDefault(); $('#uErr').textContent = ''; try { await API.json('users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('#uEmail').value, password: $('#uPw').value, role: $('#uRole').value }) }); toast('User saved — share the password with them'); $('#uEmail').value = $('#uPw').value = ''; loadUsers(); } catch (er) { $('#uErr').textContent = er.message; } };
      }
    }
    $$('[data-del]').forEach((b) => (b.onclick = async () => { const id = +b.dataset.del; const u = S.uploads.find((x) => x.id === id); const n = S.bills.filter((x) => x.upload_id === id).length; if (!confirm('Delete ' + inr(n) + ' bills last saved by “' + (u && u.file_name) + '”? This cannot be undone.')) return; try { await DB.delWhere('bills', 'upload_id', id); await DB.delWhere('uploads', 'id', id); toast('Upload deleted'); await loadData(); } catch (er) { toast('Delete failed: ' + (er.message || er), 6000); } }));
  }


  // ---------- dashboard ----------
  const CH = { blue: '#257de0', orange: '#f47230', aqua: '#00b894', yellow: '#f2a600', magenta: '#ee7fac', green: '#008a17', violet: '#6a4ce2', red: '#ec4647' };
  const CAT = [CH.blue, CH.orange, CH.aqua, CH.yellow, CH.magenta, CH.green, CH.violet, CH.red];
  const STATUS_C = { 'Bill received': '#0aac23', 'Short period bill': '#fbb315', 'Bill not received': '#f18a59', 'First bill not received': '#dc3c3d' };
  const crFmt = (v) => (Math.abs(v) >= 1e7 ? (v / 1e7).toFixed(1) + ' Cr' : Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(0) + ' L' : inr(v));
  function mkChart(id, cfg) {
    const base = { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false }, ticks: { color: '#5c6370' } }, y: { beginAtZero: true, grid: { color: '#eef0f3' }, ticks: { color: '#5c6370' } } } };
    cfg.options = Object.assign(base, cfg.options || {}); if (cfg.options.scalesX) { Object.assign(cfg.options.scales.x, cfg.options.scalesX); delete cfg.options.scalesX; } if (cfg.options.scalesY) { Object.assign(cfg.options.scales.y, cfg.options.scalesY); delete cfg.options.scalesY; }
    const c = new Chart($('#' + id), cfg); S.charts.push(c); return c;
  }
  const legendHtml = (items) => `<div class="legend">${items.map(([l, c]) => `<span><i class="sw" style="background:${c}"></i>${esc(l)}</span>`).join('')}</div>`;
  function renderDash() {
    (S.charts || []).forEach((c) => c.destroy()); S.charts = [];
    const months = rangeMonths(); const focus = focusMonth(); const ok = new Set(fStores().map((x) => x.store_code));
    const R = {}; months.forEach((m) => (R[m] = S.C.SM.recs.filter((r) => r.ym === m && ok.has(r.sc))));
    const L = (m) => R[m].filter(isLive); const sum = (a, f) => a.reduce((t, r) => t + f(r), 0);
    const fin = months.map((m) => sum(L(m), (r) => r.final)), act = months.map((m) => sum(L(m), (r) => r.actual)), est = months.map((m) => sum(L(m), (r) => r.provision)), frr = months.map((m) => sum(L(m), (r) => r.fr));
    const fi = months.indexOf(focus); const pv = fi > 0 ? fin[fi - 1] : null;
    const rateArr = months.map((m) => { if (S.C.share[m] < 0.5) return null; const a = L(m).filter((r) => r.actual > 0 && r.units > 0); const u = sum(a, (r) => r.units); return u ? sum(a, (r) => r.actual) / u : null; });
    const liveN = months.map((m) => L(m).length);
    const scopeRecs = (m) => L(m).filter((r) => ['Zepto', 'LL reimbursement', 'Information NA'].includes(r.scope));
    const recvPct = fi >= 0 ? (scopeRecs(focus).filter((r) => r.billStatus === 'Bill received').length / Math.max(1, scopeRecs(focus).length)) * 100 : 0;
    const regions = [...new Set(fStores().filter((x) => !x.unmapped).map((x) => x.region || '—'))].sort().slice(0, 8);
    const regSer = regions.map((rg) => months.map((m) => sum(L(m).filter((r) => (storeOf(r.sc).region || '—') === rg), (r) => r.final)));
    const fl = fi >= 0 ? L(focus) : []; const top = fl.slice().sort((a, b) => b.final - a.final).slice(0, 15);
    const scopes = E.SCOPES.map((sc) => ({ sc, v: sum(fl.filter((r) => r.scope === sc), (r) => r.final), n: fl.filter((r) => r.scope === sc).length }));
    const cities = {}; fl.forEach((r) => { const c = storeOf(r.sc).city || '—'; const x = cities[c] || (cities[c] = { v: 0, n: 0, a: 0, u: 0 }); x.v += r.final; x.n++; x.a += r.actual; x.u += r.units; });
    const topCities = Object.entries(cities).sort((a, b) => b[1].v - a[1].v).slice(0, 12);
    $('#tab-dash').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="l">Total EB · ${ML(focus)}</div><div class="v">${short(fin[fi] || 0)}</div><div class="d">${pv ? `<span class="${fin[fi] > pv ? 'up' : 'down'}">${fin[fi] > pv ? '▲' : '▼'} ${Math.abs((fin[fi] - pv) / pv * 100).toFixed(1)}%</span> vs ${ML(months[fi - 1])}` : ''}</div></div>
        <div class="kpi"><div class="l">Actual · Estimated · ${ML(focus)}</div><div class="v" style="font-size:20px">${short(act[fi] || 0)} · ${short(est[fi] || 0)}</div><div class="d">${fin[fi] ? Math.round(est[fi] / fin[fi] * 100) : 0}% of total is estimate</div></div>
        <div class="kpi"><div class="l">Avg ₹ / unit · ${ML(focus)}</div><div class="v">₹${dec(rateArr[fi] || 0, 2)}</div><div class="d">actual bills of live stores</div></div>
        <div class="kpi"><div class="l">Live stores · ${ML(focus)}</div><div class="v">${inr(liveN[fi] || 0)}</div><div class="d">${inr(sum(fl, (r) => S.C.meterCount.get(r.sc) || 0))} meters · avg ₹${inr(fl.length ? (fin[fi] || 0) / fl.length : 0)} / store</div></div>
        <div class="kpi"><div class="l">Bills received · ${ML(focus)}</div><div class="v">${recvPct.toFixed(0)}%</div><div class="d">of live Zepto & LL scope stores</div></div>
        <div class="kpi"><div class="l">Total ${ML(months[0])} → ${ML(months[months.length - 1])}</div><div class="v">${short(sum(fin, (x) => x))}</div><div class="d">${months.length} months</div></div>
      </div>
      <div class="grid2">
        <div class="card"><h2>Total EB cost by month</h2><p class="sub">Click a bar to see the stores.</p>${legendHtml([['Actual', CH.blue], ['Estimated', CH.orange], ['FR reimbursement', CH.aqua]])}<div class="chartbox"><canvas id="dTotal" aria-label="Monthly total stacked bars"></canvas></div></div>
        <div class="card"><h2>Bill status of Zepto & LL stores</h2><p class="sub">Click a bar to see the stores.</p>${legendHtml(Object.entries(STATUS_C))}<div class="chartbox"><canvas id="dStatus" aria-label="Bill status by month"></canvas></div></div>
      </div>
      <div class="grid2">
        <div class="card"><h2>Total EB by region</h2><p class="sub">Actual + estimate + FR, live stores.</p>${legendHtml(regions.map((r, i) => [r, CAT[i]]))}<div class="chartbox"><canvas id="dRegion" aria-label="Regional trend lines"></canvas></div></div>
        <div class="card"><h2>Average ₹ per unit</h2><p class="sub">From actual bills (months with bills still pending are left out).</p><div class="chartbox"><canvas id="dRate" aria-label="Average rupees per unit"></canvas></div></div>
      </div>
      <div class="grid2">
        <div class="card"><h2>Top 15 stores · ${ML(focus)}</h2><p class="sub">Final ₹ (actual + estimate). Click a bar for the store.</p><div class="chartbox" style="height:420px"><canvas id="dTop" aria-label="Top stores"></canvas></div></div>
        <div class="card"><h2>By EB scope · ${ML(focus)}</h2><div class="tablewrap" style="max-height:none"><table><thead><tr><th>EB scope</th><th class="num">Stores</th><th class="num">Total ₹</th><th class="num">Share</th></tr></thead><tbody>
          ${scopes.map((x) => `<tr><td>${esc(x.sc)}</td><td class="num">${inr(x.n)}</td><td class="num">${inr(x.v)}</td><td class="num">${fin[fi] ? (x.v / fin[fi] * 100).toFixed(1) + '%' : ''}</td></tr>`).join('')}</tbody></table></div>
          <h2 style="margin-top:16px">Top cities · ${ML(focus)}</h2><div class="tablewrap" style="max-height:none"><table><thead><tr><th>City</th><th class="num">Stores</th><th class="num">Total ₹</th><th class="num">Avg / store</th><th class="num">₹/unit</th></tr></thead><tbody>
          ${topCities.map(([c, x]) => `<tr><td>${esc(c)}</td><td class="num">${inr(x.n)}</td><td class="num">${inr(x.v)}</td><td class="num">${inr(x.v / x.n)}</td><td class="num">${x.u ? dec(x.a / x.u, 2) : ''}</td></tr>`).join('')}</tbody></table></div></div>
      </div>
      <div class="card"><h2>Live stores by month</h2><div class="chartbox" style="height:220px"><canvas id="dLive" aria-label="Live stores by month"></canvas></div></div>`;
    const labels = months.map(ML); const money = { callbacks: { label: (c) => c.dataset.label + ': ₹' + inr(c.raw) } };
    const drillMonth = (i, pred, title) => openDrill(title + ' · ' + ML(months[i]), R[months[i]].filter(pred), (r) => r.final, months[i]);
    mkChart('dTotal', { type: 'bar', data: { labels, datasets: [['Actual', act, CH.blue], ['Estimated', est, CH.orange], ['FR reimbursement', frr, CH.aqua]].map(([l, d, c]) => ({ label: l, data: d, backgroundColor: c, borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 44 })) },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: money.callbacks.label, footer: (it) => 'Total: ₹' + inr(it.reduce((t, i) => t + i.raw, 0)) } } }, scalesX: { stacked: true }, scalesY: { stacked: true, ticks: { color: '#5c6370', callback: crFmt } }, onClick: (e, el) => el.length && drillMonth(el[0].index, isLive, 'Total EB') } });
    const stK = Object.keys(STATUS_C);
    mkChart('dStatus', { type: 'bar', data: { labels, datasets: stK.map((k) => ({ label: k, data: months.map((m) => scopeRecs(m).filter((r) => r.billStatus === k).length), backgroundColor: STATUS_C[k], borderColor: '#fff', borderWidth: { top: 2 }, maxBarThickness: 44 })) },
      options: { scalesX: { stacked: true }, scalesY: { stacked: true }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => c.dataset.label + ': ' + inr(c.raw) + ' stores' } } }, onClick: (e, el) => { if (!el.length) return; const k = stK[el[0].datasetIndex]; drillMonth(el[0].index, (r) => isLive(r) && r.billStatus === k, k); } } });
    mkChart('dRegion', { type: 'line', data: { labels, datasets: regions.map((r, i) => ({ label: r, data: regSer[i], borderColor: CAT[i], backgroundColor: CAT[i], borderWidth: 2, pointRadius: 4, pointBorderColor: '#fff', pointBorderWidth: 2, tension: 0.2 })) }, options: { plugins: { legend: { display: false }, tooltip: money }, scalesY: { ticks: { color: '#5c6370', callback: crFmt } } } });
    mkChart('dRate', { type: 'line', data: { labels, datasets: [{ label: '₹/unit', data: rateArr, borderColor: CH.blue, backgroundColor: CH.blue, borderWidth: 2, pointRadius: 4, pointBorderColor: '#fff', pointBorderWidth: 2, tension: 0.2 }] }, options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => '₹' + dec(c.raw, 2) + ' per unit' } } }, scalesY: { beginAtZero: false } } });
    mkChart('dTop', { type: 'bar', data: { labels: top.map((r) => storeOf(r.sc).store_name), datasets: [{ label: 'Final ₹', data: top.map((r) => r.final), backgroundColor: CH.blue, borderRadius: 4, maxBarThickness: 18 }] }, options: { indexAxis: 'y', interaction: { mode: 'nearest', intersect: true, axis: 'y' }, plugins: { legend: { display: false }, tooltip: money }, scales: { x: { beginAtZero: true, grid: { color: '#eef0f3' }, ticks: { color: '#5c6370', callback: crFmt } }, y: { grid: { display: false }, ticks: { color: '#191919', autoSkip: false } } }, onClick: (e, el) => el.length && openStore(top[el[0].index].sc, focus) } });
    mkChart('dLive', { type: 'bar', data: { labels, datasets: [{ label: 'Live stores', data: liveN, backgroundColor: CH.blue, borderRadius: 4, maxBarThickness: 44 }] }, options: { plugins: { legend: { display: false } }, onClick: (e, el) => el.length && drillMonth(el[0].index, isLive, 'Live stores') } });
  }

  // ---------- downloads ----------
  function storeMonthAoa(months) {
    const head = ['Month', 'Store', 'Store code', 'Project code', 'Region', 'City', 'Store type', 'Owned by', 'Standalone / Co-located', 'Cafe', 'Pharma', 'EB scope', 'Status', 'Bill status', 'Live days', 'Days billed', 'Actual ₹', 'Actual units', 'Estimated ₹', 'Estimate basis', 'FR ₹', 'Final ₹', 'Bills received ₹ (whole bills)', 'Units billed', 'No. of bills', 'ASD', 'Arrears', 'PF penalty', 'Late fee', 'Excess load', 'TOD', 'Consumer nos', 'Bill links'];
    const out = [head];
    for (const m of months) for (const r of recsFor(m)) {
      if (r.status === 'Upcoming' || (r.status === 'Closed' && !r.actual)) continue; const s = storeOf(r.sc);
      const links = [...new Set(r.billKeys)].map((k) => S.C.byKey.get(k)).filter((b) => b && b.pdf_link).map((b) => b.pdf_link).join(' | ');
      out.push([ML(m), s.store_name, s.unmapped ? '' : s.store_code, s.project_code || '', s.region, s.city, s.store_type, s.ownership || '', s.colocation || '', [s.cafe, s.cafe_status].filter(Boolean).join(' · '), [s.pharma, s.pharma_status].filter(Boolean).join(' · '), r.scope, r.status, r.billStatus, r.liveDays, r.covered, Math.round(r.actual), Math.round(r.units), Math.round(r.provision), r.provision ? r.missingDays + ' days × ' + r.avgBasis : '', Math.round(r.fr), Math.round(r.final), Math.round(r.received), Math.round(r.recUnits), r.nBills, Math.round(r.asd), Math.round(r.arrear), Math.round(r.pf), Math.round(r.late), Math.round(r.excess), Math.round(r.tod), (S.C.casOf.get(r.sc) || s.cas || []).join(', '), links]);
    }
    return out;
  }
  function pivotAoa(months, f, label) {
    const ss = fStores(); return [['Store', 'Store code', 'Region', 'City', 'EB scope', 'Store type', 'Status now', ...months.map(ML), 'Total'], ...ss.map((s) => { const v = months.map((m) => Math.round(f(rec(s.store_code, m)) || 0)); return [s.store_name, s.unmapped ? '' : s.store_code, s.region, s.city, E.normScope(s.eb_scope), s.store_type, curStatus(s), ...v, v.reduce((a, b) => a + b, 0)]; }).filter((r) => r.slice(7).some((x) => x))];
  }
  function billsAoa(months) {
    const set = new Set(months); const ok = new Set(fStores().map((s) => s.store_code)); const one = months.length === 1 ? months[0] : null;
    const head = ['Store', 'Store code', 'Consumer no.', 'Region', 'City', 'Board', 'Bill no.', 'Bill month', 'Period from', 'Period to', 'Days', 'Period source', 'Total charges (Amount before due)', 'Current bill amount', 'Arrear', 'Amount used ₹', 'Total units', 'Energy', 'Fixed', 'Fuel/FPPA', 'Duty', 'PF penalty', 'Late fee', 'Excess load', 'TOD', 'ASD', 'Split into months'].concat(one ? ['Days in ' + ML(one), 'Amount in ' + ML(one), 'Units in ' + ML(one)] : []).concat(['Notes', 'Source', 'PDF link']);
    const list = S.C.dd.bills.filter((b) => ok.has(S.C.SM.storeOfBill.get(b.key)) && S.C.al.perBill.get(b.key) && S.C.al.perBill.get(b.key).alloc.some((a) => set.has(a.ym))).sort((a, b) => (a.ca < b.ca ? -1 : a.ca > b.ca ? 1 : a.period_from < b.period_from ? -1 : 1));
    return [head, ...list.map((b) => { const pb = S.C.al.perBill.get(b.key); const s = storeOf(S.C.SM.storeOfBill.get(b.key)); const a1 = one ? pb.alloc.find((a) => a.ym === one) : null;
      const uf = pb.eff.trimmed > 0 ? pb.days / (pb.days + pb.eff.trimmed) : 1;
      return [s.store_name, s.unmapped ? '' : s.store_code, b.ca, s.region, s.city, b.board, b.bill_no, b.bill_month ? ML(b.bill_month.slice(0, 7)) : '', b.period_from, b.period_to, b.days, b.period_src, b.abdd, b.current_amt, b.arrear, Math.round(pb.amt), b.units, b.energy, b.fixed, b.fuel, b.duty, b.pf_penalty, b.late_fee, b.excess_load, b.tod, b.asd,
        pb.alloc.map((a) => ML(a.ym) + ' ' + a.days + 'd ₹' + Math.round(pb.amt * a.share)).join(' | ')].concat(one ? [a1 ? a1.days : 0, a1 ? Math.round(pb.amt * a1.share) : 0, a1 ? Math.round((b.units || 0) * uf * a1.share) : 0] : []).concat([[pb.note, pb.eff.trimmed ? 'overlap ' + pb.eff.trimmed + 'd trimmed' : '', b.bill_flags].filter(Boolean).join('; '), b.source === 'manual' ? 'Manual entry' : 'Dump', b.pdf_link || '']); })];
  }
  const manualAoa = () => [['#', 'Type', 'Store Code', 'Consumer No', 'Period From', 'Period To', 'Month', 'Amount', 'Units', 'Link', 'Remarks', 'By'], ...S.manual.map((m) => [m.id, MTYPES[m.entry_type], m.store_code, m.ca, m.period_from, m.period_to, m.month ? m.month.slice(0, 7) : '', m.amount, m.units, m.link, m.remarks, m.created_by])];
  function exportBook(sheets, name) {
    const wb = XLSX.utils.book_new();
    for (const [n, aoa] of sheets) { const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = (aoa[0] || []).map((h, i) => ({ wch: i === 0 ? 28 : Math.min(40, Math.max(10, String(h || '').length + 2)) })); ws['!freeze'] = { xSplit: 1, ySplit: 1 }; XLSX.utils.book_append_sheet(wb, ws, n.slice(0, 31)); }
    XLSX.writeFile(wb, name.replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim() + '.xlsx');
  }
  function renderDownloads() {
    const months = rangeMonths(); const all = S.C.months; const dm = S.dlMonth && all.includes(S.dlMonth) ? S.dlMonth : focusMonth();
    const tag = ML(months[0]) + ' to ' + ML(months[months.length - 1]);
    $('#tab-downloads').innerHTML = `<div class="card"><h2>Download corrected data</h2><p class="sub">Everything as the dashboard calculates it — corrected bill periods, amounts used, day-wise month split, estimates and links. The filters above (region, status, EB scope, store type, months) apply; press Reset to download everything.</p></div>
      <div class="grid2">
      <div class="card"><h2>Entire data · ${esc(tag)}</h2>
        <div class="dl"><div><b>Complete workbook</b><div class="small muted">Monthly summary, store status, store-month detail, store × month (final / actual / units), all bills with charges & links, manual entries, store master — one file.</div></div><button class="btn primary" id="dlAll">Download</button></div>
        <div class="dl"><div><b>Monthly bill summary</b><div class="small muted">Your summary format, month on month.</div></div><button class="btn" id="dlSum">Download</button></div>
        <div class="dl"><div><b>Store-month detail</b><div class="small muted">One row per store per month: status, bill status, actual, estimate, final, charges, bill links.</div></div><button class="btn" id="dlSm">Download</button></div>
        <div class="dl"><div><b>Store-month detail, one sheet per month</b><div class="small muted">Same as above, split into a sheet for every month.</div></div><button class="btn" id="dlSmEach">Download</button></div>
        <div class="dl"><div><b>All corrected bills</b><div class="small muted">Every bill (dump + manual): corrected period, amount used, units, charges, month split, PDF link.</div></div><button class="btn" id="dlBills">Download</button></div>
        <div class="dl"><div><b>Store RAW dump</b> (all 28 store columns + EB scope, one row per consumer no.) & <b>manual entries</b></div><div class="row"><button class="btn" id="dlSt">Store RAW dump</button><button class="btn" id="dlMan">Manual entries</button></div></div>
      </div>
      <div class="card"><h2>One month</h2><div class="field" style="max-width:220px"><label>Month</label><select id="dlMonth">${all.map((m) => `<option value="${m}"${m === dm ? ' selected' : ''}>${ML(m)}${S.C.share[m] < 0.5 ? ' (bills pending)' : ''}</option>`).join('')}</select></div>
        <div class="dl"><div><b>Month pack</b><div class="small muted">Summary for the month, store-wise detail, bills touching the month with the amount & units that fall in it.</div></div><button class="btn primary" id="dlMon">Download</button></div>
        <div class="dl"><div><b>Store-wise for the month</b></div><button class="btn" id="dlMonSt">Download</button></div>
        <div class="dl"><div><b>Bills for the month</b><div class="small muted">With days, amount and units inside the month.</div></div><button class="btn" id="dlMonB">Download</button></div>
      </div></div>`;
    const busy = (fn) => async (e) => { const b = e.target; const t = b.textContent; b.disabled = true; b.textContent = 'Preparing…'; await new Promise((r) => setTimeout(r, 30)); try { fn(); } finally { b.disabled = false; b.textContent = t; } };
    $('#dlMonth').onchange = (e) => (S.dlMonth = e.target.value);
    $('#dlAll').onclick = busy(() => exportBook([['Monthly summary', summaryAoa(months)], ['Store status', statusAoa(months)], ['Store-month detail', storeMonthAoa(months)], ['Store x Month Final', pivotAoa(months, (r) => r && r.final, 'final')], ['Store x Month Actual', pivotAoa(months, (r) => r && r.actual)], ['Store x Month Units', pivotAoa(months, (r) => r && r.units)], ['Bills', billsAoa(months)], ['Manual entries', manualAoa()], ['Store RAW', storeMasterAoa()]], 'EB complete ' + tag));
    $('#dlSum').onclick = busy(() => exportBook([['Monthly summary', summaryAoa(months)], ['Store status', statusAoa(months)]], 'EB monthly summary ' + tag));
    $('#dlSm').onclick = busy(() => exportBook([['Store-month detail', storeMonthAoa(months)]], 'EB store-month detail ' + tag));
    $('#dlSmEach').onclick = busy(() => exportBook(months.map((m) => [ML(m), storeMonthAoa([m])]), 'EB store-month by month ' + tag));
    $('#dlBills').onclick = busy(() => exportBook([['Bills', billsAoa(months)]], 'EB corrected bills ' + tag));
    $('#dlSt').onclick = busy(() => exportBook([['Store RAW', storeMasterAoa()]], 'Store RAW dump ' + todayIso()));
    $('#dlMan').onclick = busy(() => exportBook([['Manual entries', manualAoa()]], 'EB manual entries'));
    const m1 = () => [$('#dlMonth').value];
    $('#dlMon').onclick = busy(() => exportBook([['Summary', summaryAoa(m1())], ['Store-wise', storeMonthAoa(m1())], ['Bills', billsAoa(m1())]], 'EB ' + ML(m1()[0]) + ' month pack'));
    $('#dlMonSt').onclick = busy(() => exportBook([['Store-wise', storeMonthAoa(m1())]], 'EB ' + ML(m1()[0]) + ' store-wise'));
    $('#dlMonB').onclick = busy(() => exportBook([['Bills', billsAoa(m1())]], 'EB ' + ML(m1()[0]) + ' bills'));
  }

  // ---------- reconcile with RAW EB ----------
  const REC_ORDER = ['Match', 'Match (RAW EB took Current Bill Amount)', 'Small difference (≤2%)', 'Amount matches, bill dates differ', 'Amount differs (bill has arrears)', 'Amount differs', 'Amount matches a bill of another month', 'RAW EB amount blank', 'No bill in dump for this month', 'CA not in dump'];
  const REC_GOOD = new Set(REC_ORDER.slice(0, 3));
  async function handleRaw(file) {
    const box = $('#recRes'); box.innerHTML = '<p class="muted">Reading ' + esc(file.name) + '…</p>';
    try {
      let wb;
      if (/\.(txt|tsv)$/i.test(file.name)) wb = XLSX.read(await file.text(), { type: 'string', raw: true, FS: '\t' }); else wb = await readWorkbook(file);
      let raw = null; for (const n of wb.SheetNames) { const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null, raw: false, blankrows: false }); const p = E.parseRawEB(aoa, thisYm()); if (!p.error && p.rows.length) { raw = p; break; } }
      if (!raw) { box.innerHTML = '<p class="err">Could not find RAW EB columns (Consumer No. + “&lt;Month&gt; Status” blocks).</p>'; return; }
      const bills = S.C.dd.bills.filter((b) => b.source !== 'manual');
      S.recon = { file: file.name, raw, res: E.reconcileRaw(raw, bills, S.C.al), fRes: '', fMon: '' }; renderRecon();
    } catch (er) { console.error(er); box.innerHTML = '<p class="err">' + esc(er.message || er) + '</p>'; }
  }
  function renderRecon() {
    const X = S.recon;
    $('#tab-recon').innerHTML = `<div class="card"><h2>Check RAW EB against the dump</h2><p class="sub">Upload your RAW EB sheet (xlsx / csv / tab-separated txt, the one with “&lt;Month&gt; Status” blocks). Every bill marked “Bill Received” is matched to the dump on consumer no. + bill dates (or the month the bill covers) and the amounts / units are compared.</p>
      <div class="drop" id="recDrop"><b>Drop RAW EB file</b> or click</div><input type="file" id="recFile" accept=".xlsx,.xls,.csv,.txt,.tsv" class="hidden"><div id="recRes"></div></div>${X ? '<div id="recOut"></div>' : ''}`;
    dropZone($('#recDrop'), $('#recFile'), handleRaw);
    if (!X) return;
    const rows = X.res.rows; const months = [...new Set(rows.map((x) => x.r.ym))].sort(); const cmp = rows.filter((x) => !x.result.startsWith('Dump has'));
    const cnt = (m, c) => cmp.filter((x) => x.r.ym === m && x.result === c).length;
    const pct = (m) => { const a = cmp.filter((x) => x.r.ym === m); return a.length ? (a.filter((x) => REC_GOOD.has(x.result)).length / a.length * 100).toFixed(1) + '%' : ''; };
    const flt = rows.filter((x) => (!X.fRes || x.result === X.fRes || (X.fRes === 'dumphas' && x.result.startsWith('Dump has'))) && (!X.fMon || x.r.ym === X.fMon));
    $('#recOut').innerHTML = `<div class="card"><div class="row"><div><h2>Result · ${esc(X.file)}</h2><p class="sub">${inr(cmp.length)} RAW EB bills compared · ${(cmp.filter((x) => REC_GOOD.has(x.result)).length / Math.max(1, cmp.length) * 100).toFixed(1)}% match · ${inr(X.res.dumpOnly.length)} dump bills not in RAW EB. Click a number to list those rows.</p></div><div class="spacer"></div><button class="btn" id="xRec">Export full check (Excel)</button></div>
      <div class="tablewrap" style="max-height:none"><table class="sumt"><thead><tr><th class="sticky">Result</th>${months.map((m) => `<th class="num">${ML(m)}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
      <tr class="bold"><td class="sticky">RAW EB bills compared</td>${months.map((m) => `<td class="num">${inr(cmp.filter((x) => x.r.ym === m).length)}</td>`).join('')}<td class="num">${inr(cmp.length)}</td></tr>
      ${REC_ORDER.map((c) => `<tr><td class="sticky">${REC_GOOD.has(c) ? '<span class="pill good">ok</span> ' : '<span class="pill warn">check</span> '}${esc(c)}</td>${months.map((m) => `<td class="num drill" data-c="${esc(c)}" data-m="${m}">${inr(cnt(m, c))}</td>`).join('')}<td class="num drill" data-c="${esc(c)}" data-m="">${inr(cmp.filter((x) => x.result === c).length)}</td></tr>`).join('')}
      <tr class="grand"><td class="sticky">% matching</td>${months.map((m) => `<td class="num">${pct(m)}</td>`).join('')}<td></td></tr>
      <tr><td class="sticky">Dump has a bill, RAW EB says not received / closed</td>${months.map((m) => `<td class="num drill" data-c="dumphas" data-m="${m}">${inr(rows.filter((x) => x.r.ym === m && x.result.startsWith('Dump has')).length)}</td>`).join('')}<td class="num">${inr(rows.filter((x) => x.result.startsWith('Dump has')).length)}</td></tr>
      <tr><td class="sticky">Dump bills missing in RAW EB</td>${months.map((m) => `<td class="num">${inr(X.res.dumpOnly.filter((d) => d.ym === m).length)}</td>`).join('')}<td class="num">${inr(X.res.dumpOnly.length)}</td></tr>
      </tbody></table></div></div>
      <div class="card"><div class="row"><h2>${inr(flt.length)} rows${X.fRes ? ' · ' + esc(X.fRes === 'dumphas' ? 'Dump has a bill, RAW EB says otherwise' : X.fRes) : ''}${X.fMon ? ' · ' + ML(X.fMon) : ''}</h2><div class="spacer"></div>${X.fRes || X.fMon ? '<button class="btn sm" id="recClr">Show all</button>' : ''}</div>
      <div class="tablewrap"><table><thead><tr><th>Month</th><th>Result</th><th>Store</th><th>CA</th><th>RAW EB status</th><th>RAW EB period</th><th class="num">RAW EB total</th><th class="num">RAW EB units</th><th>Dump period</th><th class="num">Dump before due</th><th class="num">Dump current</th><th class="num">Dump arrear</th><th class="num">Dump units</th><th>Links</th></tr></thead><tbody>
      ${flt.slice(0, 800).map((x) => `<tr><td>${ML(x.r.ym)}</td><td class="small">${esc(x.result)}${x.unitsOk === false ? '<div class="pill warn">units differ</div>' : ''}${x.r.swapped ? '<div class="small muted">RAW EB dates swapped</div>' : ''}</td><td>${esc(x.r.store)}<div class="small muted">${esc(x.r.code)}</div></td><td class="small">${esc(x.r.ca)}</td><td class="small">${esc(x.r.status)}</td><td class="small">${fd(x.r.from)} → ${fd(x.r.to)}</td><td class="num">${inr(x.r.total)}</td><td class="num">${inr(x.r.kwh || x.r.kvah)}</td><td class="small">${x.bill ? fd(x.bill.period_from) + ' → ' + fd(x.bill.period_to) : ''}</td><td class="num">${x.bill ? inr(x.bill.abdd) : ''}</td><td class="num">${x.bill ? inr(x.bill.current_amt) : ''}</td><td class="num">${x.bill && x.bill.arrear ? inr(x.bill.arrear) : ''}</td><td class="num">${x.bill ? inr(x.bill.units) : ''}</td><td class="small">${x.r.link && /^http/.test(x.r.link) ? `<a href="${esc(x.r.link)}" target="_blank" rel="noopener">RAW</a> ` : ''}${x.bill && x.bill.pdf_link ? `<a href="${esc(x.bill.pdf_link)}" target="_blank" rel="noopener">Dump PDF</a>` : ''}</td></tr>`).join('')}
      </tbody></table></div>${flt.length > 800 ? '<p class="small muted">Showing 800 — export for all.</p>' : ''}</div>`;
    $$('#recOut td.drill').forEach((td) => (td.onclick = () => { X.fRes = td.dataset.c; X.fMon = td.dataset.m; renderRecon(); document.getElementById('recOut').scrollIntoView(); }));
    if ($('#recClr')) $('#recClr').onclick = () => { X.fRes = X.fMon = ''; renderRecon(); };
    $('#xRec').onclick = () => {
      const sumA = [['Result', ...months.map(ML), 'Total'], ['RAW EB bills compared', ...months.map((m) => cmp.filter((x) => x.r.ym === m).length), cmp.length], ...REC_ORDER.map((c) => [c, ...months.map((m) => cnt(m, c)), cmp.filter((x) => x.result === c).length]), ['% matching', ...months.map(pct), ''], ['Dump has a bill, RAW EB says not received / closed', ...months.map((m) => rows.filter((x) => x.r.ym === m && x.result.startsWith('Dump has')).length), ''], ['Dump bills missing in RAW EB', ...months.map((m) => X.res.dumpOnly.filter((d) => d.ym === m).length), X.res.dumpOnly.length]];
      const det = [['Month', 'Result', 'Units match', 'Store', 'Store code', 'Consumer no.', 'City', 'RAW EB status', 'RAW EB from', 'RAW EB to', 'RAW EB Total Charges', 'RAW EB KWH', 'RAW EB KVAH', 'Dump from', 'Dump to', 'Dump Amount Before Due', 'Dump Current Bill', 'Dump Arrear', 'Dump units', 'RAW EB link', 'Dump PDF'], ...rows.map((x) => [ML(x.r.ym), x.result, x.unitsOk == null ? '' : x.unitsOk ? 'yes' : 'no', x.r.store, x.r.code, x.r.ca, x.r.city, x.r.status, x.r.from, x.r.to, x.r.total, x.r.kwh, x.r.kvah, x.bill ? x.bill.period_from : '', x.bill ? x.bill.period_to : '', x.bill ? x.bill.abdd : '', x.bill ? x.bill.current_amt : '', x.bill ? x.bill.arrear : '', x.bill ? x.bill.units : '', x.r.link, x.bill ? x.bill.pdf_link : ''])];
      const dOnly = [['Month', 'Why', 'Consumer no.', 'Site ID', 'Branch', 'Board', 'From', 'To', 'Amount before due', 'Current bill', 'Units', 'PDF'], ...X.res.dumpOnly.map((d) => [ML(d.ym), d.why, d.bill.ca, d.bill.site_id, d.bill.branch_name, d.bill.board, d.bill.period_from, d.bill.period_to, d.bill.abdd, d.bill.current_amt, d.bill.units, d.bill.pdf_link])];
      exportBook([['Summary', sumA], ['Detail', det], ['Dump bills not in RAW EB', dOnly]], 'RAW EB vs dump check');
    };
  }

  // ---------- export ----------
  function exportAoa(aoa, name) { const ws = XLSX.utils.aoa_to_sheet(aoa); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Data'); XLSX.writeFile(wb, name.replace(/[^\w\- ]+/g, ' ').trim() + '.xlsx'); }

  // ---------- boot ----------
  function showApp() { $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#who').textContent = S.user ? S.user.email + (S.user.role === 'admin' ? ' · admin' : '') : ''; }
  function signedOut(msg) { API.token = ''; localStorage.removeItem('eb_token'); S.user = null; $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#loginErr').textContent = msg || ''; }
  async function boot() {
    $$('#tabs button').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; render(); }));
    $('#goUpload').onclick = () => { S.tab = 'upload'; render(); };
    bindFilters();
    let health = null;
    if (!CFG.FORCE_DEMO) { try { const r = await fetch('/api/health', { cache: 'no-store' }); if (r.ok && /json/.test(r.headers.get('content-type') || '')) health = await r.json(); } catch (e) { /* no backend → demo */ } }
    S.cloud = !!(health && health.ok);
    if (!S.cloud) { $('#demoBanner').classList.remove('hidden'); $('#logout').classList.add('hidden'); showApp(); loadData(); return; }
    if (!health.users) $('#loginErr').textContent = 'No users yet: add EB_ADMIN_EMAIL and EB_ADMIN_PASSWORD in Netlify → Site configuration → Environment variables, then redeploy.';
    $('#loginForm').onsubmit = async (e) => {
      e.preventDefault(); $('#loginErr').textContent = '';
      try { const j = await API.json('login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('#em').value.trim(), password: $('#pw').value }) });
        API.token = j.token; localStorage.setItem('eb_token', j.token); S.user = { email: j.email, role: j.role }; $('#pw').value = ''; showApp(); loadData();
      } catch (er) { $('#loginErr').textContent = er.message; }
    };
    $('#logout').onclick = () => { signedOut(''); };
    if (API.token) { try { S.user = await API.json('me'); showApp(); loadData(); return; } catch (e) { /* expired */ } }
    $('#login').classList.remove('hidden');
  }
  boot();
  window.__EB = S;
})();
