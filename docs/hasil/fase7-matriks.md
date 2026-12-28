# Fase 7 — Matriks skenario di kondisi akhir

> Dibuat otomatis oleh `tests/matriks.py` versi Fase 7 (dijalankan di ctrl) dan sudah final: `matriks.py` sekarang
> menolak menimpa folder `fase7`. Data mentah: `fase7/matriks.json`, CSV per percobaan di `fase7/`. Pengukuran setelah
> failover LB diperbaiki ada di `fase9-matriks.md`.

Tanggal 2026-12-15. Skenario gangguan diulang 3× (angka = rata-rata (min–maks); kolom "gagal" = jumlah
dari semua putaran). Selama tiap percobaan, dari ctrl:

- **baca**: `tests/probe.py`, GET `/whoami.php` lewat VIP tiap 0,2 s (timeout 1 s). Halaman ini tidak menyentuh
  database, jadi "baca" mengukur jalur client → VIP → HAProxy → web;
- **tulis**: `tests/drone_sim.py`, 3 drone POST telemetry lewat VIP tiap 1 s (timeout 2 s). Mengukur jalur penuh
  sampai primary database (web → MySQL Router → primary);
- **waktu kejadian**: `/api/status.php` lewat VIP dipantau tiap ±0,3 s (LB pemegang VIP, status backend HAProxy,
  primary, anggota cluster). Semua memakai jam ctrl yang sama.

"Detik gangguan" = jumlah jendela dari request gagal pertama sampai request berhasil berikutnya (definisi yang
sama dengan `probe.py`). Baris "pulih" (5a, 5b, 7) dihitung sejak perintah `systemctl start`.

## Matriks

| # | Skenario | Harapan | Hasil | Baca gagal | Detik gangguan baca | Tulis gagal | Waktu (s) |
|---|---|---|---|---|---|---|---|
| 1 | Normal | round robin 3 web | round robin web1=117 / web2=117 / web3=111 | 0 / 345 | 0,00 | 0 / 210 | – |
| 2 | web2 mati | tetap 200, web2 DOWN | web2 DOWN di kedua LB, layanan tetap jalan (3/3) | 0 / 203 | 0,00 (0,00–0,00) | 0 / 132 | DOWN di HAProxy 3,74 (3,58–3,83) · UP lagi setelah start 3,90 (3,70–4,14) |
| 3 | Keepalived lb1 mati | VIP pindah ke lb2 | VIP pindah ke lb2 (3/3) | 3 / 153 | 1,00 (1,00–1,01) | 0 / 105 | VIP pindah 1,12 (1,10–1,14) |
| 4 | HAProxy lb1 mati | VIP pindah ke lb2 | VIP pindah ke lb2 (3/3) | 78 / 231 | 5,26 (5,24–5,27) | 54 / 147 | VIP pindah 5,61 (5,57–5,67) |
| 5a | lb1 pulih (Keepalived) | VIP kembali ke lb1 | VIP kembali ke lb1 (3/3) | 0 / 129 | 0,00 (0,00–0,00) | 0 / 75 | VIP kembali 3,74 (3,72–3,76) |
| 5b | lb1 pulih (HAProxy) | VIP kembali ke lb1 | VIP kembali ke lb1 (3/3) | 0 / 167 | 0,00 (0,00–0,00) | 0 / 96 | VIP kembali 6,26 (6,20–6,32) |
| 6 | Primary DB mati | primary baru, tulis lanjut | primary baru: db3→db1, db3→db1, db3→db1 | 0 / 997 | 0,00 (0,00–0,00) | 8 / 585 | primary baru 0,65 (0,44–0,76) · mysqld selesai berhenti 58,99 (57,94–61,04) |
| 7 | DB lama pulih | rejoin sebagai secondary | rejoin sebagai SECONDARY (3/3) | 0 / 234 | 0,00 (0,00–0,00) | 0 / 138 | ONLINE lagi 10,77 (9,95–11,77) |
| 8 | Tambah web4 | masuk backend 2 LB | web4 UP di backend lb1 dan lb2; 30 request → 8/8/7/7 | 0 / 967 | 0,00 | 0 / 570 (percobaan 1: 7 / 651, lihat catatan) | vagrant up 57 + site.yml 177 |
| 9 | Tambah db4 | 4 ONLINE, data sinkron | 4/4 ONLINE (db4 SECONDARY lewat clone), data sama di semua anggota | 0 / 1730 | 0,00 | 2 / 1002 (timeout, lihat catatan) | vagrant up 68 + site.yml 265 |
| 10 | lb1 + primary DB mati bersamaan | layanan tetap jalan | VIP pindah ke lb2 + primary baru (lb1+db1→db3, lb1+db1→db3, lb1+db1→db3), layanan tetap jalan | 2 / 990 | 0,67 (0,00–1,00) | 6 / 582 | VIP pindah 1,42 (1,19–1,88) · ONLINE lagi 12,88 (9,99–17,48) |

