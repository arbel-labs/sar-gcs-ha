// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file ensure_cluster.js
// Memastikan InnoDB Cluster ada dan aktif:
//   - belum ada metadata di node mana pun    -> dba.createCluster() di node seed (grup db_bootstrap)
//   - ada member ONLINE                       -> cluster sudah jalan, tidak ada perubahan
//   - ada metadata tapi tidak ada yang ONLINE -> semua node DB pernah mati bersamaan (complete outage)
//                                               -> dba.rebootClusterFromCompleteOutage()
//   - complete outage + JL_REBOOT_PRIMARY       -> reboot dari node pilihan operator dengan force (db-recover.yml
//                                                  -e db_recover_primary=...), untuk data antar node yang tidak cocok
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

// Pemulihan manual: IP node yang datanya dipercaya (kosong = pilih otomatis).
var REBOOT_PRIMARY = os.getenv('JL_REBOOT_PRIMARY') || '';

var probes = probeAll();
for (var i = 0; i < probes.length; i++) {
  var p = probes[i];
  if (p.reachable) {
    println('[INFO] ' + p.host + ': state=' + (p.state || '-') +
            (p.state === 'ONLINE' ? ' (' + p.viewOnline + ' dari ' + p.viewTotal + ' anggota grupnya ONLINE)' : '') +
            ', metadata=' + (p.hasMetadata ? 'ada' : 'tidak'));
  } else {
    println('[INFO] ' + p.host + ': tidak bisa dihubungi (' + p.error + ')');
  }
}

// Cluster dianggap aktif hanya kalau ada member ONLINE yang grupnya masih punya mayoritas.
// ONLINE tanpa mayoritas = quorum hilang: grupnya masih ada tapi membeku. Membuat/reboot cluster dalam keadaan
// itu bisa membelah data jadi dua, jadi skrip berhenti. db-recover.yml membongkar grup yang membeku lebih dulu
// (tasks/quorum.yml), tetapi hanya kalau semua node terjangkau; kalau sampai di sini masih beku, syarat itu tidak
// terpenuhi.
var online = firstMatching(probes, function (x) { return x.quorum; });
var noQuorum = probes.filter(function (x) { return x.reachable && x.state === 'ONLINE' && !x.quorum; });
if (!online && noQuorum.length > 0) {
  var away = probes.filter(function (x) { return !x.reachable; }).map(function (x) { return x.host; });
  die('quorum hilang: ' + noQuorum.map(function (x) {
    return x.host + ' ONLINE tapi hanya ' + x.viewOnline + ' dari ' + x.viewTotal + ' anggota grupnya ONLINE';
  }).join('; ') + '. Semua tulis diblokir. ' + (away.length > 0
    ? 'Tidak dipulihkan otomatis karena ' + away.join(', ') + ' tidak terjangkau dan mungkin masih melayani tulis. ' +
      'Nyalakan atau sambungkan node itu, lalu jalankan playbooks/db-recover.yml lagi'
    : 'Jalankan playbooks/db-recover.yml') + ' (README, bagian "Kalau ada masalah")');
}

if (online) {
  shell.connect(conn(online.host));
  try {
    dba.getCluster(NAME);
  } catch (e) {
    die('ada member ONLINE tapi cluster "' + NAME + '" tidak ditemukan: ' + e.message);
  }
  println('[OK] cluster ' + NAME + ' sudah aktif (dicek lewat ' + online.host + ')');
  if (REBOOT_PRIMARY) {
    println('[INFO] cluster tidak sedang complete outage, db_recover_primary diabaikan');
  }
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

  if (REBOOT_PRIMARY) {
    // Operator sudah memilih node yang datanya dipercaya. force: transaksi yang tidak ada di node itu dibuang.
    // Node lain yang GTID-nya tidak cocok tidak bisa ikut bergabung; members.js mengisinya ulang lewat clone
    // kalau node itu disebut di db_recover_reclone.
    var chosen = firstMatching(probes, function (x) { return x.host === REBOOT_PRIMARY; });
    if (!chosen || !chosen.reachable || !chosen.hasMetadata) {
      die('db_recover_primary ' + REBOOT_PRIMARY + ' tidak bisa dihubungi atau tidak punya metadata cluster');
    }
    println('[INFO] complete outage: reboot dari ' + REBOOT_PRIMARY + ' (pilihan operator, force)');
    shell.connect(conn(REBOOT_PRIMARY));
    dba.rebootClusterFromCompleteOutage(NAME, { primary: REBOOT_PRIMARY + ':3306', force: true });
    println('[CHANGED] cluster ' + NAME + ' dihidupkan lagi dari complete outage lewat ' + REBOOT_PRIMARY + ' (force)');
  } else if (candidates.length > 0) {
    // AdminAPI menolak reboot dari node yang datanya bukan paling baru, jadi coba satu per satu.
    var rebooted = false;
    var gtidMismatch = false;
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
        if (/GTID/.test(e.message)) {
          gtidMismatch = true;
        }
      }
    }
    if (!rebooted && gtidMismatch) {
      // Contoh: binlog satu node rusak, jadi node lain tidak bisa mengejar transaksi darinya. Memilih node mana yang
      // dipercaya adalah keputusan operator (ada transaksi yang dibuang), jadi tidak dilakukan otomatis.
      die('rebootClusterFromCompleteOutage ditolak: GTID antar node DB tidak cocok (lihat [WARN] di atas). ' +
          'Pilih node yang datanya dipercaya, lalu jalankan playbooks/db-recover.yml -e db_recover_primary=<node> ' +
          '-e db_recover_reclone=<node lain yang tidak cocok> (README, bagian "Kalau ada masalah")');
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
