# Roadmap — HA GCS Backend (Jarkom Lanjut)

v11 · 1 Jan 2027 · Fase 1–14 dan 16 selesai dan lulus (bukti di `docs/hasil/`). Fase 15 (beberapa laptop, opsional)
dilewati; alasannya ada di bagiannya.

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
| 8 | Fondasi: start/stop, jam (chrony), halt bersih, kunci versi, CI | `scripts/`, role `common`, `.github/` | 1 sesi |
| 9 | Failover LB lebih cepat + uji kegagalan keras LB | role `keepalived`, `tests/matriks.py` | 1–2 sesi |
| 10 | Tulis tanpa kehilangan data + partisi DB | `app/api/`, `app_schema.js`, `tests/` | 2 sesi |
| 11 | Backup, restore, umur data | role baru `backup` (ctrl) | 1–2 sesi |
| 12 | Keamanan: firewall, token drone, HTTPS | role baru `firewall`, `haproxy`, `app/` | 2 sesi |
| 13 | Dashboard GCS: peta offline, peringatan, performa | `app/`, `scripts/peta.sh`, `tests/layar.mjs` | 2 sesi |
| 14 | Monitoring + log terpusat | role `monitoring_node`, `monitoring`, `tests/monitoring.py` | 1–2 sesi |
| 15 | (Opsional, dilewati) Multi-laptop | `Vagrantfile`, inventory | – |
| 16 | Ukur ulang + dokumentasi akhir | `docs/` | 1–2 sesi |

Laporan pengembangan (Fase 8–16): `docs/laporan/Laporan_Pengembangan_HA_GCS.docx`, diperbarui di akhir tiap
fase. Disimpan lokal saja (`.git/info/exclude`), tidak di-push, sama seperti laporan proyek akhir.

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
| ctrl | 1,25 GB (1 GB sampai Fase 13) | 1 |
| lb1, lb2 | 384 MB (512 MB sampai Fase 13) | 2 |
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
./tests/lb_distribution.sh https://192.168.10.11/whoami.php 30
```

- [x] Buka `https://192.168.10.11` (dashboard; DB memang belum ada) dan `http://192.168.10.11:8404/stats`.
- [x] Matikan satu web: `vagrant ssh web2 -c "sudo systemctl stop apache2"`, ulangi uji distribusi, nyalakan lagi.
- [x] Benchmark 3 skenario (P8):
  `./scripts/ctrl.sh env LB_URL=https://192.168.10.11 bash /vagrant/tests/bench.sh normal` lalu ulangi dengan web2 mati (`... bench.sh web2-mati`).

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
- Dashboard `https://192.168.10.10` menampilkan "DB primary" dan tabel telemetry terisi saat `drone_sim.py` jalan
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
  `docs/laporan/Laporan_Proyek_Akhir_HA_GCS.docx` + PDF (versi final disimpan lokal, tidak di-push).
- [x] Jawab pertanyaan analisis modul dari `docs/catatan-analisis.md` (Bab 5 laporan).
- [x] Video demo: VIP failover live, failover primary DB, tambah web4/db4 dengan 1 perintah (disimpan lokal).
  Alur rekaman + dialog: `docs/naskah-video.md`.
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

# Pengembangan lanjutan (Fase 8–16)

Titik awal = hasil `docs/hasil/fase7-matriks.md`. Hasil Fase 7 tidak ditimpa: hasil baru disimpan sebagai
`docs/hasil/faseN-*.md`, supaya laporan bisa menunjukkan **sebelum → sesudah**. Kelemahan yang terukur di Fase 7:
HAProxy lb1 mati = 5,3 s gangguan (78 baca + 54 tulis gagal), primary DB mati = 8 dari 585 tulis gagal, belum ada
backup, belum ada firewall/HTTPS/autentikasi API, jam antar VM bisa selisih ±1 s, dan `vagrant halt` memaksa mati
sebagian VM.

## Fase 8 — Fondasi dan jaring pengaman

Tujuan: lab gampang dinyalakan dan dimatikan dengan benar, jam semua node sama, versi terkunci, dan setiap
perubahan dicek otomatis sebelum dijalankan di VM. Selesai 2026-12-26, bukti: `docs/hasil/fase8-fondasi.md`.

