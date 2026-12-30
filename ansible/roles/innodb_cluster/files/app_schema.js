// Dijalankan Ansible dari ctrl:  mysqlsh --no-wizard --js --file app_schema.js
// Membuat database, tabel telemetry, dan user aplikasi (+ izin baca status cluster untuk dashboard).
// Ditulis di PRIMARY; Group Replication menyalinnya ke semua SECONDARY.
// Penanda output: [OK] [CHANGED] [INFO] [FATAL].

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

var APP_DB = os.getenv('JL_APP_DB');
var APP_USER = os.getenv('JL_APP_USER');
var APP_PASSWORD = os.getenv('JL_APP_PASSWORD');
var APP_HOST = os.getenv('JL_APP_HOST');

function sqlStr(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function ident(s) {
  return '`' + String(s).replace(/`/g, '``') + '`';
}

function count(sess, sql) {
  return Number(rowsOf(sess, sql)[0][0]);
}

var probes = probeAll();
var online = firstMatching(probes, function (x) { return x.quorum; });
if (!online) {
  die('tidak ada member ONLINE yang punya quorum, skema aplikasi belum bisa dibuat');
}

var probeSess = shell.connect(conn(online.host));
var prim = rowsOf(probeSess, "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE = 'PRIMARY' AND MEMBER_STATE = 'ONLINE'");
if (prim.length === 0) {
  die('PRIMARY tidak ditemukan');
}
var primary = String(prim[0][0]);
println('[INFO] PRIMARY saat ini: ' + primary);
var s = shell.connect(conn(primary));

var changed = false;

if (count(s, 'SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = ' + sqlStr(APP_DB)) === 0) {
  s.runSql('CREATE DATABASE ' + ident(APP_DB) + ' CHARACTER SET utf8mb4');
  println('[CHANGED] database ' + APP_DB + ' dibuat');
  changed = true;
}

if (count(s, 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ' + sqlStr(APP_DB) + " AND table_name = 'telemetry'") === 0) {
  // Group Replication mewajibkan setiap tabel punya PRIMARY KEY dan memakai InnoDB.
  s.runSql(
    'CREATE TABLE ' + ident(APP_DB) + '.telemetry (' +
    '  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,' +
    '  drone_id VARCHAR(32) NOT NULL,' +
    '  lat DECIMAL(9,6) NOT NULL,' +
    '  lon DECIMAL(9,6) NOT NULL,' +
    '  battery TINYINT UNSIGNED NULL,' +
    '  rssi SMALLINT NULL,' +
    "  served_by VARCHAR(64) NULL COMMENT 'web server yang menerima request'," +
    "  db_node VARCHAR(64) NULL COMMENT 'node DB (primary) yang menulis baris ini'," +
    '  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),' +
    '  KEY idx_drone_time (drone_id, created_at)' +
    ') ENGINE=InnoDB'
  );
  println('[CHANGED] tabel ' + APP_DB + '.telemetry dibuat');
  changed = true;
}

// Perubahan tabel sesudah versi pertamanya: [tabel information_schema, kolom nama, nama, potongan ALTER TABLE].
// Lab baru dan lab lama lewat jalan yang sama, jadi bentuk akhirnya sama. Baris lama mendapat NULL.
var ADDITIONS = [
  // UNIQUE inilah yang menjamin satu laporan hanya tercatat satu kali: kiriman ulang membawa msg_id yang sama. NULL
  // boleh berulang, jadi baris lama dan pengirim tanpa nomor tetap diterima.
  ['columns', 'column_name', 'msg_id',
    "ADD COLUMN msg_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'nomor unik laporan (UUID) dari pengirim' AFTER id"],
  ['statistics', 'index_name', 'uq_msg_id', 'ADD UNIQUE KEY uq_msg_id (msg_id)'],
  // created_at = saat tersimpan di DB, reported_at = saat laporan dibuat di drone. Bedanya = lama laporan mengantre.
  ['columns', 'column_name', 'reported_at',
    "ADD COLUMN reported_at TIMESTAMP(3) NULL COMMENT 'saat laporan dibuat di drone (jam DB dikurangi umur laporan)'"],
  // Batas umur data (role backup) mencari laporan paling tua; tanpa indeks ini seluruh tabel dibaca setiap kali.
  ['statistics', 'index_name', 'idx_created_at', 'ADD KEY idx_created_at (created_at)']
];
var missing = ADDITIONS.filter(function (a) {
  return count(s, 'SELECT COUNT(*) FROM information_schema.' + a[0] + ' WHERE table_schema = ' + sqlStr(APP_DB) +
    " AND table_name = 'telemetry' AND " + a[1] + ' = ' + sqlStr(a[2])) === 0;
});
if (missing.length > 0) {
  s.runSql('ALTER TABLE ' + ident(APP_DB) + '.telemetry ' + missing.map(function (a) { return a[3]; }).join(', '));
  println('[CHANGED] tabel ' + APP_DB + '.telemetry ditambah: ' + missing.map(function (a) { return a[2]; }).join(', '));
  changed = true;
}

if (count(s, 'SELECT COUNT(*) FROM mysql.user WHERE user = ' + sqlStr(APP_USER) + ' AND host = ' + sqlStr(APP_HOST)) === 0) {
  s.runSql('CREATE USER ' + sqlStr(APP_USER) + '@' + sqlStr(APP_HOST) + ' IDENTIFIED BY ' + sqlStr(APP_PASSWORD));
  println('[CHANGED] user ' + APP_USER + '@' + APP_HOST + ' dibuat');
  changed = true;
}

// Hak akses minimum untuk aplikasi (tanpa DROP/ALTER).
s.runSql('GRANT SELECT, INSERT, UPDATE, DELETE ON ' + ident(APP_DB) + '.* TO ' + sqlStr(APP_USER) + '@' + sqlStr(APP_HOST));

// Dashboard (app/api/status.php) menampilkan anggota cluster + siapa PRIMARY. Cukup izin baca SATU tabel ini.
var psGrant = count(s, "SELECT COUNT(*) FROM mysql.tables_priv WHERE Db = 'performance_schema'" +
  " AND Table_name = 'replication_group_members' AND User = " + sqlStr(APP_USER) + ' AND Host = ' + sqlStr(APP_HOST));
if (psGrant === 0) {
  s.runSql('GRANT SELECT ON performance_schema.replication_group_members TO ' + sqlStr(APP_USER) + '@' + sqlStr(APP_HOST));
  println('[CHANGED] ' + APP_USER + ' boleh membaca status cluster (performance_schema.replication_group_members)');
  changed = true;
}

if (!changed) {
  println('[OK] database, tabel, dan user aplikasi sudah ada');
}
