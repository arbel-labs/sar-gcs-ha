# Roadmap — HA GCS Backend (Jarkom Lanjut)

Versi dasar (branch `main-project`) · Fase 1–7 selesai dan lulus (bukti di `docs/hasil/`). Fase 8–16 ada di branch
`final-party`.

Aturan main: satu fase dianggap selesai kalau semua **Cek lulus** terpenuhi, buktinya disimpan di
`docs/hasil/`, lalu di-commit. Jangan lompat fase, karena tiap fase berdiri di atas fase sebelumnya.
Semua perintah dijalankan dari Git Bash di root repo.

## Gambaran akhir

Client / simulator drone → VIP 192.168.10.10 (Keepalived) → HAProxy lb1/lb2 → web1–web3
(PHP + MySQL Router lokal) → InnoDB Cluster db1–db3. Semua VM dibuat Vagrant dan dikonfigurasi
Ansible dari VM ctrl. Menambah web4 / db4 = buka komentar 1 baris inventory + 1 perintah.

## Ringkasan fase

| Fase | Isi | Kode | Estimasi |
|---|---|---|---|
| 0 | Desain, scope, repo | `CLAUDE.md`, file ini | ½–1 hari |
| 1 | Fondasi lab: Vagrant + Ansible | `Vagrantfile`, `scripts/`, role `common` | 1–2 hari |
| 2 | Web tier + HAProxy | role `webserver`, `app`, `haproxy`, `app/` | 1–2 hari |
| 3 | HA load balancer: Keepalived + VIP | role `keepalived`, `tests/probe.py` | 1 hari |
| 4 | HA database: InnoDB Cluster + Router | role `mysql_*`, `innodb_cluster`, `tests/drone_sim.py` | 2–4 hari |
| 5 | Integrasi & scale-out satu perintah | `playbooks/site.yml`, inventory | 1–2 hari |
| 6 | (Opsional) Edge: mesh batman-adv + ECMP | `edge-mesh/` | 1–2 hari |
| 7 | Uji skenario, ukur, laporan, video | `docs/` | 2–3 hari |

---

## Fase 0 — Desain, scope, repo

Tujuan: keputusan besar dikunci sebelum ada yang dijalankan.

- [ ] Konfirmasi ke dosen: individu/kelompok, deadline, bagian mesh (P9) wajib atau tidak, bentuk pengumpulan (PDF, video, demo live).
- [ ] Cek RAM laptop (Task Manager → Performance → Memory). Lihat tabel sizing di bawah.
- [ ] Cek versi VirtualBox dan Vagrant saling kompatibel (`vagrant --version`, VirtualBox → Help → About).
- [ ] `git init`, `git add .`, commit pertama.

Sizing VM (sudah diatur di `Vagrantfile`):

| Node | RAM | Jumlah |
|---|---|---|
| ctrl | 1 GB | 1 |
| lb1, lb2 | 512 MB | 2 |
| web1–web3 (+web4) | 512 MB | 3 (+1) |
| db1–db3 (+db4) | 1 GB | 3 (+1) |

Total stack inti ±6,5 GB khusus VM. Rencana B kalau RAM laptop cuma 8 GB: hapus web3 dari Vagrantfile dan
inventory, nyalakan web4/db4 hanya saat demo scale-out, atau bagi VM ke laptop anggota lain (bridged network
lewat router/switch yang sama; uji dulu sebelum hari demo).

**Cek lulus:** RAM cukup atau rencana B dipilih · commit pertama ada.

## Fase 1 — Fondasi lab (Vagrant + Ansible)

Tujuan: semua VM hidup dengan IP statis, dan ctrl bisa SSH tanpa password ke semua node.

- [x] Uji 1 VM dulu: `vagrant up ctrl`. Kalau WSL2 aktif, VirtualBox biasanya berjalan di atas Hyper-V (lebih lambat); kalau VM gagal boot atau sangat lemot, beresin di sini dulu.
- [x] `vagrant up` untuk sisanya (ctrl sudah membuat SSH key + vault di `.lab/`).
- [x] Jalankan role `common` (`/etc/hosts`, timezone, paket dasar).

```bash
vagrant up ctrl
vagrant up
./scripts/ctrl.sh ansible all -m ping
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common   # kedua kali
```

**Cek lulus:**
- `vagrant status` → 9 VM running (web4/db4 memang belum)
- `ansible all -m ping` → semua SUCCESS
- run kedua `--tags common` → `changed=0`

## Fase 2 — Web tier + HAProxy (P8 → P10)