- [x] README sesuai keadaan sekarang (hasil Fase 1–7, cara start/stop, roadmap lanjutan).
- [x] `scripts/start.sh`: `vagrant up` VM inti → tunggu semua bisa di-ping Ansible → `db-recover.yml` (aman walau
  cluster sudah ONLINE) → `status.yml`. `scripts/stop.sh`: menolak kalau web4/db4 masih di inventory (scale-in dulu),
  lalu `vagrant halt`. Ditambah dari hasil uji: cek ruang disk, reset `eth1` yang macet, `services.yml`, penilaian
  `[SIAP]`/`[PERHATIAN]` (termasuk jam), port SSH tetap per VM, opsi pemulihan DB saat GTID antar node tidak cocok.
- [x] Jam: chrony di semua node. ctrl = server NTP lab (sumber pool internet, cadangan jam lokal), node lain sinkron
  ke ctrl. Sinkron jam VirtualBox Guest Additions dimatikan supaya tidak rebutan; `makestep` supaya VM yang
  di-resume dari keadaan *saved* langsung dibetulkan jamnya.
- [x] `vagrant halt` tanpa "Forcing shutdown": cari penyebabnya (log konsol serial VM ke file), lalu perbaiki atau
  naikkan `graceful_halt_timeout`. Penyebab: /vagrant ter-mount dua lapis (fstab + `vagrant up`) →
  `config.vm.allow_fstab_modification = false`; `graceful_halt_timeout` tidak perlu dinaikkan.
- [x] Kunci versi: `config.vm.box_version`; versi alat yang teruji dicatat di README.
- [x] `scripts/lint.sh`: yamllint, ansible-lint, `--syntax-check`, `php -l`, shellcheck, py_compile. Dijalankan di
  ctrl dan di GitHub Actions (`.github/workflows/ci.yml`). ctrl memasang alat yang sama dengan CI (termasuk haproxy,
  keepalived, node), jadi tidak ada pemeriksaan yang dilewati; `keepalived -t` dijalankan sebagai root.

```bash
./scripts/start.sh
./scripts/ctrl.sh ansible all -b -a "chronyc tracking"
./scripts/ctrl.sh bash /vagrant/scripts/lint.sh
./scripts/stop.sh
```

**Cek lulus:**
- Dari keadaan VM campur (sebagian mati, sebagian *saved*): `./scripts/start.sh` → VIP di lb1, 3 web UP, 3 DB ONLINE
  tanpa langkah manual
- `chronyc tracking` di semua node tersinkron, selisih < 10 ms; `chronyc sources` di node → ctrl
- `./scripts/stop.sh` → semua VM poweroff tanpa "Forcing shutdown"
- `site.yml` run kedua → `changed=0`
- `scripts/lint.sh` lulus di ctrl; CI hijau setelah push (push hanya dengan izin)

✅ ctrl menyala + lb1/web1 *saved* + 6 VM mati → `[SIAP]` dalam 418 s tanpa langkah manual. Jam: selisih terbesar
terhadap ctrl 1–2 ms, 8 node `^* 192.168.10.40`. 48 dari 48 halt bersih (sebelumnya 4 dari 9 dipaksa mati, 363 s).
`site.yml` `changed=0` di 9 host. `lint.sh` lulus di ctrl (10 pemeriksaan, tanpa `[SKIP]`). CI run 1 dan 2
gagal (`keepalived -t` tanpa root; Ansible bawaan runner menutupi Ansible apt), diperbaiki; run 3 hijau.

## Fase 9 — Failover LB lebih cepat + uji kegagalan keras LB

Tujuan: HAProxy mati tidak lagi menyebabkan gangguan 5 s, dan perilaku saat kegagalan "kasar" diketahui. Selesai
2026-12-28, bukti: `docs/hasil/fase9-failover-lb.md`.

- [x] `vrrp_track_process` untuk haproxy tanpa weight: proses hilang → instance FAULT → lb1 langsung melepas VIP.
  `chk_haproxy` (curl, weight −60) tetap untuk HAProxy yang hidup tapi macet, jadi hitungan 150 − 60 = 90 (P10)
  tetap berlaku.
