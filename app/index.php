<?php
declare(strict_types=1);

/**
 * Dashboard "Pusat Kendali GCS": satu halaman untuk melihat seluruh lab.
 * Halaman ini hanya kerangka. Isinya diisi assets/app.js dari api/status.php tiap ±1 detik, dan tombol
 * simulasi mengirim telemetry lewat api/telemetry.php (sama seperti tests/drone_sim.py).
 *
 * Tata letak: tiap menu muat satu layar tanpa scroll, di PC maupun HP. Teks tambahan diberi kelas d-only dan
 * hanya tampil di mode "Detail"; penjelasan panjang muncul di popover saat sebuah kartu/server diklik.
 *
 * Tombol "Uji failover" tidak mematikan apa pun dari sini: browser meminta layanan uji di ctrl (role uji_api)
 * menjalankan systemctl lewat SSH. Kalau layanan itu tidak bisa dihubungi, tab menampilkan perintah terminal.
 *
 * Halaman ini tidak memuat apa pun dari luar lab, termasuk petanya (assets/peta, dibuat scripts/peta.sh).
 */

/** Alamat berkas ditambah sidik isinya: berubah hanya kalau isinya berubah, dan sama di semua web server. */
function asset(string $path): string
{
    $file = __DIR__ . '/' . $path;
    return $path . '?v=' . (is_file($file) ? substr((string) md5_file($file), 0, 8) : '0');
}

