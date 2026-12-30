# Matriks skenario uji: fase13

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase13`. Data mentah: `fase13/`.

Tanggal: 2026-12-30. Angka waktu = rata-rata (min–maks) dari semua putaran; "gagal" = jumlah dari semua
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
| web2 mati (Apache dihentikan) | 3× | web2 DOWN di HAProxy 4,55 (3,25–6,38) | 0 / 215 | 0,00 (0,00–0,00) | 0 / 138 |
| Primary DB mati | 3× | primary baru 0,99 (0,49–1,41) · mysqld berhenti 60,09 (58,18–61,06) | 0 / 1014 | 0,00 (0,00–0,00) | 9 / 630 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | web2 UP 3,20 (2,98–3,63) | 0 / 122 | 0,00 (0,00–0,00) | 0 / 69 |
| Primary DB mati | 3× | DB ONLINE lagi 8,96 (7,63–11,22) | 0 / 206 | 0,00 (0,00–0,00) | 0 / 120 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | 207 | **0** | **0** | 0 | 0 | 0,19 (0,15–0,25) | sama di 3 dari 3 putaran |
| Primary DB mati | 3× | 741 | **0** | **0** | 9 | 0 | 2,74 (2,56–2,84) | sama di 3 dari 3 putaran |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× → 3× | 3,74 (3,58–3,83) → 4,55 (3,25–6,38) | 0 / 203 → 0 / 215 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 3,90 (3,70–4,14) → 3,20 (2,98–3,63) | 0 / 132 → 0 / 122 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 207 → 0 / 207 |
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 0,99 (0,49–1,41) | 0 / 997 → 0 / 1014 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 8,96 (7,63–11,22) | 0 / 234 → 0 / 206 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 9 / 750 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| web | 1 | 22:11:34 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 6,38, web2 UP 3,63 | 0/81 (0,00 s) | 0/42 (0,00 s) | 0/51 | 0/24 |
| db-primary | 1 | 22:12:01 | systemctl stop mysql di db3 (primary) | primary baru 1,41, mysqld berhenti 61,06, DB ONLINE lagi 7,63 | 0/343 (0,00 s) | 0/62 (0,00 s) | 3/213 | 0/36 |
| web | 2 | 22:13:24 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,25, web2 UP 2,98 | 0/65 (0,00 s) | 0/40 (0,00 s) | 0/42 | 0/24 |
| db-primary | 2 | 22:13:47 | systemctl stop mysql di db1 (primary) | primary baru 1,06, mysqld berhenti 61,03, DB ONLINE lagi 8,02 | 0/343 (0,00 s) | 0/64 (0,00 s) | 3/213 | 0/36 |
| web | 3 | 22:15:10 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,02, web2 UP 2,98 | 0/69 (0,00 s) | 0/40 (0,00 s) | 0/45 | 0/21 |
| db-primary | 3 | 22:15:33 | systemctl stop mysql di db3 (primary) | primary baru 0,49, mysqld berhenti 58,18, DB ONLINE lagi 11,22 | 0/328 (0,00 s) | 0/80 (0,00 s) | 3/204 | 0/48 |