### Cara membaca

- **1 request baca gagal ≈ 1,00 s gangguan.** Probe menunggu jawaban maksimal 1 s (timeout); satu request yang
  gagal membuat jendela gangguan ±1 s sampai request berikutnya berhasil. Gangguan sebenarnya ≤ 1 s.
- **HAProxy lb1 mati (4) lebih lama daripada Keepalived lb1 mati (3).** Keepalived yang dihentikan dengan
  `systemctl stop` sempat mengirim advert VRRP berprioritas 0 ("saya mundur"), jadi lb2 langsung mengambil VIP
  (±1 s). Kalau VM lb1 mati mendadak (listrik/kernel), pesan itu tidak terkirim dan lb2 baru mengambil alih setelah
  3 advert hilang (3 × `advert_int 1` + skew ≈ 3,6 s; tidak diuji di matriks). Kalau hanya HAProxy yang mati,
  Keepalived lb1 masih hidup dan tetap mengirim advert, jadi ada dua tahap: (1) skrip pemeriksa (`interval 2`,
  `fall 2`) butuh 2 kali gagal berturut-turut sebelum prioritas lb1 turun 150 → 90 (2–4 s); (2) lb2 mengabaikan
  advert berprioritas 90 itu dan baru menjadi MASTER ±3,6 s (3 × `advert_int` + skew) setelah advert berprioritas
  150 terakhir. Journal lb2:
  "received lower priority (90) advert from 192.168.10.11 - discarding" tiga kali, lalu "Entering MASTER STATE".
  Selama ±5,6 s itu VIP masih di lb1 yang HAProxy-nya mati, sehingga request ditolak.
- **Tulis gagal saat primary mati (6, 10)**: request yang sampai di primary lama pada detik yang sama ia berhenti.
  Ada tiga bentuk di CSV: koneksi diputus ("MySQL server has gone away"), commit ditolak karena node sudah keluar
  dari grup ("Error on observer ... before_commit"), dan timeout 2 s di sisi drone. Yang timeout adalah transaksi
  yang sedang menunggu sertifikasi saat node keluar dari grup: di server ia tertahan ±50 s lalu di-rollback (log
  error primary lama: "some transactions were unable to be certified and will now rollback"). Itulah sebabnya
  "mysqld selesai berhenti" ±60 s. Grup sendiri sudah memilih primary baru ±0,6 s setelah perintah stop, dan
  tulisan berikutnya langsung ke primary baru. Transaksi yang gagal tidak tersimpan setengah (di-rollback); drone
  sungguhan cukup mengirim ulang.
