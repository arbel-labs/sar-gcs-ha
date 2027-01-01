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

Fase 1–6 sudah dijalankan di VM dan lulus (bukti di `docs/hasil/`). Lab sudah terbukti bisa dibangun ulang
dari nol dengan satu `site.yml` tanpa error (±14 menit), dan web4/db4 bisa ditambah/dikeluarkan dengan satu
perintah. Fase 6 (edge mesh, opsional) memakai VM `edge` terpisah (`autostart: false`). Fase 7: matriks 10 skenario
sudah diukur (`docs/hasil/fase7-matriks.md`); laporan Word dan video demo selesai (disimpan lokal, tidak di-push).
Branch ini (`main-project`) = versi dasar dan tidak dikembangkan lagi; versi lengkap (Fase 8–16) di branch `final-party`.
Tugas utama: jalankan per fase sesuai `docs/ROADMAP.md`, temukan error, perbaiki di role, verifikasi.

Roadmap, checklist, dan "Cek lulus" tiap fase ada di `docs/ROADMAP.md`. Sebelum membuat rencana,
baca bagian fase yang sedang dikerjakan.

## Lingkungan

- Host: Windows 10 + VirtualBox + Vagrant. Claude Code jalan di Windows (shell: Git Bash).
- Disk C: hampir penuh: JANGAN menaruh apa pun di C:. VirtualBox 7.2 di `E:\Programs\VirtualBox`, Vagrant 2.4.9 di
  `E:\Programs\Vagrant`, env user `VAGRANT_HOME=E:\vagrant.d` (box) dan `VBOX_USER_HOME=E:\.VirtualBox`
  (config, folder VM = `E:\VirtualBox VMs`), pagefile di E:.
- VM: Ubuntu Server 24.04 (box `bento/ubuntu-24.04`), semua didefinisikan di `Vagrantfile`; ctrl dinyalakan duluan.
- Ansible tidak bisa jadi control node di Windows. Semua perintah Ansible dijalankan di VM `ctrl` lewat
  `scripts/ctrl.sh` (repo ter-mount di ctrl sebagai `/vagrant`, perintah dijalankan dari `/vagrant/ansible`).
- Jaringan lab 192.168.10.0/24 (Vagrant `private_network`). Laptop host = 192.168.10.1, jadi `curl` dan
  `python tests/...` ke VIP bisa langsung dari Windows.
- Di VM (box bento): `eth0` (altname `enp0s3`) = NAT bawaan Vagrant (10.0.2.15, sama di semua VM, jangan dipakai),
  `eth1` (altname `enp0s8`) = jaringan lab.
  Role mendeteksi kartu lab otomatis lewat variabel `lab_interface`.