- [x] Uji HAProxy macet (`kill -STOP`) → VIP pindah lewat jalur priority.
- [x] Skenario baru: keepalived di-kill paksa (crash, tidak sempat pamit), VM lb1 mati mendadak (`VBoxManage
  controlvm ... poweroff`, dari laptop), split brain (VRRP antar LB diblokir → dua MASTER). Ditambah dari hasil uji:
  `higher_prio_send_advert`, karena client tersangkut ±55 s di separuh pemulihan split brain.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags keepalived
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only lb-haproxy,lb-macet,lb-crash,split-brain
./tests/lb_mati_listrik.sh 3        # dari Git Bash di laptop
```

**Cek lulus:**
- `matriks.py --only lb-haproxy` 3×: VIP pindah ≤ 1,5 s (Fase 7: 5,6 s)
- HAProxy macet → VIP pindah lewat priority; journal lb2 mencatat advert priority 90
- Skenario baru terukur 3× dan dijelaskan di `catatan-analisis.md`; skenario Fase 7 lain tidak memburuk

✅ HAProxy lb1 mati: VIP pindah 1,14–1,18 s (sebelumnya 5,55–6,49 s), tulis gagal 57 → 0. HAProxy macet: pindah lewat
priority 90 (3 advert di journal lb2), ±8 s. Keepalived crash total 0 request gagal; proses VRRP crash dan VM lb1 mati
listrik ±3 s. Split brain: client tersangkut 4 dari 8 → 0 dari 8. Skenario Fase 7 tidak memburuk. `site.yml` run kedua
`changed=0`, `lint.sh` lulus di ctrl.

## Fase 10 — Tulis tanpa kehilangan data + partisi DB

Tujuan: tidak ada laporan drone yang hilang atau tersimpan ganda saat primary pindah. Selesai 2026-12-28, bukti:
`docs/hasil/fase10-tulis-tanpa-hilang.md`.

- [x] Kolom `msg_id` (UUID dari pengirim) + UNIQUE: kirim ulang dengan `msg_id` yang sama tidak membuat data dobel.
  Pengirim lama tanpa `msg_id` tetap diterima.
- [x] `telemetry.php` mencoba ulang untuk error khas failover (tiap 0,3 s, paling lama 1,5 s), selaras dengan batas
  waktu drone (2 s).
- [x] `drone_sim.py` dan simulasi di dashboard: antrean kirim ulang (*store-and-forward*).
- [x] `consistency = BEFORE_ON_PRIMARY_FAILOVER` (sudah bawaan MySQL 8.4, sekarang dijaga role); validasi rentang
  lat/lon/baterai; pesan error umum ke klien, detailnya ke log server.
- [x] Skenario partisi: primary diisolasi dari dua node lain → minoritas tidak bisa commit, mayoritas memilih
  primary baru; setelah pulih data identik. Ditambah dari hasil uji: batas waktu Router 2 s, karena sebagian web terus
  mengirim ke node yang terputus.
- [x] `db-recover.yml` memulihkan quorum yang hilang tanpa langkah manual, kalau semua node DB terjangkau. Dua VM DB
  dijeda bersamaan ternyata sembuh sendiri; yang butuh pemulihan adalah kalau ada MySQL yang ikut crash atau macet
  (skenario `db-quorum`).

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags cluster,router,app
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only db-primary,gabungan,db-partisi,db-quorum
```

**Cek lulus:**
- `matriks.py --only db-primary,gabungan` 3×: semua `msg_id` yang dikirim drone ada tepat 1× di DB (0 hilang, 0 dobel)
- Partisi: node terisolasi tidak menerima tulis, mayoritas lanjut, setelah pulih `gtid_executed` sama
- Data lama utuh setelah perubahan tabel; run kedua `changed=0`

