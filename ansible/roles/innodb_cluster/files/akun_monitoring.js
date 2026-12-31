// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file akun_monitoring.js
// Akun DB untuk monitoring (role monitoring): hanya bisa dipakai dari ctrl, dan hanya bisa membaca dua tabel keadaan
// cluster. Laporan drone tidak bisa dibacanya.
// Penanda output: [OK] [CHANGED] [FATAL].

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

var USER = os.getenv('JL_MONITORING_USER');
var HOST = os.getenv('JL_MONITORING_HOST');
var AKUN = "'" + USER + "'@'" + HOST + "'";
var TABEL = ['replication_group_members', 'replication_group_member_stats'];
// Database yang macet membuat sambungan monitoring menumpuk (satu tiap 2 detik). Batas ini mencegahnya menghabiskan
// jatah sambungan yang dibutuhkan untuk memperbaiki database itu.
var MAKS = 5;

var online = firstMatching(probeAll(), function (x) { return x.quorum; });
if (!online) {
  die('tidak ada member ONLINE yang punya quorum');
}
var prim = rowsOf(shell.connect(conn(online.host)), "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE = 'PRIMARY' AND MEMBER_STATE = 'ONLINE'");
if (prim.length === 0) {
  die('PRIMARY tidak ditemukan');
}
var s = shell.connect(conn(String(prim[0][0])));

if (Number(rowsOf(s, "SELECT COUNT(*) FROM mysql.user WHERE user = '" + USER + "' AND host = '" + HOST + "'")[0][0]) > 0) {
  println('[OK] akun monitoring ' + AKUN + ' sudah ada');
} else {
  s.runSql('CREATE USER ' + AKUN + " IDENTIFIED BY '" + os.getenv('JL_MONITORING_PASSWORD') + "' WITH MAX_USER_CONNECTIONS " + MAKS);
  TABEL.forEach(function (t) { s.runSql('GRANT SELECT ON performance_schema.' + t + ' TO ' + AKUN); });
  println('[CHANGED] akun monitoring ' + AKUN + ' dibuat');
}
