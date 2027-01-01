# CLAUDE.md

Project akhir Jaringan Komputer Lanjut: backend GCS (ground control station) untuk drone SAR yang
high-availability dan dibangun otomatis. Gabungan materi:

- P8: load balancing infrastruktur (LB → beberapa web PHP → database)
- P9: load balancing wireless mesh (batman-adv + ECMP) → folder `edge-mesh/`, opsional (Fase 6)
- P10: HA load balancer (Keepalived VRRP + VIP + HAProxy) + provisioning web dengan Ansible
- P11: HA database (MySQL InnoDB Cluster single-primary) + provisioning dengan Ansible

Target akhir: layanan tetap jalan walau 1 LB, 1 web, atau 1 DB mati, dan node baru (web/DB) cukup
ditambah lewat inventory + 1 perintah.

## Status kode

Fase 1–14 dan 16 sudah dijalankan di VM dan lulus (bukti di `docs/hasil/`). Lab sudah terbukti bisa dibangun ulang
dari nol dengan satu `site.yml` tanpa error (±14 menit), dan web4/db4 bisa ditambah/dikeluarkan dengan satu
perintah. Fase 6 (edge mesh, opsional) memakai VM `edge` terpisah (`autostart: false`). Fase 7: matriks 10 skenario
sudah diukur (`docs/hasil/fase7-matriks.md`); laporan Word dan video demo selesai (disimpan lokal, tidak di-push).
Fase 8 (fondasi): `start.sh`/`stop.sh`, jam chrony, halt tanpa paksa mati, versi terkunci, `lint.sh` + CI
(`docs/hasil/fase8-fondasi.md`). Fase 9 (failover LB): HAProxy mati → VIP pindah ±1,15 s, plus uji crash, macet, mati
listrik, split brain (`docs/hasil/fase9-failover-lb.md`). Fase 10 (tulis tanpa hilang): `msg_id` unik + kirim ulang,
partisi DB, quorum hilang dipulihkan otomatis (`docs/hasil/fase10-tulis-tanpa-hilang.md`). Fase 11 (backup): backup
terjadwal di ctrl, salah hapus dipulihkan tanpa menghentikan layanan, umur data 30 hari
(`docs/hasil/fase11-backup-restore.md`). Fase 12 (keamanan): firewall per peran dengan pembatalan otomatis, token per
drone + kuota, HTTPS dengan CA lab, akun khusus MySQL Router (`docs/hasil/fase12-keamanan.md`). Fase 13 (dashboard di
lapangan): peta offline, peringatan drone, jejak GPX/CSV, mode terang, jawaban status di-cache 1 s per web
(`docs/hasil/fase13-dashboard.md`). Fase 14 (riwayat): Prometheus + Grafana dan log semua VM di ctrl, layanan tidak bergantung
padanya (`docs/hasil/fase14-monitoring.md`). Fase 15 (beberapa laptop) dilewati atas keputusan user; alasannya di
`docs/ROADMAP.md`. Fase 16 (penutup): MySQL di-restart bergiliran, web4/db4 dengan firewall dan monitoring, semua skenario diukur
ulang: 46 percobaan, 7.350 laporan, 0 hilang (`docs/hasil/fase16-akhir.md`).
Tiap fase yang selesai juga ditulis ke laporan pengembangan
`docs/laporan/Laporan_Pengembangan_HA_GCS.docx` (lokal, tidak di-push; generator di `E:\dev-cache\laporan`).
Tugas utama: jalankan per fase sesuai `docs/ROADMAP.md`, temukan error, perbaiki di role, verifikasi.

Roadmap, checklist, dan "Cek lulus" tiap fase ada di `docs/ROADMAP.md`. Sebelum membuat rencana,
baca bagian fase yang sedang dikerjakan.

## Branch

- `final-party`: versi paling lengkap; semua pekerjaan dan commit baru di sini. Isi `main` selalu sama, karena halaman depan
  GitHub memakainya. Setelah commit: `git fetch . final-party:main && git push origin final-party main` (keduanya hanya maju,
  tidak menimpa).
- `main-project`: versi dasar untuk dosen (Fase 1–7, commit 4db56eb + keterangan di dokumennya). Tidak dikembangkan lagi.
- Jangan pindah ke `main-project` di folder ini: VM membacanya sebagai `/vagrant` dan dibangun dengan versi lengkap. Untuk melihat
  versi dasar pakai GitHub, atau `git worktree add <folder lain di E:> main-project`, dan jangan menjalankan playbook dari sana.

## Lingkungan

- Host: Windows 10 + VirtualBox + Vagrant. Claude Code jalan di Windows (shell: Git Bash).
- Disk C: hampir penuh: JANGAN menaruh apa pun di C:. VirtualBox 7.2 di `E:\Programs\VirtualBox`, Vagrant 2.4.9 di
  `E:\Programs\Vagrant`, env user `VAGRANT_HOME=E:\vagrant.d` (box) dan `VBOX_USER_HOME=E:\.VirtualBox`
  (config, folder VM = `E:\VirtualBox VMs`), pagefile di E:.
- VM: Ubuntu Server 24.04 (box `bento/ubuntu-24.04`), semua didefinisikan di `Vagrantfile`; ctrl dinyalakan duluan.
- Ansible tidak bisa jadi control node di Windows. Semua perintah Ansible dijalankan di VM `ctrl` lewat
  `scripts/ctrl.sh` (repo ter-mount di ctrl sebagai `/vagrant`, perintah dijalankan dari `/vagrant/ansible`).
- Jaringan lab 192.168.10.0/24 (Vagrant `private_network`). Laptop host = 192.168.10.1, jadi `curl` dan
  `python tests/...` ke VIP bisa langsung dari Windows. Alamatnya `https://192.168.10.10` dengan sertifikat CA lab. Skrip
  di `tests/` sudah mengenalnya (`tests/klien.py`); curl Git Bash butuh `--cacert .lab/tls/ca.crt --ssl-no-revoke`.