Hasil: 4.842 laporan dibuat di 18 percobaan, 0 hilang, 0 ganda; isi tabel dan GTID ketiga node sama di semua percobaan.
Primary terputus: 54 tulis langsung dicoba di node itu, 0 diterima; primary baru di detik 22; laporan paling lama
tertahan 32–33 s → 22 s setelah batas waktu Router diubah. Quorum hilang pulih lewat `db-recover.yml` dalam 147–156 s.
Dua VM DB dijeda: playbook menolak, lalu `start.sh` `[SIAP]`. 26.505 baris lama sama persis. `site.yml` run kedua
`changed=0`, `lint.sh` lulus di ctrl.

## Fase 11 — Backup, restore, umur data

Tujuan: data bisa dikembalikan setelah salah hapus, hal yang tidak bisa dilakukan HA. Selesai 2026-12-30, bukti:
`docs/hasil/fase11-backup-restore.md`.

- [x] Backup terjadwal (systemd timer di ctrl) dari SECONDARY, 8 salinan terbaru + 14 harian; binlog disimpan MySQL 30
  hari untuk *point-in-time recovery*. Yang disalin database `gcs` (`util dump-schemas`), bukan seluruh instance: akun
  dan metadata cluster dibuat ulang Ansible, dan akun backup jadi tidak perlu membaca hash password.
- [x] Uji restore ke schema terpisah, bandingkan jumlah baris dan checksum (`restore.yml -e uji=true`).
- [x] Sebelum backup, periksa binlog tiap node utuh (`mysqlbinlog` semua berkas). Binlog rusak berarti node itu
  diisi ulang lewat clone (kejadian Fase 8: binlog db1 rusak setelah disk laptop penuh). Node yang masih ONLINE bisa
  diisi ulang tanpa mematikan layanan: `db-recover.yml -e db_recover_reclone_online=true`.
- [x] Demo salah hapus: `DELETE` sengaja → pulihkan ke detik sebelum `DELETE` (dump + binlog), juga untuk `TRUNCATE` dan
  tabel yang hilang. Skenario baru `salah-hapus` di `matriks.py`.
