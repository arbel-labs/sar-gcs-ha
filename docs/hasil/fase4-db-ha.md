# Fase 4 — HA database (InnoDB Cluster): bukti Cek lulus

Tanggal: 2026-12-15 WIB · MySQL 8.4.13 (repo resmi), InnoDB Cluster single-primary db1–db3, MySQL Router di
web1–web3, AdminAPI dijalankan dari ctrl. Simulator: `py tests/drone_sim.py` dari laptop Windows lewat VIP.

## 1. Playbook `--tags db,router,app`

Run pertama (membangun semuanya, ±15 menit, tanpa error):

```
ctrl                       : ok=18   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db1                        : ok=14   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db2                        : ok=14   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db3                        : ok=14   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=2    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=2    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=15   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=15   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=15   changed=6    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Penanda AdminAPI run pertama:

```
[OK] 192.168.10.31 sudah siap untuk InnoDB Cluster
[OK] 192.168.10.32 sudah siap untuk InnoDB Cluster
[OK] 192.168.10.33 sudah siap untuk InnoDB Cluster
[INFO] 192.168.10.31: state=-, metadata=tidak
[INFO] 192.168.10.32: state=-, metadata=tidak
[INFO] 192.168.10.33: state=-, metadata=tidak
[CHANGED] cluster ClusterJarkom dibuat di 192.168.10.31
[OK] 192.168.10.31 ONLINE (PRIMARY)
[INFO] menambahkan 192.168.10.32 dengan recoveryMethod clone (node akan restart
[CHANGED] 192.168.10.32 masuk cluster
[INFO] menambahkan 192.168.10.33 dengan recoveryMethod clone (node akan restart
[CHANGED] 192.168.10.33 masuk cluster
[INFO] PRIMARY saat ini: 192.168.10.31
[CHANGED] database gcs dibuat
[CHANGED] tabel gcs.telemetry dibuat
[CHANGED] user gcsapp@192.168.10.% dibuat
```

Run kedua (idempotent, semua skrip AdminAPI hanya `[OK]`):

```
ctrl                       : ok=17   changed=0    unreachable=0    failed=0    skipped=1    rescued=0    ignored=0
db1                        : ok=11   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db2                        : ok=11   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db3                        : ok=11   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
lb1                        : ok=2    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=2    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=12   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web2                       : ok=12   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web3                       : ok=12   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
```

## 2. `status.yml` → 3 member ONLINE, 1 PRIMARY

```
lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP
lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP
[STATUS] cluster ClusterJarkom:
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal:
```

## 3. Data lewat VIP + dashboard

`drone_sim.py --duration 20` (3 drone, 1 putaran/detik):

```
=== Ringkasan ===
Telemetry dikirim : 60
Berhasil ditulis  : 60
Gagal             : 0
Per web server    : web1=20, web2=20, web3=20
Ditulis di node DB: db1=60
Tidak ada gangguan tulis tercatat.
CSV tersimpan     : docs/hasil/fase4-1-normal.csv
```

Dashboard `http://192.168.10.10/`: lewat **lb1**, web **web1**, *DB primary (tulis)* **db1**, *DB pembaca (port RO)*
**db2**, "Telemetry terbaru (total 60 baris)". API `GET /api/telemetry.php` → `read_from: db2` (port 6447 → SECONDARY).

## 4. Primary (db1) dimatikan saat drone_sim jalan

`drone_sim.py --duration 100 --interval 0.5`; `vagrant ssh db1 -c "sudo systemctl stop mysql"`, lalu `start` lagi.

| Waktu (UTC, log MySQL) | Kejadian |
|---|---|
| 18:43:36.21 | db1 menerima SHUTDOWN |
| 18:43:36.68 | **db2 terpilih jadi PRIMARY** (0,47 s kemudian) |
| WIB 01:43:37 | **satu putaran** drone_sim gagal sebagian: SCOUT-1 timeout (2 s), SCOUT-2 "MySQL server has gone away", **SCOUT-3 sudah sukses ditulis di db2**. Total **2 dari 585 tulis gagal**. drone_sim mencatat ±3,3 s = lamanya putaran itu (request berurutan + timeout 2 s), bukan lamanya DB tidak bisa ditulis |
| 18:43:41 → 18:44:32 | db1 menunggu 2 transaksi `gcsapp` yang sedang disertifikasi, lalu **rollback** (= 2 tulis gagal) |
| 18:44:34 | shutdown db1 selesai (`systemctl stop` total ±65 s, tidak mengganggu layanan) |
| 18:45:13 | mysql db1 dinyalakan lagi |
| 18:45:25 | **db1 rejoin sendiri sebagai SECONDARY** (incremental recovery dari db3) |

Ringkasan drone_sim:

```
01:43:37  SCOUT-1 GAGAL (TimeoutError) | SCOUT-2 GAGAL (MySQL server has gone away) | SCOUT-3 ok web2→db2
=== Ringkasan ===
Telemetry dikirim : 585
Berhasil ditulis  : 583
Gagal             : 2
Per web server    : web1=194, web2=195, web3=194
Ditulis di node DB: db1=102, db2=481
Gangguan tulis #1: 01:43:37 → 01:43:40  (±3.3 s)
CSV tersimpan     : docs/hasil/fase4-2-primary-mati.csv
```

Status cluster 8 detik setelah db1 mati, dan setelah db1 rejoin:

```
[STATUS] cluster ClusterJarkom:
[STATUS]   192.168.10.32  PRIMARY   ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS]   192.168.10.31  -         TIDAK DI GRUP (mati / terputus)
[STATUS] ONLINE 2 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal:

[STATUS] cluster ClusterJarkom:
[STATUS]   192.168.10.31  SECONDARY ONLINE
[STATUS]   192.168.10.32  PRIMARY   ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal:
```

Konsistensi data di ketiga node (hostname, jumlah baris, id terakhir, baris per primary, gtid_executed):

```
db1: db1	643	643	db1=162,db2=481	7fc248aa-f7ed-11f1-85a7-080027f8c2eb:1-4,\naf75161d-f7ed-11f1-a108-080027f8c2eb:1-392:1000077-1000611
db2: db2	643	643	db1=162,db2=481	7fc248aa-f7ed-11f1-85a7-080027f8c2eb:1-4,\naf75161d-f7ed-11f1-a108-080027f8c2eb:1-392:1000077-1000611
db3: db3	643	643	db1=162,db2=481	7fc248aa-f7ed-11f1-85a7-080027f8c2eb:1-4,\naf75161d-f7ed-11f1-a108-080027f8c2eb:1-392:1000077-1000611
```

Log Group Replication: lihat `fase4-2-primary-mati.csv` dan bagian log di bawah.

```
2026-12-14T18:43:39.407034Z 0 [System] [MY-011504] [Repl] Plugin group_replication reported: 'Group membership changed: This member has left the group.'
2026-12-14T18:45:25.714785Z 4 [System] [MY-011511] [Repl] Plugin group_replication reported: 'This server is working as secondary member with primary member address 192.168.10.32:3306.'
2026-12-14T18:43:37.187610Z 0 [System] [MY-011500] [Repl] Plugin group_replication reported: 'Primary server with address 192.168.10.31:3306 left the group. Electing new Primary.'
2026-12-14T18:43:37.189335Z 0 [System] [MY-011507] [Repl] Plugin group_replication reported: 'A new primary with address 192.168.10.32:3306 was elected. The new primary will execute all previous group transactions before
2026-12-14T18:43:37.204002Z 46 [System] [MY-011511] [Repl] Plugin group_replication reported: 'This server is working as secondary member with primary member address 192.168.10.32:3306.'
2026-12-14T18:43:36.684833Z 0 [System] [MY-011507] [Repl] Plugin group_replication reported: 'A new primary with address 192.168.10.32:3306 was elected. The new primary will execute all previous group transactions before
2026-12-14T18:43:36.706372Z 72 [System] [MY-011510] [Repl] Plugin group_replication reported: 'This server is working as primary member.'
```

## 5. Complete outage: `vagrant halt` semua, lalu `vagrant up`

```
halt mulai 01:46:40
==> db4: VM not created. Moving on...
==> web4: VM not created. Moving on...
==> db3: Attempting graceful shutdown of VM...
==> db3: Forcing shutdown of VM...
==> db2: Attempting graceful shutdown of VM...
==> db2: Forcing shutdown of VM...
==> db1: Attempting graceful shutdown of VM...
==> db1: Forcing shutdown of VM...
==> web3: Attempting graceful shutdown of VM...
==> web2: Attempting graceful shutdown of VM...
==> web1: Attempting graceful shutdown of VM...
==> lb2: Attempting graceful shutdown of VM...
==> lb1: Attempting graceful shutdown of VM...
==> ctrl: Attempting graceful shutdown of VM...
==> ctrl: Forcing shutdown of VM...
halt selesai 01:51:47
ctrl                      poweroff (virtualbox)
lb1                       poweroff (virtualbox)
lb2                       poweroff (virtualbox)
web1                      poweroff (virtualbox)
web2                      poweroff (virtualbox)
web3                      poweroff (virtualbox)
db1                       poweroff (virtualbox)
db2                       poweroff (virtualbox)
db3                       poweroff (virtualbox)
up mulai 01:51:58
==> ctrl: Machine booted and ready!
==> lb1: Machine booted and ready!
==> lb2: Machine booted and ready!
==> web1: Machine booted and ready!
==> web2: Machine booted and ready!
==> web3: Machine booted and ready!
==> db1: Machine booted and ready!
==> db2: Machine booted and ready!
==> db3: Machine booted and ready!
up selesai 01:58:48 exit=0
```

Catatan: Vagrant memaksa mati db1–db3 dan ctrl ("Forcing shutdown") setelah batas 60 s. Log MySQL menunjukkan
mysqld di ketiga node **sudah shutdown bersih** (±7 s, "Shutdown complete") sebelum itu; yang melewati 60 s adalah
tahap akhir power off Ubuntu (setelah journal berhenti). Data tetap utuh (lihat di bawah).

Setelah `vagrant up` (LB dan web pulih sendiri, DB tidak):

```
lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP
lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP
[STATUS] tidak ada member ONLINE — kalau semua VM DB pernah mati, jalankan playbooks/db-recover.yml
[STATUS]   192.168.10.31  hidup, state OFFLINE
[STATUS]   192.168.10.32  hidup, state OFFLINE
[STATUS]   192.168.10.33  hidup, state OFFLINE

POST /api/telemetry.php → {"ok":false,"served_by":"web1","via_lb":"lb1","error":"Can't connect to remote MySQL server"}
```

`playbooks/db-recover.yml`:

```
[INFO] 192.168.10.31: state=OFFLINE, metadata=ada
[INFO] 192.168.10.32: state=OFFLINE, metadata=ada
[INFO] 192.168.10.33: state=OFFLINE, metadata=ada
[INFO] complete outage: mencoba rebootClusterFromCompleteOutage() dari 192.168.10.31
[CHANGED] cluster ClusterJarkom dihidupkan lagi dari complete outage lewat 192.168.10.31
[OK] 192.168.10.31 ONLINE (PRIMARY)
[OK] 192.168.10.32 ONLINE (SECONDARY)
[OK] 192.168.10.33 ONLINE (SECONDARY)
[STATUS] cluster ClusterJarkom:
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal:
ctrl                       : ok=6    changed=1    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Data lama utuh: 643 baris di db1, db2, db3 (sama dengan sebelum halt). Tulis baru setelah recover:

```
=== Ringkasan ===
Telemetry dikirim : 45
Berhasil ditulis  : 45
Gagal             : 0
Per web server    : web1=15, web2=15, web3=15
Ditulis di node DB: db1=45
Tidak ada gangguan tulis tercatat.
CSV tersimpan     : docs/hasil/fase4-3-setelah-recover.csv
```

`db-recover.yml` dijalankan kedua kali → `ctrl: ok=6 changed=0`.
