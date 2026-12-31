<?php
declare(strict_types=1);

/**
 * Status seluruh lab dalam satu JSON, dipanggil dashboard (index.php) tiap ±1 detik lewat VIP.
 *   GET /api/status.php
 *
 *   - load balancer : dibaca dari halaman stats HAProxy (CSV) di tiap LB, paralel, timeout pendek
 *   - web server    : UP/DOWN menurut HAProxy di LB yang sedang memegang VIP
 *   - database      : anggota Group Replication + perannya (PRIMARY/SECONDARY), lewat Router port RO
 *   - drone         : posisi terakhir tiap drone, jejak terbang, dan data yang baru masuk
 *
 * Isinya dibaca dari LB dan database paling banyak sekali per detik di tiap web server (cache.php), berapa pun
 * dashboard yang terbuka. Yang berbeda di tiap permintaan (lewat LB mana, dijawab web mana) ditambahkan di akhir.
 *
 * Hanya membaca. Kalau satu bagian gagal (mis. DB mati), bagian lain tetap dikirim supaya dashboard
 * bisa menunjukkan bagian mana yang bermasalah. Daftar LB/web/DB datang dari config.php (inventory).
 */
require __DIR__ . '/../db.php';
require __DIR__ . '/../cache.php';

// Sedikit di bawah 1 detik: dashboard bertanya tiap 1 detik, jadi satu tab selalu mendapat isi yang baru.
const STATUS_MAX_AGE = 0.9;
// Selama satu proses membaca ulang, permintaan lain memakai isi yang umurnya paling tua sekian detik.
const STATUS_MAX_STALE = 3.0;
// Laporan terbaru yang selalu dihitung ulang (lihat count_reports).
const COUNT_TAIL = 500;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

/** Ambil CSV stats dari semua LB sekaligus (paralel): maksimal ±0,8 s walau ada LB yang mati. */
function fetch_lb_stats(array $lbs): array
{
    $out = [];
    if ($lbs === []) {
        return $out;
    }
    $mh = curl_multi_init();
    $handles = [];
    foreach ($lbs as $lb) {
        $ch = curl_init(sprintf('http://%s:%d/stats;csv', $lb['ip'], (int) $lb['stats_port']));
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => 400,
            CURLOPT_TIMEOUT_MS => 800,
        ]);
        curl_multi_add_handle($mh, $ch);
        $handles[$lb['name']] = $ch;
    }
    do {
        $status = curl_multi_exec($mh, $running);
        if ($running) {
            curl_multi_select($mh, 0.1);
        }
    } while ($running && $status === CURLM_OK);

    foreach ($handles as $name => $ch) {
        $body = curl_multi_getcontent($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $out[$name] = ($code === 200 && is_string($body)) ? $body : null;
        curl_multi_remove_handle($mh, $ch);
    }
    curl_multi_close($mh);
    return $out;
}

/** Status tiap server di backend be_web menurut CSV HAProxy, mis. ['web1' => 'UP', 'web2' => 'DOWN']. */
function parse_backends(string $csv): array
{
    $result = [];
    foreach (explode("\n", $csv) as $line) {
        $f = str_getcsv($line, ',', '"', '');
        // Kolom 1 = nama proxy, 2 = nama server, 18 = status (UP, DOWN, "UP 1/2", MAINT, ...).
        if (count($f) > 17 && $f[0] === 'be_web' && $f[1] !== 'BACKEND') {
            $result[$f[1]] = $f[17];
        }
    }
    return $result;
}

/** Sederhanakan status HAProxy: "UP 1/2" (sedang turun) tetap UP, "DOWN 1/2" (sedang naik) tetap DOWN. */
function web_state(?string $raw): string
{
    if ($raw === null) {
        return 'UNKNOWN';
    }
    foreach (['UP', 'DOWN', 'MAINT', 'DRAIN', 'NOLB'] as $prefix) {
        if (str_starts_with($raw, $prefix)) {
            return $prefix === 'NOLB' ? 'DRAIN' : $prefix;
        }
    }
    return 'UNKNOWN';
}

/** Yang terlihat di tiap LB: HAProxy menjawab atau tidak, dan status web server menurut LB itu. */
function read_lbs(array $lbs): array
{
    $stats = fetch_lb_stats($lbs);
    $out = [];
    foreach ($lbs as $lb) {
        $csv = $stats[$lb['name']] ?? null;
        $out[] = [
            'name' => $lb['name'],
            'ip' => $lb['ip'],
            'stats_port' => (int) $lb['stats_port'],
            'haproxy' => $csv !== null,
            'backends' => $csv !== null ? parse_backends($csv) : [],
        ];
    }
    return $out;
}

