# Fase 16: ukur ulang dan penutup

Diuji 31 Desember 2026 dan 1 Januari 2027 di lab yang sama dengan Fase 14: 9 VM inti, ditambah web4 dan db4 di bagian 2.
Penjelasan sederhana dan analogi: `docs/catatan-analisis.md`, bagian "Restart bergiliran dan batas proyek (Fase 15–16)".

## Ringkasan cek lulus

| Cek lulus | Hasil |
|---|---|
| Setiap angka di laporan bersumber dari berkas di `docs/hasil/` | lulus: 516 angka diperiksa skrip, dan angka utamanya dihitung ulang dari data mentah (bagian 5) |
| Mengubah pengaturan MySQL tidak menghentikan layanan | lulus: 0 dari 834 kiriman gagal; dulu penyimpanan berhenti 127 dan 132 detik (bagian 1) |
| web4 dan db4 bekerja dengan firewall dan monitoring aktif | lulus: ditambah, diuji, dan dikeluarkan lagi tanpa laporan yang hilang (bagian 2) |
| Semua skenario diukur ulang di kondisi akhir | lulus: 46 percobaan dari 16 skenario, 7.350 laporan dibuat, 0 hilang, 0 ganda (bagian 3) |
| Grafik dan log cocok dengan matriks | lulus setelah dua perbaikan (bagian 4) |
| ctrl mati tidak mengganggu layanan | lulus: 0 dari 300 laporan hilang (bagian 4) |
| `site.yml` run kedua `changed=0`, `lint.sh` lulus, port yang terbuka sesuai daftar | lulus: tidak ada yang berubah di 9 node, 13 dari 13 pemeriksaan lint `[OK]` tanpa `[SKIP]`, dan `keamanan.py` lulus dari ctrl maupun laptop |

## 1. Mengubah pengaturan MySQL tanpa menghentikan layanan

Sebelumnya `site.yml` me-restart MySQL di ketiga node DB pada saat yang sama. Semua node mati bersamaan, sehingga cluster harus
dihidupkan ulang dari nol. Sekarang node di-restart satu demi satu, dan database utama paling akhir.

Diukur dua kali dengan perintah yang sama, selagi tiga drone mengirim tiap detik. Yang diubah hanya cara menulis satu pengaturan
(`128M` menjadi `134217728`, lalu kembali), jadi MySQL harus di-restart tetapi nilainya tidak berubah.

| | Sebelum | Sesudah |
|---|---|---|
| Penyimpanan laporan berhenti | **127 dan 132 detik** | **0 detik** |
| Kiriman gagal | 607 dari 1.954 | 0 dari 834 |
| Database ONLINE paling sedikit | 0 dari 3 | 2 dari 3 |
| Laporan paling lama tertunda | 131 detik | 1,9 detik |
| Laporan hilang atau ganda | 0 | 0 |
| Lama `site.yml --tags db` | 212 dan 217 detik | 131 dan 127 detik |

Data mentah: `fase16/pengaturan-mysql-{sebelum,sesudah}.json` dan CSV-nya. Laporan tidak hilang di keadaan lama karena drone
menyimpannya dulu dan mengirim ulang (Fase 10), tetapi selama dua menit tidak ada satu pun yang tersimpan di server.

Urutannya, dari role `innodb_cluster` (`tasks/restart.yml`):

1. Pengaturan baru diperiksa MySQL sendiri (`mysqld --validate-config`) sebelum dipasang, lalu ditulis di semua node.
2. Semua anggota cluster harus ONLINE. Kalau tidak, tidak ada yang di-restart.
3. Node cadangan di-restart satu per satu. Node berikutnya menunggu sampai semua anggota ONLINE lagi.
4. Peran database utama dipindahkan ke node yang sudah selesai (AdminAPI, `setPrimaryInstance`), baru node terakhir di-restart.

### Di keadaan buruk

Drone dan pembaca halaman terus mengirim selama semua percobaan ini (451 detik).

