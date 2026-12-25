// Dijalankan Ansible dari ctrl (playbooks/scale-in.yml):  mysqlsh --no-wizard --js --file remove_instances.js
// Kebalikan members.js: mengeluarkan node DB tambahan (mis. db4) dari cluster dengan rapi.
// - JL_REMOVE berisi IP node yang dikeluarkan (dipisah koma).
// - Kalau node itu sedang PRIMARY, peran primary dipindah dulu ke node lain (setPrimaryInstance).
// - Ditolak kalau sisa anggota < 3, karena cluster 2 node tidak tahan satu node pun mati.
// - Node yang sudah bukan anggota -> [OK], tidak ada perubahan (idempotent).
// Penanda output: [OK] [CHANGED] [INFO] [WARN] [FATAL].

// ---- helper bersama (sengaja diduplikasi di tiap skrip supaya tiap file berdiri sendiri) ----
var NAME = os.getenv('JL_CLUSTER_NAME');
var ADMIN = os.getenv('JL_ADMIN_USER');
var PASSWORD = os.getenv('JL_ADMIN_PASSWORD');
var SEED = os.getenv('JL_SEED');
var MEMBERS = (os.getenv('JL_MEMBERS') || '').split(',').filter(function (h) { return h; });

function conn(host) {
  return { scheme: 'mysql', host: host, port: 3306, user: ADMIN, password: PASSWORD };
}

function die(msg) {
  println('[FATAL] ' + msg);
  throw new Error(msg);
}

function rowsOf(sess, sql) {
  var res = sess.runSql(sql);
  var rows = [];
  var row = res.fetchOne();
  while (row) {
    rows.push(row);
    row = res.fetchOne();
  }
  return rows;
}

// Kondisi satu node: bisa dihubungi? state Group Replication? pernah jadi anggota cluster?
function probe(host) {
  var info = { host: host, reachable: false, state: null, quorum: false, viewOnline: 0, viewTotal: 0,
               hasMetadata: false, error: null };
  var sess = null;
  try {
    sess = mysql.getClassicSession(conn(host));
    info.reachable = true;
    var st = rowsOf(sess, 'SELECT MEMBER_STATE FROM performance_schema.replication_group_members WHERE MEMBER_ID = @@server_uuid');
    info.state = st.length ? String(st[0][0]) : null;
    // Quorum menurut member ini: lebih dari separuh anggota di view-nya ONLINE. Member di sisi minoritas
    // (partisi jaringan, atau 2 dari 3 VM DB sempat dijeda) tetap melaporkan dirinya ONLINE, tapi grupnya
    // membeku: semua tulis diblokir dan operasi AdminAPI gagal atau menggantung.
    var v = rowsOf(sess, "SELECT COALESCE(SUM(MEMBER_STATE = 'ONLINE'), 0), COUNT(*) FROM performance_schema.replication_group_members");
    info.viewOnline = Number(v[0][0]);
    info.viewTotal = Number(v[0][1]);
    info.quorum = info.state === 'ONLINE' && info.viewOnline * 2 > info.viewTotal;
    var md = rowsOf(sess, "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = 'mysql_innodb_cluster_metadata'");
    info.hasMetadata = Number(md[0][0]) > 0;
  } catch (e) {
    info.error = e.message;
  } finally {
    if (sess) {
      try { sess.close(); } catch (ignore) {}
    }
  }
  return info;
}

function probeAll() {
  var list = [];
  for (var i = 0; i < MEMBERS.length; i++) {
    list.push(probe(MEMBERS[i]));
  }
  return list;
}

function firstMatching(list, pred) {
  for (var i = 0; i < list.length; i++) {
    if (pred(list[i])) { return list[i]; }
  }
  return null;
}
// ---- akhir helper ----

var REMOVE = (os.getenv('JL_REMOVE') || '').split(',').filter(function (h) { return h; });
var MIN_MEMBERS = 3;

if (REMOVE.length === 0) {
  die('JL_REMOVE kosong, tidak ada node yang dikeluarkan');
}

var probes = probeAll();
var online = firstMatching(probes, function (x) {
  return x.quorum && REMOVE.indexOf(x.host) < 0;
});
if (!online) {
  die('tidak ada member ONLINE (dengan quorum) di luar node yang mau dikeluarkan');
}

var sess = shell.connect(conn(online.host));
var cluster = dba.getCluster(NAME);

var inMetadata = {};
var mdRows = rowsOf(sess, 'SELECT address FROM mysql_innodb_cluster_metadata.instances');
for (var i = 0; i < mdRows.length; i++) {
  inMetadata[String(mdRows[i][0])] = true;
}

var targets = REMOVE.filter(function (h) { return inMetadata[h + ':3306']; });
for (var j = 0; j < REMOVE.length; j++) {
  if (!inMetadata[REMOVE[j] + ':3306']) {
    println('[OK] ' + REMOVE[j] + ' sudah bukan anggota cluster');
  }
}

var remaining = mdRows.length - targets.length;
if (targets.length > 0 && remaining < MIN_MEMBERS) {
  die('setelah dikeluarkan cluster tinggal ' + remaining + ' anggota (minimal ' + MIN_MEMBERS + '), dibatalkan');
}

// Primary saat ini (single-primary: tepat satu).
var prRows = rowsOf(sess, "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE = 'PRIMARY'");
var primary = prRows.length ? String(prRows[0][0]) : null;

for (var k = 0; k < targets.length; k++) {
  var host = targets[k];
  var p = firstMatching(probes, function (x) { return x.host === host; });

  if (host === primary) {
    // Pindahkan primary ke node lain yang ONLINE (seed diutamakan) sebelum node ini dikeluarkan.
    var next = firstMatching(probes, function (x) {
      return x.host === SEED && x.quorum;
    }) || online;
    println('[INFO] ' + host + ' sedang PRIMARY, primary dipindah dulu ke ' + next.host);
    cluster.setPrimaryInstance(next.host + ':3306');
    println('[CHANGED] primary pindah ke ' + next.host);
  }

  if (p && p.reachable) {
    cluster.removeInstance(conn(host));
    println('[CHANGED] ' + host + ' dikeluarkan dari cluster');
  } else {
    // Node sudah mati: hapus dari metadata saja.
    println('[WARN] ' + host + ' tidak bisa dihubungi, dikeluarkan paksa dari metadata (force)');
    cluster.removeInstance(host + ':3306', { force: true });
    println('[CHANGED] ' + host + ' dikeluarkan dari cluster (force)');
  }
}
