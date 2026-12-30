# Fase 12: keamanan

Diuji 30 Desember 2026 di lab yang sama dengan Fase 11 (9 VM inti). Penjelasan sederhana dan analogi:
`docs/catatan-analisis.md`, bagian "Keamanan (Fase 12)". Tabel lengkap skenario gangguan dengan firewall aktif:
`fase12-matriks.md`. Cara memakainya: README, bagian "Keamanan".

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| Hanya port yang diizinkan terbuka, dari laptop dan ctrl | lulus; diperiksa juga dari setiap node ke setiap node, 72 pasangan |
| Tanpa token 401, token salah 403 | lulus, termasuk token drone lain yang dipinjam |
| Banjir kiriman dibalas 429, drone lain tidak terganggu | lulus: 100 dari 4.991 kiriman diteruskan, 48 dari 48 laporan drone lain masuk |
| Dashboard dan tombol uji lewat HTTPS | lulus, dicoba di Edge |
| Matriks gangguan dengan firewall aktif | lulus: 40 percobaan, 6.336 laporan dibuat, 0 hilang, 0 ganda |

## 1. Yang berubah

```
drone ── https + token ──> VIP (HAProxy) ── http ──> web (PHP) ── TLS ──> database
                             │                         │
                             ├ kuota per token         └ token dicocokkan dengan nama drone: 401 / 403
                             └ kiriman berlebih: 429, tidak diteruskan ke web

tiap node: firewall, hanya menerima yang dibutuhkan perannya
```

| Bagian | Isi | Berkas |
|---|---|---|
| Firewall | nftables per peran, dibuat dari inventory, dipasang satu node demi satu dengan pembatalan otomatis | `roles/firewall/` |
| HTTPS | CA lab + sertifikat untuk LB dan ctrl; http dialihkan ke https | `roles/tls/`, `roles/haproxy/` |
| Token drone | HMAC-SHA256 dari nama drone, kunci di vault; dicocokkan di web server | `app/api/telemetry.php`, `playbooks/filter_plugins/gcs.py` |
| Kuota | per token dan per alamat IP, hitungannya disalin antar LB | `roles/haproxy/templates/haproxy.cfg.j2` |
| Akun Router | satu akun khusus untuk semua MySQL Router, password lewat stdin | `innodb_cluster/files/router.js`, `roles/mysql_router/` |
| Tombol uji | uji-api ikut HTTPS; token drone simulasi hanya diberikan ke laptop lab | `roles/uji_api/` |
| Penguji | port, token, HTTPS, banjir, dan banjir saat LB pindah | `tests/keamanan.py` |

## 2. Firewall

Yang boleh masuk hanya yang tertulis di `roles/firewall/defaults/main.yml`. Diperiksa dengan program terpisah yang punya
daftar harapannya sendiri (`tests/keamanan.py`), supaya kesalahan di aturan tidak ikut disalin ke pemeriksanya.

| Dilihat dari | lb | web | db | ctrl |
|---|---|---|---|---|
| laptop | 80, 443, 8404 | tidak ada | tidak ada | 8090 |
| ctrl | 22, 80, 443, 8404 | 22, 80 | 22, 3306 | |
| lb | 80, 443, 10000 | 80 | tidak ada | tidak ada |
| web | 80, 443, 8404 | tidak ada | 3306 | tidak ada |
| db | 80, 443 | tidak ada | 3306 | tidak ada |

Tabel itu hasil pemindaian, bukan rencana: setiap node mencoba membuka sambungan baru ke semua node lain (72 pasangan), dan
hasilnya persis sama dengan yang diharapkan. Bukti kedua: seluruh 65.535 port dipindai di satu node per peran, dan tidak
ada port lain yang terbuka. Sebelum Fase 12, laptop bisa langsung membuka SSH dan MySQL di setiap node DB, dan REST API
MySQL Router (8443) terbuka di setiap web server padahal tidak dipakai; port itu sekarang ditutup dari sumbernya.

**Pemeriksanya juga diuji.** Dengan firewall db3 sengaja dimatikan, `keamanan.py` melaporkan
`[GAGAL] laptop→db3: 22, 3306, 33060` dengan kode keluar 1, dan `status.yml` menyebut db3.

### Memasangnya tanpa mengganggu layanan

