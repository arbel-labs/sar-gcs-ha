// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file status.js
// Ringkasan status cluster dari sudut pandang Group Replication + metadata, termasuk hitungan quorum.
// Semua baris output diawali [STATUS] supaya mudah difilter Ansible.

// ---- helper bersama (sengaja diduplikasi di tiap skrip supaya tiap file berdiri sendiri) ----
var NAME = os.getenv('JL_CLUSTER_NAME');
var ADMIN = os.getenv('JL_ADMIN_USER');
var PASSWORD = os.getenv('JL_ADMIN_PASSWORD');
var SEED = os.getenv('JL_SEED');
var MEMBERS = (os.getenv('JL_MEMBERS') || '').split(',').filter(function (h) { return h; });

function conn(host) {
  return { scheme: 'mysql', host: host, port: 3306, user: ADMIN, password: PASSWORD };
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

function pad(s, n) {
  s = String(s);
  while (s.length < n) { s += ' '; }
  return s;
}

var probes = probeAll();
// Utamakan member yang punya quorum (saat partisi, view sisi mayoritaslah yang benar);
// kalau tidak ada, tetap tampilkan view member ONLINE lain dengan peringatan.
var online = firstMatching(probes, function (x) { return x.quorum; }) ||
             firstMatching(probes, function (x) { return x.reachable && x.state === 'ONLINE'; });

if (!online) {
  println('[STATUS] tidak ada member ONLINE — kalau semua VM DB pernah mati, jalankan playbooks/db-recover.yml');
  for (var i = 0; i < probes.length; i++) {
    var p = probes[i];
    println('[STATUS]   ' + pad(p.host, 15) + (p.reachable ? ('hidup, state ' + (p.state || 'tidak di grup')) : 'tidak bisa dihubungi'));
  }
} else {
  var sess = shell.connect(conn(online.host));
  var group = rowsOf(sess, 'SELECT MEMBER_HOST, MEMBER_ROLE, MEMBER_STATE FROM performance_schema.replication_group_members ORDER BY MEMBER_HOST');
  var meta = rowsOf(sess, 'SELECT address FROM mysql_innodb_cluster_metadata.instances ORDER BY address');

  println('[STATUS] cluster ' + NAME + ':');
  var seen = {};
  var onlineCount = 0;
  for (var j = 0; j < group.length; j++) {
    var host = String(group[j][0]);
    var role = String(group[j][1]);
    var state = String(group[j][2]);
    seen[host + ':3306'] = true;
    if (state === 'ONLINE') { onlineCount++; }
    println('[STATUS]   ' + pad(host, 15) + pad(role, 10) + state);
  }
  for (var k = 0; k < meta.length; k++) {
    var addr = String(meta[k][0]);
    if (!seen[addr]) {
      println('[STATUS]   ' + pad(addr.split(':')[0], 15) + pad('-', 10) + 'TIDAK DI GRUP (mati / terputus)');
    }
  }
  var total = meta.length;
  var majority = Math.floor(total / 2) + 1;
  println('[STATUS] ONLINE ' + onlineCount + ' dari ' + total + ' anggota; quorum butuh minimal ' + majority +
          ' ONLINE (toleransi gagal: ' + (total - majority) + ' node)');
  if (!online.quorum) {
    println('[STATUS] PERINGATAN: quorum hilang (menurut ' + online.host + ' hanya ' + online.viewOnline + ' dari ' +
            online.viewTotal + ' anggota grupnya ONLINE): semua tulis diblokir. Lihat README, "Kalau ada masalah"');
  }
}
