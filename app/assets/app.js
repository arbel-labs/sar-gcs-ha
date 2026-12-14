/*
 * Dashboard GCS SAR — logika tampilan.
 *   - tiap ±1 detik: GET api/status.php lewat VIP → perbarui ringkasan, grafik, daftar server, peta, data masuk
 *   - bandingkan dengan kondisi sebelumnya → catat kejadian (VIP pindah, web mati, database utama berganti, ...)
 *   - tombol simulasi: 3 drone di browser ini mengirim POST api/telemetry.php tiap detik
 * Teks dari server SELALU dimasukkan dengan textContent (bukan innerHTML), karena drone_id bisa diisi siapa saja.
 * innerHTML hanya dipakai untuk ikon SVG statis di bawah.
 */
(function () {
  'use strict';

  var POLL_MS = 1000;
  var ACTIVE_S = 10;                               // drone dianggap aktif kalau laporan terakhir < 10 s
  var BASE = { lat: -6.2088, lon: 106.8456 };      // posko; sama dengan titik awal tests/drone_sim.py
  var SIM_MINUTES = 5;
  var SERIES_COLORS = ['#f2a3c6', '#7fa6f7', '#9b8cf5', '#5ad1c5', '#fbbf77', '#f87171'];

  var ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.2 2.8 11h2.7v9h5v-6h3v6h5v-9h2.7z"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M9 4 3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 22a2.5 2.5 0 0 0 2.4-2h-4.8a2.5 2.5 0 0 0 2.4 2zm7-6V11a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 6.3C10.3 5 7.9 4.5 5 4.5c-.9 0-1.8.1-2.5.2V19c.7-.1 1.6-.2 2.5-.2 2.9 0 5.3.6 7 1.9 1.7-1.3 4.1-1.9 7-1.9.9 0 1.8.1 2.5.2V4.7c-.7-.1-1.6-.2-2.5-.2-2.9 0-5.3.5-7 1.8z"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.8L8.5 3.9A1 1 0 0 0 7 4.8z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 6-6 6 6 6"/></svg>',
    route: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    lb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12.5l2.4 2.4 4.6-5"/></svg>',
    web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>',
    db: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/></svg>'
  };

  // ------------------------------------------------------------------ util
  function $(id) { return document.getElementById(id); }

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

  Array.prototype.forEach.call(document.querySelectorAll('[data-icon]'), function (e) {
    e.innerHTML = ICONS[e.getAttribute('data-icon')] || '';
  });

  // ------------------------------------------------------------------ navigasi
  var VIEWS = ['home', 'map', 'events', 'guide'];
  // Nama di alamat (#peta, ...) sengaja beda dari id elemen, supaya browser tidak menggulung ke elemen itu.
  var HASH = { home: 'ringkasan', map: 'peta', events: 'kejadian', guide: 'panduan' };

  function viewFromHash() {
    var h = (location.hash || '').slice(1);
    for (var k in HASH) { if (HASH[k] === h) { return k; } }
    return 'home';
  }
  var current = 'home';
  var unseenEvents = 0;

  function show(view) {
    if (VIEWS.indexOf(view) < 0) { view = 'home'; }
    current = view;
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
      v.classList.toggle('is-active', v.getAttribute('data-view') === view);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.rail__btn[data-view]'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-view') === view);
    });
    if (view === 'events') { unseenEvents = 0; updateBadge(); }
    if (view === 'map' && map) { setTimeout(function () { map.invalidateSize(); }, 30); }
    if (view === 'home') { renderChart(); }
    if (location.hash !== '#' + HASH[view]) { history.replaceState(null, '', '#' + HASH[view]); }
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-view].rail__btn, [data-goto]');
    if (t) { show(t.getAttribute('data-view') || t.getAttribute('data-goto')); }
  });
  $('seam').addEventListener('click', function () {
    $('shell').classList.toggle('is-collapsed');
    setTimeout(function () { renderChart(); if (map) { map.invalidateSize(); } }, 50);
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
  var lastData = null;
  var lastTraffic = null;
  var hoverIdx = null;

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
    if (W < 50 || H < 50) { return; }
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    clear(svg);

    var n = tr.times.length;
    var left = 10;
    var right = W - 46;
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

    // label sumbu Y di kanan
    for (var g = 1; g <= 4; g++) {
      var v = (yMax / 4) * g;
      var lbl = svgEl('text', { x: W - 4, y: Y(v) + 4, 'text-anchor': 'end', class: 'chart__ylabel' });
      lbl.textContent = (Math.round(v * 10) / 10).toLocaleString('id-ID');
      svg.appendChild(lbl);
    }

    if (n === 0) { return; }
    var idx = hoverIdx === null ? n - 1 : Math.min(hoverIdx, n - 1);

    // kolom sorotan
    var colW = Math.max(26, Math.min(70, step * 0.8));
    svg.appendChild(svgEl('rect', {
      x: X(idx) - colW / 2, y: top - 10, width: colW, height: bottom - top + 14, rx: 16,
      fill: 'rgba(255,255,255,0.055)', stroke: 'rgba(255,255,255,0.06)'
    }));

    tr.names.forEach(function (nm, si) {
      var color = SERIES_COLORS[si % SERIES_COLORS.length];
      var gid = 'g-' + si;
      var grad = svgEl('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      grad.appendChild(svgEl('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.55' }));
      grad.appendChild(svgEl('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0.04' }));
      defs.appendChild(grad);
      var pts = tr.series[nm].map(function (val, i) { return { x: X(i), y: Y(val) }; });
      var line = smoothPath(pts);
      svg.appendChild(svgEl('path', { d: line + ' L' + X(n - 1) + ',' + bottom + ' L' + X(0) + ',' + bottom + ' Z', fill: 'url(#' + gid + ')' }));
      var stroke = svgEl('path', { d: line, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linecap': 'round' });
      stroke.style.filter = 'drop-shadow(0 0 6px ' + color + ')';
      svg.appendChild(stroke);
    });

    // garis putus-putus: bagian adil (total ÷ jumlah web)
    svg.appendChild(svgEl('path', {
      d: smoothPath(fair.map(function (v, i) { return { x: X(i), y: Y(v) }; })),
      fill: 'none', stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 1.5, 'stroke-dasharray': '5 6'
    }));

    tr.names.forEach(function (nm) {
      svg.appendChild(svgEl('circle', { cx: X(idx), cy: Y(tr.series[nm][idx]), r: 5, fill: '#3a3c43', stroke: '#fff', 'stroke-width': 2 }));
    });

    // label waktu di bawah
    var xl = $('chart-x');
    clear(xl);
    var every = W < 640 ? 4 : 2;
    tr.times.forEach(function (t, i) {
      if ((n - 1 - i) % every !== 0 && i !== idx) { return; }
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
    var tipX = X(idx) + colW / 2 + 14;
    var tipW = tip.offsetWidth || 180;
    if (tipX + tipW > W - 50) { tipX = X(idx) - colW / 2 - 14 - tipW; }
    tip.style.left = Math.max(0, tipX) + 'px';

    var empty = totals.every(function (s) { return s === 0; });
    $('chart-empty').hidden = !empty;
    tip.style.visibility = empty ? 'hidden' : 'visible';
  }

  (function bindChartHover() {
    var svg = $('chart-svg');
    svg.addEventListener('mousemove', function (e) {
      if (!lastTraffic || lastTraffic.times.length < 2) { return; }
      var r = svg.getBoundingClientRect();
      var n = lastTraffic.times.length;
      var left = 10;
      var right = r.width - 46;
      var i = Math.round(((e.clientX - r.left) - left) / ((right - left) / (n - 1)));
      i = Math.max(0, Math.min(n - 1, i));
      if (i !== hoverIdx) { hoverIdx = i; renderChart(); }
    });
    svg.addEventListener('mouseleave', function () { hoverIdx = null; renderChart(); });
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
    var fairLi = el('li', '', '- - bagian adil');
    ul.appendChild(fairLi);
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
    lg.appendChild(svgEl('stop', { offset: '0', 'stop-color': '#9b8cf5', 'stop-opacity': '0.3' }));
    lg.appendChild(svgEl('stop', { offset: '1', 'stop-color': '#f2a3c6' }));
    var fg = svgEl('linearGradient', { id: id + '-f', x1: 0, y1: 0, x2: 0, y2: 1 });
    fg.appendChild(svgEl('stop', { offset: '0', 'stop-color': '#c7a3f0', 'stop-opacity': '0.35' }));
    fg.appendChild(svgEl('stop', { offset: '1', 'stop-color': '#c7a3f0', 'stop-opacity': '0' }));
    defs.appendChild(lg);
    defs.appendChild(fg);
    svg.appendChild(defs);
    var d = smoothPath(pts);
    svg.appendChild(svgEl('path', { d: d + ' L200,60 L0,60 Z', fill: 'url(#' + id + '-f)' }));
    svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: 'url(#' + id + '-l)', 'stroke-width': 2.5, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round' }));
  }

  function renderMinis(data, tr) {
    $('kpi-total').textContent = data.telemetry.ok ? fmt(data.telemetry.total) : '—';
    $('kpi-rate').textContent = tr.ok ? '↗ +' + fmt(tr.perMinute) + ' / menit' : '';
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
      box.appendChild(el('span', 'bars__empty', splitMode === 'web' ? 'Belum ada laporan 2 menit terakhir.' : 'Belum ada tulisan 2 menit terakhir.'));
      return;
    }
    names.forEach(function (nm) {
      var val = totals[nm] || 0;
      var b = el('div', 'bar' + (nm === on ? ' is-on' : ''));
      b.title = nm + ': ' + val + (splitMode === 'web' ? ' laporan diterima' : ' laporan ditulis') + ' (2 menit)';
      b.appendChild(el('span', 'bar__value', val));
      var col = el('span', 'bar__col');
      col.style.height = Math.max(6, (val / max) * 62) + 'px';
      b.appendChild(col);
      b.appendChild(el('span', 'bar__label', nm));
      box.appendChild(b);
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-split]'), function (b) {
    b.addEventListener('click', function () {
      splitMode = b.getAttribute('data-split');
      Array.prototype.forEach.call(document.querySelectorAll('[data-split]'), function (x) {
        x.classList.toggle('is-on', x === b);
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

  function renderHero(data) {
    var hero = $('hero');
    var webUp = data.webs.filter(function (w) { return w.state === 'UP'; }).length;
    var active = data.telemetry.drones.filter(function (d) { return d.age_s < ACTIVE_S; }).length;
    var problems = problemsOf(data);
    var cls;
    var l1;
    var l2;
    if (!data.db.ok || !data.db.primary || webUp === 0) {
      cls = 'bad';
      l1 = 'Layanan terganggu: ' + (webUp === 0 ? 'tidak ada server aplikasi yang sehat.' : !data.db.ok ? 'database tidak bisa dibaca.' : 'tidak ada database utama.');
      l2 = 'Laporan drone mungkin gagal tersimpan sampai komponen pulih.';
    } else if (problems.length) {
      cls = 'warn';
      l1 = 'Layanan tetap berjalan. Bermasalah: ' + problems.join(', ') + '.';
      l2 = 'Sistem sudah mengalihkan beban ke server yang sehat secara otomatis.';
    } else {
      cls = 'ok';
      l1 = 'Semua layanan normal. ' + (active ? active + ' drone aktif mengirim laporan.' : 'Belum ada drone yang terbang.');
      l2 = 'Data tersimpan aman di database utama ' + data.db.primary + ' dan disalin ke ' +
        (data.db.members.length - 1) + ' cadangan.';
    }
    hero.className = 'hero hero--' + cls;
    $('hero-line1').textContent = l1;
    $('hero-line2').textContent = l2;
  }

  // ------------------------------------------------------------------ kolom kanan: daftar server
  var openSrv = {};

  function srvItems(data, tr) {
    var items = [];
    var holder = holderOf(data);
    items.push({ group: 'Penjaga pintu', note: holder ? 'VIP di ' + holder : 'tanpa VIP' });
    data.lbs.forEach(function (lb) {
      var it = { id: 'lb:' + lb.name, icon: 'lb', avatar: 'lb', name: lb.name, path: lb.vip };
      if (!lb.haproxy) { it.role = ''; it.sub = 'HAProxy tidak menjawab'; it.state = ['bad', 'Mati']; }
      else if (lb.vip) { it.role = 'Pegang VIP'; it.sub = 'Membagi permintaan'; it.state = ['ok', 'Bertugas']; }
      else { it.role = 'Cadangan'; it.sub = 'Tidak memegang VIP'; it.state = ['idle', 'Siaga']; }
      it.more = 'IP ' + lb.ip + '. HAProxy + Keepalived. Yang memegang VIP menerima semua permintaan; ' +
        'yang lain siaga dan mengambil alih dalam ±1 detik kalau rekannya mati. Dashboard hanya bisa melihat ' +
        'HAProxy-nya; status Keepalived terlihat dari siapa yang memegang VIP.';
      items.push(it);
    });

    var webUp = data.webs.filter(function (w) { return w.state === 'UP'; }).length;
    items.push({ group: 'Server aplikasi', note: webUp + '/' + data.webs.length + ' sehat' });
    data.webs.forEach(function (w) {
      var it = { id: 'web:' + w.name, icon: 'web', avatar: 'web', name: w.name, path: w.name === data.served_by };
      it.role = tr.ok ? (tr.webTotals[w.name] || 0) + ' laporan' : '';
      if (w.state === 'UP') { it.sub = 'Menerima permintaan'; it.state = ['ok', 'Sehat']; }
      else if (w.state === 'DOWN') { it.sub = 'Tidak diberi permintaan'; it.state = ['bad', 'Mati']; }
      else if (w.state === 'MAINT' || w.state === 'DRAIN') { it.sub = 'Sedang perawatan'; it.state = ['warn', 'Perawatan']; }
      else { it.sub = 'Status tidak diketahui'; it.state = ['idle', '?']; }
      it.more = 'IP ' + w.ip + '. Apache + PHP + MySQL Router. "' + it.role + '" = laporan drone yang diterima ' +
        'dalam 2 menit terakhir. HAProxy memeriksanya tiap 2 detik.';
      items.push(it);
    });

    var q = data.db.quorum;
    items.push({ group: 'Database', note: q ? q.online + '/' + q.total + ' hidup · tahan ' + Math.max(0, q.online - q.need) + ' mati lagi' : 'status tidak terbaca' });
    data.db.members.forEach(function (m) {
      var it = { id: 'db:' + m.name, icon: 'db', avatar: 'db', name: m.name, path: m.name === data.db.reader };
      if (m.state === 'ONLINE' && m.role === 'PRIMARY') { it.role = 'Utama'; it.sub = 'Menerima tulisan'; it.state = ['ok', 'Sehat']; }
      else if (m.state === 'ONLINE') { it.role = 'Cadangan'; it.sub = 'Menyalin data, melayani baca'; it.state = ['ok', 'Sehat']; }
      else if (m.state === 'RECOVERING') { it.role = 'Cadangan'; it.sub = 'Menyusul data yang tertinggal'; it.state = ['warn', 'Pulih']; }
      else if (m.state === 'MISSING') { it.role = ''; it.sub = 'Keluar dari grup'; it.state = ['bad', 'Mati']; }
      else { it.role = ''; it.sub = String(m.state).toLowerCase(); it.state = ['bad', 'Putus']; }
      it.more = 'IP ' + m.ip + '. MySQL 8.4 (Group Replication). ' +
        (q ? 'Cluster butuh minimal ' + q.need + ' dari ' + q.total + ' node hidup supaya tetap bisa menulis.' : '');
      items.push(it);
    });
    if (!data.db.ok) {
      items.push({ id: 'db:err', icon: 'db', avatar: 'down', name: 'database', role: '', sub: 'Status tidak bisa dibaca', state: ['bad', 'Error'], more: String(data.db.error || '') });
    }
    return items;
  }

  function renderServers(data, tr) {
    var box = $('servers');
    var existing = {};
    Array.prototype.forEach.call(box.children, function (c) { existing[c.getAttribute('data-key')] = c; });
    srvItems(data, tr).forEach(function (it, idx) {
      var key = it.group ? 'group:' + it.group : it.id;
      var n = existing[key];
      if (!n) {
        if (it.group) {
          n = el('div', 'servers__group');
          n.appendChild(el('span'));
          n.appendChild(el('small'));
        } else {
          n = el('div', 'srv');
          n.setAttribute('role', 'button');
          n.setAttribute('tabindex', '0');
          var av = el('span', 'avatar');
          av.appendChild(iconEl(it.icon));
          var name = el('span', 'srv__name');
          name.appendChild(el('span'));
          n.appendChild(av);
          n.appendChild(name);
          n.appendChild(el('span', 'srv__role'));
          n.appendChild(el('span', 'srv__sub'));
          n.appendChild(el('span', 'srv__state pill'));
          n.appendChild(el('span', 'srv__more'));
        }
        n.setAttribute('data-key', key);
      }
      delete existing[key];
      if (it.group) {
        n.children[0].textContent = it.group;
        n.children[1].textContent = it.note;
      } else {
        var down = it.state[0] === 'bad';
        n.className = 'srv' + (it.path ? ' is-path' : '') + (down ? ' is-down' : '') + (openSrv[key] ? ' is-open' : '');
        n.children[0].className = 'avatar avatar--' + (down ? 'down' : it.avatar);
        var nm = n.children[1];
        nm.children[0].textContent = it.name;
        var live = nm.querySelector('.dot-live');
        if (it.path && !live) { nm.appendChild(el('i', 'dot-live')); }
        if (!it.path && live) { nm.removeChild(live); }
        n.children[2].textContent = it.role || '';
        n.children[3].textContent = it.sub;
        n.children[4].className = 'srv__state pill pill--' + it.state[0];
        n.children[4].textContent = it.state[1];
        n.children[5].textContent = it.more || '';
        n.title = it.path ? 'Ikut melayani permintaan barusan' : '';
      }
      if (box.children[idx] !== n) { box.insertBefore(n, box.children[idx] || null); }
    });
    Object.keys(existing).forEach(function (k) { box.removeChild(existing[k]); });
  }

  $('servers').addEventListener('click', function (e) {
    var s = e.target.closest('.srv');
    if (!s) { return; }
    var key = s.getAttribute('data-key');
    openSrv[key] = !openSrv[key];
    s.classList.toggle('is-open', !!openSrv[key]);
  });
  $('servers').addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('srv')) { e.preventDefault(); e.target.click(); }
  });

  function renderSpot(data, rtt) {
    var holder = holderOf(data);
    var parts = [];
    if (holder) { parts.push(holder); }
    parts.push(data.served_by);
    if (data.db.reader) { parts.push(data.db.reader); }
    $('spot-path').textContent = parts.join(' → ');
    $('spot-tag').textContent = holder ? 'via VIP' : 'langsung';
    $('spot-tag').title = holder ? 'Lewat alamat tunggal ' + (data.vip || '') : 'Halaman dibuka langsung ke web server, tidak lewat VIP';
    $('spot-rtt').textContent = rtt + ' ms';
  }

  // ------------------------------------------------------------------ peta
  var map = null;
  var markers = {};
  var trails = {};
  var fittedOnce = false;
  var query = '';

  if (window.L) {
    map = L.map('map', { zoomControl: true }).setView([BASE.lat, BASE.lon], 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    L.marker([BASE.lat, BASE.lon], {
      icon: L.divIcon({ className: 'drone-icon', html: el('span', 'base-pin', '⛺'), iconSize: null, iconAnchor: [11, 11] })
    }).addTo(map).bindTooltip('Posko (titik awal drone)');
  } else {
    $('map').appendChild(el('p', 'empty', 'Peta tidak bisa dimuat.'));
  }

  function matches(id) { return query === '' || id.toLowerCase().indexOf(query) >= 0; }

  function fitMap(tele) {
    if (!map || !tele) { return; }
    var pts = [[BASE.lat, BASE.lon]];
    tele.drones.forEach(function (d) { if (matches(d.drone_id)) { pts.push([d.lat, d.lon]); } });
    if (pts.length > 1) { map.fitBounds(pts, { padding: [50, 50], maxZoom: 17 }); }
  }

  function updateMap(tele) {
    if (!map || !tele.ok) { return; }
    var seen = {};
    tele.drones.forEach(function (d) {
      var id = d.drone_id;
      seen[id] = true;
      var color = colorOf(id);
      var stale = d.age_s >= ACTIVE_S;
      if (!markers[id]) {
        var pin = el('span', 'drone-pin');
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

  function updateDrones(tele) {
    var list = $('drone-list');
    clear(list);
    if (!tele.ok) {
      list.appendChild(el('li', 'empty', 'Data drone tidak bisa dibaca dari database.'));
      return;
    }
    var shown = tele.drones.filter(function (d) { return matches(d.drone_id); });
    if (shown.length === 0) {
      list.appendChild(el('li', 'empty', tele.drones.length ? 'Tidak ada drone yang cocok dengan pencarian.' : 'Belum ada drone. Tekan "Luncurkan drone simulasi".'));
      return;
    }
    shown.forEach(function (d) {
      var stale = d.age_s >= ACTIVE_S;
      var li = el('li', 'drone' + (stale ? ' is-stale' : ''));
      var top = el('div', 'drone__top');
      var sw = el('span', 'drone__swatch');
      sw.style.background = colorOf(d.drone_id);
      top.appendChild(sw);
      top.appendChild(el('span', 'drone__name', d.drone_id));
      top.appendChild(el('span', 'pill ' + (stale ? 'pill--idle' : 'pill--ok'), stale ? ago(d.age_s) + ' lalu' : 'Aktif'));
      li.appendChild(top);

      var meta = el('div', 'drone__meta');
      var bat = el('div');
      bat.appendChild(document.createTextNode('Baterai '));
      bat.appendChild(el('b', '', d.battery === null ? '—' : d.battery + '%'));
      var meter = el('div', 'meter' + (d.battery !== null && d.battery < 20 ? ' is-low' : ''));
      var fill = el('i');
      fill.style.width = (d.battery || 0) + '%';
      meter.appendChild(fill);
      bat.appendChild(meter);
      var sig = el('div');
      sig.appendChild(document.createTextNode('Sinyal '));
      sig.appendChild(el('b', '', d.rssi === null ? '—' : d.rssi + ' dBm'));
      var sm = el('div', 'meter');
      var sf = el('i');
      sf.style.width = (d.rssi === null ? 0 : Math.max(0, Math.min(100, (d.rssi + 100) * 2))) + '%';
      sm.appendChild(sf);
      sig.appendChild(sm);
      meta.appendChild(bat);
      meta.appendChild(sig);
      var w = el('div');
      w.appendChild(document.createTextNode('Diterima '));
      w.appendChild(el('b', '', d.served_by || '—'));
      var s = el('div');
      s.appendChild(document.createTextNode('Disimpan '));
      s.appendChild(el('b', '', d.db_node || '—'));
      meta.appendChild(w);
      meta.appendChild(s);
      li.appendChild(meta);
      list.appendChild(li);
    });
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
      row.appendChild(el('td', '', r.drone_id));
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
  function addEvent(kind, text) {
    var list = $('events');
    var li = el('li', 'event event--' + kind + ' is-new');
    li.appendChild(el('time', '', hhmmss(new Date())));
    li.appendChild(el('span', 'event__dot'));
    li.appendChild(el('span', '', text));
    list.insertBefore(li, list.firstChild);
    while (list.children.length > 80) { list.removeChild(list.lastChild); }
    if (current !== 'events' && kind !== 'info') {
      unseenEvents++;
      updateBadge();
    }
  }

  var knownDrones = {};

  function diffEvents(prev, cur) {
    if (!prev) {
      var h = holderOf(cur);
      addEvent('info', 'Dashboard terhubung. ' + (h ? h + ' memegang VIP' : 'Dibuka tanpa lewat VIP') +
        (cur.db.primary ? ', database utama ' + cur.db.primary + '.' : '.'));
      cur.telemetry.drones.forEach(function (d) { knownDrones[d.drone_id] = true; });
      return;
    }

    var ph = holderOf(prev);
    var ch = holderOf(cur);
    if (ph && ch && ph !== ch) {
      var first = cur.lbs.length ? cur.lbs[0].name : null;
      if (ch === first) { addEvent('ok', 'VIP kembali ke ' + ch + '. ' + ph + ' kembali siaga.'); }
      else { addEvent('warn', 'VIP pindah dari ' + ph + ' ke ' + ch + ': penjaga cadangan mengambil alih.'); }
    }

    var plb = byName(prev.lbs);
    cur.lbs.forEach(function (lb) {
      var p = plb[lb.name];
      if (p && p.haproxy && !lb.haproxy) { addEvent('bad', 'HAProxy di ' + lb.name + ' tidak menjawab.'); }
      if (p && !p.haproxy && lb.haproxy) { addEvent('ok', 'HAProxy di ' + lb.name + ' menjawab lagi.'); }
    });

    var pw = byName(prev.webs);
    cur.webs.forEach(function (w) {
      var p = pw[w.name];
      if (!p) { addEvent('info', w.name + ' bergabung ke daftar server aplikasi.'); return; }
      if (p.state === w.state || w.state === 'UNKNOWN' || p.state === 'UNKNOWN') { return; }
      if (w.state === 'UP') { addEvent('ok', w.name + ' sehat lagi dan kembali menerima permintaan.'); }
      else if (w.state === 'DOWN') { addEvent('bad', w.name + ' mati. Permintaan dialihkan ke server aplikasi lain.'); }
      else { addEvent('warn', w.name + ' sedang perawatan.'); }
    });

    if (prev.db.ok && !cur.db.ok) { addEvent('bad', 'Status database tidak bisa dibaca.'); }
    if (!prev.db.ok && cur.db.ok) { addEvent('ok', 'Status database bisa dibaca lagi.'); }
    if (prev.db.ok && cur.db.ok) {
      if (prev.db.primary && cur.db.primary && prev.db.primary !== cur.db.primary) {
        addEvent('warn', 'Database utama pindah dari ' + prev.db.primary + ' ke ' + cur.db.primary + ' (dipilih otomatis oleh cluster).');
      }
      if (prev.db.primary && !cur.db.primary) { addEvent('bad', 'Tidak ada database utama: laporan drone tidak bisa disimpan.'); }
      if (!prev.db.primary && cur.db.primary) { addEvent('ok', 'Database utama aktif lagi: ' + cur.db.primary + '.'); }

      var pm = byName(prev.db.members);
      cur.db.members.forEach(function (m) {
        var p = pm[m.name];
        if (!p) { addEvent('info', m.name + ' bergabung ke cluster database.'); return; }
        if (p.state === m.state) { return; }
        if (m.state === 'ONLINE') {
          addEvent('ok', m.name + ' kembali bergabung sebagai ' + (m.role === 'PRIMARY' ? 'database utama.' : 'cadangan.'));
        } else if (m.state === 'RECOVERING') {
          addEvent('warn', m.name + ' hidup lagi dan sedang menyusul data yang tertinggal.');
        } else if (p.state === 'ONLINE') {
          addEvent('bad', m.name + ' keluar dari cluster database. Node lain tetap melayani.');
        }
      });
      Object.keys(pm).forEach(function (name) {
        if (!cur.db.members.some(function (m) { return m.name === name; })) {
          addEvent('info', name + ' dikeluarkan dari cluster database.');
        }
      });
    }

    cur.telemetry.drones.forEach(function (d) {
      if (!knownDrones[d.drone_id] && d.age_s < ACTIVE_S) {
        addEvent('info', 'Drone ' + d.drone_id + ' mulai mengirim laporan.');
      }
      knownDrones[d.drone_id] = true;
    });
  }

  // ------------------------------------------------------------------ polling status
  var prev = null;
  var failSince = null;
  var statsLinksDone = false;

  function setConn(ok, text) {
    $('conn').className = 'conn ' + (ok ? 'is-ok' : 'is-bad');
    $('conn-text').textContent = text;
  }

  function renderLinks(data) {
    if (statsLinksDone || !data.lbs.length) { return; }
    statsLinksDone = true;
    var box = $('stats-links');
    data.lbs.forEach(function (lb) {
      var a = el('a', '', lb.name + ' (stats HAProxy)');
      a.href = 'http://' + lb.ip + ':' + lb.stats_port + '/stats';
      a.target = '_blank';
      a.rel = 'noopener';
      box.appendChild(a);
    });
    var holder = data.lbs.filter(function (lb) { return lb.vip; })[0] || data.lbs[0];
    $('rail-stats').href = 'http://' + holder.ip + ':' + holder.stats_port + '/stats';
  }

  function poll() {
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
        var rtt = Date.now() - started;
        rttHistory.push(rtt);
        if (rttHistory.length > 40) { rttHistory.shift(); }
        if (failSince !== null) {
          addEvent('ok', 'Kontak dengan layanan pulih setelah ' + ((Date.now() - failSince) / 1000).toFixed(1) + ' detik.');
          failSince = null;
        }
        var tr = traffic(data);
        lastData = data;
        lastTraffic = tr;
        diffEvents(prev, data);
        renderHero(data);
        renderLegend(tr);
        renderChart();
        renderMinis(data, tr);
        renderServers(data, tr);
        renderSpot(data, rtt);
        renderLinks(data);
        updateMap(data.telemetry);
        updateDrones(data.telemetry);
        updateStream(data.telemetry);
        setConn(true, 'terhubung · ' + rtt + ' ms');
        prev = data;
      })
      .catch(function () {
        clearTimeout(timer);
        if (failSince === null) {
          failSince = Date.now();
          addEvent('bad', 'Dashboard kehilangan kontak dengan layanan (VIP tidak menjawab).');
        }
        $('hero').className = 'hero hero--bad';
        $('hero-line1').textContent = 'Tidak ada jawaban dari VIP ' + (lastData && lastData.vip ? lastData.vip : '') + '. Mencoba lagi…';
        $('hero-line2').textContent = 'Kalau berlangsung lebih dari beberapa detik, kedua penjaga pintu mungkin mati.';
        setConn(false, 'terputus');
      })
      .then(function () {
        setTimeout(poll, Math.max(0, POLL_MS - (Date.now() - started)));
      });
  }

  // ------------------------------------------------------------------ simulasi drone di browser
  // Pola pencarian "kotak melebar" (expanding square), pola standar SAR: sisi 1, 1, 2, 2, 3, 3, ...
  var UNIT = 0.0006;    // panjang sisi dasar dalam derajat (±65 m)
  var STEP = 0.00015;   // jarak tempuh per detik (±16 m/s)
  var DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // utara, timur, selatan, barat (dlat, dlon)
  var sim = { running: false, timer: null, drones: [], sent: 0, failed: 0, failStreak: 0, endAt: 0 };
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

  function simSend(d) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) { ctrl.abort(); } }, 2500);
    d.inflight = true;
    return fetch('api/telemetry.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drone_id: d.id,
        lat: Math.round(d.lat * 1e6) / 1e6,
        lon: Math.round(d.lon * 1e6) / 1e6,
        battery: Math.round(d.battery),
        rssi: d.rssi
      }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok || !body.ok) { throw new Error('gagal'); }
        sim.sent++;
        if (sim.failStreak > 0) { addEvent('ok', 'Laporan drone tersimpan lagi, kali ini di ' + body.db_node + '.'); }
        sim.failStreak = 0;
      });
    }).catch(function () {
      sim.failed++;
      sim.failStreak++;
      if (sim.failStreak === 1) {
        addEvent('warn', 'Laporan ' + d.id + ' gagal disimpan. Biasa terjadi sesaat ketika database utama berpindah.');
      }
    }).then(function () {
      clearTimeout(t);
      d.inflight = false;
    });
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

  function simTick() {
    if (Date.now() >= sim.endAt) {
      simStop('Simulasi selesai (' + SIM_MINUTES + ' menit).');
      return;
    }
    sim.drones.forEach(function (d) {
      simAdvance(d);
      if (!d.inflight) { simSend(d); }
    });
    var left = Math.max(0, Math.round((sim.endAt - Date.now()) / 1000));
    var clock = Math.floor(left / 60) + ':' + pad(left % 60);
    simLabel('Hentikan simulasi (' + clock + ')', true);
    $('sim-text').textContent = 'Simulasi berjalan: ' + fmt(sim.sent) + ' laporan tersimpan, ' + sim.failed +
      ' gagal. Berhenti sendiri dalam ' + clock + '.';
  }

  function simStart() {
    var starts = [[0.0016, -0.0021], [-0.0019, 0.0013], [0.0023, 0.0022]];
    sim.drones = starts.map(function (o, i) {
      return { id: 'ELANG-' + (i + 1), lat: BASE.lat + o[0], lon: BASE.lon + o[1], dir: i % 4, leg: 0, legLen: 1, progress: 0, battery: 100 - i * 6, rssi: -50, inflight: false };
    });
    sim.sent = 0;
    sim.failed = 0;
    sim.failStreak = 0;
    sim.endAt = Date.now() + SIM_MINUTES * 60 * 1000;
    sim.running = true;
    sim.timer = setInterval(simTick, 1000);
    addEvent('info', 'Simulasi 3 drone (ELANG-1..3) dimulai dari browser ini.');
    fittedOnce = false;
    simTick();
  }

  function simStop(reason) {
    clearInterval(sim.timer);
    sim.running = false;
    simLabel('Luncurkan drone simulasi', false);
    $('sim-text').textContent = reason + ' ' + fmt(sim.sent) + ' laporan tersimpan, ' + sim.failed + ' gagal.';
    addEvent('info', reason);
  }

  SIM_BUTTONS.forEach(function (id) {
    $(id).addEventListener('click', function () {
      if (sim.running) { simStop('Simulasi dihentikan.'); } else { simStart(); }
    });
  });

  show(viewFromHash());
  poll();
}());