- Di VM (box bento): `eth0` (altname `enp0s3`) = NAT bawaan Vagrant (10.0.2.15, sama di semua VM, jangan dipakai),
  `eth1` (altname `enp0s8`) = jaringan lab.
  Role mendeteksi kartu lab otomatis lewat variabel `lab_interface`.
- Rahasia ada di `.lab/` (tidak ikut git; Read diblokir lewat `.claude/settings.json`): `vault_pass` dan SSH key
  ctrl. Dibuat otomatis oleh `scripts/provision-ctrl.sh`, bersama `ansible/inventory/group_vars/all/vault.yml`
  (terenkripsi, aman di-commit). Di folder yang sama: sertifikat HTTPS (`tls/`, dibuat role `tls`) dan token drone uji
  (`token-drone.json`, dibuat `site.yml --tags token`). Skrip boleh memakainya, isinya jangan dibaca atau ditampilkan.

## Rencana IP

Sumber kebenaran: `ansible/inventory/hosts.ini` (harus sama dengan tabel `NODES` di `Vagrantfile`).

| Host | IP | Peran |
|---|---|---|
| VIP | 192.168.10.10 | Virtual IP Keepalived, alamat yang dipakai client |
| lb1 | 192.168.10.11 | HAProxy + Keepalived, MASTER (priority 150) |
| lb2 | 192.168.10.12 | HAProxy + Keepalived, BACKUP (priority 100) |
| web1–web3 | 192.168.10.21–23 | Apache + PHP + MySQL Router lokal |
| web4 | 192.168.10.24 | node tambahan untuk demo scale-out (`autostart: false`) |
| db1–db3 | 192.168.10.31–33 | MySQL InnoDB Cluster (single-primary), db1 = seed |
| db4 | 192.168.10.34 | node tambahan untuk demo scale-out (`autostart: false`) |
| ctrl | 192.168.10.40 | Ansible controller + MySQL Shell (AdminAPI) |
| edge | 192.168.10.50 | Fase 6: mesh A/B/C (namespace) + gateway D (`autostart: false`, grup `[mesh]`) |

Sengaja beda dari modul: P10 dan P11 sama-sama memakai .10 dan .21–.24 untuk peran yang berbeda.
MySQL Router dipasang di tiap web server (bukan 1 VM terpisah) supaya tidak jadi titik mati tunggal.

