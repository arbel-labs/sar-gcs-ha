<?php
declare(strict_types=1);

/**
 * Dashboard GCS: menunjukkan jalur satu request — LB mana, web server mana, node DB mana —
 * plus telemetry terbaru. Refresh otomatis tiap 2 detik (tambahkan ?static untuk mematikan).
 */
require __DIR__ . '/db.php';

$servedBy = (string) gethostname();
$viaLb = $_SERVER['HTTP_X_VIA_LB'] ?? '-';
$primary = null;
$reader = null;
$total = 0;
$rows = [];
$error = null;

try {
    $rw = db_connect('rw');
    $primary = (string) $rw->query('SELECT @@hostname')->fetch_row()[0];
    $rw->close();

    $ro = db_connect('ro');
    $reader = (string) $ro->query('SELECT @@hostname')->fetch_row()[0];
    $total = (int) $ro->query('SELECT COUNT(*) FROM telemetry')->fetch_row()[0];
    $rows = $ro->query(
        'SELECT drone_id, lat, lon, battery, rssi, served_by, db_node, created_at '
        . 'FROM telemetry ORDER BY id DESC LIMIT 12'
    )->fetch_all(MYSQLI_ASSOC);
    $ro->close();
} catch (Throwable $e) {
    $error = $e->getMessage();
}
?>
<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<?php if (!isset($_GET['static'])): ?>
<meta http-equiv="refresh" content="2">
<?php endif; ?>
<title>GCS SAR — Backend HA</title>
<style>
  :root { --teal: #0f9d7a; --teal-bg: #e1f5ee; --purple: #5b4fc4; --purple-bg: #eeedfe;
          --coral: #d85a30; --coral-bg: #faece7; --ink: #1f2430; --muted: #6b7280; --line: #e5e7eb; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: #f7f8fa; }
  main { max-width: 980px; margin: 0 auto; padding: 28px 20px 40px; }
  h1 { font-size: 22px; margin: 0; font-weight: 600; }
  h1 span { color: var(--teal); }
  .sub { color: var(--muted); margin: 6px 0 22px; font-size: 14px; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; border-top: 4px solid var(--teal); }
  .card.db { border-top-color: var(--purple); }
  .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  .value { font-size: 22px; font-weight: 600; margin-top: 6px; color: var(--teal); }
  .card.db .value { color: var(--purple); }
  .alert { margin-top: 18px; background: var(--coral-bg); color: #712b13; border-radius: 12px; padding: 14px 16px; font-size: 14px; }
  .panel { margin-top: 18px; background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
  .panel h2 { font-size: 15px; margin: 0 0 10px; font-weight: 600; }
  .panel h2 small { color: var(--muted); font-weight: 400; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--muted); font-weight: 500; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; }
  .pill.web { background: var(--teal-bg); color: #085041; }
  .pill.db { background: var(--purple-bg); color: #3c3489; }
  footer { margin-top: 18px; font-size: 12px; color: var(--muted); }
  @media (max-width: 720px) { .cards { grid-template-columns: repeat(2, 1fr); } }
</style>
</head>
<body>
<main>
  <h1>GCS SAR <span>· backend high-availability</span></h1>
  <p class="sub">Tiap refresh = request baru ke VIP, jadi LB dan web server yang melayani bisa berganti.</p>

  <section class="cards">
    <div class="card"><div class="label">Lewat load balancer</div><div class="value"><?= h($viaLb) ?></div></div>
    <div class="card"><div class="label">Dilayani web server</div><div class="value"><?= h($servedBy) ?></div></div>
    <div class="card db"><div class="label">DB primary (tulis)</div><div class="value"><?= h($primary ?? '—') ?></div></div>
    <div class="card db"><div class="label">DB pembaca (port RO)</div><div class="value"><?= h($reader ?? '—') ?></div></div>
  </section>

<?php if ($error !== null): ?>
  <div class="alert">
    <strong>Database belum bisa dihubungi:</strong> <?= h($error) ?><br>
    Normal di Fase 2–3 (cluster belum dibuat). Mulai Fase 4, cek dengan
    <code>./scripts/ctrl.sh ansible-playbook playbooks/status.yml</code>.
  </div>
<?php else: ?>
  <section class="panel">
    <h2>Telemetry terbaru <small>(total <?= $total ?> baris)</small></h2>
    <table>
      <thead>
        <tr><th>Drone</th><th>Lat</th><th>Lon</th><th>Baterai</th><th>RSSI</th><th>Web</th><th>Ditulis di</th><th>Waktu</th></tr>
      </thead>
      <tbody>
<?php foreach ($rows as $r): ?>
        <tr>
          <td><?= h($r['drone_id']) ?></td>
          <td><?= h($r['lat']) ?></td>
          <td><?= h($r['lon']) ?></td>
          <td><?= h($r['battery'] === null ? '—' : $r['battery'] . '%') ?></td>
          <td><?= h($r['rssi'] === null ? '—' : $r['rssi'] . ' dBm') ?></td>
          <td><span class="pill web"><?= h($r['served_by']) ?></span></td>
          <td><span class="pill db"><?= h($r['db_node']) ?></span></td>
          <td><?= h($r['created_at']) ?></td>
        </tr>
<?php endforeach; ?>
<?php if ($rows === []): ?>
        <tr><td colspan="8">Belum ada data. Jalankan <code>python tests/drone_sim.py</code>.</td></tr>
<?php endif; ?>
      </tbody>
    </table>
  </section>
<?php endif; ?>

  <footer>Jarkom Lanjut · VIP 192.168.10.10 · Keepalived + HAProxy + MySQL InnoDB Cluster · tambahkan <code>?static</code> untuk mematikan refresh</footer>
</main>
</body>
</html>
