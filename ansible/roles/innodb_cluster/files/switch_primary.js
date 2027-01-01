// Dijalankan Ansible dari ctrl (tasks/restart_node.yml):  mysqlsh --no-wizard --js --file switch_primary.js
// Memindahkan peran PRIMARY dari node yang akan di-restart (JL_DARI, alamat IP) ke node lain yang ONLINE.
// Perpindahan yang direncanakan menunggu tulis yang sedang jalan selesai, jadi client hanya merasakan jeda pendek.
// Penanda output: [OK] [CHANGED] [FATAL].

// ---- helper bersama (sengaja diduplikasi di tiap skrip supaya tiap file berdiri sendiri) ----
var NAME = os.getenv('JL_CLUSTER_NAME');
var ADMIN = os.getenv('JL_ADMIN_USER');
var PASSWORD = os.getenv('JL_ADMIN_PASSWORD');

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
// ---- akhir helper ----

var FROM = os.getenv('JL_DARI');
// Tulis yang belum selesai setelah batas ini dibatalkan; belum dijawab "tersimpan", jadi drone mengirimnya lagi.
var WAIT_S = 10;

var sess = shell.connect(conn(FROM));
var members = rowsOf(sess, "SELECT MEMBER_HOST, MEMBER_ROLE FROM performance_schema.replication_group_members " +
  "WHERE MEMBER_STATE = 'ONLINE' ORDER BY MEMBER_HOST");
var primary = members.filter(function (m) { return String(m[1]) === 'PRIMARY'; }).map(function (m) { return String(m[0]); })[0];
var next = members.filter(function (m) { return String(m[1]) === 'SECONDARY'; }).map(function (m) { return String(m[0]); })[0];

if (primary !== FROM) {
  println('[OK] ' + FROM + ' bukan PRIMARY (sekarang ' + (primary || 'tidak ada') + ')');
} else if (!next) {
  die('tidak ada node lain yang ONLINE untuk mengambil alih peran PRIMARY dari ' + FROM);
} else {
  dba.getCluster(NAME).setPrimaryInstance(next + ':3306', { runningTransactionsTimeout: WAIT_S });
  println('[CHANGED] PRIMARY dipindah dari ' + FROM + ' ke ' + next);
}