| Keadaan | Yang terjadi |
|---|---|
| Nilai pengaturan salah ketik | ditolak sebelum dipasang; berkas di ketiga node tetap yang lama, tidak ada MySQL yang di-restart |
| MySQL db2 sudah mati | ditolak dengan pesan `[FATAL] MySQL tidak di-restart: 2 dari 3 anggota ONLINE ...`; db1 dan db3 tidak disentuh |
| db2 gagal menyala setelah di-restart | playbook berhenti di db2; db1 dan db3 tetap ONLINE, database utama tetap db1 |
| Pengaturan ditulis tanpa langkah di ctrl (`--limit dbservers`) | tidak ada yang di-restart; ketiga node melapor masih menunggu giliran |
| Run berikutnya, berkasnya sudah sama | ketiganya tetap di-restart bergiliran (db2, db3, db1), karena pengaturan barunya belum berlaku |
| Tidak ada yang berubah | `changed=0` |

Jumlahnya: 1.353 laporan dibuat, 0 kiriman gagal, 0 hilang, 0 ganda; baca gagal 0 dari 2.227; laporan paling lama tertunda 1,4
detik. Data mentah: `fase16/restart-buruk.json`.

- **Kenapa tandanya umur berkas.** MySQL hanya membaca pengaturannya saat menyala. Kalau playbook terputus setelah berkasnya
  ditulis, run berikutnya melihat "tidak ada yang berubah" dan pengaturan itu tidak pernah berlaku. Karena itu yang dibandingkan
  adalah waktu berkas dengan waktu MySQL menyala.
- **Temuan saat uji pertama:** penolakan karena db2 mati sudah benar, tetapi yang tampil pesan mentah MySQL. Diperbaiki, lalu
  semua keadaan di atas diulang dari awal.

Cara yang sama tersedia tanpa mengubah pengaturan, misalnya setelah paket MySQL diperbarui: `playbooks/db-restart.yml`. Diukur
tiga kali di matriks (bagian 3).

## 2. web4 dan db4 dengan firewall dan monitoring

web4 dan db4 terakhir dipakai di Fase 7, sebelum ada firewall, HTTPS, token, dan monitoring. Sekarang keduanya ditambahkan
sekaligus mengikuti langkah di README, diuji, lalu dikeluarkan lagi, selagi tiga drone terus mengirim.

| Langkah | Lama | Baca gagal | Percobaan kirim gagal | Laporan hilang / ganda |
|---|---|---|---|---|
| `vagrant up web4 db4`, buka komentar 2 baris inventory, `site.yml` | 109 + 615 detik | 2 dari 3.539 | 22 dari 2.227 | 0 / 0 dari 2.205 |
| `site.yml` sekali lagi | 288 detik | | | `changed=0` di 11 node |
| `scale-in.yml`, lalu `vagrant halt web4 db4` | 281 + 83 detik | 0 dari 1.836 | 0 dari 1.122 | 0 / 0 dari 1.122 |

Selama 11 VM menyala:

| Yang diperiksa | Hasil |
|---|---|
| Pembagian beban | 40 permintaan: web1 10, web2 9, web3 11, web4 10 |
| Database | 4 dari 4 ONLINE, isi dan GTID-nya sama |
| Firewall | 110 pasangan node: hanya port yang diizinkan yang terbuka. Dari laptop, web4 dan db4 tertutup |
| Monitoring | 20 dari 20 sumber angka terbaca; 33 dari 33 baris log dari 11 VM sampai berurutan |
| web2 dimatikan | 0 permintaan gagal; web4 ikut menggantikan |
| Database utama (db1) dimatikan | **db4, node yang baru ditambahkan, jadi database utama dalam 1,1 detik**; 3 percobaan kirim gagal; 261 laporan berikutnya tersimpan lewat db4 |
| Keempat MySQL di-restart bergiliran | 95 detik, minimal 3 dari 4 selalu ONLINE, 0 gagal |

Di tiga gangguan terakhir itu 666 laporan dibuat, 0 hilang, 0 ganda. Data mentah: `fase16/scaleout.json`, `fase16/4node/`, CSV
`fase16/scaleout-*.csv` dan `fase16/scalein-*.csv`.

