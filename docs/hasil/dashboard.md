# Dashboard "Pusat Kendali GCS": bukti uji

Tanggal: 2026-12-15 WIB · halaman `http://192.168.10.10` (lewat VIP). Diuji dengan Edge headless yang
dikendalikan lewat DevTools Protocol (klik tombol, baca teks di halaman, ambil screenshot), sambil komponen
lab dimatikan dan dinyalakan dari terminal.

## Isi

| Halaman | Isi | Sumber data |
|---|---|---|
| Ringkasan | Status bahasa awam (pink = normal, kuning = ada yang bermasalah, merah = terganggu), grafik laporan drone per server aplikasi (2 menit, per 5 detik), waktu respons, pembagian beban web/DB | `api/status.php` |
| Kolom kanan | Jam, kartu "Permintaan barusan" (jalur LB → web → DB pembaca), daftar semua server + status (klik untuk penjelasan) | stats HAProxy CSV + `performance_schema.replication_group_members` |
| Peta | Posisi & jejak drone (Leaflet + OpenStreetMap), kartu baterai/sinyal, tombol simulasi 3 drone | tabel `telemetry` |
| Kejadian | Linimasa perubahan (dicatat browser) + 8 laporan terbaru | selisih status tiap detik |
| Panduan | 4 komponen + analogi, perintah uji failover, link stats HAProxy | statis |

Gambar: `dashboard-1-ringkasan.png` (normal), `dashboard-2-db1-mati.png` (saat database utama mati),
`dashboard-3-kejadian.png` (linimasa setelah semua uji), `dashboard-4-peta.png`, `dashboard-5-panduan.png`.

## Deploy

`site.yml --tags app,cluster`:

```
run 1: ctrl changed=1 (izin baca status cluster), web1–3 changed=2 (kode + config.php)
       [CHANGED] gcsapp boleh membaca status cluster (performance_schema.replication_group_members)
run 2: semua host changed=0
```

`php -l` lolos di web1–3. `api/status.php` menjawab dalam ±60 ms (termasuk mengambil stats dari 2 LB secara
paralel dan 6 query ke DB lewat Router port RO).

## Uji dari browser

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

## Tes lama tetap lulus

`probe.py --duration 10`: 50/50 berhasil. `lb_distribution.sh`: 30/30 berhasil, pembagian 11/11/8 karena tab
dashboard yang terbuka di laptop (192.168.10.1, terlihat di `tcpdump` lb1) ikut mengirim request ke VIP tiap
detik dan ikut digilir round robin. Tutup tab dashboard saat mengukur distribusi.

## Catatan keamanan

- Semua teks dari server (`drone_id`, nama host, pesan error) dimasukkan dengan `textContent`, bukan
  `innerHTML`, karena siapa pun yang bisa mengakses VIP bisa mengirim `drone_id` sembarang.
- `api/status.php` hanya membaca. User aplikasi hanya diberi izin SELECT pada SATU tabel
  `performance_schema.replication_group_members`.
- Leaflet 1.9.4 disimpan di repo (`app/assets/vendor/leaflet`, lisensi BSD-2-Clause, integritas paket npm
  dicek dengan sha512). Hanya ubin peta yang diambil dari internet (OpenStreetMap).