- **Skenario 10**: status cluster dibaca lewat VIP, jadi selama VIP berpindah status tidak terbaca. Waktu primary
  baru di skenario ini tidak bisa diukur terpisah (pada skenario 6 sendiri: ±0,65 s).

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu kejadian (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
| normal | 1 | 13:50:01 | tanpa gangguan, 60 s | – | 0/345 (0,00 s) | 0/0 (0,00 s) | 0/210 | 0/0 |
| web | 1 | 13:51:11 | systemctl stop apache2 di web2 | web_down_s 3,81, web_up_s 4,14 | 0/68 (0,00 s) | 0/45 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 1 | 13:51:34 | systemctl stop keepalived di lb1 | vip_pindah_s 1,14, vip_kembali_s 3,72 | 1/51 (1,00 s) | 0/43 (0,00 s) | 0/36 | 0/24 |
| lb-haproxy | 1 | 13:51:54 | systemctl stop haproxy di lb1 | vip_pindah_s 5,58, vip_kembali_s 6,32 | 26/77 (5,27 s) | 0/56 (0,00 s) | 18/51 | 0/30 |
| db-primary | 1 | 13:52:21 | systemctl stop mysql di db3 (primary) | primary_baru_s 0,76, shutdown_s 61,04, rejoin_s 9,95 | 0/343 (0,00 s) | 0/74 (0,00 s) | 2/198 | 0/45 |
| gabungan | 1 | 13:53:46 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | vip_pindah_s 1,88, primary_baru_s 1,88, shutdown_s 61,90, vip_kembali_s 4,17, rejoin_s 17,48 | 1/342 (1,00 s) | 0/111 (0,00 s) | 2/198 | 0/69 |
| web | 2 | 13:55:18 | systemctl stop apache2 di web2 | web_down_s 3,58, web_up_s 3,87 | 0/67 (0,00 s) | 0/44 (0,00 s) | 0/45 | 0/24 |
| lb-keepalived | 2 | 13:55:41 | systemctl stop keepalived di lb1 | vip_pindah_s 1,13, vip_kembali_s 3,74 | 1/51 (1,00 s) | 0/43 (0,00 s) | 0/36 | 0/24 |
| lb-haproxy | 2 | 13:56:01 | systemctl stop haproxy di lb1 | vip_pindah_s 5,57, vip_kembali_s 6,25 | 26/77 (5,24 s) | 0/56 (0,00 s) | 18/48 | 0/33 |
| db-primary | 2 | 13:56:28 | systemctl stop mysql di db3 (primary) | primary_baru_s 0,44, shutdown_s 57,94, rejoin_s 11,77 | 0/327 (0,00 s) | 0/83 (0,00 s) | 4/195 | 0/48 |
| gabungan | 2 | 13:57:51 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | vip_pindah_s 1,19, primary_baru_s 1,19, shutdown_s 58,73, vip_kembali_s 3,76, rejoin_s 9,99 | 1/327 (1,00 s) | 0/75 (0,00 s) | 2/195 | 0/45 |
| web | 3 | 13:59:13 | systemctl stop apache2 di web2 | web_down_s 3,83, web_up_s 3,70 | 0/68 (0,00 s) | 0/43 (0,00 s) | 0/42 | 0/27 |
| lb-keepalived | 3 | 13:59:35 | systemctl stop keepalived di lb1 | vip_pindah_s 1,10, vip_kembali_s 3,76 | 1/51 (1,01 s) | 0/43 (0,00 s) | 0/33 | 0/27 |
| lb-haproxy | 3 | 13:59:55 | systemctl stop haproxy di lb1 | vip_pindah_s 5,67, vip_kembali_s 6,20 | 26/77 (5,27 s) | 0/55 (0,00 s) | 18/48 | 0/33 |
| db-primary | 3 | 14:00:22 | systemctl stop mysql di db3 (primary) | primary_baru_s 0,76, shutdown_s 57,98, rejoin_s 10,58 | 0/327 (0,00 s) | 0/77 (0,00 s) | 2/192 | 0/45 |
| gabungan | 3 | 14:01:44 | systemctl stop keepalived di lb1 + stop mysql di db1 (primary), bersamaan | vip_pindah_s 1,20, primary_baru_s 1,20, shutdown_s 57,47, vip_kembali_s 3,60, rejoin_s 11,17 | 0/321 (0,00 s) | 0/80 (0,00 s) | 2/189 | 1/45 |

## Catatan scale-out (8, 9)

- **Langkah yang diukur** (dari Windows): `vagrant up <node>` → buka komentar barisnya di `hosts.ini` →
  `./scripts/ctrl.sh ansible-playbook playbooks/site.yml` (satu perintah, tanpa `--limit`/`--tags`). Selama itu
  probe + 3 drone berjalan dari ctrl (`matriks.py --amati`); CSV di `fase7/scaleout-*`. VM web4/db4 sudah pernah
  disiapkan di Fase 5 (paket terpasang), jadi `vagrant up` hanya boot dan site.yml tidak memasang ulang paket. Angka
  dari VM kosong ada di `fase5-scaleout.md` (111 s + 319 s untuk web4 + db4 sekaligus). `vagrant up` web4 (±57 s)
  diperkirakan dari waktu file log percobaan 1; percobaan ulangnya hanya menjalankan site.yml.
- **Hasil di node lama** (PLAY RECAP): web4 → lb1/lb2 `changed` = haproxy.cfg + reload, web1–3 = config.php
  (dashboard), ctrl = daftar node uji-api; db4 → db1–3 hanya `/etc/hosts`, ctrl = addInstance (clone 41 s,
  14:18:04–14:18:45). Data sinkron: jumlah baris telemetry yang dibaca lewat port baca Router sama di db1, db2, db4
  (13 457).
- **web4 percobaan 1 tidak dipakai** (`scaleout-web4`): template role app saya ubah saat site.yml sedang berjalan
  (kesalahan operator), sehingga task config.php gagal di 4 web. Diulang sebagai `scaleout-web4b`, lulus.
- **Tulis gagal saat scale-out bukan akibat langkah scale-out.** Semuanya timeout 2 s, saat task
  `common : Update cache apt` berjalan di 10–11 VM tepat setelah VM baru selesai boot: db4 pukul 14:16:35 dan
  14:16:57 (task berjalan 14:16:34–14:17:07), web4 percobaan 1 tujuh timeout 14:06:06–14:06:39. Pada detik yang
  sama kernel VM DB mencatat `workqueue: blk_mq_run_work_fn hogged CPU` (antrian disk VM tersendat). Pembanding:
  `apt update` paksa di semua node tanpa VM yang baru boot → 0/120 tulis gagal (`fase7/uji-apt-*`). Kesimpulan:
  laptop (11 VM; semua disk VM dan pagefile di satu SSD 256 GB; RAM bebas ±0,7 GB) kewalahan, sehingga commit
  MySQL (tulis ke disk) tertunda > 2 s. Clone db4 dan reload HAProxy sendiri tidak menggagalkan satu request pun.
  Di lab: beri jeda beberapa menit antara `vagrant up` dan site.yml; di produksi tiap server punya disk sendiri.
- **Scale-in** (`scale-in.yml -e remove_nodes=web4,db4`, 89 s): 0/521 baca, 0/315 tulis gagal; lalu baris
  dikomentari dan `vagrant halt web4 db4`. Perbaikan di Fase 7: scale-in sekarang juga menulis ulang daftar node
  di `config.php` (dashboard) dan `/etc/uji-api.json` (tombol uji). Sebelumnya web4/db4 tetap tercantum setelah
  di-halt, sehingga dashboard menampilkannya dan pengaman uji-api ("paling banyak 1 node mati per lapisan") akan
  menolak tombol Matikan di lapisan web/DB karena web4/db4 dianggap masih mati. Setelah perbaikan, tombol
  "Matikan web2" diterima dengan web4 dalam keadaan mati. Lalu site.yml dua kali: run 1 hanya mengubah
  `/etc/hosts` (baris web4/db4 dibuang) di 9 host; config.php, haproxy.cfg, dan uji-api.json tidak berubah, artinya
  hasil scale-in sama dengan keadaan sebelum web4/db4 ditambah. Run 2 `changed=0` di semua host.
