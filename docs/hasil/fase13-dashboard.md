# Fase 13: dashboard tanpa internet, dan bebannya

Diuji 30 Desember 2026 di lab yang sama dengan Fase 12 (9 VM inti). Penjelasan sederhana dan analogi:
`docs/catatan-analisis.md`, bagian "Dashboard di lapangan (Fase 13)". Uji dashboard sebelum fase ini: `dashboard.md`.

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| Dashboard dan peta jalan tanpa internet | lulus: browser hanya boleh menghubungi lab, dan internet kesembilan VM diputus. Mencabut kabel LAN laptopnya sendiri belum dicoba |
| Semua menu muat tanpa scroll, 360×620 sampai 1920×940 | lulus: 312 tampilan (7 ukuran, 2 mode, 2 tema, dengan dan tanpa peringatan) |
| 10 tab terbuka: query database tidak naik 10 kali | lulus: naik 2,6 kali, sebelumnya 9,4 kali |
| Layanan tetap tahan gangguan setelah perubahan ini | lulus: 6 percobaan (web mati, database utama mati), 948 laporan dibuat, 0 hilang, 0 ganda |

![Peta tanpa internet, mode terang, tiga drone simulasi terbang](fase13-1-peta-terang.png)

## 1. Yang berubah

| Bagian | Isi | Berkas |
|---|---|---|
| Peta | satu berkas peta di web server sendiri, tidak lagi mengambil gambar dari internet | `scripts/peta.sh`, `app/assets/peta/` |
| Beban | jawaban status disimpan 1 detik di memori tiap web server; total laporan tidak dihitung ulang tiap detik | `app/cache.php`, `app/api/status.php`, role `webserver` |
| Tab tersembunyi | berhenti bertanya ke server | `app/assets/app.js` |
| Peringatan | baterai, sinyal, hilang kontak; batasnya diatur di role | `app/assets/app.js`, `roles/app/defaults/main.yml` |
| Unduhan jejak | GPX dan CSV penerbangan terakhir tiap drone | `app/api/jejak.php` |
| Tampilan | mode terang kontras tinggi, kontras mode gelap dinaikkan, warna grafik terbedakan bagi mata buta warna | `app/assets/app.css` |
| Penguji | beban, dan dashboard di browser sungguhan | `tests/beban_dashboard.py`, `tests/layar.mjs` |

## 2. Beban di server

Satu tab = satu pertanyaan ke `api/status.php` tiap detik lewat VIP. Yang dihitung hanya query dari akun aplikasi. Versi
lama dan baru diukur bergantian di lab yang sama, dengan 47.772 laporan di tabel dan tanpa drone yang terbang.

| | Lama, 1 tab | Lama, 10 tab | Baru, 1 tab | Baru, 10 tab |
|---|---|---|---|---|
| Query per detik | 9,8 | 92,5 | 8,1 | 21,0 |
| Kenaikan dari 1 ke 10 tab | | **9,4 kali** | | **2,6 kali** |
| Baris yang dibaca database per detik | 93.389 | 904.135 | 3.427 | 4.837 |
| CPU tiap web server | 6 % | 14–15 % | 4–5 % | 7 % |
| Balasan, nilai tengah | 76 ms | 70 ms | 42 ms | 15 ms |

- **Kenapa berhenti di sekitar 3 kali.** Tiap web server punya memorinya sendiri. Satu tab memperbarui satu memori per detik,
  dan banyak tab memperbarui ketiganya, jadi paling banyak 3 kali lipat berapa pun tab yang terbuka.
- **Baris yang dibaca turun 187 kali untuk 10 tab.** Dulu setiap jawaban membaca seluruh isi tabel dua kali: untuk jumlah
  laporan, dan untuk mencari laporan terakhir tiap drone. Beban itu membesar bersama tabelnya. Sekarang laporan terakhir
  diambil dari ujung indeks (satu lompatan per drone, `Using index for group-by`), dan seluruh tabel dihitung sekali per
  menit di tiap web server.
- **Tabel yang sangat besar.** Hitungan penuh dibatasi 1 detik. Kalau terlewati, yang tampil adalah perkiraan MySQL dengan
  tanda `±`. MySQL di lab ini menghitung ±3,3 juta laporan per detik (49.293 laporan dalam 15 ms), jadi batas itu baru
  terlewati di sekitar 3 juta laporan. Diuji dengan salinan program yang batasnya dikecilkan menjadi 1 ms: tampil 38.606
  untuk 49.047 laporan, jadi perkiraannya bisa meleset seperlima.
