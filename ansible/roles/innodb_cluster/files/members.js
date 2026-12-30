// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file members.js
// - Node di inventory yang belum tercatat di cluster -> cluster.addInstance() dengan clone
//   (data disalin utuh dari anggota lain, node baru restart sekali).
// - Node yang tercatat tapi sedang tidak ONLINE (mis. habis reboot) -> cluster.rejoinInstance().
// - Node di JL_RECLONE yang tidak ONLINE (db-recover.yml -e db_recover_reclone=...) -> removeInstance (force), lalu
//   addInstance dengan clone: data lama node itu dibuang dan disalin ulang dari anggota yang ONLINE. Dengan
//   JL_RECLONE_ONLINE=1 berlaku juga untuk SECONDARY yang masih ONLINE (mis. satu berkas binlog-nya rusak).
// - Terakhir, opsi cluster yang diandalkan aplikasi (consistency) dipastikan sama di semua node yang aktif.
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

// Pemulihan manual: IP node yang datanya tidak dipakai lagi dan harus diisi ulang lewat clone.
var RECLONE = (os.getenv('JL_RECLONE') || '').split(',').filter(function (h) { return h; });
var RECLONE_ONLINE = os.getenv('JL_RECLONE_ONLINE') === '1';

// Node ONLINE hanya boleh diisi ulang kalau cluster tetap punya mayoritas selama node itu keluar (±2 menit).
function checkRecloneOnline(host, role) {
  var others = Object.keys(groupState).filter(function (h) { return h !== host && groupState[h].state === 'ONLINE'; });
  if (role === 'PRIMARY') {
    die(host + ' sedang PRIMARY, tidak diisi ulang. Pindahkan dulu primary-nya: matikan MySQL di node itu (tombol ' +
        'Uji failover), nyalakan lagi, lalu ulangi');
  }
  if (others.length < 2) {
    die('mengisi ulang ' + host + ' butuh minimal 2 node lain yang ONLINE, sekarang hanya ' + others.length);
  }
}

var probes = probeAll();
// Sebisanya lewat node yang tidak akan diisi ulang, supaya sambungan ini tidak ikut putus di tengah jalan.
var online = firstMatching(probes, function (x) { return x.quorum && RECLONE.indexOf(x.host) < 0; }) ||
  firstMatching(probes, function (x) { return x.quorum; });
if (!online) {
  die('tidak ada member ONLINE yang punya quorum. Jalankan ensure_cluster dulu (atau playbooks/db-recover.yml)');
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
  var active = g && (g.state === 'ONLINE' || g.state === 'RECOVERING');

  if (RECLONE.indexOf(host) >= 0 && (!active || RECLONE_ONLINE)) {
    if (!p.reachable) {
      println('[WARN] ' + host + ' mau diisi ulang (db_recover_reclone) tapi tidak bisa dihubungi, dilewati');
      continue;
    }
    if (active) { checkRecloneOnline(host, g.role); }
    if (inMetadata[host + ':3306']) {
      println('[INFO] ' + host + ': removeInstance sebelum diisi ulang');
      cluster.removeInstance(host + ':3306', { force: !active });
    }
    println('[INFO] mengisi ulang ' + host + ' dengan clone (data lama diganti, node restart sekali)...');
    cluster.addInstance(conn(host), { recoveryMethod: 'clone' });
    println('[CHANGED] ' + host + ' diisi ulang lewat clone dan masuk cluster lagi');
  } else if (!inMetadata[host + ':3306']) {
    if (!p.reachable) {
      println('[WARN] ' + host + ' belum bisa dihubungi, dilewati (' + p.error + ')');
      continue;
    }
    println('[INFO] menambahkan ' + host + ' dengan recoveryMethod clone (node akan restart sekali)...');
    cluster.addInstance(conn(host), { recoveryMethod: 'clone' });
    println('[CHANGED] ' + host + ' masuk cluster');
  } else if (active) {
    println('[OK] ' + host + ' ' + g.state + ' (' + g.role + ')');
  } else if (!p.reachable) {
    println('[WARN] ' + host + ' tercatat di cluster tapi masih mati');
  } else {
    try {
      cluster.rejoinInstance(conn(host));
      println('[CHANGED] ' + host + ' rejoin ke cluster');
    } catch (e) {
      println('[WARN] rejoin ' + host + ' gagal: ' + e.message);
      if (/GTID|errant/i.test(e.message)) {
        println('[WARN] data ' + host + ' tidak cocok dengan cluster; isi ulang lewat clone: ' +
                'playbooks/db-recover.yml -e db_recover_reclone=<nama node> (README, bagian "Kalau ada masalah")');
      }
    }
  }
}

// Setelah failover, PRIMARY baru menahan query sampai sisa transaksi dari PRIMARY lama selesai diterapkan. API telemetry
// mengandalkannya: kiriman ulang dibandingkan dengan data yang sudah lengkap. Ini sudah bawaan MySQL 8.4, tetapi dijaga
// di sini supaya tidak berubah diam-diam.
var CONSISTENCY = 'BEFORE_ON_PRIMARY_FAILOVER';
var different = [];
MEMBERS.forEach(function (host) {
  var m = null;
  try {
    m = mysql.getClassicSession(conn(host));
    var row = rowsOf(m, 'SELECT MEMBER_STATE, @@group_replication_consistency FROM ' +
      'performance_schema.replication_group_members WHERE MEMBER_ID = @@server_uuid')[0];
    if (row && String(row[0]) === 'ONLINE' && String(row[1]) !== CONSISTENCY) {
      different.push(host + '=' + row[1]);
    }
  } catch (e) {
    println('[INFO] ' + host + ': consistency tidak bisa dibaca (' + e.message + ')');
  } finally {
    if (m) { m.close(); }
  }
});
if (different.length > 0) {
  cluster.setOption('consistency', CONSISTENCY);
  println('[CHANGED] consistency dikembalikan ke ' + CONSISTENCY + ' (tadinya ' + different.join(', ') + ')');
} else {
  println('[OK] consistency ' + CONSISTENCY);
}
