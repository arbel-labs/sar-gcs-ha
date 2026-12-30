# Dashboard "Pusat Kendali GCS": bukti uji

Tanggal: 2026-12-15 WIB · halaman `http://192.168.10.10` (lewat VIP). Diuji dengan Edge headless yang
dikendalikan lewat DevTools Protocol (klik tombol, baca teks di halaman, ambil screenshot), sambil komponen
lab dimatikan dan dinyalakan dari terminal.

Sejak Fase 13 petanya tidak lagi diambil dari internet, dan ada peringatan drone, mode terang, serta unduhan jejak. Uji
versi itu: `fase13-dashboard.md`; program ujinya `tests/layar.mjs`. Halaman ini mencatat uji versi 1 dan 2.

## Versi 2: responsif, satu layar per menu

Permintaan: tampilan mengikuti ukuran layar (HP sampai PC), tiap menu muat satu layar tanpa scroll, teks tidak
terlalu banyak, dan ada mode sederhana.

| Yang berubah | Cara kerjanya |
|---|---|
| Satu layar per menu | Halaman setinggi layar. Kalau isi menu tidak muat, teks tambahan disembunyikan dan jarak dirapatkan (kelas `is-tight`). Daftar (kejadian, data masuk, kartu drone) hanya menampilkan yang muat, terbaru di atas |
| Mode **Sederhana** / **Detail** | Tombol di kanan atas. Sederhana (bawaan) = satu kalimat per kartu, Detail = ditambah penjelasan dan analogi. Pilihan diingat browser |
| Responsif | Lebar ≥1100 px: menu kiri + isi + kolom server. 761–1099 px: kolom server jadi menu **Server**. ≤760 px (HP): menu pindah ke bawah, angka pelengkap disembunyikan |
| Penjelasan saat diklik | Klik server (lb1, web2, db3, ...) atau kartu Panduan: muncul kotak penjelasan di sampingnya. Di HP kotaknya muncul dari bawah |
| Ketahanan saat ini (Panduan) | Per lapisan: berapa server lagi yang boleh mati (`tahan 1 mati`, `tanpa cadangan`, `mati`), dihitung dari status langsung |
| Perintah uji failover (Panduan) | Nama LB dan database di perintah mengikuti keadaan sekarang, mis. `stop keepalived` di LB yang sedang memegang VIP |

Gambar: `dashboard-v2-1-pc-ringkasan.png` (PC, normal), `dashboard-v2-2-pc-web2-mati.png` (saat web2 mati),
`dashboard-v2-3-laptop-panduan-detail.png` (laptop 1366×625, mode Detail), `dashboard-v2-4-hp.png`
(HP 390×720: Ringkasan, Peta, Server, Panduan).

### Uji "tanpa scroll"

Edge headless membuka dashboard di 7 ukuran, semua menu, kedua mode. Simulasi drone dinyalakan supaya daftar
kejadian dan data masuk penuh. Lalu tinggi halaman dibandingkan dengan tinggi layar. Ukuran = area halaman
di browser (layar dikurangi tab dan bilah alamat).

| Ukuran | Contoh | Menu | Sederhana | Detail |
|---|---|---|---|---|
| 1920×940 | monitor 1920×1080 | 4 | muat | muat |
| 1536×730 | laptop 1920×1080, zoom 125% | 4 | muat | muat |
| 1366×625 | laptop 1366×768 | 4 | muat | muat |
| 1024×700 | tablet mendatar | 5 | muat | muat |
| 768×960 | tablet tegak | 5 | muat | muat |
| 390×720 | HP | 5 | muat | muat, Panduan & Server dirapatkan |
| 360×620 | HP kecil | 5 | muat, Panduan & Server dirapatkan | muat, Panduan & Server dirapatkan |

```
SEMUA MUAT: 32 layar tanpa scroll (mode simple)
SEMUA MUAT: 32 layar tanpa scroll (mode detail)
```

"Dirapatkan" = teks tambahan disembunyikan otomatis; penjelasan lengkapnya tetap bisa dibuka dengan klik kartu.
Layar yang lebih pendek dari 520 px (HP dimiringkan) sengaja boleh scroll: lebih baik daripada isinya terpotong.

### Uji klik dan ubah ukuran

| Uji | Hasil |
|---|---|
| PC 1600×900, klik web2 | kotak `web2 · sehat` muncul di samping (masih di dalam layar): IP + `40 laporan drone diterima dalam 2 menit terakhir`. Klik di luar → tertutup |
| Klik kartu Panduan ke-4 | kalimat ringkas + penjelasan + analogi. Tombol Esc → tertutup |
| HP 390×720, klik db3 | kotak `db3 · utama` muncul dari bawah, di atas menu |
| Menu Server di lebar 1024 px, jendela dilebarkan ke 1440 px | otomatis pindah ke Ringkasan, kolom server muncul lagi di kanan |

### Uji failover dengan tampilan baru