- **Tab tersembunyi: 0 pertanyaan** selama 5 detik pengamatan, dan langsung bertanya lagi begitu dibuka. Dengan suara
  peringatan menyala, tab tersembunyi tetap bertanya tiap ±10 detik (2 kali dalam 21 detik).

```bash
./scripts/ctrl.sh python3 /vagrant/tests/beban_dashboard.py     # ±2 menit; tutup tab dashboard dan matikan simulasi dulu
```

## 3. Peta tanpa internet

`scripts/peta.sh` mengambil potongan 10 × 10 km di sekitar posko dari data OpenStreetMap siap pakai (Protomaps), sampai
tingkat detail bangunan: 11 MB, 42 permintaan, ±20 detik. Browser menggambar sendiri peta itu dan hanya meminta bagian yang
sedang dilihat. Lokasi lain cukup `./scripts/peta.sh LINTANG BUJUR`, lalu `site.yml --tags app`.

| Uji | Hasil |
|---|---|
| Semua alamat di luar lab diblokir sejak browser dibuka | halaman tampil, peta tergambar, 18 permintaan semuanya ke lab |
| Ditambah internet kesembilan VM diputus 75 detik | peta tergambar lengkap, 17 permintaan semuanya ke lab, 30 dari 30 jawaban status benar (nilai tengah 53 ms) |
| Kabel LAN laptop dicabut | belum dicoba. Caranya: `node tests/layar.mjs luar --kabel`, lalu cabut kabelnya ±1 menit |
| Tanda versi (ETag) peta di web1, web2, web3 | sama persis; kalau berbeda, peta berhenti dimuat karena potongannya datang dari web yang berganti-ganti |

Gambar peta dari tile.openstreetmap.org tidak dipakai lagi. Selain butuh internet, server itu melarang pengambilan massal
untuk dipakai offline.

## 4. Peringatan drone

| Peringatan | Menyala | Padam |
|---|---|---|
| Baterai | di bawah 20 % | 23 % ke atas |
| Sinyal | di bawah -85 dBm | -80 dBm ke atas |
| Hilang kontak | 10 detik tidak ada laporan yang sampai | drone melapor lagi, atau ditandai "Mengerti" |

Peringatan muncul di bilah atas (dengan jumlahnya), judul tab, kalimat ringkasan, kartu drone, dan peta. Suara bisa
dinyalakan dari daftarnya.

![Dua peringatan: hilang kontak dan baterai](fase13-2-peringatan.png)

Semua batas di tabel diuji satu per satu di kedua sisinya. Keadaan drone dipalsukan di dalam browser, jadi database tidak
tersentuh. Kasus yang mudah salah:

| Keadaan | Yang seharusnya, dan yang terjadi |
|---|---|
| Database utama sedang berpindah, laporan semua drone tertahan | tidak ada drone yang dianggap hilang; dicoba juga dengan mematikan database utama sungguhan selagi tiga drone mengirim, dan ketiganya tidak dianggap hilang |
| Mayoritas database hilang, laporan ditolak walau database utama masih terlihat | tidak ada drone yang dianggap hilang (dipalsukan di browser) |
| Drone hilang ditandai "Mengerti", lalu halaman dimuat ulang | tidak diperingatkan lagi |
| Drone itu melapor, lalu hilang lagi | diperingatkan lagi |
| Drone yang hilang tidak ada lagi di daftar dari server | peringatannya tetap |
| Nama drone berisi kode HTML | tampil sebagai tulisan biasa, tidak dijalankan |

**Empat celah ditemukan saat kode ditinjau ulang**, dan keempatnya lolos dari uji pertama: daftar drone dulu dibatasi 20 (drone
ke-21 yang hilang tidak akan pernah diperingatkan), laporan susulan dengan umur tua membuat peringatan bisa menyala-padam,
drone yang keluar dari daftar tercatat "melapor lagi", dan mayoritas database yang hilang tidak dihitung sebagai gangguan
layanan (semua drone akan diperingatkan sekaligus). Sekarang server mengirim semua drone yang ada kontak dalam 10 menit
terakhir (paling banyak 100), dan yang diukur adalah kapan laporan terakhir sampai.

## 5. Unduhan jejak terbang

Klik kartu drone atau titiknya di peta, lalu pilih GPX (Google Earth, QGIS, aplikasi GPS) atau CSV (Excel). Isinya
penerbangan terakhir: mundur dari laporan terbaru sampai bertemu jeda lebih dari 10 menit, paling jauh 24 jam.