- **Kenapa ada yang gagal saat menambah node.** 21 dari 22 kiriman dan kedua permintaan baca itu gagal dalam 75 detik pertama
  `site.yml`, saat `apt update` berjalan serentak di 11 VM yang semua disknya ada di satu SSD laptop. Kernel db1 mencatat antrean
  disknya tersendat (`blk_mq_run_work_fn hogged CPU`), sama seperti di Fase 7. Laporan paling lama tertunda 7,9 detik, lalu
  tersimpan. Saat demo, beri jeda beberapa menit antara `vagrant up` dan `site.yml`.
- **Lebih lama daripada Fase 7** (177 + 265 detik untuk web4 lalu db4), antara lain karena firewall sekarang dipasang satu node
  demi satu di 11 node: setiap node harus mengenal dua alamat baru.
- **db4 dimatikan paksa sekali.** MySQL-nya berhenti normal dalam 5 detik, lalu halt-nya macet. Sebabnya masalah lama dari
  Fase 8: VM ini dibuat sebelum perbaikannya, jadi pada boot pertama `/vagrant` masih terpasang dobel. `vagrant up` menghapus
  sisa pengaturan itu, dan halt berikutnya selesai dalam 13 detik.
- **Empat database tidak lebih tahan daripada tiga.** Mayoritas dari 4 adalah 3, jadi tetap hanya satu yang boleh mati. Yang
  bertambah adalah kemampuan membaca.

## 3. Semua skenario diukur ulang

Semua skenario dari Fase 7 sampai 11 dijalankan lagi di kondisi akhir, dengan firewall, HTTPS, token, dan monitoring aktif.
**46 percobaan, 7.350 laporan drone dibuat, 0 hilang, 0 ganda**, dan isi ketiga database sama persis di setiap percobaan.
Tabel lengkap: `fase16-matriks.md`.

Skenario yang sudah diukur di Fase 7 (waktu = rata-rata 3 percobaan; yang gagal = jumlahnya, termasuk selama pemulihan):

| Skenario | Yang diukur | Waktu, Fase 7 | Waktu, Fase 16 | Baca gagal, Fase 7 | Baca gagal, Fase 16 | Kiriman gagal, Fase 7 | Kiriman gagal, Fase 16 |
|---|---|---|---|---|---|---|---|
| web2 mati | berhenti dipakai | 3,7 s | 4,0 s | 0 dari 335 | 0 dari 345 | 0 dari 207 | 0 dari 210 |
| Keepalived lb1 mati | VIP pindah | 1,1 s | 1,3 s | 3 dari 282 | 3 dari 300 | 0 dari 180 | 0 dari 192 |
| HAProxy lb1 mati | VIP pindah | 5,6 s | 1,2 s | 78 dari 398 | 5 dari 333 | 54 dari 243 | 0 dari 213 |
| Database utama mati | database utama baru | 0,7 s | 1,2 s | 0 dari 1.231 | 0 dari 1.228 | 8 dari 723 | 9 dari 753 |
| lb1 dan database utama mati bersamaan | VIP pindah | 1,4 s | 1,7 s | 2 dari 1.256 | 3 dari 1.207 | 7 dari 741 | 7 dari 745 |

Skenario yang ditambahkan sesudahnya:

| Skenario | Yang diukur | Pertama kali diukur | Fase 16 | Laporan paling lama tertunda |
|---|---|---|---|---|
| HAProxy lb1 macet (proses ada, tidak menjawab) | lb2 mengambil VIP | 7,4 s (Fase 9) | 6,8 s | 8,2 s |
| Keepalived lb1 crash | lb2 mengambil VIP | 2,9 s (Fase 9) | 2,9 s | 0,3 s |
| Proses VRRP lb1 crash | lb2 mengambil VIP | 2,9 s (Fase 9) | 3,1 s | 4,1 s |
| VM lb1 mati listrik | lb2 mengambil VIP | 2,9 s (Fase 9) | 3,3 s | 4,2 s |
| Split brain | kembali ke satu load balancer | 0,5 s (Fase 9) | 1,2 s | 2,1 s |
| Database utama terputus dari dua node lain | database utama baru | 22 s (Fase 10) | 22 s | 22,1 s |
| Mayoritas database hilang | pulih lewat `db-recover.yml` | 151 s (Fase 10) | 140 s | 128,5 s |
| Ketiga MySQL di-restart bergiliran | ketiganya selesai | belum ada | 61 s | 0,9 s |
| Salah hapus laporan drone | laporan kembali | 35 s (Fase 11) | 47 s | 0,8 s |

