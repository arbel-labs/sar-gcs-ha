# Fase 5 — Integrasi & scale-out satu perintah: bukti Cek lulus

Tanggal: 2026-12-15 WIB · lab dibangun ulang dari nol, lalu ditambah web4 + db4 dengan satu perintah `site.yml`,
lalu dikeluarkan lagi dengan `playbooks/scale-in.yml`. Uji dari laptop Windows lewat VIP 192.168.10.10
(`py tests/probe.py`, `py tests/drone_sim.py`, `tests/lb_distribution.sh`).

## 1. Uji dari nol (infrastruktur sebagai kode)

`vagrant destroy -f lb1 lb2 web1 web2 web3 db1 db2 db3` (ctrl tetap), lalu `vagrant up`, lalu `site.yml`.

| Tahap | Waktu |
|---|---|
| `vagrant destroy` 8 VM | 43 s |
| `vagrant up` (8 VM baru, linked clone + provision-node.sh) | 391 s |
| `site.yml` run pertama (semua fase sekaligus, tanpa error) | 466 s |
| **Total dari VM kosong sampai layanan jalan** | **857 s (±14 menit)** |
| `site.yml` run kedua | 108 s, `changed=0` |

Run pertama, tanpa satu pun error dan tanpa perbaikan manual:

```
ctrl                       : ok=22   changed=3    unreachable=0    failed=0    skipped=1    rescued=0    ignored=0
db1                        : ok=19   changed=10   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db2                        : ok=19   changed=10   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db3                        : ok=19   changed=10   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=15   changed=11   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=15   changed=11   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=23   changed=14   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=23   changed=14   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=23   changed=14   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Penanda AdminAPI: `[CHANGED] cluster ClusterJarkom dibuat di 192.168.10.31`, `[CHANGED] 192.168.10.32 masuk
cluster`, `[CHANGED] 192.168.10.33 masuk cluster`, `[CHANGED] database gcs dibuat`, `[CHANGED] tabel gcs.telemetry
dibuat`, `[CHANGED] user gcsapp@192.168.10.% dibuat`.

Run kedua:

```
ctrl                       : ok=22   changed=0    unreachable=0    failed=0    skipped=1    rescued=0    ignored=0
db1                        : ok=16   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db2                        : ok=16   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db3                        : ok=16   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
lb1                        : ok=13   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=13   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=20   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web2                       : ok=20   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web3                       : ok=20   changed=0    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
```

Kondisi lab hasil bangun ulang (`status.yml` + `lb_distribution.sh`):

```
lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP
lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
Mengirim 30 request ke http://192.168.10.10/whoami.php ...
     10 web3
     10 web2
     10 web1
```

## 2. Scale-out web4 + db4 dengan satu perintah

Baris `web4` dan `db4` di `ansible/inventory/hosts.ini` dibuka komentarnya, lalu:

| Langkah | Waktu |
|---|---|
| `vagrant up web4 db4` | 111 s |
| `./scripts/ctrl.sh ansible-playbook playbooks/site.yml` (satu perintah, tanpa `--limit`/`--tags`) | 319 s |
| `site.yml` run kedua (11 host) | 125 s, `changed=0` di semua host |

```
ctrl                       : ok=22   changed=2    unreachable=0    failed=0    skipped=1    rescued=0    ignored=0
db1                        : ok=16   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db2                        : ok=16   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db3                        : ok=16   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
db4                        : ok=19   changed=10   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=14   changed=3    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=14   changed=3    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=20   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web2                       : ok=20   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web3                       : ok=20   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0
web4                       : ok=23   changed=14   unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Yang berubah di node lama hanya yang memang harus berubah:

- semua node: `/etc/hosts` memuat web4 dan db4 (role common),
- lb1/lb2: `haproxy.cfg` mendapat `server web4 192.168.10.24:80 check`, lalu handler **reload** (bukan restart),
- ctrl: `addInstance` db4 (clone) dan penanda `[OK]` lain.

Penanda AdminAPI:

```
[OK] 192.168.10.31 sudah pernah dikonfigurasi (punya metadata cluster), dilewati
[OK] 192.168.10.34 sudah siap untuk InnoDB Cluster
[INFO] 192.168.10.34: state=-, metadata=tidak
[OK] cluster ClusterJarkom sudah aktif (dicek lewat 192.168.10.31)
[INFO] menambahkan 192.168.10.34 dengan recoveryMethod clone (node akan restart
[CHANGED] 192.168.10.34 masuk cluster
[OK] database, tabel, dan user aplikasi sudah ada
```

