# Fase 11: backup, restore, dan umur data

Diuji 30 Desember 2026 di lab yang sama dengan Fase 10 (9 VM inti, MySQL Server 8.4.13, Shell 8.4.10). Penjelasan
sederhana dan analogi: `docs/catatan-analisis.md`, bagian "Backup, restore, dan umur data (Fase 11)". Tabel lengkap
percobaan salah hapus: `fase11-matriks.md`. Cara memakainya: README, bagian "Backup dan restore".

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| Restore → jumlah baris + checksum sama dengan sumber | lulus: 35.901 laporan, SHA-256 sama di ketiga node (§2) |
| Baris yang dihapus kembali, baris yang masuk setelah `DELETE` tidak hilang | lulus, 3 dari 3 putaran: 183 laporan dihapus, 183 kembali; 636 laporan dibuat, 0 hilang, 0 ganda (§3) |
| Timer backup dan umur data tercatat jalan di journal | lulus: backup jalan sendiri 10 menit setelah ctrl menyala, disusul umur data (§5) |
| Run kedua `changed=0` | lulus: `site.yml` lengkap dua kali, run kedua `changed=0` di 9 node |
| `lint.sh` lulus | lulus di ctrl: 10 pemeriksaan `[OK]`, tanpa `[SKIP]` |

Data lama tidak berubah selama semua uji: 35.028 laporan yang sudah ada sebelum fase ini punya sidik jari (SHA-256) yang
sama persis di db1, db2, dan db3, sebelum dan sesudahnya.

## 1. Cara kerja

```
ctrl menyala ── 10 menit, lalu tiap 6 jam ──> gcs-backup.service
                                                1. periksa semua berkas binlog di semua node DB
                                                2. salin database gcs dari satu SECONDARY
                                                3. buang salinan lama (sisakan 8 terbaru + 14 harian)
                                              kalau sukses ──> gcs-umur-data.service
                                                                 hapus laporan > 30 hari, 1.000 baris per langkah
```

| Bagian | Isi | Berkas |
|---|---|---|
| Program | satu program untuk backup, umur data, uji, dan pemulihan; memakai alat resmi MySQL (`mysqlsh`, `mysqlbinlog`) | `roles/backup/files/gcs_backup.py` |
| Jadwal | systemd timer di ctrl; backup yang gagal diulang tiap 2 menit, paling banyak 20 kali per jam | `roles/backup/templates/` |
| Perintah | `backup.yml` (sekarang juga), `restore.yml` (daftar, uji, pratinjau, kembalikan) | `ansible/playbooks/` |
| Peringatan | backup terakhir, binlog rusak, jadwal mati, atau backup gagal | `playbooks/status.yml` |
| Tabel | indeks `created_at`, supaya mencari laporan lama tidak membaca seluruh tabel | `innodb_cluster/files/app_schema.js` |
| Isi ulang node | node yang masih ONLINE bisa diisi ulang: `db_recover_reclone_online=true` | `innodb_cluster/files/members.js` |

Dua akun DB baru, keduanya hanya berlaku dari ctrl. Haknya diuji satu per satu, semua yang seharusnya ditolak memang
ditolak:

| Akun | Boleh | Ditolak (diuji) |
|---|---|---|
| `gcsbackup` | membaca database `gcs` dan binlog | tambah, ubah, hapus baris; hapus tabel; baca hash password; ubah setelan server |
| `gcsumur` | membaca dan menghapus baris `gcs.telemetry` | tambah, ubah baris; hapus tabel; baca status cluster |

Dua hal berbeda dari rencana awal di ROADMAP:

- **Yang disalin database `gcs`, bukan seluruh instance** (`util dump-schemas`, bukan `dumpInstance`). Akun dan metadata
  cluster dibuat ulang oleh Ansible, jadi tidak perlu ikut. Akun backup juga jadi tidak perlu membaca hash password.
- **Umur data tidak punya timer sendiri.** Ia dijalankan systemd setelah backup sukses, jadi laporan lama tidak pernah
  dihapus sebelum tersalin.