/** Anggota cluster database, siapa yang utama, dan apakah mayoritasnya masih hidup. */
function read_cluster(mysqli $ro, array $dbs): array
{
    $byIp = [];
    foreach ($ro->query(
        'SELECT MEMBER_HOST, MEMBER_ROLE, MEMBER_STATE FROM performance_schema.replication_group_members'
    ) as $m) {
        $byIp[(string) $m['MEMBER_HOST']] = $m;
    }
    $members = [];
    foreach ($dbs as $d) {
        $m = $byIp[$d['ip']] ?? null;
        unset($byIp[$d['ip']]);
        $members[] = [
            'name' => $d['name'],
            'ip' => $d['ip'],
            'role' => $m['MEMBER_ROLE'] ?? null,
            'state' => $m['MEMBER_STATE'] ?? 'MISSING',   // MISSING = tidak ada di grup (mati / keluar)
        ];
    }
    // Anggota grup yang tidak ada di inventory (mis. db4 masih di cluster tapi barisnya sudah dikomentari).
    foreach ($byIp as $ip => $m) {
        $members[] = ['name' => (string) $ip, 'ip' => (string) $ip, 'role' => $m['MEMBER_ROLE'], 'state' => $m['MEMBER_STATE']];
    }
    $online = 0;
    $primary = null;
    foreach ($members as $m) {
        if ($m['state'] === 'ONLINE') {
            $online++;
            $primary = $m['role'] === 'PRIMARY' ? $m['name'] : $primary;
        }
    }
    $total = count($members);
    return [
        'primary' => $primary,
        'members' => $members,
        'quorum' => ['online' => $online, 'total' => $total, 'need' => intdiv($total, 2) + 1],
    ];
}

/**
 * Laporan terakhir tiap drone, yang terbaru melapor dulu: semua drone yang ada kontak dalam $watch detik terakhir (paling
 * banyak 100), supaya drone yang hilang tidak tergeser dari daftar oleh yang masih terbang, lalu drone lama sampai genap 20.
 *
 * Ada dua waktu. "time" = saat laporannya dibuat di drone, yaitu umur posisinya. "contact" = saat laporan terakhir sampai
 * ke sini: drone yang sedang mengirim laporan susulan dari antreannya punya posisi lama, tetapi kontaknya tidak hilang.
 *
 * Saat tersimpan yang paling baru bisa dibaca langsung dari ujung indeks (drone_id, created_at), satu lompatan per drone.
 * MAX(id) tidak ada di urutan indeks itu, jadi dulu seluruh indeks dibaca.
 */
function read_drones(mysqli $ro, int $watch): array
{
    $drones = [];
    foreach ($ro->query(
        'SELECT t.drone_id, t.lat, t.lon, t.battery, t.rssi, t.served_by, t.db_node, '
        . "DATE_FORMAT(COALESCE(t.reported_at, t.created_at), '%H:%i:%s') AS waktu, "
        . "DATE_FORMAT(t.created_at, '%H:%i:%s') AS kontak, "
        . 'TIMESTAMPDIFF(MICROSECOND, t.created_at, NOW(3)) / 1000000 AS contact_s '
        . 'FROM (SELECT drone_id, MAX(created_at) AS terakhir FROM telemetry GROUP BY drone_id) m '
        . 'JOIN telemetry t ON t.drone_id = m.drone_id AND t.created_at = m.terakhir '
        . 'ORDER BY t.id DESC LIMIT 200'
    ) as $d) {
        // Dua laporan satu drone bisa tersimpan di milidetik yang sama; yang nomornya lebih besar datang duluan.
        if (count($drones) < ($d['contact_s'] < $watch ? 100 : 20)) {
            $drones[(string) $d['drone_id']] ??= [
                'drone_id' => (string) $d['drone_id'],
                'lat' => (float) $d['lat'],
                'lon' => (float) $d['lon'],
                'battery' => $d['battery'] === null ? null : (int) $d['battery'],
                'rssi' => $d['rssi'] === null ? null : (int) $d['rssi'],
                'served_by' => $d['served_by'],
                'db_node' => $d['db_node'],
                'time' => $d['waktu'],
                'contact' => $d['kontak'],
                'contact_s' => (float) $d['contact_s'],
            ];
        }
    }
    return array_values($drones);
}