- **Yang paling banyak membaik: HAProxy mati**, dari 5,6 menjadi 1,2 detik (perbaikan Fase 9). Firewall, HTTPS, token, dan monitoring yang
  ditambahkan sesudahnya tidak membuatnya lambat lagi.
- **Database utama mati: 0,7 menjadi 1,2 detik, bukan perlambatan.** Di 21 percobaan dari Fase 7 sampai 16, waktunya naik turun antara
  0,4 dan 1,4 detik.
- **Split brain: 0,5 menjadi 1,2 detik, bukan perlambatan.** Menurut catatan Keepalived, kedua load balancer sepakat lagi 0,1–0,6
  detik setelah tersambung, sama seperti di Fase 9. Rata-ratanya naik karena satu percobaan (2,0 detik): permintaan status dari
  `matriks.py` terkirim tepat saat VIP berpindah, lalu menunggu batas waktunya (1,5 detik). Client di percobaan itu sudah dilayani
  lb1 dalam 0,3 detik.
- **Salah hapus: 31 sampai 64 detik.** Lamanya bergantung pada banyaknya laporan sejak backup terakhir, karena semuanya diputar ulang.
- **Tiga gangguan yang masih lama:** mayoritas database hilang (±140 detik setelah jaringannya tersambung lagi), database utama terputus
  dari dua node lain (±22 detik), dan HAProxy macet (±7 detik). Laporannya tertunda, tidak hilang.
- **Node yang terputus menolak semua tulis:** dari 54 laporan yang dikirim langsung ke sana, 0 diterima. Kalau diterima, akan ada dua
  versi data.

### Lab dinyalakan dari keadaan campur

Pada 31 Desember pengujian dihentikan di tengah jalan karena memori laptop hampir habis. Esoknya lab dinyalakan lagi saat 4 VM mati
(ctrl, lb1, db1, db2) dan 5 VM dijeda. Keadaan ini lebih buruk daripada yang diuji di Fase 8: kartu jaringan empat VM macet, dan db3
masih merasa menjadi anggota cluster yang lama. `start.sh` membereskannya sendiri:

```text
lb2, web1, web2, web3 tidak terjangkau lewat jaringan lab: reset kartu eth1 lewat vagrant ssh
[CHANGED] quorum hilang (beku: db3; macet: -). [...] grupnya dibongkar lalu dibentuk ulang
[CHANGED] cluster ClusterJarkom dihidupkan lagi dari complete outage lewat 192.168.10.31
[STATUS] ONLINE 3 dari 3 anggota; quorum butuh minimal 2 ONLINE (toleransi gagal: 1 node)
[SIAP] dalam 513 detik.
```

## 4. Grafik dan log dibandingkan dengan matriks

`monitoring.py cocok` membandingkan waktu setiap kejadian menurut matriks dengan waktu kejadian itu muncul di grafik. Sekarang ia
mengenal sembilan skenario (di Fase 14 tiga), jadi 27 percobaan bisa diperiksa:

| Yang dibandingkan | Hasil |
|---|---|
| Kejadian terlihat di grafik pada waktu yang dicatat matriks | 60 dari 60; grafiknya paling banyak 0,7 detik lebih cepat dan 3,0 detik lebih lambat |
| Jumlah perpindahan VIP dan database utama di grafik | benar di 24 dari 27 percobaan |
| Catatan Keepalived lb1 dan lb2 di ctrl | 288 dari 296 sama dengan jurnal di VM-nya, jamnya berbeda paling banyak 28 milidetik |