## 2. Backup bisa dibuka dan isinya sama

`restore.yml -e uji=true` memuat backup terakhir ke schema terpisah, lalu membandingkannya dengan tabel asli di setiap
node:

```
[OK] backup 20261230-141621 dibuka di gcs_pulih dalam 4.6 s:
     35.901 baris, SHA-256 743c7cabc18a9669...,
     sama persis dengan gcs.telemetry di db1, db2, db3
```

**Pencocokan bawaan mysqlsh tidak dipakai, karena bisa meloloskan data yang salah.** `util load-dump --checksum=true`
dengan nama schema lain gagal (`Unable to find schema gcs whose existence is being checked`). Kalau nama schema di berkas
checksum-nya disesuaikan, perintahnya sukses, tetapi tetap sukses juga saat checksum-nya sengaja dibuat salah. Program ini
menghitung ulang checksum schema hasil muatan dan membandingkannya sendiri. Dibuktikan dengan data yang sengaja dirusak:

| Isi setelah dimuat | Hasil |
|---|---|
| tidak diubah | diterima |
| satu nilai baterai diubah | ditolak |
| satu baris dihapus | ditolak |

## 3. Salah hapus, dipulihkan selagi drone mengirim

Tiga drone mengirim tiap 1 detik. Semua laporan yang masuk 20 detik terakhir dihapus di primary (langsung hilang juga
di dua node lain), drone terus mengirim, lalu `restore.yml -e sebelum=terakhir -e terapkan=true`.

| Putaran | Dihapus | Dikembalikan | Lama `restore.yml` | Laporan dibuat selama uji | Hilang | Ganda |
|---|---|---|---|---|---|---|
| 1 | 63 | 63 | 25,7 s | 183 | 0 | 0 |
| 2 | 60 | 60 | 35,6 s | 213 | 0 | 0 |
| 3 | 60 | 60 | 43,8 s | 240 | 0 | 0 |

Layanan tidak terganggu: 0 dari 1.047 request baca dan 0 dari 636 percobaan tulis gagal.
Isi tabel dan GTID ketiga node sama setelah tiap putaran.

**Lama pemulihan bergantung pada jumlah laporan sejak backup terakhir.** Ketiga putaran memakai backup yang sama, jadi
yang diputar ulang makin banyak: 78, 261, lalu 474 laporan. Setiap laporan adalah satu transaksi dan diputar sendiri:
39–54 ms per laporan selagi drone mengirim, 24 ms saat lab tenang (penghapusan putaran 3 disusun ulang dua kali dalam mode
pratinjau, 26,0 dan 26,9 s). Sisanya ±21 s dan tidak bergantung pada jumlah laporan: Ansible, mencari penghapusan di
rekaman 24 jam terakhir, dan memuat backup. Akibatnya untuk backup yang sudah lama ada di §7.

### Keadaan yang lebih sulit

Diuji di database tiruan berisi 3.000 laporan (`gcs_coba`), supaya tabel asli tidak dipertaruhkan. Setelah tiap
pemulihan, semua laporan dicocokkan satu per satu.

| Kejadian | Hasil |
|---|---|
| `TRUNCATE`, laporan baru sudah memakai `id` lama, satu laporan lama dikirim ulang drone | 3.099 laporan kembali, 0 hilang, 0 ganda; 41 di antaranya mendapat `id` baru |
| Pemulihan yang sama diulang | tidak ada yang berubah |
| `TRUNCATE` dipulihkan selagi laporan baru terus masuk tiap 20 ms | 3.800 laporan kembali, semua laporan baru tetap ada, 0 ganda |
| Ada `TRUNCATE` di antara backup dan `DELETE` yang mau dipulihkan | hanya baris yang dihapus `DELETE` yang kembali |
| Susunan kolom berubah sejak backup | ditolak, tabel tidak berubah |
| Tabelnya hilang (`DROP`) | ditolak dengan petunjuk; setelah tabel dibuat lagi, isinya kembali |
| Ketiga node DB dibangun ulang, binlog ikut hilang (ditiru dengan tabel baru yang kosong) | semua isi backup kembali (`-e backup=terakhir`) |
| Program dihentikan di tengah pemulihan | schema, akun, dan berkas sementaranya tetap dibereskan |
| Akun pemutar binlog mencoba membaca, menghapus, atau menulis ke database aplikasi | ditolak MySQL |