/** Jejak terbang dari 400 laporan terakhir (per drone, urut lama → baru), dan 8 laporan terbaru untuk "Data masuk". */
function read_latest(mysqli $ro): array
{
    $rows = $ro->query(
        "SELECT id, drone_id, lat, lon, served_by, db_node, DATE_FORMAT(created_at, '%H:%i:%s') AS waktu "
        . 'FROM telemetry ORDER BY id DESC LIMIT 400'
    )->fetch_all(MYSQLI_ASSOC);
    $trails = [];
    foreach (array_reverse($rows) as $r) {
        $trails[(string) $r['drone_id']][] = [(float) $r['lat'], (float) $r['lon']];
    }
    $recent = [];
    foreach (array_slice($rows, 0, 8) as $r) {
        $recent[] = [
            'id' => (int) $r['id'],
            'drone_id' => (string) $r['drone_id'],
            'served_by' => $r['served_by'],
            'db_node' => $r['db_node'],
            'time' => $r['waktu'],
        ];
    }
    return [$trails, $recent];
}

/**
 * Jumlah laporan yang tersimpan: [jumlah, true], atau [perkiraan, false] kalau tabelnya terlalu besar untuk dihitung.
 *
 * Menghitung seluruh tabel hanya sekali per menit. Di antaranya hitungan itu ditambah laporan yang masuk sesudahnya.
 * COUNT_TAIL laporan terbaru tidak ikut disimpan: nomor yang lebih kecil bisa tersimpan sedikit lebih lambat dari nomor di
 * atasnya, dan akan terlewat kalau batasnya tepat di nomor terbesar. Semua web server menghitung ulang di pergantian menit
 * yang sama, supaya setelah ada laporan yang dihapus angkanya tidak berganti-ganti menurut web yang menjawab.
 */
function count_reports(mysqli $ro): array
{
    $minute = intdiv(time(), 60);
    $base = cache_ready() ? apcu_fetch('reports') : false;
    if (!is_array($base) || $minute >= $base['until'] || $minute < $base['until'] - 30) {
        $last = (int) $ro->query('SELECT COALESCE(MAX(id), 0) FROM telemetry')->fetch_row()[0];
        $upTo = max(0, $last - COUNT_TAIL);
        try {
            $n = (int) $ro->query(
                'SELECT /*+ MAX_EXECUTION_TIME(1000) */ COUNT(*) FROM telemetry WHERE id <= ' . $upTo
            )->fetch_row()[0];
            $base = ['until' => $minute + 1, 'up_to' => $upTo, 'n' => $n, 'exact' => true];
        } catch (mysqli_sql_exception $e) {
            if ($e->getCode() !== 3024) {   // 3024 = melewati MAX_EXECUTION_TIME
                throw $e;
            }
            // Perkiraan dari statistik InnoDB, dan baru dicoba dihitung lagi setengah jam kemudian.
            $ro->query('SET SESSION information_schema_stats_expiry = 0');
            $n = (int) $ro->query(
                "SELECT TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telemetry'"
            )->fetch_row()[0];
            $base = ['until' => $minute + 30, 'up_to' => $last, 'n' => $n, 'exact' => false];
        }
        if (cache_ready()) {
            apcu_store('reports', $base);
        }
    }
    $new = (int) $ro->query('SELECT COUNT(*) FROM telemetry WHERE id > ' . $base['up_to'])->fetch_row()[0];
    return [$base['n'] + $new, $base['exact']];
}

/** Lalu lintas 2 menit terakhir per 5 detik: [awal_bucket_unix, web_penerima, node_db_penulis, jumlah]. */
function read_traffic(mysqli $ro): array
{
    $rows = [];
    foreach ($ro->query(
        'SELECT FLOOR(UNIX_TIMESTAMP(created_at) / 5) * 5 AS b, served_by, db_node, COUNT(*) AS n '
        . 'FROM telemetry WHERE created_at >= NOW() - INTERVAL 130 SECOND GROUP BY b, served_by, db_node'
    ) as $r) {
        $rows[] = [(int) $r['b'], (string) $r['served_by'], (string) $r['db_node'], (int) $r['n']];
    }
    return $rows;
}

