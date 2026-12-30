/*
 * Dashboard GCS SAR — logika tampilan.
 *   - tiap ±1 detik: GET api/status.php lewat VIP → perbarui ringkasan, grafik, status server, peta, data masuk.
 *     Tab yang tersembunyi berhenti bertanya (kecuali suara peringatan menyala)
 *   - bandingkan dengan kondisi sebelumnya → catat kejadian (VIP pindah, web mati, database utama berganti, ...)
 *   - peringatan drone: hilang kontak, baterai rendah, sinyal lemah; batasnya dari server (role app)
 *   - peta dari berkas di web server sendiri (assets/peta), tidak butuh internet
 *   - tombol simulasi: 3 drone di browser ini mengirim POST api/telemetry.php tiap detik
 *   - "satu layar per menu": refit() memeriksa apakah isi menu muat. Kalau tidak, kelas .is-tight menyembunyikan
 *     teks detail dan merapatkan jarak; daftar kejadian/data masuk hanya menampilkan baris yang muat.
 *   - mode Sederhana/Detail disimpan di localStorage; teks tambahan ditandai kelas d-only.
 *   - tab "Uji failover": tombol yang meminta layanan uji di ctrl (role uji_api) menjalankan systemctl lewat SSH.
 * Teks dari server SELALU dimasukkan dengan textContent (bukan innerHTML), karena drone_id bisa diisi siapa saja.
 * innerHTML hanya dipakai untuk ikon SVG statis di bawah.
 */