Uji ini menemukan empat cacat di versi pertama program, semuanya sudah diperbaiki:

1. Laporan lama tanpa `msg_id` yang mendapat `id` baru tidak dikenali lagi, jadi pemulihan yang diulang mencatatnya dua
   kali. Tiga perempat isi tabel asli tidak punya `msg_id` (dibuat sebelum Fase 10).
2. Setelah `TRUNCATE`, laporan yang sedang masuk terus mengambil `id` milik laporan lama, dan pengembaliannya gagal dengan
   `Duplicate entry`. Sekarang `id` berikutnya dilompatkan dulu melewati semua `id` lama.
3. `TRUNCATE` di tengah rekaman membuat pemutaran binlog gagal. Sekarang pemutaran dimulai sesudahnya dengan tabel kosong.
4. Daftar penghapusan dibaca dari SECONDARY pertama. Node yang baru diisi ulang hanya punya binlog sejak saat itu, jadi
   penghapusan sebelumnya tidak akan terlihat. Sekarang dipilih node dengan binlog terpanjang.

## 4. Kalau backup terganggu

| Kejadian | Hasil |
|---|---|
| `mysqld` di node sumber (db2) di-`kill -9` saat dump baru tersambung | salinan setengah jadi dibuang; 2 s kemudian backup jadi dari db3 |
| `mysqld` di node sumber di-`kill -9` setelah isi tabel terkirim | backup tetap jadi. Isi tabel (±3 MB) sudah ada di memori ctrl; dibuktikan utuh dengan `uji` |
| Backup dan umur data dijalankan bersamaan | yang kedua menunggu yang pertama selesai |
| 64 byte di tengah satu binlog lama (91 MB) di db3 ditimpa data acak | terdeteksi (`Event crc check failed`), backup diambil dari db2, `status.yml` menampilkan peringatan |

Node dengan binlog rusak itu diisi ulang dari node lain selagi tiga drone mengirim:

```
db-recover.yml -e db_recover_reclone=db3 -e db_recover_reclone_online=true     55 s
270 laporan dibuat selama itu: 270 tersimpan di ketiga node, 0 hilang, 0 ganda, tertunda paling lama 0,5 s
```

Playbook menolak mengisi ulang PRIMARY, dan menolak kalau node lain yang ONLINE kurang dari dua. Penolakan PRIMARY sudah
diuji: `[FATAL]`, tidak ada yang berubah.

## 5. Jadwal dan umur data

**Jadwal.** Lab dimatikan, lalu dinyalakan lagi dengan `start.sh`. Setelah itu tidak ada perintah yang dijalankan sampai
jadwalnya tiba. ctrl menyala 14:06:04. Journal di ctrl (`journalctl -b -u gcs-backup.timer -u gcs-backup -u gcs-umur-data`,
baris rutin systemd dibuang):

```
14:06:15  Started gcs-backup.timer - Jadwal backup database GCS.
14:16:06  Starting gcs-backup.service - Backup database GCS (periksa binlog, dump dari SECONDARY)...
14:16:21  [INFO] binlog utuh: db1, db2, db3 (15 s)
14:16:22  [CHANGED] backup 20261230-141621 dari db2: 35.901 baris, 0.8 MB, 1.1 s
14:16:22  [INFO] salinan lama 20261230-112209 dibuang
14:16:22  gcs-backup.service: Triggering OnSuccess= dependencies.
14:16:22  Starting gcs-umur-data.service - Batas umur data telemetry (30 hari)...
14:16:23  [OK] 0 laporan dihapus karena lebih tua dari 30 hari (dibuat sebelum 2026-11-30 14:16:23)
```

Backup ini juga yang pertama setelah db3 diisi ulang (§4). Peringatan binlog rusak di `status.yml` hilang dengan
sendirinya, karena rekaman ketiga node sudah utuh lagi.

