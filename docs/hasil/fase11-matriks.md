# Matriks skenario uji: fase11

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase11`. Data mentah: `fase11/`.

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
| Salah hapus: laporan drone dihapus di primary DB | 3× | – | 0 / 451 | 0,00 (0,00–0,00) | 0 / 285 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| Salah hapus: laporan drone dihapus di primary DB | 3× | laporan kembali lewat restore.yml 35,04 (25,66–43,84) | 0 / 596 | 0,00 (0,00–0,00) | 0 / 351 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| Salah hapus: laporan drone dihapus di primary DB | 3× | 636 | **0** | **0** | 0 | 0 | 0,28 (0,20–0,39) | sama di 3 dari 3 putaran |

Laporan yang sengaja dihapus di primary (langsung tersalin ke semua node), lalu dikembalikan `restore.yml` dari backup
dan binlog selagi drone tetap mengirim:

| Putaran | Dihapus | Dikembalikan | Lama restore.yml (s) |
|---|---|---|---|
| 1 | 63 | 63 | 25,66 |
| 2 | 60 | 60 | 35,62 |
| 3 | 60 | 60 | 43,84 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| salah-hapus | 1 | 14:19:13 | DELETE 63 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 25,66 | 0/150 (0,00 s) | 0/152 (0,00 s) | 0/96 | 0/87 |
| salah-hapus | 2 | 14:20:16 | DELETE 60 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 35,62 | 0/150 (0,00 s) | 0/202 (0,00 s) | 0/93 | 0/120 |
| salah-hapus | 3 | 14:21:28 | DELETE 60 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 43,84 | 0/151 (0,00 s) | 0/242 (0,00 s) | 0/96 | 0/144 |