## Struktur repo

    Vagrantfile                        # semua VM, RAM per VM, versi box terkunci
    scripts/                           # provision-ctrl.sh, provision-node.sh, ctrl.sh,
                                       # start.sh / stop.sh (nyalakan/matikan lab), lint.sh (juga dipakai CI),
                                       # peta.sh (Fase 13: potongan peta offline ke app/assets/peta/)
    .github/workflows/ci.yml           # GitHub Actions: menjalankan scripts/lint.sh setiap push
    ansible/ansible.cfg
    ansible/inventory/hosts.ini        # IP + grup (loadbalancers, webservers, dbservers, db_bootstrap, controller)
    ansible/inventory/group_vars/      # SENGAJA di dalam inventory/ supaya terbaca dari playbook mana pun
    ansible/roles/                     # common, webserver, app, haproxy, keepalived,
                                       # mysql_repo, mysql_server, innodb_cluster, mysql_router,
                                       # uji_api (tombol uji failover di dashboard, jalan di ctrl),
                                       # backup (Fase 11, di ctrl: files/gcs_backup.py + systemd timer),
                                       # firewall (Fase 12: nftables per peran; daftar port di defaults/main.yml),
                                       # tls (Fase 12, di ctrl: CA lab + sertifikat untuk LB dan ctrl),
                                       # monitoring_node (Fase 14, semua VM: node exporter + kirim log),
                                       # monitoring (Fase 14, di ctrl: Prometheus, Grafana, log semua VM, gcs-log),
                                       # edge_mesh (Fase 6: skrip edge-mesh, mesh-ukur, layanan edge-mesh)
    ansible/roles/innodb_cluster/files/*.js   # skrip AdminAPI, dijalankan mysqlsh dari ctrl
    ansible/playbooks/site.yml         # bangun semuanya (pakai --tags per fase)
    ansible/playbooks/status.yml       # VIP di LB mana, backend HAProxy, status cluster + quorum
    ansible/playbooks/db-recover.yml   # setelah semua VM DB pernah mati bersamaan
    ansible/playbooks/db-restart.yml   # restart MySQL di semua node DB satu demi satu, layanan tetap jalan (Fase 16)
    ansible/playbooks/backup.yml       # backup sekarang juga (di luar jadwal)
    ansible/playbooks/restore.yml      # daftar penghapusan, uji backup, pratinjau, kembalikan (-e terapkan=true)
    ansible/playbooks/services.yml     # nyalakan lagi layanan inti yang tertinggal mati (dipakai start.sh)
    ansible/playbooks/lint-render.yml  # render template LB dan firewall, lalu cek haproxy -c / keepalived -t / nft -c
    ansible/playbooks/filter_plugins/  # filter token_drone (rumus token, sama dengan drone_token() di telemetry.php)
    ansible/playbooks/scale-in.yml     # keluarkan web4/db4 lagi (-e remove_nodes=web4,db4)
    ansible/playbooks/edge-mesh.yml    # Fase 6: bangun mesh di VM edge
    ansible/playbooks/mesh-ukur.yml    # Fase 6: 5 skenario → docs/hasil/fase6-mesh-ukur.md (templates/*.j2)
    app/                               # PHP: index (dashboard) + assets/ (JS/CSS, Leaflet, protomaps-leaflet, peta/),
                                       # health, whoami, api/telemetry, api/status (JSON untuk dashboard),
                                       # api/jejak (GPX/CSV), db.php, cache.php (APCu: hasil bersama per web server)
    tests/                             # lb_distribution.sh, probe.py, drone_sim.py, bench.sh,
                                       # matriks.py (semua skenario 3x, jalan di ctrl) + matriks_laporan.py (tabelnya),
                                       # keamanan.py (Fase 12: port, token, HTTPS, banjir), klien.py (alamat VIP, CA,
                                       # dan token untuk semua uji),
                                       # lb_mati_listrik.sh (dari laptop: VM lb1 mati mendadak, memakai matriks.py),
                                       # jam.sh (selisih jam tiap node terhadap ctrl, clockdiff),
                                       # beban_dashboard.py (Fase 13: query per detik untuk 1 dan 10 tab),
                                       # layar.mjs (Fase 13: dashboard di Edge/Chrome headless, dari laptop),
                                       # monitoring.py (Fase 14, di ctrl: sumber angka, grafik, log; `cocok` = grafik
                                       # dibandingkan dengan hasil matriks.py), ctrl_mati.sh (dari laptop: ctrl mati),
                                       # aturan-monitoring.yml (uji aturan Prometheus, dijalankan lint.sh)
    edge-mesh/                         # Fase 6: skrip manual untuk mesh perangkat fisik
    docs/                              # ROADMAP.md, catatan-analisis.md, topologi.svg, hasil/

## Perintah (dari Git Bash di root repo)

- Lab: `./scripts/start.sh` (cek disk → VM inti → Ansible siap → layanan → cluster DB → status, berakhir `[SIAP]`
  atau `[PERHATIAN]`; `--site` = sekalian site.yml), `./scripts/stop.sh` (menolak kalau web4/db4 masih aktif)
- VM satu per satu: `vagrant up`, `vagrant up web4 db4`, `vagrant status`, `vagrant halt`
- Sebelum commit: `./scripts/ctrl.sh bash /vagrant/scripts/lint.sh` (sama dengan CI; di ctrl semua harus `[OK]`,
  tanpa `[SKIP]`)
- `./scripts/ctrl.sh ansible all -m ping`
- `./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common,web,haproxy` (tag per fase: lihat ROADMAP)
- `./scripts/ctrl.sh ansible-playbook playbooks/site.yml` (semua) · tambah `--check --diff` untuk simulasi
- `./scripts/ctrl.sh ansible-playbook playbooks/status.yml`
- `./scripts/ctrl.sh ansible-playbook playbooks/db-recover.yml`
- Backup: `./scripts/ctrl.sh ansible-playbook playbooks/backup.yml`; buktikan isinya: `playbooks/restore.yml -e uji=true`.
  Salah hapus: `restore.yml` (daftar) → `-e sebelum=terakhir` (pratinjau) → tambah `-e terapkan=true`. Semua node DB
  hilang: `site.yml`, lalu `restore.yml -e backup=terakhir -e terapkan=true`
- `./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4`, lalu komentari lagi
  web4/db4 di `hosts.ini` dan `vagrant halt web4 db4`
- Fase 6: `vagrant up edge`, buka komentar baris edge di `hosts.ini`, `playbooks/edge-mesh.yml`, lalu
  `playbooks/mesh-ukur.yml`; status `./scripts/ctrl.sh ansible mesh -b -a "edge-mesh status"`. Selesai: komentari
  lagi baris edge, `vagrant halt edge`
- Uji dari Windows: `./tests/lb_distribution.sh`, `python tests/probe.py`, `python tests/drone_sim.py`
  (di laptop ini `python` = alias Microsoft Store; pakai `py -X utf8 ...`. `probe.py --duration N` berhenti sendiri,
  cocok untuk dijalankan di background)
- Benchmark (di ctrl): `./scripts/ctrl.sh bash /vagrant/tests/bench.sh <label>`
- Matriks skenario (di ctrl, ±40 menit, tutup tab dashboard dulu): `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py`
  (`--only web,db-primary`, `--rounds N`). Kode keluar 1 = ada laporan drone yang hilang/ganda. Hasil masuk
  `docs/hasil/uji-matriks.md` + `docs/hasil/uji/` (tidak ikut git);
  hasil resmi satu fase pakai `--folder faseN`. Tabel ditulis ulang dari JSON dengan `--laporan --folder faseN`
- VM lb1 mati listrik (dari Git Bash di laptop, ±4 menit): `./tests/lb_mati_listrik.sh 3 --folder uji`
- Keamanan: `./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py` (±4 menit; bagian: `port`, `token`, `banjir`, `pindah`)
  dan `py -X utf8 tests/keamanan.py` di laptop (port yang terlihat dari laptop). Selalu jalankan setelah mengubah firewall
- Dashboard, dari laptop: `node tests/layar.mjs [luar|muat|kontras|peringatan|sembunyi|banyak|jejak] [--foto=DIR]` (±2,5 menit,
  hanya membaca; `luar --kabel` menunggu kabel LAN dicabut). Selalu jalankan setelah mengubah `app/`. Beban:
  `./scripts/ctrl.sh python3 /vagrant/tests/beban_dashboard.py` (±2 menit, tutup tab dashboard dulu)
- Monitoring: `./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py` (±15 s); setelah matriks:
  `monitoring.py cocok --folder faseN`. ctrl mati: `./tests/ctrl_mati.sh` (dari Git Bash di laptop, ±3 menit).
  Grafik: `https://192.168.10.40:3000/d/lab?kiosk`. Log: `./scripts/ctrl.sh gcs-log [vm ...] [-p program] [--sejak 10m] [-f]`
- Peta lokasi lain: `./scripts/peta.sh LINTANG BUJUR [SISI_KM]`, lalu `--tags app`
- Log lengkap di VM-nya: `vagrant ssh lb1 -c "sudo journalctl -u keepalived -n 50 --no-pager"`; backup di ctrl:
  `journalctl -u gcs-backup -u gcs-umur-data`
- Jam: `./scripts/ctrl.sh ansible all -b -a "chronyc tracking"`, `./scripts/ctrl.sh bash /vagrant/tests/jam.sh`

## Aturan kerja

1. Satu fase per sesi, ikuti `docs/ROADMAP.md`. Mulai dengan rencana; ubah file setelah rencana disetujui.
2. Semua konfigurasi server lewat Ansible (role + template Jinja2). Perbaikan manual di VM hanya untuk
   debugging, lalu pindahkan ke role.
3. Playbook harus idempotent: run kedua → `changed=0`. Skrip AdminAPI mencetak penanda `[OK]`, `[CHANGED]`,
   `[WARN]`, `[FATAL]` yang dibaca `changed_when`/`failed_when` — pertahankan pola ini.
4. IP dan hostname diambil dari inventory (`hostvars[host]['ansible_host']`), jangan dari
   `ansible_default_ipv4` (isinya IP NAT 10.0.2.15).
5. Rahasia hanya di vault. Jangan membaca isi `.lab/`, jangan menampilkan password, jangan commit rahasia.
   Jangan jalankan playbook dengan `-vvv` (environment berisi password bisa tampil); kalau perlu melihat output
   task yang disembunyikan `no_log`, pakai `-e debug_secrets=true` dan beri tahu saya dulu.
6. Pekerjaan baru dianggap selesai setelah semua "Cek lulus" fase terkait dijalankan dan output-nya ditunjukkan.
7. Setiap konfigurasi baru dijelaskan dengan bahasa sederhana, alasan, dan analogi (saya harus presentasi dan
   menjawab pertanyaan dosen). Poin pentingnya dicatat di `docs/catatan-analisis.md`.
8. Penjelasan dalam bahasa Indonesia. Jangan jalankan `vagrant destroy` atau menghapus file tanpa konfirmasi.

## Jebakan yang sudah diketahui

- Line ending: semua file harus LF (`.gitattributes`, `.editorconfig`, `.vscode/settings.json` sudah diatur).
  File CRLF dari Windows bikin skrip bash dan config error di Linux.
- group_vars ada di `ansible/inventory/group_vars/`. Kalau dipindah ke `ansible/group_vars/`, variabel tidak
  terbaca oleh playbook di `ansible/playbooks/`.
- Keepalived punya dua jalur. HAProxy mati (proses hilang): `vrrp_track_process` weight 0 → FAULT → VIP dilepas saat
  itu juga. HAProxy macet (proses ada): `chk_haproxy` weight -60, rumusnya priority lb1 150 - 60 = 90 < 100 (lb2) → VIP
  pindah (±8 s). Dengan -30, 150 - 30 = 120 > 100 → VIP tidak pindah. `auth_pass` maksimal 8 karakter.
- Jangan hapus `higher_prio_send_advert true`: tanpa itu client tersangkut ±55 s di separuh pemulihan split brain (lb2
  mundur diam-diam, lb1 tidak mengirim gratuitous ARP). HAProxy crash yang dinyalakan lagi systemd ikut memindahkan VIP
  (±1 s); ini disengaja, `terminate_delay` akan memperlambat kasus HAProxy benar-benar mati.
- Uji crash Keepalived: `kill -9` induknya saja bukan crash (proses VRRP sempat pamit). Cara yang benar ada di
  `matriks.py` (`KILL_KEEPALIVED`). Unit keepalived Ubuntu tanpa `Restart=`: setelah crash total harus di-start lagi.
- Jangan pakai `--diff` untuk role keepalived: konteks diff bisa menampilkan `auth_pass`.
- `vagrant up lb1` pernah menggantung setelah VM menyala (SSH sudah masuk, lalu diam). `tests/lb_mati_listrik.sh` karena
  itu memakai `VBoxManage startvm`; akibatnya /vagrant tidak ter-mount di lb1 sampai `vagrant halt` + `up` berikutnya.
- HAProxy: template divalidasi `haproxy -c` sebelum dipasang; LB di-update satu per satu (`serial: 1`).
  `health.php` sengaja tidak menyentuh DB (kalau DB down, web tidak boleh ikut dianggap DOWN).
- Ubuntu memetakan hostname ke 127.0.1.1 di `/etc/hosts`. `report_host` = IP lab di `zz-cluster.cnf` dan role
  common membersihkan `/etc/hosts`. Kalau baris itu muncul lagi setelah `vagrant reload`, jalankan `--tags common`.
- MySQL Server, Shell, Router dari repo resmi MySQL (`mysql-8.4-lts` + `mysql-tools`), semuanya seri 8.4. Sekarang
  Shell/Router 8.4.10 (terbaru di `mysql-tools`) dan server 8.4.13; kombinasi ini teruji (Fase 7–8). Jangan
  mencampur seri berbeda (mis. Shell 9.x). Kalau `apt update` error EXPKEYSIG/NO_PUBKEY untuk repo.mysql.com,
  hapus `/etc/apt/keyrings/mysql.asc` di node itu lalu jalankan ulang `--tags db` (kunci diunduh ulang).
- VM DB 1 GB: `innodb_buffer_pool_size` 128M dan `group_replication_message_cache_size` 128 MB (default 1 GB).
- PHP konek ke Router lewat `127.0.0.1` port 6446 (tulis) / 6447 (baca) dengan TLS, karena akun MySQL 8.4 memakai
  `caching_sha2_password`. Jangan pakai `localhost` (itu socket lokal, tidak lewat Router).
- Setelah semua VM DB mati bersamaan (laptop restart, `vagrant halt`), Group Replication tidak bisa membentuk
  grup sendiri → jalankan `playbooks/db-recover.yml`.
- `addInstance` memakai clone: node baru restart sekali dan butuh waktu ±1–2 menit; jangan dibatalkan.
- db4 jangan sekadar di-halt selama masih anggota cluster (4 anggota, quorum 3 → toleransi gagal 0). Keluarkan
  dulu dengan `playbooks/scale-in.yml`. web4 + db4 menambah ±1,7 GB memori virtual di atas ±7,3 GB untuk 9 VM: mulai hanya kalau
  yang bebas masih di atas 3,5 GB, dan minta user menutup aplikasi besar dulu.
- web4 yang lama mati masih memakai konfigurasi Router lamanya. Begitu firewall DB mengenal alamatnya, Router itu terus mencoba
  masuk (±80 peringatan per menit di log tiap node DB) sampai `site.yml` mem-bootstrap ulang. Berhenti sendiri, bukan serangan.
- VM yang terakhir menyala sebelum Fase 8 masih punya baris /vagrant di `/etc/fstab` pada boot pertamanya, jadi halt pertamanya
  bisa berakhir "Forcing shutdown" (db4, 1 Jan 2027). `vagrant up` itu sendiri yang menghapus barisnya; halt kedua sudah bersih.
  `edge` belum dinyalakan lagi sejak 15 Des 2026.
- Jam: chrony di semua node (role common), ctrl = server NTP lab, node lain mengikuti ctrl. Sinkron jam Guest
  Additions dimatikan lewat extradata `GetHostTimeDisabled` di Vagrantfile; extradata baru berlaku setelah VM
  mati-nyala penuh (bukan resume). `makestep 1 -1` membetulkan jam VM yang dilanjutkan dari keadaan *saved*, tapi
  baru ±100 s setelah resume atau setelah eth1 di-reset (jadwal tanya biasa). Karena itu `start.sh` menjalankan
  `chronyc burst 4/4` setelah semua node terjangkau (±30 s), dan `[SIAP]` menunggu `chronyc waitsync` di semua node
  kecuali ctrl. ctrl tidak ikut karena saat internet putus ia memakai jam lokal (`local stratum 10`), yang oleh
  waitsync selalu dianggap belum sinkron.
- Quorum hilang (anggota ONLINE tapi kurang dari separuh view-nya, mis. jaringan antar DB putus): semua tulis diblokir
  dan mysqld bisa macet (`SELECT 1` pun menggantung). `db-recover.yml` memulihkannya sendiri
  (`innodb_cluster/tasks/quorum.yml`, ±2,5 menit) HANYA kalau semua node DB terjangkau dan tidak ada yang punya
  mayoritas; selain itu `[FATAL] quorum hilang`. Syarat itu jangan dilonggarkan: node yang tidak terjangkau bisa jadi
  masih melayani tulis. Dua VM DB yang dijeda lalu dilanjutkan biasanya sembuh sendiri (tidak ada yang sempat
  dikeluarkan). Mematikan paksa mysqld: `pkill -KILL -x mysqld` (`systemctl kill -s KILL mysql` berakhir dengan error
  "Failed to send signal SIGKILL to auxiliary processes").
- Tulis telemetry: `msg_id` (UUID dari pengirim, kolom UNIQUE) membuat kirim ulang aman. 201 = baru, 200 = sudah ada
  (duplikat), 4xx = isi salah (jangan dikirim ulang), 503 = coba lagi nanti. Server hanya mencoba ulang kalau ada
  `msg_id`, paling lama 1,5 s (drone menunggu 2 s; kalau salah satu diubah, selaraskan). "Tulis gagal" di matriks sejak
  Fase 10 = percobaan kirim yang gagal, bukan laporan hilang; jangan dibandingkan mentah dengan Fase 7/9.
- Antrean `drone_sim.py` (600 laporan/drone) dan simulasi dashboard (300) ada di memori: hilang kalau program/tab
  ditutup.
- Router: `connect_timeout=1`, `read_timeout=2` di `mysqlrouter.conf` (role `mysql_router`, bawaan bootstrap 5/30).
  Jangan dinaikkan: Router ikut menulis tanda hadir ke primary; kalau primary itu terputus dari grup, tulisannya tidak
  selesai dan Router tetap mengirim tulis ke sana selama `read_timeout`.
- Backup (Fase 11) memakai alat resmi, dengan jebakan yang sudah dihindari di `gcs_backup.py`; jangan "disederhanakan"
  kembali:
  - `util load-dump --checksum=true` dengan `--schema=<nama lain>` gagal di 8.4.10, atau (kalau nama di berkas checksum
    disesuaikan) meloloskan checksum yang salah. Karena itu checksum dibandingkan sendiri di `buka_backup()`.
  - `mysqlbinlog --database=X` diam-diam melewati perintah yang dikirim tanpa `USE X` (mis. `mysql -e "TRUNCATE
    gcs.telemetry"`). `mysqlbinlog` juga menolak opsi `[client]` yang tidak dikenalnya.
  - `TRUNCATE` mengulang `id` dari 1, dan laporan sebelum Fase 10 tidak punya `msg_id`. Laporan yang sudah pernah
    dikembalikan dikenali dari isinya, bukan dari `id`.
  - Node yang baru diisi ulang (clone) hanya punya binlog sejak saat itu: binlog dibaca dari node yang paling lengkap.
- Pemulihan memutar ulang semua laporan sejak backup terakhir. Sejak Fase 12 commit-nya digabung per 1.000 transaksi
  (`gabungkan()` di `gcs_backup.py`): ±5 ms per laporan, dulu 16–46 ms. Sebelum demo salah hapus tetap
  jalankan `backup.yml`.
- Setelah mengubah susunan kolom `telemetry`, jalankan `backup.yml`: pemulihan baris menolak backup dengan kolom berbeda.
- Umur data tidak punya timer sendiri: `gcs-umur-data` dijalankan systemd hanya setelah `gcs-backup` sukses. Jangan diberi
  timer, supaya laporan lama tidak pernah dihapus sebelum tersalin.
- Bawaannya setiap Router menulis tanda hadir ke metadata cluster tiap ±7 s (±16 KB per tulisan), dan binlog tiap node DB
  tumbuh ±32 MB per jam walau lab diam. Role `innodb_cluster` (`router.js`) mengaturnya jadi 300 s lewat
  `setRoutingOption('stats_updates_frequency')`: 0,5 MB per jam. `binlog_row_image` jangan diganti ke MINIMAL: penanda
  `[RUTIN]` di `gcs_backup.py` membaca isi baris yang dihapus.
- Router di semua web memakai satu akun (`gcsrouter`). Penanda bootstrap memuat nama akun (`.bootstrap-gcsrouter`), jadi
  mengganti nama akun = bootstrap ulang. `scale-in.yml` menghapus penanda itu di web yang dikeluarkan.
- Firewall (nftables, tabel `inet gcs_firewall`):
  - Layanan baru yang harus bisa dihubungi node lain: tambahkan di `firewall_aturan`, lalu di `HARAPAN` di
    `tests/keamanan.py`. Dua daftar itu sengaja terpisah supaya salah satunya memeriksa yang lain.
  - TCP tidak dicatat conntrack (`notrack`), dan sambungan yang sudah terbuka tidak diputus. Aturan yang terlupa baru
    terasa saat sambungannya dibuka ulang, jadi akhiri perubahan dengan `keamanan.py port`.
  - `ct state established` sengaja hanya untuk udp dan icmp. Kalau untuk semua protokol, izin VRRP yang terlupa tidak
    ketahuan: tanda dari lb1 dianggap balasan atas tanda yang sempat dikirim lb2.
  - Jangan pakai `systemctl restart nftables` (mengosongkan semua tabel dulu, termasuk pemutus jaringan `matriks.py`);
    `gcs-firewall sahkan` memakai reload.
  - Di template jangan memakai filter `difference`/`intersect` untuk daftar yang ikut tercetak: urutannya acak tiap run,
    jadi berkas yang isinya sama terlihat berubah. Pakai `reject('in', ...)`.
- Token drone = HMAC dari nama drone. Rumusnya ada di dua tempat dan harus sama: `drone_token()` di
  `app/api/telemetry.php` dan `ansible/playbooks/filter_plugins/gcs.py`. HAProxy mengenali token yang sah dari header
  balasan `X-Token-Drone: sah`; setiap POST tanpa header itu dihitung sebagai token salah dari alamat IP tersebut (30 per
  10 detik). Halaman baru yang menerima POST harus ikut mengirim header itu, atau dikecualikan di `haproxy.cfg.j2`.
- CA lab: kuncinya dimusnahkan setelah sertifikat dibuat. Sertifikat baru (IP LB berubah, sisa < 30 hari) = CA baru, dan
  harus didaftarkan lagi di Windows (README, bagian Keamanan). Windows menampilkan jendela "Security Warning" saat itu;
  beri tahu saya dulu sebelum memunculkannya.
- Restart MySQL sengaja bukan handler (handler jalan di ketiga node DB bersamaan; layanan pernah berhenti ±130 s karenanya).
  `--tags db` menulis `zz-cluster.cnf` di semua node, lalu `innodb_cluster/tasks/restart.yml` me-restart satu demi satu dari
  ctrl: SECONDARY dulu, PRIMARY dipindah lewat AdminAPI lalu terakhir. Ditolak kalau ada anggota yang tidak ONLINE.
  - Tanda "perlu restart" = berkasnya lebih baru daripada `/run/mysqld/mysqld.pid`, bukan "template berubah". Jadi
    `--limit dbservers` hanya menulis berkasnya; restart dikerjakan run berikutnya yang mengikutkan ctrl.
  - Berkas diperiksa `mysqld --validate-config` sebelum dipasang. Calonnya harus di `/etc/mysql`: AppArmor melarang mysqld
    membaca folder lain. Nilai yang lolos tetapi membuat MySQL gagal menyala hanya menjatuhkan satu node (SECONDARY pertama).
  - Restart tanpa mengubah pengaturan (mis. setelah paket MySQL diperbarui): `playbooks/db-restart.yml`.
- Rahasia baru: tambahkan namanya ke daftar `RAHASIA` di `provision-ctrl.sh`, lalu `vagrant provision ctrl`. Yang lama
  tidak berubah.
- `ansible.cfg` memakai `ServerAliveInterval`: tanpa itu playbook menggantung kalau VM dijeda di tengah sambungan SSH.
- Semua panggilan `mysqlsh` dibungkus `timeout` (`innodb_cluster_timeout` 900 s, status 60 s): `rc=124` berarti
  waktu habis, bukan error AdminAPI. mysqld punya `TimeoutStopSec=90` (bawaan paket `TimeoutSec=0` = tanpa batas).
- Kartu jaringan e1000 VirtualBox bisa macet setelah VM di-resume atau disk laptop tersendat ("Detected Tx Unit
  Hang" di konsol; node tidak bisa di-ping lewat eth1, `vagrant ssh` lewat NAT tetap bisa). `start.sh` me-reset
  otomatis; manual: `vagrant ssh <vm> -c "sudo ip link set eth1 down; sudo ip link set eth1 up"`.
- Disk laptop penuh → VirtualBox menjeda VM (status *paused*). Kosongkan ruang, lalu
  `VBoxManage controlvm jarkom-<vm> resume`. `start.sh` menolak menyalakan lab kalau sisa ruang < 3 GB.
- /vagrant tidak boleh tercatat di `/etc/fstab` (`config.vm.allow_fstab_modification = false` di Vagrantfile). Kalau
  tercatat, /vagrant ter-mount dua lapis (systemd saat boot + `vagrant up`). Saat shutdown, setelah lapisan atas
  dilepas, systemd menulis ulang urutan `vagrant.mount` di tengah job stop; job `network-online.target` /
  `remote-fs-pre.target` yang menunggunya tidak pernah dibangunkan, dan halt macet sampai "Forcing shutdown". Cek:
  `findmnt /vagrant` harus satu baris. Akibat sampingan: /vagrant hanya ter-mount lewat `vagrant up`/`reload`, tidak
  setelah `sudo reboot` dari dalam VM.
- Port SSH tiap VM tetap: 2200 + oktet terakhir IP (ctrl 2240, lb1 2211, web1 2221, db1 2231), `auto_correct: false`.
  Dengan port otomatis, VM yang boot duluan bisa mengambil port milik VM *saved*, lalu VM itu gagal di-resume.
- Disk laptop penuh bisa merusak data di dalam VM, bukan hanya menjeda VM: tulisan yang sudah dikonfirmasi ke VM gagal
  disimpan ke file disk (`BLKCACHE_IOERR ... VERR_DISK_FULL` di `VBox.log`). Kejadian Fase 8: binlog db1 rusak, lalu
  `db-recover.yml` menolak reboot karena GTID antar node tidak cocok. Pemulihan: `db-recover.yml -e
  db_recover_primary=<node bersih> -e db_recover_reclone=<node lain>` (README). Jaga ruang kosong drive E:.
- Layanan yang dimatikan tombol "Uji failover" tetap mati kalau VM dimatikan sebelum "Pulihkan semua";
  `start.sh` menyalakannya lagi lewat `playbooks/services.yml`.
- Dashboard (`app/api/status.php`) membaca stats HAProxy dari web server ke `lbX:8404/stats;csv` dan status
  cluster lewat Router port RO (butuh izin SELECT `performance_schema.replication_group_members` untuk user
  aplikasi, diberikan `app_schema.js`). Daftar LB/web/DB untuk dashboard datang dari inventory lewat `config.php`.
  Teks dari server dimasukkan ke halaman dengan `textContent`, jangan `innerHTML` (drone_id bisa diisi siapa saja).
- Dashboard yang sedang terbuka di browser ikut mengirim request ke VIP tiap detik, jadi hasil
  `lb_distribution.sh` tidak lagi tepat rata (mis. 11/11/8). Tutup tab dashboard saat mengukur distribusi.
- Dashboard "satu layar per menu": tiap menu harus muat tanpa scroll dari HP 360×620 sampai PC 1920×940, di mode
  Sederhana maupun Detail. Teks panjang diberi kelas `d-only` (hanya tampil di mode Detail). `refit()` di `app.js`
  menambah `is-tight` (sembunyikan `d-only`, jarak rapat) lalu `is-scroll` (upaya terakhir) kalau isi tidak muat.
  Elemen baru jangan sampai membuat menu jadi `is-scroll`: cek dengan `node tests/layar.mjs muat`. Setelah mengubah
  `app/`, deploy dengan `--tags app`; URL aset diberi `?v=<sidik isi>` (sama di semua web), jadi reload biasa cukup.
- Status dashboard di-cache di tiap web server (`cache.php`, APCu): isi yang sama untuk semua orang masuk `read_lab()`,
  sedangkan yang berbeda per permintaan (VIP di mana, dijawab web mana) ditambahkan sesudahnya. Kalau terbalik, dashboard
  menampilkan jalur permintaan orang lain. Tiap web bisa menjawab dengan isi yang umurnya berbeda; `newest()` di `app.js`
  membuang yang lebih tua lewat `data_ms`.
- Total laporan: `COUNT(*)` penuh sekali per menit per web (`count_reports()`). Setelah baris dihapus, angkanya baru turun di
  pergantian menit. Kalau hitungan melewati 1 s, yang tampil perkiraan bertanda `±`.
- Waktu berkas `area.pmtiles` harus sama di semua web (role `app` menyamakannya dari `area.json`). Kalau beda, ETag-nya
  beda, dan pustaka pmtiles berhenti memuat peta (`EtagMismatch`) karena potongannya dilayani web yang berganti-ganti.
- `php-apcu` me-restart Apache saat dipasang; karena itu tugasnya terpisah dengan `throttle: 1`. Jangan digabung ke daftar
  paket di atasnya.
- Peringatan "hilang kontak" memakai `contact_s` (kapan laporan terakhir tersimpan), bukan umur posisinya, dan ditahan 10 s
  setelah layanan sendiri bermasalah (`troubleAt`). Drone yang selesai terbang tetap tampak hilang: tidak ada tanda mendarat.
- Warna di `app.css` lewat variabel, dengan nilai terpisah di `html[data-tema="terang"]`. Warna baru yang ditulis langsung
  akan salah di salah satu tema: `node tests/layar.mjs kontras` memeriksanya.
- Tombol "Uji failover" di dashboard: browser memanggil `uji-api` di ctrl (`https://192.168.10.40:8090`, role `uji_api`,
  tag `uji`), yang menjalankan `sudo systemctl stop|start` lewat SSH dengan key Ansible. Web server sengaja tidak
  diberi hak mematikan node lain. Pengaman di `uji_api.py`: hanya IP laptop (`lab_host_ip`) + ctrl, Origin harus
  halaman dashboard, POST wajib JSON, hanya keepalived/apache2/mysql dari inventory, paling banyak 1 node mati
  per lapisan, DB hanya boleh dimatikan kalau semua anggota ONLINE. Jangan dilonggarkan tanpa diskusi.
  Log aksi: `journalctl -u uji-api` di ctrl.
- Template yang membaca `groups[...]` (haproxy.cfg, config.php, uji-api.json, config.json backup) harus mengecualikan node
  yang sedang dikeluarkan (`haproxy_exclude_backends`, `app_exclude_nodes`, `uji_api_exclude_nodes`,
  `backup_exclude_nodes`, `monitoring_exclude_nodes`, `firewall_exclude_nodes`, `router_exclude_nodes`, diisi `scale-in.yml`).
  Kalau ada template baru seperti itu, tambahkan juga ke `scale-in.yml`.
- Monitoring (Fase 14, role `monitoring` di ctrl):
  - Prometheus hanya menyimpan angka yang dipakai grafik (`metric_relabel_configs` di `prometheus.yml.j2`). Grafik baru yang
    memakai angka lain akan kosong sampai nama angkanya ditambahkan di sana. `monitoring.py grafik` memeriksa semua kueri.
  - Keadaan server disimpulkan di `aturan.yml.j2` (`gcs:vip`, `gcs:web`, `gcs:db`); dipakai grafik dan `monitoring.py`. Ujinya
    `tests/aturan-monitoring.yml` (dijalankan `lint.sh`): ubah bersamaan.
  - `gcs:db` memakai suara terbanyak node yang masih melihat mayoritas (`gcs:db_penilai` = jumlahnya). Jangan dikembalikan ke `max`:
    setelah partisi tersambung lagi, primary lama mengaku masih utama 2–4 detik dan grafik menampilkan dua database utama.
  - `up{job="db"}` = program pengumpul di ctrl, bukan MySQL (tetap 1 saat MySQL mati).
  - Tiap 2 s ctrl bertanya sekali ke layanan lewat VIP dan ikut round robin, jadi hitungan `lb_distribution.sh` bisa bergeser 1.
  - Semua programnya di `monitoring.slice` (giliran CPU/disk paling belakang, RAM paling banyak 800 MB). `services.yml` sengaja
    tidak menyalakannya: boleh dimatikan untuk menghemat RAM, dan `start.sh` tidak menganggapnya masalah.
  - Dashboard Grafana hanya bisa diubah lewat `lab.json`. Kotak angka, garis waktu, dan tiga grafiknya harus tetap muat di
    1536×730.
- Log terpusat: rsyslog → ctrl lewat RELP (tiap baris dikonfirmasi). AppArmor hanya membolehkan rsyslogd membaca pengaturan di
  `/etc/rsyslog.d`, jadi `validate:` tidak bisa dipakai; `rsyslogd -N1` dijalankan setelah berkasnya terpasang. Izin melihat isi
  `/var/log` (`/etc/apparmor.d/rsyslog.d/gcs`) jangan dihapus: tanpa itu berkas log yang dirotasi kadang tidak diikuti lagi,
  tanpa pesan galat. Log yang bising disaring di `rsyslog-kirim.conf.j2`. `$RepeatedMsgReduction off` di sana juga jangan dihapus:
  bawaan Ubuntu meringkas baris yang sama jadi "message repeated 2 times", dan jam tiap barisnya hilang. `timeout="10"` di sana
  juga berarti lama VM menunggu saat dimatikan kalau ctrl tidak menjawab, dan ctrl sendiri selalu menunggu selama itu. Dengan 30,
  `vagrant halt ctrl` butuh 46 s, padahal Vagrant mematikan paksa setelah 60 s.
- Variabel milik grup lain (mis. `haproxy_stats_port`) tidak dikenal di ctrl: ambil lewat `hostvars[h]['...']`.
- RAM VM inti berjumlah 6.656 MB dan sengaja tidak ditambah di Fase 14: ctrl 1.280, LB 384 (dulu 1.024 dan 512). Tiga layanan
  bawaan Ubuntu yang tidak dipakai (multipathd, ModemManager, udisks2) dimatikan di role common, ±50 MB per VM.
- Memori laptop bisa habis dengan 9 VM + VS Code + Chrome (terjadi 31 Des 2026 saat `site.yml`: Chrome dan dwm crash; Event 2004
  di log System). Cek memori virtual yang bebas (`FreeVirtualMemory`, bukan hanya RAM) sebelum pekerjaan berat, dan matikan lab
  begitu uji selesai.
- Polling dashboard tidak ikut diperlambat Chrome di tab yang lama tersembunyi, karena `schedule()` selalu dipanggil dari jawaban
  `fetch`. Kalau diganti `setInterval` atau `setTimeout` berantai, peringatan bersuara bisa terlambat sampai 1 menit.
  `layar.mjs sembunyi` mengujinya.
- Jangan mengubah file role saat playbook sedang berjalan: template dibaca saat task jalan, defaults saat play
  mulai, jadi run itu bisa gagal dengan variabel tidak terdefinisi.
- site.yml yang langsung dijalankan setelah `vagrant up` node baru bisa membuat beberapa tulis DB timeout (> 2 s):
  disk laptop jenuh (boot VM + `apt update` di 11 VM), bukan karena scale-out. Beri jeda beberapa menit saat demo.
  Terulang di Fase 16: 21 dari 22 kiriman yang gagal ada di 75 detik pertama `site.yml`.
- WSL2 aktif membuat VirtualBox berjalan di atas Hyper-V (mode NEM, lebih lambat; di laptop ini boot tetap OK).
  Kalau VM gagal boot, cek ini dulu.
- `vagrant.exe` di Windows merusak tanda kutip ganda di dalam `vagrant ssh -c`. `scripts/ctrl.sh` karena itu
  mengirim perintah sebagai base64; jangan dikembalikan ke `-c "... ${CMD}"` biasa.
- `keepalived -t` harus dijalankan sebagai root, seperti di LB dan `validate` di role. Sebagai user biasa,
  keepalived tidak bisa berganti ke `script_user root`, menilai skrip cek tidak aman, dan menolak config yang benar
  (rc 5); ini salah satu penyebab CI run 1 gagal. `lint.sh` memakai `sudo -n`. haproxy, keepalived, dan node
  dipasang di ctrl hanya untuk `lint.sh` (layanan haproxy/keepalived dimatikan), supaya lint di ctrl menjalankan semua
  pemeriksaan CI.
- Runner GitHub membawa ansible-core dan yamllint sendiri di `/opt/pipx_bin` (di depan `PATH`, tanpa koleksi
  `community.general`), sehingga alat dari apt tertutup. `ci.yml` menjalankan `lint.sh` dengan `/usr/bin` di depan;
  jangan dihapus. Status dan alasan CI gagal bisa dibaca tanpa login lewat API publik (`actions/runs`, lalu
  `check-runs/<job id>/annotations`); `gh` tidak terpasang dan log lengkap butuh login.
- Fase 6: ECMP butuh `net.ipv4.fib_multipath_hash_policy=1` (hash L4), kalau tidak semua flow lewat satu jalur.
  sysctl berlaku per namespace: hash policy di A, `ip_forward` di B/C/D.
- Fase 6: relay B/C wajib `send_redirects=0` dan A `accept_redirects=0`. Kalau tidak, relay mengirim ICMP redirect
  ("langsung ke D") dan A melangkahi rute ECMP. Bridge Loop Avoidance batman dimatikan: dengan BLA aktif, ARP
  broadcast antar namespace hilang (unicast tetap jalan).
- Fase 6: ujung pengukuran = alamat lab D (192.168.10.50), bukan 10.10.10.4 (satu subnet dengan bat0, tidak lewat
  ECMP) dan bukan ctrl (kartu jaringan VirtualBox menghabiskan CPU VM edge duluan). UDP diukur dengan pengirim
  bawaan `mesh-ukur`, bukan `iperf3 -u`: iperf3 3.16 mengatur laju UDP dengan busy-loop (CPU 100%, loss palsu).
  Prediksi jalur pakai `ip route get ... from 10.10.10.1` (tanpa `from`, hash dihitung dengan IP asal 0.0.0.0).