**Umur data.** 2.500 laporan uji berumur lebih dari 30 hari dan 5 laporan yang kurang 1–5 jam dari 30 hari dimasukkan ke
tabel asli. Setelah `gcs-umur-data` jalan: 0 laporan tua tersisa, kelima laporan muda tetap ada, dan semua laporan lain
sama persis di ketiga node. Penghapusannya terbagi tiga langkah (1.000 + 1.000 + 500).

Penghapusan rutin ini ditandai `[RUTIN]` di daftar `restore.yml`, tidak pernah terpilih oleh `sebelum=terakhir`, dan
laporan yang sudah kedaluwarsa tidak dihidupkan lagi walau GTID-nya diminta.

## 6. Temuan: binlog tumbuh ±32 MB per jam walau lab diam

Tiap ±7 s setiap MySQL Router menulis tanda hadir ke tabel metadata cluster. Satu tulisan memakan ±16 KB di binlog,
karena seluruh isi barisnya ikut dicatat. Dengan tiga Router, binlog tiap node DB bertambah ±32 MB per jam lab menyala,
dan MySQL menyimpannya 30 hari.

| Dampak | Ukuran sekarang |
|---|---|
| Disk VM, dan karena itu drive E: laptop | ±100 MB per jam untuk tiga node |
| Pemeriksaan binlog sebelum backup | 24–31 s untuk ±770 MB, 15 s untuk ±280 MB (tiga node digabung) |

Ini sudah terjadi sebelum Fase 11 dan belum diubah. Jarak antar tanda hadir tidak bisa diatur langsung: setelan
`stats_updates_frequency` milik Router ditujukan untuk ClusterSet, dan menurut catatan rilisnya cluster tunggal seperti
lab ini tetap menulis tiap sepuluh putaran penyegaran peta
([MySQL Router 8.0.31](https://dev.mysql.com/doc/relnotes/mysql-router/8.0/en/news-8-0-31.html)). Yang bisa dicoba adalah
mengecilkan tiap tulisannya (`binlog_row_image=MINIMAL`, hanya kolom yang berubah yang dicatat). Ini diusulkan untuk
Fase 12, dengan syarat pemulihan salah hapus diuji ulang, karena pemulihan memutar binlog yang sama.

> **Koreksi dari Fase 12.** Jarak itu ternyata bisa diatur di cluster tunggal dengan Router 8.4. Sekarang 300 s, dan
> binlog saat lab diam tinggal 0,5 MB per jam (`fase12-keamanan.md`, bagian 5). `binlog_row_image` tidak diubah.

## 7. Batasan

- Backup ada di VM ctrl, artinya di disk laptop yang sama dengan database. Ia melindungi dari salah hapus dan node DB yang
  rusak, bukan dari laptop yang rusak atau hilang.
- Kalau ketiga node DB hilang sekaligus, laporan sesudah backup terakhir (paling lama 6 jam) ikut hilang. Ini diuji dengan
  tabel kosong di database tiruan, bukan dengan menghancurkan ketiga VM.
- Pemulihan melambat kalau laporan sejak backup terakhir banyak. Tiga drone yang mengirim terus selama 6 jam menghasilkan
  64.800 laporan; dengan 24–54 ms per laporan, memutarnya ulang diperkirakan makan setengah sampai satu jam (hitungan,
  belum diuji). Layanan tetap jalan selama itu. Dipercepat di Fase 12 dengan menyimpan banyak laporan sekaligus per commit
  (`fase12-keamanan.md`, bagian 6).
- Yang dikembalikan hanya baris yang dihapus. Baris yang isinya diubah (`UPDATE`) tidak dikembalikan otomatis.
- Pemulihan sampai sesaat sebelum satu transaksi butuh binlog sejak backup-nya. MySQL menyimpan binlog 30 hari; backup
  yang lebih tua hanya bisa dikembalikan apa adanya.
- Backup yang dijalankan manual ikut dihitung di "8 terbaru".
