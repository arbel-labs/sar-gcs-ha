# Fase 14: monitoring dan log terpusat

Diuji 31 Desember 2026 di lab yang sama dengan Fase 13 (9 VM inti). Penjelasan sederhana dan analogi:
`docs/catatan-analisis.md`, bagian "Monitoring dan log terpusat (Fase 14)".

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| Grafik memperlihatkan VIP pindah dan database utama berganti, pada waktu yang dicatat matriks | lulus: 18 dari 18 kejadian, selisih −0,5 sampai +2,8 detik; jumlah perpindahannya tepat di 9 dari 9 percobaan |
| Log Keepalived lb1 dan lb2 terbaca berurutan dari ctrl | lulus: 54 catatan dari 3 percobaan sama persis dengan jurnal di VM-nya, jamnya berbeda paling banyak 17 ms |
| ctrl mati: tidak ada permintaan yang gagal, tidak ada laporan yang hilang | lulus: ctrl mati 66 detik dari 100 detik pengukuran; dari 490 permintaan baca dan 300 kiriman, yang gagal hanya 2 permintaan baca saat VIP sengaja dipindahkan; 0 laporan hilang |
| Hanya port yang dibutuhkan yang terbuka | lulus: diuji dari tiap peran dan dari laptop (bagian 4) |
| `site.yml` `changed=0`, `lint.sh` dan CI lulus | `changed=0` di 9 node (5 menit 44 detik); `lint.sh` di ctrl lulus tanpa ada yang dilewati |

![Garis waktu selama matriks: VIP pindah tiga kali, web2 mati tiga kali, database utama berganti tiga kali](fase14-1-garis-waktu.png)

## 1. Yang berubah

| Bagian | Isi | Berkas |
|---|---|---|
| Pengumpul angka | tiap VM melaporkan RAM, CPU, dan disknya; HAProxy, MySQL, dan layanan lewat VIP ditanya dari ctrl | role `monitoring_node`, `monitoring` |
| Riwayat | Prometheus menyimpan 30 hari (paling besar 500 MB), Grafana menggambarnya dalam satu halaman | role `monitoring`, `files/lab.json` |
| Keadaan server | aturan yang meringkas angka mentah menjadi "memegang VIP", "utama", "mati" | `templates/aturan.yml.j2`, diuji `tests/aturan-monitoring.yml` |
| Log | semua VM mengirim ke ctrl; dibaca urut waktu dengan `gcs-log` | role `monitoring_node`, `files/gcs_log.py` |
| Dashboard GCS | tombol "Riwayat (Grafana)" di menu kiri | `app/index.php`, `app/assets/app.js` |
| Pembagian RAM | ctrl naik ke 1.280 MB, lb1 dan lb2 turun ke 384 MB; jumlah semua VM tetap 6.656 MB | `Vagrantfile` |
| Ubuntu | tiga layanan bawaan yang tidak dipakai dimatikan (multipathd, ModemManager, udisks2) | role `common` |
| Penguji | isi grafik dan log dibandingkan dengan catatan lain, dan ctrl yang mati | `tests/monitoring.py`, `tests/ctrl_mati.sh` |

## 2. Grafik dibandingkan dengan matriks

`tests/matriks.py` mencatat sendiri kapan setiap kejadian terjadi, tanpa Prometheus. Sesudahnya `monitoring.py cocok` mencari
kejadian yang sama di data Prometheus. Matriksnya 9 percobaan (3 skenario, masing-masing 3 kali); rinciannya di
`fase14-matriks.md`.

| Kejadian | Selisih grafik terhadap matriks, 3 percobaan |
|---|---|
| web2 berhenti dipakai HAProxy | +0,3 · −0,4 · +0,9 s |
| web2 dipakai lagi | +2,2 · +2,6 · +0,7 s |
| VIP pindah ke lb2 | +1,0 · +2,8 · +1,2 s |
| VIP kembali ke lb1 | +1,5 · +2,4 · +1,7 s |
| Database utama berganti | −0,1 · −0,1 · +1,4 s |
| Database yang mati bergabung lagi | +0,7 · −0,5 · +1,1 s |

Selisihnya wajar, karena tiap server ditanya setiap 2 detik. Banyaknya perpindahan juga dicocokkan: 6 kali untuk VIP (pindah dan
kembali, tiga percobaan) dan 3 kali untuk database utama, tidak kurang dan tidak lebih.

```bash
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only web,lb-haproxy,db-primary --rounds 3 --folder fase14   # ±7 menit
./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py cocok --folder fase14                                      # ±10 detik
```

Layanannya sendiri tetap tahan gangguan dengan monitoring terpasang: 1.209 laporan dibuat, 0 hilang, 0 ganda.

## 3. Log semua VM di satu tempat

Satu perintah memperlihatkan perpindahan VIP dari kedua sisi (percobaan kedua, dipotong):

