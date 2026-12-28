# Matriks skenario uji: fase9

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder fase9`. Data mentah: `fase9/`.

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
| Normal, tanpa gangguan | 1× | – | 0 / 347 | 0,00 | 0 / 210 |
| web2 mati (Apache dihentikan) | 3× | web2 DOWN di HAProxy 4,00 (3,50–4,41) | 0 / 207 | 0,00 (0,00–0,00) | 0 / 132 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client pindah ke lb2 1,16 (1,13–1,19) · lb2 MASTER 0,67 (0,66–0,68) | 3 / 154 | 1,00 (1,00–1,00) | 0 / 108 |
| HAProxy lb1 mati | 3× | client pindah ke lb2 1,16 (1,14–1,18) · lb1 melepas VIP 0,06 (0,05–0,07) · lb2 MASTER 0,67 (0,67–0,68) | 3 / 156 | 1,00 (1,00–1,00) | 0 / 108 |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× | lb1 melepas VIP 0,07 (0,05–0,08) · lb2 MASTER 0,68 (0,66–0,70) | 3 / 315 | 1,00 (1,00–1,01) | 0 / 196 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client pindah ke lb2 9,45 (8,42–9,97) · lb1 melepas VIP 7,44 (6,90–7,86) · lb2 MASTER 7,44 (6,89–7,86) | 23 / 198 | 7,73 (7,10–8,04) | 12 / 129 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client pindah ke lb2 3,33 (3,29–3,41) · lb2 MASTER 2,89 (2,79–3,04) | 0 / 199 | 0,00 (0,00–0,00) | 0 / 135 |
| Proses VRRP lb1 crash, dinyalakan lagi oleh induknya | 3× | lb1 melepas VIP 0,10 (0,07–0,16) · lb2 MASTER 2,91 (2,70–3,08) | 9 / 291 | 3,01 (3,01–3,01) | 3 / 180 |
| VM lb1 mati mendadak (listrik putus) | 3× | client pindah ke lb2 3,73 (3,31–4,39) · lb2 MASTER 2,90 (2,70–3,22) | 10 / 165 | 3,35 (3,01–4,01) | 4 / 108 |
| Split brain (advert VRRP antar LB diblokir) | 8× | dua LB memegang VIP 3,08 (2,75–3,65) · lb2 MASTER 2,99 (2,72–3,63) | 0 / 538 | 0,00 (0,00–0,00) | 2 / 345 |
| Primary DB mati | 3× | primary baru 0,64 (0,45–0,99) · mysqld berhenti 59,97 (57,93–63,41) | 0 / 1011 | 0,00 (0,00–0,00) | 7 / 594 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client pindah ke lb2 1,91 (1,88–1,95) · primary baru 1,91 (1,88–1,95) · lb2 MASTER 0,68 (0,67–0,70) · mysqld berhenti 59,66 (58,04–62,30) | 3 / 994 | 1,00 (1,00–1,00) | 7 / 588 |

## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

| Skenario | Diulang | Waktu (s) | Baca gagal | Gangguan baca (s) | Tulis gagal |
|---|---|---|---|---|---|
| web2 mati (Apache dihentikan) | 3× | web2 UP 3,62 (3,29–3,87) | 0 / 128 | 0,00 (0,00–0,00) | 0 / 75 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× | client kembali ke lb1 3,76 (3,64–3,97) · lb1 MASTER lagi 3,51 (3,48–3,56) | 0 / 130 | 0,00 (0,00–0,00) | 0 / 72 |
| HAProxy lb1 mati | 3× | client kembali ke lb1 6,46 (6,15–7,05) · lb1 MASTER lagi 6,17 (5,84–6,82) | 0 / 170 | 0,00 (0,00–0,00) | 0 / 93 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | 3× | client kembali ke lb1 6,44 (6,14–6,71) · lb1 MASTER lagi 5,64 (4,71–6,24) | 0 / 169 | 0,00 (0,00–0,00) | 0 / 96 |
| Keepalived lb1 crash total (tanpa pamit) | 3× | client kembali ke lb1 3,85 (3,65–4,05) · lb1 MASTER lagi 3,49 (3,47–3,51) | 0 / 132 | 0,00 (0,00–0,00) | 0 / 66 |
| VM lb1 mati mendadak (listrik putus) | 3× | client kembali ke lb1 50,27 (44,52–60,24) · lb1 MASTER lagi 49,98 (44,30–59,87) | 0 / 820 | 0,00 (0,00–0,00) | 1 / 489 |
| Split brain (advert VRRP antar LB diblokir) | 8× | client kembali ke lb1 0,53 (0,49–0,74) | 0 / 223 | 0,00 (0,00–0,00) | 0 / 114 |
| Primary DB mati | 3× | DB ONLINE lagi 12,95 (10,94–16,21) | 0 / 267 | 0,00 (0,00–0,00) | 0 / 150 |
| Keepalived lb1 + primary DB mati bersamaan | 3× | client kembali ke lb1 4,30 (3,71–5,18) · DB ONLINE lagi 13,05 (10,70–16,96) · lb1 MASTER lagi 3,56 (3,50–3,64) | 0 / 268 | 0,00 (0,00–0,00) | 1 / 156 |

## Config lama → config baru

Diukur di lab dan hari yang sama, sebelum dan sesudah config diubah. Data mentah config lama: `fase9/sebelum/`.

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| HAProxy lb1 mati | 3× → 3× | 5,90 (5,55–6,49) → 1,16 (1,14–1,18) | 83 / 236 → 3 / 156 | 5,58 (5,29–6,03) → 1,00 (1,00–1,00) | 6,34 (6,18–6,50) → 6,46 (6,15–7,05) | 0 / 170 → 0 / 170 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 57 / 246 → 0 / 201 |
| HAProxy lb1 crash, dinyalakan lagi oleh systemd | 3× → 3× | – → 0,07 (0,05–0,08) | 5 / 327 → 3 / 315 | 0,33 (0,20–0,40) → 1,00 (1,00–1,01) | – → 3,76 (3,67–3,86) | 0 / 0 → 0 / 0 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 9 / 198 → 0 / 196 |
| Split brain (advert VRRP antar LB diblokir) | 8× → 8× | 3,06 (2,87–3,65) → 3,08 (2,75–3,65) | 1 / 533 → 0 / 538 | 0,03 (0,00–0,20) → 0,00 (0,00–0,00) | 27,74 (0,48–56,52) → 0,53 (0,49–0,74) | 218 / 434 → 0 / 223 | 27,34 (0,00–56,18) → 0,00 (0,00–0,00) | 107 / 578 → 2 / 459 |

## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).

| Skenario | Diulang | Waktu kejadian (s) | Baca gagal saat rusak | Gangguan saat rusak (s) | Waktu pulih (s) | Baca gagal saat pulih | Gangguan saat pulih (s) | Tulis gagal (rusak + pulih) |
|---|---|---|---|---|---|---|---|---|
| Normal, tanpa gangguan | 1× → 1× | – → – | 0 / 345 → 0 / 347 | 0,00 → 0,00 | – → – | 0 / 0 → 0 / 0 | 0,00 → 0,00 | 0 / 210 → 0 / 210 |
| web2 mati (Apache dihentikan) | 3× → 3× | 3,74 (3,58–3,83) → 4,00 (3,50–4,41) | 0 / 203 → 0 / 207 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 3,90 (3,70–4,14) → 3,62 (3,29–3,87) | 0 / 132 → 0 / 128 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 207 → 0 / 207 |
| Keepalived lb1 dihentikan (sempat pamit) | 3× → 3× | 1,12 (1,10–1,14) → 1,16 (1,13–1,19) | 3 / 153 → 3 / 154 | 1,00 (1,00–1,01) → 1,00 (1,00–1,00) | 3,74 (3,72–3,76) → 3,76 (3,64–3,97) | 0 / 129 → 0 / 130 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 0 / 180 → 0 / 180 |
| HAProxy lb1 mati | 3× → 3× | 5,61 (5,57–5,67) → 1,16 (1,14–1,18) | 78 / 231 → 3 / 156 | 5,26 (5,24–5,27) → 1,00 (1,00–1,00) | 6,26 (6,20–6,32) → 6,46 (6,15–7,05) | 0 / 167 → 0 / 170 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 54 / 243 → 0 / 201 |
| Primary DB mati | 3× → 3× | 0,65 (0,44–0,76) → 0,64 (0,45–0,99) | 0 / 997 → 0 / 1011 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 10,77 (9,95–11,77) → 12,95 (10,94–16,21) | 0 / 234 → 0 / 267 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 8 / 723 → 7 / 744 |
| Keepalived lb1 + primary DB mati bersamaan | 3× → 3× | 1,42 (1,19–1,88) → 1,91 (1,88–1,95) | 2 / 990 → 3 / 994 | 0,67 (0,00–1,00) → 1,00 (1,00–1,00) | 3,84 (3,60–4,17) → 4,30 (3,71–5,18) | 0 / 266 → 0 / 268 | 0,00 (0,00–0,00) → 0,00 (0,00–0,00) | 7 / 741 → 8 / 744 |

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| lb-haproxy | 1 | 12:40:27 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,14, client kembali ke lb1 7,05, lb1 melepas VIP 0,07, lb2 MASTER 0,68, lb1 MASTER lagi 6,82 | 1/52 (1,00 s) | 0/60 (0,00 s) | 0/36 | 0/33 |
| lb-haproxy-crash | 1 | 12:40:51 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,08, lb2 MASTER 0,70, lb1 MASTER lagi 3,86 | 1/105 (1,00 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 1 | 12:41:14 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 9,97, client kembali ke lb1 6,48, lb1 melepas VIP 7,86, lb2 MASTER 7,86, lb1 MASTER lagi 6,24 | 8/67 (8,04 s) | 0/57 (0,00 s) | 4/45 | 0/33 |
| lb-crash | 1 | 12:41:46 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,29, client kembali ke lb1 3,65, lb2 MASTER 2,79, lb1 MASTER lagi 3,47 | 0/66 (0,00 s) | 0/43 (0,00 s) | 0/45 | 0/21 |
| lb-vrrp-crash | 1 | 12:42:09 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,08, lb2 MASTER 2,95, lb1 MASTER lagi 3,50 | 3/97 (3,01 s) | 0/0 (0,00 s) | 1/60 | 0/0 |
| lb-haproxy | 2 | 12:42:31 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,18, client kembali ke lb1 6,19, lb1 melepas VIP 0,05, lb2 MASTER 0,67, lb1 MASTER lagi 5,84 | 1/52 (1,00 s) | 0/55 (0,00 s) | 0/36 | 0/30 |
| lb-haproxy-crash | 2 | 12:42:55 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,07, lb2 MASTER 0,68, lb1 MASTER lagi 3,74 | 1/105 (1,00 s) | 0/0 (0,00 s) | 0/66 | 0/0 |
| lb-macet | 2 | 12:43:17 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 9,95, client kembali ke lb1 6,14, lb1 melepas VIP 7,56, lb2 MASTER 7,56, lb1 MASTER lagi 5,96 | 8/67 (8,04 s) | 0/55 (0,00 s) | 4/42 | 0/33 |
| lb-crash | 2 | 12:43:49 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,29, client kembali ke lb1 3,84, lb2 MASTER 2,84, lb1 MASTER lagi 3,51 | 0/66 (0,00 s) | 0/44 (0,00 s) | 0/45 | 0/21 |
| lb-vrrp-crash | 2 | 12:44:12 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,07, lb2 MASTER 2,70, lb1 MASTER lagi 3,49 | 3/97 (3,01 s) | 0/0 (0,00 s) | 1/60 | 0/0 |
| lb-haproxy | 3 | 12:44:35 | systemctl stop haproxy di lb1 | client pindah ke lb2 1,15, client kembali ke lb1 6,15, lb1 melepas VIP 0,06, lb2 MASTER 0,67, lb1 MASTER lagi 5,86 | 1/52 (1,00 s) | 0/55 (0,00 s) | 0/36 | 0/30 |
| lb-haproxy-crash | 3 | 12:44:58 | kill -9 haproxy (systemd menyalakannya lagi) di lb1 | lb1 melepas VIP 0,05, lb2 MASTER 0,66, lb1 MASTER lagi 3,67 | 1/105 (1,01 s) | 0/0 (0,00 s) | 0/64 | 0/0 |
| lb-macet | 3 | 12:45:21 | kill -STOP haproxy (dibekukan) di lb1 | client pindah ke lb2 8,42, client kembali ke lb1 6,71, lb1 melepas VIP 6,90, lb2 MASTER 6,89, lb1 MASTER lagi 4,71 | 7/64 (7,10 s) | 0/57 (0,00 s) | 4/42 | 0/30 |
| lb-crash | 3 | 12:45:52 | kill -9 keepalived tanpa pamit di lb1 | client pindah ke lb2 3,41, client kembali ke lb1 4,05, lb2 MASTER 3,04, lb1 MASTER lagi 3,49 | 0/67 (0,00 s) | 0/45 (0,00 s) | 0/45 | 0/24 |
| lb-vrrp-crash | 3 | 12:46:16 | kill -9 proses VRRP (dinyalakan lagi oleh induknya) di lb1 | lb1 melepas VIP 0,16, lb2 MASTER 3,08, lb1 MASTER lagi 3,58 | 3/97 (3,01 s) | 0/0 (0,00 s) | 1/60 | 0/0 |
| split-brain | 1 | 12:46:47 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,11, client kembali ke lb1 0,49, lb2 MASTER 3,04 | 0/70 (0,00 s) | 0/27 (0,00 s) | 0/45 | 0/15 |
| split-brain | 2 | 12:47:07 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,17, client kembali ke lb1 0,74, lb2 MASTER 3,00 | 0/66 (0,00 s) | 0/30 (0,00 s) | 0/42 | 0/18 |
| split-brain | 3 | 12:47:27 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,65, client kembali ke lb1 0,49, lb2 MASTER 3,63 | 0/71 (0,00 s) | 0/28 (0,00 s) | 0/45 | 0/15 |
| split-brain | 4 | 12:47:47 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,05, client kembali ke lb1 0,54, lb2 MASTER 2,88 | 0/65 (0,00 s) | 0/28 (0,00 s) | 1/42 | 0/12 |
| split-brain | 5 | 12:48:07 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 2,75, client kembali ke lb1 0,50, lb2 MASTER 2,73 | 0/67 (0,00 s) | 0/28 (0,00 s) | 0/42 | 0/15 |
| split-brain | 6 | 12:48:27 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 3,22, client kembali ke lb1 0,50, lb2 MASTER 3,14 | 0/66 (0,00 s) | 0/27 (0,00 s) | 1/42 | 0/12 |
| split-brain | 7 | 12:48:46 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 2,77, client kembali ke lb1 0,51, lb2 MASTER 2,72 | 0/67 (0,00 s) | 0/27 (0,00 s) | 0/45 | 0/12 |
| split-brain | 8 | 12:49:06 | advert VRRP diblokir dua arah di lb2 | dua LB memegang VIP 2,89, client kembali ke lb1 0,49, lb2 MASTER 2,79 | 0/66 (0,00 s) | 0/28 (0,00 s) | 0/42 | 0/15 |
| normal | 1 | 12:49:43 | tanpa gangguan, 60 s | – | 0/347 (0,00 s) | 0/0 (0,00 s) | 0/210 | 0/0 |
| web | 1 | 12:50:54 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,10, web2 UP 3,29 | 0/70 (0,00 s) | 0/41 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 1 | 12:51:17 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,13, client kembali ke lb1 3,66, lb2 MASTER 0,66, lb1 MASTER lagi 3,48 | 1/51 (1,00 s) | 0/43 (0,00 s) | 0/36 | 0/24 |
| db-primary | 1 | 12:51:37 | systemctl stop mysql di db1 (primary) | primary baru 0,99, mysqld berhenti 63,41, DB ONLINE lagi 16,21 | 0/354 (0,00 s) | 0/105 (0,00 s) | 3/204 | 0/60 |
| gabungan | 1 | 12:53:11 | systemctl stop keepalived di lb1 + stop mysql di db3 (primary), bersamaan | client pindah ke lb2 1,95, primary baru 1,95, mysqld berhenti 62,30, client kembali ke lb1 5,18, DB ONLINE lagi 16,96, lb2 MASTER 0,68, lb1 MASTER lagi 3,54 | 1/344 (1,00 s) | 0/109 (0,00 s) | 3/201 | 1/63 |
| web | 2 | 12:54:44 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 4,41, web2 UP 3,70 | 0/71 (0,00 s) | 0/43 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 2 | 12:55:07 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,15, client kembali ke lb1 3,64, lb2 MASTER 0,66, lb1 MASTER lagi 3,50 | 1/51 (1,00 s) | 0/43 (0,00 s) | 0/36 | 0/24 |
| db-primary | 2 | 12:55:28 | systemctl stop mysql di db1 (primary) | primary baru 0,45, mysqld berhenti 58,57, DB ONLINE lagi 10,94 | 0/331 (0,00 s) | 0/79 (0,00 s) | 2/195 | 0/45 |
| gabungan | 2 | 12:56:51 | systemctl stop keepalived di lb1 + stop mysql di db3 (primary), bersamaan | client pindah ke lb2 1,88, primary baru 1,88, mysqld berhenti 58,63, client kembali ke lb1 4,01, DB ONLINE lagi 10,70, lb2 MASTER 0,70, lb1 MASTER lagi 3,64 | 1/326 (1,00 s) | 0/78 (0,00 s) | 2/195 | 0/45 |
| web | 3 | 12:58:14 | systemctl stop apache2 di web2 | web2 DOWN di HAProxy 3,50, web2 UP 3,87 | 0/66 (0,00 s) | 0/44 (0,00 s) | 0/42 | 0/27 |
| lb-keepalived | 3 | 12:58:37 | systemctl stop keepalived di lb1 | client pindah ke lb2 1,19, client kembali ke lb1 3,97, lb2 MASTER 0,68, lb1 MASTER lagi 3,56 | 1/52 (1,00 s) | 0/44 (0,00 s) | 0/36 | 0/24 |
| db-primary | 3 | 12:58:59 | systemctl stop mysql di db1 (primary) | primary baru 0,47, mysqld berhenti 57,93, DB ONLINE lagi 11,70 | 0/326 (0,00 s) | 0/83 (0,00 s) | 2/195 | 0/45 |
| gabungan | 3 | 13:00:22 | systemctl stop keepalived di lb1 + stop mysql di db3 (primary), bersamaan | client pindah ke lb2 1,91, primary baru 1,91, mysqld berhenti 58,04, client kembali ke lb1 3,71, DB ONLINE lagi 11,48, lb2 MASTER 0,67, lb1 MASTER lagi 3,50 | 1/324 (1,00 s) | 0/81 (0,00 s) | 2/192 | 0/48 |
| lb-listrik | 1 | 13:02:24 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 3,31, client kembali ke lb1 60,24, lb2 MASTER 2,70, lb1 MASTER lagi 59,87 | 3/55 (3,01 s) | 0/323 (0,00 s) | 1/36 | 1/192 |
| lb-listrik | 2 | 13:10:52 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 4,39, client kembali ke lb1 44,52, lb2 MASTER 3,22, lb1 MASTER lagi 44,30 | 4/55 (4,01 s) | 0/245 (0,00 s) | 2/36 | 0/147 |
| lb-listrik | 3 | 13:11:57 | VBoxManage controlvm poweroff VM lb1 | client pindah ke lb2 3,50, client kembali ke lb1 46,05, lb2 MASTER 2,79, lb1 MASTER lagi 45,76 | 3/55 (3,02 s) | 0/252 (0,00 s) | 1/36 | 0/150 |
