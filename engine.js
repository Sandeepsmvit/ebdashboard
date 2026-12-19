/* EB Bill Engine — turns the TWD "Bill Download" dump into month-wise EB cost.
 * Works in the browser (window.EBEngine) and in Node (module.exports).
 *
 * Core rules
 *  - Match key: Consumer ID (CA no.).
 *  - Bill period = [Previous Reading Date, Current Reading Date)  (from-day counted, to-day is the next bill's first day)
 *      fallback 1: two dates inside "Expense Period"
 *      fallback 2: Current Reading Date minus "Days of Bill"
 *      fallback 3: whole month(s) before the Bill Month (flagged "period assumed")
 *  - Amount = "Amount Before Due Date" (same as RAW EB "Total Charges"); if blank → "Current Bill Amount";
 *      if negative (credit balance) → "Current Bill Amount" when positive.
 *  - Units = Billed Units, else KWH, else KVAH consumption.
 *  - Month split:
 *      "tracker" mode (default): a normal bill of 27–35 days goes fully to the month holding most of its days;
 *                                 any shorter/longer bill is split by days across the calendar months it covers.
 *      "calendar" mode: every bill split by days across calendar months (pure accrual).
 */
(function (root) {
  'use strict';
  const DAY = 86400000;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

  // ---------- dates as integer day numbers (UTC) ----------
  const dn = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY);
  const ymd = (n) => { const t = new Date(n * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
  const iso = (n) => (n == null ? null : new Date(n * DAY).toISOString().slice(0, 10));
  const fromIso = (s) => { if (!s) return null; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? dn(+m[1], +m[2], +m[3]) : null; };
  const ymKey = (y, m) => y + '-' + String(m).padStart(2, '0');
  const ymOf = (n) => { const a = ymd(n); return ymKey(a.y, a.m); };
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const addMonths = (y, m, k) => { const t = (y * 12 + (m - 1)) + k; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; };
  const fmtDate = (n) => { if (n == null) return ''; const a = ymd(n); return String(a.d).padStart(2, '0') + '-' + 'JanFebMarAprMayJunJulAugSepOctNovDec'.substr((a.m - 1) * 3, 3) + '-' + String(a.y).slice(2); };
  const monthLabel = (k) => { const [y, m] = k.split('-').map(Number); return 'JanFebMarAprMayJunJulAugSepOctNovDec'.substr((m - 1) * 3, 3) + '-' + String(y).slice(2); };
  const fixYear = (y) => (y < 100 ? 2000 + y : y);
  const okDate = (y, m, d) => y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= dim(y, m);

  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return jsDay(v);
    if (typeof v === 'number') { if (v > 20000 && v < 80000) return Math.round(v) - 25569; return null; } // Excel serial
    const s = String(v).trim();
    let m;
    if ((m = /^(\d{1,2})[-\/ .]([A-Za-z]{3,9})[-\/ .,]+(\d{2,4})$/.exec(s))) {
      const mo = MON[m[2].toLowerCase()]; const y = fixYear(+m[3]);
      return mo && okDate(y, mo, +m[1]) ? dn(y, mo, +m[1]) : null;
    }
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return okDate(+m[1], +m[2], +m[3]) ? dn(+m[1], +m[2], +m[3]) : null;
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})(?:\s.*)?$/.exec(s))) { const y = fixYear(+m[3]); if (okDate(y, +m[2], +m[1])) return dn(y, +m[2], +m[1]); if (okDate(y, +m[1], +m[2])) return dn(y, +m[1], +m[2]); return null; }
    return null;
  }
  // Excel date cells read in India time come back as 23:59:50 of the previous day (old +05:21 offset) – round to the nearest day.
  function jsDay(v) { const t = v.getTime() - v.getTimezoneOffset() * 60000; return Math.floor((t + 2 * 3600000) / DAY); }
  /** Every way a date cell can be read: "05/04/2026" may be 5-Apr (d/m) or 4-May (m/d). */
  function dateCands(v) {
    if (v == null || v === '') return [];
    if (typeof v === 'string' && /^\d{5}(\.0+)?$/.test(v.trim())) v = +v;
    const s = String(v).trim(); let m;
    if (typeof v === 'string' && (m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})(?:\s.*)?$/.exec(s))) {
      const a = +m[1], b = +m[2], y = fixYear(+m[3]); const out = [];
      if (okDate(y, b, a)) out.push({ d: dn(y, b, a), c: a === b ? 'x' : 'dmy' });
      if (a !== b && okDate(y, a, b)) out.push({ d: dn(y, a, b), c: 'mdy' });
      return out;
    }
    const d = parseDate(v); return d == null ? [] : [{ d, c: 'x' }];
  }
  /** Bill period from two date cells, choosing the reading that makes sense:
   *  same style for both dates (d/m or m/d), "to" after "from" (swapped if typed the other way round), a sane length,
   *  and the closing date nearest to the anchor (bill issue date / end of the tracker month). */
  function pickPeriod(fv, tv, anchor, opt) {
    const o = opt || {}; const F = dateCands(fv), T = dateCands(tv);
    const one = (C) => { if (!C.length) return null; if (anchor == null || C.length === 1) return C[0]; return C.slice().sort((p, q) => Math.abs(p.d - anchor) - Math.abs(q.d - anchor))[0]; };
    if (!F.length || !T.length) { const f = one(F), t = one(T); return { from: f ? f.d : null, to: t ? t.d : null, swapped: false, mdy: (f && f.c === 'mdy') || (t && t.c === 'mdy') }; }
    const search = (FF, TT) => {
      let best = null; const all = [];
      for (const f of FF) for (const t of TT) {
        let a = f.d, b = t.d, sw = false; if (b < a) { if (f.yf || t.yf) continue; const x = a; a = b; b = x; sw = true; }
        const len = b - a; let sc = 0;
        if (len === 0 || len > (o.maxLen || 400)) sc += 5000;
        if (f.c !== 'x' && t.c !== 'x' && f.c !== t.c) sc += 400;          // one date d/m and the other m/d – unlikely
        if (sw) sc += 30;
        if (anchor != null) sc += Math.abs(b - anchor);
        sc += Math.abs(len - 30) * 0.5 + (len < 10 ? 20 : 0);              // bills are mostly ~30 days
        if (f.c === 'mdy' || t.c === 'mdy') sc += 8;                         // Indian d/m is the default
        sc += ((f.yf || 0) + (t.yf || 0)) * 60;
        if (sc < 5000) all.push({ from: a, to: b, sc });
        if (!best || sc < best.sc) best = { sc, from: a, to: b, swapped: sw, mdy: f.c === 'mdy' || t.c === 'mdy', yfix: !!(f.yf || t.yf) };
      }
      if (best) best.alts = all.filter((x) => x.from !== best.from || x.to !== best.to);
      return best;
    };
    let best = search(F, T);
    if (o.yfix && anchor != null && (!best || best.sc >= 5000 || Math.abs(best.to - anchor) > 200 || (best.swapped && best.to - best.from > 100))) { // year typed wrong (02-07-2027, 06-03-2024) – also try the anchor's year
      const ay = ymd(anchor).y;
      const fx = (C) => C.concat(...C.filter((c) => Math.abs(c.d - anchor) > 200).map((c) => { const a = ymd(c.d); return [ay, ay - 1].filter((y) => y !== a.y && okDate(y, a.m, a.d)).map((y) => ({ d: dn(y, a.m, a.d), c: c.c, yf: 1 })); }));
      const b2 = search(fx(F), fx(T)); if (b2 && (!best || b2.sc < best.sc)) best = b2;
    }
    return best || { from: null, to: null, swapped: false, mdy: false };
  }
  function parseBillMonth(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) { const a = ymd(jsDay(v)); return { y: a.y, m: a.m }; }
    const s = String(v).trim();
    let m;
    if ((m = /^([A-Za-z]{3,9})[-\/ ,']*(\d{2,4})$/.exec(s))) { const mo = MON[m[1].toLowerCase()]; return mo ? { y: fixYear(+m[2]), m: mo } : null; }
    if ((m = /^(\d{4})-?(\d{2})$/.exec(s))) return +m[2] >= 1 && +m[2] <= 12 ? { y: +m[1], m: +m[2] } : null;
    const d = parseDate(s); if (d != null) { const a = ymd(d); return { y: a.y, m: a.m }; }
    return null;
  }
  function expenseDates(v) {
    if (v == null) return null;
    const s = String(v); const out = []; let m;
    const re = /(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})|(\d{1,2})[-\/ ]([A-Za-z]{3})[-\/ ](\d{2,4})/g;
    while ((m = re.exec(s))) {
      let d = null;
      if (m[1]) d = okDate(+m[1], +m[2], +m[3]) ? dn(+m[1], +m[2], +m[3]) : null;
      else if (m[4]) d = okDate(+m[6], +m[5], +m[4]) ? dn(+m[6], +m[5], +m[4]) : null;
      else { const mo = MON[m[8].toLowerCase()]; const y = fixYear(+m[9]); d = mo && okDate(y, mo, +m[7]) ? dn(y, mo, +m[7]) : null; }
      if (d != null) out.push(d);
    }
    return out.length >= 2 ? { from: out[0], to: out[out.length - 1] } : null;
  }
  function expenseMonthCount(v) {
    if (v == null) return 0;
    const toks = String(v).toLowerCase().match(/[a-z]{3,9}/g) || [];
    return toks.filter((t) => MON[t]).length;
  }
  function num(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).replace(/[,₹\s]/g, '');
    if (!/^-?\d*\.?\d+$/.test(s)) return null;
    return parseFloat(s);
  }
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanCA = (v) => { if (v == null) return ''; let s = typeof v === 'number' ? String(Math.round(v)) : String(v).trim(); s = s.replace(/\.0+$/, '').replace(/\s+/g, ''); return s; };
  const caMatchKey = (s) => cleanCA(s).toUpperCase().replace(/^0+/, ''); // leading zeros ignored when matching store master

  // ---------- column mapping ----------
  const COLS = {
    ca: ['consumerid', 'consumerno', 'cano', 'consumernumber', 'accountno'],
    site: ['siteid'], branch: ['branchname'], master: ['masterid'], board: ['boardname'], state: ['state'],
    billMonth: ['billmonth'], billNo: ['billnumber'], issue: ['billissuedate'], due: ['billduedate'],
    prev: ['previousreadingdate'], cur: ['currentreadingdate'], expense: ['expenseperiod'], days: ['daysofbill'],
    kwh: ['kwhconsumptionunits'], kvah: ['kvahconsumptionunits'], billed: ['billedunits'],
    abdd: ['amountbeforeduedate'], curAmt: ['currentbillamount'], arrear: ['arrear'],
    uploaded: ['uploadedon'], pdf: ['pdflink'], flag: ['flag'], billType: ['billtype'], name: ['nameonbill'],
    energy: ['energycharges'], fixed: ['fixedcharges'], pf: ['powerfactorpenalty'], late: ['latefees'], lpsc: ['previouslpsc'],
    excess: ['excessdemandpenalty'], tod: ['todcharges'], usd: ['unpaidsecuritydeposit'], fuel: ['fuelsurcharge'], fppa: ['fppasurcharge'], duty: ['electricityduty'],
  };
  function mapHeaders(headers) {
    const idx = {}; const nh = headers.map(norm);
    for (const k in COLS) { for (const a of COLS[k]) { const i = nh.indexOf(a); if (i >= 0) { idx[k] = headers[i]; break; } } }
    return idx;
  }
  function pdfUrl(v) {
    if (!v) return null; const m = /"(https?:[^"]+)"/.exec(String(v)); if (m) return m[1];
    return /^https?:/.test(String(v)) ? String(v) : null;
  }

  /** rows: array of objects (header → value). Returns {bills, skipped, missingColumns, rowsRead} */
  function parseDump(rows) {
    const out = { bills: [], skipped: [], rowsRead: rows.length, missingColumns: [] };
    if (!rows.length) return out;
    const H = mapHeaders(Object.keys(rows[0]));
    ['ca', 'abdd', 'billMonth', 'prev', 'cur'].forEach((k) => { if (!H[k]) out.missingColumns.push(COLS[k][0]); });
    if (!H.ca) return out;
    const g = (r, k) => (H[k] ? r[H[k]] : null);
    rows.forEach((r, i) => {
      const ca = cleanCA(g(r, 'ca'));
      const site = g(r, 'site') ? String(g(r, 'site')).trim() : '';
      if (!ca) { out.skipped.push({ row: i + 2, site, reason: 'No Consumer ID' }); return; }
      const abdd = num(g(r, 'abdd')); const curAmt = num(g(r, 'curAmt'));
      if (!(abdd > 0) && !(curAmt > 0)) { out.skipped.push({ row: i + 2, ca, site, reason: abdd == null && !curAmt ? 'Blank amount (placeholder row)' : 'Zero / negative amount', amount: abdd }); return; }
      const bm = parseBillMonth(g(r, 'billMonth'));
      const flags = [];
      const dob = num(g(r, 'days')); const issue = parseDate(g(r, 'issue'));
      const anchor = issue != null ? issue : bm ? dn(bm.y, bm.m, 1) : null;
      const pp = pickPeriod(g(r, 'prev'), g(r, 'cur'), anchor);
      let from = pp.from, to = pp.to, src = 'reading';
      const valid = (a, b) => a != null && b != null && b > a && b - a <= 400;
      if (pp.swapped && valid(from, to)) flags.push('Reading dates were swapped in the dump');
      if (pp.mdy && valid(from, to)) flags.push('Reading dates were typed month-first (m/d)');
      // year typo, e.g. 16-Jun-20 → 16-Jun-26 on a bill issued Jul-26
      if (valid(from, to) && issue != null && ymd(to).y < ymd(issue).y - 1) {
        const yi = ymd(issue).y; const shift = (n, y) => { const a = ymd(n); return okDate(y, a.m, a.d) ? dn(y, a.m, a.d) : null; };
        for (const y of [yi, yi - 1]) {
          const t2 = shift(to, y), f2 = shift(from, y + (ymd(from).y - ymd(to).y));
          if (valid(f2, t2) && t2 <= issue + 5 && (!(dob > 0) || Math.abs(t2 - f2 - dob) <= 3)) { flags.push('Reading date year was wrong (' + ymd(to).y + ') – corrected to ' + y); from = f2; to = t2; break; }
        }
      }
      // closing reading after the bill was issued is impossible
      if (valid(from, to) && issue != null && to > issue + 5) {
        if (dob > 0 && from + Math.round(dob) <= issue + 5 && from + Math.round(dob) > from) { to = from + Math.round(dob); flags.push('Current Reading Date was after the bill date – used Previous Reading Date + Days of Bill'); }
        else if (issue - from >= 7 && issue - from <= 100) { to = issue; flags.push('Current Reading Date was after the bill date – period ended at the bill date'); }
        else { from = null; to = null; flags.push('Reading dates were after the bill date – ignored'); }
      }
      if (!valid(from, to)) {
        const e = expenseDates(g(r, 'expense'));
        if (e) { const a = ymd(e.to); if (a.d === dim(a.y, a.m)) e.to += 1; } // "01-08 to 31-08" is inclusive
        if (e && valid(e.from, e.to) && (issue == null || e.to <= issue + 3)) { from = e.from; to = e.to; src = 'expense'; }
        else if (to != null && dob > 0 && dob <= 400) { from = to - Math.round(dob); src = 'days'; }
        else if (bm) {
          let n = expenseMonthCount(g(r, 'expense')) >= 2 ? 2 : (dob >= 45 ? Math.max(1, Math.round(dob / 30.4)) : 1);
          n = Math.min(n, 12);
          const s = addMonths(bm.y, bm.m, -n); from = dn(s.y, s.m, 1); to = dn(bm.y, bm.m, 1); src = 'assumed';
          flags.push('Period assumed: ' + n + ' month(s) before bill month');
        } else { out.skipped.push({ row: i + 2, ca, site, reason: 'No bill period and no bill month' }); return; }
      }
      const billed = num(g(r, 'billed')), kwh = num(g(r, 'kwh')), kvah = num(g(r, 'kvah'));
      const units = billed > 0 ? billed : kwh > 0 ? kwh : kvah > 0 ? kvah : 0;
      out.bills.push({
        key: ca + '|' + iso(from) + '|' + iso(to) + '|' + (g(r, 'billNo') != null ? String(g(r, 'billNo')).replace(/\s+/g, '').toUpperCase() : ''),
        ca, site_id: site, branch_name: g(r, 'branch') ? String(g(r, 'branch')).trim() : '',
        board: g(r, 'board') || '', state: g(r, 'state') || '', bill_no: g(r, 'billNo') != null ? String(g(r, 'billNo')) : '',
        bill_month: bm ? ymKey(bm.y, bm.m) + '-01' : null, issue_date: iso(parseDate(g(r, 'issue'))),
        period_from: iso(from), period_to: iso(to), days: to - from, period_src: src,
        units, kwh, kvah, billed, abdd, current_amt: curAmt, arrear: num(g(r, 'arrear')),
        uploaded_on: iso(parseDate(g(r, 'uploaded'))), pdf_link: pdfUrl(g(r, 'pdf')),
        bill_flags: flags.join('; '), _row: i + 2,
        energy: num(g(r, 'energy')), fixed: num(g(r, 'fixed')), pf_penalty: num(g(r, 'pf')),
        late_fee: ((num(g(r, 'late')) || 0) + (num(g(r, 'lpsc')) || 0)) || null, excess_load: num(g(r, 'excess')), tod: num(g(r, 'tod')),
        asd: /additionalsecurity/i.test(String(g(r, 'flag') || '')) ? num(g(r, 'usd')) : null,
        fuel: ((num(g(r, 'fuel')) || 0) + (num(g(r, 'fppa')) || 0)) || null, duty: num(g(r, 'duty')),
      });
    });
    return out;
  }

  /** Same CA + same closing reading date more than once → treated as the same bill (duplicate / revised);
   *  the latest uploaded is kept, the others are listed for review. */
  function dedupe(bills) {
    const by = new Map(); const dups = [];
    const rank = (b) => [b.uploaded_on || '', b.issue_date || '', b._row || 0];
    const later = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < 3; i++) { if (x[i] > y[i]) return true; if (x[i] < y[i]) return false; } return false; };
    for (const b of bills) {
      const k = b.ca + '|' + b.period_to; const p = by.get(k);
      if (!p) { by.set(k, b); continue; }
      const keep = later(b, p) ? b : p, drop = keep === b ? p : b;
      by.set(k, keep); dups.push({ kept: keep, dropped: drop });
    }
    return { bills: [...by.values()], duplicates: dups };
  }

  /** Amount rules — "smart" (default) gives the cost of THIS bill's period only:
   *   1. Amount Before Due Date (ABDD) — same as RAW EB "Total Charges".
   *   2. If the bill carries old dues (Arrear column, or ABDD > 1.2 × Current Bill Amount) → Current Bill Amount.
   *      If Current Bill Amount itself already contains the arrear (CESC style) → Current − Arrear.
   *   3. ABDD blank / negative (credit balance) → Current Bill Amount.
   *  "abdd" / "current" force one column.  gross=true means the amount is for the bill's full printed period. */
  function billAmount(b, field) {
    const abdd = b.abdd, cur = b.current_amt, arr = b.arrear || 0;
    const R = (amt, note, gross) => ({ amt, note: note || '', gross: !!gross });
    const fmt = (v) => Math.round(v).toLocaleString('en-IN');
    if (field === 'current') { if (cur > 0) return R(cur, '', true); if (abdd > 0) return R(abdd, 'Current Bill Amount blank – used Amount Before Due Date'); return R(0, 'No amount'); }
    if (field === 'abdd') { if (abdd > 0) return R(abdd); if (cur > 0) return R(cur, 'Amount Before Due Date blank/negative – used Current Bill Amount', true); return R(0, 'No amount'); }
    const base = abdd > 0 ? abdd : 0;
    if (cur > 0 && arr > 0 && arr >= Math.max(100, 0.02 * Math.max(base, cur))) {
      // does Current already include the arrear? (Current ≈ ABDD, or ABDD blank and Current > Arrear)
      const curIncl = (base > 0 && Math.abs(cur - base) <= Math.max(50, 0.02 * base)) || (!base && cur > arr * 1.05);
      if (curIncl && cur - arr > 0) return R(cur - arr, 'Arrear ' + fmt(arr) + ' removed from Current Bill Amount', true);
      return R(cur, 'Arrear ' + fmt(arr) + ' left out – used Current Bill Amount', true);
    }
    if (cur > 0 && arr < 0 && Math.abs(arr) >= Math.max(100, 0.02 * cur)) return R(cur, 'Credit/advance ' + fmt(arr) + ' ignored – used Current Bill Amount', true);
    // ABDD far below the bill's own Current Bill Amount (₹3, "2026", units copied in, advance adjusted) → the bill's cost is Current Bill Amount
    if (base > 0 && cur > 1000 && base < cur * 0.5) return R(cur, 'Amount Before Due Date ' + fmt(base) + ' is far below Current Bill Amount – used Current Bill Amount', true);
    if (base > 0 && cur > 0 && base > cur * 1.2 + 1000) return R(cur, 'Amount Before Due Date ' + fmt(base) + ' looks like it holds old dues – used Current Bill Amount', true);
    if (base > 0) return R(base);
    if (cur > 0) return R(cur, abdd < 0 ? 'Credit balance (Amount Before Due Date ' + fmt(abdd) + ') – used Current Bill Amount' : 'Amount Before Due Date blank – used Current Bill Amount', true);
    return R(0, 'No amount');
  }

  function splitDays(from, to) { // [from, to)
    const parts = []; let s = from;
    while (s < to) { const a = ymd(s); const mEnd = dn(a.y, a.m, 1) + dim(a.y, a.m); const e = Math.min(mEnd, to); parts.push({ ym: ymKey(a.y, a.m), days: e - s }); s = e; }
    return parts;
  }

  /** Per CA, work out the period each bill really pays for:
   *  - re-bill that starts inside an earlier bill (e.g. BESCOM 10-Jun→10-Aug after 10-Jun→10-Jul was billed):
   *    its Amount Before Due Date is the net extra payable, so it is spread only over the days not already billed.
   *  - boards that bill "19-Apr→18-May, 19-May→…" leave a 1-day hole; the earlier bill is stretched by that day. */
  function effectivePeriods(bills, opt) {
    const eff = new Map(); const byCa = new Map();
    for (const b of bills) { const f = fromIso(b.period_from), t = fromIso(b.period_to); if (f == null || t == null || t <= f) continue; if (!byCa.has(b.ca)) byCa.set(b.ca, []); byCa.get(b.ca).push({ b, f, t }); }
    for (const list of byCa.values()) {
      list.sort((x, y) => x.f - y.f || x.t - y.t);
      let end = -Infinity; let prev = null;
      for (const x of list) {
        const e = { from: x.f, to: x.t, trimmed: 0, extended: 0, inside: false };
        if (prev && x.f === end + 1) { prev.to += 1; prev.extended = 1; end = prev.to; }
        if (opt.overlap !== 'none' && x.f < end) {
          if (x.t > end) { e.trimmed = end - x.f; e.from = end; }
          else e.inside = true; // completely inside an already-billed period → kept on its own dates, flagged
        }
        eff.set(x.b.key, e); prev = e; end = Math.max(end, e.to);
      }
    }
    return eff;
  }

  /** Returns {lines:[{key,ca,ym,amount,units,days,share,split}], perBill: Map key→{amt,note,parts,alloc,days,eff}} */
  function allocate(bills, opt) {
    opt = Object.assign({ mode: 'calendar', normalMin: 27, normalMax: 35, amountField: 'smart', overlap: 'trim' }, opt || {});
    const lines = []; const perBill = new Map(); const eff = effectivePeriods(bills, opt);
    // usual daily cost per CA (median of its bills) — used to repair a bill whose amount is clearly wrong
    const medDaily = new Map();
    if (opt.fixRate !== false) {
      const rs = new Map();
      for (const b of bills) { const e = eff.get(b.key); if (!e || e.to - e.from < 20) continue; const v = billAmount(b, opt.amountField).amt / (e.to - e.from); if (v > 0) { if (!rs.has(b.ca)) rs.set(b.ca, []); rs.get(b.ca).push(v); } }
      for (const [ca, a] of rs) if (a.length >= 3) { a.sort((x, y) => x - y); medDaily.set(ca, a[Math.floor(a.length / 2)]); }
    }
    for (const b of bills) {
      const e = eff.get(b.key); if (!e) continue; const from = e.from, to = e.to;
      const days = to - from; const ba = billAmount(b, opt.amountField); let amt = ba.amt, note = ba.note; const parts = splitDays(from, to);
      // repair only when BOTH look wrong: ₹/unit above the max AND cost per day > 2.5× this CA's usual (e.g. ₹54 L for 13,477 units)
      if (opt.fixRate !== false && b.units > 0 && medDaily.has(b.ca) && amt / b.units > (opt.rateMax || 25) && amt / days > 2.5 * medDaily.get(b.ca) && amt - medDaily.get(b.ca) * days > 20000) {
        const m = medDaily.get(b.ca); note = (note ? note + '; ' : '') + 'Amount ' + Math.round(amt).toLocaleString('en-IN') + ' (₹' + (amt / b.units).toFixed(0) + '/unit) looks wrong – used usual ₹' + Math.round(m).toLocaleString('en-IN') + '/day × ' + days + ' days'; amt = m * days;
      }
      if (e.trimmed > 0 && ba.gross) { const full = days + e.trimmed; amt = amt * days / full; note = (note ? note + '; ' : '') + 'Re-bill: only ' + days + ' of ' + full + ' days were not billed before – amount pro-rated'; }
      let alloc;
      if (opt.mode === 'tracker' && days >= opt.normalMin && days <= opt.normalMax) {
        let best = parts[0]; for (const p of parts) if (p.days > best.days) best = p;
        alloc = [{ ym: best.ym, days: best.days, share: 1 }];
      } else alloc = parts.map((p) => ({ ym: p.ym, days: p.days, share: p.days / days }));
      const split = alloc.length > 1; const uf = e.trimmed > 0 ? days / (days + e.trimmed) : 1;
      for (const p of alloc) lines.push({ key: b.key, ca: b.ca, ym: p.ym, amount: amt * p.share, units: (b.units || 0) * uf * p.share, days: p.days, share: p.share, split });
      perBill.set(b.key, { amt, note, parts, alloc, days, eff: e });
    }
    return { lines, perBill };
  }

  /** Validation checks. stores: Map caMatchKey → store row (optional) */
  function runChecks(bills, alloc, stores, opt) {
    opt = Object.assign({ rateMin: 3, rateMax: 25, jumpPct: 50 }, opt || {});
    const res = { control: {}, gaps: [], overlaps: [], rebills: [], longBills: [], shortBills: [], veryLong: [], assumed: [], amountNotes: [], rate: [], jumps: [], unmapped: [] };
    // control total
    let billTotal = 0; for (const v of alloc.perBill.values()) billTotal += v.amt;
    let allocTotal = 0; for (const l of alloc.lines) allocTotal += l.amount;
    res.control = { bills: bills.length, billTotal, allocTotal, diff: allocTotal - billTotal };
    // per CA continuity
    const byCa = new Map(); for (const b of bills) { if (!byCa.has(b.ca)) byCa.set(b.ca, []); byCa.get(b.ca).push(b); }
    for (const [ca, list] of byCa) {
      const L = list.map((b) => ({ b, e: alloc.perBill.get(b.key) && alloc.perBill.get(b.key).eff })).filter((x) => x.e);
      L.sort((x, y) => x.e.from - y.e.from || x.e.to - y.e.to);
      let end = null, last = null;
      for (const x of L) {
        if (end != null && x.e.from > end) res.gaps.push({ ca, prev: last, next: x.b, days: x.e.from - end, gapFrom: end, gapTo: x.e.from });
        if (end == null || x.e.to > end) { end = x.e.to; last = x.b; }
      }
    }
    for (const b of bills) {
      const pb = alloc.perBill.get(b.key); if (!pb) continue;
      if (pb.eff.trimmed > 0) res.rebills.push({ bill: b, days: pb.eff.trimmed });
      if (pb.eff.inside) res.overlaps.push({ bill: b });
      if (pb.days > 120) res.veryLong.push(b); else if (pb.days > 35) res.longBills.push(b);
      if (pb.days < 25) res.shortBills.push(b);
      if (b.period_src === 'assumed') res.assumed.push(b);
      if (pb.note) res.amountNotes.push({ bill: b, note: pb.note });
      if (b.units > 0 && pb.days >= 7) { const r = pb.amt / (b.units * (pb.eff.trimmed > 0 ? pb.days / (pb.days + pb.eff.trimmed) : 1)); if (r < opt.rateMin || r > opt.rateMax) res.rate.push({ bill: b, rate: r }); }
      if (stores && stores.size && !stores.has(caMatchKey(b.ca))) res.unmapped.push(b);
    }
    // month matrix per CA (coverage on calendar days)
    const cov = new Map(); // ca → ym → days covered
    for (const b of bills) { const pb = alloc.perBill.get(b.key); if (!pb) continue; let m = cov.get(b.ca); if (!m) cov.set(b.ca, (m = new Map())); for (const p of pb.parts) m.set(p.ym, (m.get(p.ym) || 0) + p.days); }
    res.coverage = cov;
    const amtBy = new Map(); for (const l of alloc.lines) { let m = amtBy.get(l.ca); if (!m) amtBy.set(l.ca, (m = new Map())); m.set(l.ym, (m.get(l.ym) || 0) + l.amount); }
    for (const [ca, m] of amtBy) {
      const keys = [...m.keys()].sort();
      for (let i = 1; i < keys.length; i++) {
        const a = m.get(keys[i - 1]), b = m.get(keys[i]); const [y, mo] = keys[i].split('-').map(Number); const [py, pm] = keys[i - 1].split('-').map(Number);
        const full = (cov.get(ca).get(keys[i]) || 0) >= dim(y, mo) - 1 && (cov.get(ca).get(keys[i - 1]) || 0) >= dim(py, pm) - 1;
        if (full && a > 5000 && Math.abs(b - a) / a * 100 > opt.jumpPct) res.jumps.push({ ca, from: keys[i - 1], to: keys[i], a, b, pct: (b - a) / a * 100 });
      }
    }
    return res;
  }

  // ======================= store × month layer =======================
  const SCOPES = ['Zepto', 'LL reimbursement', 'Information NA', 'Franchise', 'Power NA (on DG)'];
  function normScope(v) {
    const s = String(v || '').toLowerCase();
    if (!s.trim()) return 'Information NA';
    if (/fran|fofo|\bfr\b/.test(s)) return 'Franchise';
    if (/power|\bdg\b|on dg/.test(s)) return 'Power NA (on DG)';
    if (/^ll|landlord|reimb|\bll\b/.test(s)) return 'LL reimbursement';
    if (/zepto|inhouse|in-house|company/.test(s)) return 'Zepto';
    if (/info|na\b|n\/a/.test(s)) return 'Information NA';
    return 'Information NA';
  }
  function normStatus(v) {
    const s = String(v || '').toLowerCase();
    if (/dark/.test(s)) return 'Dark Mode';
    if (/temp/.test(s)) return 'Temp Closed';
    if (/closed|relocat|dropped/.test(s)) return 'Perm. Closed';
    if (/upcoming|to be live|not launched/.test(s)) return 'Upcoming';
    if (/live|active|running|launched/.test(s)) return 'Live';
    return s ? v : 'Live';
  }
  const looksCode = (s) => /^[A-Za-z0-9]+_[A-Za-z0-9_]+$/.test(s || '');
  const nameFromBill = (b) => [b.branch_name, b.site_id].find((x) => x && !looksCode(x)) || b.site_id || b.branch_name || b.ca;
  const monthBounds = (ym) => { const [y, m] = ym.split('-').map(Number); const a = dn(y, m, 1); return { a, b: a + dim(y, m), d: dim(y, m) }; };

  /** Build one record per store per month.
   *  ctx: { bills (deduped, incl. manual bills), alloc (from allocate), stores: [store rows], meters: Map caKey→store_code,
   *         manual: [entries], months: [ym], settings }
   *  record: status (Live / Upcoming / Closed / Dark Mode / Temp Closed / Not in master), scope, liveDays, covered,
   *          actual, units (day-wise), received, recUnits, nBills (bills whose main month is this), charges,
   *          provision, fr, final, billStatus, billKeys (bills touching the month) */
  function buildStoreMonths(ctx) {
    const st = Object.assign({ newStoreAdd: 30000, frProrate: true }, ctx.settings || {});
    const stores = new Map();
    for (const r of ctx.stores || []) stores.set(r.store_code, Object.assign({}, r, { unmapped: false }));
    const storeOfBill = new Map(); const perStore = new Map();
    const P = (sc) => { let x = perStore.get(sc); if (!x) perStore.set(sc, (x = { act: new Map(), cov: new Map(), rec: new Map(), touch: new Map(), first: null })); return x; };
    for (const b of ctx.bills) {
      let sc = b.store_code || (ctx.meters && ctx.meters.get(caMatchKey(b.ca)));
      if (!sc || !stores.has(sc)) { if (b.store_code && !stores.has(b.store_code)) sc = b.store_code; else sc = 'CA:' + b.ca; if (!stores.has(sc)) stores.set(sc, { store_code: sc, store_name: nameFromBill(b), region: '', city: b.state || '', status: 'Not in store master', eb_scope: '', store_type: '', unmapped: true, cas: [b.ca], board: b.board }); }
      storeOfBill.set(b.key, sc);
    }
    let dataStart = Infinity;
    for (const b of ctx.bills) {
      const pb = ctx.alloc.perBill.get(b.key); if (!pb) continue; const sc = storeOfBill.get(b.key); const X = P(sc);
      if (b.source !== 'manual' && b.bill_month) { const bm = fromIso(b.bill_month); if (bm != null) { const a = ymd(bm); const p0 = addMonths(a.y, a.m, -1); dataStart = Math.min(dataStart, dn(p0.y, p0.m, 1)); } }
      X.first = X.first == null ? pb.eff.from : Math.min(X.first, pb.eff.from);
      // coverage per CA (calendar days), store coverage = max over its meters
      for (const p of pb.parts) { let m = X.cov.get(b.ca); if (!m) X.cov.set(b.ca, (m = new Map())); m.set(p.ym, (m.get(p.ym) || 0) + p.days); let t = X.touch.get(p.ym); if (!t) X.touch.set(p.ym, (t = [])); t.push(b.key); }
      // received: whole bill to its main month (most days)
      let best = pb.parts[0]; for (const p of pb.parts) if (p.days > best.days) best = p;
      let r = X.rec.get(best.ym); if (!r) X.rec.set(best.ym, (r = { amount: 0, units: 0, n: 0, asd: 0, arrear: 0, pf: 0, late: 0, excess: 0, tod: 0, keys: [] }));
      r.amount += pb.amt; r.units += (b.units || 0); r.n++; r.keys.push(b.key);
      r.asd += b.asd || 0; r.arrear += Math.max(0, b.arrear || 0); r.pf += b.pf_penalty || 0; r.late += b.late_fee || 0; r.excess += b.excess_load || 0; r.tod += b.tod || 0;
    }
    for (const l of ctx.alloc.lines) { const sc = storeOfBill.get(l.key); if (!sc) continue; const X = P(sc); const a = X.act.get(l.ym) || { amount: 0, units: 0 }; a.amount += l.amount; a.units += l.units; X.act.set(l.ym, a); }
    const fr = new Map(), pna = new Set();
    for (const e of ctx.manual || []) {
      const ym = e.month ? String(e.month).slice(0, 7) : null; if (!ym) continue;
      if (e.entry_type === 'fr') fr.set(e.store_code + '|' + ym, (fr.get(e.store_code + '|' + ym) || 0) + (+e.amount || 0));
      if (e.entry_type === 'power_na') pna.add(e.store_code + '|' + ym);
    }
    const today = Math.floor(Date.now() / DAY); const thisMonth = ymOf(today);
    const recs = [];
    for (const [sc, s] of stores) {
      const X = perStore.get(sc) || { act: new Map(), cov: new Map(), rec: new Map(), touch: new Map(), first: null };
      const cur = s.unmapped ? 'Not in store master' : normStatus(s.status);
      const launch = fromIso(s.launch_date), closed = fromIso(s.closed_date), since = fromIso(s.status_since);
      let lastBill = null; for (const m of X.cov.values()) for (const ym of m.keys()) if (!lastBill || ym > lastBill) lastBill = ym;
      let start = launch != null ? launch : X.first != null ? X.first : (cur === 'Live' ? dn(+thisMonth.slice(0, 4), +thisMonth.slice(5), 1) : null);
      if (cur === 'Upcoming' && launch == null) start = null;
      let end = closed != null ? closed : Infinity;
      if (cur === 'Perm. Closed' && closed == null) end = lastBill ? monthBounds(lastBill).b : start;
      const scopeBase = normScope(s.eb_scope);
      for (const ym of ctx.months) {
        const { a, b, d } = monthBounds(ym);
        const liveDays = start == null || end == null ? 0 : Math.max(0, Math.min(b, end) - Math.max(a, start));
        let status;
        if (s.unmapped) status = 'Not in store master';
        else if (liveDays > 0) status = (cur === 'Dark Mode' || cur === 'Temp Closed') && (since == null || since < b) ? cur : 'Live';
        else status = start == null || a < start ? (start == null && cur !== 'Upcoming' ? 'Closed' : 'Upcoming') : 'Closed';
        let covered = 0; for (const m of X.cov.values()) covered = Math.max(covered, m.get(ym) || 0);
        const ac = X.act.get(ym) || { amount: 0, units: 0 }; const rc = X.rec.get(ym);
        const scope = pna.has(sc + '|' + ym) ? 'Power NA (on DG)' : scopeBase;
        const rec = { sc, ym, dim: d, status, scope, liveDays, covered: Math.min(covered, d), actual: ac.amount, units: ac.units,
          received: rc ? rc.amount : 0, recUnits: rc ? rc.units : 0, nBills: rc ? rc.n : 0, recKeys: rc ? rc.keys : [],
          asd: rc ? rc.asd : 0, arrear: rc ? rc.arrear : 0, pf: rc ? rc.pf : 0, late: rc ? rc.late : 0, excess: rc ? rc.excess : 0, tod: rc ? rc.tod : 0,
          billKeys: X.touch.get(ym) || [], provision: 0, fr: 0, final: 0, billStatus: '', launchMonth: launch != null && launch >= a && launch < b };
        if (status === 'Live') {
          if (scope === 'Franchise') rec.billStatus = 'Franchise';
          else if (scope === 'Power NA (on DG)') rec.billStatus = 'Power NA (on DG)';
          else if (rec.covered >= liveDays - 1) rec.billStatus = 'Bill received';
          else if (rec.covered > 0) rec.billStatus = 'Short period bill';
          else if ((X.first == null || X.first >= b) && launch != null && launch >= dataStart) rec.billStatus = 'First bill not received';
          else rec.billStatus = 'Bill not received';
        }
        recs.push(rec);
      }
    }
    // city / region / overall average of full-month actual bills (Zepto + LL stores, live whole month, bill fully received)
    const avgScopes = new Set(st.provisionScopes || ['Zepto', 'LL reimbursement', 'Information NA']);
    const avg = new Map(); const add = (k, v) => { const x = avg.get(k) || [0, 0]; x[0] += v; x[1]++; avg.set(k, x); };
    for (const r of recs) {
      if (r.status !== 'Live' || r.liveDays < r.dim || r.billStatus !== 'Bill received' || !(r.actual > 0)) continue;
      if (!avgScopes.has(r.scope)) continue;
      const s = stores.get(r.sc); add(r.ym + '|c|' + (s.city || ''), r.actual); add(r.ym + '|r|' + (s.region || ''), r.actual); add(r.ym + '|all', r.actual);
    }
    // average for the month; if that month has no complete bills yet (latest month), use the most recent earlier month that has
    const prevYm = (ym) => { const [y, m] = ym.split('-').map(Number); const p = addMonths(y, m, -1); return ymKey(p.y, p.m); };
    const avgFor = (ym, s) => {
      for (const k of ['|c|' + (s.city || ''), '|r|' + (s.region || ''), '|all']) {
        let m = ym;
        for (let i = 0; i < 4; i++, m = prevYm(m)) { const x = avg.get(m + k); if (x && x[1] >= (k === '|all' ? 1 : 2)) return { v: x[0] / x[1], basis: (k.startsWith('|c|') ? 'city avg ' : k.startsWith('|r|') ? 'region avg ' : 'all-India avg ') + monthLabel(m), n: x[1] }; }
      }
      return { v: 0, basis: 'no average available', n: 0 };
    };
    const provScopes = new Set(st.provisionScopes || ['Zepto', 'LL reimbursement', 'Information NA']);
    for (const r of recs) {
      const s = stores.get(r.sc);
      if (r.status === 'Live' && provScopes.has(r.scope)) {
        const missing = Math.max(0, r.liveDays - r.covered);
        if (missing > 0) { const a = avgFor(r.ym, s); r.avgBasis = a.basis; r.avgMonth = a.v; r.provision = a.v / r.dim * missing; r.missingDays = missing;
          if (r.launchMonth && r.billStatus === 'First bill not received') r.provision += st.newStoreAdd || 0; }
      }
      if (r.status === 'Live' && r.scope === 'Franchise' && !(r.actual > 0)) {
        const m = fr.get(r.sc + '|' + r.ym); r.fr = m != null ? m : (+s.fr_amount || 0) * (st.frProrate ? r.liveDays / r.dim : 1);
      }
      r.final = r.actual + r.provision + r.fr;
    }
    return { recs, stores, storeOfBill, avg, dataStart };
  }

  // ======================= RAW EB (tracker) reconciliation =======================
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  /** aoa = sheet as array of arrays (RAW EB wide sheet: store columns, then one block per month "<Month> Status" …). */
  // RAW EB bill dates: a bill in the "May" block normally closes around 1-Jun, so dates typed m/d or d/m are read the way that fits.
  function rawPeriod(fv, tv, ym) {
    const [y, m] = ym.split('-').map(Number); const n = addMonths(y, m, 1);
    const p = pickPeriod(fv, tv, dn(n.y, n.m, 1), { maxLen: 400, yfix: true });
    return { from: iso(p.from), to: iso(p.to), swapped: !!p.swapped, mdy: !!p.mdy, alts: (p.alts || []).map((x) => [iso(x.from), iso(x.to)]) };
  }
  function parseRawEB(aoa, refYm) {
    let hi = -1;
    for (let i = 0; i < Math.min(20, aoa.length); i++) { const h = (aoa[i] || []).map(norm); if (h.includes('consumerno') || h.includes('consumernumber')) { hi = i; break; } }
    if (hi < 0) return { error: 'Could not find a “Consumer No.” column', rows: [] };
    const head = aoa[hi].map((x) => (x == null ? '' : String(x).trim())); const nh = head.map(norm);
    const col = (names, from, to) => { for (let i = from || 0; i < (to || nh.length); i++) if (names.includes(nh[i])) return i; return -1; };
    const B = { ca: col(['consumerno', 'consumernumber']), store: col(['storename']), code: col(['storecode']), city: col(['city']), region: col(['region']) };
    const blocks = [];
    nh.forEach((h, i) => { const m = /^([a-z]+)status$/.exec(h); if (m && MONTHS.includes(m[1])) blocks.push({ m: MONTHS.indexOf(m[1]) + 1, name: m[1], start: i }); });
    if (!blocks.length) return { error: 'No month blocks (“<Month> Status” columns) found', rows: [] };
    blocks.forEach((b, k) => { b.end = k + 1 < blocks.length ? blocks[k + 1].start : nh.length; });
    // years: last block = most recent occurrence of that month not after refYm, earlier blocks walk back
    let [ry, rm] = (refYm || ymOf(Math.floor(Date.now() / DAY))).split('-').map(Number);
    let y = blocks[blocks.length - 1].m <= rm ? ry : ry - 1;
    for (let k = blocks.length - 1; k >= 0; k--) { if (k < blocks.length - 1 && blocks[k].m >= blocks[k + 1].m) y--; blocks[k].ym = ymKey(y, blocks[k].m); }
    for (const b of blocks) {
      const c = (n) => col(n, b.start, b.end);
      b.c = { from: c(['billdatefrom']), to: c(['billdateto']), total: c(['totalcharges']), kwh: c(['kwhunitconsumption']), kvah: c(['kvahunitconsumption']),
        au: c([b.name + 'actualunits']), aa: c([b.name + 'actualamount']), link: c(['invoicelink']), st: c(['billstatus']), scope: c(['ebscope']), rem: c([b.name + 'remarks']) };
    }
    const rows = [];
    for (let i = hi + 1; i < aoa.length; i++) {
      const r = aoa[i] || []; const ca = cleanCA(r[B.ca]); if (!ca || ca.length < 3) continue;
      const g = (j) => (j >= 0 ? r[j] : null);
      for (const b of blocks) {
        const total = num(g(b.c.total)), st = g(b.c.st) ? String(g(b.c.st)).trim() : '';
        if (!st && total == null) continue;
        rows.push({ ca, caKey: caMatchKey(ca), store: g(B.store) || '', code: g(B.code) || '', city: g(B.city) || '', region: g(B.region) || '', ym: b.ym,
          ...rawPeriod(g(b.c.from), g(b.c.to), b.ym), total, kwh: num(g(b.c.kwh)), kvah: num(g(b.c.kvah)),
          actUnits: num(g(b.c.au)), actAmt: num(g(b.c.aa)), link: g(b.c.link) || '', status: st, scope: g(b.c.scope) || '', remarks: g(b.c.rem) || '' });
      }
    }
    return { rows, months: blocks.map((b) => b.ym) };
  }

  /** Compare RAW EB bills with the dump, bill by bill. */
  function reconcileRaw(raw, bills, alloc) {
    const byCa = new Map(); const main = new Map(); const covers = new Map();
    for (const b of bills) {
      if (b.source === 'manual') continue; const pb = alloc.perBill.get(b.key); if (!pb) continue;
      let best = pb.parts[0]; for (const p of pb.parts) if (p.days > best.days) best = p; main.set(b.key, best.ym);
      covers.set(b.key, new Set(pb.parts.filter((p) => p.days >= 10).map((p) => p.ym)));
      const k = caMatchKey(b.ca); if (!byCa.has(k)) byCa.set(k, []); byCa.get(k).push(b);
    }
    const dumpYms = new Set(main.values()); const rawCa = new Set(raw.rows.map((r) => r.caKey));
    const near = (a, b, t) => a != null && b != null && Math.abs(a - b) <= t;
    const out = []; const used = new Set();
    for (const r of raw.rows) {
      const received = /received/i.test(r.status) && !/not/i.test(r.status) || (r.total > 0 && !r.status);
      const cand = byCa.get(r.caKey) || [];
      let inMonth = cand.filter((b) => main.get(b.key) === r.ym);
      if (!inMonth.length) inMonth = cand.filter((b) => covers.get(b.key) && covers.get(b.key).has(r.ym)); // bi-monthly / long bill spanning this month
      let bill = null, how = '';
      if (r.from && r.to) {
        const near = (f, t) => cand.find((b) => Math.abs(fromIso(b.period_from) - fromIso(f)) <= 1 && Math.abs(fromIso(b.period_to) - fromIso(t)) <= 1);
        bill = near(r.from, r.to);
        // the same dates read the other way (d/m vs m/d) match a dump bill → that reading was the right one
        if (!bill) for (const [f, t] of r.alts || []) { const b = near(f, t); if (b) { bill = b; r.from = f; r.to = t; break; } }
        if (bill) how = 'dates';
      }
      if (!bill && inMonth.length) { bill = inMonth.slice().sort((a, b) => Math.abs((a.abdd || 0) - (r.total || 0)) - Math.abs((b.abdd || 0) - (r.total || 0)))[0]; how = 'month'; }
      if (!bill && r.total > 0) { bill = cand.find((b) => near(b.abdd, r.total, 2) || near(b.current_amt, r.total, 2)); if (bill) how = 'amount'; }
      let result;
      if (!received) {
        if (bill && how !== 'amount') result = 'Dump has a bill, RAW EB says: ' + (r.status || 'blank');
        else continue; // not received in RAW EB and nothing in dump → nothing to compare
      } else if (!cand.length) result = 'CA not in dump';
      else if (!bill) result = dumpYms.has(r.ym) ? 'No bill in dump for this month' : 'Month not covered by this dump';
      else {
        const amtA = near(bill.abdd, r.total, 2), amtC = near(bill.current_amt, r.total, 2);
        const datesOk = r.from && r.to ? Math.abs(fromIso(bill.period_from) - fromIso(r.from)) <= 1 && Math.abs(fromIso(bill.period_to) - fromIso(r.to)) <= 1 : null;
        if (how === 'amount') result = 'Amount matches a bill of another month';
        else if (amtA && datesOk !== false) result = 'Match';
        else if (amtC && datesOk !== false) result = 'Match (RAW EB took Current Bill Amount)';
        else if ((amtA || amtC) && datesOk === false) result = 'Amount matches, bill dates differ';
        else if (r.total == null || r.total === 0) result = 'RAW EB amount blank';
        else { const ref = bill.abdd > 0 ? bill.abdd : bill.current_amt || 0; const pct = ref ? Math.abs(r.total - ref) / ref * 100 : 100;
          result = pct <= 2 ? 'Small difference (≤2%)' : (bill.arrear || 0) > 100 && pct > 2 ? 'Amount differs (bill has arrears)' : 'Amount differs'; }
      }
      let unitsOk = null;
      if (bill && (r.kwh != null || r.kvah != null)) { const tu = [r.kwh, r.kvah].filter((x) => x != null && x !== 0); const du = [bill.units, bill.kwh, bill.kvah, bill.billed].filter((x) => x != null); unitsOk = !tu.length || tu.some((t) => du.some((d) => Math.abs(d - t) <= 1)) || tu.some((t) => Math.abs((bill.units || 0) - t) <= 1); }
      if (bill) used.add(bill.key + '|' + r.ym);
      out.push({ r, bill, result, unitsOk, diff: bill && r.total != null ? r.total - (bill.abdd || 0) : null });
    }
    // dump bills RAW EB doesn't have
    const rawKeys = new Set(raw.rows.map((r) => r.caKey + '|' + r.ym)); const rawMonths = new Set(raw.months);
    const dumpOnly = [];
    for (const b of bills) {
      if (b.source === 'manual') continue; const ym = main.get(b.key); if (!ym || !rawMonths.has(ym)) continue;
      const k = caMatchKey(b.ca);
      if (!rawCa.has(k)) dumpOnly.push({ bill: b, ym, why: 'CA not in RAW EB' });
      else if (!rawKeys.has(k + '|' + ym) && !used.has(b.key + '|' + ym)) dumpOnly.push({ bill: b, ym, why: 'No RAW EB entry for this month' });
    }
    // per month summary
    const sum = new Map();
    for (const x of out) { const m = sum.get(x.r.ym) || { ym: x.r.ym, n: 0, cats: {}, rawTotal: 0, dumpTotal: 0, unitsBad: 0 }; m.n++; m.cats[x.result] = (m.cats[x.result] || 0) + 1; if (x.bill && x.r.total) { m.rawTotal += x.r.total; m.dumpTotal += x.bill.abdd || 0; } if (x.unitsOk === false) m.unitsBad++; sum.set(x.r.ym, m); }
    for (const d of dumpOnly) { const m = sum.get(d.ym) || { ym: d.ym, n: 0, cats: {}, rawTotal: 0, dumpTotal: 0, unitsBad: 0 }; m.dumpOnly = (m.dumpOnly || 0) + 1; sum.set(d.ym, m); }
    return { rows: out, dumpOnly, summary: [...sum.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1)) };
  }

  const api = { parseRawEB, reconcileRaw, buildStoreMonths, normScope, normStatus, nameFromBill, SCOPES, monthBounds, parseDump, dedupe, allocate, runChecks, billAmount, splitDays, parseDate, pickPeriod, dateCands, parseBillMonth, expenseDates, num, cleanCA, caMatchKey, iso, fromIso, fmtDate, ymKey, ymOf, dim, monthLabel, mapHeaders, norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.EBEngine = api;
})(typeof self !== 'undefined' ? self : this);