| Aksi | Tampilan dashboard |
|---|---|
| Sebelum | `Semua layanan normal` · Ketahanan: penjaga pintu `tahan 1 mati`, server aplikasi `tahan 2 mati`, database `tahan 1 mati` |
| `systemctl stop apache2` di web2 | hero kuning `Ada gangguan, layanan tetap jalan` / `Bermasalah: web2 mati.` · web2 merah · `2/3 sehat`, `Gangguan` · server aplikasi `tahan 1 mati` · kejadian `07:24:27 web2 mati` |
| `start apache2` | kembali `Semua layanan normal` · kejadian `07:24:43 web2 sehat lagi` · server aplikasi `tahan 2 mati` |

### Deploy dan tes lama

```
site.yml --tags app     : web1–3 changed=1 (kode baru) → run ulang: semua host changed=0
php -l index.php        : No syntax errors (web1–3)
sha256 app.js/app.css/index.php : sama di web1, web2, web3 dan di repo
probe.py --duration 10  : 50/50 berhasil (semua lewat lb1)
lb_distribution.sh 30   : web1=11 web2=10 web3=9
```

## Tombol uji failover

Tab Panduan → Uji failover. Tombol meminta layanan `uji-api` di ctrl (role `uji_api`, port 8090) menjalankan
`sudo systemctl stop|start` lewat SSH. Gambar: `dashboard-v2-5-uji-failover.png` (PC, mode Detail, saat db3
dimatikan dari tombol), `dashboard-v2-6-hp-uji.png` (HP 390×720 Sederhana dan 360×620 Detail).

### Pengaman (diuji dengan curl dari laptop dan dari VM web1)

| Permintaan | Jawaban |
|---|---|
| `GET /status` dari laptop | 200, status keepalived/haproxy/apache2/mysql tiap node (0,16 s setelah koneksi SSH pertama) |
| Header `Origin: http://contoh-jahat.example` | 403 `Halaman ini tidak diizinkan memakai tombol uji.` |
| POST dengan `Content-Type: text/plain` | 415 `Permintaan harus JSON.` |
| `{"aksi":"stop","node":"web2; rm -rf /"}` | 400 `Node tidak dikenal.` |
| `{"aksi":"reboot","node":"web2"}` | 400 `Aksi tidak dikenal.` |
| Preflight dari dashboard (`Origin: http://192.168.10.10`) | 204 + `Access-Control-Allow-Origin: http://192.168.10.10` |
| `GET /status` dari web1 (192.168.10.21) | 403 `Tombol uji hanya bisa dipakai dari laptop lab.` |
| stop web2, lalu stop web1 | web2 200 (0,2 s); web1 409 `web2 masih mati (apache2). Nyalakan dulu supaya layanan tetap jalan.` |

### Uji klik dari dashboard (Edge headless, 1920×940, mode Detail)

| Tombol | Yang terjadi |
|---|---|
| Matikan web2 | ctrl selesai 0,5 s; 2,5 s kemudian hero kuning `Ada gangguan, layanan tetap jalan`, chip web2 merah, kejadian `web2 mati` |
| Nyalakan web2 | web2 hijau lagi 2,8 s kemudian, kejadian `web2 sehat lagi` |
| Matikan lb1 (pemegang VIP) | ctrl selesai 1,3 s; jalur "Permintaan barusan" jadi `lb2 → web1 → db1`, kejadian `VIP pindah ke lb2` |
| Nyalakan lb1 | VIP kembali ke lb1 7 s kemudian (prioritas 150 > 100) |
| Matikan db3 (database utama) | ctrl selesai 7,3 s (MySQL keluar dari grup dengan rapi); db1 jadi utama, chip db3 merah |
| Nyalakan db3 | tombol DB langsung nonaktif `Tunggu db3 selesai pulih`; aktif lagi 3,8 s kemudian setelah db3 ONLINE |
| Matikan web2 → Pulihkan semua | `Dinyalakan lagi: web2 (apache2).` dalam 0,5 s |

Linimasa mencatat klik sebelum akibatnya, misalnya `Uji: matikan db3` → `Database utama pindah ke db1` →
`db3 keluar dari cluster` → `Uji: nyalakan db3` → `db3 sedang pulih` → `db3 kembali bergabung`. Log di ctrl
(`journalctl -u uji-api`) mencatat tiap aksi, mis. `08:19:53 192.168.10.1 stop db3 -> 200 db3 dimatikan.`

### Tetap satu layar, tetap idempotent

```
SEMUA MUAT: 39 layar tanpa scroll (mode simple)    # 32 sebelumnya + tab Uji failover di 7 ukuran
SEMUA MUAT: 39 layar tanpa scroll (mode detail)
site.yml --tags app,uji run ulang : semua host changed=0
probe.py --duration 10            : 50/50 berhasil, web1=17 web2=16 web3=17
```

## Versi 1 (uji pertama)

Isi dan perilaku failover di bawah ini tetap berlaku di versi 2; yang berubah hanya tata letak dan jumlah teks.
Screenshot versi 1 sudah dihapus karena tampilannya digantikan versi 2 (masih ada di riwayat git, commit
`648f56c`).

### Isi

