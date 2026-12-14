// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file ensure_cluster.js
// Memastikan InnoDB Cluster ada dan aktif:
//   - belum ada metadata di node mana pun    -> dba.createCluster() di node seed (grup db_bootstrap)
//   - ada member ONLINE                       -> cluster sudah jalan, tidak ada perubahan
//   - ada metadata tapi tidak ada yang ONLINE -> semua node DB pernah mati bersamaan (complete outage)
//                                               -> dba.rebootClusterFromCompleteOutage()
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
for (var i = 0; i < probes.length; i++) {
  var p = probes[i];
  if (p.reachable) {
    println('[INFO] ' + p.host + ': state=' + (p.state || '-') + ', metadata=' + (p.hasMetadata ? 'ada' : 'tidak'));
  } else {
    println('[INFO] ' + p.host + ': tidak bisa dihubungi (' + p.error + ')');
  }
}

var online = firstMatching(probes, function (x) { return x.reachable && x.state === 'ONLINE'; });

if (online) {
  shell.connect(conn(online.host));
  try {
    dba.getCluster(NAME);
  } catch (e) {
    die('ada member ONLINE tapi cluster "' + NAME + '" tidak ditemukan: ' + e.message);
  }
  println('[OK] cluster ' + NAME + ' sudah aktif (dicek lewat ' + online.host + ')');
} else {
  // Kandidat reboot: seed duluan, lalu node lain yang punya metadata.
  var candidates = [];
  var seedProbe = firstMatching(probes, function (x) { return x.host === SEED; });
  if (seedProbe && seedProbe.reachable && seedProbe.hasMetadata) {
    candidates.push(seedProbe);
  }
  for (var j = 0; j < probes.length; j++) {
    if (probes[j].reachable && probes[j].hasMetadata && probes[j].host !== SEED) {
      candidates.push(probes[j]);
    }
  }

  if (candidates.length > 0) {
    // AdminAPI menolak reboot dari node yang datanya bukan paling baru, jadi coba satu per satu.
    var rebooted = false;
    for (var k = 0; k < candidates.length && !rebooted; k++) {
      var c = candidates[k];
      println('[INFO] complete outage: mencoba rebootClusterFromCompleteOutage() dari ' + c.host);
      try {
        shell.connect(conn(c.host));
        dba.rebootClusterFromCompleteOutage(NAME);
        println('[CHANGED] cluster ' + NAME + ' dihidupkan lagi dari complete outage lewat ' + c.host);
        rebooted = true;
      } catch (e) {
        println('[WARN] reboot dari ' + c.host + ' gagal: ' + e.message);
      }
    }
    if (!rebooted) {
      die('rebootClusterFromCompleteOutage gagal di semua node, lihat baris [WARN] di atas');
    }
  } else {
    if (!seedProbe || !seedProbe.reachable) {
      die('seed ' + SEED + ' tidak bisa dihubungi, cluster belum bisa dibuat');
    }
    shell.connect(conn(SEED));
    dba.createCluster(NAME);
    println('[CHANGED] cluster ' + NAME + ' dibuat di ' + SEED);
  }
}
