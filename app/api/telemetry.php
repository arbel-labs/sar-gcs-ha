<?php
declare(strict_types=1);

/**
 * API telemetry drone.
 *   POST /api/telemetry.php   body JSON: {"drone_id":"SCOUT-1","lat":-6.2,"lon":106.8,"battery":90,"rssi":-60}
 *        → ditulis lewat port RW Router (PRIMARY). Respons menyebut web server & node DB yang menulis.
 *   GET  /api/telemetry.php?limit=20
 *        → dibaca lewat port RO Router (SECONDARY).
 */
require __DIR__ . '/../db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$servedBy = (string) gethostname();
$viaLb = $_SERVER['HTTP_X_VIA_LB'] ?? null;

function respond(int $code, array $body): void
{
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_SLASHES) . "\n";
    exit;
}

try {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
        $in = json_decode(file_get_contents('php://input') ?: '', true);
        if (!is_array($in)) {
            respond(400, ['ok' => false, 'served_by' => $servedBy, 'error' => 'body harus JSON']);
        }

        $droneId = trim((string) ($in['drone_id'] ?? ''));
        $latOk = isset($in['lat']) && is_numeric($in['lat']);
        $lonOk = isset($in['lon']) && is_numeric($in['lon']);
        if ($droneId === '' || strlen($droneId) > 32 || !$latOk || !$lonOk) {
            respond(422, ['ok' => false, 'served_by' => $servedBy, 'error' => 'wajib: drone_id (maks 32 karakter), lat, lon']);
        }

        $lat = (float) $in['lat'];
        $lon = (float) $in['lon'];
        $battery = isset($in['battery']) ? max(0, min(100, (int) $in['battery'])) : null;
        $rssi = isset($in['rssi']) ? (int) $in['rssi'] : null;

        $db = db_connect('rw');
        // @@hostname dievaluasi di node DB yang menulis → terlihat primary mana yang aktif saat itu.
        $stmt = $db->prepare(
            'INSERT INTO telemetry (drone_id, lat, lon, battery, rssi, served_by, db_node) '
            . 'VALUES (?, ?, ?, ?, ?, ?, @@hostname)'
        );
        $stmt->bind_param('sddiis', $droneId, $lat, $lon, $battery, $rssi, $servedBy);
        $stmt->execute();
        $id = (int) $db->insert_id;
        $dbNode = (string) $db->query('SELECT @@hostname')->fetch_row()[0];

        respond(201, [
            'ok' => true,
            'id' => $id,
            'served_by' => $servedBy,
            'via_lb' => $viaLb,
            'db_node' => $dbNode,
        ]);
    }

    $limit = max(1, min(100, (int) ($_GET['limit'] ?? 20)));
    $db = db_connect('ro');
    $rows = $db->query(
        'SELECT id, drone_id, lat, lon, battery, rssi, served_by, db_node, created_at '
        . "FROM telemetry ORDER BY id DESC LIMIT {$limit}"
    )->fetch_all(MYSQLI_ASSOC);
    $readFrom = (string) $db->query('SELECT @@hostname')->fetch_row()[0];

    respond(200, [
        'ok' => true,
        'served_by' => $servedBy,
        'via_lb' => $viaLb,
        'read_from' => $readFrom,
        'rows' => $rows,
    ]);
} catch (Throwable $e) {
    respond(503, ['ok' => false, 'served_by' => $servedBy, 'via_lb' => $viaLb, 'error' => $e->getMessage()]);
}
