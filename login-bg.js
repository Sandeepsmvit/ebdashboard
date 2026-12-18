/* Sign-in background: a thunderstorm over the store grid of India.
   Store cities sit at their real latitude / longitude, wired like a power grid; lightning strikes a city every few seconds,
   the sky flashes, current runs out along the wires and the meter counter rolls up. window.ebStrike(x, y) strikes any point. */
(function () {
  'use strict';
  const CITIES = [
    ['Delhi', 28.61, 77.21], ['Gurugram', 28.46, 77.03], ['Noida', 28.54, 77.39], ['Ghaziabad', 28.67, 77.45], ['Faridabad', 28.41, 77.32], ['Meerut', 28.98, 77.71],
    ['Chandigarh', 30.73, 76.78], ['Ludhiana', 30.90, 75.86], ['Amritsar', 31.63, 74.87], ['Dehradun', 30.32, 78.03], ['Jaipur', 26.91, 75.79], ['Udaipur', 24.58, 73.71],
    ['Agra', 27.18, 78.01], ['Lucknow', 26.85, 80.95], ['Kanpur', 26.45, 80.33], ['Prayagraj', 25.43, 81.85], ['Varanasi', 25.32, 82.97], ['Patna', 25.59, 85.14],
    ['Ranchi', 23.34, 85.31], ['Kolkata', 22.57, 88.36], ['Siliguri', 26.73, 88.40], ['Guwahati', 26.14, 91.74], ['Bhubaneswar', 20.30, 85.82], ['Raipur', 21.25, 81.63],
    ['Ahmedabad', 23.02, 72.57], ['Vadodara', 22.31, 73.18], ['Surat', 21.17, 72.83], ['Indore', 22.72, 75.86], ['Bhopal', 23.26, 77.41], ['Nagpur', 21.15, 79.09],
    ['Mumbai', 19.08, 72.88], ['Thane', 19.22, 72.98], ['Navi Mumbai', 19.03, 73.03], ['Pune', 18.52, 73.86], ['Nashik', 20.00, 73.79], ['Goa', 15.49, 73.83],
    ['Hyderabad', 17.39, 78.49], ['Vijayawada', 16.51, 80.65], ['Visakhapatnam', 17.69, 83.22], ['Bengaluru', 12.97, 77.59], ['Mysuru', 12.30, 76.64], ['Mangaluru', 12.91, 74.86],
    ['Chennai', 13.08, 80.27], ['Puducherry', 11.94, 79.81], ['Coimbatore', 11.02, 76.96], ['Tiruchirappalli', 10.79, 78.70], ['Madurai', 9.93, 78.12], ['Kochi', 9.93, 76.27],
    ['Thiruvananthapuram', 8.52, 76.94],
  ];
  const BIG = new Set(['Delhi', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Chennai', 'Pune', 'Kolkata', 'Ahmedabad']);
  const LEFT = new Set(['Bengaluru', 'Mumbai', 'Ahmedabad']);
  const canvas = document.getElementById('gridCanvas'); if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, DPR = 1, nodes = [], edges = [], pulses = [], bolts = [], clouds = [], base = null, raf = 0, last = 0, nextStrike = 0, flash = 0;
  let meter = 18012;

  function layout() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * DPR; canvas.height = H * DPR;
    const wide = W > 900; const form = document.querySelector('.lg-form'); const leftW = wide && form ? form.getBoundingClientRect().left : W;
    let boxH = H * (wide ? 0.78 : 0.86), boxW = boxH * 0.92;
    if (wide && boxW > leftW - 330) { boxW = Math.max(320, leftW - 330); boxH = boxW / 0.92; }
    const ox = wide ? leftW - boxW + 10 : (W - boxW) / 2, oy = (H - boxH) / 2 + H * 0.04;
    nodes = CITIES.map(([n, lat, lon]) => ({ n, x: ox + (lon - 68) / 29.5 * boxW, y: oy + (37 - lat) / 31 * boxH, big: BIG.has(n), hit: 0 }));
    const seen = new Set(); edges = [];
    nodes.forEach((a, i) => nodes.map((b, j) => ({ j, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter((o) => o.j !== i).sort((p, q) => p.d - q.d).slice(0, 3).forEach(({ j, d }) => {
      const k = i < j ? i + '-' + j : j + '-' + i; if (seen.has(k) || d > boxW * 0.32) return; seen.add(k); edges.push({ a: nodes[i], b: nodes[j], d });
    }));
    base = document.createElement('canvas'); base.width = canvas.width; base.height = canvas.height;
    const b = base.getContext('2d'); b.scale(DPR, DPR);
    b.strokeStyle = 'rgba(214,190,255,.14)'; b.lineWidth = 1;
    edges.forEach((e) => { b.beginPath(); b.moveTo(e.a.x, e.a.y); b.lineTo(e.b.x, e.b.y); b.stroke(); });
    nodes.forEach((n) => { b.fillStyle = n.big ? 'rgba(255,255,255,.95)' : 'rgba(230,215,255,.6)'; b.beginPath(); b.arc(n.x, n.y, n.big ? 2.6 : 1.7, 0, 6.29); b.fill(); });
    b.font = '500 11px Plex, system-ui, sans-serif'; b.fillStyle = 'rgba(235,225,255,.55)';
    nodes.filter((n) => n.big).forEach((n) => { b.textAlign = LEFT.has(n.n) ? 'right' : 'left'; b.fillText(n.n, n.x + (LEFT.has(n.n) ? -7 : 7), n.y + 4); });
    clouds = Array.from({ length: 7 }, () => ({ x: Math.random() * W, y: H * (0.02 + Math.random() * 0.16), r: 160 + Math.random() * 220, v: 4 + Math.random() * 8, a: 0.16 + Math.random() * 0.14 }));
    pulses = []; bolts = [];
  }

  // ---- lightning: midpoint displacement with forks ----
  function boltPath(x0, y0, x1, y1, rough, depth, out, width) {
    if (depth === 0) { out.push({ x0, y0, x1, y1, w: width }); return; }
    const mx = (x0 + x1) / 2 + (Math.random() - 0.5) * rough, my = (y0 + y1) / 2 + (Math.random() - 0.5) * rough * 0.35;
    boltPath(x0, y0, mx, my, rough / 2, depth - 1, out, width);
    boltPath(mx, my, x1, y1, rough / 2, depth - 1, out, width);
    if (depth > 3 && width > 1 && Math.random() < 0.35) {
      const ang = Math.atan2(y1 - y0, x1 - x0) + (Math.random() - 0.5) * 1.4, len = Math.hypot(x1 - x0, y1 - y0) * (0.4 + Math.random() * 0.4);
      boltPath(mx, my, mx + Math.cos(ang) * len, my + Math.sin(ang) * len, rough / 2, depth - 2, out, width * 0.5);
    }
  }
  function strike(tx, ty, node) {
    const sx = tx + (Math.random() - 0.5) * 260, sy = -20; const segs = [];
    boltPath(sx, sy, tx, ty, Math.max(120, (ty - sy) * 0.35), 8, segs, 2.6);
    bolts.push({ segs, t: 0 });
    flash = Math.min(1, flash + 0.85);
    if (node) {
      node.hit = 1;
      edges.filter((e) => e.a === node || e.b === node).forEach((e) => pulses.push({ e, p: 0, dir: e.a === node ? 1 : -1, v: 0.9 + Math.random() * 0.6 }));
    }
    meter += 7 + Math.floor(Math.random() * 60); paintMeter();
  }
  window.ebStrike = (x, y) => { if (!reduce && W && raf > 0) strike(x, y, null); };
  function paintMeter() {
    const el = document.getElementById('drums'); if (!el) return;
    const s = String(meter % 1e6).padStart(6, '0'); const sp = el.children;
    for (let i = 0; i < 6; i++) { if (sp[i] && sp[i].textContent !== s[i]) { sp[i].textContent = s[i]; sp[i].classList.remove('roll'); void sp[i].offsetWidth; sp[i].classList.add('roll'); } }
  }

  function frame(t) {
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    if (t > nextStrike) {
      const n = nodes[(Math.random() * nodes.length) | 0]; strike(n.x, n.y, n);
      if (Math.random() < 0.25) setTimeout(() => { const m = nodes[(Math.random() * nodes.length) | 0]; if (raf > 0) strike(m.x, m.y, m); }, 140);
      nextStrike = t + 2200 + Math.random() * 2600;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.scale(DPR, DPR);
    clouds.forEach((c) => { c.x += c.v * dt; if (c.x - c.r > W) c.x = -c.r; const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r); const a = c.a + flash * 0.25; g.addColorStop(0, 'rgba(120,80,190,' + a + ')'); g.addColorStop(1, 'rgba(60,20,110,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, 6.29); ctx.fill(); });
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(base, 0, 0); ctx.scale(DPR, DPR);
    nodes.forEach((n) => { if (n.hit <= 0) return; n.hit = Math.max(0, n.hit - dt * 0.7); const r = 10 + (1 - n.hit) * 46; ctx.strokeStyle = 'rgba(255,214,120,' + n.hit * 0.8 + ')'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.29); ctx.stroke(); const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, 22); g.addColorStop(0, 'rgba(255,230,160,' + n.hit + ')'); g.addColorStop(1, 'rgba(255,182,39,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, 22, 0, 6.29); ctx.fill(); });
    for (let i = pulses.length - 1; i >= 0; i--) {
      const s = pulses[i]; s.p += s.v * dt * (120 / Math.max(40, s.e.d)); if (s.p >= 1) { pulses.splice(i, 1); continue; }
      const f = s.dir > 0 ? s.p : 1 - s.p, f2 = Math.max(0, Math.min(1, f - 0.18 * s.dir));
      const x = s.e.a.x + (s.e.b.x - s.e.a.x) * f, y = s.e.a.y + (s.e.b.y - s.e.a.y) * f, x2 = s.e.a.x + (s.e.b.x - s.e.a.x) * f2, y2 = s.e.a.y + (s.e.b.y - s.e.a.y) * f2;
      const lg = ctx.createLinearGradient(x2, y2, x, y); lg.addColorStop(0, 'rgba(255,182,39,0)'); lg.addColorStop(1, 'rgba(255,214,120,.95)');
      ctx.strokeStyle = lg; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x, y); ctx.stroke();
    }
    for (let i = bolts.length - 1; i >= 0; i--) {
      const bo = bolts[i]; bo.t += dt; if (bo.t > 0.55) { bolts.splice(i, 1); continue; }
      const a = bo.t < 0.06 ? 1 : bo.t < 0.12 ? 0.35 : bo.t < 0.2 ? 0.95 : Math.max(0, 1 - (bo.t - 0.2) / 0.35);
      ctx.lineCap = 'round'; ctx.shadowColor = 'rgba(190,150,255,.9)'; ctx.shadowBlur = 18;
      for (const [k, col] of [[6, 'rgba(170,130,255,' + a * 0.35 + ')'], [1, 'rgba(255,255,255,' + a + ')']]) {
        ctx.strokeStyle = col;
        for (const sg of bo.segs) { ctx.lineWidth = sg.w * k * 0.6 + (k === 1 ? 0.6 : 0); ctx.beginPath(); ctx.moveTo(sg.x0, sg.y0); ctx.lineTo(sg.x1, sg.y1); ctx.stroke(); }
      }
      ctx.shadowBlur = 0;
    }
    if (flash > 0.01) { ctx.fillStyle = 'rgba(205,185,255,' + flash * 0.22 + ')'; ctx.fillRect(0, 0, W, H); flash *= Math.pow(0.02, dt); }
    raf = requestAnimationFrame(frame);
  }
  function drawStill() {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(base, 0, 0); ctx.scale(DPR, DPR);
    const n = nodes.find((x) => x.n === 'Bengaluru') || nodes[0]; const segs = []; boltPath(n.x + 60, -20, n.x, n.y, 160, 8, segs, 2.4);
    ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,.85)'; segs.forEach((sg) => { ctx.lineWidth = sg.w * 0.6; ctx.beginPath(); ctx.moveTo(sg.x0, sg.y0); ctx.lineTo(sg.x1, sg.y1); ctx.stroke(); });
  }
  function visible() { const l = document.getElementById('login'); return l && !l.classList.contains('hidden') && !document.hidden; }
  function tick() {
    if (visible()) {
      if (!base || canvas.clientWidth !== W || canvas.clientHeight !== H) layout();
      if (reduce) { if (!raf) { drawStill(); raf = -1; } }
      else if (raf <= 0) { last = 0; nextStrike = performance.now() + 700; raf = requestAnimationFrame(frame); }
    } else if (raf > 0) { cancelAnimationFrame(raf); raf = 0; }
  }
  window.addEventListener('resize', () => { base = null; if (raf === -1) raf = 0; tick(); });
  document.addEventListener('visibilitychange', tick);
  new MutationObserver(tick).observe(document.getElementById('login'), { attributes: true, attributeFilter: ['class'] });
  tick();
})();