```text
$ ./scripts/ctrl.sh gcs-log lb1 lb2 -p keepalived --sejak '2026-12-31 06:21:37' --sampai '2026-12-31 06:21:50'
06:21:37.600  lb1   Keepalived_vrrp  Quorum lost for tracked process proses_haproxy
06:21:37.602  lb1   Keepalived_vrrp  (VI_WEB) Entering FAULT STATE
06:21:38.222  lb2   Keepalived_vrrp  (VI_WEB) Entering MASTER STATE
...
06:21:44.047  lb1   Keepalived_vrrp  Quorum gained for tracked process proses_haproxy
06:21:48.663  lb1   Keepalived_vrrp  (VI_WEB) Entering MASTER STATE
06:21:48.669  lb2   Keepalived_vrrp  (VI_WEB) Entering BACKUP STATE
```

| Uji | Hasil |
|---|---|
| Catatan Keepalived di ctrl dibandingkan dengan jurnal di lb1 dan lb2 | 54 dari 54 sama, jamnya berbeda paling banyak 17 ms |
| Satu baris ditulis bergantian di 9 VM, 3 putaran | 27 dari 27 sampai dalam urutan kejadiannya, yang terakhir 0,6 detik setelah ditulis |
| Berkas log diganti (rotasi harian), lalu ditulisi lagi | 18 dari 18 baris sampai, setelah izin AppArmor dibetulkan (bagian 7) |
| Tiga VM menulis terus, penerimanya di ctrl dimulai ulang 5 kali | 480 dari 480 baris sampai |

## 4. ctrl mati, dan port yang terbuka

`tests/ctrl_mati.sh` mematikan VM ctrl selagi tiga drone mengirim dan client membaca lima kali per detik. Selama ctrl mati, HAProxy
di lb1 juga dihentikan lalu dinyalakan lagi, untuk membuktikan bahwa failover tidak membutuhkan ctrl.

| Yang diukur | Hasil |
|---|---|
| Permintaan baca | 490, gagal 2: satu saat VIP pindah ke lb2, satu saat VIP kembali ke lb1 |
| Kiriman laporan drone | 300, gagal 0; 300 tersimpan, 0 hilang, 0 ganda, isi ketiga database sama |
| Catatan Keepalived yang dibuat selama ctrl mati | 18 dari 18 sampai setelah ctrl menyala, dengan jam kejadiannya (berbeda paling banyak 7 ms) |
| Setelah ctrl menyala lagi | 17 dari 17 sumber angka terbaca tanpa perbaikan apa pun |

```bash
./tests/ctrl_mati.sh                                               # ±3 menit, dari Git Bash di laptop
```

Port yang ditambahkan fase ini, diuji dari tiap peran dengan `tests/keamanan.py`:

| Port | Di mana | Yang bisa menghubungi |
|---|---|---|
| 9100 (RAM, CPU, disk) | semua VM | hanya ctrl |
| 2514 (kiriman log) | ctrl | LB, web, dan database; tidak dari laptop |
| 3000 (Grafana, HTTPS) | ctrl | hanya laptop |
| 9090, 9104, 9115 (Prometheus dan dua pengumpul datanya) | ctrl | hanya program di ctrl sendiri |

Mengubah dashboard Grafana tanpa login ditolak (403). Akun databasenya hanya bisa membaca dua tabel keadaan cluster.

## 5. Biayanya

| | Terukur |
|---|---|
| Semua program monitoring di ctrl | 387–413 MB (Grafana ±271 MB), CPU 4–5 %; dibatasi 800 MB dan mendapat giliran CPU paling belakang |
| Tambahan di tiap VM lain | ±13 MB (node exporter 8, rsyslog 5) |
| RAM tersisa saat lab tenang | ctrl 779 dari 1.212 MB, LB 205–210 dari 332 MB, web server 288–299 dari 458 MB, database 303–518 dari 962 MB |
| Paling sempit selama `site.yml` berjalan | ctrl 486 MB, LB 119 MB, web server 203 MB, database 210 MB |

Jumlah RAM semua VM tidak ditambah. Tempatnya didapat dari dua hal: LB kebesaran untuk pekerjaannya, dan tiga layanan bawaan Ubuntu
yang tidak dipakai menghabiskan ±50 MB di tiap VM. Mematikannya saja menaikkan sisa RAM LB dari 145–148 menjadi 205–213 MB.

Grafiknya langsung memperlihatkan satu hal yang belum pernah tercatat: setelah MySQL dinyalakan ulang, sisa RAM VM-nya turun ke
51–76 MB selama ±10 menit, lalu pulih sendiri begitu Linux memindahkan bagian yang tidak terpakai ke disk. Tidak ada proses yang
dihentikan karena kehabisan RAM, tetapi RAM VM database sebaiknya tidak dikurangi.

## 6. Dua hal yang tersisa dari Fase 13