/** Seluruh isi yang sama untuk semua dashboard. Dipanggil lewat shared_result, bukan langsung. */
function read_lab(array $cfg): array
{
    $lab = [
        'data_ms' => (int) round(microtime(true) * 1000),
        'lbs' => read_lbs($cfg['lbs'] ?? []),
        'db' => ['ok' => false, 'error' => null, 'primary' => null, 'reader' => null, 'members' => [], 'quorum' => null],
        'telemetry' => [
            'ok' => false, 'error' => null, 'total' => 0, 'total_exact' => true, 'drones' => [], 'trails' => [], 'recent' => [],
            'traffic' => ['bucket_s' => 5, 'window_s' => 120, 'now' => null, 'rows' => []],
        ],
    ];
    try {
        // Batas waktunya lebih pendek dari kesabaran dashboard (3,5 detik), supaya yang sampai ke pengguna adalah
        // "database tidak terbaca", bukan "tidak ada jawaban".
        $ro = db_connect('ro', 2, 2);
        // Jam acuan grafik diambil dari DB (bukan PHP/browser) supaya bucket tidak bergeser karena selisih jam.
        [$lab['db']['reader'], $now] = $ro->query('SELECT @@hostname, UNIX_TIMESTAMP(NOW())')->fetch_row();
        $lab['telemetry']['traffic']['now'] = (int) $now;
    } catch (Throwable $e) {
        $lab['db']['error'] = $lab['telemetry']['error'] = public_error('status', $e);
        return $lab;
    }
    try {
        $lab['db'] = ['ok' => true] + read_cluster($ro, $cfg['dbs'] ?? []) + $lab['db'];
    } catch (Throwable $e) {
        $lab['db']['error'] = public_error('status cluster', $e);
    }
    $tele = $lab['telemetry'];
    try {
        $tele['drones'] = read_drones($ro, (int) ($cfg['peringatan']['pantau_s'] ?? 600));
        [$tele['trails'], $tele['recent']] = read_latest($ro);
        $tele['traffic']['rows'] = read_traffic($ro);
        [$tele['total'], $tele['total_exact']] = count_reports($ro);
        $tele['ok'] = true;
    } catch (Throwable $e) {
        $tele['error'] = public_error('status telemetry', $e);
    }
    $lab['telemetry'] = $tele;
    $ro->close();
    return $lab;
}

$t0 = microtime(true);
$cfg = app_config();
$viaLb = $_SERVER['HTTP_X_VIA_LB'] ?? null;
[$lab, $age] = shared_result('status', STATUS_MAX_AGE, STATUS_MAX_STALE, static fn (): array => read_lab($cfg));

// Request ini datang lewat VIP; LB yang meneruskannya (header X-Via-LB) = pemegang VIP saat ini. Status web server
// diambil dari LB itu; kalau halaman dibuka tidak lewat VIP, dari LB pertama yang menjawab.
$view = null;
foreach ($lab['lbs'] as &$lb) {
    $lb['vip'] = $viaLb !== null && $viaLb === $lb['name'];
    if ($lb['haproxy'] && ($view === null || $lb['vip'])) {
        $view = $lb['backends'];
    }
    $lb['backends'] = (object) $lb['backends'];
}
unset($lb);

$webs = [];
foreach ($cfg['webs'] ?? [] as $w) {
    $raw = $view[$w['name']] ?? null;
    $webs[] = ['name' => $w['name'], 'ip' => $w['ip'], 'state' => web_state($raw), 'raw' => $raw];
}

foreach ($lab['telemetry']['drones'] as &$d) {
    $d['contact_s'] = round($d['contact_s'] + $age, 1);
}
unset($d);
$lab['telemetry']['trails'] = (object) $lab['telemetry']['trails'];

echo json_encode([
    'ok' => true,
    'time_ms' => (int) round(microtime(true) * 1000),
    'elapsed_ms' => (int) round((microtime(true) - $t0) * 1000),
    // Kapan isi di bawah dibaca. Umur simpanan tiap web server berbeda, jadi dashboard membuang jawaban yang lebih tua dari
    // yang sudah tampil.
    'data_ms' => $lab['data_ms'],
    'vip' => $cfg['vip'] ?? null,
    'uji_api' => $cfg['uji_api'] ?? null,
    'riwayat' => $cfg['riwayat'] ?? null,
    'peringatan' => $cfg['peringatan'] ?? null,
    'served_by' => (string) gethostname(),
    'via_lb' => $viaLb,
    'lbs' => $lab['lbs'],
    'webs' => $webs,
    'db' => $lab['db'],
    'telemetry' => $lab['telemetry'],
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