Yang tidak cocok ternyata dua masalah nyata. Keduanya dibetulkan di role:

- **Grafik sempat menampilkan dua database utama.** Database utama yang terputus lalu tersambung lagi melihat ketiga anggota ONLINE, dan
  mengaku masih utama 2–4 detik sebelum sadar sudah dikeluarkan. Datanya tidak terpengaruh, hanya grafiknya yang menyesatkan. Sekarang
  peran ditentukan suara terbanyak (role `monitoring`, `aturan.yml.j2`), dan keadaan ini masuk uji aturan yang dijalankan CI.
- **Baris log yang berulang diringkas** jadi "message repeated 2 times" oleh bawaan Ubuntu, sehingga jam tiap barisnya hilang. Padahal
  di HAProxy yang macet, tiga peringatan berurutan itulah buktinya. Peringkasan dimatikan (role `monitoring_node`). Dari 54.652 baris
  log yang tersimpan hanya ±220 yang diringkas, jadi ukurannya hampir tidak bertambah.

Aturan barunya dicoba dulu pada rekaman 19 percobaan yang sudah lewat: dua database utama sekaligus tidak muncul lagi di titik mana
pun. Setelah terpasang, HAProxy macet dan partisi database diulang masing-masing tiga kali (`fase16/grafik/`): 12 dari 12 kejadian
cocok, jumlah perpindahannya benar di 6 dari 6 percobaan, dan 60 dari 60 catatan Keepalived sampai utuh. 720 laporan dibuat, 0
hilang, 0 ganda.

**ctrl dimatikan selagi drone mengirim** (`tests/ctrl_mati.sh`, diulang dari Fase 14): 300 laporan dibuat, 0 hilang, 0 ganda. Kirim dan
baca hanya gagal saat VIP sengaja dipindahkan (3 dari 303 dan 1 dari 494), dan 19 dari 19 catatan Keepalived dari selama ctrl mati
sampai setelah ctrl menyala lagi.

## 5. Asal setiap angka di laporan

Yang diperiksa adalah laporan pengembangan Fase 8–16 (docx, tidak di-push), dengan dua cara:

1. **Angka utama tiap fase dihitung ulang dari data mentah**, bukan dicocokkan dengan tabel yang sudah jadi. Hasilnya sama semua.
2. **Semua angka di bagian 4 sampai 6 dicari di `docs/hasil/` oleh skrip.** 516 angka diperiksa dan semuanya ada. Dua di antaranya,
   3.681 dan 1.161, adalah jumlah dari data mentah Fase 10 yang belum pernah ditulis; sekarang ada di tabel bawah.

Cara kedua hanya membuktikan angkanya ada di berkas bukti, bukan bahwa konteksnya benar. Karena itu cara pertama tetap perlu.

Laporan drone yang dibuat selama matriks, sejak setiap laporan punya nomor unik (Fase 10):

| Fase | Data mentah | Percobaan | Laporan dibuat | Hilang / ganda |
|---|---|---|---|---|
| 10 | `fase10/matriks.json` | 12 | 3.681 | 0 / 0 |
| 10 (batas waktu Router bawaan) | `fase10/sebelum/matriks.json` | 6 | 1.161 | 0 / 0 |
| 11 | `fase11/matriks.json` | 3 | 636 | 0 / 0 |
| 12 | `fase12/matriks.json` | 40 | 6.336 | 0 / 0 |
| 13 | `fase13/matriks.json` | 6 | 948 | 0 / 0 |
| 14 | `fase14/matriks.json` | 9 | 1.209 | 0 / 0 |
| 16 | `fase16/matriks.json` | 46 | 7.350 | 0 / 0 |
| 16 (11 VM) | `fase16/4node/matriks.json` | 3 | 666 | 0 / 0 |
| 16 (setelah grafik diperbaiki) | `fase16/grafik/matriks.json` | 6 | 720 | 0 / 0 |
| **Jumlah** | | **131** | **22.707** | **0 / 0** |

