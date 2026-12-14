// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file members.js
// - Node di inventory yang belum tercatat di cluster -> cluster.addInstance() dengan clone
//   (data disalin utuh dari anggota lain, node baru restart sekali).
// - Node yang tercatat tapi sedang tidak ONLINE (mis. habis reboot) -> cluster.rejoinInstance().
// Status dibaca lewat SQL (metadata + performance_schema) supaya tidak bergantung format cluster.status().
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
  var info = { host: host, reachable: false, state: null, hasMetadata: false, error: null };
  var sess = null;
  try {
    sess = mysql.getClassicSession(conn(host));
    info.reachable = true;
    var st = rowsOf(sess, 'SELECT MEMBER_STATE FROM performance_schema.replication_group_members WHERE MEMBER_ID = @@server_uuid');
    info.state = st.length ? String(st[0][0]) : null;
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

var probes = probeAll();
var online = firstMatching(probes, function (x) { return x.reachable && x.state === 'ONLINE'; });
if (!online) {
  die('tidak ada member ONLINE. Jalankan ensure_cluster dulu (atau playbooks/db-recover.yml)');
}

var sess = shell.connect(conn(online.host));
var cluster = dba.getCluster(NAME);

// Alamat yang tercatat di metadata cluster, format "IP:3306" (karena report_host = IP lab).
var inMetadata = {};
var mdRows = rowsOf(sess, 'SELECT address FROM mysql_innodb_cluster_metadata.instances');
for (var i = 0; i < mdRows.length; i++) {
  inMetadata[String(mdRows[i][0])] = true;
}

// State tiap member menurut Group Replication.
var groupState = {};
var gRows = rowsOf(sess, 'SELECT MEMBER_HOST, MEMBER_STATE, MEMBER_ROLE FROM performance_schema.replication_group_members');
for (var j = 0; j < gRows.length; j++) {
  groupState[String(gRows[j][0])] = { state: String(gRows[j][1]), role: String(gRows[j][2]) };
}

for (var k = 0; k < probes.length; k++) {
  var p = probes[k];
  var host = p.host;
  var g = groupState[host];

  if (!inMetadata[host + ':3306']) {
    if (!p.reachable) {
      println('[WARN] ' + host + ' belum bisa dihubungi, dilewati (' + p.error + ')');
      continue;
    }
    println('[INFO] menambahkan ' + host + ' dengan recoveryMethod clone (node akan restart sekali)...');
    cluster.addInstance(conn(host), { recoveryMethod: 'clone' });
    println('[CHANGED] ' + host + ' masuk cluster');
  } else if (g && (g.state === 'ONLINE' || g.state === 'RECOVERING')) {
    println('[OK] ' + host + ' ' + g.state + ' (' + g.role + ')');
  } else if (!p.reachable) {
    println('[WARN] ' + host + ' tercatat di cluster tapi masih mati');
  } else {
    try {
      cluster.rejoinInstance(conn(host));
      println('[CHANGED] ' + host + ' rejoin ke cluster');
    } catch (e) {
      println('[WARN] rejoin ' + host + ' gagal: ' + e.message);
    }
  }
}
