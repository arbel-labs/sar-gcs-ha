# Matriks skenario uji: fase10

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase10`. Data mentah: `fase10/`.

Tanggal: 2026-12-28. Angka waktu = rata-rata (min–maks) dari semua putaran; "gagal" = jumlah dari semua
putaran. Selama tiap percobaan, dua pengukur berjalan dari ctrl lewat VIP seperti client sungguhan:

- **baca**: `tests/probe.py`, 1 request tiap 0,2 s (timeout 1 s) ke halaman yang tidak menyentuh database, jadi yang
  diukur jalur VIP → HAProxy → web;
- **tulis**: `tests/drone_sim.py`, 3 drone mengirim laporan tiap 1 s (timeout 2 s) sampai ke primary database.

"Gangguan" = jumlah detik dari request gagal pertama sampai request berhasil berikutnya. "Client pindah/kembali" =
dilihat client lewat VIP (dicek tiap ±0,3 s, sama seperti Fase 7). "lb1 melepas VIP" dan "lb1/lb2 MASTER" = waktu
persis dari journal Keepalived; jam semua node mengikuti ctrl (selisih 1–2 ms).

## Saat rusak

Waktu dihitung sejak komponen dirusak.

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| Primary DB mati | 3× | primary baru 1,04 (0,91–1,25) · mysqld berhenti 58,98 (58,13–60,69) | 0 / 998 | 0,00 (0,00–0,00) | 10 / 622 |
| Primary DB terputus dari dua node DB lain | 3× | primary baru 22,16 (22,04–22,35) | 0 / 483 | 0,00 (0,00–0,00) | 134 / 437 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | quorum hilang 6,08 (5,99–6,13) | 0 / 306 | 0,00 (0,00–0,00) | 90 / 135 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client pindah ke lb2 1,91 (1,90–1,92) · primary baru 1,91 (1,90–1,92) · lb2 MASTER 0,69 (0,67–0,70) · mysqld berhenti 58,46 (58,25–58,61) | 3 / 980 | 1,00 (1,00–1,00) | 6 / 615 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| Primary DB mati | 3× | DB ONLINE lagi 10,02 (8,35–10,95) | 0 / 224 | 0,00 (0,00–0,00) | 0 / 126 |
| Primary DB terputus dari dua node DB lain | 3× | DB ONLINE lagi 8,86 (8,60–9,25) | 0 / 212 | 0,00 (0,00–0,00) | 0 / 120 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | semua DB ONLINE lagi lewat db-recover.yml 151,21 (146,59–156,18) | 0 / 2631 | 0,00 (0,00–0,00) | 697 / 2428 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client kembali ke lb1 3,74 (3,66–3,90) · DB ONLINE lagi 10,97 (10,63–11,52) · lb1 MASTER lagi 3,50 (3,49–3,51) | 1 / 238 | 0,07 (0,00–0,21) | 3 / 138 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| Primary DB mati | 3× | 738 | **0** | **0** | 10 | 3 | 2,65 (1,69–3,42) | sama di 3 dari 3 putaran |
| Primary DB terputus dari dua node DB lain | 3× | 423 | **0** | **0** | 134 | 0 | 22,04 (21,66–22,25) | sama di 3 dari 3 putaran |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | 1776 | **0** | **0** | 787 | 6 | 125,00 (122,80–126,46) | sama di 3 dari 3 putaran |
| Keepalived lb1 + primary DB mati bersamaan | 3× | 744 | **0** | **0** | 9 | 3 | 2,49 (2,08–2,78) | sama di 3 dari 3 putaran |

Selama primary terpotong dari dua node lain, node itu terus dicoba ditulisi langsung (bukan lewat VIP):

| Putaran | Node | Anggota ONLINE yang dilihatnya | Tulis langsung dicoba | Diterima | Baris tersisa setelah pulih |
|---|---|---|---|---|---|
| 1 | db3 | 1 dari 3 | 18 | **0** | 0 |
| 2 | db1 | 1 dari 3 | 18 | **0** | 0 |
| 3 | db3 | 1 dari 3 | 18 | **0** | 0 |

## Config lama → config baru

Diukur di lab dan hari yang sama, sebelum dan sesudah config diubah. Data mentah config lama: `fase10/sebelum/`.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) | Laporan paling lama tertunda (s) |
|---|---|---|---|---|---|---|---|---|---|
| Primary DB mati | 3× → 3× | 0,95 (0,60–1,31) → 1,04 (0,91–1,25) | 0 / 1000 → 0 / 998 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,52 (8,68–12,07) → 10,02 (8,35–10,95) | 0 / 231 → 0 / 224 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 12 / 759 → 10 / 748 | 3,51 (3,46–3,59) → 2,65 (1,69–3,42) |
| Primary DB terputus dari dua node DB lain | 3× → 3× | 21,91 (21,69–22,14) → 22,16 (22,04–22,35) | 0 / 477 → 0 / 483 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8,48 (8,41–8,59) → 8,86 (8,60–9,25) | 0 / 205 → 0 / 212 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 137 / 551 → 134 / 557 | 32,44 (31,67–32,95) → 22,04 (21,66–22,25) |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 1,04 (0,91–1,25) | 0 / 997 → 0 / 998 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 10,02 (8,35–10,95) | 0 / 234 → 0 / 224 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 10 / 748 |
| Keepalived lb1 + primary DB mati bersamaan | 3× → 3× | 1,42 (1,19–1,88) → 1,91 (1,90–1,92) | 2 / 990 → 3 / 980 | 0,67 (0,00–1,00) → 1,00 (1,00–1,00) | 3,84 (3,60–4,17) → 3,74 (3,66–3,90) | 0 / 266 → 1 / 238 | 0,00 (0,00–0,00) → 0,07 (0,00–0,21) | 7 / 741 → 9 / 753 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| db-primary | 1 | 14:49:22 | systemctl stop mysql di db1 (primary) | primary baru 0,97, mysqld berhenti 58,13, DB ONLINE lagi 10,95 | 0/328 (0,00 s) | 0/79 (0,00 s) | 3/204 | 0/45 |
| db-partisi | 1 | 14:50:45 | jaringan db3 (primary) ke dua node DB lain diputus | primary baru 22,10, DB ONLINE lagi 9,25 | 0/161 (0,00 s) | 0/73 (0,00 s) | 45/144 | 0/42 |
| db-quorum | 1 | 14:51:34 | jaringan antar node DB diputus, MySQL db2 di-kill -9, MySQL db3 dibekukan; lalu db-recover.yml | quorum hilang 6,13, semua DB ONLINE lagi lewat db-recover.yml 146,59 | 0/102 (0,00 s) | 0/854 (0,00 s) | 24/39 | 240/804 |
| gabungan | 1 | 14:54:48 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | client pindah ke lb2 1,90, primary baru 1,90, mysqld berhenti 58,25, client kembali ke lb1 3,90, DB ONLINE lagi 10,63, lb2 MASTER 0,67, lb1 MASTER lagi 3,51 | 1/325 (1,00 s) | 0/78 (0,00 s) | 3/204 | 0/45 |
| db-primary | 2 | 14:56:11 | systemctl stop mysql di db3 (primary) | primary baru 1,25, mysqld berhenti 60,69, DB ONLINE lagi 8,35 | 0/341 (0,00 s) | 0/67 (0,00 s) | 4/214 | 0/36 |
| db-partisi | 2 | 14:57:34 | jaringan db1 (primary) ke dua node DB lain diputus | primary baru 22,35, DB ONLINE lagi 8,73 | 0/162 (0,00 s) | 0/70 (0,00 s) | 43/145 | 0/39 |
| db-quorum | 2 | 14:58:22 | jaringan antar node DB diputus, MySQL db1 di-kill -9, MySQL db2 dibekukan; lalu db-recover.yml | quorum hilang 5,99, semua DB ONLINE lagi lewat db-recover.yml 150,87 | 0/102 (0,00 s) | 0/876 (0,00 s) | 33/48 | 228/804 |
| gabungan | 2 | 15:01:40 | systemctl stop keepalived di lb1 + stop mysql di db3 (primary), bersamaan | client pindah ke lb2 1,91, primary baru 1,91, mysqld berhenti 58,51, client kembali ke lb1 3,67, DB ONLINE lagi 10,76, lb2 MASTER 0,70, lb1 MASTER lagi 3,50 | 1/328 (1,00 s) | 0/78 (0,00 s) | 2/206 | 3/48 |
| db-primary | 3 | 15:03:04 | systemctl stop mysql di db1 (primary) | primary baru 0,91, mysqld berhenti 58,13, DB ONLINE lagi 10,77 | 0/329 (0,00 s) | 0/78 (0,00 s) | 3/204 | 0/45 |
| db-partisi | 3 | 15:04:27 | jaringan db3 (primary) ke dua node DB lain diputus | primary baru 22,04, DB ONLINE lagi 8,60 | 0/160 (0,00 s) | 0/69 (0,00 s) | 46/148 | 0/39 |
| db-quorum | 3 | 15:05:15 | jaringan antar node DB diputus, MySQL db2 di-kill -9, MySQL db3 dibekukan; lalu db-recover.yml | quorum hilang 6,11, semua DB ONLINE lagi lewat db-recover.yml 156,18 | 0/102 (0,00 s) | 0/901 (0,00 s) | 33/48 | 229/820 |
| gabungan | 3 | 15:08:38 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | client pindah ke lb2 1,92, primary baru 1,92, mysqld berhenti 58,61, client kembali ke lb1 3,66, DB ONLINE lagi 11,52, lb2 MASTER 0,69, lb1 MASTER lagi 3,49 | 1/327 (1,00 s) | 1/82 (0,21 s) | 1/205 | 0/45 |
