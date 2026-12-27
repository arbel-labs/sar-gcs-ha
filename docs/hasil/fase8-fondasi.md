# Fase 8: fondasi dan jaring pengaman

Diuji 24–26 Desember 2026 di laptop yang sama dengan Fase 1–7: Windows 10, VirtualBox 7.2.22, Vagrant 2.4.9, box
`bento/ubuntu-24.04` 202510.26.0 (Ubuntu 24.04.3, systemd 255), 9 VM inti. Penjelasan sederhana dan analogi ada di
`docs/catatan-analisis.md`, bagian "Fondasi dan jaring pengaman (Fase 8)".

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| Dari keadaan VM campur, `start.sh` → VIP di lb1, 3 web UP, 3 DB ONLINE tanpa langkah manual | lulus: ctrl menyala, lb1 + web1 *saved* (apache2 web1 mati), 6 VM mati → `[SIAP]` dalam 418 s, termasuk jam 8 node sinkron (§1, uji #6) |
| `chronyc tracking` semua node tersinkron, selisih < 10 ms; `chronyc sources` di node → ctrl | lulus: selisih terbesar terhadap ctrl 2 ms setelah boot dingin, 1 ms setelah lb1/web1 di-resume; 8 node `^* 192.168.10.40` (§3) |
| `stop.sh` → semua VM poweroff tanpa "Forcing shutdown" | lulus: 48 dari 48 halt bersih (4 kali `stop.sh` + 2 kali halt 6 VM), 5–18 s per VM; sebelumnya 363 s dengan 4 dari 9 dipaksa (§2) |
| `site.yml` run kedua → `changed=0` | lulus: 9 host `changed=0`, juga dengan role final (§4) |
| `lint.sh` lulus di ctrl; CI hijau setelah push | lint lulus di ctrl, 10 pemeriksaan tanpa `[SKIP]` (§5). CI run 1 dan 2 gagal (`keepalived -t` tanpa root; Ansible bawaan runner menutupi Ansible apt) → diperbaiki → CI run 3 hijau (`b0fa154`) |

## 1. `start.sh` dan `stop.sh`

`start.sh` menjalankan urutan tetap: (0) cek ruang disk, (1) `vagrant up` VM inti, (2) tunggu semua node bisa
dihubungi Ansible, lalu minta chrony menanyai ctrl (`chronyc burst`), (3) nyalakan layanan inti yang tertinggal mati
(`services.yml`), (4) pulihkan cluster DB (`db-recover.yml`), (5) status dan penilaian akhir. `[SIAP]` hanya keluar
kalau VIP di lb1, 3 web UP di HAProxy, 3 DB ONLINE, dan jam semua node sinkron (§3); selain itu `[PERHATIAN]` beserta
bagian yang kurang. `stop.sh` menolak kalau web4/db4 masih aktif di inventory, lalu `vagrant halt`.

Setiap kegagalan saat diuji menjadi perbaikan:

| # | Keadaan awal | Hasil | Temuan → perbaikan |
|---|---|---|---|
| 1 | sebagian VM *saved*, sebagian mati | `[GAGAL]`: db3 `No route to host` | kartu e1000 macet setelah resume ("Detected Tx Unit Hang" di konsol) → `start.sh` me-reset `eth1` lewat `vagrant ssh` (jalur NAT masih hidup) |
| 2 | VM sudah menyala (lanjutan #1) | `[SIAP]` dalam 101 s, padahal web2 DOWN di HAProxy dan db1 tidak di grup | layanan yang dimatikan tombol uji tetap mati setelah VM menyala lagi → `services.yml` + penilaian akhir |
| 3 | ctrl menyala, lb1 + web1 *saved*, sisanya mati | `EXIT=1`: lb2 dipindah Vagrant ke port 2201, web1 gagal di-resume ("port 2201 is already in use") | port SSH tetap per VM: 2200 + oktet terakhir IP, `auto_correct: false` |
| 4 | sama dengan #3 (lb1/web1 masih memakai port lama) | VM, port, dan layanan beres dalam 329 s (web1 `apache2` dinyalakan lagi); berhenti di `db-recover.yml`: GTID antar node tidak cocok | binlog db1 rusak sejak disk laptop penuh (§6) → opsi `db_recover_primary` / `db_recover_reclone` |
| 5 | sama dengan #3, setelah semua perbaikan dan pemulihan DB (§6): ctrl menyala, lb1 + web1 *saved* (apache2 web1 mati), 6 VM mati | `[SIAP]` dalam 420 s tanpa langkah manual: `eth1` lb1 macet setelah resume lalu di-reset otomatis, apache2 web1 dinyalakan lagi, cluster di-reboot lewat db1 | jam lb1 baru dilompatkan chrony 35 s **setelah** `[SIAP]` (§3) → `chronyc burst` setelah semua node terjangkau, dan `[SIAP]` mensyaratkan jam sinkron (`chronyc waitsync`) |
| 6 | sama dengan #5, dengan `start.sh` final | `[SIAP]` dalam 418 s: kali ini `eth1` web1 yang macet lalu di-reset; jam web1 dilompatkan 25 s sebelum `[SIAP]`, baris `jam: 8 node mengikuti ctrl, sisa koreksi < 10 ms` | tidak ada temuan baru |

## 2. Halt dipaksa mati ("Forcing shutdown")

### Gejala

`vagrant halt` mengirim `systemctl poweroff`, menunggu 60 s, lalu mematikan VM paksa. Ini sudah terjadi sejak Fase 4
(17 Desember: 6 dari 9 VM). Mematikan lab butuh ±6–7 menit, dan setiap paksa mati sama dengan listrik dicabut.

### Cara mengamati

Debug penuh systemd ke konsol serial ternyata menyesatkan: shutdown jadi lambat dan masalahnya hilang (2 dari 3
percobaan bersih), ciri *race condition*. Karena itu dipakai cara ringan: layanan kecil `jobdump` (sementara, hanya
untuk debug) menulis `systemctl list-jobs` ke `/var/log/jobdump.log` setiap 2 s selama shutdown, lalu `sync`, jadi
isinya tetap ada walau VM dimatikan paksa. `jobdump` dihapus dari 9 VM setelah ronde 2 (tabel Hasil); tiga
pengukuran terakhir memakai konfigurasi akhir tanpa layanan debug.

### Bukti: satu job menunggu selamanya

lb2 (sebelum perbaikan apa pun): semua layanan sudah berhenti, tinggal job ini sampai Vagrant memaksa mati:

```
=== jobdump uptime=100.95
1074 remote-fs-pre.target     stop  waiting
1027 shutdown.target          start waiting
1014 systemd-poweroff.service start waiting
1213 final.target             start waiting
1013 poweroff.target          start waiting
```

ctrl (iSCSI sudah dimatikan, lihat "Dugaan yang salah"): korbannya pindah ke `network-online.target`.

```
=== uptime=106.41
1442 vagrant.mount           stop  waiting
1390 network-online.target   stop  waiting
1406 remote-fs.target        stop  waiting
=== uptime=108.58             (vagrant.mount sudah selesai, 27 job tersisa, 0 yang running)
1390 network-online.target   stop  waiting
...
=== uptime=165.86             (sama sampai VM dimatikan paksa)
1390 network-online.target   stop  waiting
1250 shutdown.target         start waiting
```

Kedua target itu diurutkan sebelum `vagrant.mount` (folder `/vagrant`). Saat shutdown urutan dibalik, jadi job stop
target itu menunggu `/vagrant` dilepas. `/vagrant` sudah dilepas, tetapi job itu tidak pernah dijalankan.

### Penyebab: `/vagrant` ter-mount dua lapis

Vagrant (bawaan) menulis `/vagrant` ke `/etc/fstab`. Saat boot systemd me-mount-nya dari fstab, lalu `vagrant up`
me-mount sekali lagi di atasnya:

```
$ findmnt -n -o TARGET,ID,PARENT /vagrant
/vagrant 233     28
/vagrant 323    233
```

Hanya satu lapis yang tercatat membawa opsi `_netdev` (penanda mount jaringan). Setelah lapisan atas dilepas, systemd
melihat lapisan sisanya sebagai mount lokal dan menulis ulang daftar urutan unit itu (ctrl, dicoba manual):

```
sebelum : After=remote-fs-pre.target network-online.target network.target system.slice -.mount ...
          Before=remote-fs.target umount.target
sesudah : After=local-fs-pre.target system.slice -.mount systemd-journald.socket
          Before=remote-fs.target local-fs.target umount.target
```

Saat shutdown, job stop `vagrant.mount` melepas lapisan atas, systemd menulis ulang urutannya (kode systemd 255:
`mount_setup_existing_unit()` → `mount_add_non_exec_dependencies()` saat parameter mount berubah), lalu mengulang
`umount` untuk lapisan bawah. Ketika job itu selesai, systemd hanya membangunkan unit yang ada di daftar *baru*.
`network-online.target` / `remote-fs-pre.target` sudah terhapus dari daftar, jadi tidak pernah dibangunkan.
Ini hanya terjadi kalau `vagrant.mount` adalah penghalang terakhir target itu, sehingga kadang lolos, kadang macet.

### Perbaikan

Satu baris di `Vagrantfile`: `config.vm.allow_fstab_modification = false`. Vagrant tidak lagi menulis `/vagrant` ke
fstab (dan menghapus baris lama saat `vagrant up`), jadi `/vagrant` hanya di-mount sekali. VM lama dipindahkan sekali:
baris `#VAGRANT-BEGIN … #VAGRANT-END` dihapus dari fstab (ctrl, lb1, web1; enam VM lain sudah dibersihkan Vagrant),
lapisan atas yang masih menempel dilepas, lalu satu kali mati-nyala.

### Hasil

| Keadaan | Sampel | Dipaksa mati | Lama halt per VM |
|---|---|---|---|
| Awal, lb2 sendiri | 4 | 4 | 69–71 s |
| Drop-in `Before=vagrant.mount` untuk vboxadd (dugaan salah 1) | 4 | 4 (1 menggantung) | 69 s |
| iSCSI dimatikan, lb2 sendiri (dugaan salah 2) | 5 | 0 | 11–14 s |
| iSCSI dimatikan, `stop.sh` seluruh lab | 9 | 4 (web2, web1, lb1, ctrl) | total 363 s |
| iSCSI dimatikan, ctrl setelah boot dingin | 2 | 2 | 69 s |
| Transisi: fstab dibersihkan, lapisan atas dilepas, `stop.sh` | 9 | 0 | 6–12 s, total 101 s |
| Perbaikan penuh (boot dingin, `/vagrant` satu lapis, iSCSI bawaan), `stop.sh` ronde 1 | 9 | 0 | 6–10 s, total 97 s |
| Perbaikan penuh, `stop.sh` ronde 2 | 9 | 0 | 5–13 s, total 98 s |
| Tanpa `jobdump`, `vagrant halt` 6 VM untuk uji `start.sh` #5 dan #6 (lb1/web1 *saved*), cluster DB ONLINE | 12 | 0 | 6–16 s |
| Tanpa `jobdump`, `stop.sh` seluruh lab, cluster DB ONLINE | 9 | 0 | 6–18 s, total 128 s |

Sebelum tiap ronde perbaikan penuh, `cek` di 9 VM: `/vagrant` satu lapis, tidak ada baris Vagrant di fstab,
`vagrant.mount` diurutkan setelah `network-online.target`, dan `remote-fs-pre.target` aktif (iSCSI bawaan). Jadi
keadaannya sama dengan keadaan yang dulu macet, kecuali `/vagrant` yang kini hanya satu lapis. Hasil cek yang sama
sebelum `stop.sh` terakhir, termasuk lb1 dan web1 yang di-resume: 9 VM `lapis=1 fstab=0 after=net rfp=active`.

Halt VM DB di dua baris terakhir 13–18 s (tiga ronde sebelumnya 9–13 s), karena mysqld lebih dulu keluar dari grup
yang ONLINE. Di tiga ronde sebelumnya cluster belum terbentuk (GTID tidak cocok, §6). Total sampel setelah
perbaikan: 48, dipaksa mati 0.

### Dugaan yang salah

1. **Guest Additions.** `vboxadd.service` saat stop menjalankan `umount -a -t vboxsf` sendiri, di luar kendali systemd,
   bersamaan dengan systemd melepas `/vagrant`. Drop-in `Before=vagrant.mount` membuat urutannya benar (terlihat di
   log), tetapi halt tetap dipaksa 4 dari 4. Dibatalkan.
2. **iSCSI.** `remote-fs-pre.target` aktif hanya karena `open-iscsi.service` memintanya saat boot. Mematikan iSCSI
   membuat lb2 bersih 5 kali berturut-turut, tetapi seluruh lab masih memaksa 4 dari 9 VM dan ctrl macet di
   `network-online.target`. iSCSI hanya salah satu korban, bukan penyebab. Dibatalkan; iSCSI kembali ke bawaan Ubuntu.

Pelajaran: lulus di satu VM belum berarti lulus di seluruh lab.

## 3. Jam (chrony)

ctrl menjadi server NTP lab (sumber pool NTP Ubuntu, `local stratum 10` sebagai cadangan saat internet putus,
`allow 192.168.10.0/24`). Node lain: `server 192.168.10.40 iburst minpoll 4 maxpoll 6`, `makestep 1 -1`. Sinkron jam
Guest Additions dimatikan per VM (`GetHostTimeDisabled`, berlaku setelah VM mati-nyala penuh).

Sebelum: jam hanya disamakan Guest Additions, selisih antar node sampai ±1,7 s. Sesudah (26 Desember, beberapa menit
setelah boot dingin seluruh lab):

```
GetHostTimeDisabled: ctrl=1 lb1=1 lb2=1 web1=1 web2=1 web3=1 db1=1 db2=1 db3=1

chronyc tracking (sumber; selisih jam sistem terhadap sumber)
ctrl  prod-ntp-4.ntp1.ps5.canonical.com   1,36 ms lebih cepat
db1   ctrl                                0,02 ms lebih lambat
db2   ctrl                                0,45 ms lebih lambat
db3   ctrl                                0,23 ms lebih cepat
lb1   ctrl                                0,48 ms lebih lambat
lb2   ctrl                                0,19 ms lebih lambat
web1  ctrl                                0,43 ms lebih lambat
web2  ctrl                                0,04 ms lebih lambat
web3  ctrl                                0,32 ms lebih cepat
(semua "Leap status: Normal"; chronyc sources di 8 node: ^* 192.168.10.40)

tests/jam.sh (clockdiff ke tiap node dari ctrl)
lb1 -2  lb2 -2  web1 -2  web2 -1  web3 -2  db1 -1  db2 0  db3 -1   (ms)
selisih terbesar terhadap ctrl: 2 ms
```

Resolusi `clockdiff` ±1 ms, jadi angka di bawah 2 ms praktis sama dengan nol. Target < 10 ms tercapai.

### VM yang di-resume dari keadaan *saved*

Di uji `start.sh` #5 dan #6 (§1), lb1 dan web1 di-*suspend* ±2–3 menit, lalu dilanjutkan. Log chrony kedua VM:

```
uji  VM    tertinggal  dilompatkan  keterangan
#5   web1  176 s       05:43:18     ±90 s setelah resume
#5   lb1   119 s       05:48:07     eth1 macet, di-reset 05:46:27; 35 s SETELAH [SIAP] (05:47:32)
#6   lb1   118 s       06:00:42     ±100 s setelah resume
#6   web1  168 s       06:05:20     eth1 macet, di-reset 06:04:24; ±30 s setelah burst, 25 s SEBELUM [SIAP] (06:05:45)
```

`makestep 1 -1` bekerja, tetapi chrony baru melompatkan jam setelah cukup sampel dari ctrl. Dengan jadwal tanya
biasa itu ±100 s setelah resume atau setelah kartu di-reset, jadi di uji #5 `[SIAP]` keluar saat jam lb1 masih
meleset 2 menit. Cap waktu telemetry tidak terpengaruh, karena diambil dari jam DB PRIMARY
(`DEFAULT CURRENT_TIMESTAMP(3)`), tetapi `[SIAP]` tidak boleh mengklaim jam seragam padahal belum. Perbaikan di
`start.sh`:

- Setelah semua node terjangkau: `chronyc burst 4/4` di semua node selain ctrl, supaya chrony langsung menanyai ctrl.
- Penilaian akhir: `chronyc waitsync 30 0.01 0 1` (tersinkron dan sisa koreksi < 10 ms, tunggu paling lama 30 s) di
  semua node selain ctrl. ctrl tidak ikut, karena saat internet putus ia memakai jamnya sendiri (`local stratum 10`),
  yang oleh `waitsync` selalu dianggap belum sinkron.

Setelah uji #5, `tests/jam.sh`: semua node 1 ms terhadap ctrl, termasuk lb1 dan web1.

## 4. `site.yml` idempoten

Run pertama setelah perubahan Fase 8 (rc=0), lalu run kedua tanpa perubahan apa pun:

```
            run 1                         run 2
ctrl      : ok=33 changed=2   failed=0    ok=33 changed=0 failed=0
db1       : ok=24 changed=4   failed=0    ok=23 changed=0 failed=0
db2       : ok=24 changed=4   failed=0    ok=23 changed=0 failed=0
db3       : ok=24 changed=4   failed=0    ok=23 changed=0 failed=0
lb1       : ok=18 changed=2   failed=0    ok=18 changed=0 failed=0
lb2       : ok=18 changed=0   failed=0    ok=18 changed=0 failed=0
web1      : ok=25 changed=2   failed=0    ok=25 changed=0 failed=0
web2      : ok=25 changed=2   failed=0    ok=25 changed=0 failed=0
web3      : ok=25 changed=2   failed=0    ok=25 changed=0 failed=0
```

Run ketiga dengan role final (task iSCSI sudah dihapus, cluster sudah dipulihkan, §6), 26 Desember 05:48:

```
ctrl      : ok=32 changed=0 failed=0 skipped=1
db1       : ok=21 changed=0 failed=0 skipped=2
db2       : ok=21 changed=0 failed=0 skipped=2
db3       : ok=21 changed=0 failed=0 skipped=2
lb1       : ok=16 changed=0 failed=0 skipped=0
lb2       : ok=16 changed=0 failed=0 skipped=0
web1      : ok=23 changed=0 failed=0 skipped=2
web2      : ok=23 changed=0 failed=0 skipped=2
web3      : ok=23 changed=0 failed=0 skipped=2
```

`ok` lebih sedikit dari run 1–2 karena task iSCSI di role `common` sudah dihapus (§2, "Dugaan yang salah"). Task
yang `skipped` memang bersyarat: update cache apt hanya setelah repo MySQL baru ditambahkan, akun AdminAPI hanya
dibuat sekali, dan penanda bootstrap Router hanya ditulis saat bootstrap pertama.

## 5. Lint dan CI

`./scripts/ctrl.sh bash /vagrant/scripts/lint.sh` (sama dengan GitHub Actions):

```
[OK]    yamllint
[OK]    ansible-playbook --syntax-check (8 playbook)
[OK]    ansible-lint
[OK]    shellcheck (16 skrip)
[OK]    php -l (6 berkas)
[OK]    python parse (5 berkas)
[OK]    node --check app.js
[OK]    render template LB
[OK]    haproxy -c (config hasil template)
[OK]    keepalived -t (config hasil template)

Semua pemeriksaan lulus.
```

### CI run 1 gagal: `keepalived -t` tanpa root

Push pertama Fase 8 (`fda471b`) membuat CI merah di langkah `lint.sh`. Log lengkap CI hanya bisa diunduh dengan
login, jadi kegagalannya ditirukan di ctrl. Sampai saat itu ctrl tidak punya haproxy, keepalived, dan node, sehingga
`node --check` dan validasi config LB selalu `[SKIP]` di ctrl dan baru pertama kali benar-benar jalan di CI. Setelah
haproxy dan keepalived dipasang di ctrl (dari apt Ubuntu 24.04, seperti di CI: haproxy 2.8.30, keepalived 2.2.8),
satu kegagalan muncul:

```
[GAGAL] keepalived -t (config hasil template)
        Disabling track script chk_haproxy due to insecure
```

| Config hasil template | `keepalived -t` dijalankan sebagai | rc |
|---|---|---|
| asli (`script_user root`) | user biasa (seperti CI) | 5 |
| asli (`script_user root`) | root (seperti di lb1/lb2 dan `validate` di role) | 0 |
| `script_user vagrant` | user biasa | 0 |

Config-nya benar. Keepalived memeriksa apakah skrip cek (`curl ... /lb-health`) bisa dijalankan sebagai
`script_user root`. Proses yang bukan root tidak bisa berganti menjadi root, jadi skrip itu dinilai tidak aman dan
dimatikan, dan `keepalived -t` menghitungnya sebagai kesalahan config. Perbaikan:

- `lint.sh` menjalankan `keepalived -t` sebagai root (`sudo -n`; kalau tidak bisa → `[SKIP]` dengan alasannya),
  sama seperti di LB dan `validate` di role keepalived.
- `provision-ctrl.sh` memasang haproxy, keepalived, dan node di ctrl (layanan haproxy/keepalived dimatikan), jadi
  lint di ctrl menjalankan semua pemeriksaan CI. `[SKIP]` di ctrl sekarang berarti ada yang salah.

Uji setelah perbaikan, semuanya di ctrl: `vagrant provision ctrl` dengan skrip baru (haproxy/keepalived `disabled`
dan `inactive`, port 80/8404 tidak dipakai, node 18.19.1), `lint.sh` di folder repo (hasil di atas), dan `lint.sh`
di clone bersih repo dengan perbaikan diterapkan (seperti `actions/checkout`): keduanya lulus. Uji negatif:
`virtual_router_id 999` di template → `[GAGAL]` dengan pesan `VRID '999' not valid - must be between 1 & 255`, jadi
menjalankan sebagai root tidak melonggarkan pemeriksaan.

### CI run 2 masih gagal: Ansible yang salah

Perbaikan di atas benar, tapi belum lengkap. Kegagalan `keepalived -t` ditemukan dengan meniru CI di ctrl, lalu
dianggap satu-satunya penyebab tanpa memastikan versi alat di runner. Daftar isi runner (`actions/runner-images`,
image 20261129.29.1) menunjukkan runner sudah membawa ansible-core 2.21.6 dan yamllint 1.38.0 di `/opt/pipx_bin`,
yang ada di depan `PATH`. Ansible 2.16.3 dari apt terpasang, tapi tidak terpakai. Ditirukan lagi di ctrl dengan versi
itu dan urutan `PATH` yang sama:

| Pemeriksaan | `fda471b` (run 1) | `14a4914` (run 2) | `/usr/bin` didahulukan |
|---|---|---|---|
| `ansible-playbook --syntax-check` | gagal | gagal | lulus |
| `ansible-lint` | gagal | gagal | lulus |
| `keepalived -t` | gagal | lulus | lulus |
| 7 pemeriksaan lain | lulus | lulus | lulus |

- `--syntax-check`: `couldn't resolve module/action 'community.general.timezone'`. ansible-core hanya berisi modul
  inti; koleksi `community.general` ikut di paket apt `ansible`.
- `ansible-lint`: `Ansible CLI (2.21.6) and python module (2.16.3) versions do not match`.

Perbaikan: `ci.yml` menjalankan `lint.sh` dengan `PATH="/usr/sbin:/usr/bin:$PATH"`, jadi yang dipakai alat dari apt,
sama dengan lab. `lint.sh` juga menulis alasan kegagalan sebagai anotasi GitHub (`::error`), yang bisa dibaca tanpa
login, supaya kegagalan berikutnya tidak perlu ditebak.

Setelah commit `b0fa154` di-push, CI run 3 hijau (28 Desember 2026): job `lint` lulus dalam 65 detik, 18 detik di
antaranya `lint.sh`. Di halaman Actions, run 1, 2, dan 3 di branch `main` ini bernomor #1, #7, dan #8; nomor di
antaranya milik branch lain.

## 6. Insiden: disk laptop penuh

### Kronologi (WIB, 26 Desember)

| Waktu | Kejadian (sumber: `VBox.log` tiap VM, log MySQL) |
|---|---|
| 00:09:42 | db1: `BLKCACHE_IOERR ... VERR_DISK_FULL`, VM dijeda VirtualBox |
| 00:11:15 | ctrl dijeda |
| 00:16:12 | db2 dijeda |
| 00:23:35–00:23:38 | web2 dan web3 dijeda |
| ±00:50:30 | ruang dikosongkan, VM dilanjutkan; db1 dikeluarkan dari grup ("expelled ... network failures"), quorum hilang |
| 01:14 | cluster dipulihkan manual (`STOP GROUP_REPLICATION`, mysqld db3 dimatikan paksa, `db-recover.yml`) |
| 02:16 | lab dimatikan (`stop.sh`) |
| 02:52 | `start.sh` (#4): reboot cluster ditolak AdminAPI |
| 03:16 dan 03:27 | `start.sh` berhenti di `db-recover.yml` dengan `[FATAL]` yang menuliskan perintah pemulihan |
| 05:32 | pemulihan, disetujui operator: reboot dari db3, db1 dan db2 diisi ulang lewat clone (53 s) |
| 05:36 | `start.sh` → `[SIAP]` dalam 69 s |

### Akibat yang baru terlihat dua jam kemudian: binlog db1 rusak

```
[WARN] reboot dari 192.168.10.31 gagal: Dba.rebootClusterFromCompleteOutage: The instance '192.168.10.32:3306'
       has an incompatible GTID set with the seed instance '192.168.10.31:3306' (former has missing transactions).
```

`mysqlbinlog` di db1:

```
binlog.000014: ERROR: Could not read entry at offset 14910645: Error in log format or read error 1.
#261226  0:09:44 server id 33  end_log_pos 14910645 ...   (event terakhir yang masih terbaca)
```

Event terakhir yang terbaca bertanggal 00:09:44, saat db1 dijeda karena disk penuh. Tulisan itu sudah dikonfirmasi ke
VM, tetapi gagal disimpan ke file disk. Semua transaksi sesudahnya (2.131 transaksi, GTID `41302–43429` dan
`1008057–1008059`) masih ada di data InnoDB db1, tetapi tidak bisa dibaca dari binlog. db1 tetap tercatat paling
baru, jadi AdminAPI memilihnya sebagai sumber. db2 dan db3 tidak bisa mengejar dari binlog yang rusak, sehingga reboot
ditolak. binlog db2 dan db3 utuh (dibaca penuh dengan `mysqlbinlog`).

Data aplikasi aman. `CHECKSUM TABLE` untuk semua tabel `gcs` dan metadata cluster di tiga node: `gcs` identik (21.101
baris telemetry). Yang berbeda hanya `mysql_innodb_cluster_metadata.routers`, yaitu 12 transaksi *check-in* MySQL Router
(db1 punya 3 yang ditulis saat ia tinggal sendirian sebelum dimatikan, db1 dan db2 punya 9 yang tidak ada di db3).

### Pemulihan

Node sumber dipilih operator: db3, karena disknya tidak pernah error (tidak ada `VERR_DISK_FULL` di `VBox.log` db3)
dan semua binlog-nya terbaca penuh. db1 dan db2 diisi ulang lewat clone.

```
$ ./scripts/ctrl.sh ansible-playbook playbooks/db-recover.yml -e db_recover_primary=db3 -e db_recover_reclone=db1,db2
[INFO] complete outage: reboot dari 192.168.10.33 (pilihan operator, force)
[CHANGED] cluster ClusterJarkom dihidupkan lagi dari complete outage lewat 192.168.10.33 (force)
[INFO] 192.168.10.31: removeInstance (force) sebelum diisi ulang
[INFO] mengisi ulang 192.168.10.31 dengan clone (data lama diganti, node restart sekali)...
[CHANGED] 192.168.10.31 diisi ulang lewat clone dan masuk cluster lagi
[INFO] 192.168.10.32: removeInstance (force) sebelum diisi ulang
[INFO] mengisi ulang 192.168.10.32 dengan clone (data lama diganti, node restart sekali)...
[CHANGED] 192.168.10.32 diisi ulang lewat clone dan masuk cluster lagi
[OK] 192.168.10.33 ONLINE (PRIMARY)
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal: 1 node)
```

Selesai dalam 53 s: reboot 4 s, dua clone 48 s (datanya kecil). Pemeriksaan sesudahnya:

| Cek | db1 | db2 | db3 |
|---|---|---|---|
| `CHECKSUM TABLE gcs.telemetry` | 510187871 | 510187871 | 510187871 |
| Baris telemetry / id terakhir | 21.101 / 21101 | 21.101 / 21101 | 21.101 / 21101 |
| `gtid_executed` (UUID grup) | `1-43527:1000400-1008056:2000941-2001172` | sama | sama |
| binlog (`mysqlbinlog` semua berkas) | 2 berkas baru, terbaca penuh | 2 berkas baru, terbaca penuh | 16 berkas, terbaca penuh |

Checksum `gcs.telemetry` sama dengan sebelum insiden, jadi tidak ada data aplikasi yang hilang. Clone juga menghapus
binlog lama db1, termasuk yang rusak. Setelah itu `start.sh` → `[SIAP]` dalam 69 s, dan `tests/drone_sim.py` selama
15 s menulis 45 dari 45 telemetry (semua di db3, PRIMARY).

### Pelajaran

- Disk penuh di host bukan hanya menjeda VM, tetapi bisa merusak data di dalamnya tanpa terlihat. Checksum binlog
  (CRC32, bawaan MySQL) yang membuat kerusakan ini ketahuan.
- Memilih node yang datanya dipercaya adalah keputusan operator (ada transaksi yang dibuang), jadi `db-recover.yml`
  tidak melakukannya otomatis. Ia berhenti dengan `[FATAL]` yang menuliskan perintahnya:
  `db-recover.yml -e db_recover_primary=<node> -e db_recover_reclone=<node lain>`.
- `start.sh` menolak menyalakan lab kalau sisa ruang < 3 GB, tetapi disk juga bisa penuh saat lab sedang dipakai.
  Pantau ruang drive E: selama lab menyala.

## 7. Versi

| Komponen | Versi |
|---|---|
| VirtualBox / Vagrant | 7.2.22 / 2.4.9 |
| Box | `bento/ubuntu-24.04` 202510.26.0 (dikunci di `Vagrantfile`) |
| Ubuntu / kernel / systemd | 24.04.3 / 6.8.0-86 / 255.4-1ubuntu8.11 |
| MySQL Server / Shell / Router | 8.4.13 / 8.4.10 / 8.4.10 |

Daftar lengkap versi yang teruji: README, bagian "Versi yang teruji".