**Layanan selama scale-out** (`probe.py` tiap 0,5 s selama 12 menit, mencakup seluruh `site.yml`,
CSV: `fase5-1-scaleout-probe.csv`):

```
Total request : 1438
Berhasil      : 1438
Gagal         : 0
Per web server: web1=411, web2=410, web3=409, web4=208
```

HAProxy lb1 di-reload pukul 05:35:35; request pertama yang dilayani web4 tercatat pukul 05:35:37,57.
Jeda ±2 s itu adalah `rise 2` × `inter 2s`: server baru masuk dengan status UP setelah lolos health check.

### Cek lulus: web4

```
lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP web4=UP
lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP web4=UP

Mengirim 40 request ke http://192.168.10.10/whoami.php ...
     10 web4
     10 web3
     10 web2
     10 web1
```

### Cek lulus: db4

```
[STATUS] cluster ClusterJarkom:
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS]   192.168.10.34  SECONDARY ONLINE
[STATUS] ONLINE 4 dari 4 anggota; quorum butuh minimal 3 ONLINE (toleransi gagal: 1 node)
```

Router di web1–web3 di-bootstrap **sebelum** db4 ada, tetapi tanpa restart langsung ikut membagi baca ke db4
(24 kali buka dashboard, kartu "DB pembaca (port RO)"):

```
      2 web1 db2        2 web2 db2        3 web3 db2        2 web4 db2
      2 web1 db3        2 web2 db3        2 web3 db3        2 web4 db3
      2 web1 db4        2 web2 db4        2 web3 db4        1 web4 db4
```

## 3. Skenario gabungan: db4 sudah join, lalu primary db1 dimatikan

`drone_sim.py` (3 drone, tiap 0,5 s) dan `probe.py` jalan 100 s; di detik ke-10 `systemctl stop mysql` di db1,
lalu dinyalakan lagi. CSV: `fase5-2-primary-mati-4node.csv`, `fase5-2-primary-mati-4node-probe.csv`.

Garis waktu (jam masing-masing VM; lihat catatan jam di bagian 5):

| Waktu | Kejadian |
|---|---|
| 05:42:54,83 (db1) | systemd: `Stopping mysql.service` |
| 05:42:55,44 (db3) | `Primary server with address 192.168.10.31:3306 left the group. Electing new Primary.` → `A new primary with address 192.168.10.34:3306 was elected` |
| 05:42:56,15 (db4) | `This server is working as primary member.` |
| 05:42:56 | satu putaran drone_sim: SCOUT-1 timeout, SCOUT-2 `MySQL server has gone away`, **SCOUT-3 ok web2→db4** |
| 05:43:54,45 (db1) | mysqld berhenti (`Shutdown complete`, ±60 s karena menunggu sertifikasi 2 transaksi, sama seperti Fase 4) |
| 05:44:38,16 (db1) | mysqld menyala lagi |
| 05:44:44,67 (db1) | `This server is working as secondary member with primary member address 192.168.10.34:3306` (rejoin ±6,5 s) |

Status cluster saat db1 mati:

```
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS]   192.168.10.34  PRIMARY   ONLINE
[STATUS]   192.168.10.31  -         TIDAK DI GRUP (mati / terputus)
[STATUS] ONLINE 3 dari 4 anggota; quorum butuh minimal 3 ONLINE (toleransi gagal: 1 node)
```

Hasil:

```
--- drone_sim ---
Telemetry dikirim : 582
Berhasil ditulis  : 580
Gagal             : 2
Ditulis di node DB: db1=108, db4=472
Gangguan tulis #1: 05:42:56 → 05:42:59  (±3.5 s)      ← satu putaran; lihat catatan Fase 4

--- probe.py ke VIP (web) ---
Total request : 200
Berhasil      : 200
Gagal         : 0
```

**db4, node yang baru ditambahkan, langsung terpilih menjadi primary.** Layanan web tidak terganggu sama sekali;
2 dari 582 tulis gagal (transaksi yang sedang berjalan di db1, di-rollback, klien menerima error).

Setelah db1 kembali (4 ONLINE, db1 SECONDARY), data di keempat node identik:

```
db1: db1  580  580  db1=108,db4=472  aef5ca39-...:1-4, c99acf1d-...:1-894:1000400-1000940
db2: db2  580  580  db1=108,db4=472  aef5ca39-...:1-4, c99acf1d-...:1-894:1000400-1000940
db3: db3  580  580  db1=108,db4=472  aef5ca39-...:1-4, c99acf1d-...:1-894:1000400-1000940
db4: db4  580  580  db1=108,db4=472  aef5ca39-...:1-4, c99acf1d-...:1-894:1000400-1000940
```