- [x] Batas umur data telemetry 30 hari, dijalankan systemd setelah backup sukses, jadi tidak punya timer sendiri. Bukan
  EVENT MySQL (di Group Replication event tersalin dalam keadaan nonaktif, jadi setelah failover pembersihan berhenti
  diam-diam).

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags db,cluster,backup
./scripts/ctrl.sh ansible-playbook playbooks/restore.yml -e uji=true
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only salah-hapus
```

**Cek lulus:**
- Restore → jumlah baris + checksum sama dengan sumber
- Baris yang dihapus kembali, baris yang masuk setelah `DELETE` tidak hilang
- Timer backup dan umur data tercatat jalan di journal; run kedua `changed=0`

Hasil: salah hapus 3 putaran selagi drone mengirim, 183 laporan dihapus dan 183 kembali dalam 26–44 s; 636 laporan
dibuat, 0 hilang, 0 ganda. Backup terakhir dibuka di schema terpisah: 35.901 baris, SHA-256 sama di ketiga node.
Setelah lab dinyalakan lagi, backup jalan sendiri 10 menit sejak ctrl menyala, disusul umur data. Binlog satu
SECONDARY yang sengaja dirusak terdeteksi, dan node-nya diisi ulang dalam 55 s tanpa laporan hilang. 35.028 laporan
lama sama persis. `site.yml` run kedua `changed=0`, `lint.sh` lulus di ctrl.

## Fase 12 — Keamanan

Tujuan: hanya lalu lintas yang dibutuhkan yang diizinkan, dan hanya drone sah yang bisa mengirim laporan. Selesai
2026-12-30, bukti: `docs/hasil/fase12-keamanan.md`.

- [x] Role `firewall` (nftables) per peran. eth0 (NAT Vagrant) tetap boleh SSH supaya `vagrant ssh` tidak
  terkunci; dipasang satu node demi satu dengan cek koneksi, dan node kembali sendiri ke aturan lama kalau ceknya gagal.
  Daftar portnya memakai PR #1 di GitHub (firewall `ufw`) sebagai acuan; PR itu sendiri tidak digabung.
- [x] Token per drone untuk `POST /api/telemetry.php` + rate limit di HAProxy (stick-table → 429). Yang ada di vault satu
  kunci; token tiap drone dihitung dari kunci itu dan nama drone-nya.
- [x] HTTPS di HAProxy dengan CA lab; uji-api ikut HTTPS (browser memblokir panggilan http dari halaman https).
- [x] MySQL Router dibootstrap dengan akun khusus, password tidak lewat argumen perintah.
- [x] Sisa Fase 11: pemulihan salah hapus menyimpan banyak laporan per commit, dan binlog tidak lagi membesar saat lab
  diam (Router menulis tanda hadir tiap 300 s, bukan ±7 s).

```bash
vagrant provision ctrl                                            # lab lama: menambah rahasia baru ke vault
./scripts/ctrl.sh ansible-playbook playbooks/site.yml
./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py port token banjir pindah
```

**Cek lulus:**
- Port scan dari laptop dan ctrl: hanya port yang diizinkan terbuka di tiap peran
- Telemetry tanpa token → 401, token salah → 403, banjir request → 429 tanpa mengganggu drone lain
- Dashboard + tombol uji jalan lewat HTTPS
- Matriks Fase 7 tetap lulus dengan firewall aktif

Hasil: dari 72 pasangan node dan dari laptop, hanya port yang diizinkan yang terbuka. Tiga aturan firewall yang sengaja
salah dibatalkan sendiri. Satu drone yang membanjiri dengan 4.991 kiriman hanya diteruskan 100, dan 48 dari 48 laporan
drone lain masuk. Matriks 40 percobaan dengan semuanya aktif: 6.336 laporan dibuat, 0 hilang, 0 ganda. Binlog saat lab
diam turun dari ±32 menjadi 0,5 MB per jam. Setelah lab dimatikan dan dinyalakan lagi, firewall dan HTTPS aktif sendiri
(`[SIAP]` dalam 576 s), dan uji token, HTTPS, dan port lulus lagi. `site.yml` sesudahnya `changed=0`, `lint.sh` lulus. Yang
belum diuji: VM yang benar-benar baru (web4, db4) dengan firewall.

## Fase 13 — Dashboard GCS dan performa

Tujuan: dashboard tetap berguna di lapangan tanpa internet dan tidak membebani server walau dibuka banyak orang. Selesai
2026-12-30, bukti: `docs/hasil/fase13-dashboard.md`.

- [x] Peta offline: area operasi diunduh sekali sebagai satu file (PMTiles, `scripts/peta.sh`) dan dilayani Apache. Tidak
  menyedot tile dari tile.openstreetmap.org (kebijakan OSM melarang unduhan massal untuk pemakaian offline).
- [x] Peringatan aktif: baterai < 20 %, drone hilang kontak, sinyal lemah. Batasnya variabel di role `app`.
- [x] Ekspor jejak terbang (CSV/GPX): klik drone di dashboard, atau `api/jejak.php`.
- [x] Polling berhenti saat tab tersembunyi; `status.php` di-cache 1 s per web (APCu); `COUNT(*)` seluruh tabel hanya
  sekali per menit.
- [x] Mode terang/kontras tinggi untuk luar ruangan. Kontras mode gelap dan warna grafik ikut dibetulkan.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags web,app
./scripts/ctrl.sh python3 /vagrant/tests/beban_dashboard.py
node tests/layar.mjs
```

**Cek lulus:**
- Dashboard dan peta jalan dengan internet laptop diputus
- Semua menu muat tanpa scroll dari 360×620 sampai 1920×940, mode Sederhana dan Detail
- 10 tab terbuka → query DB per detik tidak naik 10× (ukur sebelum/sesudah)

Hasil: sepuluh tab membebani database 2,6 kali satu tab (sebelumnya 9,4 kali), dan balasannya turun dari 70 menjadi 15 ms.
Dengan browser yang hanya boleh menghubungi lab dan internet kesembilan VM diputus, dashboard dan petanya tetap lengkap. 312
tampilan muat tanpa scroll. Matriks singkat (web mati, database utama mati): 948 laporan dibuat, 0 hilang, 0 ganda. Saat
database utama mati dengan sepuluh dashboard terbuka, 950 dari 950 permintaan status berhasil. `site.yml` sesudahnya
`changed=0`, `lint.sh` lulus. Belum dicoba: mencabut kabel LAN laptop (`node tests/layar.mjs luar --kabel`).