Dipasang satu node demi satu selagi tiga drone mengirim dan layanan dibaca lima kali per detik: sembilan node dalam 2 menit
34 detik, 0 dari 1.443 permintaan baca gagal, 870 dari 870 laporan tersimpan.

### Aturan yang sengaja salah

Setiap node memasang alarm 60 detik sebelum memakai aturan baru. Tiga kesalahan yang mungkin terjadi saat menambah aturan
dicoba di lab:

| Kesalahan | Yang terjadi |
|---|---|
| lb2 tidak lagi menerima SSH dari ctrl | Ansible gagal masuk dan berhenti; lb2 kembali sendiri ke aturan lama setelah 61 detik |
| lb2 tidak menerima VRRP dari lb1 | lb2 ikut memegang VIP selama 8 detik; terdeteksi, dibatalkan 10,5 detik setelah dipasang |
| web3 tidak menerima LB | keadaan lab berubah (`web3=DOWN`); terdeteksi dan dibatalkan |

Selama kesalahan kedua dan ketiga, pengguna merasakan 1 permintaan gagal dari 1.294 (0,2 detik), dan 780 dari 780 laporan
tersimpan.

## 3. Token dan kuota

| Kiriman | Balasan |
|---|---|
| Tanpa token | 401 |
| Token asal-asalan | 403 |
| Token SCOUT-1 dipakai atas nama SCOUT-2 | 403 |
| Token dan nama cocok | 201 |
| Laporan yang sama dikirim lagi | 200, tidak menambah baris |
| Token benar, isi laporan salah | 422 |
| Token benar, tetapi lewat http | 403, ditolak di LB |
| Membaca laporan tanpa token | 200 |

**Banjir kiriman.** Pembanjir dan tiga drone biasa mengirim dari alamat IP yang sama, seperti drone di belakang gateway mesh
(Fase 6). Delapan utas mengirim secepat mungkin selama 15 detik.

| Keadaan | Kiriman pembanjir | Diteruskan ke web | 3 drone biasa |
|---|---|---|---|
| Tenang | - | - | 33 dari 33 berhasil, median 80 ms |
| Satu drone membanjiri dengan tokennya sendiri | 4.991 (333/detik) | 100 | 48 dari 48 berhasil, median 135 ms |
| Token palsu yang terus berganti | 6.323 (422/detik) | 50 | 48 dari 48 berhasil, median 127 ms |
| Banjir 30 detik, HAProxy lb1 dimatikan lalu dinyalakan | 9.558 | 99 | 5 percobaan gagal saat VIP pindah, dikirim ulang |

Sisanya dijawab 429 oleh HAProxy. Baris terakhir menunjukkan hitungan kuota ikut pindah bersama VIP: tanpa itu, pembanjir
mendapat jatah baru di setiap LB. Setelah tenang 11 detik, drone yang tadi membanjiri boleh mengirim lagi.

## 4. HTTPS

Dashboard, API, dan tombol uji berjalan di `https://192.168.10.10`. Sertifikatnya dikenali di VIP maupun di kedua LB,
alamat http dialihkan (302), program yang tidak mengenal CA lab menolak tersambung, dan TLS 1.1 ditolak.

Diuji dengan Edge: simulasi drone menyimpan laporan pertama dalam 1,2 detik, tombol *Matikan web2* terlihat `DOWN` di
HAProxy dalam 1,9 detik, dan *Pulihkan semua* mengembalikannya dalam 4,0 detik.

| `whoami.php` lewat LB, 1.000 permintaan, 50 bersamaan, 3 kali | Permintaan per detik |
|---|---|
| http, sambungan baru setiap permintaan (sebelum Fase 12) | 127, 219, 228 |
| https, sambungan baru setiap permintaan | 111, 115, 116 |
| https, sambungan dipakai ulang | 424, 521, 563 |

Yang mahal adalah pembukaan sambungan TLS, bukan enkripsinya. Browser memakai ulang sambungannya, jadi dashboard tidak
terasa lebih lambat. `drone_sim.py` membuka sambungan baru untuk setiap laporan; itu bisa diperbaiki di Fase 13.

## 5. MySQL Router: akun khusus dan binlog yang mengecil