Tujuan: request ke lb1 dibagi round robin ke web1–web3; web yang mati otomatis dilewati.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common,web,haproxy
./tests/lb_distribution.sh http://192.168.10.11/whoami.php 30
```

- [x] Buka `http://192.168.10.11` (dashboard; DB memang belum ada) dan `http://192.168.10.11:8404/stats`.
- [x] Matikan satu web: `vagrant ssh web2 -c "sudo systemctl stop apache2"`, ulangi uji distribusi, nyalakan lagi.
- [x] Benchmark 3 skenario (P8):
  `./scripts/ctrl.sh env LB_URL=http://192.168.10.11 bash /vagrant/tests/bench.sh normal` lalu ulangi dengan web2 mati (`... bench.sh web2-mati`).

**Cek lulus:**
- 30 request terbagi ±rata ke web1/2/3
- web2 dimatikan → stats HAProxy menandai DOWN, semua request tetap 200; dinyalakan → UP lagi
- hasil benchmark tersimpan di `docs/hasil/`

## Fase 3 — HA load balancer (P10)

Tujuan: satu alamat (VIP) yang tetap hidup walau lb1 mati.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags keepalived
./scripts/ctrl.sh ansible-playbook playbooks/status.yml
python tests/probe.py --csv docs/hasil/fase3-<skenario>.csv     # jalan terus selama skenario, Ctrl+C di akhir
python tests/probe.py --duration 30 --csv docs/hasil/fase3-<skenario>.csv   # atau berhenti sendiri setelah 30 s
```

**Cek lulus** (5 skenario modul P10, sambil `probe.py` jalan):
1. Normal → `status.yml` menunjukkan lb1 MEMEGANG VIP
2. `vagrant ssh lb1 -c "sudo systemctl stop keepalived"` → VIP pindah ke lb2
3. `vagrant ssh lb1 -c "sudo systemctl stop haproxy"` (keepalived lb1 hidup) → priority turun, VIP pindah ke lb2
4. Nyalakan lagi service lb1 → VIP kembali ke lb1 (preempt)
5. `vagrant ssh web1 -c "sudo systemctl stop apache2"` → HAProxy berhenti mengirim ke web1

Catat detik gangguan tiap skenario (ringkasan `probe.py`) → `docs/hasil/fase3-failover.md`.

## Fase 4 — HA database (P11)

Tujuan: data tetap bisa ditulis walau primary DB mati.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags db,router,app
./scripts/ctrl.sh ansible-playbook playbooks/status.yml
python tests/drone_sim.py --csv docs/hasil/fase4-<skenario>.csv
```

Isi yang dijalankan: repo resmi MySQL → MySQL Server di db1–db3 → (dari ctrl) `dba.configureInstance`,
`dba.createCluster` di db1, `addInstance` db2/db3 dengan clone → database `gcs`, tabel `telemetry`, user aplikasi →
MySQL Router di tiap web.

**Cek lulus:**
- `status.yml` → 3 member ONLINE, 1 PRIMARY
- Dashboard `http://192.168.10.10` menampilkan "DB primary" dan tabel telemetry terisi saat `drone_sim.py` jalan
- Matikan primary saat `drone_sim.py` jalan: `vagrant ssh db1 -c "sudo systemctl stop mysql"` → kolom `→dbX`
  berganti ke primary baru dan data tetap masuk; catat tulis gagal + lama gangguan
- Nyalakan lagi (`sudo systemctl start mysql`) → db1 biasanya rejoin sendiri sebagai SECONDARY
  (`group_replication_start_on_boot`); kalau tidak, `site.yml --tags cluster` menjalankan `rejoinInstance`
- `vagrant halt` semua lalu `vagrant up` → `playbooks/db-recover.yml` menghidupkan cluster lagi

## Fase 5 — Integrasi & scale-out satu perintah

Tujuan: membuktikan infrastruktur sebagai kode.

```bash
# web4 / db4: buka komentar barisnya di ansible/inventory/hosts.ini, lalu
vagrant up web4 db4
./scripts/ctrl.sh ansible-playbook playbooks/site.yml

# mengeluarkan lagi (demo bisa diulang, RAM kembali longgar):
./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4
# lalu komentari lagi baris web4/db4 di hosts.ini, dan vagrant halt web4 db4
```

- [x] `site.yml` run kedua → `changed=0`
- [x] Uji dari nol: `vagrant destroy -f lb1 lb2 web1 web2 web3 db1 db2 db3` → `vagrant up` → `site.yml`; catat waktu total (ctrl tidak perlu ikut dihancurkan).

