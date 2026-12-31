# Matriks skenario uji: fase14

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase14`. Data mentah: `fase14/`.

Tanggal: 2026-12-31. Angka waktu = rata-rata (min–maks) dari semua putaran; "gagal" = jumlah dari semua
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
| web2 mati (Apache dihentikan) | 3× | web2 DOWN di HAProxy 3,87 (3,48–4,15) | 0 / 205 | 0,00 (0,00–0,00) | 0 / 135 |
| HAProxy lb1 mati | 3× | client pindah ke lb2 1,44 (1,13–1,98) · lb1 melepas VIP 0,09 (0,05–0,17) · lb2 MASTER 0,71 (0,66–0,79) | 4 / 157 | 1,07 (1,00–1,20) | 0 / 111 |
| Primary DB mati | 3× | primary baru 1,03 (0,61–1,36) · mysqld berhenti 60,64 (57,61–62,34) | 0 / 1020 | 0,00 (0,00–0,00) | 9 / 633 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | web2 UP 3,45 (3,08–4,03) | 0 / 124 | 0,00 (0,00–0,00) | 0 / 66 |
| HAProxy lb1 mati | 3× | client kembali ke lb1 6,15 (5,21–7,31) · lb1 MASTER lagi 5,95 (4,84–7,11) | 0 / 165 | 0,00 (0,00–0,00) | 0 / 96 |
| Primary DB mati | 3× | DB ONLINE lagi 15,38 (10,99–18,11) | 0 / 303 | 0,00 (0,00–0,00) | 0 / 177 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | 201 | **0** | **0** | 0 | 0 | 0,17 (0,13–0,25) | sama di 3 dari 3 putaran |
| HAProxy lb1 mati | 3× | 207 | **0** | **0** | 0 | 0 | 1,13 (1,11–1,15) | sama di 3 dari 3 putaran |
| Primary DB mati | 3× | 801 | **0** | **0** | 9 | 0 | 2,69 (2,54–2,90) | sama di 3 dari 3 putaran |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× → 3× | 3,74 (3,58–3,83) → 3,87 (3,48–4,15) | 0 / 203 → 0 / 205 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 3,90 (3,70–4,14) → 3,45 (3,08–4,03) | 0 / 132 → 0 / 124 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 207 → 0 / 201 |
| HAProxy lb1 mati | 3× → 3× | 5,61 (5,57–5,67) → 1,44 (1,13–1,98) | 78 / 231 → 4 / 157 | 5,26 (5,24–5,27) → 1,07 (1,00–1,20) | 6,26 (6,20–6,32) → 6,15 (5,21–7,31) | 0 / 167 → 0 / 165 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 54 / 243 → 0 / 207 |
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 1,03 (0,61–1,36) | 0 / 997 → 0 / 1020 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 15,38 (10,99–18,11) | 0 / 234 → 0 / 303 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 9 / 810 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| web | 1 | 06:18:43 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,15, web2 UP 3,08 | 0/69 (0,00 s) | 0/40 (0,00 s) | 0/45 | 0/21 |
| lb-haproxy | 1 | 06:19:08 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,98, client kembali ke lb1 7,31, lb1 melepas VIP 0,17, lb2 MASTER 0,79, lb1 MASTER lagi 7,11 | 2/55 (1,20 s) | 0/60 (0,00 s) | 0/39 | 0/36 |
| db-primary | 1 | 06:19:34 | systemctl stop mysql di db1 (primary) | primary baru 1,13, mysqld berhenti 62,34, DB ONLINE lagi 17,04 | 0/346 (0,00 s) | 0/110 (0,00 s) | 3/216 | 0/63 |
| web | 2 | 06:21:08 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,98, web2 UP 4,03 | 0/69 (0,00 s) | 0/44 (0,00 s) | 0/45 | 0/24 |
| lb-haproxy | 2 | 06:21:32 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,20, client kembali ke lb1 5,21, lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 4,84 | 1/51 (1,00 s) | 0/51 (0,00 s) | 0/36 | 0/30 |
| db-primary | 2 | 06:21:55 | systemctl stop mysql di db3 (primary) | primary baru 0,61, mysqld berhenti 61,97, DB ONLINE lagi 18,11 | 0/348 (0,00 s) | 0/114 (0,00 s) | 3/216 | 0/66 |
| web | 3 | 06:23:29 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,48, web2 UP 3,24 | 0/67 (0,00 s) | 0/40 (0,00 s) | 0/45 | 0/21 |
| lb-haproxy | 3 | 06:23:52 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,13, client kembali ke lb1 5,93, lb1 melepas VIP 0,05, lb2 MASTER 0,66, lb1 MASTER lagi 5,89 | 1/51 (1,00 s) | 0/54 (0,00 s) | 0/36 | 0/30 |
| db-primary | 3 | 06:24:15 | systemctl stop mysql di db1 (primary) | primary baru 1,36, mysqld berhenti 57,61, DB ONLINE lagi 10,99 | 0/326 (0,00 s) | 0/79 (0,00 s) | 3/201 | 0/48 |
