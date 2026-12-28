# Fase 10: tulis tanpa kehilangan data + partisi database

Diuji 28 Desember 2026 di lab yang sama dengan Fase 9 (9 VM inti, MySQL Server 8.4.13, Router/Shell 8.4.10). Penjelasan
sederhana dan analogi: `docs/catatan-analisis.md`, bagian "Tulis tanpa kehilangan data + partisi DB (Fase 10)". Tabel
lengkap semua percobaan: `fase10-matriks.md`.

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| `matriks.py --only db-primary,gabungan` 3×: semua `msg_id` ada tepat 1× di DB | lulus: 1.482 laporan, 0 hilang, 0 ganda, di ketiga node DB (§2) |
| Partisi: node terisolasi tidak menerima tulis, mayoritas lanjut, `gtid_executed` sama setelah pulih | lulus: 54 tulis langsung dicoba di node itu, 0 diterima; isi tabel dan GTID ketiga node sama di 3 dari 3 putaran (§3) |
| Data lama utuh setelah perubahan tabel; run kedua `changed=0` | lulus: 26.505 baris lama sama persis di tiga node; `site.yml` dua run penuh berturut-turut `changed=0` di 9 host (§6) |
| `db-recover.yml` memulihkan quorum tanpa langkah manual; dua VM DB dijeda → `start.sh` `[SIAP]` | lulus: ketiga node ONLINE lagi dalam 147–156 s di 3 dari 3 putaran; setelah dua VM DB dijeda, `start.sh` `[SIAP]` dalam 102 s, 780 laporan, 0 hilang, 0 ganda (§4) |
| `lint.sh` lulus | lulus: semua pemeriksaan `[OK]` di ctrl, tanpa `[SKIP]` |

Semua percobaan digabung: **4.842 laporan dibuat, 0 hilang, 0 ganda** (12 percobaan dengan setelan akhir, 6 dengan batas
waktu Router bawaan sebagai pembanding).

## 1. Yang diubah

| Bagian | Perubahan | Berkas |
|---|---|---|
| Tabel | `msg_id` (UUID dari pengirim, `UNIQUE`) dan `reported_at` (saat laporan dibuat) | `innodb_cluster/files/app_schema.js` |
| API | kirim ulang dengan `msg_id` sama tidak menambah baris; mencoba lagi tiap 0,3 s selama 1,5 s saat primary berpindah; koordinat mustahil ditolak; pesan asli MySQL hanya di log | `app/api/telemetry.php`, `app/db.php` |
| Drone | laporan masuk antrean dulu, baru dihapus setelah dijawab "tersimpan" | `tests/drone_sim.py`, `app/assets/app.js` |
| Router | batas waktu menunggu node DB: sambung 5 → 1 s, jawaban 30 → 2 s | role `mysql_router` |
| Pemulihan | `db-recover.yml` membongkar grup yang membeku, kalau aman | `innodb_cluster/tasks/quorum.yml` |
| Pengukur | nomor semua laporan dicocokkan dengan isi tabel di ketiga node; dua skenario baru | `tests/matriks.py` |

**Cara membaca angka.** "Percobaan gagal" di bawah = kiriman yang tidak dijawab "tersimpan". Laporannya tetap di antrean
drone dan dikirim lagi. Sebelum Fase 10, percobaan yang gagal tidak pernah dikirim ulang.

## 2. Primary mati

`systemctl stop mysql` di primary, 3 drone mengirim tiap 1 detik.

| 3 putaran per kolom | Router bawaan (5 / 30 s) | Router baru (1 / 2 s) |
|---|---|---|
| Laporan dibuat | 747 | 738 |
| **Hilang / ganda** | **0 / 0** | **0 / 0** |
| Percobaan kirim yang gagal | 12 | 10 |
| Laporan yang paling lama tertahan | 3,46 / 3,47 / 3,59 s | 2,84 / 3,42 / 1,69 s |

Kalau Keepalived lb1 dimatikan bersamaan dengan primary (skenario `gabungan`, 3 putaran): 744 laporan dibuat, 0 hilang,
0 ganda, 9 percobaan gagal, tertahan paling lama 2,1–2,8 s.

- **Kenapa nomor unik diperlukan.** Di 18 percobaan, 14 kiriman ulang dijawab "sudah tersimpan": laporannya sempat
  masuk, hanya balasannya yang tidak sampai. Tanpa `msg_id`, semuanya menjadi data ganda.