| Uji | Hasil |
|---|---|
| Jejak SCOUT-1 | GPX 3.733 titik, CSV 3.733 baris, XML-nya sah |
| Nama kosong, format lain, drone yang tidak ada | 400, 400, 404 |

Nama drone yang diawali `=`, `+`, `-`, atau `@` diberi tanda kutip di CSV, supaya Excel tidak menjalankannya sebagai rumus.

## 6. Tampilan

- **Mode terang.** 550 tulisan di semua menu diukur: kontras terendah 5,3 banding 1, dan 448 di antaranya di atas 7.
  Pedoman WCAG meminta minimal 4,5.
- **Mode gelap ikut dibetulkan.** Pengukuran yang sama menemukan beberapa jenis tulisan di bawah 4,5 (misalnya 3,3 untuk
  jumlah drone aktif). Sekarang paling rendah 4,5.
- **Warna grafik.** Di mode gelap yang lama, dua dari tiga garis berjarak warna 3,6 bagi mata yang sulit membedakan merah dan
  hijau, dan 7,1 bagi mata normal (target minimal 8 dan 15). Sekarang 11,5 dan 22,2.
- **Tetap satu layar.** Ada dua tombol baru di bilah atas. Di HP tempatnya didapat dengan menjadikan pasangan
  Sederhana/Detail satu tombol. 312 tampilan muat tanpa scroll, 38 di antaranya merapat dengan menyembunyikan keterangan.

![HP 390×720 di mode terang: sebelum terbang, sedang terbang, dan rincian satu drone](fase13-3-hp.png)

```bash
node tests/layar.mjs              # ±1,5 menit, dari laptop; hanya membaca
```

## 7. Memasangnya tanpa mengganggu layanan

APCu menyalakan ulang Apache saat dipasang. Ansible memasangnya di satu web server demi satu (`throttle: 1`), jadi selalu ada
dua web lain yang melayani. Selama pemasangan di ketiga web, 497 permintaan lewat VIP semuanya berhasil.

`site.yml` sesudahnya: `changed=0` di 9 node. `lint.sh` di ctrl: semua pemeriksaan lulus, dengan program uji yang baru ikut diperiksa.

## 8. Layanan tetap tahan gangguan

Matriks singkat dijalankan setelah semua perubahan terpasang: tiap skenario 3 kali, dengan tiga drone yang terus mengirim.
Rinciannya di `fase13-matriks.md`.

| Skenario | Permintaan baca yang gagal | Laporan dibuat | Hilang | Ganda | Laporan paling lama tertunda |
|---|---|---|---|---|---|
| web2 mati | 0 dari 337 | 207 | **0** | **0** | 0,25 s |
| Database utama mati (pengganti terpilih dalam 0,5–1,4 s) | 0 dari 1.220 | 741 | **0** | **0** | 2,84 s |

Database utama lalu dimatikan sekali lagi dengan sepuluh dashboard terbuka. Dari 950 permintaan status tidak ada yang gagal
(nilai tengah 21 ms, paling lama 128 ms), dan 246 laporan drone tetap tersimpan semua.

## 9. Batas yang jujur

- **Drone tidak mengirim tanda "mendarat".** Drone yang selesai terbang terlihat sama dengan drone yang hilang, sampai ditandai
  "Mengerti" atau 10 menit berlalu sebelum halaman dibuka. Simulasi dari dashboard dikecualikan, tetapi hanya di browser yang
  menjalankannya.
- **Peringatan butuh halaman yang terbuka.** Yang menilai adalah browser, bukan server. Kalau tidak ada yang membuka dashboard,
  tidak ada yang diperingatkan. Suara mati lagi setelah halaman dimuat ulang, karena browser mewajibkan satu klik dulu.
- **Belum diuji: tab tersembunyi lebih dari 5 menit dengan suara menyala.** Chrome dan Edge memperlambat tab seperti itu, jadi
  peringatannya bisa terlambat sampai ±1 menit. Untuk mengandalkan suaranya, biarkan dashboard terlihat di layar.
- **Belum diuji: lebih dari 20 drone sekaligus.** Batas 100 drone baru diperiksa dari kodenya, bukan dari percobaan.
- **Isi dashboard bisa tertinggal sampai 1 detik**, dan jumlah laporan sampai 1 menit setelah ada yang dihapus. Penambahan tetap
  langsung terlihat.
- **Di luar kotak 10 × 10 km petanya kosong.** Drone dan jejaknya tetap tampil. Garis putus-putus menandai batasnya.
- **Siapa pun yang bisa membuka dashboard bisa mengunduh jejak**, sama seperti melihat petanya. Dashboard belum punya login.
