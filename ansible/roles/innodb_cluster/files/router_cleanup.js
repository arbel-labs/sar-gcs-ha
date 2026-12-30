// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file router_cleanup.js
// Membersihkan sisa MySQL Router setelah semua web server memakai akun khusus (router.js):
//   - catatan Router di metadata milik web server yang sudah tidak ada (JL_WEBS = nama web server yang masih dipakai)
//   - akun mysql_router<angka>_<acak> yang dulu dibuat bootstrap, kalau tidak ada lagi Router yang memakainya
// Penanda output: [OK] [CHANGED] [WARN] [FATAL].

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

var WEBS = (os.getenv('JL_WEBS') || '').split(',').filter(function (h) { return h; });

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

if (WEBS.length === 0) {
  die('JL_WEBS kosong: semua Router akan dianggap sisa');
}
var changed = false;

var routers = rowsOf(s, "SELECT address, router_name, attributes->>'$.MetadataUser' FROM mysql_innodb_cluster_metadata.routers");
var dipakai = {};  // akun DB -> web server yang Router-nya masih memakai akun itu
for (var i = 0; i < routers.length; i++) {
  var web = String(routers[i][0]);
  if (WEBS.indexOf(web) < 0) {
    dba.getCluster(NAME).removeRouterMetadata(web + '::' + routers[i][1]);
    println('[CHANGED] Router di ' + web + ' dihapus dari metadata (web server-nya sudah tidak dipakai)');
    changed = true;
  } else {
    dipakai[String(routers[i][2])] = web;
  }
}

var akun = rowsOf(s, "SELECT user, host FROM mysql.user WHERE user REGEXP '^mysql_router[0-9]+_'");
for (var j = 0; j < akun.length; j++) {
  var user = String(akun[j][0]);
  if (dipakai[user]) {
    println('[WARN] akun ' + user + ' masih dipakai Router di ' + dipakai[user] + ', tidak dihapus');
  } else {
    s.runSql('DROP USER ' + sqlStr(user) + '@' + sqlStr(akun[j][1]));
    println('[CHANGED] akun lama ' + user + ' dihapus');
    changed = true;
  }
}

if (!changed) {
  println('[OK] tidak ada sisa akun atau catatan Router');
}
