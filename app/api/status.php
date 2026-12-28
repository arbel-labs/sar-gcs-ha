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
 * Hanya membaca. Kalau satu bagian gagal (mis. DB mati), bagian lain tetap dikirim supaya dashboard
 * bisa menunjukkan bagian mana yang bermasalah. Daftar LB/web/DB datang dari config.php (inventory).
 */
require __DIR__ . '/../db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$t0 = microtime(true);
$cfg = app_config();
$servedBy = (string) gethostname();
$viaLb = $_SERVER['HTTP_X_VIA_LB'] ?? null;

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

// ---------------------------------------------------------------- load balancer + web
$lbStats = fetch_lb_stats($cfg['lbs'] ?? []);
$lbs = [];
$viewLb = null;
foreach ($cfg['lbs'] ?? [] as $lb) {
    $csv = $lbStats[$lb['name']] ?? null;
    $entry = [
        'name' => $lb['name'],
        'ip' => $lb['ip'],
        'stats_port' => (int) $lb['stats_port'],
        'haproxy' => $csv !== null,
        // Request ini datang lewat VIP; LB yang meneruskannya (header X-Via-LB) = pemegang VIP saat ini.
        'vip' => $viaLb !== null && $viaLb === $lb['name'],
        'backends' => $csv !== null ? parse_backends($csv) : [],
    ];
    $lbs[] = $entry;
    if ($csv !== null && ($viewLb === null || $entry['vip'])) {
        $viewLb = $entry;
    }
}

$webs = [];
foreach ($cfg['webs'] ?? [] as $w) {
    $raw = $viewLb['backends'][$w['name']] ?? null;
    $webs[] = ['name' => $w['name'], 'ip' => $w['ip'], 'state' => web_state($raw), 'raw' => $raw];
}
foreach ($lbs as &$entry) {
    $entry['backends'] = (object) $entry['backends'];
}
unset($entry);

// ---------------------------------------------------------------- database + telemetry
$db = ['ok' => false, 'error' => null, 'primary' => null, 'reader' => null, 'members' => [], 'quorum' => null];
$tele = [
    'ok' => false, 'error' => null, 'total' => 0, 'drones' => [], 'trails' => (object) [], 'recent' => [],
    // Lalu lintas 2 menit terakhir per 5 detik: [awal_bucket_unix, web_penerima, node_db_penulis, jumlah].
    'traffic' => ['bucket_s' => 5, 'window_s' => 120, 'now' => null, 'rows' => []],
];

$ro = null;
try {
    $ro = db_connect('ro');
    $db['reader'] = (string) $ro->query('SELECT @@hostname')->fetch_row()[0];
} catch (Throwable $e) {
    $db['error'] = $tele['error'] = public_error('status', $e);
}