Angka utama lain dan asalnya:

| Angka di laporan | Asal |
|---|---|
| VIP pindah saat HAProxy mati: 5,61 menjadi 1,16 detik | `vip_pindah_s` di `fase7/matriks.json` dan `fase9/matriks.json` |
| Client tersangkut setelah split brain: 4 dari 8 menjadi 0 dari 8 | `vip_kembali_s` di `fase9/sebelum/matriks.json` dan `fase9/matriks.json` |
| Laporan tertahan saat database utama terputus: 32–33 menjadi 22 detik | `terlama_s` di `fase10/sebelum/matriks.json` dan `fase10/matriks.json` |
| Salah hapus: 183 dari 183 laporan kembali dalam 26–44 detik | `dihapus` dan `baris_kembali_s` di `fase11/matriks.json` |
| Menyalakan dan mematikan lab, selisih jam | keluaran terminal di `fase8-fondasi.md` |
| 72 pasangan node, 65.535 port, kuota 100 kiriman | keluaran `keamanan.py` di `fase12-keamanan.md` |
| Beban sepuluh dashboard: 9,4 menjadi 2,6 kali satu dashboard | `fase13-dashboard.md`, bagian beban |
| 18 dari 18 kejadian terlihat di grafik | keluaran `monitoring.py cocok` di `fase14-monitoring.md` |

Laporan proyek akhir (Fase 1–7) diperiksa dengan cara yang sama. Dua angkanya, 687 dan 426, berasal dari tangkapan layar di laporan
itu sendiri (Gambar 7 dan 10), bukan dari `docs/hasil/`.

## 6. Yang tidak dibuktikan

- **Satu laptop mati** (Fase 15, dilewati). Kesembilan VM berjalan di satu laptop, jadi kalau laptop itu mati semuanya ikut mati.
  Alasan dan rancangan pembagian VM-nya ada di `docs/ROADMAP.md`.
- **Dua dari tiga database mati bersamaan.** Laporan tidak bisa disimpan sampai salah satunya kembali. Ini akibat aturan mayoritas,
  bukan kerusakan: lebih baik menolak daripada menyimpan dua versi data. Drone menyimpan laporannya dulu (skenario quorum hilang).
- **VM database yang rusak total dan harus diganti selagi layanan berjalan.** Jalurnya ada (tambah db4, lalu `scale-in.yml`
  mengeluarkan node yang tidak terjangkau dengan paksa), tetapi belum dicoba. Begitu juga dua dari tiga node yang tidak akan
  kembali (README, bagian "Kalau ada masalah"). Yang sudah dicoba: mengisi ulang node yang datanya rusak (Fase 8) dan mengeluarkan
  node yang masih hidup.
- **Mesh (Fase 6, opsional) tidak diukur ulang.** VM `edge` terpisah dari jalur layanan, dan terakhir menyala 15 Desember 2026.
- **Kabel LAN laptop dicabut.** Yang diuji di Fase 13: browser hanya boleh menghubungi lab, dan internet kesembilan VM diputus.
- **Waktu yang lebih panjang dari pengujian.** Setiap gangguan diukur tiga kali selama beberapa menit. Angka min–maks di tabel adalah
  yang terlihat di tiga percobaan itu, bukan jaminan batas terburuk, dan lab belum pernah dibiarkan menyala berhari-hari.

## 7. Ulangi sendiri

```bash
./scripts/ctrl.sh ansible-playbook playbooks/db-restart.yml                    # restart ketiga MySQL, layanan tetap jalan
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py                            # semua skenario 3x (±40 menit)
./tests/lb_mati_listrik.sh 3 --folder uji                                      # VM lb1 mati listrik (±4 menit, dari laptop)
./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py cocok --folder uji      # grafik dan log dibandingkan dengan matriks
./tests/ctrl_mati.sh                                                           # ctrl mati selagi drone mengirim (dari laptop)
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase16  # tulis ulang tabel dari data mentah
```
