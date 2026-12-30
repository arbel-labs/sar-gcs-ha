<?php
declare(strict_types=1);

/**
 * API telemetry drone.
 *   POST /api/telemetry.php   header X-Drone-Token: token milik drone itu, body JSON:
 *        {"msg_id":"<UUID>","age_s":0,"drone_id":"SCOUT-1","lat":-6.2,"lon":106.8,"battery":90,"rssi":-60}
 *        → ditulis lewat port RW Router (PRIMARY). Balasan menyebut web server & node DB yang menulis.
 *        msg_id = nomor unik laporan, dibuat pengirim. Kiriman ulang dengan nomor yang sama tidak menambah baris.
 *        age_s  = umur laporan saat dikirim (detik). Dikirim umurnya, bukan jamnya, karena jam drone bisa salah.
 *        Keduanya opsional, jadi pengirim lama tetap diterima (tanpa jaminan "tepat satu kali").
 *   GET  /api/telemetry.php?limit=20
 *        → dibaca lewat port RO Router (SECONDARY).
 *
 * Arti kode balasan POST bagi pengirim yang punya antrean:
 *   201 tersimpan, 200 ternyata sudah tersimpan sebelumnya → hapus dari antrean
 *   400/422 isi laporan salah → buang, dikirim ulang pun tetap ditolak
 *   401 tanpa token, 403 token salah → simpan; laporannya tidak salah, tokennya yang harus dibetulkan
 *   429 terlalu banyak kiriman (dijawab HAProxy, tidak sampai ke sini) → simpan, kirim lagi nanti
 *   503 atau tidak ada balasan → simpan, kirim lagi dengan msg_id yang sama
 *
 * Balasan untuk kiriman yang tokennya benar membawa header "X-Token-Drone: sah". HAProxy memakainya untuk kuota: POST
 * tanpa header itu dihitung sebagai kiriman dengan token salah dari alamat IP tersebut.
 */
require __DIR__ . '/../db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$servedBy = (string) gethostname();
$viaLb = $_SERVER['HTTP_X_VIA_LB'] ?? null;

// Saat PRIMARY berpindah, request ditahan sebentar dan dicoba lagi di sini, jadi gangguan singkat tidak sampai ke drone.
// Percobaan baru tidak dimulai lagi setelah 1,5 s, karena drone hanya menunggu 2 s. Gangguan yang lebih lama ditutup
// antrean di drone.
const RETRY_BUDGET_S = 1.5;
const RETRY_PAUSE_S = 0.3;

// Kode error MySQL yang berarti "PRIMARY sedang berpindah atau koneksi putus", jadi layak dicoba lagi.
const RETRY_CODES = [
    1053,        // server sedang dimatikan
    1290, 1836,  // read-only: node ini bukan PRIMARY lagi
    2002, 2003,  // Router belum punya PRIMARY untuk dituju
    2006, 2013,  // koneksi putus di tengah jalan; laporannya bisa saja sempat tersimpan
    3032,        // node dikeluarkan dari grup (offline_mode)
    3100, 3101,  // Group Replication membatalkan commit
];

function respond(int $code, array $body): void
{
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
    exit;
}

/** Nama drone di laporan, atau string kosong kalau tidak ada. */
function drone_id(array $in): string
{
    return is_scalar($in['drone_id'] ?? null) ? trim((string) $in['drone_id']) : '';
}

/**
 * Token yang seharusnya dimiliki satu drone: HMAC-SHA256 dari namanya, dengan kunci yang hanya ada di server. Karena
 * dihitung dari nama, token satu drone tidak bisa dipakai mengirim atas nama drone lain. Rumus yang sama ada di
 * ansible/playbooks/filter_plugins/gcs.py, yang membuat token untuk dibagikan.
 */
function drone_token(string $droneId): string
{
    $cfg = app_config();
    $key = (string) ($cfg['drone_token_key'] ?? '');
    if ($key === '') {
        throw new RuntimeException('drone_token_key belum ada di config.php: jalankan role app');
    }
    return hash_hmac('sha256', $droneId . "\n" . (int) ($cfg['drone_token_seri'][$droneId] ?? 1), $key);
}

/** Angka dalam rentang [$min, $max]; selain itu (termasuk teks dan tak hingga) null. */
function number_in(mixed $value, float $min, float $max): ?float
{
    if (!is_numeric($value)) {
        return null;
    }
    $n = (float) $value;
    return $n >= $min && $n <= $max ? $n : null;
}

/**
 * Periksa isi laporan. Yang dikembalikan array siap simpan, atau string berisi alasan penolakan.
 * Semua batas kolom diperiksa di sini: kalau baru ditolak database, pengirim mengira databasenya yang bermasalah
 * dan akan mengirim ulang laporan yang salah itu terus-menerus.
 */
function parse_report(array $in): array|string
{
    $r = [];

    $droneId = drone_id($in);
    if (preg_match('/^\P{C}{1,32}$/u', $droneId) !== 1) {
        return 'drone_id wajib, 1-32 karakter';
    }
    $r['drone_id'] = $droneId;

    foreach (['lat' => 90.0, 'lon' => 180.0] as $key => $max) {
        $r[$key] = number_in($in[$key] ?? null, -$max, $max);
        if ($r[$key] === null) {
            return sprintf('%s wajib, angka antara -%d dan %d', $key, $max, $max);
        }
    }

    foreach (['battery' => [0.0, 100.0], 'rssi' => [-200.0, 50.0]] as $key => [$min, $max]) {
        $n = isset($in[$key]) ? number_in($in[$key], $min, $max) : null;
        if (isset($in[$key]) && $n === null) {
            return sprintf('%s harus angka antara %d dan %d', $key, $min, $max);
        }
        $r[$key] = $n === null ? null : (int) round($n);
    }

    $r['msg_id'] = null;
    if (isset($in['msg_id'])) {
        $id = is_string($in['msg_id']) ? strtolower($in['msg_id']) : '';
        if (preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/', $id) !== 1) {
            return 'msg_id harus UUID';
        }
        $r['msg_id'] = $id;
    }

    $r['age_s'] = null;
    if (isset($in['age_s'])) {
        $r['age_s'] = number_in($in['age_s'], 0.0, 30 * 86400.0);
        if ($r['age_s'] === null) {
            return 'age_s harus angka 0 atau lebih (umur laporan dalam detik, paling lama 30 hari)';
        }
    }
    return $r;
}

