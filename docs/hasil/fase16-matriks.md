# Matriks skenario uji: fase16

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase16`. Data mentah: `fase16/`.

Tanggal: 2026-12-31, 2027-01-01. Angka waktu = rata-rata (min–maks) dari semua putaran; "gagal" = jumlah dari semua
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
| Normal, tanpa gangguan | 1× | – | 0 / 347 | 0,00 | 0 / 210 |
| web2 mati (Apache dihentikan) | 3× | web2 DOWN di HAProxy 4,01 (3,56–4,42) | 0 / 207 | 0,00 (0,00–0,00) | 0 / 132 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client pindah ke lb2 1,27 (1,12–1,38) · lb2 MASTER 0,67 (0,66–0,67) | 3 / 155 | 1,00 (1,00–1,00) | 0 / 108 |
| HAProxy lb1 mati | 3× | client pindah ke lb2 1,17 (1,13–1,23) · lb1 melepas VIP 0,07 (0,05–0,09) · lb2 MASTER 0,69 (0,66–0,71) | 5 / 154 | 1,14 (1,00–1,21) | 0 / 108 |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× | lb1 melepas VIP 0,05 (0,04–0,06) · lb2 MASTER 0,66 (0,65–0,67) | 4 / 315 | 1,07 (1,00–1,20) | 0 / 198 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client pindah ke lb2 8,76 (8,16–9,94) · lb1 melepas VIP 6,85 (6,43–7,61) · lb2 MASTER 6,85 (6,43–7,61) | 22 / 191 | 7,37 (7,04–8,03) | 36 / 213 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client pindah ke lb2 3,23 (3,08–3,52) · lb2 MASTER 2,93 (2,74–3,30) | 0 / 196 | 0,00 (0,00–0,00) | 0 / 129 |
| Proses VRRP lb1 crash, dinyalakan lagi oleh induknya | 3× | lb1 melepas VIP 0,07 (0,06–0,08) · lb2 MASTER 3,06 (2,75–3,43) | 10 / 287 | 3,34 (3,01–4,01) | 15 / 213 |
| VM lb1 mati mendadak (listrik putus) | 3× | client pindah ke lb2 4,50 (4,34–4,81) · lb2 MASTER 3,29 (2,97–3,58) | 11 / 171 | 3,68 (3,01–4,02) | 15 / 153 |
| Split brain (advert VRRP antar LB diblokir) | 3× | dua LB memegang VIP 3,37 (3,28–3,43) · lb2 MASTER 3,22 (3,09–3,29) | 0 / 203 | 0,00 (0,00–0,00) | 3 / 132 |
| Primary DB mati | 3× | primary baru 1,16 (1,03–1,39) · mysqld berhenti 58,81 (57,68–61,04) | 0 / 996 | 0,00 (0,00–0,00) | 9 / 618 |
| Primary DB terputus dari dua node DB lain | 3× | primary baru 21,80 (21,53–22,07) | 0 / 477 | 0,00 (0,00–0,00) | 134 / 431 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | quorum hilang 5,94 (5,70–6,19) | 0 / 290 | 0,00 (0,00–0,00) | 90 / 135 |
| Ketiga node DB di-restart bergiliran (`db-restart.yml`) | 3× | ketiganya selesai di-restart 61,14 (58,19–64,97) | 0 / 1056 | 0,00 (0,00–0,00) | 0 / 642 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client pindah ke lb2 1,67 (1,19–1,92) · primary baru 1,67 (1,19–1,92) · lb2 MASTER 0,91 (0,66–1,41) · mysqld berhenti 57,88 (57,30–58,26) | 3 / 971 | 1,00 (1,00–1,01) | 7 / 610 |
| Salah hapus: laporan drone dihapus di primary DB | 3× | – | 0 / 450 | 0,00 (0,00–0,00) | 0 / 279 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | web2 UP 4,22 (3,73–4,80) | 0 / 138 | 0,00 (0,00–0,00) | 0 / 78 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client kembali ke lb1 4,74 (3,59–5,32) · lb1 MASTER lagi 3,51 (3,48–3,53) | 0 / 145 | 0,00 (0,00–0,00) | 0 / 84 |
| HAProxy lb1 mati | 3× | client kembali ke lb1 7,08 (6,94–7,15) · lb1 MASTER lagi 6,87 (6,80–6,91) | 0 / 179 | 0,00 (0,00–0,00) | 0 / 105 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client kembali ke lb1 4,61 (3,72–5,13) · lb1 MASTER lagi 4,46 (3,68–5,06) | 1 / 141 | 0,34 (0,00–1,01) | 0 / 78 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client kembali ke lb1 4,24 (3,57–5,33) · lb1 MASTER lagi 3,49 (3,48–3,49) | 0 / 138 | 0,00 (0,00–0,00) | 0 / 75 |
| VM lb1 mati mendadak (listrik putus) | 3× | client kembali ke lb1 39,15 (38,47–39,64) · lb1 MASTER lagi 38,95 (38,28–39,45) | 0 / 658 | 0,00 (0,00–0,00) | 0 / 393 |
| Split brain (advert VRRP antar LB diblokir) | 3× | client kembali ke lb1 1,21 (0,82–1,99) | 1 / 95 | 0,07 (0,00–0,20) | 3 / 60 |
| Primary DB mati | 3× | DB ONLINE lagi 10,56 (9,98–11,09) | 0 / 232 | 0,00 (0,00–0,00) | 0 / 135 |
| Primary DB terputus dari dua node DB lain | 3× | DB ONLINE lagi 9,10 (8,20–9,73) | 0 / 213 | 0,00 (0,00–0,00) | 0 / 123 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | semua DB ONLINE lagi lewat db-recover.yml 139,81 (135,64–145,29) | 0 / 2461 | 0,00 (0,00–0,00) | 621 / 2238 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client kembali ke lb1 3,84 (3,63–4,12) · DB ONLINE lagi 10,92 (10,11–11,60) · lb1 MASTER lagi 3,59 (3,50–3,75) | 0 / 236 | 0,00 (0,00–0,00) | 0 / 135 |
| Salah hapus: laporan drone dihapus di primary DB | 3× | laporan kembali lewat restore.yml 47,24 (31,02–64,46) | 0 / 777 | 0,00 (0,00–0,00) | 0 / 468 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| Normal, tanpa gangguan | 1× | 210 | **0** | **0** | 0 | 0 | 0,21 | sama di 1 dari 1 putaran |
| web2 mati (Apache dihentikan) | 3× | 210 | **0** | **0** | 0 | 0 | 0,14 (0,12–0,17) | sama di 3 dari 3 putaran |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | 192 | **0** | **0** | 0 | 0 | 1,11 (1,08–1,13) | sama di 3 dari 3 putaran |
| HAProxy lb1 mati | 3× | 213 | **0** | **0** | 0 | 0 | 1,10 (1,09–1,11) | sama di 3 dari 3 putaran |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× | 198 | **0** | **0** | 0 | 0 | 1,12 (1,11–1,14) | sama di 3 dari 3 putaran |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | 255 | **0** | **0** | 36 | 0 | 8,17 (8,13–8,19) | sama di 3 dari 3 putaran |
| Keepalived lb1 crash total (tanpa pamit) | 3× | 204 | **0** | **0** | 0 | 0 | 0,19 (0,12–0,34) | sama di 3 dari 3 putaran |
| Proses VRRP lb1 crash, dinyalakan lagi oleh induknya | 3× | 198 | **0** | **0** | 15 | 2 | 3,51 (3,14–4,11) | sama di 3 dari 3 putaran |
| VM lb1 mati mendadak (listrik putus) | 3× | 531 | **0** | **0** | 15 | 0 | 3,78 (3,09–4,16) | sama di 3 dari 3 putaran |
| Split brain (advert VRRP antar LB diblokir) | 3× | 186 | **0** | **0** | 6 | 6 | 1,50 (0,29–2,14) | sama di 3 dari 3 putaran |
| Primary DB mati | 3× | 744 | **0** | **0** | 9 | 0 | 2,67 (2,55–2,77) | sama di 3 dari 3 putaran |
| Primary DB terputus dari dua node DB lain | 3× | 420 | **0** | **0** | 134 | 6 | 21,98 (21,84–22,07) | sama di 3 dari 3 putaran |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | 1662 | **0** | **0** | 711 | 9 | 108,66 (74,96–128,51) | sama di 3 dari 3 putaran |
| Ketiga node DB di-restart bergiliran (`db-restart.yml`) | 3× | 642 | **0** | **0** | 0 | 0 | 0,74 (0,58–0,92) | sama di 3 dari 3 putaran |
| Keepalived lb1 + primary DB mati bersamaan | 3× | 738 | **0** | **0** | 7 | 0 | 2,89 (2,58–3,43) | sama di 3 dari 3 putaran |
| Salah hapus: laporan drone dihapus di primary DB | 3× | 747 | **0** | **0** | 0 | 0 | 0,40 (0,21–0,78) | sama di 3 dari 3 putaran |

Selama primary terpotong dari dua node lain, node itu terus dicoba ditulisi langsung (bukan lewat VIP):

| Putaran | Node | Anggota ONLINE yang dilihatnya | Tulis langsung dicoba | Diterima | Baris tersisa setelah pulih |
|---|---|---|---|---|---|
| 1 | db1 | 1 dari 3 | 18 | **0** | 0 |
| 2 | db1 | 1 dari 3 | 18 | **0** | 0 |
| 3 | db3 | 1 dari 3 | 18 | **0** | 0 |

Selama restart bergiliran, node DB yang ONLINE paling sedikit 2 dari 3
(mayoritas butuh 2).

Laporan yang sengaja dihapus di primary (langsung tersalin ke semua node), lalu dikembalikan `restore.yml` dari backup
dan binlog selagi drone tetap mengirim:

| Putaran | Dihapus | Dikembalikan | Lama restore.yml (s) |
|---|---|---|---|
| 1 | 60 | 60 | 64,46 |
| 2 | 63 | 63 | 31,02 |
| 3 | 60 | 60 | 46,23 |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| Normal, tanpa gangguan | 1× → 1× | – → – | 0 / 345 → 0 / 347 | 0,00 → 0,00 | – → – | 0 / 0 → 0 / 0 | 0,00 → 0,00 | 0 / 210 → 0 / 210 |
| web2 mati (Apache dihentikan) | 3× → 3× | 3,74 (3,58–3,83) → 4,01 (3,56–4,42) | 0 / 203 → 0 / 207 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 3,90 (3,70–4,14) → 4,22 (3,73–4,80) | 0 / 132 → 0 / 138 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 207 → 0 / 210 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× → 3× | 1,12 (1,10–1,14) → 1,27 (1,12–1,38) | 3 / 153 → 3 / 155 | 1,00 (1,00–1,01) → 1,00 (1,00–1,00) | 3,74 (3,72–3,76) → 4,74 (3,59–5,32) | 0 / 129 → 0 / 145 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 180 → 0 / 192 |
| HAProxy lb1 mati | 3× → 3× | 5,61 (5,57–5,67) → 1,17 (1,13–1,23) | 78 / 231 → 5 / 154 | 5,26 (5,24–5,27) → 1,14 (1,00–1,21) | 6,26 (6,20–6,32) → 7,08 (6,94–7,15) | 0 / 167 → 0 / 179 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 54 / 243 → 0 / 213 |
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 1,16 (1,03–1,39) | 0 / 997 → 0 / 996 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 10,56 (9,98–11,09) | 0 / 234 → 0 / 232 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 9 / 753 |
| Keepalived lb1 + primary DB mati bersamaan | 3× → 3× | 1,42 (1,19–1,88) → 1,67 (1,19–1,92) | 2 / 990 → 3 / 971 | 0,67 (0,00–1,00) → 1,00 (1,00–1,01) | 3,84 (3,60–4,17) → 3,84 (3,63–4,12) | 0 / 266 → 0 / 236 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 7 / 741 → 7 / 745 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| normal | 1 | 08:34:11 | tanpa gangguan, 60 s | – | 0/347 (0,00 s) | 0/0 (0,00 s) | 0/210 | 0/0 |
| web | 1 | 08:35:22 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,05, web2 UP 4,14 | 0/69 (0,00 s) | 0/46 (0,00 s) | 0/42 | 0/27 |
| lb-keepalived | 1 | 08:35:47 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,31, client kembali ke lb1 3,59, lb2 MASTER 0,67, lb1 MASTER lagi 3,53 | 1/52 (1,00 s) | 0/43 (0,00 s) | 0/36 | 0/24 |
| lb-haproxy | 1 | 08:36:07 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,23, client kembali ke lb1 7,15, lb1 melepas VIP 0,09, lb2 MASTER 0,71, lb1 MASTER lagi 6,80 | 2/52 (1,21 s) | 0/60 (0,00 s) | 0/36 | 0/36 |
| lb-haproxy-crash | 1 | 08:36:32 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,04, lb2 MASTER 0,65, lb1 MASTER lagi 3,78 | 1/105 (1,00 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 1 | 08:36:55 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 8,18, client kembali ke lb1 3,72, lb1 melepas VIP 6,50, lb2 MASTER 6,50, lb1 MASTER lagi 3,68 | 7/62 (7,04 s) | 1/40 (1,01 s) | 12/69 | 0/24 |
| lb-crash | 1 | 08:37:23 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,08, client kembali ke lb1 3,81, lb2 MASTER 2,74, lb1 MASTER lagi 3,48 | 0/65 (0,00 s) | 0/44 (0,00 s) | 0/42 | 0/24 |
| lb-vrrp-crash | 1 | 08:37:45 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,08, lb2 MASTER 3,43, lb1 MASTER lagi 3,49 | 4/93 (4,01 s) | 0/0 (0,00 s) | 6/72 | 0/0 |
| split-brain | 1 | 08:38:08 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,43, client kembali ke lb1 0,83, lb2 MASTER 3,29 | 0/67 (0,00 s) | 0/30 (0,00 s) | 0/42 | 3/21 |
| db-primary | 1 | 08:38:29 | systemctl stop mysql di db2 (primary) | primary baru 1,03, mysqld berhenti 57,72, DB ONLINE lagi 10,60 | 0/327 (0,00 s) | 0/77 (0,00 s) | 3/201 | 0/48 |
| db-partisi | 1 | 08:39:51 | jaringan db1 (primary) ke dua node DB lain diputus | primary baru 21,53, DB ONLINE lagi 8,20 | 0/158 (0,00 s) | 0/66 (0,00 s) | 44/143 | 0/36 |
| db-quorum | 1 | 08:40:37 | jaringan antar node DB diputus, MySQL db1 di-kill -9, MySQL db2 dibekukan; lalu db-recover.yml | quorum hilang 5,70, semua DB ONLINE lagi lewat db-recover.yml 138,50 | 0/95 (0,00 s) | 0/814 (0,00 s) | 30/45 | 132/666 |
| db-bergilir | 1 | 08:43:41 | db-restart.yml | ketiganya selesai di-restart 58,19 | 0/339 (0,00 s) | 0/0 (0,00 s) | 0/204 | 0/0 |
| gabungan | 1 | 08:44:50 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | client pindah ke lb2 1,90, primary baru 1,90, mysqld berhenti 58,26, client kembali ke lb1 3,76, DB ONLINE lagi 10,11, lb2 MASTER 0,67, lb1 MASTER lagi 3,53 | 1/325 (1,00 s) | 0/75 (0,00 s) | 1/202 | 0/45 |
| salah-hapus | 1 | 08:46:12 | DELETE 60 laporan di db3 (primary); lalu restore.yml | laporan kembali lewat restore.yml 64,46 | 0/150 (0,00 s) | 0/345 (0,00 s) | 0/93 | 0/207 |
| web | 2 | 08:47:53 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,56, web2 UP 4,80 | 0/67 (0,00 s) | 0/49 (0,00 s) | 0/45 | 0/27 |
| lb-keepalived | 2 | 08:48:17 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,12, client kembali ke lb1 5,31, lb2 MASTER 0,66, lb1 MASTER lagi 3,48 | 1/51 (1,00 s) | 0/51 (0,00 s) | 0/36 | 0/30 |
| lb-haproxy | 2 | 08:48:40 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,13, client kembali ke lb1 7,15, lb1 melepas VIP 0,05, lb2 MASTER 0,66, lb1 MASTER lagi 6,91 | 1/51 (1,00 s) | 0/60 (0,00 s) | 0/36 | 0/36 |
| lb-haproxy-crash | 2 | 08:49:04 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 3,76 | 1/105 (1,00 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 2 | 08:49:27 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 9,94, client kembali ke lb1 5,13, lb1 melepas VIP 7,61, lb2 MASTER 7,61, lb1 MASTER lagi 5,06 | 8/67 (8,03 s) | 0/51 (0,00 s) | 12/75 | 0/27 |
| lb-crash | 2 | 08:49:58 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,08, client kembali ke lb1 5,33, lb2 MASTER 2,76, lb1 MASTER lagi 3,49 | 0/65 (0,00 s) | 0/51 (0,00 s) | 0/42 | 0/30 |
| lb-vrrp-crash | 2 | 08:50:22 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 3,01, lb1 MASTER lagi 3,48 | 3/97 (3,01 s) | 0/0 (0,00 s) | 6/72 | 0/0 |
| split-brain | 2 | 08:50:45 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,40, client kembali ke lb1 1,99, lb2 MASTER 3,29 | 0/70 (0,00 s) | 1/35 (0,20 s) | 3/45 | 0/24 |
| db-primary | 2 | 08:51:07 | systemctl stop mysql di db3 (primary) | primary baru 1,39, mysqld berhenti 57,68, DB ONLINE lagi 11,09 | 0/326 (0,00 s) | 0/80 (0,00 s) | 3/204 | 0/45 |
| db-partisi | 2 | 08:52:29 | jaringan db1 (primary) ke dua node DB lain diputus | primary baru 22,07, DB ONLINE lagi 9,73 | 0/160 (0,00 s) | 0/75 (0,00 s) | 45/144 | 0/45 |
| db-quorum | 2 | 08:53:18 | jaringan antar node DB diputus, MySQL db1 di-kill -9, MySQL db2 dibekukan; lalu db-recover.yml | quorum hilang 5,93, semua DB ONLINE lagi lewat db-recover.yml 135,64 | 0/96 (0,00 s) | 0/800 (0,00 s) | 30/45 | 261/786 |
| db-bergilir | 2 | 08:56:19 | db-restart.yml | ketiganya selesai di-restart 60,27 | 0/349 (0,00 s) | 0/0 (0,00 s) | 0/213 | 0/0 |
| gabungan | 2 | 08:57:30 | systemctl stop keepalived di lb1 + stop mysql di db2 (primary), bersamaan | client pindah ke lb2 1,19, primary baru 1,19, mysqld berhenti 57,30, client kembali ke lb1 3,63, DB ONLINE lagi 11,60, lb2 MASTER 0,66, lb1 MASTER lagi 3,50 | 1/321 (1,00 s) | 0/82 (0,00 s) | 3/204 | 0/45 |
| salah-hapus | 2 | 23:07:41 | DELETE 63 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 31,02 | 0/150 (0,00 s) | 0/179 (0,00 s) | 0/93 | 0/108 |
| web | 3 | 23:08:57 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,42, web2 UP 3,73 | 0/71 (0,00 s) | 0/43 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 3 | 23:09:21 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,38, client kembali ke lb1 5,32, lb2 MASTER 0,67, lb1 MASTER lagi 3,51 | 1/52 (1,00 s) | 0/51 (0,00 s) | 0/36 | 0/30 |
| lb-haproxy | 3 | 23:09:44 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,15, client kembali ke lb1 6,94, lb1 melepas VIP 0,08, lb2 MASTER 0,69, lb1 MASTER lagi 6,90 | 2/51 (1,21 s) | 0/59 (0,00 s) | 0/36 | 0/33 |
| lb-haproxy-crash | 3 | 23:10:08 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 3,72 | 2/105 (1,20 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 3 | 23:10:31 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 8,16, client kembali ke lb1 4,98, lb1 melepas VIP 6,43, lb2 MASTER 6,43, lb1 MASTER lagi 4,65 | 7/62 (7,04 s) | 0/50 (0,00 s) | 12/69 | 0/27 |
| lb-crash | 3 | 23:11:00 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,52, client kembali ke lb1 3,57, lb2 MASTER 3,30, lb1 MASTER lagi 3,49 | 0/66 (0,00 s) | 0/43 (0,00 s) | 0/45 | 0/21 |
| lb-vrrp-crash | 3 | 23:11:23 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 2,75, lb1 MASTER lagi 3,48 | 3/97 (3,01 s) | 0/0 (0,00 s) | 3/69 | 0/0 |
| split-brain | 3 | 23:11:46 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,28, client kembali ke lb1 0,82, lb2 MASTER 3,09 | 0/66 (0,00 s) | 0/30 (0,00 s) | 0/45 | 0/15 |
| db-primary | 3 | 23:12:07 | systemctl stop mysql di db1 (primary) | primary baru 1,06, mysqld berhenti 61,04, DB ONLINE lagi 9,98 | 0/343 (0,00 s) | 0/75 (0,00 s) | 3/213 | 0/42 |
| db-partisi | 3 | 23:13:32 | jaringan db3 (primary) ke dua node DB lain diputus | primary baru 21,80, DB ONLINE lagi 9,36 | 0/159 (0,00 s) | 0/72 (0,00 s) | 45/144 | 0/42 |
| db-quorum | 3 | 23:14:19 | jaringan antar node DB diputus, MySQL db2 di-kill -9, MySQL db3 dibekukan; lalu db-recover.yml | quorum hilang 6,19, semua DB ONLINE lagi lewat db-recover.yml 145,29 | 0/99 (0,00 s) | 0/847 (0,00 s) | 30/45 | 228/786 |
| db-bergilir | 3 | 23:17:31 | db-restart.yml | ketiganya selesai di-restart 64,97 | 0/368 (0,00 s) | 0/0 (0,00 s) | 0/225 | 0/0 |
| gabungan | 3 | 23:18:50 | systemctl stop keepalived di lb1 + stop mysql di db2 (primary), bersamaan | client pindah ke lb2 1,92, primary baru 1,92, mysqld berhenti 58,07, client kembali ke lb1 4,12, DB ONLINE lagi 11,06, lb2 MASTER 1,41, lb1 MASTER lagi 3,75 | 1/325 (1,01 s) | 0/79 (0,00 s) | 3/204 | 0/45 |
| salah-hapus | 3 | 23:20:14 | DELETE 60 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 46,23 | 0/150 (0,00 s) | 0/253 (0,00 s) | 0/93 | 0/153 |
| lb-listrik | 1 | 23:22:00 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 4,81, client kembali ke lb1 38,47, lb2 MASTER 3,58, lb1 MASTER lagi 38,28 | 4/57 (4,02 s) | 0/216 (0,00 s) | 6/54 | 0/129 |
| lb-listrik | 2 | 23:23:01 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 4,34, client kembali ke lb1 39,35, lb2 MASTER 2,97, lb1 MASTER lagi 39,11 | 3/59 (3,01 s) | 0/220 (0,00 s) | 3/48 | 0/132 |
| lb-listrik | 3 | 23:24:02 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 4,36, client kembali ke lb1 39,64, lb2 MASTER 3,31, lb1 MASTER lagi 39,45 | 4/55 (4,02 s) | 0/222 (0,00 s) | 6/51 | 0/132 |