| Halaman | Isi | Sumber data |
|---|---|---|
| Ringkasan | Status bahasa awam (pink = normal, kuning = ada yang bermasalah, merah = terganggu), grafik laporan drone per server aplikasi (2 menit, per 5 detik), waktu respons, pembagian beban web/DB | `api/status.php` |
| Kolom kanan | Jam, kartu "Permintaan barusan" (jalur LB → web → DB pembaca), daftar semua server + status (klik untuk penjelasan) | stats HAProxy CSV + `performance_schema.replication_group_members` |
| Peta | Posisi & jejak drone (Leaflet + OpenStreetMap), kartu baterai/sinyal, tombol simulasi 3 drone | tabel `telemetry` |
| Kejadian | Linimasa perubahan (dicatat browser) + 8 laporan terbaru | selisih status tiap detik |
| Panduan | 4 komponen + analogi, perintah uji failover, link stats HAProxy | statis |

### Deploy

`site.yml --tags app,cluster`:

```
run 1: ctrl changed=1 (izin baca status cluster), web1–3 changed=2 (kode + config.php)
       [CHANGED] gcsapp boleh membaca status cluster (performance_schema.replication_group_members)
run 2: semua host changed=0
```

`php -l` lolos di web1–3. `api/status.php` menjawab dalam ±60 ms (termasuk mengambil stats dari 2 LB secara
paralel dan 6 query ke DB lewat Router port RO).

### Uji dari browser

Tombol **Luncurkan drone simulasi** diklik: 12 detik kemudian `Simulasi berjalan: 36 laporan tersimpan, 0 gagal`
(3 drone × 1 laporan/detik), linimasa mencatat `Drone ELANG-1/2/3 mulai mengirim laporan`.

Lalu tiap komponen dimatikan dari terminal; yang dibaca dari halaman (teks hero, kartu ungu, status server):

| Aksi | Tampilan dashboard |
|---|---|
| `systemctl stop apache2` di web2 | `Layanan tetap berjalan. Bermasalah: web2 mati.` · web2=Mati · grafik web2 turun ke 0, web1/web3 naik |
| `start apache2` | `Semua layanan normal.` · web2=Sehat |
| `systemctl stop keepalived` di lb1 | kartu ungu `lb2 → web2 → db2` · lb1=Siaga, lb2=Bertugas |
| `start keepalived` | kartu ungu `lb1 → web3 → db3` · lb1=Bertugas |
| `systemctl stop mysql` di db1 (simulasi browser jalan) | `Bermasalah: db1 mati.` · db1=Mati, db3=Utama · simulasi `5 gagal` lalu lanjut |
| `start mysql` | db1=Cadangan/Sehat · `Semua layanan normal.` |

Linimasa yang tercatat otomatis (urut waktu):

```
06:31:38  Dashboard terhubung. lb1 memegang VIP, database utama db1.
06:31:46  Simulasi 3 drone (ELANG-1..3) dimulai dari browser ini.
06:32:23  web2 mati. Permintaan dialihkan ke server aplikasi lain.
06:32:37  web2 sehat lagi dan kembali menerima permintaan.
06:32:49  VIP pindah dari lb1 ke lb2: penjaga cadangan mengambil alih.
06:33:05  VIP kembali ke lb1. lb2 kembali siaga.
06:33:28  Database utama pindah dari db1 ke db3 (dipilih otomatis oleh cluster).
06:33:28  db1 keluar dari cluster database. Node lain tetap melayani.
06:33:31  Laporan ELANG-1 gagal disimpan. Biasa terjadi sesaat ketika database utama berpindah.
06:33:31  Laporan drone tersimpan lagi, kali ini di db3.
06:34:40  db1 hidup lagi dan sedang menyusul data yang tertinggal.
06:34:43  db1 kembali bergabung sebagai cadangan.
```

(Jam di linimasa = saat dashboard melihat perubahan; `vagrant ssh` dari Windows sendiri butuh ±5–9 detik
sebelum perintahnya benar-benar jalan di VM.)

### Tes lama tetap lulus

`probe.py --duration 10`: 50/50 berhasil. `lb_distribution.sh`: 30/30 berhasil, pembagian 11/11/8 karena tab
dashboard yang terbuka di laptop (192.168.10.1, terlihat di `tcpdump` lb1) ikut mengirim request ke VIP tiap
detik dan ikut digilir round robin. Tutup tab dashboard saat mengukur distribusi.

## Catatan keamanan

- Semua teks dari server (`drone_id`, nama host, pesan error) dimasukkan dengan `textContent`, bukan
  `innerHTML`, karena siapa pun yang bisa mengakses VIP bisa mengirim `drone_id` sembarang.
- `api/status.php` hanya membaca. User aplikasi hanya diberi izin SELECT pada SATU tabel
  `performance_schema.replication_group_members`.
- Leaflet 1.9.4 disimpan di repo (`app/assets/vendor/leaflet`, lisensi BSD-2-Clause, integritas paket npm
  dicek dengan sha512). Dulu hanya ubin peta yang diambil dari internet; sejak Fase 13 petanya juga ada di server sendiri.