/** Satu kali percobaan menyimpan. Batas waktunya pendek: satu percobaan tidak boleh menghabiskan seluruh jatah. */
function save_report(array $r, string $servedBy): array
{
    $db = db_connect('rw', 1, 1);
    // Umur ditambah lama request ini ditahan di server, jadi reported_at tetap waktu laporan dibuat.
    $ageUs = $r['age_s'] === null
        ? null
        : (int) round(($r['age_s'] + microtime(true) - $_SERVER['REQUEST_TIME_FLOAT']) * 1e6);

    // @@hostname dievaluasi di node DB yang menulis → terlihat primary mana yang aktif saat itu.
    // Nomor yang sudah ada tidak menambah baris: id-nya diisi dengan dirinya sendiri, supaya insert_id menunjuk
    // baris yang lama.
    $stmt = $db->prepare(
        'INSERT INTO telemetry (msg_id, drone_id, lat, lon, battery, rssi, served_by, db_node, reported_at) '
        . 'VALUES (?, ?, ?, ?, ?, ?, ?, @@hostname, NOW(3) - INTERVAL ? MICROSECOND) '
        . 'ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)'
    );
    $stmt->bind_param(
        'ssddiisi',
        $r['msg_id'],
        $r['drone_id'],
        $r['lat'],
        $r['lon'],
        $r['battery'],
        $r['rssi'],
        $servedBy,
        $ageUs
    );
    $stmt->execute();
    $id = (int) $db->insert_id;
    $duplicate = $stmt->affected_rows !== 1;   // 1 = baris baru
    $dbNode = (string) $db->query("SELECT db_node FROM telemetry WHERE id = {$id}")->fetch_row()[0];
    return ['id' => $id, 'duplicate' => $duplicate, 'db_node' => $dbNode];
}

/** Simpan; ulangi selama jatah waktu masih ada kalau penyebabnya PRIMARY yang sedang berpindah. */
function save_with_retry(array $r, string $servedBy): array
{
    $deadline = $_SERVER['REQUEST_TIME_FLOAT'] + RETRY_BUDGET_S;
    for ($try = 1; ; $try++) {
        try {
            return save_report($r, $servedBy) + ['tries' => $try];
        } catch (mysqli_sql_exception $e) {
            // Tanpa msg_id, mengulang bisa membuat data ganda: percobaan yang putus mungkin sempat tersimpan.
            if ($r['msg_id'] === null || !in_array($e->getCode(), RETRY_CODES, true)
                || microtime(true) + RETRY_PAUSE_S >= $deadline) {
                throw $e;
            }
            error_log(sprintf('gcs telemetry POST: percobaan %d gagal [%d] %s', $try, $e->getCode(), $e->getMessage()));
            usleep((int) (RETRY_PAUSE_S * 1e6));
        }
    }
}

$who = ['served_by' => $servedBy, 'via_lb' => $viaLb];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
try {
    if ($method === 'POST') {
        $token = (string) ($_SERVER['HTTP_X_DRONE_TOKEN'] ?? '');
        if ($token === '') {
            header('WWW-Authenticate: X-Drone-Token');
            respond(401, ['ok' => false] + $who + ['error' => 'butuh token drone (header X-Drone-Token)']);
        }
        $in = json_decode(file_get_contents('php://input') ?: '', true);
        if (!is_array($in)) {
            respond(400, ['ok' => false] + $who + ['error' => 'body harus JSON']);
        }
        if (!hash_equals(drone_token(drone_id($in)), $token)) {
            respond(403, ['ok' => false] + $who + ['error' => 'token tidak cocok dengan drone_id']);
        }
        header('X-Token-Drone: sah');
        $report = parse_report($in);
        if (is_string($report)) {
            respond(422, ['ok' => false] + $who + ['error' => $report]);
        }
        $saved = save_with_retry($report, $servedBy);
        respond($saved['duplicate'] ? 200 : 201, ['ok' => true] + $saved + $who);
    }

    $limit = max(1, min(100, (int) ($_GET['limit'] ?? 20)));
    $db = db_connect('ro');
    $rows = $db->query(
        'SELECT id, drone_id, lat, lon, battery, rssi, served_by, db_node, created_at, reported_at '
        . "FROM telemetry ORDER BY id DESC LIMIT {$limit}"
    )->fetch_all(MYSQLI_ASSOC);
    $readFrom = (string) $db->query('SELECT @@hostname')->fetch_row()[0];

    respond(200, ['ok' => true] + $who + ['read_from' => $readFrom, 'rows' => $rows]);
} catch (Throwable $e) {
    // Kode error MySQL ikut dikirim (hanya angka) supaya hasil uji bisa menunjukkan penyebabnya.
    respond(503, ['ok' => false] + $who + ['error' => public_error("telemetry {$method}", $e), 'code' => $e->getCode()]);
}
