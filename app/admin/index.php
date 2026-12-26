<?php
declare(strict_types=1);

/**
 * Administrative Web Service — hanya dapat diakses melalui jalur admin (port 8088)
 * yang dibatasi IP Whitelist (ACL) dan HTTP Basic Auth di HAProxy.
 * Akses melalui Public Web Service (port 80) diblokir (403 Forbidden).
 */
$serverName = gethostname() ?: 'unknown';
$viaLb      = $_SERVER['HTTP_X_VIA_LB'] ?? 'direct';
$clientIp   = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
$adminUser  = $_SERVER['PHP_AUTH_USER'] ?? 'admin';
?>
<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>GCS SAR — Administrative Web Service</title>
  <style>
    :root { color-scheme: dark; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #1e2026; color: #eceef4; margin: 0; padding: 24px; }
    .wrap { max-width: 920px; margin: 0 auto; display: grid; gap: 16px; }
    .card { background: #292c35; border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 20px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: .78rem; font-weight: 700; background: rgba(139,92,246,.22); color: #c4b5fd; }
    .badge--ok { background: rgba(34,197,94,.2); color: #86efac; }
    .badge--bad { background: rgba(239,68,68,.2); color: #fca5a5; }
    h1 { margin: 8px 0 6px; font-size: 1.5rem; }
    h2 { margin: 0 0 12px; font-size: 1.05rem; }
    p.muted { color: #9ca3af; margin: 0; font-size: .9rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-top: 12px; }
    .kv { background: rgba(0,0,0,.22); padding: 12px 14px; border-radius: 12px; }
    .kv span { display: block; font-size: .76rem; color: #9ca3af; }
    .kv strong { font-size: 1rem; }
    table { width: 100%; border-collapse: collapse; font-size: .88rem; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,.07); }
    th { color: #9ca3af; font-weight: 600; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
    a.btn { text-decoration: none; background: #4f46e5; color: #fff; padding: 8px 14px; border-radius: 10px; font-size: .86rem; font-weight: 600; }
    a.btn--ghost { background: rgba(255,255,255,.08); }
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <span class="badge">ADMINISTRATIVE WEB SERVICE · RESTRICTED</span>
    <h1>Panel Administrator GCS SAR</h1>
    <p class="muted">Jalur khusus administrator — dilindungi <b>IP Whitelist (ACL)</b> &amp; <b>HTTP Basic Auth</b> di Load Balancer. Akses via jalur publik (port 80) diblokir.</p>
    <div class="grid">
      <div class="kv"><span>Administrator</span><strong><?= htmlspecialchars($adminUser) ?></strong></div>
      <div class="kv"><span>IP Klien Terverifikasi</span><strong><?= htmlspecialchars($clientIp) ?></strong></div>
      <div class="kv"><span>Load Balancer</span><strong><?= htmlspecialchars($viaLb) ?></strong></div>
      <div class="kv"><span>Backend Web Server</span><strong><?= htmlspecialchars($serverName) ?></strong></div>
    </div>
    <div class="actions">
      <a class="btn" href="http://192.168.10.10:8404/stats" target="_blank" rel="noopener">Buka HAProxy Stats (Admin)</a>
      <a class="btn btn--ghost" href="http://192.168.10.10/" target="_blank" rel="noopener">Buka Public Web Service</a>
    </div>
  </div>

  <div class="card">
    <h2>Status Infrastruktur Live</h2>
    <p class="muted" id="admin-status-note">Memuat status cluster…</p>
    <div style="overflow-x:auto; margin-top:10px;">
      <table>
        <thead><tr><th>Lapisan</th><th>Node</th><th>Status</th><th>Keterangan</th></tr></thead>
        <tbody id="admin-rows"></tbody>
      </table>
    </div>
  </div>
</div>

<script>
async function loadAdminStatus() {
  try {
    const res = await fetch('/api/status.php', { cache: 'no-store' });
    const data = await res.json();
    const tbody = document.getElementById('admin-rows');
    tbody.innerHTML = '';
    const rows = [];
    (data.lbs || []).forEach(lb => {
      rows.push(['Load Balancer', lb.name, lb.haproxy ? 'UP' : 'DOWN', lb.vip ? 'Memegang VIP' : 'Standby']);
    });
    (data.webs || []).forEach(w => {
      rows.push(['Web Server', w.name, w.state, 'Apache + PHP']);
    });
    ((data.db && data.db.members) || []).forEach(m => {
      rows.push(['Database', m.name, m.state, m.role || '-']);
    });
    rows.forEach(([layer, name, st, note]) => {
      const ok = st === 'UP' || st === 'ONLINE';
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${layer}</td><td><b>${name}</b></td><td><span class="badge ${ok ? 'badge--ok' : 'badge--bad'}">${st}</span></td><td>${note}</td>`;
      tbody.appendChild(tr);
    });
    document.getElementById('admin-status-note').textContent = 'Terakhir diperbarui: ' + new Date().toLocaleTimeString('id-ID');
  } catch (e) {
    document.getElementById('admin-status-note').textContent = 'Gagal memuat status: ' + e.message;
  }
}
loadAdminStatus();
setInterval(loadAdminStatus, 3000);
</script>
</body>
</html>
