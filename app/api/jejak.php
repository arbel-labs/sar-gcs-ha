<?php
declare(strict_types=1);

/**
 * Jejak terbang terakhir satu drone, sebagai berkas unduhan.
 *   GET /api/jejak.php?drone=ELANG-1&format=gpx   untuk Google Earth, QGIS, dan aplikasi GPS
 *   GET /api/jejak.php?drone=ELANG-1&format=csv   untuk Excel; berisi juga baterai, sinyal, dan server yang menyimpan
 *
 * "Terakhir" = mundur dari laporan paling baru sampai bertemu jeda lebih dari 10 menit, paling jauh 24 jam. Waktunya
 * waktu laporan dibuat di drone, jadi laporan susulan dari antrean drone tetap berada di urutan yang benar.
 */
require __DIR__ . '/../db.php';

const GAP_S = 600;

function fail(int $code, string $message): never
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE) . "\n";
    exit;
}

/** Excel menjalankan isi sel yang diawali tanda ini sebagai rumus, sedangkan nama drone bisa berisi apa saja. */
function csv_text(?string $s): string
{
    return preg_match('/^[=+\-@\t\r]/', (string) $s) === 1 ? "'" . $s : (string) $s;
}

header('Cache-Control: no-store');
$drone = is_string($_GET['drone'] ?? null) ? trim($_GET['drone']) : '';
$format = $_GET['format'] ?? 'gpx';
if (preg_match('/^\P{C}{1,32}$/u', $drone) !== 1) {
    fail(400, 'drone wajib, 1-32 karakter');
}
if (!in_array($format, ['gpx', 'csv'], true)) {
    fail(400, 'format harus gpx atau csv');
}

try {
    $db = db_connect('ro');
    $stmt = $db->prepare(
        'SELECT MAX(waktu) FROM ('
        . ' SELECT waktu, LAG(waktu) OVER (ORDER BY waktu) AS sebelumnya FROM ('
        . '  SELECT COALESCE(reported_at, created_at) AS waktu FROM telemetry WHERE drone_id = ? AND created_at >='
        . '   (SELECT MAX(created_at) FROM telemetry WHERE drone_id = ?) - INTERVAL 1 DAY) a'
        . ') b WHERE sebelumnya IS NULL OR waktu > sebelumnya + INTERVAL ' . GAP_S . ' SECOND'
    );
    $stmt->execute([$drone, $drone]);
    $start = $stmt->get_result()->fetch_row()[0];
    if ($start === null) {
        fail(404, 'belum ada laporan dari drone itu');
    }

    // Dibaca dan dikirim baris demi baris (bind_result tanpa store_result): penerbangan 24 jam tidak menumpuk di memori.
    $stmt = $db->prepare(
        "SELECT drone_id, DATE_FORMAT(COALESCE(reported_at, created_at), '%Y-%m-%d %H:%i:%s'), "
        . 'UNIX_TIMESTAMP(COALESCE(reported_at, created_at)), lat, lon, battery, rssi, served_by, db_node FROM telemetry '
        . 'WHERE drone_id = ? AND created_at >= ? AND COALESCE(reported_at, created_at) >= ? '
        . 'ORDER BY COALESCE(reported_at, created_at), id'
    );
    $stmt->execute([$drone, $start, $start]);
    $stmt->bind_result($name, $local, $epoch, $lat, $lon, $battery, $rssi, $web, $node);
    $more = $stmt->fetch();
} catch (Throwable $e) {
    fail(503, public_error('jejak', $e));
}

$file = 'jejak-' . preg_replace('/[^A-Za-z0-9_-]+/', '_', $drone) . '-' . preg_replace('/[^0-9]/', '', substr($start, 0, 16));
header('Content-Disposition: attachment; filename="' . $file . '.' . $format . '"');
header('X-Content-Type-Options: nosniff');

if ($format === 'csv') {
    header('Content-Type: text/csv; charset=utf-8');
    $out = fopen('php://output', 'w');
    fputcsv($out, ['waktu', 'drone', 'lat', 'lon', 'baterai_persen', 'sinyal_dbm', 'diterima', 'disimpan'], ',', '"', '');
    for (; $more; $more = $stmt->fetch()) {
        fputcsv($out, [$local, csv_text($name), $lat, $lon, $battery, $rssi, csv_text($web), csv_text($node)], ',', '"', '');
    }
    exit;
}

header('Content-Type: application/gpx+xml; charset=utf-8');
echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n"
    . '<gpx version="1.1" creator="GCS SAR" xmlns="http://www.topografix.com/GPX/1/1">' . "\n"
    . '<trk><name>' . htmlspecialchars($drone, ENT_XML1 | ENT_QUOTES, 'UTF-8') . "</name><trkseg>\n";
for (; $more; $more = $stmt->fetch()) {
    // GPX meminta waktu UTC. $epoch berisi detik dan milidetik, misalnya 1767091234.567.
    [$s, $ms] = explode('.', (string) $epoch) + [1 => '000'];
    printf("<trkpt lat=\"%s\" lon=\"%s\"><time>%s.%sZ</time></trkpt>\n", $lat, $lon, gmdate('Y-m-d\TH:i:s', (int) $s), $ms);
}
echo "</trkseg></trk></gpx>\n";
