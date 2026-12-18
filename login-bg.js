/* Sign-in background: store cities placed by real latitude / longitude, wired like a grid, with current pulses. */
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
  const canvas = document.getElementById('gridCanvas'); if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, DPR = 1, nodes = [], edges = [], pulses = [], base = null, raf = 0, t0 = 0;

  function layout() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * DPR; canvas.height = H * DPR;
    // India fits roughly lon 68–97.5, lat 6–37; place the map in the left part on wide screens, centred on narrow ones
    const wide = W > 900; const form = document.querySelector('.lg-form'); const leftW = wide && form ? form.getBoundingClientRect().left : W;
    let boxH = H * (wide ? 0.78 : 0.86), boxW = boxH * 0.92;
    if (wide && boxW > leftW - 330) { boxW = Math.max(320, leftW - 330); boxH = boxW / 0.92; }
    const ox = wide ? leftW - boxW + 10 : (W - boxW) / 2, oy = (H - boxH) / 2;
    nodes = CITIES.map(([n, lat, lon]) => ({ n, x: ox + (lon - 68) / 29.5 * boxW, y: oy + (37 - lat) / 31 * boxH, big: BIG.has(n), ph: Math.random() * 6.28 }));
    const seen = new Set(); edges = [];
    nodes.forEach((a, i) => {
      nodes.map((b, j) => ({ j, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter((o) => o.j !== i).sort((p, q) => p.d - q.d).slice(0, 3).forEach(({ j, d }) => {
        const k = i < j ? i + '-' + j : j + '-' + i; if (seen.has(k) || d > boxW * 0.32) return; seen.add(k); edges.push({ a: nodes[i], b: nodes[j], d });
      });
    });
    // static layer: wires + towns, drawn once
    base = document.createElement('canvas'); base.width = canvas.width; base.height = canvas.height;
    const b = base.getContext('2d'); b.scale(DPR, DPR);
    b.strokeStyle = 'rgba(214,190,255,.13)'; b.lineWidth = 1;
    edges.forEach((e) => { b.beginPath(); b.moveTo(e.a.x, e.a.y); b.lineTo(e.b.x, e.b.y); b.stroke(); });
    nodes.forEach((n) => { b.fillStyle = n.big ? 'rgba(255,255,255,.95)' : 'rgba(230,215,255,.6)'; b.beginPath(); b.arc(n.x, n.y, n.big ? 2.6 : 1.7, 0, 6.29); b.fill(); });
    b.font = '500 11px Plex, system-ui, sans-serif'; b.fillStyle = 'rgba(235,225,255,.55)';
    const LEFT = new Set(['Bengaluru', 'Mumbai', 'Ahmedabad']);
    nodes.filter((n) => n.big).forEach((n) => { b.textAlign = LEFT.has(n.n) ? 'right' : 'left'; b.fillText(n.n, n.x + (LEFT.has(n.n) ? -7 : 7), n.y + 4); });
    pulses = Array.from({ length: Math.min(26, edges.length) }, () => newPulse(Math.random()));
  }
  function newPulse(p) { const e = edges[(Math.random() * edges.length) | 0]; return { e, p: p || 0, dir: Math.random() < 0.5 ? 1 : -1, v: 0.18 + Math.random() * 0.32, hue: Math.random() < 0.7 ? '255,182,39' : '255,120,200' }; }
  function frame(t) {
    const dt = Math.min(0.05, (t - (t0 || t)) / 1000); t0 = t;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(base, 0, 0); ctx.scale(DPR, DPR);
    // big-city glow breathing
    nodes.forEach((n) => { if (!n.big) return; const a = 0.18 + 0.12 * Math.sin(t / 900 + n.ph); const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, 18); g.addColorStop(0, 'rgba(255,182,39,' + a + ')'); g.addColorStop(1, 'rgba(255,182,39,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, 18, 0, 6.29); ctx.fill(); });
    pulses.forEach((s, i) => {
      s.p += s.v * dt * (120 / Math.max(40, s.e.d)); if (s.p >= 1) { pulses[i] = newPulse(0); return; }
      const f = s.dir > 0 ? s.p : 1 - s.p; const x = s.e.a.x + (s.e.b.x - s.e.a.x) * f, y = s.e.a.y + (s.e.b.y - s.e.a.y) * f;
      const tail = 0.12, f2 = Math.max(0, Math.min(1, f - tail * s.dir)); const x2 = s.e.a.x + (s.e.b.x - s.e.a.x) * f2, y2 = s.e.a.y + (s.e.b.y - s.e.a.y) * f2;
      const lg = ctx.createLinearGradient(x2, y2, x, y); lg.addColorStop(0, 'rgba(' + s.hue + ',0)'); lg.addColorStop(1, 'rgba(' + s.hue + ',.9)');
      ctx.strokeStyle = lg; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = 'rgba(' + s.hue + ',1)'; ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 6.29); ctx.fill();
    });
    raf = requestAnimationFrame(frame);
  }
  function visible() { const l = document.getElementById('login'); return l && !l.classList.contains('hidden') && !document.hidden; }
  function tick() {
    if (visible()) { if (!base || canvas.clientWidth !== W || canvas.clientHeight !== H) layout(); if (reduce) { if (!raf) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(base, 0, 0); raf = -1; } } else if (raf <= 0) raf = requestAnimationFrame(frame); }
    else if (raf > 0) { cancelAnimationFrame(raf); raf = 0; }
  }
  window.addEventListener('resize', () => { base = null; if (raf === -1) raf = 0; tick(); });
  document.addEventListener('visibilitychange', tick);
  new MutationObserver(tick).observe(document.getElementById('login'), { attributes: true, attributeFilter: ['class'] });
  tick();
})();