## Fase 14 — Monitoring dan log terpusat

Tujuan: kejadian failover terlihat sebagai grafik, log semua VM terbaca dari satu tempat. Selesai 2026-12-31, bukti:
`docs/hasil/fase14-monitoring.md`.

- [x] Prometheus di ctrl + pengumpul data (VM, HAProxy, MySQL, dan layanan dari sisi client), Grafana dengan satu garis waktu
  untuk semua server. Riwayat 30 hari. Jumlah RAM semua VM tidak bertambah: ctrl naik ke 1,25 GB, diambil dari kedua LB.
- [x] Log semua VM dikirim ke ctrl (rsyslog + RELP) dan dibaca urut waktu dengan `gcs-log`. Selama ctrl mati, log menunggu di
  VM-nya.
- [x] Sisa Fase 13: dashboard dicoba dengan 100 drone, dan suara peringatan diuji di tab yang sudah diperlambat browser.

```bash
vagrant provision ctrl                 # dua password baru di vault
vagrant reload ctrl lb1 lb2            # RAM baru; satu per satu kalau lab sedang dipakai
./scripts/ctrl.sh ansible-playbook playbooks/site.yml
./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py
./tests/ctrl_mati.sh
```

**Cek lulus:**
- Saat matriks jalan, grafik memperlihatkan VIP pindah dan database utama berganti, pada waktu yang dicatat matriks
- Log Keepalived lb1 dan lb2 terbaca berurutan dari ctrl
- ctrl mati: tidak ada permintaan yang gagal, tidak ada laporan yang hilang
- Hanya port yang dibutuhkan yang terbuka, `site.yml` `changed=0`, `lint.sh` dan CI lulus

Hasil: di matriks 9 percobaan (web mati, HAProxy mati, database utama mati), 18 dari 18 kejadian terlihat di grafik pada waktu yang
dicatat matriks (selisih paling jauh 2,8 detik), dan 54 catatan Keepalived kedua LB di ctrl sama persis dengan jurnal di VM-nya.
1.209 laporan dibuat, 0 hilang, 0 ganda. ctrl dimatikan selagi drone mengirim: 0 kiriman gagal, dan log yang tertahan sampai semua
setelah ctrl menyala. Monitoring memakai ±400 MB di ctrl; jumlah RAM semua VM tetap. `site.yml` sesudahnya `changed=0`, `lint.sh`
lulus. Belum diuji: web4 dan db4 dengan firewall dan monitoring aktif (Fase 16).

## Fase 15 — (Opsional) Multi-laptop: dilewati

Tujuan: server cadangan ada di mesin fisik lain, supaya satu laptop mati pun layanan tetap jalan.

Dilewati (keputusan 2026-12-31). Alasannya:

- Target proyek adalah layanan tetap jalan walau 1 LB, 1 web, atau 1 DB mati. Itu sudah dibuktikan di Fase 3–14, dan
  caranya tidak bergantung pada berapa laptop yang menjalankan VM-nya.
- Butuh tiga laptop, bukan dua. Database memutuskan lewat mayoritas (2 dari 3). Dengan dua laptop, salah satunya pasti
  memegang dua node DB; kalau laptop itu yang mati, laporan tidak bisa disimpan lagi.
- Butuh jaringan kabel. Lewat Wi-Fi, semua VM harus menumpang alamat kartu Wi-Fi laptopnya, padahal perpindahan VIP
  mengandalkan pengumuman alamat kartu yang baru.
- Bergantung pada laptop, waktu, dan tempat anggota lain.

**Batas yang tersisa karena keputusan ini:** kesembilan VM berjalan di satu laptop. Kalau laptop itu mati, semuanya ikut mati,
termasuk cadangannya, seperti ban serep yang disimpan di mobil yang sama. Yang dibuktikan proyek ini adalah cara server
saling menggantikan, bukan ketahanan terhadap matinya mesin fisik. Di penerapan nyata, server yang saling menggantikan ditaruh
di mesin dan sumber listrik yang berbeda; rencana IP, role, dan pengujiannya tetap sama.