if ($ro !== null) {
    try {
        $rows = $ro->query(
            'SELECT MEMBER_HOST, MEMBER_ROLE, MEMBER_STATE FROM performance_schema.replication_group_members'
        )->fetch_all(MYSQLI_ASSOC);
        $byIp = [];
        foreach ($rows as $m) {
            $byIp[(string) $m['MEMBER_HOST']] = $m;
        }
        $members = [];
        foreach ($cfg['dbs'] ?? [] as $d) {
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
        foreach ($members as $m) {
            if ($m['state'] === 'ONLINE') {
                $online++;
                if ($m['role'] === 'PRIMARY') {
                    $db['primary'] = $m['name'];
                }
            }
        }
        $total = count($members);
        $db['members'] = $members;
        $db['quorum'] = ['online' => $online, 'total' => $total, 'need' => intdiv($total, 2) + 1];
        $db['ok'] = true;
    } catch (Throwable $e) {
        $db['error'] = public_error('status cluster', $e);
    }

    try {
        $tele['total'] = (int) $ro->query('SELECT COUNT(*) FROM telemetry')->fetch_row()[0];

        // Posisi terakhir tiap drone (maks 20 drone terbaru). Umurnya dihitung dari saat laporan dibuat, bukan saat
        // tersimpan: laporan susulan dari antrean drone tidak boleh terlihat seperti posisi terbaru.
        $drones = $ro->query(
            'SELECT t.drone_id, t.lat, t.lon, t.battery, t.rssi, t.served_by, t.db_node, '
            . "DATE_FORMAT(COALESCE(t.reported_at, t.created_at), '%H:%i:%s') AS waktu, "
            . 'TIMESTAMPDIFF(MICROSECOND, COALESCE(t.reported_at, t.created_at), NOW(3)) / 1000000 AS age_s '
            . 'FROM telemetry t '
            . 'JOIN (SELECT drone_id, MAX(id) AS id FROM telemetry GROUP BY drone_id) m ON m.id = t.id '
            . 'ORDER BY t.id DESC LIMIT 20'
        )->fetch_all(MYSQLI_ASSOC);
        foreach ($drones as $d) {
            $tele['drones'][] = [
                'drone_id' => (string) $d['drone_id'],
                'lat' => (float) $d['lat'],
                'lon' => (float) $d['lon'],
                'battery' => $d['battery'] === null ? null : (int) $d['battery'],
                'rssi' => $d['rssi'] === null ? null : (int) $d['rssi'],
                'served_by' => $d['served_by'],
                'db_node' => $d['db_node'],
                'time' => $d['waktu'],
                'age_s' => round((float) $d['age_s'], 1),
            ];
        }

        // Jejak terbang: 400 titik terakhir, dikelompokkan per drone (urut lama → baru).
        $trail = [];
        $points = $ro->query('SELECT drone_id, lat, lon FROM telemetry ORDER BY id DESC LIMIT 400')->fetch_all(MYSQLI_NUM);
        foreach (array_reverse($points) as [$id, $lat, $lon]) {
            $trail[(string) $id][] = [(float) $lat, (float) $lon];
        }
        $tele['trails'] = (object) $trail;

        $recent = $ro->query(
            "SELECT id, drone_id, served_by, db_node, DATE_FORMAT(created_at, '%H:%i:%s') AS waktu "
            . 'FROM telemetry ORDER BY id DESC LIMIT 8'
        )->fetch_all(MYSQLI_ASSOC);
        foreach ($recent as $r) {
            $tele['recent'][] = [
                'id' => (int) $r['id'],
                'drone_id' => (string) $r['drone_id'],
                'served_by' => $r['served_by'],
                'db_node' => $r['db_node'],
                'time' => $r['waktu'],
            ];
        }
        // Jam acuan diambil dari DB (bukan PHP/browser) supaya bucket tidak bergeser karena selisih jam.
        $tele['traffic']['now'] = (int) $ro->query('SELECT UNIX_TIMESTAMP(NOW())')->fetch_row()[0];
        $traffic = $ro->query(
            'SELECT FLOOR(UNIX_TIMESTAMP(created_at) / 5) * 5 AS b, served_by, db_node, COUNT(*) AS n '
            . 'FROM telemetry WHERE created_at >= NOW() - INTERVAL 130 SECOND GROUP BY b, served_by, db_node'
        )->fetch_all(MYSQLI_NUM);
        foreach ($traffic as [$b, $web, $node, $n]) {
            $tele['traffic']['rows'][] = [(int) $b, (string) $web, (string) $node, (int) $n];
        }
        $tele['ok'] = true;
    } catch (Throwable $e) {
        $tele['error'] = public_error('status telemetry', $e);
    }
    $ro->close();
}

echo json_encode([
    'ok' => true,
    'time_ms' => (int) round(microtime(true) * 1000),
    'elapsed_ms' => (int) round((microtime(true) - $t0) * 1000),
    'vip' => $cfg['vip'] ?? null,
    'uji_api' => $cfg['uji_api'] ?? null,
    'served_by' => $servedBy,
    'via_lb' => $viaLb,
    'lbs' => $lbs,
    'webs' => $webs,
    'db' => $db,
    'telemetry' => $tele,
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
