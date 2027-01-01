# Hasil pengujian

Simpan semua bukti di folder ini supaya laporan tinggal mengutip.

Penamaan: `fase<N>-<skenario>.<ext>`, misalnya:

- `fase2-benchmark.md` — ringkasan `tests/bench.sh` (skenario A/B/C ala P8)
- `fase3-keepalived-lb1-mati.csv` — output `python tests/probe.py --csv ...`
- `fase3-failover.md` — tabel detik gangguan 5 skenario P10
- `fase4-primary-mati.csv` — output `python tests/drone_sim.py --csv ...`
- `fase5-scaleout.md` — waktu provisioning web4/db4, output `status.yml`
- `fase6-mesh-ukur.md` / `.json` — tabel 5 skenario dari `playbooks/mesh-ukur.yml` (otomatis); analisisnya di `fase6-mesh.md`
- `fase7-matriks.md` — matriks 10 skenario di kondisi akhir (otomatis dari `tests/matriks.py`); data mentah
  `fase7/matriks.json`, `fase7/scaleout.json`, CSV baca/tulis per percobaan `fase7/<skenario>-r<n>-{baca,tulis}.csv`
- `fase8-fondasi.md` — start/stop lab, jam, halt bersih, pemeriksaan otomatis, pemulihan DB
- `fase9-failover-lb.md` — failover LB sebelum/sesudah dan kegagalan kasar (analisis); tabel lengkapnya
  `fase9-matriks.md` (otomatis dari `tests/matriks.py --folder fase9`); data mentah `fase9/` (config baru) dan
  `fase9/sebelum/` (config lama)
- `fase10-tulis-tanpa-hilang.md` — laporan tidak hilang/ganda, partisi DB, quorum hilang (analisis); tabel lengkapnya
  `fase10-matriks.md` (otomatis dari `tests/matriks.py --folder fase10`); data mentah `fase10/` (batas waktu Router
  baru) dan `fase10/sebelum/` (batas waktu bawaan). Kolom CSV tulis sejak Fase 10: `msg_id`, `umur_s`, status `antre`
- `fase11-backup-restore.md` — backup, restore, salah hapus, umur data, binlog rusak (analisis); tabel skenario salah hapus
  `fase11-matriks.md` (otomatis dari `tests/matriks.py --only salah-hapus --folder fase11`); data mentah `fase11/`
- `fase12-keamanan.md` — firewall, token drone, HTTPS, kuota, akun Router (analisis); matriks lengkap dengan firewall aktif
  `fase12-matriks.md` (otomatis dari `tests/matriks.py --folder fase12`); data mentah `fase12/`
- `fase13-dashboard.md` — dashboard tanpa internet, beban 1 dan 10 tab, peringatan, tampilan (analisis); gambarnya
  `fase13-*.png`; matriks singkat `fase13-matriks.md` (otomatis dari `tests/matriks.py --only web,db-primary --folder fase13`);
  data mentah `fase13/`
- `fase14-monitoring.md` — grafik dan log dibandingkan dengan matriks, ctrl mati, biaya RAM (analisis); gambarnya
  `fase14-1-garis-waktu.png`; matriks singkat `fase14-matriks.md` (otomatis dari `tests/matriks.py --only
  web,lb-haproxy,db-primary --folder fase14`); data mentah `fase14/` (`ctrl-mati-*.csv` dari `tests/ctrl_mati.sh`)
- `fase16-akhir.md` — pengaturan MySQL diubah tanpa henti, web4/db4 dengan firewall dan monitoring, semua skenario diukur
  ulang, asal setiap angka di laporan (analisis); matriks lengkap `fase16-matriks.md` (otomatis dari
  `tests/matriks.py --folder fase16`); data mentah `fase16/`: per percobaan matriks, `pengaturan-mysql-{sebelum,sesudah}.json`,
  `restart-buruk.json`, `scaleout.json` (web4/db4 ditambah dan dikeluarkan), `4node/` (gangguan dengan 11 VM), `grafik/`
  (HAProxy macet dan partisi diulang setelah aturan grafik diperbaiki), `ctrl-mati-*.csv`
- `uji-matriks.md` dan `uji/` — keluaran bawaan `tests/matriks.py` untuk uji coba, tidak ikut git
- `screenshot/` — tangkapan layar dashboard, stats HAProxy, terminal

Untuk tiap skenario, catat: waktu mulai, aksi yang dilakukan (perintah persis), hasil yang diharapkan,
hasil yang terjadi, dan angka (detik gangguan, request gagal).