**Cek lulus:**
- web4 muncul di backend HAProxy kedua LB (`status.yml`) dan menerima request (`lb_distribution.sh`)
- db4 masuk cluster: `status.yml` → 4 ONLINE, quorum butuh 3 (toleransi gagal tetap 1 node)
- Skenario gabungan: db4 join, lalu primary dimatikan → layanan tetap jalan

## Fase 6 — (Opsional) Edge: drone → GCS lewat mesh + ECMP (P9)

Tujuan: trafik 3 drone (video, telemetri, deteksi objek) tidak menumpuk di satu relay.
Langkah lengkap ada di `edge-mesh/README.md`. Selesai 2026-12-15, bukti: `docs/hasil/fase6-mesh.md`.

- [x] Topologi A (sumber) — B, C (relay) — D (gateway ke 192.168.10.0/24) dalam satu VM `edge` (A/B/C =
  network namespace, D = VM-nya), role `edge_mesh`, `playbooks/edge-mesh.yml`. Server iperf3 di D.
- [x] Skenario single path vs ECMP 1:1 vs weighted; ukur throughput, latensi, loss/delay, trafik per relay
  (`playbooks/mesh-ukur.yml`, alat `mesh-ukur`).
- [x] Pertanyaan lanjutan modul (B 20 Mbps, C 5 Mbps): `edge-mesh shape 20mbit 5mbit`, ECMP 1:1 vs 4:1.

**Cek lulus:** tabel 3 skenario + counter relay membuktikan trafik terbagi. ✅ ECMP 1:1: 32 flow → B 17 / C 15,
counter relay 53 / 47 %, TCP 18,6 → 37,7 Mbit/s, loss video 34 % → 0 %. B20/C5: loss 21,9 % (1:1) → 0 % (4:1).
Run kedua `edge-mesh.yml` `changed=0`; mesh terbangun lagi setelah reboot.

## Fase 7 — Uji, ukur, dokumentasi

- [x] Jalankan ulang matriks skenario di kondisi akhir; semua bukti (output, CSV, screenshot) di `docs/hasil/`.
  Hasil: `docs/hasil/fase7-matriks.md` (otomatis dari `tests/matriks.py`, 3× tiap skenario gangguan).
- [x] Laporan (Word) mengikuti struktur & rubrik modul P8/P10: topologi sebelum–sesudah, config HAProxy/Keepalived, inventory & playbook, bukti failover, analisis.
  Versi finalnya disimpan lokal, tidak di-push.
- [x] Jawab pertanyaan analisis modul dari `docs/catatan-analisis.md` (Bab 5 laporan).
- [x] Video demo: VIP failover live, failover primary DB, tambah web4/db4 dengan 1 perintah (disimpan lokal).
  Failover bisa dipicu dari dashboard (Panduan → Uji failover, mode Detail menampilkan perintah yang dijalankan).

| # | Skenario | Harapan | Metrik |
|---|---|---|---|
| 1 | Normal | round robin 3 web | distribusi request |
| 2 | web2 mati | tetap 200, web2 DOWN | request gagal |
| 3 | Keepalived lb1 mati | VIP pindah ke lb2 | detik gangguan |
| 4 | HAProxy lb1 mati | VIP pindah ke lb2 | detik gangguan |
| 5 | lb1 pulih | VIP kembali ke lb1 | detik gangguan |
| 6 | Primary DB mati | primary baru, tulis lanjut | tulis gagal, detik gangguan |
| 7 | DB lama pulih | rejoin sebagai secondary | waktu rejoin |
| 8 | Tambah web4 | masuk backend 2 LB | waktu provisioning |
| 9 | Tambah db4 | 4 ONLINE, data sinkron | waktu provisioning |
| 10 | lb1 + primary DB mati bersamaan | layanan tetap jalan | detik gangguan |

---

## Pola kerja dengan Claude Code (tiap fase)

1. Plan mode, lalu: "Baca `docs/ROADMAP.md` bagian Fase N dan kode yang terkait. Buat rencana: perintah yang akan dijalankan, kemungkinan error, dan cara verifikasi Cek lulus. Jangan ubah file dulu."
2. Review rencananya, koreksi kalau perlu, lalu setujui.
3. "Jalankan Fase N. Kalau ada error, cari akar masalahnya, perbaiki di role/template (bukan manual di VM), lalu ulangi sampai semua Cek lulus terpenuhi. Tunjukkan output-nya."
4. "Jelaskan konfigurasi Fase N dengan bahasa sederhana + analogi, lalu catat poin pentingnya di `docs/catatan-analisis.md`."
5. Commit (`fase N: ...`), lalu `/clear` sebelum fase berikutnya.