(kolom: host, jumlah baris, id maksimum, baris per node penulis, `gtid_executed`; 580 = jumlah tulis yang berhasil.)

**Kenapa probe di skenario ini 159 kali ke web4?** Per web server: probe web1=16, web2=23, web3=2, web4=159;
drone_sim web1=179, web2=172, web3=193, web4=36. Dijumlah: **195 / 195 / 195 / 195**. Round robin HAProxy
adil untuk SEMUA klien sekaligus, bukan per klien. Tiap 0,5 s ada tepat 4 request (3 drone + 1 probe) dan ada
4 server, jadi urutannya "terkunci": posisi probe dalam antrian hampir selalu jatuh ke web4.

## 4. Scale-in: mengeluarkan web4 + db4 dengan rapi (`playbooks/scale-in.yml`)

Tujuannya: demo "tambah node dengan 1 perintah" bisa diulang, dan RAM laptop kembali longgar. db4 **tidak boleh**
sekadar di-halt: cluster tetap menghitung 4 anggota (quorum 3), sehingga dengan db4 mati toleransi gagal turun
ke 0.

```
./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4
```

Dijalankan saat drone_sim + probe aktif, dan saat itu **db4 sedang PRIMARY** (CSV: `fase5-3-scale-in.csv`,
`fase5-3-scale-in-probe.csv`). Waktu: 40 s.

```
[INFO] 192.168.10.34 sedang PRIMARY, primary dipindah dulu ke 192.168.10.31
[CHANGED] primary pindah ke 192.168.10.31
[CHANGED] 192.168.10.34 dikeluarkan dari cluster
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal: 1 node)

ctrl : ok=5  changed=1    lb1 : ok=5  changed=2    lb2 : ok=5  changed=2     (haproxy.cfg tanpa web4 + reload)

drone_sim: 882 dikirim, 880 ditulis, 2 gagal (05:46:39, "server is running with --read-only", ±0,5 s)
probe.py : 300 request, 0 gagal
```

Dua tulis yang gagal terjadi di detik perpindahan primary: db4 sudah menjadi read-only, tetapi Router belum
membaca ulang metadata sehingga masih mengirim tulis ke db4. Pindah primary terencana pun tetap ada jeda kecil.

Run kedua `scale-in.yml` → `[OK] 192.168.10.34 sudah bukan anggota cluster`, `changed=0` di ctrl, lb1, lb2.
Pengaman: `-e remove_nodes=db1` (seed) ditolak (`remove_nodes='db1' tidak valid ...`).

Lalu baris web4/db4 di inventory dikomentari lagi dan `vagrant halt web4 db4`. `site.yml` run 1 hanya mengubah
`/etc/hosts` (baris web4/db4 dibuang) di 9 host; `haproxy.cfg` tidak berubah, artinya hasil scale-in sama persis
dengan konfigurasi dari inventory. Run 2 → `changed=0`.

Kondisi akhir:

```
lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP
lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP
[STATUS]   192.168.10.31  PRIMARY   ONLINE
[STATUS]   192.168.10.32  SECONDARY ONLINE
[STATUS]   192.168.10.33  SECONDARY ONLINE
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal: 1 node)
```

## 5. Temuan

- **Jam VM tidak disinkronkan NTP** (`timedatectl`: `NTP service: inactive`, `System clock synchronized: no`).
  Jam hanya disamakan oleh VirtualBox Guest Additions (`vboxadd-service`). Waktu antar VM bisa selisih ±1 s,
  jadi selisih timestamp antar node (mis. db1 berhenti → db3 memilih primary = ±0,6 s) hanya perkiraan.
  Timestamp di dalam satu node tetap akurat.
- **RAM laptop**: 11 VM menyala → sisa RAM fisik host 0,5 GB (sebagian memori Windows pindah ke pagefile di E:).
  db1 sempat memakai swap di dalam VM (`229.6M memory swap peak` saat mysql dihentikan). Lab tetap jalan, tetapi
  web4/db4 sebaiknya hanya dinyalakan saat demo lalu dikeluarkan dengan `scale-in.yml`.
- HAProxy sesekali mencatat `sendmsg()/writev() failed in logger #1: Permission denied` di journal (sudah muncul
  pukul 05:27, sebelum scale-out, tanpa reload). Ini soal pengiriman log HAProxy ke syslog, tidak memengaruhi
  trafik; belum diselidiki.
