// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file router.js
// Dua hal untuk MySQL Router di web server:
//   1. Satu akun DB untuk semua Router, dengan hak yang ditentukan AdminAPI (setupRouterAccount): membaca susunan cluster
//      dan mencatat dirinya di metadata, tidak bisa membaca data aplikasi. Hanya bisa dipakai dari jaringan lab. Tanpa
//      akun ini, bootstrap membuat akun baru di tiap web server, dan tiap web server harus diberi password admin.
//   2. Seberapa sering Router menulis tanda hadirnya ke metadata (JL_ROUTER_JEDA, detik). Bawaannya tiap ±7 s, dan tiap
//      tulisan ikut mencatat seluruh pengaturannya, sehingga binlog membesar terus walau tidak ada laporan drone.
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

var ROUTER_USER = os.getenv('JL_ROUTER_USER');
var ROUTER_PASSWORD = os.getenv('JL_ROUTER_PASSWORD');
var ROUTER_HOST = os.getenv('JL_APP_HOST');
var ROUTER_JEDA = Number(os.getenv('JL_ROUTER_JEDA'));

function sqlStr(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

var online = firstMatching(probeAll(), function (x) { return x.quorum; });
if (!online) {
  die('tidak ada member ONLINE yang punya quorum');
}
var prim = rowsOf(shell.connect(conn(online.host)), "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE = 'PRIMARY' AND MEMBER_STATE = 'ONLINE'");
if (prim.length === 0) {
  die('PRIMARY tidak ditemukan');
}
var s = shell.connect(conn(String(prim[0][0])));

if (Number(rowsOf(s, 'SELECT COUNT(*) FROM mysql.user WHERE user = ' + sqlStr(ROUTER_USER) + ' AND host = ' + sqlStr(ROUTER_HOST))[0][0]) > 0) {
  println('[OK] akun ' + ROUTER_USER + ' untuk MySQL Router sudah ada');
} else {
  dba.getCluster(NAME).setupRouterAccount(sqlStr(ROUTER_USER) + '@' + sqlStr(ROUTER_HOST), { password: ROUTER_PASSWORD });
  println('[CHANGED] akun ' + ROUTER_USER + '@' + ROUTER_HOST + ' dibuat untuk MySQL Router');
}

var jeda = rowsOf(s, "SELECT router_options->>'$.stats_updates_frequency' FROM mysql_innodb_cluster_metadata.clusters WHERE cluster_name = " + sqlStr(NAME));
if (Number(jeda[0][0]) === ROUTER_JEDA) {
  println('[OK] Router menulis tanda hadir tiap ' + ROUTER_JEDA + ' s');
} else {
  dba.getCluster(NAME).setRoutingOption('stats_updates_frequency', ROUTER_JEDA);
  println('[CHANGED] Router menulis tanda hadir tiap ' + ROUTER_JEDA + ' s');
}