$areaFile = __DIR__ . '/assets/peta/area.json';
$area = is_file($areaFile) ? json_encode(json_decode((string) file_get_contents($areaFile))) : 'null';
?>
<!doctype html>
<html lang="id" data-mode="simple" data-tema="gelap">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#2b2d33">
<title>GCS SAR — Pusat Kendali</title>
<link rel="stylesheet" href="assets/vendor/leaflet/leaflet.css">
<link rel="stylesheet" href="<?= asset('assets/app.css') ?>">
<script>try { if (localStorage.getItem('gcs.mode') === 'detail') { document.documentElement.setAttribute('data-mode', 'detail'); } if (localStorage.getItem('gcs.tema') === 'terang') { document.documentElement.setAttribute('data-tema', 'terang'); } } catch (e) {}</script>
</head>
<body>
<div class="shell" id="shell" data-view="home">

  <!-- ============================================================ menu (kiri di PC, bawah di HP) -->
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
      <button type="button" class="rail__btn is-active" data-view="home" aria-label="Ringkasan" title="Ringkasan"><span data-icon="home"></span><span class="rail__label">Ringkasan</span></button>
      <button type="button" class="rail__btn" data-view="map" aria-label="Peta drone" title="Peta drone"><span data-icon="map"></span><span class="rail__label">Peta</span></button>
      <button type="button" class="rail__btn" data-view="events" aria-label="Kejadian" title="Kejadian"><span data-icon="bell"></span><span class="rail__label">Kejadian</span><i class="rail__badge" id="events-badge" hidden></i></button>
      <button type="button" class="rail__btn rail__btn--server" data-view="server" aria-label="Status server" title="Status server"><span data-icon="servers"></span><span class="rail__label">Server</span></button>
      <button type="button" class="rail__btn" data-view="guide" aria-label="Panduan" title="Panduan &amp; uji failover"><span data-icon="book"></span><span class="rail__label">Panduan</span></button>
    </div>
    <a class="rail__btn rail__btn--bottom" id="rail-stats" href="#" target="_blank" rel="noopener" aria-label="Detail teknis HAProxy" title="Detail teknis HAProxy"><span data-icon="external"></span></a>
  </nav>

  <!-- ============================================================ panel utama -->
  <main class="board">
    <header class="topline">
      <span class="topline__title" id="view-title">Ringkasan</span>
      <label class="search">
        <span data-icon="search"></span>
        <input id="search" type="search" placeholder="Cari drone…" autocomplete="off" aria-label="Cari drone">
      </label>
      <div class="topline__right">
        <div class="seg" role="group" aria-label="Banyaknya penjelasan">
          <button type="button" data-set-mode="simple" aria-pressed="true" title="Teks singkat saja">Sederhana</button>
          <button type="button" data-set-mode="detail" aria-pressed="false" title="Tambah keterangan teknis">Detail</button>
        </div>
        <button type="button" class="topbtn" id="btn-theme"><span data-icon="sun"></span></button>
        <button type="button" class="topbtn" id="alert" data-pop-key="alert"><span data-icon="alert"></span><span id="alert-n"></span><span class="topbtn__word" id="alert-word"></span></button>
        <div class="conn" id="conn" title="Menghubungkan…">
          <span class="conn__dot"></span>
          <span class="conn__text" id="conn-text">menghubungkan</span>
        </div>
      </div>
    </header>

    <!-- ---------------------------------------------------------- Ringkasan -->
    <section class="view is-active" data-view="home" aria-label="Ringkasan">
      <div class="hero hero--wait" id="hero">
        <div class="hero__text">
          <span class="hero__hello">Halo, Tim SAR!</span>
          <h1 id="hero-title">Menghubungkan…</h1>
          <p id="hero-line1"></p>
          <p class="d-only" id="hero-line2"></p>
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
            <h2>Laporan drone per server</h2>
            <p class="muted d-only">2 menit terakhir, dihitung tiap 5 detik. Garis putus-putus = bagian adil kalau beban dibagi rata.</p>
          </div>
          <ul class="chips" id="chart-legend"></ul>
        </div>
        <div class="chart" id="chart">
          <svg id="chart-svg" viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label="Grafik laporan drone per server aplikasi"></svg>
          <div class="chart__labels" id="chart-x"></div>
          <div class="chart__tip" id="chart-tip" hidden></div>
          <p class="chart__empty" id="chart-empty" hidden>Belum ada laporan drone.<br>Tekan <b>Luncurkan drone simulasi</b>.</p>
        </div>
      </div>

      <div class="minis">
        <div class="card mini">
          <div class="mini__head"><span><span class="lbl-long">Laporan tersimpan</span><span class="lbl-short">Laporan</span></span><span class="trend" id="kpi-rate"></span></div>
          <strong class="mini__value" id="kpi-total">—</strong>
          <svg class="spark" id="spark-total" viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"></svg>
        </div>
        <div class="card mini">
          <div class="mini__head"><span><span class="lbl-long">Waktu respons</span><span class="lbl-short">Respons</span></span><span class="trend trend--muted" id="kpi-rtt-avg"></span></div>
          <strong class="mini__value" id="kpi-rtt">—</strong>
          <svg class="spark" id="spark-rtt" viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"></svg>
        </div>
        <div class="card mini mini--bars">
          <div class="mini__head">
            <span>Pembagian beban</span>
            <span class="toggle" role="group" aria-label="Lihat pembagian">
              <button type="button" class="is-on" data-split="web" aria-pressed="true">Web</button>
              <button type="button" data-split="db" aria-pressed="false">DB</button>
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
          <div class="card__title">
            <h2>Peta drone <span class="count" id="drone-count"></span></h2>
            <p class="muted d-only">Garis = jejak terbang. Klik drone untuk rincian dan unduh jejaknya. Peta tersimpan di server lab, jadi tidak butuh internet.</p>
          </div>
          <div class="card__actions">
            <button type="button" class="btn btn--ghost" id="btn-fit" aria-label="Pusatkan peta" title="Pusatkan peta ke semua drone"><span data-icon="target"></span><span class="btn__label">Pusatkan</span></button>
            <button type="button" class="btn btn--accent" id="btn-sim-map" aria-label="Luncurkan / hentikan drone simulasi"><span data-icon="play"></span><span class="btn__label sim-label">Luncurkan drone simulasi</span></button>
          </div>
        </div>
        <div class="map-wrap"><div id="map" class="map" role="img" aria-label="Peta posisi drone" data-area="<?= htmlspecialchars((string) $area, ENT_QUOTES) ?>"></div></div>
        <p class="sim-status" id="sim-text" hidden></p>
        <ul class="drones" id="drone-list"></ul>
      </div>
    </section>

    <!-- ---------------------------------------------------------- Kejadian -->
    <section class="view" data-view="events" aria-label="Kejadian">
      <div class="duo">
        <div class="card list-card">
          <div class="card__head">
            <div>
              <h2>Linimasa kejadian</h2>
              <p class="muted d-only">Dicatat browser ini sejak halaman dibuka.</p>
            </div>
          </div>
          <ol class="events" id="events"></ol>
        </div>
        <div class="card list-card">
          <div class="card__head">
            <div>
              <h2>Data masuk</h2>
              <p class="muted d-only">"Diterima" berganti-ganti (beban dibagi rata). "Disimpan" selalu di database utama.</p>
            </div>
          </div>
          <div class="table-fit" id="stream-box">
            <table class="stream">
              <thead><tr><th>Jam</th><th>Drone</th><th>Diterima</th><th>Disimpan</th></tr></thead>
              <tbody id="stream"></tbody>
            </table>
          </div>
        </div>
      </div>
    </section>

    <!-- ---------------------------------------------------------- Panduan -->
    <section class="view" data-view="guide" aria-label="Panduan">
      <div class="seg seg--tabs" role="tablist" aria-label="Isi panduan">
        <button type="button" role="tab" data-guide="how" aria-selected="true">Cara kerja</button>
        <button type="button" role="tab" data-guide="test" aria-selected="false">Uji failover</button>
      </div>

      <div class="guide-panel" data-guide="how" role="tabpanel">
        <p class="guide-lead">Perjalanan satu laporan drone <span class="muted">· klik kartu untuk penjelasan</span></p>
        <ol class="flow">
          <li>
            <button type="button" class="step" data-explain>
              <span class="step__num" aria-hidden="true">1</span>
              <span class="avatar avatar--vip"><span data-icon="pin"></span></span>
              <strong>Alamat tunggal (VIP)</strong>
              <span class="step__short">Satu alamat tetap untuk semua drone.</span>
              <span class="step__long d-only">Dipegang penjaga pintu yang bertugas. Kalau ia mati, alamat pindah sendiri ke cadangan dalam ±1 detik.</span>
              <em class="d-only">Ibarat nomor darurat 112: nomornya tetap, petugasnya bisa berganti.</em>
            </button>
          </li>
          <li>
            <button type="button" class="step" data-explain>
              <span class="step__num" aria-hidden="true">2</span>
              <span class="avatar avatar--lb"><span data-icon="lb"></span></span>
              <strong>Penjaga pintu</strong>
              <span class="step__short">Membagi laporan ke server yang sehat.</span>
              <span class="step__long d-only">2 server HAProxy + Keepalived: satu bertugas, satu siaga. Tiap 2 detik ia memeriksa server aplikasi; yang tidak menjawab dilewati.</span>
              <em class="d-only">Ibarat petugas antrean yang mengarahkan orang ke loket yang buka.</em>
            </button>
          </li>
          <li>
            <button type="button" class="step" data-explain>
              <span class="step__num" aria-hidden="true">3</span>
              <span class="avatar avatar--web"><span data-icon="web"></span></span>
              <strong>Server aplikasi</strong>
              <span class="step__short">Server kembar: satu mati, yang lain melayani.</span>
              <span class="step__long d-only">Kodenya sama persis karena dipasang Ansible. Menambah server cukup 1 baris inventory + 1 perintah.</span>
              <em class="d-only">Ibarat beberapa loket dengan petugas yang dilatih sama.</em>
            </button>
          </li>
          <li>
            <button type="button" class="step" data-explain>
              <span class="step__num" aria-hidden="true">4</span>
              <span class="avatar avatar--db"><span data-icon="db"></span></span>
              <strong>Database</strong>
              <span class="step__short">Data disalin ke beberapa server.</span>
              <span class="step__long d-only">Satu node utama menerima tulisan, sisanya menyalin. Kalau utama mati, utama baru dipilih otomatis dalam ±1 detik selama mayoritas hidup.</span>
              <em class="d-only">Ibarat buku catatan yang selalu disalin ke beberapa lemari.</em>
            </button>
          </li>
        </ol>
        <div class="resil" title="Berapa node lagi yang boleh mati di tiap lapisan sementara layanan tetap jalan (dihitung dari status saat ini)">
          <span class="resil__title">Ketahanan saat ini</span>
          <ul class="resil__list">
            <li data-resil="lb"><i></i><span>Penjaga pintu</span><b>—</b></li>
            <li data-resil="web"><i></i><span>Server aplikasi</span><b>—</b></li>
            <li data-resil="db"><i></i><span>Database</span><b>—</b></li>
          </ul>
        </div>
      </div>

      <div class="guide-panel" data-guide="test" role="tabpanel" hidden>
        <!-- Tombol (live-only) muncul kalau layanan uji di ctrl bisa dihubungi; kalau tidak, perintah terminal (term-only). -->
        <div class="card tests-card" id="tests-card">
          <div class="card__head">
            <div>
              <h2>Coba matikan sesuatu</h2>
              <p class="muted term-only">Jalankan di terminal dari folder proyek, lalu buka Ringkasan. Nyalakan lagi: ganti <code>stop</code> jadi <code>start</code>.</p>
              <p class="muted live-only">Klik tombol, lalu lihat dashboard bereaksi.<span class="d-only"> Tombol meminta ctrl menjalankan perintahnya lewat SSH, sama seperti dari terminal. Paling banyak satu server mati per lapisan.</span></p>
            </div>
            <button type="button" class="btn btn--ghost live-only" id="btn-restore" disabled>Pulihkan semua</button>
          </div>
          <ol class="tests">
            <li data-layer="web">
              <strong>Server aplikasi mati</strong>
              <div class="tests__act">
                <code class="term-only">vagrant ssh web2 -c "sudo systemctl stop apache2"</code>
                <button type="button" class="btn btn--danger tests__btn live-only" disabled><span data-icon="stop"></span><span class="tests__lbl">Matikan web2</span></button>
                <code class="tests__cmd live-only d-only">ssh web2 sudo systemctl stop apache2</code>
              </div>
              <span class="tests__res">web2 merah, bebannya pindah ke web lain</span>
            </li>
            <li data-layer="lb">
              <strong>Penjaga pintu mati</strong>
              <div class="tests__act">
                <code class="term-only">vagrant ssh <b data-var="lb">lb1</b> -c "sudo systemctl stop keepalived"</code>
                <button type="button" class="btn btn--danger tests__btn live-only" disabled><span data-icon="stop"></span><span class="tests__lbl">Matikan lb1</span></button>
                <code class="tests__cmd live-only d-only">ssh lb1 sudo systemctl stop keepalived</code>
              </div>
              <span class="tests__res">Jalur pindah ke lb2 dalam ±1 detik</span>
            </li>
            <li data-layer="db">
              <strong>Database utama mati</strong>
              <div class="tests__act">
                <code class="term-only">vagrant ssh <b data-var="primary">db1</b> -c "sudo systemctl stop mysql"</code>
                <button type="button" class="btn btn--danger tests__btn live-only" disabled><span data-icon="stop"></span><span class="tests__lbl">Matikan db1</span></button>
                <code class="tests__cmd live-only d-only">ssh db1 sudo systemctl stop mysql</code>
              </div>
              <span class="tests__res">Label "Utama" pindah ke DB lain</span>
            </li>
          </ol>
          <p class="tests-log live-only" id="tests-log" role="status" aria-live="polite" hidden></p>
          <p class="muted links d-only">Detail teknis HAProxy: <span id="stats-links"></span></p>
        </div>
      </div>
    </section>
  </main>

  <button type="button" class="seam" id="seam" aria-label="Sembunyikan/tampilkan panel kanan" title="Sembunyikan/tampilkan panel kanan"><span data-icon="chevron"></span></button>

  <!-- ============================================================ kolom kanan (menu "Server" di layar kecil) -->
  <aside class="side" id="side" aria-label="Status server">
    <span class="side__title">Status server</span>
    <div class="side__clock">
      <span id="date">—</span>
      <strong id="clock">--:--</strong>
    </div>

    <div class="spot" id="spot">
      <div class="spot__top">
        <span class="avatar avatar--glass"><span data-icon="route"></span></span>
        <div class="spot__who">
          <strong>Permintaan barusan</strong>
          <span class="path" id="spot-path"><span>menunggu…</span></span>
        </div>
        <span class="spot__tag" id="spot-tag">via VIP</span>
      </div>
      <div class="spot__bottom">
        <div class="spot__actions">
          <button type="button" id="btn-sim-spot" aria-label="Luncurkan / hentikan drone simulasi" title="Luncurkan / hentikan drone simulasi"><span data-icon="play"></span></button>
          <button type="button" data-goto="map" aria-label="Buka peta" title="Buka peta drone"><span data-icon="map"></span></button>
          <button type="button" data-goto="events" aria-label="Buka kejadian" title="Buka linimasa kejadian"><span data-icon="bell"></span></button>
        </div>
        <span class="pill pill--light" id="spot-rtt">— ms</span>
      </div>
    </div>

    <div class="groups" id="servers"></div>
  </aside>
</div>

<div class="pop" id="pop" role="dialog" aria-labelledby="pop-title" hidden>
  <div class="pop__head">
    <strong id="pop-title"></strong>
    <button type="button" class="pop__close" id="pop-close" aria-label="Tutup">×</button>
  </div>
  <div class="pop__body" id="pop-body"></div>
  <ul class="pop__list" id="pop-list"></ul>
  <div class="pop__acts" id="pop-acts"></div>
</div>

<noscript><p class="noscript">Dashboard ini butuh JavaScript.</p></noscript>
<script src="assets/vendor/leaflet/leaflet.js"></script>
<script src="assets/vendor/protomaps-leaflet/protomaps-leaflet.js"></script>
<script src="<?= asset('assets/app.js') ?>"></script>
</body>
</html>