- Rahasia ada di `.lab/` (tidak ikut git; Read diblokir lewat `.claude/settings.json`): `vault_pass` dan SSH key
  ctrl. Dibuat otomatis oleh `scripts/provision-ctrl.sh`, bersama `ansible/inventory/group_vars/all/vault.yml`
  (terenkripsi, aman di-commit).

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

    Vagrantfile                        # semua VM, RAM per VM
    scripts/                           # provision-ctrl.sh, provision-node.sh, ctrl.sh
    ansible/ansible.cfg
    ansible/inventory/hosts.ini        # IP + grup (loadbalancers, webservers, dbservers, db_bootstrap, controller)
    ansible/inventory/group_vars/      # SENGAJA di dalam inventory/ supaya terbaca dari playbook mana pun
    ansible/roles/                     # common, webserver, app, haproxy, keepalived,
                                       # mysql_repo, mysql_server, innodb_cluster, mysql_router,
                                       # uji_api (tombol uji failover di dashboard, jalan di ctrl),
                                       # edge_mesh (Fase 6: skrip edge-mesh, mesh-ukur, layanan edge-mesh)
    ansible/roles/innodb_cluster/files/*.js   # skrip AdminAPI, dijalankan mysqlsh dari ctrl
    ansible/playbooks/site.yml         # bangun semuanya (pakai --tags per fase)
    ansible/playbooks/status.yml       # VIP di LB mana, backend HAProxy, status cluster + quorum
    ansible/playbooks/db-recover.yml   # setelah semua VM DB pernah mati bersamaan
    ansible/playbooks/scale-in.yml     # keluarkan web4/db4 lagi (-e remove_nodes=web4,db4)
    ansible/playbooks/edge-mesh.yml    # Fase 6: bangun mesh di VM edge
    ansible/playbooks/mesh-ukur.yml    # Fase 6: 5 skenario → docs/hasil/fase6-mesh-ukur.md (templates/*.j2)
    app/                               # PHP: index (dashboard) + assets/ (JS/CSS, Leaflet), health, whoami,
                                       # api/telemetry, api/status (JSON untuk dashboard), db.php
    tests/                             # lb_distribution.sh, probe.py, drone_sim.py, bench.sh,
                                       # matriks.py (Fase 7: semua skenario 3x, jalan di ctrl)
    edge-mesh/                         # Fase 6: skrip manual untuk mesh perangkat fisik
    docs/                              # ROADMAP.md, catatan-analisis.md, topologi.svg, hasil/,
                                       # naskah-video.md (alur rekaman + dialog video demo)

## Perintah (dari Git Bash di root repo)

- VM: `vagrant up`, `vagrant up web4 db4`, `vagrant status`, `vagrant halt`
- `./scripts/ctrl.sh ansible all -m ping`
- `./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common,web,haproxy` (tag per fase: lihat ROADMAP)
- `./scripts/ctrl.sh ansible-playbook playbooks/site.yml` (semua) · tambah `--check --diff` untuk simulasi
- `./scripts/ctrl.sh ansible-playbook playbooks/status.yml`
- `./scripts/ctrl.sh ansible-playbook playbooks/db-recover.yml`
- `./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4`, lalu komentari lagi
  web4/db4 di `hosts.ini` dan `vagrant halt web4 db4`
- Fase 6: `vagrant up edge`, buka komentar baris edge di `hosts.ini`, `playbooks/edge-mesh.yml`, lalu
  `playbooks/mesh-ukur.yml`; status `./scripts/ctrl.sh ansible mesh -b -a "edge-mesh status"`. Selesai: komentari
  lagi baris edge, `vagrant halt edge`
- Uji dari Windows: `./tests/lb_distribution.sh`, `python tests/probe.py`, `python tests/drone_sim.py`
  (di laptop ini `python` = alias Microsoft Store; pakai `py -X utf8 ...`. `probe.py --duration N` berhenti sendiri,
  cocok untuk dijalankan di background)
- Benchmark (di ctrl): `./scripts/ctrl.sh bash /vagrant/tests/bench.sh <label>`
- Matriks Fase 7 (di ctrl, ±15 menit, tutup tab dashboard dulu): `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py`
  (`--only web,db-primary`, `--rounds N`); tabel ditulis ulang dari JSON dengan `--laporan`. Hasil:
  `docs/hasil/fase7-matriks.md`, data mentah `docs/hasil/fase7/`
- Log di VM: `vagrant ssh lb1 -c "sudo journalctl -u keepalived -n 50 --no-pager"`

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
- Keepalived: weight -60. Rumusnya: priority lb1 150 - 60 = 90 < 100 (lb2) → VIP pindah. Dengan -30,
  150 - 30 = 120 > 100 → VIP tidak pindah walau HAProxy lb1 mati. `auth_pass` maksimal 8 karakter.
- HAProxy: template divalidasi `haproxy -c` sebelum dipasang; LB di-update satu per satu (`serial: 1`).
  `health.php` sengaja tidak menyentuh DB (kalau DB down, web tidak boleh ikut dianggap DOWN).
- Ubuntu memetakan hostname ke 127.0.1.1 di `/etc/hosts`. `report_host` = IP lab di `zz-cluster.cnf` dan role
  common membersihkan `/etc/hosts`. Kalau baris itu muncul lagi setelah `vagrant reload`, jalankan `--tags common`.
- MySQL Server, Shell, Router dari repo resmi MySQL (`mysql-8.4-lts` + `mysql-tools`). Shell/Router boleh lebih
  baru dari server, tidak boleh lebih lama. Kalau `apt update` error EXPKEYSIG/NO_PUBKEY untuk repo.mysql.com,
  hapus `/etc/apt/keyrings/mysql.asc` di node itu lalu jalankan ulang `--tags db` (kunci diunduh ulang).
- VM DB 1 GB: `innodb_buffer_pool_size` 128M dan `group_replication_message_cache_size` 128 MB (default 1 GB).
- PHP konek ke Router lewat `127.0.0.1` port 6446 (tulis) / 6447 (baca) dengan TLS, karena akun MySQL 8.4 memakai
  `caching_sha2_password`. Jangan pakai `localhost` (itu socket lokal, tidak lewat Router).
- Setelah semua VM DB mati bersamaan (laptop restart, `vagrant halt`), Group Replication tidak bisa membentuk
  grup sendiri → jalankan `playbooks/db-recover.yml`.
- `addInstance` memakai clone: node baru restart sekali dan butuh waktu ±1–2 menit; jangan dibatalkan.
- db4 jangan sekadar di-halt selama masih anggota cluster (4 anggota, quorum 3 → toleransi gagal 0). Keluarkan
  dulu dengan `playbooks/scale-in.yml`. Dengan 11 VM menyala, RAM host tinggal ±0,5 GB.
- Jam VM tidak disinkronkan NTP (hanya VirtualBox Guest Additions); timestamp antar node bisa selisih ±1 s.
- Dashboard (`app/api/status.php`) membaca stats HAProxy dari web server ke `lbX:8404/stats;csv` dan status
  cluster lewat Router port RO (butuh izin SELECT `performance_schema.replication_group_members` untuk user
  aplikasi, diberikan `app_schema.js`). Daftar LB/web/DB untuk dashboard datang dari inventory lewat `config.php`.
  Teks dari server dimasukkan ke halaman dengan `textContent`, jangan `innerHTML` (drone_id bisa diisi siapa saja).
- Dashboard yang sedang terbuka di browser ikut mengirim request ke VIP tiap detik, jadi hasil
  `lb_distribution.sh` tidak lagi tepat rata (mis. 11/11/8). Tutup tab dashboard saat mengukur distribusi.
- Dashboard "satu layar per menu": tiap menu harus muat tanpa scroll dari HP 360×620 sampai PC 1920×940, di mode
  Sederhana maupun Detail. Teks panjang diberi kelas `d-only` (hanya tampil di mode Detail). `refit()` di `app.js`
  menambah `is-tight` (sembunyikan `d-only`, jarak rapat) lalu `is-scroll` (upaya terakhir) kalau isi tidak muat.
  Elemen baru jangan sampai membuat menu jadi `is-scroll`: cek di beberapa ukuran layar (lihat
  `docs/hasil/dashboard.md`). Setelah mengubah `app/`, deploy dengan `--tags app`; URL aset diberi
  `?v=<filemtime>`, jadi reload biasa cukup.
- Tombol "Uji failover" di dashboard: browser memanggil `uji-api` di ctrl (`192.168.10.40:8090`, role `uji_api`,
  tag `uji`), yang menjalankan `sudo systemctl stop|start` lewat SSH dengan key Ansible. Web server sengaja tidak
  diberi hak mematikan node lain. Pengaman di `uji_api.py`: hanya IP laptop (`lab_host_ip`) + ctrl, Origin harus
  halaman dashboard, POST wajib JSON, hanya keepalived/apache2/mysql dari inventory, paling banyak 1 node mati
  per lapisan, DB hanya boleh dimatikan kalau semua anggota ONLINE. Jangan dilonggarkan tanpa diskusi.
  Log aksi: `journalctl -u uji-api` di ctrl.
- Template yang membaca `groups[...]` (haproxy.cfg, config.php, uji-api.json) harus mengecualikan node yang sedang
  dikeluarkan (`haproxy_exclude_backends`, `app_exclude_nodes`, `uji_api_exclude_nodes`, diisi `scale-in.yml`).
  Kalau ada template baru seperti itu, tambahkan juga ke `scale-in.yml`.
- Jangan mengubah file role saat playbook sedang berjalan: template dibaca saat task jalan, defaults saat play
  mulai, jadi run itu bisa gagal dengan variabel tidak terdefinisi.
- site.yml yang langsung dijalankan setelah `vagrant up` node baru bisa membuat beberapa tulis DB timeout (> 2 s):
  disk laptop jenuh (boot VM + `apt update` di 11 VM), bukan karena scale-out. Beri jeda beberapa menit saat demo.
- WSL2 aktif membuat VirtualBox berjalan di atas Hyper-V (mode NEM, lebih lambat; di laptop ini boot tetap OK).
  Kalau VM gagal boot, cek ini dulu.
- `vagrant.exe` di Windows merusak tanda kutip ganda di dalam `vagrant ssh -c`. `scripts/ctrl.sh` karena itu
  mengirim perintah sebagai base64; jangan dikembalikan ke `-c "... ${CMD}"` biasa.
- Fase 6: ECMP butuh `net.ipv4.fib_multipath_hash_policy=1` (hash L4), kalau tidak semua flow lewat satu jalur.
  sysctl berlaku per namespace: hash policy di A, `ip_forward` di B/C/D.
- Fase 6: relay B/C wajib `send_redirects=0` dan A `accept_redirects=0`. Kalau tidak, relay mengirim ICMP redirect
  ("langsung ke D") dan A melangkahi rute ECMP. Bridge Loop Avoidance batman dimatikan: dengan BLA aktif, ARP
  broadcast antar namespace hilang (unicast tetap jalan).
- Fase 6: ujung pengukuran = alamat lab D (192.168.10.50), bukan 10.10.10.4 (satu subnet dengan bat0, tidak lewat
  ECMP) dan bukan ctrl (kartu jaringan VirtualBox menghabiskan CPU VM edge duluan). UDP diukur dengan pengirim
  bawaan `mesh-ukur`, bukan `iperf3 -u`: iperf3 3.16 mengatur laju UDP dengan busy-loop (CPU 100%, loss palsu).
  Prediksi jalur pakai `ip route get ... from 10.10.10.1` (tanpa `from`, hash dihitung dengan IP asal 0.0.0.0).
