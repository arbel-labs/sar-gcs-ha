# Matriks skenario uji: fase12

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase12`. Data mentah: `fase12/`.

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
| Normal, tanpa gangguan | 1× | – | 0 / 346 | 0,00 | 0 / 210 |
| web2 mati (Apache dihentikan) | 3× | web2 DOWN di HAProxy 3,99 (3,92–4,08) | 0 / 207 | 0,00 (0,00–0,00) | 0 / 135 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client pindah ke lb2 1,17 (1,11–1,27) · lb2 MASTER 0,65 (0,64–0,66) | 3 / 155 | 0,95 (0,84–1,00) | 0 / 108 |
| HAProxy lb1 mati | 3× | client pindah ke lb2 1,16 (1,15–1,17) · lb1 melepas VIP 0,05 (0,04–0,06) · lb2 MASTER 0,66 (0,66–0,67) | 5 / 153 | 1,13 (1,00–1,20) | 0 / 108 |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× | lb1 melepas VIP 0,06 (0,06–0,07) · lb2 MASTER 0,68 (0,67–0,68) | 6 / 313 | 1,21 (1,20–1,21) | 3 / 201 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client pindah ke lb2 8,75 (8,14–9,95) · lb1 melepas VIP 7,42 (6,85–8,35) · lb2 MASTER 7,42 (6,85–8,35) | 23 / 186 | 7,71 (7,04–9,04) | 39 / 213 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client pindah ke lb2 3,67 (3,56–3,83) · lb2 MASTER 3,42 (3,36–3,48) | 0 / 202 | 0,00 (0,00–0,00) | 0 / 132 |
| Proses VRRP lb1 crash, dinyalakan lagi oleh induknya | 3× | lb1 melepas VIP 0,05 (0,05–0,05) · lb2 MASTER 2,76 (2,69–2,83) | 12 / 287 | 3,49 (3,22–4,02) | 18 / 216 |
| Split brain (advert VRRP antar LB diblokir) | 3× | dua LB memegang VIP 3,19 (3,13–3,27) · lb2 MASTER 3,11 (3,06–3,18) | 0 / 199 | 0,00 (0,00–0,00) | 0 / 129 |
| Primary DB mati | 3× | primary baru 0,81 (0,44–1,16) · mysqld berhenti 61,01 (58,34–63,85) | 0 / 1028 | 0,00 (0,00–0,00) | 9 / 642 |
| Primary DB terputus dari dua node DB lain | 3× | primary baru 22,05 (21,85–22,16) | 0 / 479 | 0,00 (0,00–0,00) | 135 / 435 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | quorum hilang 5,82 (5,43–6,30) | 0 / 298 | 0,00 (0,00–0,00) | 96 / 144 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client pindah ke lb2 1,68 (1,22–1,92) · primary baru 1,68 (1,22–1,92) · lb2 MASTER 0,69 (0,66–0,75) · mysqld berhenti 58,82 (58,38–59,49) | 3 / 984 | 1,00 (1,00–1,00) | 7 / 613 |
| Salah hapus: laporan drone dihapus di primary DB | 3× | – | 0 / 452 | 0,00 (0,00–0,00) | 0 / 279 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | web2 UP 3,98 (3,74–4,25) | 0 / 134 | 0,00 (0,00–0,00) | 0 / 72 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client kembali ke lb1 3,84 (3,67–4,03) · lb1 MASTER lagi 3,51 (3,46–3,58) | 1 / 132 | 0,07 (0,00–0,20) | 0 / 72 |
| HAProxy lb1 mati | 3× | client kembali ke lb1 6,70 (6,19–7,71) · lb1 MASTER lagi 5,86 (5,84–5,88) | 0 / 173 | 0,00 (0,00–0,00) | 0 / 102 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client kembali ke lb1 4,90 (4,25–6,11) · lb1 MASTER lagi 4,70 (4,08–5,77) | 0 / 147 | 0,00 (0,00–0,00) | 2 / 89 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client kembali ke lb1 4,78 (3,75–5,31) · lb1 MASTER lagi 3,48 (3,47–3,49) | 0 / 146 | 0,00 (0,00–0,00) | 0 / 81 |
| Split brain (advert VRRP antar LB diblokir) | 3× | client kembali ke lb1 1,14 (0,48–1,95) | 0 / 93 | 0,00 (0,00–0,00) | 0 / 51 |
| Primary DB mati | 3× | DB ONLINE lagi 11,00 (7,47–15,54) | 0 / 238 | 0,00 (0,00–0,00) | 0 / 138 |
| Primary DB terputus dari dua node DB lain | 3× | DB ONLINE lagi 8,88 (8,61–9,09) | 0 / 210 | 0,00 (0,00–0,00) | 0 / 120 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | semua DB ONLINE lagi lewat db-recover.yml 138,02 (132,64–141,13) | 0 / 2431 | 0,00 (0,00–0,00) | 503 / 2105 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client kembali ke lb1 4,89 (4,07–5,32) · DB ONLINE lagi 9,71 (9,14–10,27) · lb1 MASTER lagi 3,49 (3,48–3,50) | 0 / 219 | 0,00 (0,00–0,00) | 0 / 132 |
| Salah hapus: laporan drone dihapus di primary DB | 3× | laporan kembali lewat restore.yml 64,26 (54,92–74,43) | 0 / 1029 | 0,00 (0,00–0,00) | 0 / 621 |

## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

| Skenario | Diulang | Laporan dibuat | Hilang | Ganda | Dikirim ulang | Ternyata sudah tersimpan | Paling lama tertunda (s) | Isi + GTID semua node DB |
|---|---|---|---|---|---|---|---|---|
| Normal, tanpa gangguan | 1× | 210 | **0** | **0** | 0 | 0 | 0,20 | sama di 1 dari 1 putaran |
| web2 mati (Apache dihentikan) | 3× | 207 | **0** | **0** | 0 | 0 | 0,14 (0,14–0,15) | sama di 3 dari 3 putaran |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | 180 | **0** | **0** | 0 | 0 | 1,15 (1,11–1,19) | sama di 3 dari 3 putaran |
| HAProxy lb1 mati | 3× | 210 | **0** | **0** | 0 | 0 | 1,13 (1,09–1,16) | sama di 3 dari 3 putaran |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× | 198 | **0** | **0** | 3 | 3 | 1,43 (1,08–2,08) | sama di 3 dari 3 putaran |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | 261 | **0** | **0** | 41 | 2 | 8,82 (8,15–10,14) | sama di 3 dari 3 putaran |
| Keepalived lb1 crash total (tanpa pamit) | 3× | 213 | **0** | **0** | 0 | 0 | 0,24 (0,17–0,28) | sama di 3 dari 3 putaran |
| Proses VRRP lb1 crash, dinyalakan lagi oleh induknya | 3× | 198 | **0** | **0** | 18 | 6 | 3,88 (3,30–4,23) | sama di 3 dari 3 putaran |
| Split brain (advert VRRP antar LB diblokir) | 3× | 180 | **0** | **0** | 0 | 0 | 0,20 (0,15–0,29) | sama di 3 dari 3 putaran |
| Primary DB mati | 3× | 771 | **0** | **0** | 9 | 0 | 2,84 (2,78–2,92) | sama di 3 dari 3 putaran |
| Primary DB terputus dari dua node DB lain | 3× | 420 | **0** | **0** | 135 | 0 | 21,97 (21,48–22,53) | sama di 3 dari 3 putaran |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | 3× | 1650 | **0** | **0** | 599 | 11 | 93,52 (79,02–120,47) | sama di 3 dari 3 putaran |
| Keepalived lb1 + primary DB mati bersamaan | 3× | 738 | **0** | **0** | 7 | 3 | 2,77 (2,50–3,19) | sama di 3 dari 3 putaran |
| Salah hapus: laporan drone dihapus di primary DB | 3× | 900 | **0** | **0** | 0 | 0 | 0,56 (0,48–0,69) | sama di 3 dari 3 putaran |

Selama primary terpotong dari dua node lain, node itu terus dicoba ditulisi langsung (bukan lewat VIP):

| Putaran | Node | Anggota ONLINE yang dilihatnya | Tulis langsung dicoba | Diterima | Baris tersisa setelah pulih |
|---|---|---|---|---|---|
| 1 | db3 | 1 dari 3 | 18 | **0** | 0 |
| 2 | db1 | 1 dari 3 | 18 | **0** | 0 |
| 3 | db3 | 1 dari 3 | 18 | **0** | 0 |

Laporan yang sengaja dihapus di primary (langsung tersalin ke semua node), lalu dikembalikan `restore.yml` dari backup
dan binlog selagi drone tetap mengirim:

| Putaran | Dihapus | Dikembalikan | Lama restore.yml (s) |
|---|---|---|---|
| 1 | 63 | 63 | 54,92 |
| 2 | 63 | 63 | 63,44 |
| 3 | 63 | 63 | 74,43 |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| Normal, tanpa gangguan | 1× → 1× | – → – | 0 / 345 → 0 / 346 | 0,00 → 0,00 | – → – | 0 / 0 → 0 / 0 | 0,00 → 0,00 | 0 / 210 → 0 / 210 |
| web2 mati (Apache dihentikan) | 3× → 3× | 3,74 (3,58–3,83) → 3,99 (3,92–4,08) | 0 / 203 → 0 / 207 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 3,90 (3,70–4,14) → 3,98 (3,74–4,25) | 0 / 132 → 0 / 134 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 207 → 0 / 207 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× → 3× | 1,12 (1,10–1,14) → 1,17 (1,11–1,27) | 3 / 153 → 3 / 155 | 1,00 (1,00–1,01) → 0,95 (0,84–1,00) | 3,74 (3,72–3,76) → 3,84 (3,67–4,03) | 0 / 129 → 1 / 132 | 0,00 (0,00–0,00) → 0,07 (0,00–0,20) | 0 / 180 → 0 / 180 |
| HAProxy lb1 mati | 3× → 3× | 5,61 (5,57–5,67) → 1,16 (1,15–1,17) | 78 / 231 → 5 / 153 | 5,26 (5,24–5,27) → 1,13 (1,00–1,20) | 6,26 (6,20–6,32) → 6,70 (6,19–7,71) | 0 / 167 → 0 / 173 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 54 / 243 → 0 / 210 |
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 0,81 (0,44–1,16) | 0 / 997 → 0 / 1028 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 11,00 (7,47–15,54) | 0 / 234 → 0 / 238 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 9 / 780 |
| Keepalived lb1 + primary DB mati bersamaan | 3× → 3× | 1,42 (1,19–1,88) → 1,68 (1,22–1,92) | 2 / 990 → 3 / 984 | 0,67 (0,00–1,00) → 1,00 (1,00–1,00) | 3,84 (3,60–4,17) → 4,89 (4,07–5,32) | 0 / 266 → 0 / 219 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 7 / 741 → 7 / 745 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| normal | 1 | 16:36:01 | tanpa gangguan, 60 s | – | 0/346 (0,00 s) | 0/0 (0,00 s) | 0/210 | 0/0 |
| web | 1 | 16:37:12 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,08, web2 UP 3,74 | 0/69 (0,00 s) | 0/44 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 1 | 16:37:37 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,27, client kembali ke lb1 3,82, lb2 MASTER 0,66, lb1 MASTER lagi 3,58 | 1/53 (0,84 s) | 0/44 (0,00 s) | 0/36 | 0/24 |
| lb-haproxy | 1 | 16:37:58 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,15, client kembali ke lb1 7,71, lb1 melepas VIP 0,05, lb2 MASTER 0,66, lb1 MASTER lagi 5,88 | 1/51 (1,00 s) | 0/63 (0,00 s) | 0/36 | 0/36 |
| lb-haproxy-crash | 1 | 16:38:22 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,07, lb2 MASTER 0,68, lb1 MASTER lagi 3,64 | 2/105 (1,20 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 1 | 16:38:45 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 9,95, client kembali ke lb1 6,11, lb1 melepas VIP 8,35, lb2 MASTER 8,35, lb1 MASTER lagi 5,77 | 9/63 (9,04 s) | 0/55 (0,00 s) | 15/75 | 0/33 |
| lb-crash | 1 | 16:39:17 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,83, client kembali ke lb1 5,29, lb2 MASTER 3,41, lb1 MASTER lagi 3,47 | 0/68 (0,00 s) | 0/52 (0,00 s) | 0/42 | 0/30 |
| lb-vrrp-crash | 1 | 16:39:43 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,05, lb2 MASTER 2,83, lb1 MASTER lagi 3,47 | 4/97 (3,22 s) | 0/0 (0,00 s) | 6/72 | 0/0 |
| split-brain | 1 | 16:40:06 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,27, client kembali ke lb1 0,99, lb2 MASTER 3,18 | 0/68 (0,00 s) | 0/30 (0,00 s) | 0/42 | 0/18 |
| db-primary | 1 | 16:40:26 | systemctl stop mysql di db1 (primary) | primary baru 0,83, mysqld berhenti 63,85, DB ONLINE lagi 15,54 | 0/357 (0,00 s) | 0/102 (0,00 s) | 3/222 | 0/60 |
| db-partisi | 1 | 16:42:00 | jaringan db3 (primary) ke dua node DB lain diputus | primary baru 22,16, DB ONLINE lagi 8,94 | 0/160 (0,00 s) | 0/71 (0,00 s) | 45/144 | 0/42 |
| db-quorum | 1 | 16:42:47 | jaringan antar node DB diputus, MySQL db2 di-kill -9, MySQL db3 dibekukan; lalu db-recover.yml | quorum hilang 6,30, semua DB ONLINE lagi lewat db-recover.yml 132,64 | 0/103 (0,00 s) | 0/782 (0,00 s) | 33/51 | 140/659 |
| gabungan | 1 | 16:45:47 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | client pindah ke lb2 1,92, primary baru 1,92, mysqld berhenti 59,49, client kembali ke lb1 5,29, DB ONLINE lagi 9,14, lb2 MASTER 0,75, lb1 MASTER lagi 3,49 | 1/331 (1,00 s) | 0/70 (0,00 s) | 3/207 | 0/42 |
| salah-hapus | 1 | 16:47:10 | DELETE 63 laporan di db3 (primary); lalu restore.yml | laporan kembali lewat restore.yml 54,92 | 0/151 (0,00 s) | 0/297 (0,00 s) | 0/93 | 0/180 |
| web | 2 | 16:48:42 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,92, web2 UP 4,25 | 0/69 (0,00 s) | 0/46 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 2 | 16:49:06 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,11, client kembali ke lb1 4,03, lb2 MASTER 0,64, lb1 MASTER lagi 3,46 | 1/51 (1,00 s) | 0/45 (0,00 s) | 0/36 | 0/24 |
| lb-haproxy | 2 | 16:49:27 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,17, client kembali ke lb1 6,19, lb1 melepas VIP 0,04, lb2 MASTER 0,66, lb1 MASTER lagi 5,84 | 2/51 (1,20 s) | 0/54 (0,00 s) | 0/36 | 0/33 |
| lb-haproxy-crash | 2 | 16:49:54 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 3,70 | 2/103 (1,21 s) | 0/0 (0,00 s) | 3/69 | 0/0 |
| lb-macet | 2 | 16:50:18 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 8,14, client kembali ke lb1 4,25, lb1 melepas VIP 6,85, lb2 MASTER 6,85, lb1 MASTER lagi 4,08 | 7/62 (7,05 s) | 0/45 (0,00 s) | 12/69 | 2/29 |
| lb-crash | 2 | 16:50:46 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,56, client kembali ke lb1 3,75, lb2 MASTER 3,36, lb1 MASTER lagi 3,49 | 0/67 (0,00 s) | 0/43 (0,00 s) | 0/45 | 0/24 |
| lb-vrrp-crash | 2 | 16:51:09 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,05, lb1 MASTER lagi 3,46 | 4/93 (4,02 s) | 0/0 (0,00 s) | 6/72 | 0/0 |
| split-brain | 2 | 16:51:32 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,17, client kembali ke lb1 0,48, lb2 MASTER 3,08 | 0/65 (0,00 s) | 0/28 (0,00 s) | 0/42 | 0/15 |
| db-primary | 2 | 16:51:52 | systemctl stop mysql di db3 (primary) | primary baru 0,44, mysqld berhenti 58,34, DB ONLINE lagi 9,98 | 0/329 (0,00 s) | 0/75 (0,00 s) | 3/207 | 0/42 |
| db-partisi | 2 | 16:53:14 | jaringan db1 (primary) ke dua node DB lain diputus | primary baru 21,85, DB ONLINE lagi 9,09 | 0/159 (0,00 s) | 0/71 (0,00 s) | 45/144 | 0/42 |
| db-quorum | 2 | 16:54:02 | jaringan antar node DB diputus, MySQL db1 di-kill -9, MySQL db2 dibekukan; lalu db-recover.yml | quorum hilang 5,73, semua DB ONLINE lagi lewat db-recover.yml 140,28 | 0/97 (0,00 s) | 0/822 (0,00 s) | 33/48 | 129/669 |
| gabungan | 2 | 16:57:08 | systemctl stop keepalived di lb1 + stop mysql di db3 (primary), bersamaan | client pindah ke lb2 1,89, primary baru 1,89, mysqld berhenti 58,38, client kembali ke lb1 5,32, DB ONLINE lagi 10,27, lb2 MASTER 0,66, lb1 MASTER lagi 3,48 | 1/326 (1,00 s) | 0/76 (0,00 s) | 2/203 | 0/45 |
| salah-hapus | 2 | 16:58:31 | DELETE 63 laporan di db1 (primary); lalu restore.yml | laporan kembali lewat restore.yml 63,44 | 0/151 (0,00 s) | 0/339 (0,00 s) | 0/93 | 0/204 |
| web | 3 | 17:00:11 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,97, web2 UP 3,96 | 0/69 (0,00 s) | 0/44 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 3 | 17:00:35 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,12, client kembali ke lb1 3,67, lb2 MASTER 0,65, lb1 MASTER lagi 3,48 | 1/51 (1,00 s) | 1/43 (0,20 s) | 0/36 | 0/24 |
| lb-haproxy | 3 | 17:00:55 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,16, client kembali ke lb1 6,21, lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 5,87 | 2/51 (1,20 s) | 0/56 (0,00 s) | 0/36 | 0/33 |
| lb-haproxy-crash | 3 | 17:01:19 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,06, lb2 MASTER 0,68, lb1 MASTER lagi 3,71 | 2/105 (1,21 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 3 | 17:01:42 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 8,15, client kembali ke lb1 4,35, lb1 melepas VIP 7,05, lb2 MASTER 7,05, lb1 MASTER lagi 4,26 | 7/61 (7,04 s) | 0/47 (0,00 s) | 12/69 | 0/27 |
| lb-crash | 3 | 17:02:11 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,62, client kembali ke lb1 5,31, lb2 MASTER 3,48, lb1 MASTER lagi 3,47 | 0/67 (0,00 s) | 0/51 (0,00 s) | 0/45 | 0/27 |
| lb-vrrp-crash | 3 | 17:02:36 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,05, lb2 MASTER 2,69, lb1 MASTER lagi 3,47 | 4/97 (3,22 s) | 0/0 (0,00 s) | 6/72 | 0/0 |
| split-brain | 3 | 17:02:59 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,13, client kembali ke lb1 1,95, lb2 MASTER 3,06 | 0/66 (0,00 s) | 0/35 (0,00 s) | 0/45 | 0/18 |
| db-primary | 3 | 17:03:21 | systemctl stop mysql di db1 (primary) | primary baru 1,16, mysqld berhenti 60,84, DB ONLINE lagi 7,47 | 0/342 (0,00 s) | 0/61 (0,00 s) | 3/213 | 0/36 |
| db-partisi | 3 | 17:04:43 | jaringan db3 (primary) ke dua node DB lain diputus | primary baru 22,14, DB ONLINE lagi 8,61 | 0/160 (0,00 s) | 0/68 (0,00 s) | 45/147 | 0/36 |
| db-quorum | 3 | 17:05:30 | jaringan antar node DB diputus, MySQL db2 di-kill -9, MySQL db3 dibekukan; lalu db-recover.yml | quorum hilang 5,43, semua DB ONLINE lagi lewat db-recover.yml 141,13 | 0/98 (0,00 s) | 0/827 (0,00 s) | 30/45 | 234/777 |
| gabungan | 3 | 17:08:38 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | client pindah ke lb2 1,22, primary baru 1,22, mysqld berhenti 58,58, client kembali ke lb1 4,07, DB ONLINE lagi 9,71, lb2 MASTER 0,66, lb1 MASTER lagi 3,50 | 1/327 (1,00 s) | 0/73 (0,00 s) | 2/203 | 0/45 |
| salah-hapus | 3 | 17:10:00 | DELETE 63 laporan di db3 (primary); lalu restore.yml | laporan kembali lewat restore.yml 74,43 | 0/150 (0,00 s) | 0/393 (0,00 s) | 0/93 | 0/237 |