| | Sebelum | Sesudah |
|---|---|---|
| Akun DB | satu akun acak per web server, ditambah satu sisa web4 | satu akun `gcsrouter`, hanya dari jaringan lab |
| Password saat bootstrap | password admin cluster, di argumen perintah | password akun Router, lewat stdin |
| Port 8443 (REST API, tidak dipakai) | terbuka ke jaringan di setiap web server | tidak ada |
| Tanda hadir Router ke metadata cluster | tiap ±7 detik | tiap 300 detik |
| Binlog saat lab diam, per node DB | 31,2–31,7 MB per jam | 0,5 MB per jam |

Penggantian akun dilakukan selagi tiga drone mengirim: 720 dari 720 laporan tersimpan tanpa satu pun percobaan gagal.

Laporan Fase 11 menyebut jarak tanda hadir tidak bisa diatur di cluster tunggal. Itu keliru: catatan rilis MySQL Router
8.0.31 memang berkata begitu, tetapi Router 8.4 mengumumkan sendiri di metadata bahwa `stats_updates_frequency` boleh
diubah, dan hasilnya terukur di atas. Setelan binlog MySQL karena itu tidak perlu disentuh.

## 6. Pemulihan salah hapus lebih cepat (sisa Fase 11)

Dulu setiap laporan sejak backup terakhir diputar ulang sebagai transaksi sendiri. Sekarang 1.000 transaksi disimpan
dalam satu commit. Diukur di database tiruan dengan cara yang sama:

| | Per laporan | Seluruh pemulihan |
|---|---|---|
| 1.500 laporan, program lama | 15,7 ms | 36,0 detik |
| 1.500 laporan, program baru | 4,6 ms | 19,9 detik |
| 6.000 laporan, program baru | 4,0 ms | 39,9 detik |

Semua uji pemulihan Fase 11 diulang dengan program baru dan tetap lulus, termasuk `TRUNCATE` di tengah rekaman, pemulihan
selagi laporan baru masuk, dan program yang dihentikan di tengah jalan.

Di matriks (tiga drone tetap mengirim), pemulihannya sepintas terlihat lebih lama daripada di Fase 11. Bedanya ada di jumlah
laporan yang masuk sejak backup terakhir:

| Skenario salah hapus | Fase 11 | Fase 12 |
|---|---|---|
| Laporan yang diputar ulang, putaran 1 / 2 / 3 | 81 / 270 / 477 | 3.318 / 5.319 / 7.341 |
| Laporan kembali (detik) | 25,7 / 35,6 / 43,8 | 54,9 / 63,4 / 74,4 |
| Tambahan waktu per laporan | ±46 ms | ±5 ms |

Bagian yang tetap juga bertambah, dari ±22 menjadi ±39 detik. Sekitar 14 detik di antaranya untuk mencari penghapusan di
binlog 24 jam terakhir (151 MB, sebagian masih dari sebelum jarak tanda hadir Router diubah).

## 7. Matriks gangguan dengan firewall aktif

13 skenario gangguan diulang masing-masing 3 kali, ditambah satu percobaan normal, dengan firewall, token, kuota, dan HTTPS
aktif. Dari 6.336 laporan yang dibuat, **0 hilang dan 0 ganda**, dan isi ketiga node DB sama di semua percobaan. Selama
gangguan, 812 percobaan kirim gagal lalu dikirim ulang; 25 di antaranya ternyata sudah tersimpan dan tidak tercatat dua kali.

Kecepatan pemulihannya setara dengan sebelum Fase 12:

| Kejadian (detik, rata-rata dan rentang) | Fase 9–10 | Fase 12 |
|---|---|---|
| web2 mati, dikeluarkan dari LB | 4,00 (3,50–4,41) | 3,99 (3,92–4,08) |
| HAProxy lb1 mati, lb2 mengambil VIP | 0,67 (0,67–0,68) | 0,66 (0,66–0,67) |
| HAProxy lb1 macet, lb2 mengambil VIP | 7,44 (6,89–7,86) | 7,42 (6,85–8,35) |
| Keepalived lb1 crash total, lb2 mengambil VIP | 2,89 (2,79–3,04) | 3,42 (3,36–3,48) |
| Primary DB mati, primary baru terpilih | 1,04 (0,91–1,25) | 0,81 (0,44–1,16) |
| Primary DB terputus dari dua node lain, primary baru | 22,16 (22,04–22,35) | 22,05 (21,85–22,16) |
| Quorum hilang, cluster pulih | 151 (147–156) | 138 (133–141) |