Kalau suatu saat dikerjakan:

- [ ] Kartu jaringan lab diganti dari `private_network` ke bridged, rencana IP tetap.
- [ ] VM dibagi supaya tidak ada laptop yang memegang dua anggota lapisan yang sama: laptop 1 `ctrl lb1 web1 db1` (±3,1 GB),
  laptop 2 `lb2 web2 db2` (±1,9 GB), laptop 3 `web3 db3` (±1,5 GB).
- [ ] Uji: cabut daya lalu kabel satu laptop saat drone mengirim.

**Cek lulus:** satu laptop mati → layanan tetap jalan, angka gangguan tercatat.

## Fase 16 — Ukur ulang dan dokumentasi akhir

Tujuan: semua hasil diukur ulang di kondisi akhir, dan setiap angka di laporan bisa ditelusuri ke berkasnya. Selesai 2027-01-01, bukti:
`docs/hasil/fase16-akhir.md`.

- [x] Semua skenario gangguan diukur ulang 3× dengan firewall, HTTPS, token, dan monitoring aktif, lalu dibandingkan dengan Fase 7.
- [x] web4 dan db4 ditambah, diuji, dan dikeluarkan lagi dengan firewall dan monitoring aktif (belum pernah sejak Fase 12).
- [x] Mengubah pengaturan MySQL me-restart node DB satu demi satu, database utama paling akhir. Dulu ketiganya bersamaan.
- [x] README, `catatan-analisis.md`, `CLAUDE.md` diperbarui.
- [x] Laporan pengembangan (docx) final.
- [ ] Putuskan video: tetap, rekaman tambahan, atau rekam ulang.

```bash
./scripts/ctrl.sh ansible-playbook playbooks/db-restart.yml   # restart ketiga MySQL, layanan tetap jalan
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py           # semua skenario 3x (±40 menit)
./tests/lb_mati_listrik.sh 3 --folder uji
```

**Cek lulus:** setiap angka di laporan bersumber dari file di `docs/hasil/`.

Hasil: 46 percobaan dari 16 skenario, 7.350 laporan dibuat, 0 hilang, 0 ganda. HAProxy mati: VIP pindah 1,2 detik (Fase 7: 5,6).
Mengubah pengaturan MySQL tidak lagi menghentikan penyimpanan (dulu 127 dan 132 detik): 0 dari 834 kiriman gagal. web4 dan db4
ditambahkan sekaligus dengan satu perintah (615 detik, 0 laporan hilang), dan db4 sempat mengambil alih sebagai database utama dalam
1,1 detik. Grafik dan log dicocokkan dengan 27 percobaan; dua kekurangan yang ditemukan (grafik sempat menampilkan dua database
utama, baris log yang berulang diringkas) sudah dibetulkan. Belum diuji: mengganti VM database yang rusak total selagi layanan
berjalan, dan mencabut kabel LAN laptop.

---

## Pola kerja dengan Claude Code (tiap fase)

1. Plan mode, lalu: "Baca `docs/ROADMAP.md` bagian Fase N dan kode yang terkait. Buat rencana: perintah yang akan dijalankan, kemungkinan error, dan cara verifikasi Cek lulus. Jangan ubah file dulu."
2. Review rencananya, koreksi kalau perlu, lalu setujui.
3. "Jalankan Fase N. Kalau ada error, cari akar masalahnya, perbaiki di role/template (bukan manual di VM), lalu ulangi sampai semua Cek lulus terpenuhi. Tunjukkan output-nya."
4. "Jelaskan konfigurasi Fase N dengan bahasa sederhana + analogi, lalu catat poin pentingnya di `docs/catatan-analisis.md`."
5. Fase 8–16: perbarui laporan pengembangan (docx) dengan perubahan, penjelasan, dan hasil sebelum → sesudah.
6. Commit (`fase N: ...`), lalu `/clear` sebelum fase berikutnya.