(function () {
  'use strict';

  var POLL_MS = 1000;
  var POLL_HIDDEN_MS = 10000;                      // tab tersembunyi, hanya kalau suara peringatan menyala
  // Batas peringatan; ditimpa nilai dari server (app_peringatan_* di role app).
  var limits = { baterai: 20, sinyal: -85, hilang_s: 10, pantau_s: 600 };
  var AREA = JSON.parse(document.getElementById('map').getAttribute('data-area'));   // potongan peta; null = belum dibuat
  // Posko = titik tengah peta. Bawaannya sama dengan titik awal tests/drone_sim.py.
  var BASE = AREA ? { lat: AREA.lat, lon: AREA.lon } : { lat: -6.2088, lon: 106.8456 };
  var SIM_MINUTES = 5;
  var SERIES_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)'];   // app.css, per tema
  var PAGE_TITLE = document.title;

  var ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.2 2.8 11h2.7v9h5v-6h3v6h5v-9h2.7z"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M9 4 3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 22a2.5 2.5 0 0 0 2.4-2h-4.8a2.5 2.5 0 0 0 2.4 2zm7-6V11a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 6.3C10.3 5 7.9 4.5 5 4.5c-.9 0-1.8.1-2.5.2V19c.7-.1 1.6-.2 2.5-.2 2.9 0 5.3.6 7 1.9 1.7-1.3 4.1-1.9 7-1.9.9 0 1.8.1 2.5.2V4.7c-.7-.1-1.6-.2-2.5-.2-2.9 0-5.3.5-7 1.8z"/></svg>',
    servers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="5" rx="1.6"/><rect x="3.5" y="9.5" width="17" height="5" rx="1.6"/><rect x="3.5" y="15.5" width="17" height="5" rx="1.6"/><path d="M7 6h.01M7 12h.01M7 18h.01"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.8L8.5 3.9A1 1 0 0 0 7 4.8z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 6-6 6 6 6"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>',
    route: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    lb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12.5l2.4 2.4 4.6-5"/></svg>',
    web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7z"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10.2v4M12 17h.01"/></svg>',
    tent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 3 20h18z"/><path d="M12 11l-4 9h8z" fill="currentColor"/></svg>',
    db: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/></svg>'
  };

  // ------------------------------------------------------------------ util
  function $(id) { return document.getElementById(id); }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined && text !== null) { e.textContent = String(text); }
    return e;
  }

  function iconEl(name, cls) {
    var s = el('span', cls || '');
    s.setAttribute('data-icon', name);
    s.innerHTML = ICONS[name] || '';
    return s;
  }

  function setIcon(host, name) {
    if (host.getAttribute('data-icon') !== name) {
      host.setAttribute('data-icon', name);
      host.innerHTML = ICONS[name] || '';
    }
  }

  function clear(e) { while (e.firstChild) { e.removeChild(e.firstChild); } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmmss(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function fmt(n) { return Number(n).toLocaleString('id-ID'); }

  function ago(s) {
    if (s < 60) { return Math.round(s) + ' dtk'; }
    if (s < 3600) { return Math.round(s / 60) + ' mnt'; }
    if (s < 86400) { return Math.round(s / 3600) + ' jam'; }
    return Math.round(s / 86400) + ' hari';
  }

  function colorOf(id) {
    var h = 0;
    for (var i = 0; i < id.length; i++) { h = (h * 31 + id.charCodeAt(i)) >>> 0; }
    return SERIES_COLORS[h % SERIES_COLORS.length];
  }

  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  each('[data-icon]', function (e) { e.innerHTML = ICONS[e.getAttribute('data-icon')] || ''; });

  var map = null;
  var current = 'home';
  var unseenEvents = 0;
  var lastData = null;
  var lastTraffic = null;

  // ------------------------------------------------------------------ mode Sederhana / Detail
  var root = document.documentElement;

  function isDetail() { return root.getAttribute('data-mode') === 'detail'; }

  function syncModeButtons() {
    var m = isDetail() ? 'detail' : 'simple';
    each('[data-set-mode]', function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-set-mode') === m)); });
  }

  function setMode(m) {
    root.setAttribute('data-mode', m);
    try { localStorage.setItem('gcs.mode', m); } catch (e) { /* penyimpanan diblokir: mode berlaku sampai tab ditutup */ }
    syncModeButtons();
    renderChart();
    refit();
  }

  each('[data-set-mode]', function (b) {
    b.addEventListener('click', function () {
      // Di HP hanya tombol Detail yang tampil: menekannya sekali lagi kembali ke Sederhana.
      var m = b.getAttribute('data-set-mode');
      setMode(m === 'detail' && isDetail() ? 'simple' : m);
    });
  });

  // ------------------------------------------------------------------ tema gelap / terang (luar ruangan)
  function isLight() { return root.getAttribute('data-tema') === 'terang'; }

  function syncTheme() {
    var b = $('btn-theme');
    setIcon(b.firstElementChild, isLight() ? 'moon' : 'sun');
    b.title = isLight() ? 'Mode gelap' : 'Mode terang, untuk di luar ruangan';
    b.setAttribute('aria-label', b.title);
    document.querySelector('meta[name="theme-color"]').content = isLight() ? '#e6e8ee' : '#2b2d33';
  }

  $('btn-theme').addEventListener('click', function () {
    var t = isLight() ? 'gelap' : 'terang';
    root.setAttribute('data-tema', t);
    try { localStorage.setItem('gcs.tema', t); } catch (e) { /* berlaku sampai tab ditutup */ }
    syncTheme();
    drawBaseMap();
  });

  // ------------------------------------------------------------------ navigasi
  var VIEWS = ['home', 'map', 'events', 'guide', 'server'];
  // Nama di alamat (#peta, ...) sengaja beda dari id elemen, supaya browser tidak menggulung ke elemen itu.
  var HASH = { home: 'ringkasan', map: 'peta', events: 'kejadian', guide: 'panduan', server: 'server' };
  var TITLES = { home: 'Ringkasan', map: 'Peta drone', events: 'Kejadian', guide: 'Panduan', server: 'Status server' };
  var shell = $('shell');
  // Layar lebar menampilkan kolom server di kanan; di layar lebih kecil kolom itu menjadi menu "Server".
  var wide = window.matchMedia('(min-width: 1100px)');

  function viewFromHash() {
    var h = (location.hash || '').slice(1);
    for (var k in HASH) { if (HASH[k] === h) { return k; } }
    return 'home';
  }

  function show(view) {
    if (VIEWS.indexOf(view) < 0 || (view === 'server' && wide.matches)) { view = 'home'; }
    current = view;
    shell.setAttribute('data-view', view);
    each('.view', function (v) { v.classList.toggle('is-active', v.getAttribute('data-view') === view); });
    each('.rail__btn[data-view]', function (b) {
      var on = b.getAttribute('data-view') === view;
      b.classList.toggle('is-active', on);
      if (on) { b.setAttribute('aria-current', 'page'); } else { b.removeAttribute('aria-current'); }
    });
    $('view-title').textContent = TITLES[view];
    if (view === 'events') { unseenEvents = 0; updateBadge(); }
    if (view === 'map' && map) { setTimeout(function () { map.invalidateSize(); }, 30); }
    closePop();
    if (location.hash !== '#' + HASH[view]) { history.replaceState(null, '', '#' + HASH[view]); }
    window.scrollTo(0, 0);
    renderChart();
    refit();
  }

  function onWideChange() {
    if (wide.matches && current === 'server') { show('home'); } else { refit(); }
  }
  if (wide.addEventListener) { wide.addEventListener('change', onWideChange); } else if (wide.addListener) { wide.addListener(onWideChange); }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('.rail__btn[data-view], [data-goto]');
    if (t) { show(t.getAttribute('data-view') || t.getAttribute('data-goto')); }
  });
  $('seam').addEventListener('click', function () {
    shell.classList.toggle('is-collapsed');
    closePop();
    refit();
  });

  function updateBadge() {
    var b = $('events-badge');
    b.hidden = unseenEvents === 0;
    b.textContent = unseenEvents > 9 ? '9+' : String(unseenEvents);
  }

  // ------------------------------------------------------------------ jam
  function tickClock() {
    var d = new Date();
    $('date').textContent = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });
    var c = $('clock');
    c.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
    c.appendChild(el('small', '', ':' + pad(d.getSeconds())));
  }
  tickClock();
  setInterval(tickClock, 1000);

  // ------------------------------------------------------------------ membaca status
  function holderOf(data) {
    for (var i = 0; i < data.lbs.length; i++) {
      if (data.lbs[i].vip) { return data.lbs[i].name; }
    }
    return null;
  }

  function byName(arr) {
    var o = {};
    arr.forEach(function (x) { o[x.name] = x; });
    return o;
  }

  /** Lalu lintas 2 menit terakhir → deret per web server (hanya bucket 5 detik yang sudah penuh). */
  function traffic(data) {
    var tr = data.telemetry.traffic;
    var out = { times: [], series: {}, names: [], webTotals: {}, dbTotals: {}, perMinute: 0, ok: false };
    data.webs.forEach(function (w) { out.names.push(w.name); });
    if (!data.telemetry.ok || !tr || tr.now === null) { return out; }
    var B = tr.bucket_s;
    var n = Math.round(tr.window_s / B);
    var lastFull = Math.floor(tr.now / B) * B - B;
    var start = lastFull - (n - 1) * B;
    for (var i = 0; i < n; i++) { out.times.push(start + i * B); }
    function ensure(name) {
      if (!out.series[name]) {
        out.series[name] = out.times.map(function () { return 0; });
        if (out.names.indexOf(name) < 0) { out.names.push(name); }
      }
    }
    out.names.forEach(ensure);
    tr.rows.forEach(function (r) {
      var idx = (r[0] - start) / B;
      if (idx < 0 || idx >= n) { return; }
      ensure(r[1]);
      out.series[r[1]][idx] += r[3];
      out.webTotals[r[1]] = (out.webTotals[r[1]] || 0) + r[3];
      out.dbTotals[r[2]] = (out.dbTotals[r[2]] || 0) + r[3];
      if (idx >= n - 12) { out.perMinute += r[3]; }
    });
    out.ok = true;
    return out;
  }

  // ------------------------------------------------------------------ grafik besar
  var hoverIdx = null;
  var CHART_LEFT = 10;
  function chartRight(W) { return W - (W < 520 ? 34 : 46); }   // ruang label sumbu Y di kanan

  /** Kurva halus yang tidak "melenceng" di bawah 0 (interpolasi kubik monoton, Fritsch–Carlson). */
  function smoothPath(pts) {
    var n = pts.length;
    if (n === 0) { return ''; }
    if (n === 1) { return 'M' + pts[0].x + ',' + pts[0].y; }
    var dx = [], m = [], t = [];
    for (var i = 0; i < n - 1; i++) {
      dx[i] = pts[i + 1].x - pts[i].x;
      m[i] = (pts[i + 1].y - pts[i].y) / dx[i];
    }
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (var j = 1; j < n - 1; j++) {
      if (m[j - 1] * m[j] <= 0) { t[j] = 0; } else {
        t[j] = 3 * (dx[j - 1] + dx[j]) / ((2 * dx[j] + dx[j - 1]) / m[j - 1] + (dx[j] + 2 * dx[j - 1]) / m[j]);
      }
    }
    var d = 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
    for (var k = 0; k < n - 1; k++) {
      var h = dx[k] / 3;
      d += ' C' + (pts[k].x + h).toFixed(1) + ',' + (pts[k].y + t[k] * h).toFixed(1) + ' ' +
        (pts[k + 1].x - h).toFixed(1) + ',' + (pts[k + 1].y - t[k + 1] * h).toFixed(1) + ' ' +
        pts[k + 1].x.toFixed(1) + ',' + pts[k + 1].y.toFixed(1);
    }
    return d;
  }

  function niceMax(v) {
    if (v <= 4) { return 4; }
    var steps = [5, 8, 10, 12, 16, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400, 500, 1000];
    for (var i = 0; i < steps.length; i++) { if (v <= steps[i]) { return steps[i]; } }
    return Math.ceil(v / 500) * 500;
  }

  function renderChart() {
    var svg = $('chart-svg');
    var tr = lastTraffic;
    if (!svg || !tr || current !== 'home') { return; }
    var box = svg.getBoundingClientRect();
    var W = Math.round(box.width);
    var H = Math.round(box.height);
    if (W < 50 || H < 40) { return; }
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    clear(svg);

    var n = tr.times.length;
    var left = CHART_LEFT;
    var right = chartRight(W);
    var top = 14;
    var bottom = H - 4;
    var step = n > 1 ? (right - left) / (n - 1) : 0;
    var maxV = 0;
    var totals = tr.times.map(function (_, i) {
      var s = 0;
      tr.names.forEach(function (nm) { s += tr.series[nm][i]; maxV = Math.max(maxV, tr.series[nm][i]); });
      return s;
    });
    var webCount = Math.max(1, (lastData ? lastData.webs.length : tr.names.length));
    var fair = totals.map(function (s) { return s / webCount; });
    var yMax = niceMax(maxV * 1.2);   // sisakan ruang di atas puncak
    function X(i) { return left + i * step; }
    function Y(v) { return bottom - (v / yMax) * (bottom - top); }

    var defs = svgEl('defs');
    svg.appendChild(defs);

    // label sumbu Y di kanan (di grafik pendek cukup 2 label)
    var gridN = H < 160 ? 2 : 4;
    for (var g = 1; g <= gridN; g++) {
      var v = (yMax / gridN) * g;
      var lbl = svgEl('text', { x: W - 4, y: Y(v) + 4, 'text-anchor': 'end', class: 'chart__ylabel' });
      lbl.textContent = (Math.round(v * 10) / 10).toLocaleString('id-ID');
      svg.appendChild(lbl);
    }

    if (n === 0) { return; }
    var idx = hoverIdx === null ? n - 1 : Math.min(hoverIdx, n - 1);

    // kolom sorotan
    var colW = Math.max(18, Math.min(70, step * 0.8));
    svg.appendChild(svgEl('rect', {
      x: X(idx) - colW / 2, y: top - 10, width: colW, height: bottom - top + 14, rx: Math.min(16, colW / 2),
      style: 'fill: rgb(var(--tint) / .055); stroke: rgb(var(--tint) / .06)'
    }));

    tr.names.forEach(function (nm, si) {
      var color = SERIES_COLORS[si % SERIES_COLORS.length];
      var gid = 'g-' + si;
      var grad = svgEl('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      grad.appendChild(svgEl('stop', { offset: '0', style: 'stop-color: ' + color + '; stop-opacity: var(--area)' }));
      grad.appendChild(svgEl('stop', { offset: '1', style: 'stop-color: ' + color + '; stop-opacity: .04' }));
      defs.appendChild(grad);
      var pts = tr.series[nm].map(function (val, i) { return { x: X(i), y: Y(val) }; });
      var line = smoothPath(pts);
      svg.appendChild(svgEl('path', { d: line + ' L' + X(n - 1) + ',' + bottom + ' L' + X(0) + ',' + bottom + ' Z', fill: 'url(#' + gid + ')' }));
      svg.appendChild(svgEl('path', { d: line, class: 'chart__line', style: 'color: ' + color }));
    });

    // garis putus-putus "bagian adil" (total ÷ jumlah web): hanya di mode Detail
    if (isDetail()) {
      svg.appendChild(svgEl('path', {
        d: smoothPath(fair.map(function (val, i) { return { x: X(i), y: Y(val) }; })),
        style: 'fill: none; stroke: rgb(var(--tint) / .5)', 'stroke-width': 1.5, 'stroke-dasharray': '5 6'
      }));
    }

    tr.names.forEach(function (nm) {
      svg.appendChild(svgEl('circle', { cx: X(idx), cy: Y(tr.series[nm][idx]), r: 5, style: 'fill: var(--card); stroke: var(--strong)', 'stroke-width': 2 }));
    });

    // label waktu di bawah
    var xl = $('chart-x');
    clear(xl);
    var every = W < 420 ? 6 : W < 720 ? 4 : 2;
    tr.times.forEach(function (t, i) {
      if ((n - 1 - i) % every !== 0 && i !== idx) { return; }
      if (i !== idx && Math.abs(i - idx) < every / 2) { return; }   // jangan tumpang tindih dengan label sorotan
      var d = new Date(t * 1000);
      var s = el('span', i === idx ? 'is-on' : '');
      s.style.left = ((X(i) / W) * 100) + '%';
      s.appendChild(el('b', '', ':' + pad(d.getSeconds())));
      s.appendChild(document.createTextNode(pad(d.getHours()) + ':' + pad(d.getMinutes())));
      xl.appendChild(s);
    });

    // tooltip kaca
    var tip = $('chart-tip');
    clear(tip);
    var t0 = new Date(tr.times[idx] * 1000);
    var t1 = new Date((tr.times[idx] + 5) * 1000);
    tip.appendChild(el('h4', '', hhmmss(t0) + ' – ' + hhmmss(t1)));
    tr.names.forEach(function (nm, si) {
      var p = el('p');
      var lab = el('span');
      var dot = el('i');
      dot.style.background = SERIES_COLORS[si % SERIES_COLORS.length];
      lab.appendChild(dot);
      lab.appendChild(document.createTextNode(nm));
      p.appendChild(lab);
      p.appendChild(el('b', '', tr.series[nm][idx] + ' laporan'));
      tip.appendChild(p);
    });
    var tot = el('p', 'tip__total');
    tot.appendChild(el('span', '', 'total'));
    tot.appendChild(el('b', '', totals[idx]));
    tip.appendChild(tot);
    tip.hidden = false;
    var tipX = X(idx) + colW / 2 + 12;
    var tipW = tip.offsetWidth || 160;
    if (tipX + tipW > W - 36) { tipX = X(idx) - colW / 2 - 12 - tipW; }
    tip.style.left = Math.max(0, tipX) + 'px';

    var empty = totals.every(function (s) { return s === 0; });
    $('chart-empty').hidden = !empty;
    tip.style.visibility = empty ? 'hidden' : 'visible';
  }

  (function bindChartHover() {
    var svg = $('chart-svg');
    function pick(e) {
      if (!lastTraffic || lastTraffic.times.length < 2) { return; }
      var r = svg.getBoundingClientRect();
      var n = lastTraffic.times.length;
      var right = chartRight(r.width);
      var i = Math.round(((e.clientX - r.left) - CHART_LEFT) / ((right - CHART_LEFT) / (n - 1)));
      i = Math.max(0, Math.min(n - 1, i));
      if (i !== hoverIdx) { hoverIdx = i; renderChart(); }
    }
    svg.addEventListener('pointermove', pick);
    svg.addEventListener('pointerdown', pick);
    svg.addEventListener('pointerleave', function () { hoverIdx = null; renderChart(); });
    if (window.ResizeObserver) { new ResizeObserver(function () { renderChart(); }).observe(svg); }
  }());

  function renderLegend(tr) {
    var ul = $('chart-legend');
    if (ul.getAttribute('data-names') === tr.names.join(',')) { return; }
    ul.setAttribute('data-names', tr.names.join(','));
    clear(ul);
    tr.names.forEach(function (nm, si) {
      var li = el('li');
      var dot = el('i');
      dot.style.background = SERIES_COLORS[si % SERIES_COLORS.length];
      li.appendChild(dot);
      li.appendChild(document.createTextNode(nm));
      ul.appendChild(li);
    });
    ul.appendChild(el('li', 'd-only', '- - bagian adil'));
  }

  // ------------------------------------------------------------------ kartu kecil
  var rttHistory = [];
  var splitMode = 'web';

  function sparkline(svg, values, id) {
    clear(svg);
    if (values.length < 2) { return; }
    var max = Math.max.apply(null, values.concat([1]));
    var min = Math.min.apply(null, values);
    var span = Math.max(1, max - min);
    var pts = values.map(function (v, i) {
      return { x: (i / (values.length - 1)) * 200, y: 54 - ((v - min) / span) * 46 };
    });
    var defs = svgEl('defs');
    var lg = svgEl('linearGradient', { id: id + '-l', x1: 0, y1: 0, x2: 1, y2: 0 });
    lg.appendChild(svgEl('stop', { offset: '0', style: 'stop-color: var(--purple); stop-opacity: .3' }));
    lg.appendChild(svgEl('stop', { offset: '1', style: 'stop-color: var(--pink)' }));
    var fg = svgEl('linearGradient', { id: id + '-f', x1: 0, y1: 0, x2: 0, y2: 1 });
    fg.appendChild(svgEl('stop', { offset: '0', style: 'stop-color: var(--purple); stop-opacity: .3' }));
    fg.appendChild(svgEl('stop', { offset: '1', style: 'stop-color: var(--purple); stop-opacity: 0' }));
    defs.appendChild(lg);
    defs.appendChild(fg);
    svg.appendChild(defs);
    var d = smoothPath(pts);
    svg.appendChild(svgEl('path', { d: d + ' L200,60 L0,60 Z', fill: 'url(#' + id + '-f)' }));
    svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: 'url(#' + id + '-l)', 'stroke-width': 2.5, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round' }));
  }

  function renderMinis(data, tr) {
    // Tabel yang sangat besar tidak dihitung satu per satu (count_reports di api/status.php): angkanya perkiraan.
    $('kpi-total').textContent = !data.telemetry.ok ? '—' : (data.telemetry.total_exact === false ? '±' : '') + fmt(data.telemetry.total);
    $('kpi-rate').textContent = tr.ok ? '↗ +' + fmt(tr.perMinute) + '/menit' : '';
    sparkline($('spark-total'), tr.ok ? tr.times.map(function (_, i) {
      var s = 0;
      tr.names.forEach(function (nm) { s += tr.series[nm][i]; });
      return s;
    }) : [], 'sp-total');

    var last = rttHistory[rttHistory.length - 1];
    var v = $('kpi-rtt');
    v.textContent = last === undefined ? '—' : String(last);
    if (last !== undefined) { v.appendChild(el('small', '', 'ms')); }
    if (rttHistory.length) {
      var avg = rttHistory.reduce(function (a, b) { return a + b; }, 0) / rttHistory.length;
      $('kpi-rtt-avg').textContent = 'rata-rata ' + Math.round(avg) + ' ms';
    }
    sparkline($('spark-rtt'), rttHistory, 'sp-rtt');
    renderBars(data, tr);
  }

  function renderBars(data, tr) {
    var box = $('bars');
    clear(box);
    var names;
    var totals;
    var on;
    if (splitMode === 'web') {
      names = data.webs.map(function (w) { return w.name; });
      totals = tr.webTotals;
      on = data.served_by;
    } else {
      names = data.db.members.length ? data.db.members.map(function (m) { return m.name; }) : Object.keys(tr.dbTotals);
      totals = tr.dbTotals;
      on = data.db.primary;
    }
    var max = 0;
    names.forEach(function (nm) { max = Math.max(max, totals[nm] || 0); });
    if (max === 0) {
      box.appendChild(el('span', 'bars__empty', splitMode === 'web' ? 'Belum ada laporan.' : 'Belum ada tulisan.'));
      return;
    }
    names.forEach(function (nm) {
      var val = totals[nm] || 0;
      var b = el('div', 'bar' + (nm === on ? ' is-on' : ''));
      b.title = nm + ': ' + val + (splitMode === 'web' ? ' laporan diterima' : ' laporan ditulis') + ' (2 menit)';
      b.appendChild(el('span', 'bar__label', nm));
      var track = el('span', 'bar__track');
      var col = el('i', 'bar__col');
      col.style.width = Math.max(4, (val / max) * 100).toFixed(1) + '%';
      track.appendChild(col);
      b.appendChild(track);
      b.appendChild(el('span', 'bar__value', val));
      box.appendChild(b);
    });
  }

  each('[data-split]', function (b) {
    b.addEventListener('click', function () {
      splitMode = b.getAttribute('data-split');
      each('[data-split]', function (x) {
        x.classList.toggle('is-on', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      if (lastData && lastTraffic) { renderBars(lastData, lastTraffic); }
    });
  });

  // ------------------------------------------------------------------ hero
  function problemsOf(data) {
    var list = [];
    data.lbs.forEach(function (lb) { if (!lb.haproxy) { list.push(lb.name + ' mati'); } });
    data.webs.forEach(function (w) { if (w.state === 'DOWN') { list.push(w.name + ' mati'); } });
    if (data.db.ok) {
      data.db.members.forEach(function (m) {
        if (m.state === 'RECOVERING') { list.push(m.name + ' sedang pulih'); }
        else if (m.state !== 'ONLINE') { list.push(m.name + ' mati'); }
      });
    }
    return list;
  }

  function setHero(cls, title, line1, line2) {
    $('hero').className = 'hero hero--' + cls;
    $('hero-title').textContent = title;
    $('hero-line1').textContent = line1;
    $('hero-line2').textContent = line2;
  }

  function renderHero(data) {
    var webUp = data.webs.filter(function (w) { return w.state === 'UP'; }).length;
    var active = data.telemetry.drones.filter(isActive).length;
    var problems = problemsOf(data);
    var warnings = openAlerts();
    if (!data.db.ok || !data.db.primary || webUp === 0) {
      setHero('bad', 'Layanan terganggu',
        webUp === 0 ? 'Tidak ada server aplikasi yang sehat.' : !data.db.ok ? 'Status database tidak bisa dibaca.' : 'Tidak ada database utama.',
        'Laporan drone bisa gagal tersimpan sampai komponen pulih.');
    } else if (problems.length) {
      setHero('warn', 'Ada gangguan, layanan tetap jalan', 'Bermasalah: ' + problems.join(', ') + '.',
        'Beban sudah dialihkan otomatis ke server yang sehat.');
    } else if (warnings.length) {
      setHero(warnings[0].level, 'Drone perlu perhatian',
        warnings.slice(0, 2).map(alertText).join(' · ') + (warnings.length > 2 ? ' · +' + (warnings.length - 2) + ' lagi' : ''),
        'Semua server normal. Klik tanda peringatan di kanan atas untuk daftarnya.');
    } else {
      var holder = holderOf(data);
      setHero('ok', 'Semua layanan normal',
        active ? active + ' drone sedang melapor.' : 'Belum ada drone yang terbang.',
        (holder ? 'VIP di ' + holder + ' · ' : '') + webUp + '/' + data.webs.length + ' server aplikasi sehat · database utama ' +
        data.db.primary + ' + ' + (data.db.members.length - 1) + ' salinan.');
    }
  }

  // ------------------------------------------------------------------ kolom server: kelompok + chip per node
  var popInfo = {};   // key node → isi popover-nya (diperbarui tiap polling)

  function groupsOf(data, tr) {
    var holder = holderOf(data);
    var groups = [];

    var lbDown = data.lbs.filter(function (lb) { return !lb.haproxy; }).length;
    groups.push({
      key: 'lb', name: 'Penjaga pintu', icon: 'lb',
      sub: holder ? 'VIP di ' + holder : 'VIP tidak terlihat', extra: 'HAProxy + Keepalived',
      state: lbDown === 0 ? ['ok', 'Normal'] : lbDown < data.lbs.length ? ['warn', 'Gangguan'] : ['bad', 'Mati'],
      nodes: data.lbs.map(function (lb) {
        var st = !lb.haproxy ? 'bad' : lb.vip ? 'ok' : 'idle';
        return {
          key: 'lb:' + lb.name, name: lb.name, st: st, tag: lb.vip ? 'VIP' : '', path: lb.vip,
          pop: {
            title: lb.name + ' · ' + (st === 'bad' ? 'mati' : lb.vip ? 'bertugas' : 'siaga'),
            meta: 'IP ' + lb.ip + ' · HAProxy + Keepalived',
            lines: [
              st === 'bad' ? 'HAProxy-nya tidak menjawab. Kalau ia memegang VIP, Keepalived memindahkan VIP ke rekannya.'
                : lb.vip ? 'Memegang VIP ' + (data.vip || '') + ' dan membagi permintaan ke server aplikasi secara bergiliran.'
                  : 'Tidak memegang VIP. Selama Keepalived-nya hidup, ia mengambil alih dalam ±1 detik kalau ' + (holder || 'rekannya') + ' mati.'
            ]
          }
        };
      })
    });

    var webUp = data.webs.filter(function (w) { return w.state === 'UP'; }).length;
    groups.push({
      key: 'web', name: 'Server aplikasi', icon: 'web',
      sub: webUp + '/' + data.webs.length + ' sehat', extra: 'Apache + PHP',
      state: webUp === data.webs.length ? ['ok', 'Normal'] : webUp > 0 ? ['warn', 'Gangguan'] : ['bad', 'Mati'],
      nodes: data.webs.map(function (w) {
        var st = w.state === 'UP' ? 'ok' : w.state === 'DOWN' ? 'bad' : (w.state === 'MAINT' || w.state === 'DRAIN') ? 'warn' : 'idle';
        var n = tr.ok ? (tr.webTotals[w.name] || 0) : null;
        return {
          key: 'web:' + w.name, name: w.name, st: st, tag: '', path: w.name === data.served_by,
          pop: {
            title: w.name + ' · ' + { ok: 'sehat', bad: 'mati', warn: 'perawatan', idle: 'belum terbaca' }[st],
            meta: 'IP ' + w.ip + ' · Apache + PHP + MySQL Router',
            lines: [
              st === 'ok' ? 'Menerima permintaan dari penjaga pintu.'
                : st === 'bad' ? 'Tidak menjawab cek kesehatan tiap 2 detik, jadi tidak diberi permintaan.'
                  : st === 'warn' ? 'Sedang perawatan: tidak diberi permintaan baru.' : 'Status dari HAProxy belum terbaca.',
              n === null ? '' : n + ' laporan drone diterima dalam 2 menit terakhir.'
            ]
          }
        };
      })
    });

    var q = data.db.quorum;
    var dbState = !data.db.ok ? ['bad', 'Error']
      : !data.db.primary ? ['bad', 'Tanpa utama']
        : data.db.members.some(function (m) { return m.state === 'RECOVERING'; }) ? ['warn', 'Pulih']
          : q && q.online < q.total ? ['warn', 'Gangguan'] : ['ok', 'Normal'];
    groups.push({
      key: 'db', name: 'Database', icon: 'db',
      sub: q ? q.online + '/' + q.total + ' hidup' + (data.db.primary ? ' · utama ' + data.db.primary : '') : 'status tidak terbaca',
      extra: q ? 'tahan ' + Math.max(0, q.online - q.need) + ' mati lagi' : '',
      state: dbState,
      nodes: data.db.ok ? data.db.members.map(function (m) {
        var primary = m.state === 'ONLINE' && m.role === 'PRIMARY';
        var st = m.state === 'ONLINE' ? 'ok' : m.state === 'RECOVERING' ? 'warn' : 'bad';
        var word = primary ? 'utama' : m.state === 'ONLINE' ? 'cadangan' : m.state === 'RECOVERING' ? 'sedang pulih'
          : m.state === 'MISSING' ? 'mati / keluar grup' : String(m.state).toLowerCase();
        return {
          key: 'db:' + m.name, name: m.name, st: st, tag: primary ? 'Utama' : '', path: m.name === data.db.reader,
          pop: {
            title: m.name + ' · ' + word,
            meta: 'IP ' + m.ip + ' · MySQL 8.4 (Group Replication)',
            lines: [
              primary ? 'Semua laporan ditulis di sini, lalu disalin ke cadangan.'
                : m.state === 'ONLINE' ? 'Menyalin setiap tulisan dan melayani baca. Siap dipilih jadi utama.'
                  : m.state === 'RECOVERING' ? 'Hidup lagi dan sedang menyusul data yang tertinggal.'
                    : 'Tidak ada di grup. Cluster tetap jalan selama mayoritas node hidup.',
              q ? 'Cluster butuh minimal ' + q.need + ' dari ' + q.total + ' node hidup supaya bisa menulis.' : ''
            ]
          }
        };
      }) : [{
        key: 'db:err', name: 'database', st: 'bad', tag: '', path: false,
        pop: { title: 'Database · error', meta: '', lines: ['Status tidak bisa dibaca.', String(data.db.error || '')] }
      }]
    });
    return groups;
  }

  function renderServers(data, tr) {
    var box = $('servers');
    popInfo = {};
    groupsOf(data, tr).forEach(function (g) {
      var card = box.querySelector('[data-group="' + g.key + '"]');
      if (!card) {
        card = el('section', 'grp');
        card.setAttribute('data-group', g.key);
        card.setAttribute('aria-label', g.name);
        var head = el('div', 'grp__head');
        var av = el('span', 'avatar avatar--' + g.icon);
        av.appendChild(iconEl(g.icon));
        head.appendChild(av);
        head.appendChild(el('strong', 'grp__name', g.name));
        var sub = el('span', 'grp__sub');
        sub.appendChild(el('span'));
        sub.appendChild(el('span', 'd-only'));
        head.appendChild(sub);
        head.appendChild(el('span', 'pill'));
        card.appendChild(head);
        card.appendChild(el('div', 'nodes'));
        box.appendChild(card);
      }
      var h = card.firstChild;
      h.children[2].children[0].textContent = g.sub;
      h.children[2].children[1].textContent = g.extra ? ' · ' + g.extra : '';
      h.children[3].className = 'pill pill--' + g.state[0];
      h.children[3].textContent = g.state[1];
      renderNodes(card.children[1], g.nodes);
    });
    refreshPop();
  }

  function renderNodes(box, nodes) {
    var existing = {};
    Array.prototype.forEach.call(box.children, function (c) { existing[c.getAttribute('data-pop-key')] = c; });
    nodes.forEach(function (n, idx) {
      var b = existing[n.key];
      if (!b) {
        b = el('button', 'node');
        b.type = 'button';
        b.setAttribute('data-pop-key', n.key);
        b.appendChild(el('span', 'node__dot'));
        b.appendChild(el('span', 'node__name'));
        b.appendChild(el('span', 'node__tag'));
      }
      delete existing[n.key];
      b.className = 'node node--' + n.st + (n.path ? ' is-path' : '');
      b.children[1].textContent = n.name;
      b.children[2].textContent = n.tag;
      b.children[2].hidden = !n.tag;
      b.title = n.path ? 'Ikut melayani permintaan barusan' : '';
      b.setAttribute('aria-label', n.pop.title);
      popInfo[n.key] = n.pop;
      if (box.children[idx] !== b) { box.insertBefore(b, box.children[idx] || null); }
    });
    Object.keys(existing).forEach(function (k) { box.removeChild(existing[k]); });
  }

  $('servers').addEventListener('click', function (e) {
    var b = e.target.closest('.node');
    if (!b) { return; }
    var key = b.getAttribute('data-pop-key');
    togglePop(b, key, function () { return popInfo[key]; });
  });

  function renderSpot(data, rtt) {
    var holder = holderOf(data);
    var parts = [];
    if (holder) { parts.push(holder); }
    parts.push(data.served_by);
    if (data.db.reader) { parts.push(data.db.reader); }
    var box = $('spot-path');
    if (box.getAttribute('data-key') !== parts.join('>')) {
      box.setAttribute('data-key', parts.join('>'));
      clear(box);
      parts.forEach(function (p, i) {
        if (i) { box.appendChild(el('i', '', '→')); }
        box.appendChild(el('b', '', p));
      });
    }
    $('spot-tag').textContent = holder ? 'via VIP' : 'langsung';
    $('spot-tag').title = holder ? 'Lewat alamat tunggal ' + (data.vip || '') : 'Halaman dibuka langsung ke web server, tidak lewat VIP';
    $('spot-rtt').textContent = rtt + ' ms';
  }

  // ------------------------------------------------------------------ peringatan drone
  /*
   * Satu peringatan berlaku dari saat syaratnya terpenuhi sampai syaratnya hilang; "Mengerti" menyembunyikannya selama itu.
   * Baterai dan sinyal padam di batas yang sedikit lebih baik dari batas menyalanya, supaya nilai yang naik turun di
   * sekitar batas tidak memicu peringatan berulang-ulang.
   */
  var alerts = {};        // 'nama drone|jenis' → { id, kind, level, text, seen }
  var troubleAt = 0;      // kapan terakhir kali layanannya sendiri yang bermasalah
  var sound = null;       // AudioContext selama suara peringatan menyala
  // Drone yang hilangnya sudah diketahui (ditandai "Mengerti", atau simulasi yang memang selesai): nama → detik laporan
  // terakhirnya. Disimpan browser, supaya memuat ulang halaman tidak membunyikannya lagi.
  var finished = {};
  try { finished = JSON.parse(localStorage.getItem('gcs.selesai')) || {}; } catch (e) { /* penyimpanan diblokir */ }

  function isActive(d) { return d.contact_s < limits.hilang_s; }
  function alertText(a) { return a.id + ' ' + a.text; }

  function markFinished(id, lastReportS) {
    finished[id] = Math.round(lastReportS);
    var old = Object.keys(finished).sort(function (a, b) { return finished[b] - finished[a]; }).slice(30);
    old.forEach(function (k) { delete finished[k]; });
    try { localStorage.setItem('gcs.selesai', JSON.stringify(finished)); } catch (e) { /* berlaku sampai tab ditutup */ }
  }

  function conditionsOf(d) {
    var out = [];
    var lost = !!alerts[d.drone_id + '|hilang'];
    // Laporan yang tertahan karena database atau penjaga pintu sedang pindah bukan drone yang hilang: tunggu dulu sampai
    // layanannya normal selama batas waktu yang sama.
    var serviceOk = Date.now() - troubleAt > limits.hilang_s * 1000;
    if (!isActive(d) && (lost || (serviceOk && d.contact_s < limits.pantau_s))) {
      out.push({ kind: 'hilang', level: 'bad', text: 'hilang kontak sejak ' + d.contact });
    }
    if (d.contact_s < limits.pantau_s) {
      if (d.battery !== null && d.battery < limits.baterai + (alerts[d.drone_id + '|baterai'] ? 3 : 0)) {
        out.push({ kind: 'baterai', level: 'warn', text: 'baterai ' + d.battery + '%' });
      }
      if (d.rssi !== null && d.rssi < limits.sinyal + (alerts[d.drone_id + '|sinyal'] ? 5 : 0)) {
        out.push({ kind: 'sinyal', level: 'warn', text: 'sinyal lemah ' + d.rssi + ' dBm' });
      }
    }
    return out;
  }

  /** Layanannya sendiri sedang tidak bisa menyimpan laporan (tanpa mayoritas, database utama masih terlihat tetapi terkunci). */
  function cannotStore(data) {
    var q = data.db.quorum;
    return !data.db.ok || !data.db.primary || (q && q.online < q.need) || !data.telemetry.ok ||
      !data.webs.some(function (w) { return w.state === 'UP'; });
  }

  function checkAlerts(data) {
    var tele = data.telemetry;
    if (cannotStore(data)) { troubleAt = Date.now(); }
    if (!tele.ok) { return; }
    var next = {};
    var present = {};
    var loudest = null;
    tele.drones.forEach(function (d) {
      present[d.drone_id] = true;
      var known = finished[d.drone_id] !== undefined && Date.now() / 1000 - d.contact_s <= finished[d.drone_id] + 3;
      conditionsOf(d).forEach(function (c) {
        var key = d.drone_id + '|' + c.kind;
        var a = { id: d.drone_id, kind: c.kind, level: c.level, text: c.text, seen: alerts[key] ? alerts[key].seen : known };
        next[key] = a;
        if (alerts[key] || a.seen) { return; }
        addEvent(a.level, alertText(a), a.kind === 'hilang' ? 'Tidak ada laporan selama ' + limits.hilang_s + ' detik.' : null);
        if (loudest !== 'bad') { loudest = a.level; }
      });
    });
    Object.keys(alerts).forEach(function (key) {
      var a = alerts[key];
      if (a.kind !== 'hilang' || next[key]) { return; }
      // Tidak ada lagi di daftar dari server bukan berarti sudah melapor: peringatannya tetap sampai ditandai "Mengerti".
      if (!present[a.id]) { next[key] = a; } else if (!a.seen) { addEvent('ok', a.id + ' melapor lagi'); }
    });
    alerts = next;
    if (loudest) { beep(loudest); }
    renderAlerts();
  }

  /** Yang belum ditandai "Mengerti", paling gawat dulu. */
  function openAlerts() {
    return Object.keys(alerts).map(function (k) { return alerts[k]; })
      .filter(function (a) { return !a.seen; })
      .sort(function (a, b) { return a.level === b.level ? (alertText(a) < alertText(b) ? -1 : 1) : a.level === 'bad' ? -1 : 1; });
  }

  function levelOf(id) {
    return openAlerts().reduce(function (lv, a) { return a.id === id && lv !== 'bad' ? a.level : lv; }, '');
  }

  function renderAlerts() {
    var list = openAlerts();
    var b = $('alert');
    var cls = 'topbtn' + (list.length ? ' is-' + list[0].level : '');
    if (b.className !== cls) { b.className = cls; }
    $('alert-n').textContent = list.length ? String(list.length) : '';
    $('alert-word').textContent = list.length ? 'peringatan' : '';
    b.title = list.length ? list.map(alertText).join(', ') : 'Tidak ada peringatan drone';
    b.setAttribute('aria-label', list.length ? list.length + ' peringatan drone' : b.title);
    document.title = (list.length ? '(' + list.length + ') ' : '') + PAGE_TITLE;
  }

  function dismissAlert(a) {
    if (alerts[a.id + '|' + a.kind]) { alerts[a.id + '|' + a.kind].seen = true; }
    var d = a.kind === 'hilang' && droneById(a.id);
    if (d) { markFinished(a.id, Date.now() / 1000 - d.contact_s); }
    if (lastData) { redrawDrones(lastData); }
  }

  /** Nada pendek dari browser sendiri (tanpa berkas suara): dua untuk peringatan, tiga yang lebih tinggi untuk hilang kontak. */
  function beep(level) {
    if (!sound) { return; }
    for (var i = 0; i < (level === 'bad' ? 3 : 2); i++) {
      var osc = sound.createOscillator();
      var gain = sound.createGain();
      var at = sound.currentTime + i * 0.22;
      osc.frequency.value = level === 'bad' ? 880 : 620;
      gain.gain.value = 0.25;
      osc.connect(gain);
      gain.connect(sound.destination);
      osc.start(at);
      osc.stop(at + 0.14);
    }
  }

  // Browser baru mengizinkan suara setelah pengguna menekan sesuatu, jadi setelah halaman dimuat ulang suaranya mati lagi.
  function toggleSound() {
    if (sound) { sound.close(); sound = null; } else { sound = new window.AudioContext(); beep('warn'); }
    refreshPop();
  }

  $('alert').addEventListener('click', function () {
    togglePop($('alert'), 'alert', function () {
      var list = openAlerts();
      return {
        title: 'Peringatan drone',
        lines: list.length ? [] : ['Tidak ada. Yang dipantau: baterai di bawah ' + limits.baterai + '%, sinyal di bawah ' + limits.sinyal +
          ' dBm, dan drone yang ' + limits.hilang_s + ' detik tidak melapor.'],
        list: list.map(function (a) {
          return { level: a.level, name: a.id, text: a.text, label: 'Mengerti', run: function () { dismissAlert(a); } };
        }),
        actions: [{ label: sound ? 'Matikan suara' : 'Nyalakan suara', run: toggleSound }]
      };
    });
  });

  // ------------------------------------------------------------------ peta
  var markers = {};
  var trails = {};
  var fittedOnce = false;
  var query = '';
  var baseLayer = null;

  /** Peta dasar digambar browser dari satu berkas di web server lab; yang diambil hanya potongan yang sedang dilihat. */
  function drawBaseMap() {
    if (!map || !AREA || !window.protomapsL) { return; }
    if (baseLayer) { map.removeLayer(baseLayer); }
    baseLayer = window.protomapsL.leafletLayer({
      url: 'assets/peta/area.pmtiles?v=' + [AREA.data, AREA.lat, AREA.lon, AREA.km].join('_'),   // lokasi lain = alamat lain
      flavor: isLight() ? 'light' : 'dark',
      lang: 'id',
      maxDataZoom: AREA.zoom,
      maxZoom: 19,
      noWrap: true,
      bounds: [[AREA.selatan, AREA.barat], [AREA.utara, AREA.timur]],
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://protomaps.com">Protomaps</a>'
    }).addTo(map);
  }

  if (window.L) {
    map = L.map('map', { zoomControl: true, minZoom: 10, maxZoom: 19 }).setView([BASE.lat, BASE.lon], 15);
    drawBaseMap();
    if (AREA) {
      // Garis batas: di luar kotak ini petanya kosong, tetapi drone tetap terlihat.
      L.rectangle([[AREA.selatan, AREA.barat], [AREA.utara, AREA.timur]],
        { fill: false, weight: 1.5, dashArray: '6 6', interactive: false, className: 'map__edge' }).addTo(map);
    } else {
      map.attributionControl.addAttribution('Peta belum dibuat: scripts/peta.sh');
    }
    L.marker([BASE.lat, BASE.lon], {
      icon: L.divIcon({ className: 'drone-icon', html: iconEl('tent', 'base-pin'), iconSize: null, iconAnchor: [13, 13] })
    }).addTo(map).bindTooltip('Posko (titik awal drone)');
    // ukuran peta ikut berubah saat jendela/HP diputar: beri tahu Leaflet
    if (window.ResizeObserver) { new ResizeObserver(function () { map.invalidateSize(); }).observe($('map')); }
  } else {
    $('map').appendChild(el('p', 'empty', 'Peta tidak bisa dimuat.'));
  }

  function matches(id) { return query === '' || id.toLowerCase().indexOf(query) >= 0; }

  /**
   * Pusatkan ke drone yang dicari, atau yang sedang terbang dan yang perlu perhatian. Kalau tidak ada, ke posisi terakhir
   * drone lain yang masih di dalam peta: satu posisi lama yang jauh tidak boleh membuat seluruh peta mengecil.
   */
  function fitMap(tele) {
    if (!map || !tele) { return; }
    var found = tele.drones.filter(function (d) { return matches(d.drone_id); });
    var now = query ? found : found.filter(function (d) { return isActive(d) || levelOf(d.drone_id); });
    if (!now.length) {
      now = found.filter(function (d) { return !AREA || (d.lat > AREA.selatan && d.lat < AREA.utara && d.lon > AREA.barat && d.lon < AREA.timur); });
    }
    var pts = [[BASE.lat, BASE.lon]].concat(now.map(function (d) { return [d.lat, d.lon]; }));
    if (pts.length > 1) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 17 }); }
  }

  function updateMap(tele) {
    if (!map || !tele.ok) { return; }
    var seen = {};
    tele.drones.forEach(function (d) {
      var id = d.drone_id;
      seen[id] = true;
      var color = colorOf(id);
      var stale = !isActive(d);
      var level = levelOf(id);
      if (!markers[id]) {
        var pin = el('span', 'drone-pin');
        pin.setAttribute('data-pop-key', 'pin:' + id);
        pin.addEventListener('click', function () { togglePop(pin, 'pin:' + id, function () { return dronePop(id); }); });
        var dot = el('span', 'drone-pin__dot');
        dot.style.background = color;
        pin.appendChild(dot);
        pin.appendChild(el('span', 'drone-pin__label', id));
        markers[id] = {
          pin: pin,
          marker: L.marker([d.lat, d.lon], { icon: L.divIcon({ className: 'drone-icon', html: pin, iconSize: null, iconAnchor: [7, 7] }) }).addTo(map)
        };
      }
      markers[id].marker.setLatLng([d.lat, d.lon]);
      markers[id].pin.classList.toggle('is-stale', stale);
      markers[id].pin.classList.toggle('is-warn', level === 'warn');
      markers[id].pin.classList.toggle('is-bad', level === 'bad');
      markers[id].pin.classList.toggle('is-dim', !matches(id));
      var pts = tele.trails[id] || [];
      if (!trails[id]) {
        trails[id] = L.polyline(pts, { color: color, weight: 3, opacity: 0.7 }).addTo(map);
      } else {
        trails[id].setLatLngs(pts);
      }
      trails[id].setStyle({ opacity: !matches(id) ? 0.08 : stale ? 0.25 : 0.7 });
    });
    Object.keys(markers).forEach(function (id) {
      if (!seen[id]) {
        map.removeLayer(markers[id].marker);
        delete markers[id];
        if (trails[id]) { map.removeLayer(trails[id]); delete trails[id]; }
      }
    });
    if (!fittedOnce && tele.drones.length > 0 && current === 'map') {
      fitMap(tele);
      fittedOnce = true;
    }
  }

  function droneById(id) {
    return lastData ? lastData.telemetry.drones.filter(function (d) { return d.drone_id === id; })[0] : undefined;
  }

  /** Isi kotak penjelasan satu drone, dari kartu maupun dari peta. */
  function dronePop(id) {
    var d = droneById(id);
    if (!d) { return null; }
    var url = 'api/jejak.php?drone=' + encodeURIComponent(id) + '&format=';
    return {
      title: id + ' · ' + (isActive(d) ? 'aktif' : ago(d.contact_s) + ' lalu'),
      meta: 'Laporan terakhir ' + d.time + ' · diterima ' + (d.served_by || '—') + ', disimpan ' + (d.db_node || '—'),
      lines: [
        'Posisi ' + d.lat.toFixed(5) + ', ' + d.lon.toFixed(5),
        'Baterai ' + (d.battery === null ? '—' : d.battery + '%') + ' · sinyal ' + (d.rssi === null ? '—' : d.rssi + ' dBm')
      ],
      actions: [
        { label: 'Unduh jejak GPX', href: url + 'gpx' },
        { label: 'CSV', href: url + 'csv' }
      ]
    };
  }

  function meterBlock(label) {
    var box = el('div');
    box.appendChild(document.createTextNode(label + ' '));
    box.appendChild(el('b'));
    var meter = el('div', 'meter');
    meter.appendChild(el('i'));
    box.appendChild(meter);
    return box;
  }

  function setMeter(box, value, pct, low) {
    box.children[0].textContent = value;
    box.children[1].className = 'meter' + (low ? ' is-low' : '');
    box.children[1].firstChild.style.width = pct + '%';
  }

  var cards = {};   // nama drone → kartunya. Kartu dipakai ulang, supaya klik dan fokus tidak hilang saat isinya diperbarui.

  function droneCard(id) {
    var li = el('li');
    var b = el('button', 'drone');
    b.type = 'button';
    b.setAttribute('data-pop-key', 'drone:' + id);
    b.addEventListener('click', function () { togglePop(b, 'drone:' + id, function () { return dronePop(id); }); });
    var top = el('span', 'drone__top');
    var sw = el('span', 'drone__swatch');
    sw.style.background = colorOf(id);
    top.appendChild(sw);
    top.appendChild(el('span', 'drone__name', id));
    top.appendChild(el('span', 'drone__bat'));
    top.appendChild(el('span', 'pill drone__state'));
    b.appendChild(top);
    var meters = el('span', 'drone__meters');
    meters.appendChild(meterBlock('Baterai'));
    meters.appendChild(meterBlock('Sinyal'));
    b.appendChild(meters);
    b.appendChild(el('span', 'drone__route d-only'));
    li.appendChild(b);
    return li;
  }

  function updateDrones(tele) {
    var list = $('drone-list');
    var active = tele.ok ? tele.drones.filter(isActive).length : 0;
    $('drone-count').textContent = !tele.ok || tele.drones.length === 0 ? '' : active ? active + ' aktif' : tele.drones.length + ' drone';
    var shown = tele.ok ? tele.drones.filter(function (d) { return matches(d.drone_id); }) : [];
    if (shown.length === 0) {
      cards = {};
      clear(list);
      list.appendChild(el('li', 'empty', !tele.ok ? 'Data drone tidak bisa dibaca dari database.'
        : tele.drones.length ? 'Tidak ada drone yang cocok dengan pencarian.' : 'Belum ada drone. Tekan tombol luncurkan.'));
      return;
    }
    // Yang tampil hanya satu baris kartu, jadi yang perlu perhatian di depan, lalu yang aktif urut nama (supaya tidak
    // berpindah-pindah), lalu sisanya dari yang terakhir melapor.
    var rank = {};
    shown.forEach(function (d, i) { rank[d.drone_id] = [{ bad: 0, warn: 1 }[levelOf(d.drone_id)], isActive(d) ? 2 : 3, i]; });
    shown.sort(function (a, b) {
      var x = rank[a.drone_id];
      var y = rank[b.drone_id];
      var ax = x[0] === undefined ? x[1] : x[0];
      var ay = y[0] === undefined ? y[1] : y[0];
      return ax !== ay ? ax - ay : ax === 3 ? x[2] - y[2] : a.drone_id < b.drone_id ? -1 : 1;
    });
    var seen = {};
    each('#drone-list > .empty', function (e) { list.removeChild(e); });
    shown.forEach(function (d, i) {
      var id = d.drone_id;
      var li = cards[id] || (cards[id] = droneCard(id));
      seen[id] = true;
      var level = levelOf(id);
      var active = isActive(d);
      var b = li.firstChild;
      b.className = 'drone' + (level ? ' is-' + level : active ? '' : ' is-stale');
      b.title = 'Klik untuk rincian dan unduh jejak';
      var top = b.children[0];
      top.children[2].textContent = d.battery === null ? '' : d.battery + '%';
      top.children[3].className = 'pill drone__state pill--' + (level || (active ? 'ok' : 'idle'));
      top.children[3].textContent = active ? (level ? 'Perhatian' : 'Aktif') : (level === 'bad' ? 'Hilang ' : '') + ago(d.contact_s) + (level === 'bad' ? '' : ' lalu');
      setMeter(b.children[1].children[0], d.battery === null ? '—' : d.battery + '%', d.battery || 0, d.battery !== null && d.battery < limits.baterai);
      setMeter(b.children[1].children[1], d.rssi === null ? '—' : d.rssi + ' dBm',
        d.rssi === null ? 0 : Math.max(0, Math.min(100, (d.rssi + 100) * 2)), d.rssi !== null && d.rssi < limits.sinyal);
      b.children[2].textContent = 'Diterima ' + (d.served_by || '—') + ' · disimpan ' + (d.db_node || '—');
      if (list.children[i] !== li) { list.insertBefore(li, list.children[i] || null); }
    });
    Object.keys(cards).forEach(function (id) {
      if (!seen[id]) { list.removeChild(cards[id]); delete cards[id]; }
    });
  }

  /** Semua tempat yang menampilkan keadaan drone. */
  function redrawDrones(data) {
    renderAlerts();
    renderHero(data);
    updateMap(data.telemetry);
    updateDrones(data.telemetry);
    refreshPop();
    refit();
  }

  $('btn-fit').addEventListener('click', function () { if (lastData) { fitMap(lastData.telemetry); } });
  $('search').addEventListener('input', function (e) {
    query = e.target.value.trim().toLowerCase();
    if (lastData) { updateMap(lastData.telemetry); updateDrones(lastData.telemetry); }
  });
  $('search').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && lastData) {
      show('map');
      setTimeout(function () { fitMap(lastData.telemetry); }, 60);
    }
  });

  // ------------------------------------------------------------------ data masuk
  var lastRecentId = 0;

  function updateStream(tele) {
    var body = $('stream');
    clear(body);
    if (!tele.ok || tele.recent.length === 0) {
      var tr = el('tr');
      var td = el('td', 'muted', tele.ok ? 'Belum ada laporan drone.' : 'Data tidak bisa dibaca dari database.');
      td.colSpan = 4;
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    var maxId = lastRecentId;
    tele.recent.forEach(function (r) {
      var row = el('tr', lastRecentId > 0 && r.id > lastRecentId ? 'is-new' : '');
      row.appendChild(el('td', '', r.time));
      var name = el('td', '', r.drone_id);
      name.title = r.drone_id;
      row.appendChild(name);
      var w = el('td');
      w.appendChild(el('span', 'pill pill--web', r.served_by || '—'));
      var d = el('td');
      d.appendChild(el('span', 'pill pill--db', r.db_node || '—'));
      row.appendChild(w);
      row.appendChild(d);
      body.appendChild(row);
      if (r.id > maxId) { maxId = r.id; }
    });
    lastRecentId = maxId;
  }

  // ------------------------------------------------------------------ linimasa kejadian
  /** kind: ok | warn | bad | info. title selalu tampil; detail hanya di mode Detail. */
  function addEvent(kind, title, detail) {
    var list = $('events');
    var li = el('li', 'event event--' + kind + ' is-new');
    li.appendChild(el('time', '', hhmmss(new Date())));
    li.appendChild(el('span', 'event__dot'));
    var txt = el('span', 'event__text');
    txt.appendChild(el('span', 'event__title', title));
    if (detail) { txt.appendChild(el('span', 'event__detail d-only', detail)); }
    li.appendChild(txt);
    list.insertBefore(li, list.firstChild);
    while (list.children.length > 60) { list.removeChild(list.lastChild); }
    if (current !== 'events' && kind !== 'info') {
      unseenEvents++;
      updateBadge();
    }
    refit();
  }

  var knownDrones = {};

  function diffEvents(prev, cur) {
    if (!prev) {
      var h = holderOf(cur);
      addEvent('info', 'Dashboard terhubung', (h ? h + ' memegang VIP' : 'Dibuka tanpa lewat VIP') +
        (cur.db.primary ? ', database utama ' + cur.db.primary + '.' : '.'));
      cur.telemetry.drones.forEach(function (d) { knownDrones[d.drone_id] = true; });
      return;
    }

    var ph = holderOf(prev);
    var ch = holderOf(cur);
    if (ph && ch && ph !== ch) {
      var first = cur.lbs.length ? cur.lbs[0].name : null;
      if (ch === first) { addEvent('ok', 'VIP kembali ke ' + ch, ph + ' kembali siaga.'); }
      else { addEvent('warn', 'VIP pindah ke ' + ch, 'Penjaga cadangan mengambil alih dari ' + ph + '.'); }
    }

    var plb = byName(prev.lbs);
    cur.lbs.forEach(function (lb) {
      var p = plb[lb.name];
      if (p && p.haproxy && !lb.haproxy) { addEvent('bad', 'HAProxy ' + lb.name + ' tidak menjawab', 'Kalau ia memegang VIP, Keepalived memindahkannya ke rekannya.'); }
      if (p && !p.haproxy && lb.haproxy) { addEvent('ok', 'HAProxy ' + lb.name + ' menjawab lagi'); }
    });

    var pw = byName(prev.webs);
    cur.webs.forEach(function (w) {
      var p = pw[w.name];
      if (!p) { addEvent('info', w.name + ' bergabung', 'Masuk daftar server aplikasi.'); return; }
      if (p.state === w.state || w.state === 'UNKNOWN' || p.state === 'UNKNOWN') { return; }
      if (w.state === 'UP') { addEvent('ok', w.name + ' sehat lagi', 'Kembali menerima permintaan.'); }
      else if (w.state === 'DOWN') { addEvent('bad', w.name + ' mati', 'Permintaan dialihkan ke server aplikasi lain.'); }
      else { addEvent('warn', w.name + ' sedang perawatan'); }
    });

    if (prev.db.ok && !cur.db.ok) { addEvent('bad', 'Status database tidak terbaca'); }
    if (!prev.db.ok && cur.db.ok) { addEvent('ok', 'Status database terbaca lagi'); }
    if (prev.db.ok && cur.db.ok) {
      if (prev.db.primary && cur.db.primary && prev.db.primary !== cur.db.primary) {
        addEvent('warn', 'Database utama pindah ke ' + cur.db.primary, 'Dari ' + prev.db.primary + ', dipilih otomatis oleh cluster.');
      }
      if (prev.db.primary && !cur.db.primary) { addEvent('bad', 'Tidak ada database utama', 'Laporan drone tidak bisa disimpan.'); }
      if (!prev.db.primary && cur.db.primary) { addEvent('ok', 'Database utama aktif lagi: ' + cur.db.primary); }

      var pm = byName(prev.db.members);
      cur.db.members.forEach(function (m) {
        var p = pm[m.name];
        if (!p) { addEvent('info', m.name + ' bergabung ke cluster'); return; }
        if (p.state === m.state) { return; }
        if (m.state === 'ONLINE') {
          addEvent('ok', m.name + ' kembali bergabung', m.role === 'PRIMARY' ? 'Sebagai database utama.' : 'Sebagai cadangan.');
        } else if (m.state === 'RECOVERING') {
          addEvent('warn', m.name + ' sedang pulih', 'Menyusul data yang tertinggal.');
        } else if (p.state === 'ONLINE') {
          addEvent('bad', m.name + ' keluar dari cluster', 'Node database lain tetap melayani.');
        }
      });
      Object.keys(pm).forEach(function (name) {
        if (!cur.db.members.some(function (m) { return m.name === name; })) {
          addEvent('info', name + ' dikeluarkan dari cluster');
        }
      });
    }

    cur.telemetry.drones.forEach(function (d) {
      if (!knownDrones[d.drone_id] && isActive(d)) {
        addEvent('info', 'Drone ' + d.drone_id + ' mulai melapor');
      }
      knownDrones[d.drone_id] = true;
    });
  }

  // ------------------------------------------------------------------ panduan
  each('[role="tab"][data-guide]', function (t) {
    t.addEventListener('click', function () {
      var g = t.getAttribute('data-guide');
      each('[role="tab"][data-guide]', function (x) { x.setAttribute('aria-selected', String(x === t)); });
      each('.guide-panel', function (p) { p.hidden = p.getAttribute('data-guide') !== g; });
      closePop();
      if (g === 'test') { ujiCheck(); }
      refit();
    });
  });

  each('.step', function (s, i) {
    var key = 'step:' + i;
    s.setAttribute('data-pop-key', key);
    s.addEventListener('click', function () {
      togglePop(s, key, function () {
        return {
          title: s.querySelector('strong').textContent,
          lines: [s.querySelector('.step__short').textContent, s.querySelector('.step__long').textContent],
          analogy: s.querySelector('em').textContent
        };
      });
    });
  });

  function setVar(name, value) {
    each('[data-var="' + name + '"]', function (e) { if (e.textContent !== value) { e.textContent = value; } });
  }

  /** Perintah uji failover memakai nama node yang sedang bertugas (pemegang VIP, database utama). */
  function renderGuideVars(data) {
    var holder = holderOf(data) || (data.lbs[0] ? data.lbs[0].name : 'lb1');
    var other = data.lbs.filter(function (lb) { return lb.name !== holder; })[0];
    setVar('lb', holder);
    setVar('lb-other', other ? other.name : 'lb2');
    if (data.db.primary) { setVar('primary', data.db.primary); }
    renderResilience(data);
  }

  /**
   * "Ketahanan saat ini": berapa node lagi yang boleh mati per lapisan sementara layanan tetap jalan.
   * LB & web: cukup 1 yang hidup → toleransi = hidup − 1. DB: butuh mayoritas → toleransi = online − quorum.
   * (Keepalived tidak terlihat dari sini; LB dihitung dari HAProxy yang menjawab.)
   */
  function renderResilience(data) {
    var lbUp = data.lbs.filter(function (lb) { return lb.haproxy; }).length;
    var webUp = data.webs.filter(function (w) { return w.state === 'UP'; }).length;
    var q = data.db.quorum;
    var dbDown = !data.db.ok || !data.db.primary || !q;
    var layers = {
      lb: lbUp === 0 ? null : lbUp - 1,
      web: webUp === 0 ? null : webUp - 1,
      db: dbDown ? null : Math.max(0, q.online - q.need)
    };
    Object.keys(layers).forEach(function (k) {
      var li = document.querySelector('[data-resil="' + k + '"]');
      var tol = layers[k];
      li.className = tol === null ? 'is-bad' : tol > 0 ? 'is-ok' : 'is-warn';
      li.querySelector('b').textContent = tol === null ? 'mati' : tol > 0 ? 'tahan ' + tol + ' mati' : 'tanpa cadangan';
    });
  }

  // ------------------------------------------------------------------ tombol uji failover (lewat ctrl)
  /*
   * Kalau layanan uji di ctrl (role uji_api) bisa dihubungi dari browser ini, tab "Uji failover" menampilkan
   * tombol. Tombol tidak mematikan apa pun sendiri: ia meminta ctrl menjalankan `sudo systemctl stop|start`
   * di satu node lewat SSH, perintah yang sama dengan uji dari terminal. Ctrl juga yang menolak aksi yang
   * membuat satu lapisan tanpa cadangan. Kalau ctrl tidak menjawab, tab kembali menampilkan perintah terminal.
   */
  var uji = { url: null, live: false, data: null, running: null, checking: false };
  var UJI_SERVICE = { web: 'apache2', lb: 'keepalived', db: 'mysql' };

  function secs(ms) { return (ms / 1000).toFixed(1).replace('.', ',') + ' detik'; }

  function ujiFetch(path, opts, ms) {
    var ac = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ac) { ac.abort(); } }, ms);
    opts.cache = 'no-store';
    if (ac) { opts.signal = ac.signal; }
    return fetch(uji.url + path, opts)
      .then(function (r) { return r.json().then(function (body) { return { code: r.status, body: body }; }); })
      .then(function (res) { clearTimeout(timer); return res; }, function (e) { clearTimeout(timer); throw e; });
  }

  function ujiPanelOpen() {
    return current === 'guide' && !document.hidden &&
      !document.querySelector('.guide-panel[data-guide="test"]').hidden;
  }

  /** Tanya ctrl status layanan tiap node. Gagal / ditolak → tab memakai perintah terminal. */
  function ujiCheck() {
    if (!uji.url || uji.checking) { return; }
    uji.checking = true;
    ujiFetch('/status', {}, 6000)
      .then(function (res) {
        if (res.code !== 200 || !res.body || !res.body.ok) { throw new Error('HTTP ' + res.code); }
        uji.data = res.body;
        return true;
      })
      .catch(function () { return false; })
      .then(function (ok) {
        uji.checking = false;
        if (uji.live !== ok) {
          uji.live = ok;
          $('tests-card').classList.toggle('is-live', ok);
        }
        renderUji();
        refit();
      });
  }

  /** Node yang layanannya sedang mati di satu lapisan (menurut ctrl), atau null. */
  function ujiDown(id) {
    if (!uji.live || !uji.data) { return null; }
    var layer = uji.data.layers.filter(function (l) { return l.id === id; })[0];
    if (!layer) { return null; }
    var n = layer.nodes.filter(function (x) { return x.states[layer.service] !== 'active'; })[0];
    return n ? n.name : null;
  }

  function ujiAnyDown() {
    return !!uji.data && uji.data.layers.some(function (l) {
      return l.nodes.some(function (n) {
        return Object.keys(n.states).some(function (u) { return n.states[u] !== 'active'; });
      });
    });
  }

  /**
   * Isi tiap baris: kalau ada node yang mati di lapisan itu → tombol "Nyalakan" untuk node tersebut.
   * Kalau tidak → "Matikan" web2, LB pemegang VIP, atau database utama (sama dengan perintah terminal).
   */
  function ujiPlan(data) {
    var plan = {};
    var lbs = data.lbs.map(function (x) { return x.name; });
    var webs = data.webs.map(function (x) { return x.name; });

    var down = ujiDown('web');
    if (down) {
      plan.web = { verb: 'start', node: down, res: [{ b: down }, ' hijau lagi dan kembali menerima beban'] };
    } else {
      var w = webs[1] || webs[0] || 'web2';
      plan.web = { verb: 'stop', node: w, res: [{ b: w }, ' merah, bebannya pindah ke web lain'] };
    }

    down = ujiDown('lb');
    if (down) {
      plan.lb = { verb: 'start', node: down, res: down === lbs[0] ? ['VIP kembali ke ', { b: down }] : [{ b: down }, ' kembali siaga'] };
    } else {
      var h = holderOf(data) || lbs[0] || 'lb1';
      var other = lbs.filter(function (n) { return n !== h; })[0] || 'lb2';
      plan.lb = { verb: 'stop', node: h, res: ['Jalur pindah ke ', { b: other }, ' dalam ±1 detik'] };
    }

    down = ujiDown('db');
    if (down) {
      plan.db = { verb: 'start', node: down, res: [{ b: down }, ' bergabung lagi sebagai cadangan'] };
    } else if (!data.db.ok || !data.db.primary) {
      plan.db = { verb: 'stop', node: data.db.primary || 'db1', blocked: true, res: ['Database belum sehat'] };
    } else {
      var waiting = data.db.members.filter(function (m) { return m.state !== 'ONLINE'; }).map(function (m) { return m.name; });
      plan.db = waiting.length
        ? { verb: 'stop', node: data.db.primary, blocked: true, res: ['Tunggu ', { b: waiting.join(', ') }, ' selesai pulih'] }
        : { verb: 'stop', node: data.db.primary, res: ['Label "Utama" pindah ke DB lain'] };
    }
    Object.keys(plan).forEach(function (k) { plan[k].service = UJI_SERVICE[k]; });
    return plan;
  }

  /** parts: teks biasa atau {b: teks tebal}. Hanya dibangun ulang kalau isinya berubah. */
  function setParts(host, parts) {
    var key = JSON.stringify(parts);
    if (host.getAttribute('data-key') === key) { return; }
    host.setAttribute('data-key', key);
    clear(host);
    parts.forEach(function (p) { host.appendChild(typeof p === 'string' ? document.createTextNode(p) : el('b', '', p.b)); });
  }

  function ujiCommand(a) { return 'ssh ' + a.node + ' sudo systemctl ' + a.verb + ' ' + a.service; }

  function renderUji() {
    if (!lastData) { return; }
    var plan = ujiPlan(lastData);
    var busy = !!uji.running || !!(uji.data && uji.data.busy);
    each('.tests li[data-layer]', function (li) {
      var a = plan[li.getAttribute('data-layer')];
      var btn = li.querySelector('.tests__btn');
      var mine = !!uji.running && uji.running.node === a.node;
      btn._uji = a;
      var cls = 'btn tests__btn live-only ' + (a.verb === 'stop' ? 'btn--danger' : 'btn--revive') + (mine ? ' is-busy' : '');
      if (btn.className !== cls) { btn.className = cls; }
      setIcon(btn.querySelector('[data-icon]'), a.verb === 'stop' ? 'stop' : 'play');
      var label = mine
        ? (a.verb === 'stop' ? 'Mematikan ' : 'Menyalakan ') + a.node + '…'
        : (a.verb === 'stop' ? 'Matikan ' : 'Nyalakan ') + a.node;
      var lbl = btn.querySelector('.tests__lbl');
      if (lbl.textContent !== label) { lbl.textContent = label; }
      btn.disabled = !uji.live || busy || !!a.blocked;
      var code = li.querySelector('.tests__cmd');
      var cmd = ujiCommand(a);
      if (code.textContent !== cmd) { code.textContent = cmd; }
      setParts(li.querySelector('.tests__res'), a.res);
    });
    var restore = $('btn-restore');
    restore.disabled = !uji.live || busy || !ujiAnyDown();
    restore.textContent = uji.running && uji.running.verb === 'pulihkan' ? 'Memulihkan…' : 'Pulihkan semua';
  }

  function ujiLog(kind, title, cmd, extra) {
    var p = $('tests-log');
    p.hidden = false;
    p.className = 'tests-log live-only is-' + kind;
    clear(p);
    p.appendChild(el('b', '', title));
    if (cmd) { p.appendChild(el('code', '', cmd)); }
    if (extra) { p.appendChild(el('span', '', extra)); }
    refit();
  }

  function ujiRun(a) {
    var restore = a.verb === 'pulihkan';
    var cmd = restore ? null : ujiCommand(a);
    uji.running = a;
    ujiLog('run', restore ? 'Memulihkan semua layanan…' : (a.verb === 'stop' ? 'Mematikan ' : 'Menyalakan ') + a.node + '…', cmd);
    // Dicatat saat diklik, supaya di linimasa sebab (uji) muncul sebelum akibatnya (web mati, VIP pindah, ...).
    addEvent('info', restore ? 'Uji: pulihkan semua' : 'Uji: ' + (a.verb === 'stop' ? 'matikan ' : 'nyalakan ') + a.node,
      restore ? 'Lewat tombol dashboard: ctrl menyalakan lagi semua layanan yang mati.'
        : 'Lewat tombol dashboard: ctrl menjalankan ' + cmd + '.');
    renderUji();
    var t0 = Date.now();
    ujiFetch('/aksi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aksi: a.verb, node: restore ? null : a.node })
    }, 180000)
      .then(function (res) {
        var b = res.body || {};
        if (res.code === 200 && b.ok) {
          ujiLog('ok', b.pesan, cmd, b.detik !== undefined ? secs(Date.now() - t0) : null);
        } else {
          var why = b.pesan || 'Gagal (HTTP ' + res.code + ').';
          ujiLog('bad', (res.code === 409 ? 'Ditolak: ' : '') + why, cmd);
          addEvent('info', res.code === 409 ? 'Uji ditolak' : 'Uji gagal', why);
        }
      })
      .catch(function () {
        ujiLog('bad', 'ctrl tidak menjawab. Coba lagi, atau pakai perintah terminal.', cmd);
        addEvent('info', 'Uji gagal', 'ctrl tidak menjawab.');
      })
      .then(function () { uji.running = null; renderUji(); ujiCheck(); });
  }

  each('.tests__btn', function (btn) {
    btn.addEventListener('click', function () {
      if (btn._uji && !uji.running) { ujiRun(btn._uji); }
    });
  });
  $('btn-restore').addEventListener('click', function () {
    if (!uji.running) { ujiRun({ verb: 'pulihkan' }); }
  });
  setInterval(function () { if (ujiPanelOpen()) { ujiCheck(); } }, 2000);

  // ------------------------------------------------------------------ polling status
  var polling = false;
  var pollTimer = null;
  var hiddenAt = null;      // sejak kapan tab ini tersembunyi
  var prev = null;
  var failSince = null;
  var statsLinksDone = false;

  function setConn(ok, text) {
    $('conn').className = 'conn ' + (ok ? 'is-ok' : 'is-bad');
    $('conn').title = text;
    $('conn-text').textContent = text;
  }

  function renderLinks(data) {
    if (statsLinksDone || !data.lbs.length) { return; }
    statsLinksDone = true;
    var box = $('stats-links');
    data.lbs.forEach(function (lb) {
      var a = el('a', '', lb.name);
      a.href = 'http://' + lb.ip + ':' + lb.stats_port + '/stats';
      a.target = '_blank';
      a.rel = 'noopener';
      box.appendChild(a);
    });
    var holder = data.lbs.filter(function (lb) { return lb.vip; })[0] || data.lbs[0];
    $('rail-stats').href = 'http://' + holder.ip + ':' + holder.stats_port + '/stats';
  }

  /**
   * Tiap web server menyimpan jawabannya ±1 detik (api/status.php), jadi web yang berbeda bisa menjawab dengan isi yang
   * umurnya berbeda. Isi yang dibaca lebih dulu dari yang sudah tampil dibuang supaya drone dan status server tidak mundur;
   * yang dipakai dari jawaban itu hanya jalurnya. Selisih di atas 5 detik berarti jam servernya yang salah: terima saja.
   */
  function newest(data) {
    if (!lastData || data.data_ms >= lastData.data_ms || lastData.data_ms - data.data_ms > 5000) { return data; }
    return Object.assign({}, lastData, {
      served_by: data.served_by,
      via_lb: data.via_lb,
      lbs: lastData.lbs.map(function (lb) { return Object.assign({}, lb, { vip: lb.name === data.via_lb }); })
    });
  }

  function onData(answer, rtt) {
    var data = newest(answer);
    if (data.peringatan) { limits = data.peringatan; }
    rttHistory.push(rtt);
    if (rttHistory.length > 40) { rttHistory.shift(); }
    if (failSince !== null) {
      addEvent('ok', 'Kontak pulih', 'Setelah ' + ((Date.now() - failSince) / 1000).toFixed(1).replace('.', ',') + ' detik tanpa jawaban.');
      failSince = null;
      troubleAt = Date.now();
    }
    var tr = traffic(data);
    lastData = data;
    lastTraffic = tr;
    diffEvents(prev, data);
    checkAlerts(data);
    renderHero(data);
    renderLegend(tr);
    renderChart();
    renderMinis(data, tr);
    renderServers(data, tr);
    renderSpot(data, rtt);
    renderLinks(data);
    renderGuideVars(data);
    if (data.uji_api && uji.url !== data.uji_api) { uji.url = data.uji_api; ujiCheck(); }
    renderUji();
    updateMap(data.telemetry);
    updateDrones(data.telemetry);
    updateStream(data.telemetry);
    setConn(true, 'terhubung · ' + rtt + ' ms');
    prev = data;
    refit();
  }

  function onFail() {
    if (failSince === null) {
      failSince = Date.now();
      addEvent('bad', 'Kontak terputus', 'VIP tidak menjawab dashboard.');
    }
    setHero('bad', 'Tidak ada jawaban', 'VIP ' + (lastData && lastData.vip ? lastData.vip : '') + ' tidak menjawab. Mencoba lagi…',
      'Kalau lebih dari beberapa detik, kedua penjaga pintu mungkin mati.');
    setConn(false, 'terputus');
    refit();
  }

  /** Pertanyaan berikutnya. Tab yang tersembunyi berhenti, kecuali suara peringatan menyala. */
  function schedule(ms) {
    clearTimeout(pollTimer);
    if (document.hidden) {
      if (!sound) { return; }
      ms = POLL_HIDDEN_MS;
    }
    pollTimer = setTimeout(poll, ms);
  }

  function poll() {
    if (polling) { return; }
    polling = true;
    var started = Date.now();
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { ctrl.abort(); } }, 3500);
    fetch('api/status.php', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (!r.ok) { throw new Error('HTTP ' + r.status); }
        return r.json();
      })
      .then(function (data) {
        clearTimeout(timer);
        onData(data, Date.now() - started);
      }, function () {
        clearTimeout(timer);
        onFail();
      })
      .catch(function (err) {
        // galat di kode tampilan: catat di konsol, jangan dianggap "kontak terputus"
        if (window.console) { console.error(err); }
      })
      .then(function () {
        polling = false;
        schedule(Math.max(0, POLL_MS - (Date.now() - started)));
      });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenAt = Date.now();
      schedule(0);
      return;
    }
    var away = hiddenAt === null ? 0 : (Date.now() - hiddenAt) / 1000;
    if (away > 30 && !sound) {
      addEvent('info', 'Tab dibuka lagi', 'Selama ' + ago(away) + ' tersembunyi dashboard tidak bertanya ke server.');
    }
    clearTimeout(pollTimer);
    poll();
  });

  // ------------------------------------------------------------------ simulasi drone di browser
  // Pola pencarian "kotak melebar" (expanding square), pola standar SAR: sisi 1, 1, 2, 2, 3, 3, ...
  var UNIT = 0.0006;    // panjang sisi dasar dalam derajat (±65 m)
  var STEP = 0.00015;   // jarak tempuh per detik (±16 m/s)
  var DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // utara, timur, selatan, barat (dlat, dlon)
  var OUTBOX_MAX = 300;    // laporan yang disimpan tiap drone (5 menit); kalau penuh, yang tertua dibuang
  var BURST_MAX = 5;       // laporan per detik per drone saat menghabiskan antrean; kuota di HAProxy 10 per detik
  var DRAIN_MS = 30000;    // setelah simulasi berakhir, sisa antrean masih dikirim paling lama selama ini
  var sim = { running: false, draining: false, timer: null, drones: [], sent: 0, waiting: false, endAt: 0, reason: '',
    tokens: null, asking: false };
  var SIM_BUTTONS = ['btn-sim-hero', 'btn-sim-map', 'btn-sim-spot'];

  function simAdvance(d) {
    d.lat += DIRS[d.dir][0] * STEP;
    d.lon += DIRS[d.dir][1] * STEP;
    d.progress += STEP;
    if (d.progress >= d.legLen * UNIT) {
      d.progress = 0;
      d.dir = (d.dir + 1) % 4;
      d.leg++;
      d.legLen = Math.floor(d.leg / 2) + 1;
    }
    d.battery = Math.max(5, d.battery - 0.08);
    var distM = Math.sqrt(Math.pow(d.lat - BASE.lat, 2) + Math.pow(d.lon - BASE.lon, 2)) * 111000;
    d.rssi = Math.max(-95, Math.round(-45 - distM / 25 - Math.random() * 4));
  }

  // Laporan masuk antrean drone dulu, dan baru dihapus setelah server menjawab "tersimpan".
  function simReport(d) {
    if (d.outbox.length >= OUTBOX_MAX) { d.outbox.shift(); }
    d.outbox.push({
      at: performance.now(),
      body: {
        msg_id: window.crypto.randomUUID(),
        drone_id: d.id,
        lat: Math.round(d.lat * 1e6) / 1e6,
        lon: Math.round(d.lon * 1e6) / 1e6,
        battery: Math.round(d.battery),
        rssi: d.rssi
      }
    });
  }

  // Kirim antrean satu drone, mulai dari yang tertua. Berhenti di kegagalan pertama; simTick berikutnya mencoba lagi
  // dengan msg_id yang sama, jadi laporan yang ternyata sudah tersimpan tidak tercatat dua kali.
  function simSend(d) {
    if (d.inflight || d.outbox.length === 0 || d.burst >= BURST_MAX) { return; }
    d.burst++;
    var report = d.outbox[0];
    var ctrl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) { ctrl.abort(); } }, 2500);
    report.body.age_s = Math.round(performance.now() - report.at) / 1000;
    d.inflight = true;
    fetch('api/telemetry.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Drone-Token': sim.tokens[d.id] },
      body: JSON.stringify(report.body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok || !body.ok) { throw new Error('gagal'); }
        return body.db_node;
      });
    }).then(function (node) {
      if (d.outbox[0] === report) {   // bisa sudah bergeser kalau antrean penuh atau simulasi dimulai lagi
        d.outbox.shift();
        sim.sent++;
      }
      if (sim.waiting && simQueued() === 0) {
        sim.waiting = false;
        addEvent('ok', 'Laporan tertunda sudah masuk semua', 'Tidak ada yang hilang. Sekarang disimpan di ' + node + '.');
      }
      return true;
    }, function () {
      if (!sim.waiting) {
        sim.waiting = true;
        addEvent('warn', 'Laporan ' + d.id + ' tertunda', 'Disimpan dulu di drone, lalu dikirim ulang otomatis.');
      }
      return false;
    }).then(function (stored) {
      clearTimeout(t);
      d.inflight = false;
      if (stored) { simSend(d); }
    });
  }

  function simQueued() {
    return sim.drones.reduce(function (n, d) { return n + d.outbox.length; }, 0);
  }

  // Laporan yang sedang dalam perjalanan (satu per drone) belum dihitung menunggu, kecuali memang sedang tertunda.
  function simCounts() {
    var n = simQueued();
    return fmt(sim.sent) + ' tersimpan' + (n > 0 && (sim.waiting || sim.draining) ? ' · ' + fmt(n) + ' menunggu' : '');
  }

  function simLabel(text, running) {
    SIM_BUTTONS.forEach(function (id) {
      var b = $(id);
      b.classList.toggle('is-running', running);
      var ic = b.querySelector('[data-icon]');
      if (ic) { setIcon(ic, running ? 'stop' : 'play'); }
      var lab = b.querySelector('.sim-label');
      if (lab) { lab.textContent = text; }
    });
  }

  function simStatus(text) {
    var p = $('sim-text');
    p.textContent = text;
    p.hidden = false;
  }

  function simTick() {
    sim.drones.forEach(function (d) { d.burst = 0; });
    if (sim.draining) {
      sim.drones.forEach(simSend);
      if (simQueued() === 0 || Date.now() >= sim.endAt) { simFinish(); } else { simStatus(sim.reason + ' · ' + simCounts()); }
      return;
    }
    if (Date.now() >= sim.endAt) {
      simStop('Simulasi selesai (' + SIM_MINUTES + ' menit)');
      return;
    }
    sim.drones.forEach(function (d) {
      simAdvance(d);
      simReport(d);
      simSend(d);
    });
    var left = Math.max(0, Math.round((sim.endAt - Date.now()) / 1000));
    var clock = Math.floor(left / 60) + ':' + pad(left % 60);
    simLabel('Hentikan simulasi (' + clock + ')', true);
    simStatus('Simulasi berjalan · ' + simCounts() + ' · sisa ' + clock);
  }

  // Token drone simulasi diminta ke ctrl, yang hanya memberikannya ke laptop lab. Tidak ditaruh di halaman ini, karena
  // halaman ini bisa dibuka siapa saja.
  function simLaunch() {
    if (sim.tokens) { simStart(); return; }
    if (sim.asking) { return; }
    sim.asking = true;
    (uji.url ? ujiFetch('/token-simulasi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, 6000)
      : Promise.reject(new Error('alamat ctrl belum diketahui')))
      .then(function (res) {
        if (res.code !== 200 || !res.body.ok) { throw new Error('HTTP ' + res.code); }
        sim.tokens = res.body.token;
        sim.asking = false;
        simStart();
      })
      .catch(function () {
        sim.asking = false;
        simLabel('Hanya dari laptop lab', false);
        addEvent('warn', 'Simulasi tidak dimulai', 'Token drone simulasi hanya diberikan ctrl ke laptop lab.');
      });
  }

  function simStart() {
    var starts = [[0.0016, -0.0021], [-0.0019, 0.0013], [0.0023, 0.0022]];
    sim.drones = starts.map(function (o, i) {
      return { id: 'ELANG-' + (i + 1), lat: BASE.lat + o[0], lon: BASE.lon + o[1], dir: i % 4, leg: 0, legLen: 1, progress: 0, battery: 100 - i * 6, rssi: -50, inflight: false, burst: 0,
        outbox: sim.drones[i] ? sim.drones[i].outbox : [] };   // sisa antrean simulasi sebelumnya ikut dikirim
    });
    clearInterval(sim.timer);   // simulasi sebelumnya mungkin masih mengirim sisa antreannya
    sim.sent = 0;
    sim.waiting = simQueued() > 0;
    sim.draining = false;
    sim.endAt = Date.now() + SIM_MINUTES * 60 * 1000;
    sim.running = true;
    sim.timer = setInterval(simTick, 1000);
    addEvent('info', 'Simulasi 3 drone dimulai', 'ELANG-1..3, dikirim dari browser ini lewat VIP.');
    fittedOnce = false;
    simTick();
  }

  // Drone berhenti terbang, tetapi laporan yang masih di antrean tetap dikirim dulu (simTick mode draining).
  function simStop(reason) {
    sim.running = false;
    sim.draining = true;
    sim.reason = reason;
    sim.endAt = Date.now() + DRAIN_MS;
    simLabel('Luncurkan drone simulasi', false);
    simTick();
  }

  function simFinish() {
    clearInterval(sim.timer);
    sim.draining = false;
    sim.drones.forEach(function (d) { markFinished(d.id, Date.now() / 1000); });
    var lost = simQueued();
    simStatus(sim.reason + ' · ' + fmt(sim.sent) + ' tersimpan' + (lost ? ' · ' + fmt(lost) + ' tidak terkirim' : ''));
    addEvent(lost ? 'warn' : 'info', sim.reason,
      fmt(sim.sent) + ' laporan tersimpan, ' + (lost ? fmt(lost) + ' tidak terkirim.' : 'tidak ada yang hilang.'));
  }

  SIM_BUTTONS.forEach(function (id) {
    $(id).addEventListener('click', function () {
      if (sim.running) { simStop('Simulasi dihentikan'); } else { simLaunch(); }
    });
  });

  // ------------------------------------------------------------------ popover penjelasan
  var pop = { key: null, anchor: null, get: null };

  /** Bangun ulang satu bagian hanya kalau isinya berubah: tombol yang diganti di tengah klik membuat kliknya hilang. */
  function fillPart(id, content, build) {
    var box = $(id);
    var key = JSON.stringify(content);
    if (box.getAttribute('data-key') === key) { return; }
    box.setAttribute('data-key', key);
    clear(box);
    build(box);
  }

  function popButton(a) {
    var b = el(a.href ? 'a' : 'button', 'btn btn--ghost', a.label);
    if (a.href) { b.href = a.href; b.setAttribute('download', ''); } else { b.type = 'button'; b.addEventListener('click', a.run); }
    return b;
  }

  /** c: title, meta, lines, analogy (teks); list: [{level, name, text, label, run}]; actions: [{label, href | run}]. */
  function fillPop(c) {
    $('pop-title').textContent = c.title;
    fillPart('pop-body', [c.meta, c.lines, c.analogy], function (body) {
      if (c.meta) { body.appendChild(el('p', 'pop__meta', c.meta)); }
      (c.lines || []).forEach(function (t) { if (t) { body.appendChild(el('p', '', t)); } });
      if (c.analogy) { body.appendChild(el('em', '', c.analogy)); }
    });
    fillPart('pop-list', c.list || [], function (box) {
      (c.list || []).forEach(function (a) {
        var li = el('li', 'is-' + a.level);
        li.appendChild(el('i'));
        var txt = el('span');
        txt.appendChild(el('b', '', a.name));
        txt.appendChild(document.createTextNode(' ' + a.text));
        li.appendChild(txt);
        li.appendChild(popButton(a));
        box.appendChild(li);
      });
    });
    fillPart('pop-acts', c.actions || [], function (box) {
      (c.actions || []).forEach(function (a) { box.appendChild(popButton(a)); });
    });
  }

  /** Elemen pemilik kotak penjelasan. Dicari dengan perbandingan, bukan selector: nama drone bisa berisi tanda kutip. */
  function popAnchor(key) {
    return Array.prototype.filter.call(document.querySelectorAll('[data-pop-key]'), function (e) {
      return e.getAttribute('data-pop-key') === key;
    })[0];
  }

  function togglePop(anchor, key, get) {
    if (pop.key === key) { closePop(); return; }
    var c = get();
    if (!c) { return; }
    closePop();
    pop.key = key;
    pop.anchor = anchor;
    pop.get = get;
    anchor.setAttribute('aria-expanded', 'true');
    fillPop(c);
    $('pop').hidden = false;
    placePop();
  }

  function refreshPop() {
    if (!pop.key) { return; }
    var anchor = popAnchor(pop.key);
    var c = anchor ? pop.get() : null;
    if (!c) { closePop(); return; }
    pop.anchor = anchor;
    fillPop(c);
    placePop();
  }

  function closePop() {
    if (pop.anchor) { pop.anchor.removeAttribute('aria-expanded'); }
    pop.key = null;
    pop.anchor = null;
    pop.get = null;
    $('pop').hidden = true;
  }

  /** PC: di samping elemen yang diklik (kiri kalau elemen di separuh kanan layar). HP: lembar di atas menu bawah (CSS). */
  function placePop() {
    var p = $('pop');
    if (p.hidden || !pop.anchor) { return; }
    if (window.innerWidth <= 760) { p.style.left = ''; p.style.top = ''; return; }
    var r = pop.anchor.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) { closePop(); return; }   // elemennya sedang tersembunyi
    var w = p.offsetWidth;
    var h = p.offsetHeight;
    var m = 12;
    var left = r.left + r.width / 2 > window.innerWidth / 2 ? r.left - w - m : r.right + m;
    left = Math.max(m, Math.min(left, window.innerWidth - w - m));
    var top = Math.max(m, Math.min(r.top, window.innerHeight - h - m));
    p.style.left = Math.round(left) + 'px';
    p.style.top = Math.round(top) + 'px';
  }

  $('pop-close').addEventListener('click', closePop);
  document.addEventListener('click', function (e) {
    // composedPath: tombol di dalam kotak bisa sudah dibuang dari halaman oleh kliknya sendiri.
    var inside = e.composedPath().some(function (n) { return n.id === 'pop' || (n.hasAttribute && n.hasAttribute('data-pop-key')); });
    if (pop.key && !inside) { closePop(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closePop(); } });

  // ------------------------------------------------------------------ muat satu layar (tanpa scroll)
  function overflows(box) { return box.scrollHeight > box.clientHeight + 1; }

  /** Kalau isi kotak lebih tinggi dari ruangnya: .is-tight (teks detail hilang, jarak rapat); masih tidak muat → scroll di dalam kotak. */
  function fitBox(box) {
    if (!box || box.offsetParent === null) { return; }
    box.classList.remove('is-tight', 'is-scroll');
    if (overflows(box)) {
      box.classList.add('is-tight');
      if (overflows(box)) { box.classList.add('is-scroll'); }
    }
  }

  /** Daftar yang tumbuh (kejadian, data masuk): sembunyikan baris yang tidak muat; yang terbaru ada di atas. */
  function fitList(box, items) {
    if (!box || box.offsetParent === null) { return; }
    var i;
    for (i = 0; i < items.length; i++) { items[i].hidden = false; }
    var limit = box.getBoundingClientRect().bottom + 1;
    for (i = 0; i < items.length; i++) {
      if (items[i].getBoundingClientRect().bottom > limit) { break; }
    }
    for (; i < items.length; i++) { items[i].hidden = true; }
  }

  var fitQueued = false;
  function refit() {
    if (fitQueued) { return; }
    fitQueued = true;
    requestAnimationFrame(function () {
      fitQueued = false;
      fitBox(document.querySelector('.view.is-active'));
      fitBox($('side'));
      fitList($('events'), $('events').children);
      fitList($('stream-box'), $('stream').children);
      // Kartu drone di luar baris yang terlihat tidak boleh kebagian fokus tombol Tab.
      var end = $('drone-list').getBoundingClientRect().bottom - 4;
      each('.drone', function (b) { b.tabIndex = b.getBoundingClientRect().top < end ? 0 : -1; });
      placePop();
    });
  }
  window.addEventListener('resize', refit);

  syncModeButtons();
  syncTheme();
  renderAlerts();
  show(viewFromHash());
  poll();
}());