- **Suara peringatan di tab yang tersembunyi.** Chrome dan Edge memperlambat tab yang lama tidak dilihat: pengatur waktu biasa
  hanya berjalan sekali per menit. Dashboard ternyata tidak ikut diperlambat, karena pertanyaan berikutnya selalu dijadwalkan
  dari jawaban server. Diuji sesudah browser benar-benar memperlambat tabnya (±66 detik): drone berhenti melapor, dan suaranya
  terdengar 19 detik kemudian. Pengatur waktu biasa di tab yang sama seharusnya berdetak 9 kali dalam waktu itu, dan tidak
  berdetak sekali pun.
- **Banyak drone sekaligus.** 100 drone tampil di daftar dan di peta, 30 yang hilang memunculkan 30 peringatan, dan semua menu
  tetap muat satu layar. Browser sibuk 47 ms untuk tiap pembaruan. Dengan 105 drone sungguhan di database, server mengirim 100
  yang terbaru dan balasannya naik dari 46 menjadi 66 ms (nilai tengah).

```bash
node tests/layar.mjs sembunyi banyak
```

## 7. Masalah yang ditemukan dan dibetulkan

| Masalah | Penyebab | Perbaikan |
|---|---|---|
| Log Apache kadang berhenti terkirim setelah berkasnya diganti, tanpa pesan galat | AppArmor melarang rsyslog melihat isi folder `/var/log`, sehingga berkas barunya tidak ditemukan | hanya izin melihat isi folder itu yang ditambahkan |
| Ketiga database tergambar mati selama 4 detik, dan database utama tercatat berganti | yang mati sebenarnya program pengumpul datanya, bukan database | keadaan dibiarkan kosong kalau pengumpul datanya tidak menjawab |
| Database yang terputus sendirian tetap tergambar sebagai database utama | ia tidak tahu bahwa dua temannya sudah memilih yang baru | yang dipercaya hanya node yang masih melihat lebih dari separuh anggota |
| Mematikan ctrl butuh 46 detik; Vagrant mematikan paksa setelah 60 detik | pengirim log di ctrl menunggu balasan 30 detik dari penerimanya sendiri, yang sudah berhenti lebih dulu | batas tunggunya 10 detik, dan mematikan ctrl sekarang 30 detik; `ctrl_mati.sh` gagal kalau ctrl sampai dimatikan paksa |

Yang kedua dan ketiga ikut diuji otomatis di `lint.sh` dan CI (`tests/aturan-monitoring.yml`), tanpa perlu VM.

## 8. Batas yang jujur

- **Gangguan yang lebih pendek dari 2 detik bisa tidak terlihat.** Layanan ditanya sekali per 2 detik. Selama matriks, client
  yang membaca tiap 0,2 detik gagal 4 kali saat VIP berpindah, tetapi grafiknya menulis ketersediaan 100 %. Untuk mengukur lama
  gangguan tetap pakai `matriks.py`.
- **Grafik bolong selama ctrl mati**, dan tidak bisa diisi kemudian. Log bisa menyusul, angka tidak.
- **VM yang ikut dimatikan selama ctrl mati bisa kehilangan satu baris di ctrl**, yaitu yang sedang dikirim saat itu (terjadi 1 kali
  dalam 2 percobaan). Barisnya tetap ada di log VM itu sendiri.
- **Monitoring tidak dibuat HA.** ctrl satu-satunya. Layanan tidak bergantung padanya, jadi yang hilang hanya riwayatnya.
- **ctrl hanya punya satu CPU.** Selama `site.yml` atau `lint.sh` berjalan di sana, waktu balasan yang tercatat naik sampai ±1,5
  detik dan garis waktunya bisa terputus beberapa detik. Itu kesibukan pengukurnya, bukan layanannya.
- **Kalau mayoritas database hilang, ketiganya tergambar mati**, walaupun prosesnya masih hidup. Artinya sama bagi client: tidak
  ada yang bisa ditulisi.
- **RAM laptop 16 GB pas-pasan.** Selama pengujian fase ini memori laptop sempat habis (9 VM memakai ±7,3 GB, ditambah VS Code dan
  Chrome, selagi `site.yml` berjalan): Chrome dan tampilan Windows crash, VM-nya tidak. Monitoring hanya memantau VM, jadi kejadian
  ini tidak terlihat di grafiknya. Tutup aplikasi besar sebelum menyalakan lab.
- **Tidak ada pemberitahuan otomatis.** Grafik harus dibuka; tidak ada pesan yang dikirim kalau server mati.
- **Uji tab tersembunyi memakai pengaturan browser** yang memulai perlambatan setelah 10 detik, bukan 5 menit. Cara
  memperlambatnya sama.
- **Belum diuji:** web4 dan db4 dengan firewall dan monitoring aktif (Fase 16), dan mencabut kabel LAN laptop
  (`node tests/layar.mjs luar --kabel`).
