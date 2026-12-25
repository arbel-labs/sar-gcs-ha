// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file configure_instances.js
// Menyiapkan setiap node DB dengan dba.configureInstance(). Node yang sudah pernah jadi anggota
// cluster (punya metadata) dilewati, jadi aman dijalankan berulang.
// Penanda output: [OK] [CHANGED] [WARN] [FATAL] — dibaca oleh Ansible (changed_when / failed_when).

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

var fatal = false;
var probes = probeAll();

for (var i = 0; i < probes.length; i++) {
  var p = probes[i];
  if (!p.reachable) {
    println('[WARN] ' + p.host + ' tidak bisa dihubungi, dilewati: ' + p.error);
    continue;
  }
  if (p.hasMetadata) {
    println('[OK] ' + p.host + ' sudah pernah dikonfigurasi (punya metadata cluster), dilewati');
    continue;
  }
  try {
    var check = dba.checkInstanceConfiguration(conn(p.host));
    if (check && check.status === 'ok') {
      println('[OK] ' + p.host + ' sudah siap untuk InnoDB Cluster');
      continue;
    }
    dba.configureInstance(conn(p.host), { restart: true });
    println('[CHANGED] ' + p.host + ' disiapkan dengan dba.configureInstance()');
  } catch (e) {
    println('[FATAL] ' + p.host + ': ' + e.message);
    fatal = true;
  }
}

if (fatal) {
  throw new Error('Sebagian instance gagal disiapkan, lihat baris [FATAL] di atas');
}
