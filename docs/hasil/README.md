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
- `uji-matriks.md` dan `uji/` — keluaran bawaan `tests/matriks.py` untuk uji coba, tidak ikut git
- `screenshot/` — tangkapan layar dashboard, stats HAProxy, terminal

Untuk tiap skenario, catat: waktu mulai, aksi yang dilakukan (perintah persis), hasil yang diharapkan,
hasil yang terjadi, dan angka (detik gangguan, request gagal).