- **Kenapa masih ada percobaan yang gagal padahal primary baru siap dalam ±1 s.** MySQL yang sedang dimatikan masih
  menerima sambungan tetapi tidak menyapa lagi, dan Router menunggunya sebelum bertanya ke node lain. Batas sambungan 1 s
  memendekkannya sedikit: laporan yang paling lama tertahan 3,5 s sebelumnya, sekarang 1,7–3,4 s.
- **Pemilihan primary tidak melambat.** Matriks mencatat rata-rata 1,04 s, sedangkan Fase 9 0,64 s. Log MySQL
  menunjukkan waktu pemilihannya memang acak: 0,11–0,88 s di Fase 9 (6 kejadian) dan 0,21–1,07 s di Fase 10 (9 kejadian).
  Angka matriks sedikit lebih besar karena dibaca lewat halaman status tiap ±0,3 s.

## 3. Primary terputus dari dua node lain (partisi)

Semua lalu lintas antara primary dan dua node DB lain dibuang dengan nftables. Web, ctrl, dan SSH tetap bisa
menghubunginya, seperti kabel antar-rak yang putus. Selama itu node tersebut terus dicoba ditulisi langsung.

| 3 putaran per kolom | Router bawaan (5 / 30 s) | Router baru (1 / 2 s) |
|---|---|---|
| Laporan dibuat | 414 | 423 |
| **Hilang / ganda** | **0 / 0** | **0 / 0** |
| Tulis langsung di node yang terputus | 54 dicoba, **0 diterima** | 54 dicoba, **0 diterima** |
| Isi tabel dan GTID ketiga node setelah pulih | sama, 3 dari 3 | sama, 3 dari 3 |
| Primary baru | 22,14 / 21,89 / 21,69 s | 22,10 / 22,35 / 22,04 s |
| Laporan yang paling lama tertahan | 32,7 / 31,7 / 33,0 s | **21,7 / 22,3 / 22,2 s** |
| Percobaan gagal setelah jaringan tersambung | 6 / 3 / 7 | 0 / 0 / 0 |

Urutannya:

| Detik | Kejadian |
|---|---|
| 0 | jaringan primary ke dua node lain diputus; sejak ini semua tulis di primary itu tertahan |
| ±5 | node saling melihat `UNREACHABLE` |
| ±22 | dua node lain mengeluarkannya dan memilih primary baru |
| ±27 | jaringan disambung lagi; node lama masuk sebagai SECONDARY ±8 s kemudian, tanpa perintah |

22 s itu terdiri dari 5 s deteksi, 5 s masa tunggu (`group_replication_member_expel_timeout`), dan jeda sampai
pemeriksaan berikutnya. Tidak dipendekkan: jaringan VM di laptop ini kadang tersendat beberapa detik, dan node yang sehat
tidak boleh ikut dikeluarkan.

### Cacat yang ditemukan: Router tetap mengirim ke node yang terputus

Dengan batas waktu bawaan, primary baru sudah ada di detik 22, tetapi sebagian web tetap menulis ke primary lama sampai
jaringannya tersambung lagi. Buktinya di node yang terputus: ketiga sesi MySQL Router tertahan lebih dari 20 detik.

```
Router web1/web2/web3   COMMIT   "waiting for handler commit"
```

Router memperbarui petanya tiap 0,5 s, dan tiap ±5 s juga menulis tanda hadirnya (`last_check_in`) ke primary. Di node
yang terputus tulisan itu tidak pernah selesai. Bootstrap mengisi `read_timeout=30`, jadi Router menunggu 30 s sambil
memakai peta lama. Dengan 2 s, Router segera bertanya ke node lain.

Hasilnya terlihat di dua baris terakhir tabel di atas: dengan batas baru, semua laporan yang tertahan sudah masuk
sebelum jaringannya tersambung lagi. Angka bawaan (32–33 s) dibatasi ujinya, karena jaringan selalu disambung lagi di
detik ±27.

## 4. Quorum hilang

Skenario `db-quorum` sengaja dibuat tidak bisa sembuh sendiri: jaringan antar ketiga node DB diputus, satu MySQL
di-`kill -9`, satu lagi dibekukan, lalu jaringan disambung lagi. Pemulihannya sepenuhnya oleh
`playbooks/db-recover.yml`.

