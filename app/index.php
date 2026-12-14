<?php
declare(strict_types=1);

/**
 * Dashboard "Pusat Kendali GCS": satu halaman untuk melihat seluruh lab.
 * Halaman ini hanya kerangka. Isinya diisi assets/app.js dari api/status.php tiap ±1 detik, dan tombol
 * simulasi mengirim telemetry lewat api/telemetry.php (sama seperti tests/drone_sim.py).
 */
function asset(string $path): string
{
    $file = __DIR__ . '/' . $path;
    return $path . '?v=' . (is_file($file) ? filemtime($file) : '0');
}
?>
<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>GCS SAR — Pusat Kendali</title>
<link rel="stylesheet" href="assets/vendor/leaflet/leaflet.css">
<link rel="stylesheet" href="<?= asset('assets/app.css') ?>">
</head>
<body>
<div class="shell" id="shell">

  <!-- ============================================================ sidebar -->
  <nav class="rail" aria-label="Menu">
    <div class="rail__logo" title="GCS SAR">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <defs><linearGradient id="lg-logo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3a6c8"/><stop offset="1" stop-color="#8f86f2"/></linearGradient></defs>
        <path d="M20 5 L35 20 L29 20 L20 11 L11 20 L5 20 Z" fill="url(#lg-logo)"/>
        <path d="M11 24 L20 33 L29 24" fill="none" stroke="url(#lg-logo)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/>
        <circle cx="20" cy="22" r="2.6" fill="#8f86f2"/>
      </svg>
    </div>
    <div class="rail__nav">
      <button class="rail__btn is-active" data-view="home" aria-label="Ringkasan" title="Ringkasan"><span data-icon="home"></span></button>
      <button class="rail__btn" data-view="map" aria-label="Peta drone" title="Peta drone"><span data-icon="map"></span></button>
      <button class="rail__btn" data-view="events" aria-label="Kejadian" title="Kejadian"><span data-icon="bell"></span><i class="rail__badge" id="events-badge" hidden></i></button>
      <button class="rail__btn" data-view="guide" aria-label="Panduan" title="Panduan &amp; uji failover"><span data-icon="book"></span></button>
    </div>
    <a class="rail__btn rail__btn--bottom" id="rail-stats" href="#" target="_blank" rel="noopener" aria-label="Detail teknis HAProxy" title="Detail teknis HAProxy"><span data-icon="external"></span></a>
  </nav>

  <!-- ============================================================ panel utama -->
  <main class="board">
    <div class="topline">
      <label class="search">
        <span data-icon="search"></span>
        <input id="search" type="search" placeholder="Cari drone…" autocomplete="off" aria-label="Cari drone">
      </label>
      <div class="conn" id="conn" title="Menghubungkan…">
        <span class="conn__dot"></span>
        <span class="conn__text" id="conn-text">menghubungkan</span>
      </div>
    </div>

    <!-- ---------------------------------------------------------- Ringkasan -->
    <section class="view is-active" data-view="home" aria-label="Ringkasan">
      <div class="hero hero--wait" id="hero">
        <div class="hero__text">
          <h1>Halo, Tim SAR!</h1>
          <p id="hero-line1">Menghubungkan ke layanan…</p>
          <p id="hero-line2"></p>
          <button type="button" class="hero__cta" id="btn-sim-hero"><span data-icon="play"></span><span class="sim-label">Luncurkan drone simulasi</span></button>
        </div>
        <svg class="hero__art" viewBox="0 0 320 200" aria-hidden="true">
          <g fill="none" stroke="#fff" stroke-width="2" opacity=".35">
            <path d="M150 178 a70 30 0 0 1 140 0"/><path d="M128 190 a92 40 0 0 1 184 0"/>
          </g>
          <g stroke="#2b2d33" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M120 88 L82 62 M200 88 L238 62 M124 116 L86 140 M196 116 L234 140" fill="none"/>
            <ellipse cx="74" cy="56" rx="34" ry="7" fill="#e9e6ff"/><ellipse cx="246" cy="56" rx="34" ry="7" fill="#e9e6ff"/>
            <ellipse cx="78" cy="146" rx="34" ry="7" fill="#e9e6ff"/><ellipse cx="242" cy="146" rx="34" ry="7" fill="#e9e6ff"/>
            <path d="M82 62 v-6 M238 62 v-6 M86 140 v6 M234 140 v6" fill="none"/>
            <rect x="116" y="78" width="88" height="48" rx="20" fill="#9fb8ff"/>
            <rect x="134" y="88" width="52" height="16" rx="8" fill="#ffffff"/>
            <circle cx="160" cy="136" r="12" fill="#ffffff"/>
            <circle cx="160" cy="136" r="5" fill="#8f86f2"/>
          </g>
          <circle cx="148" cy="96" r="3" fill="#8f86f2"/><circle cx="172" cy="96" r="3" fill="#8f86f2"/>
        </svg>
      </div>

      <div class="card chart-card">
        <div class="chart-head">
          <div>
            <h2>Laporan drone per server aplikasi</h2>
            <p class="muted">2 menit terakhir, dihitung tiap 5 detik. Garis putus-putus = bagian adil jika beban dibagi rata.</p>
          </div>
          <ul class="chips" id="chart-legend"></ul>
        </div>
        <div class="chart" id="chart">
          <svg id="chart-svg" viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label="Grafik laporan drone per server aplikasi"></svg>
          <div class="chart__labels" id="chart-x"></div>
          <div class="chart__tip" id="chart-tip" hidden></div>
          <p class="chart__empty" id="chart-empty" hidden>Belum ada laporan drone dalam 2 menit terakhir.<br>Tekan <b>Luncurkan drone simulasi</b> di atas.</p>
        </div>
      </div>

      <div class="minis">
        <div class="card mini">
          <div class="mini__head"><span>Laporan tersimpan</span><span class="trend" id="kpi-rate"></span></div>
          <strong class="mini__value" id="kpi-total">—</strong>
          <svg class="spark" id="spark-total" viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"></svg>
        </div>
        <div class="card mini">
          <div class="mini__head"><span>Waktu respons</span><span class="trend trend--muted" id="kpi-rtt-avg"></span></div>
          <strong class="mini__value" id="kpi-rtt">—</strong>
          <svg class="spark" id="spark-rtt" viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"></svg>
        </div>
        <div class="card mini">
          <div class="mini__head">
            <span>Pembagian beban</span>
            <span class="toggle" role="tablist">
              <button type="button" class="is-on" data-split="web" role="tab">Web</button>
              <button type="button" data-split="db" role="tab">DB</button>
            </span>
          </div>
          <div class="bars" id="bars"></div>
        </div>
      </div>
    </section>

    <!-- ---------------------------------------------------------- Peta -->
    <section class="view" data-view="map" aria-label="Peta drone">
      <div class="card map-card">
        <div class="card__head">
          <div>
            <h2>Peta drone</h2>
            <p class="muted">Posisi terakhir tiap drone dibaca dari database. Garis = jejak terbang, ⛺ = posko.</p>
          </div>
          <div class="card__actions">
            <button type="button" class="btn btn--ghost" id="btn-fit">Pusatkan</button>
            <button type="button" class="btn btn--accent" id="btn-sim-map"><span data-icon="play"></span><span class="sim-label">Luncurkan drone simulasi</span></button>
          </div>
        </div>
        <div id="map" class="map" role="img" aria-label="Peta posisi drone"></div>
        <p class="muted sim-status" id="sim-text">Drone simulasi terbang dengan pola pencarian "kotak melebar" di sekitar posko, melapor tiap detik lewat VIP, dan berhenti sendiri setelah 5 menit.</p>
      </div>
      <ul class="drones" id="drone-list"></ul>
    </section>

    <!-- ---------------------------------------------------------- Kejadian -->
    <section class="view" data-view="events" aria-label="Kejadian">
      <div class="duo">
        <div class="card">
          <div class="card__head">
            <div>
              <h2>Linimasa kejadian</h2>
              <p class="muted">Dicatat browser ini sejak halaman dibuka: server mati/hidup, VIP pindah, database utama berganti.</p>
            </div>
          </div>
          <ol class="events" id="events"></ol>
        </div>
        <div class="card">
          <div class="card__head">
            <div>
              <h2>Data masuk</h2>
              <p class="muted">"Diterima oleh" berganti-ganti (beban dibagi rata). "Disimpan di" selalu database utama.</p>
            </div>
          </div>
          <table class="stream">
            <thead><tr><th>Jam</th><th>Drone</th><th>Diterima oleh</th><th>Disimpan di</th></tr></thead>
            <tbody id="stream"></tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- ---------------------------------------------------------- Panduan -->
    <section class="view" data-view="guide" aria-label="Panduan">
      <div class="explain">
        <div class="card explain__item">
          <span class="avatar avatar--vip"><span data-icon="pin"></span></span>
          <h3>Alamat tunggal (VIP)</h3>
          <p>Drone dan operator cukup tahu satu alamat. Alamat ini "dipinjam" penjaga pintu yang sedang bertugas,
            dan pindah sendiri ke penjaga cadangan dalam ±1 detik kalau yang bertugas mati.
            <em>Ibarat nomor darurat 112: nomornya tetap, petugas yang mengangkat bisa berganti.</em></p>
        </div>
        <div class="card explain__item">
          <span class="avatar avatar--lb"><span data-icon="lb"></span></span>
          <h3>Penjaga pintu (load balancer)</h3>
          <p>Dua server HAProxy + Keepalived. Satu bertugas membagi permintaan secara bergiliran, satu siaga.
            Tiap 2 detik ia memeriksa server aplikasi; yang tidak menjawab tidak diberi permintaan.
            <em>Ibarat petugas antrean yang mengarahkan orang ke loket yang buka.</em></p>
        </div>
        <div class="card explain__item">
          <span class="avatar avatar--web"><span data-icon="web"></span></span>
          <h3>Server aplikasi (web)</h3>
          <p>Beberapa server dengan kode yang sama persis (disalin Ansible). Mana pun yang melayani, hasilnya sama,
            jadi satu mati tidak masalah. Menambah server = 1 baris inventory + 1 perintah.
            <em>Ibarat beberapa loket dengan petugas yang dilatih sama.</em></p>
        </div>
        <div class="card explain__item">
          <span class="avatar avatar--db"><span data-icon="db"></span></span>
          <h3>Database (InnoDB Cluster)</h3>
          <p>Satu node utama menerima tulisan, node cadangan menyalin setiap transaksi dan melayani baca. Kalau
            utama mati, sisanya memilih utama baru otomatis dalam ±1 detik, asal mayoritas masih hidup.
            <em>Ibarat buku catatan yang selalu disalin ke beberapa lemari.</em></p>
        </div>
      </div>
      <div class="card">
        <div class="card__head">
          <div>
            <h2>Coba matikan sesuatu</h2>
            <p class="muted">Untuk dosen &amp; operator. Jalankan di terminal dari folder proyek, lalu lihat halaman Ringkasan dan Kejadian.
              Nyalakan lagi dengan mengganti <code>stop</code> menjadi <code>start</code>.</p>
          </div>
        </div>
        <table class="ops">
          <thead><tr><th>Uji</th><th>Perintah</th><th>Yang akan terlihat</th></tr></thead>
          <tbody>
            <tr><td>Server aplikasi mati</td><td><code>vagrant ssh web2 -c "sudo systemctl stop apache2"</code></td><td>web2 merah, grafiknya turun ke nol, web lain menanggung bebannya</td></tr>
            <tr><td>Penjaga pintu mati</td><td><code>vagrant ssh lb1 -c "sudo systemctl stop keepalived"</code></td><td>Kartu ungu menunjukkan jalur lewat lb2 dalam ±1 detik</td></tr>
            <tr><td>Database utama mati</td><td><code>vagrant ssh db1 -c "sudo systemctl stop mysql"</code></td><td>Label "Utama" pindah ke node lain; jalankan simulasi drone dulu</td></tr>
          </tbody>
        </table>
        <p class="muted links">Detail teknis HAProxy: <span id="stats-links"></span></p>
      </div>
    </section>
  </main>

  <button type="button" class="seam" id="seam" aria-label="Sembunyikan/tampilkan panel kanan" title="Sembunyikan/tampilkan panel kanan"><span data-icon="chevron"></span></button>

  <!-- ============================================================ kolom kanan -->
  <aside class="side" aria-label="Status server">
    <div class="side__clock">
      <span id="date">—</span>
      <strong id="clock">--:--</strong>
    </div>

    <div class="spot" id="spot">
      <div class="spot__top">
        <span class="avatar avatar--glass"><span data-icon="route"></span></span>
        <div class="spot__who">
          <strong>Permintaan barusan</strong>
          <span id="spot-path">menunggu…</span>
        </div>
        <span class="spot__tag" id="spot-tag">via VIP</span>
      </div>
      <span class="spot__label">Aksi cepat</span>
      <div class="spot__actions">
        <button type="button" id="btn-sim-spot" aria-label="Luncurkan / hentikan drone simulasi" title="Luncurkan / hentikan drone simulasi"><span data-icon="play"></span></button>
        <button type="button" data-goto="map" aria-label="Buka peta" title="Buka peta drone"><span data-icon="map"></span></button>
        <button type="button" data-goto="events" aria-label="Buka kejadian" title="Buka linimasa kejadian"><span data-icon="bell"></span></button>
      </div>
      <span class="pill pill--light" id="spot-rtt">— ms</span>
    </div>

    <div class="servers" id="servers"></div>
  </aside>
</div>

<noscript><p class="noscript">Dashboard ini butuh JavaScript.</p></noscript>
<script src="assets/vendor/leaflet/leaflet.js"></script>
<script src="<?= asset('assets/app.js') ?>"></script>
</body>
</html>