Baris Keepalived crash bergantung pada saat matinya: lb2 menunggu 3,6 detik sejak tanda terakhir yang diterimanya, dan tanda
itu dikirim tiap detik, jadi hasilnya bisa 2,6 sampai 3,6 detik. Kedua pengukuran ada di rentang itu.

VM lb1 yang mati listrik tidak diulang di fase ini (hasil terakhirnya: Fase 9).

## 8. Menambah dan mengeluarkan node

web3 dikeluarkan dengan `scale-in.yml` lalu dimasukkan lagi dengan `site.yml`, selagi tiga drone mengirim: 0 dari 2.084
permintaan baca gagal, 1.260 dari 1.260 laporan tersimpan, dan `site.yml` berikutnya `changed=0` di sembilan node.
Setelah dikeluarkan, alamatnya juga hilang dari firewall ketiga node DB dan kedua LB, dan catatan Router-nya hilang dari
metadata cluster.

Yang belum diuji sejak ada firewall: menambah VM yang benar-benar baru (web4 dan db4). Aturannya diambil dari inventory dengan
cara yang sama, tetapi dua VM tambahan itu tidak dinyalakan di fase ini.

### Setelah lab dimatikan dan dinyalakan lagi

`stop.sh` selesai dalam 151 detik, `start.sh` mencetak `[SIAP]` setelah 576 detik. Firewall aktif sendiri di sembilan node,
VIP menjawab lewat HTTPS, dan ketiga node DB kembali ONLINE. Semua pemeriksaan token, HTTPS, dan port diulang dan lulus, dan
`site.yml` sesudahnya `changed=0`.

## 9. Masalah yang ditemukan dan diperbaiki

| Masalah | Akibatnya kalau dibiarkan | Perbaikan |
|---|---|---|
| Aturan "balasan boleh masuk" berlaku untuk semua protokol | izin VRRP yang terlupa lolos dan ikut disahkan: lb2 sempat mengambil VIP sekejap, lalu tanda dari lb1 dianggap balasan | hanya berlaku untuk UDP dan ping |
| Filter `difference` di Ansible mengembalikan urutan acak | aturan yang sama terlihat berubah, jadi firewall dipasang ulang di run berikutnya | urutan inventory dipertahankan |
| POST ke halaman selain `telemetry.php` bisa dibalas 200 | token palsu terlihat sah, atau banjirnya tidak terhitung | web server menandai sendiri token yang sah; semua POST tanpa tanda itu dihitung |
| `systemctl restart nftables` mengosongkan semua tabel lebih dulu | sesaat tanpa firewall | memakai reload |

## 10. Batasan

- Kuota hanya berlaku untuk kiriman laporan (POST). Banjir permintaan baca tidak dibatasi.
- Siapa pun di jaringan lab bisa membuka dashboard dan membaca laporan. Yang dibatasi adalah mengirim laporan (token) dan
  mematikan node (hanya dari laptop).
- Antara LB dan web server lalu lintasnya tidak terenkripsi. Halaman statistik HAProxy (8404) juga http, dan hanya bisa
  dibuka dari laptop, web server, dan ctrl.
- Firewall mengenali node dari alamat IP. Penyerang yang sudah berada di jaringan yang sama bisa meniru alamat itu.
- Permintaan yang sedang berjalan tepat saat VIP kembali ke lb1 bisa terputus: 4 dari 21 perpindahan, sebelumnya 1 dari
  27. Contohnya terlalu sedikit untuk memastikan ada bedanya, tetapi masuk akal: permintaan lewat HTTPS berjalan lebih lama
  (median 12 ms, langsung ke web server 4 ms). Drone mengirim ulang laporannya, dan dashboard bertanya lagi.
- Token tidak punya masa berlaku. Token yang dicuri berhenti berlaku setelah nomor serinya dinaikkan.
- Handler yang me-restart MySQL setelah `zz-cluster.cnf` berubah berjalan di ketiga node DB sekaligus. Tidak terjadi di fase
  ini karena setelan itu tidak berubah, tetapi perlu diperbaiki sebelum setelannya disentuh lagi.

## 11. Mengulang uji

```bash
./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py           # port, token, HTTPS, banjir
./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py pindah    # banjir saat LB pindah
py -X utf8 tests/keamanan.py                                   # port yang terlihat dari laptop
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --folder fase12
```