| Putaran | Quorum hilang | Ketiga node ONLINE lagi | Laporan dibuat | Hilang / ganda | Paling lama tertahan |
|---|---|---|---|---|---|
| 1 | 6,1 s | 147 s | 579 | **0 / 0** | 126 s |
| 2 | 6,0 s | 151 s | 591 | **0 / 0** | 123 s |
| 3 | 6,1 s | 156 s | 606 | **0 / 0** | 126 s |

Playbook hanya bertindak kalau **semua** node DB terjangkau dan **tidak satu pun** masih punya mayoritas. Kalau ada node
yang tidak terjangkau, node itu mungkin masih melayani tulis, jadi playbook berhenti tanpa mengubah apa pun.

| Uji | Hasil |
|---|---|
| Cluster sehat | `changed=0` |
| Dua VM DB masih dijeda | berhenti dengan `[FATAL] quorum hilang` yang menyebut kedua node itu; `changed=0` |
| Kedua VM dilanjutkan lewat `start.sh` | `[SIAP]` dalam 102 s; 780 laporan dibuat selama uji, 0 hilang, 0 ganda, tertahan paling lama 85 s |

Baris terakhir di luar dugaan: grupnya sembuh sendiri. Selama dua dari tiga node dijeda tidak ada yang punya mayoritas
untuk mengeluarkan siapa pun, jadi keanggotaannya tetap utuh dan grup berjalan lagi begitu kedua VM dilanjutkan.

## 5. API telemetry dan dashboard

| Kode | Arti | Yang dilakukan drone |
|---|---|---|
| 201 | tersimpan | hapus dari antrean |
| 200 | nomor ini sudah tersimpan sebelumnya | hapus dari antrean |
| 400 / 422 | isi laporan salah (13 contoh diuji: lintang 91, baterai 101, UUID salah, teks di kolom angka, dll.) | buang; dikirim ulang pun tetap ditolak |
| 503 atau tidak dijawab | database sedang tidak bisa dipakai | simpan, kirim lagi dengan nomor yang sama |

Pengirim lama tanpa `msg_id` tetap diterima. Laporan yang sama dikirim ke web1, web2, dan web3 dijawab 200 dengan `id`
yang sama. Drone mengirim umur laporan (`age_s`), bukan jam, karena jam drone bisa salah.

Simulasi di dashboard memakai aturan yang sama. Saat primary dimatikan di tengah simulasi, 12 laporan menunggu, lalu
semua 138 laporan tersimpan. Semua menu tetap muat satu layar tanpa scroll (7 ukuran layar, 360×620 sampai 1920×940,
mode Sederhana dan Detail).

## 6. Data lama

Tabel dicadangkan dulu, lalu diubah saat cluster melayani. Sidik jari (SHA-256) dari 26.505 baris lama sama persis di
db1, db2, dan db3, sebelum dan sesudah perubahan, juga setelah semua pengukuran di atas. Baris lama mendapat `msg_id`
kosong.

Lab baru dan lab lama melewati perubahan yang sama. Diuji dengan database kosong: tabel yang dibuat dari nol sama persis
dengan tabel hasil perubahan (`SHOW CREATE TABLE`).

Opsi cluster `consistency = BEFORE_ON_PRIMARY_FAILOVER` juga dijaga role. Diuji dengan mengubahnya di db2: run berikutnya
mengembalikannya (`[CHANGED]`), run setelahnya `[OK]`.

## 7. Batasan

- Antrean drone ada di memori, paling banyak 600 laporan per drone (10 menit; di dashboard 300). Kalau program drone
  berhenti sebelum antreannya terkirim, isinya hilang. Ini terjadi sekali saat uji coba: simulator selesai ketika
  database masih membeku.
- Selama primary terputus, tulis berhenti ±22 s. Laporannya tidak hilang, tetapi baru terlihat di dashboard setelahnya.
- Pemulihan quorum butuh ±2,5 menit, sebagian besar menunggu MySQL membatalkan tulis yang tertahan (±80 s).
- Kalau satu node DB hilang untuk selamanya bersamaan dengan hilangnya quorum, operator harus memilih sendiri node yang
  dipercaya (README, "Kalau ada masalah").
- Angka tulis tidak bisa dibandingkan mentah dengan Fase 7 dan 9: simulator sekarang mengirim ketiga drone bersamaan dan
  mengirim ulang yang gagal.
