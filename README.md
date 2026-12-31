# HA GCS Backend — Project Jaringan Komputer Lanjut

Backend GCS (ground control station) drone SAR yang tetap hidup walau ada server yang mati, dan bisa
dibangun ulang dari nol dengan `vagrant up` + satu playbook Ansible. Gabungan materi:

- **P8** load balancing infrastruktur · **P9** load balancing wireless mesh (opsional, `edge-mesh/`)
- **P10** HA load balancer (Keepalived + VIP + HAProxy) + Ansible · **P11** MySQL InnoDB Cluster + Ansible

![Topologi](docs/topologi.svg)

| Komponen | Isi |
|---|---|
| Load balancer | lb1 + lb2: HAProxy (HTTPS, round robin, health check aktif, kuota per drone) + Keepalived (VIP 192.168.10.10) |
| Web | web1–web3: Apache + PHP + MySQL Router lokal (web4 untuk demo scale-out) |
| Database | db1–db3: MySQL InnoDB Cluster single-primary (db4 untuk demo scale-out) |
| Kontrol | ctrl: Ansible + MySQL Shell (AdminAPI) + backup terjadwal |
| Riwayat | ctrl: grafik keadaan tiap server (Prometheus + Grafana) dan log semua VM; layanan tidak bergantung padanya |
| Aplikasi | Dashboard GCS (peta tanpa internet, peringatan drone) + API telemetry drone (`app/`), satu token per drone |
| Keamanan | firewall per peran di semua node, dipasang dengan pembatalan otomatis kalau aturannya salah |
| Uji | distribusi LB, probe downtime, simulator 3 drone, benchmark `ab`, uji keamanan dan monitoring (`tests/`) |

**Status:** Fase 1–14 sudah dijalankan di VM dan lulus; semua bukti ada di [`docs/hasil/`](docs/hasil/). Lab bisa
dibangun ulang dari nol dengan satu `site.yml` (±14 menit), dan web4/db4 ditambah/dikeluarkan dengan satu perintah.
Fase 8 menambah `start.sh`/`stop.sh` (lab menyala dari keadaan apa pun dengan satu perintah dan mati tanpa dipaksa),
jam seragam lewat chrony (selisih ≤ 2 ms), dan pemeriksaan otomatis (`lint.sh` + CI). Fase 9 mempercepat failover
load balancer (HAProxy mati: 5–6 s → 1 s) dan menguji kegagalan kasar: proses crash, HAProxy macet, VM mati listrik,
split brain. Fase 10 memastikan tidak ada laporan drone yang hilang atau tercatat ganda saat primary database mati,
terputus, atau kehilangan quorum. Fase 11 menambah backup terjadwal yang bisa dibuktikan isinya, dan pemulihan laporan
yang terhapus tanpa menghentikan layanan. Fase 12 menambah firewall di semua node, HTTPS, token per drone, dan kuota
kiriman, sehingga satu drone yang membanjiri server tidak mengganggu drone lain. Fase 13 membuat dashboard berguna di
lapangan: peta tersimpan di server sendiri, ada peringatan kalau drone bermasalah, dan sepuluh dashboard yang terbuka
membebani database 2,6 kali satu dashboard (sebelumnya 9,4 kali). Fase 14 menambah riwayat: grafik yang memperlihatkan VIP
pindah dan database utama berganti, dan log semua VM yang terbaca urut dari satu tempat. Pengembangan lanjutan (Fase 15–16)
dikerjakan per fase mengikuti [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Hasil utama

Setiap skenario gangguan diulang 3× (split brain 8×), sambil request baca (tiap 0,2 s) dan 3 drone (tulis tiap 1 s)
berjalan lewat VIP. Rincian: load balancer [`docs/hasil/fase9-failover-lb.md`](docs/hasil/fase9-failover-lb.md),
database [`docs/hasil/fase10-tulis-tanpa-hilang.md`](docs/hasil/fase10-tulis-tanpa-hilang.md), salah hapus
[`docs/hasil/fase11-backup-restore.md`](docs/hasil/fase11-backup-restore.md), scale-out
[`docs/hasil/fase7-matriks.md`](docs/hasil/fase7-matriks.md), keamanan
[`docs/hasil/fase12-keamanan.md`](docs/hasil/fase12-keamanan.md).

Setiap laporan drone membawa nomor unik dan dikirim ulang sampai tersimpan. Di semua percobaan database (Fase 10),
**4.842 laporan dibuat, 0 hilang, 0 ganda**. Semua skenario kecuali mati listrik dan tambah node diulang di Fase 12 dengan
firewall, token, dan HTTPS aktif: 6.336 laporan dibuat, 0 hilang, 0 ganda, dan waktu failover-nya setara dengan tabel ini.

| Skenario | Waktu kejadian | Baca gagal | Percobaan tulis gagal |
|---|---|---|---|
| web2 mati | DOWN di HAProxy 4,0 s | 0 / 207 | 0 / 132 |
| Keepalived lb1 mati | VIP pindah ke lb2 1,2 s | 3 / 154 | 0 / 108 |
| HAProxy lb1 mati | VIP pindah ke lb2 1,2 s (sebelum Fase 9: 5–6 s) | 3 / 156 | 0 / 108 |
| HAProxy lb1 macet (proses ada, tidak menjawab) | lb2 mengambil VIP 7,4 s | 23 / 198 | 12 / 129 |
| VM lb1 mati listrik | lb2 mengambil VIP 2,9 s | 10 / 165 | 4 / 108 |
| Split brain (LB tidak saling mendengar) | pulih 0,5 s setelah tersambung lagi | 0 / 538 | 2 / 345 |
| Primary DB mati | primary baru 1,0 s | 0 / 998 | 10 / 622 |
| Primary DB terputus dari dua node DB lain | primary baru 22 s; node yang terputus menolak semua tulis | 0 / 483 | 134 / 437 |
| Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet) | pulih 151 s setelah jaringan tersambung (`db-recover.yml`) | 0 / 2937 | 787 / 2563 |
| lb1 + primary DB mati bersamaan | VIP dan primary pindah 1,9 s, layanan tetap jalan | 3 / 980 | 6 / 615 |
| Salah hapus laporan drone (`DELETE` di primary) | kembali dalam 26–44 s lewat `restore.yml`, layanan tetap jalan | 0 / 1047 | 0 / 636 |
| Tambah web4, lalu db4 (Fase 7) | 1 baris inventory + `site.yml` per node | 0 / 2697 | 2 / 1572 (timeout disk laptop) |

## Prasyarat (laptop Windows)

- VirtualBox 7.x dan Vagrant 2.4.x (pastikan versinya saling kompatibel)
- Git for Windows — **semua perintah di bawah dijalankan dari Git Bash di folder repo ini**
- Python 3 (untuk `tests/probe.py` dan `tests/drone_sim.py`, tanpa pip install)
- VS Code + ekstensi Claude Code
- RAM ±6,5 GB khusus VM (lihat "Rencana B" di ROADMAP kalau RAM laptop 8 GB)
- Ruang disk ±30 GB di drive folder VM, sisakan minimal 10 GB: disk VM terus membesar selama lab dipakai
  (`start.sh` menolak menyalakan lab kalau sisa ruang < 3 GB)

## Versi yang teruji

Kombinasi yang dipakai saat Fase 1–14 diuji (Desember 2026). Box dikunci di `Vagrantfile` (`BOX_VERSION`);
paket di VM diambil dari repo Ubuntu 24.04, repo resmi MySQL, dan repo resmi Grafana saat provisioning.

| Komponen | Versi | Di mana |
|---|---|---|
| VirtualBox / Vagrant | 7.2.22 / 2.4.9 | laptop Windows 10 |
| Box | `bento/ubuntu-24.04` 202510.26.0 (Ubuntu 24.04.3 LTS, kernel 6.8.0-86) | semua VM |
| Ansible | core 2.16.3 (paket Ubuntu) | ctrl |
| HAProxy / Keepalived | 2.8.30 / 2.2.8 | lb1, lb2 |
| Apache / PHP | 2.4.58 / 8.3.6 | web1–web4 |
| MySQL Server | 8.4.13 (repo `mysql-8.4-lts`) | db1–db4 |
| MySQL Router / Shell | 8.4.10 (repo `mysql-tools`) | web / ctrl |
| `mysqlbinlog` + klien `mysql` | 8.4.13 (repo `mysql-8.4-lts`) | ctrl (backup dan restore) |
| chrony / nftables | 4.5 / 1.0.9 | semua VM |
| Prometheus / Grafana | 2.45.3 (paket Ubuntu) / 12.4 (repo Grafana, dikunci di seri ini) | ctrl |
| node exporter / rsyslog | 1.7.0 / 8.2312.0 | semua VM |

Router dan Shell 8.4.10 adalah versi terbaru di repo `mysql-tools` saat diuji, sedikit di bawah server
(8.4.13, seri 8.4 LTS yang sama). Kombinasi ini lulus semua uji; kalau repo merilis Router/Shell yang lebih baru,
naikkan juga.

## Mulai cepat

Pertama kali (lab baru):

```bash
vagrant up ctrl          # ctrl duluan: install Ansible, buat SSH key + vault di .lab/
vagrant up               # node lain (pertama kali lama karena unduh box)

./scripts/ctrl.sh ansible all -m ping
./scripts/ctrl.sh ansible-playbook playbooks/site.yml          # semua fase sekaligus (±14 menit)
./scripts/ctrl.sh ansible-playbook playbooks/status.yml        # VIP, backend HAProxy, cluster, backup, firewall

certutil -user -addstore Root .lab/tls/ca.crt                  # Windows mempercayai sertifikat lab: klik Yes
```

Sehari-hari (lab sudah pernah dibangun):

```bash
./scripts/start.sh       # cek disk → VM inti → Ansible siap → cluster DB dipulihkan → status (dari keadaan apa pun)
./scripts/stop.sh        # matikan semua VM dengan bersih (menolak kalau web4/db4 belum di-scale-in)
```

Lalu buka:

- Dashboard "Pusat Kendali GCS": https://192.168.10.10 — satu halaman untuk semuanya, bisa dibuka di PC
  maupun HP (tiap menu muat satu layar tanpa scroll):
  - **Ringkasan**: status dalam bahasa awam, grafik laporan drone per server aplikasi (2 menit terakhir),
    waktu respons, pembagian beban, dan daftar semua server (klik untuk penjelasan; di tablet/HP ada di
    menu **Server**)
  - **Peta**: posisi & jejak drone, tanpa internet; tombol *Luncurkan drone simulasi* menerbangkan 3 drone dari
    browser (tidak perlu terminal; hanya dari laptop ini, karena tokennya diminta ke ctrl). Klik satu drone untuk
    rinciannya dan mengunduh jejak terbangnya (GPX atau CSV)
  - **Kejadian**: linimasa otomatis (server mati/hidup, VIP pindah, database utama berganti) + data masuk
  - **Panduan**: alur satu laporan drone (klik kartu untuk penjelasan + analogi), ketahanan saat ini
    (berapa server lagi yang boleh mati), dan tab **Uji failover**: tombol *Matikan web2 / lb1 / database
    utama* dan *Pulihkan semua*. Tombol meminta ctrl menjalankan `sudo systemctl stop|start` lewat SSH
    (layanan `uji-api`, role `uji_api`); hanya bisa dipakai dari laptop ini, dan paling banyak satu server
    mati per lapisan. Kalau `uji-api` tidak jalan, tab ini menampilkan perintah terminalnya
  - Tombol di kanan atas: **Sederhana / Detail** (teks singkat, atau ditambah penjelasan untuk presentasi), matahari /
    bulan (mode terang berkontras tinggi untuk di luar ruangan), dan tanda peringatan
  - **Peringatan** menyala kalau baterai drone di bawah 20 %, sinyalnya di bawah -85 dBm, atau 10 detik tidak ada kabar.
    Suaranya bisa dinyalakan dari daftar peringatan. Batasnya diatur di `ansible/roles/app/defaults/main.yml`. Drone yang
    selesai terbang juga tampak hilang, karena drone tidak mengirim tanda mendarat: tekan *Mengerti*
- Riwayat (Grafana): https://192.168.10.40:3000/d/lab?kiosk — juga lewat tombol grafik di kiri bawah dashboard GCS. Lihat
  bagian "Riwayat: grafik dan log"
- Stats HAProxy: http://192.168.10.11:8404/stats dan http://192.168.10.12:8404/stats

Menjalankan per fase (disarankan supaya tiap bagian dipahami): lihat perintah `--tags` di ROADMAP.

### Peta untuk lokasi lain

Peta bawaannya 10 × 10 km di sekitar Jakarta dan sudah ada di repo. Sebelum berangkat ke lokasi lain, selagi masih ada
internet:

```bash
./scripts/peta.sh -6.9147 107.6098        # lintang dan bujur posko; tambah angka ketiga untuk sisi dalam km (bawaan 10)
./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags app
```

Datanya dari OpenStreetMap (lisensi ODbL), dalam bentuk siap pakai buatan [Protomaps](https://protomaps.com). Ukurannya
±11 MB untuk 10 km dan ±30 MB untuk 20 km. Simulasi di dashboard ikut pindah ke posko yang baru; `tests/drone_sim.py`
tetap di Jakarta.

## Uji

```bash
./tests/lb_distribution.sh                               # pembagian 30 request ke web1/2/3
python tests/probe.py --csv docs/hasil/fase3-x.csv       # detik gangguan saat failover LB (Ctrl+C untuk ringkasan)
python tests/drone_sim.py --csv docs/hasil/fase4-x.csv   # 3 drone kirim telemetry, yang gagal dikirim ulang (Ctrl+C untuk ringkasan)
./scripts/ctrl.sh bash /vagrant/tests/bench.sh normal    # ApacheBench, jalan di ctrl
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py     # semua skenario gangguan 3x (±35 menit) → docs/hasil/uji-matriks.md
./tests/lb_mati_listrik.sh                               # VM lb1 mati mendadak 3x (±4 menit), dari Git Bash di laptop
./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py     # port terbuka, token, HTTPS, banjir kiriman (±3 menit)
python tests/keamanan.py                                 # port yang terlihat dari laptop (±1 menit)
./scripts/ctrl.sh python3 /vagrant/tests/beban_dashboard.py   # beban database untuk 1 dan 10 tab dashboard (±2 menit)
node tests/layar.mjs                                     # dashboard di Edge/Chrome: tanpa internet, satu layar, peringatan, 100 drone (±2,5 menit)
./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py   # semua sumber angka, grafik, dan log dari tiap VM (±15 detik)
./tests/ctrl_mati.sh                                     # ctrl dimatikan selagi drone mengirim (±3 menit), dari Git Bash di laptop
```

## Setelah laptop dimatikan / `vagrant halt`

```bash
./scripts/start.sh
```

Semua node DB sempat mati bersamaan, jadi InnoDB Cluster perlu dihidupkan lagi
(`dba.rebootClusterFromCompleteOutage`). `start.sh` menjalankan `playbooks/db-recover.yml` untuk itu; playbook
yang sama juga mengembalikan node yang tertinggal, dan aman dijalankan walau cluster sudah ONLINE.

## Backup dan restore

HA tidak melindungi dari salah hapus: `DELETE` yang keliru langsung tersalin ke ketiga node DB. Karena itu ctrl membuat
backup sendiri, 10 menit setelah menyala lalu tiap 6 jam, dan menghapus laporan drone yang lebih tua dari 30 hari setelah
backup itu sukses. Yang disimpan: 8 salinan terbaru, ditambah salinan terakhir dari 14 hari terakhir yang punya backup.

```bash
# status, termasuk kapan backup terakhir dibuat dan ada peringatan atau tidak
./scripts/ctrl.sh ansible-playbook playbooks/status.yml
# backup sekarang juga
./scripts/ctrl.sh ansible-playbook playbooks/backup.yml
# buktikan backup terakhir bisa dibuka dan isinya benar
./scripts/ctrl.sh ansible-playbook playbooks/restore.yml -e uji=true
```

Kalau ada data yang terhapus:

```bash
# 1. daftar penghapusan 24 jam terakhir (-e jam=72 untuk lebih lama)
./scripts/ctrl.sh ansible-playbook playbooks/restore.yml
# 2. hitung baris yang bisa dikembalikan, belum mengubah apa pun
./scripts/ctrl.sh ansible-playbook playbooks/restore.yml -e sebelum=terakhir
# 3. kembalikan
./scripts/ctrl.sh ansible-playbook playbooks/restore.yml -e sebelum=terakhir -e terapkan=true
```

`terakhir` = penghapusan yang paling baru. Untuk yang lain, isi dengan GTID-nya (nomor transaksi) dari daftar di langkah 1.
Layanan tetap jalan selama pemulihan, dan laporan yang masuk setelah kejadian tidak tersentuh.

- **Yang dikembalikan** adalah semua baris yang ada sesaat sebelum transaksi itu dan sekarang tidak ada lagi. Baris yang
  isinya diubah (`UPDATE`) tidak dikembalikan otomatis.
- **Kalau ketiga node DB hilang** tetapi ctrl masih ada: bangun ulang dengan `site.yml`, lalu
  `restore.yml -e backup=terakhir -e terapkan=true`. Laporan sesudah backup terakhir (paling lama 6 jam) tidak ikut.
- **Lamanya** tergantung jumlah laporan sejak backup terakhir (±5 ms per laporan, ditambah 20–40 s).
  Terukur: 55 s kalau 3.318 laporan harus diputar ulang, 74 s untuk 7.341. Sebelum demo salah hapus, jalankan `backup.yml`
  dulu supaya pemulihannya di bawah satu menit.
- **Letaknya** di ctrl, `/var/backups/gcs` (hanya terbaca root dan user backup). Itu tetap di disk laptop yang sama, jadi
  backup ini tidak melindungi dari laptop yang rusak atau hilang.

## Riwayat: grafik dan log

Dashboard GCS menunjukkan keadaan sekarang. Yang ini menunjukkan apa yang sudah terjadi, dan urutannya.

**Grafik.** https://192.168.10.40:3000/d/lab?kiosk, hanya dari laptop ini, tanpa login. Satu garis waktu untuk semua server: siapa yang
memegang VIP, web mana yang dipakai, database mana yang utama. Rentang waktunya dipilih di kanan atas. Riwayatnya disimpan 30
hari, paling besar 500 MB (`ansible/roles/monitoring/defaults/main.yml`). Yang tanpa login tidak bisa mengubah apa pun; untuk
mencoba kueri sendiri, login sebagai `admin` dengan password `vault_grafana_admin_password` (cara melihat vault: bagian Rahasia).

**Log.** Log semua VM dikumpulkan di ctrl dan dibaca dengan `gcs-log`, urut menurut waktu kejadiannya:

```bash
./scripts/ctrl.sh gcs-log lb1 lb2 -p keepalived --sejak 10m      # siapa melepas dan mengambil VIP
./scripts/ctrl.sh gcs-log --sejak 12:30 --sampai 12:35           # semua VM, jam tertentu
./scripts/ctrl.sh gcs-log -f                                     # terus tampilkan yang baru (Ctrl+C untuk berhenti)
```

Yang tidak dikirim karena terlalu banyak: catatan tiap permintaan HAProxy, login SSH dan sudo yang wajar, dan langkah Ansible.
Semuanya tetap ada di VM asalnya. Disimpan 14 hari.

**Kalau ctrl mati,** drone dan dashboard GCS tidak terpengaruh. Grafiknya bolong selama itu, sedangkan log menunggu di tiap VM
dan menyusul setelah ctrl menyala. Laptop kekurangan RAM? Grafiknya bisa dimatikan sendiri (±270 MB), pencatatannya tetap
jalan: `./scripts/ctrl.sh sudo systemctl stop grafana-server`; menyala lagi dengan `start`, atau saat ctrl dinyalakan ulang.

**Lab dari sebelum Fase 14:** `vagrant provision ctrl` (dua rahasia baru), `vagrant reload ctrl lb1 lb2` (pembagian RAM baru:
ctrl 1.280 MB, LB 384 MB; satu per satu kalau lab sedang dipakai), lalu `site.yml`.

## Keamanan

**HTTPS.** Dashboard, API, dan tombol uji memakai HTTPS dengan sertifikat dari CA milik lab ini (`.lab/tls/`), karena CA
umum tidak menerbitkan sertifikat untuk alamat IP jaringan lokal. Supaya browser tidak memberi peringatan, CA itu
didaftarkan sekali di akun Windows Anda, lalu browsernya ditutup dan dibuka lagi:

```bash
certutil -user -addstore Root .lab/tls/ca.crt            # daftarkan (Windows bertanya dulu: klik Yes)
certutil -user -delstore Root "CA Lab GCS SAR"           # hapus lagi, misalnya setelah proyek selesai
```

Kunci CA-nya sudah dimusnahkan setelah sertifikat dibuat, dan CA itu hanya berlaku untuk 192.168.10.0/24, jadi tidak bisa
dipakai untuk memalsukan situs lain. Sertifikat berlaku 825 hari. Kalau dibuat ulang (alamat LB berubah, atau sisanya
kurang dari 30 hari), `site.yml` memberi tahu dan CA yang baru perlu didaftarkan lagi.

**Token drone.** Setiap drone punya token sendiri, dikirim di header `X-Drone-Token`. Token satu drone tidak bisa dipakai
atas nama drone lain. Membaca data tidak butuh token.

| Balasan | Arti | Yang dilakukan drone |
|---|---|---|
| 401 | tanpa token | simpan laporannya, betulkan pengaturannya |
| 403 | token tidak cocok dengan `drone_id`, atau dikirim lewat http | sama |
| 429 | lebih dari 100 laporan dalam 10 detik, atau terlalu banyak token salah dari alamat IP itu | simpan, kirim lagi nanti |

Token untuk `SCOUT-1` sampai `SCOUT-20` ada di `.lab/token-drone.json` dan dibaca sendiri oleh `tests/drone_sim.py`. Drone
baru: tambahkan namanya ke `drone_terdaftar` di `ansible/inventory/group_vars/all/main.yml`, lalu `site.yml --tags token`.
Token yang hilang atau dicuri: naikkan nomor serinya di `drone_token_seri` (berkas yang sama), lalu
`site.yml --tags app,uji,token`; token lamanya langsung tidak berlaku.

**Firewall.** Setiap node hanya menerima yang dibutuhkan perannya; sisanya ditolak. `vagrant ssh` tetap jalan.

| Node | Yang diterima |
|---|---|
| lb1, lb2 | 80 dan 443 dari jaringan lab; 8404 dari web, ctrl, dan laptop; antar LB: VRRP dan 10000 |
| web | 80 dari LB dan ctrl |
| db | 3306 dari node DB lain, web, dan ctrl |
| ctrl | 8090 dan 3000 dari laptop; 2514 (log) dari LB, web, dan DB; jam (123/udp) dari jaringan lab |
| semua | ping; SSH dan 9100 (angka RAM, CPU, disk) hanya dari ctrl |

Daftarnya ada di `ansible/roles/firewall/defaults/main.yml`. Setelah mengubahnya: `site.yml --tags firewall`. Aturan baru
dipasang satu node demi satu dan harus dibuktikan dulu (Ansible masih bisa masuk, keadaan lab sama seperti sebelumnya).
Kalau tidak, node itu kembali sendiri ke aturan lama dalam 60 detik. Sambungan yang sudah terbuka tidak ikut diputus, jadi
aturan yang terlupa baru terasa saat sambungannya dibuka ulang; karena itu akhiri dengan `keamanan.py port`, yang mencoba
sambungan baru dari setiap node ke semua node lain. Mematikan sementara untuk mencari masalah:
`vagrant ssh <vm> -c "sudo systemctl stop nftables"`, menyalakan lagi dengan `start`.

**Lab dari sebelum Fase 12:** jalankan `vagrant provision ctrl` (menambah dua rahasia baru ke vault), `site.yml`, lalu
daftarkan CA seperti di atas.

## Pemeriksaan otomatis (CI)

`scripts/lint.sh` memeriksa YAML, Ansible (syntax-check + ansible-lint), PHP, shell, Python, JavaScript, serta
config HAProxy/Keepalived, aturan firewall, dan aturan monitoring hasil template. Aturan monitoring sekalian diuji dengan
kejadian buatan (`tests/aturan-monitoring.yml`). Skrip yang sama dijalankan GitHub Actions di setiap push
(`.github/workflows/ci.yml`).

```bash
./scripts/ctrl.sh bash /vagrant/scripts/lint.sh
```

## Demo scale-out (Fase 5)

1. Buka komentar baris `web4` dan/atau `db4` di `ansible/inventory/hosts.ini`.
2. `vagrant up web4 db4`
3. `./scripts/ctrl.sh ansible-playbook playbooks/site.yml`

web4 otomatis masuk backend HAProxy di kedua LB; db4 di-clone dan bergabung ke cluster.

Mengeluarkan lagi (supaya demo bisa diulang dan RAM laptop longgar):

1. `./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4`
2. Komentari lagi baris `web4` / `db4` di `ansible/inventory/hosts.ini`.
3. `vagrant halt web4 db4`

Jangan sekadar mematikan VM db4 tanpa `scale-in.yml`: cluster tetap menghitung 4 anggota, sehingga toleransi
gagalnya turun ke 0.

## Edge mesh drone (Fase 6, opsional)

Satu VM `edge` (384 MB) berisi node mesh A (drone), B dan C (relay) sebagai network namespace; VM-nya sendiri
adalah gateway D ke jaringan lab. batman-adv membentuk mesh, ECMP di A membagi flow ke B dan C.

1. `vagrant up edge`
2. Buka komentar baris `edge` di `ansible/inventory/hosts.ini` (grup `[mesh]`).
3. `./scripts/ctrl.sh ansible-playbook playbooks/edge-mesh.yml`
4. `./scripts/ctrl.sh ansible-playbook playbooks/mesh-ukur.yml` (±5 menit, hasil ke `docs/hasil/fase6-mesh-ukur.md`)

Status: `./scripts/ctrl.sh ansible mesh -b -a "edge-mesh status"`. Selesai: komentari lagi baris `edge`, lalu
`vagrant halt edge`. Rincian dan skrip manual untuk perangkat fisik: `edge-mesh/README.md`.

## Rahasia

Password dibuat acak oleh `scripts/provision-ctrl.sh` dan disimpan di
`ansible/inventory/group_vars/all/vault.yml` (terenkripsi Ansible Vault, aman di-commit). Kunci vault dan
SSH key ctrl ada di `.lab/` yang **tidak ikut git**. Melihat isi vault:
`./scripts/ctrl.sh ansible-vault view inventory/group_vars/all/vault.yml`. Kalau versi baru membutuhkan rahasia tambahan,
`vagrant provision ctrl` menambahkan yang belum ada tanpa mengubah yang lama.

## Kalau ada masalah

| Gejala | Coba |
|---|---|
| `vagrant up` gagal / VM sangat lambat | WSL2/Hyper-V aktif membuat VirtualBox lebih lambat; cek kompatibilitas versi Vagrant–VirtualBox |
| `ansible all -m ping` gagal ke node | `vagrant provision <node>` (pasang ulang public key ctrl) |
| Node lain kehilangan akses setelah ctrl dibuat ulang | `vagrant provision` untuk node-node itu |
| `apt update` error EXPKEYSIG / NO_PUBKEY repo.mysql.com | hapus `/etc/apt/keyrings/mysql.asc` di node itu, jalankan ulang `--tags db` |
| Dashboard: "Status database tidak bisa dibaca" | normal sebelum Fase 4; setelahnya cek `status.yml`, lalu `db-recover.yml` |
| Dashboard: daftar database kosong / error izin `replication_group_members` | `site.yml --tags cluster` (memberi user aplikasi izin baca status cluster) |
| Peta dashboard kosong (hanya titik drone) | peta hanya mencakup kotak di dalam garis putus-putus; lokasi lain: bagian "Peta untuk lokasi lain". Kalau di dalam kotak pun kosong: `site.yml --tags app`, yang juga menyamakan waktu berkas peta di semua web server |
| Dashboard: "Drone perlu perhatian" padahal drone sudah mendarat | drone tidak mengirim tanda mendarat, jadi tampak hilang. Klik tanda peringatan di kanan atas, lalu *Mengerti* |
| Angka total laporan diawali `±` | tabelnya terlalu besar untuk dihitung dalam 1 detik, jadi yang tampil perkiraan MySQL; dihitung lagi tiap 30 menit |
| Tab Uji failover hanya menampilkan perintah terminal (tanpa tombol) | `site.yml --tags app,uji`; cek `vagrant ssh ctrl -c "systemctl status uji-api"` |
| Tombol uji ditolak ("... masih mati") | sengaja: paling banyak satu server mati per lapisan. Klik *Pulihkan semua* dulu |
| VIP tidak pindah saat HAProxy lb1 dimatikan | `vagrant ssh lb1 -c "sudo journalctl -u keepalived -n 20 --no-pager"` harus berisi `Quorum lost for tracked process`. Kalau tidak ada: `site.yml --tags keepalived`. Untuk HAProxy yang macet (proses masih ada), cek `keepalived_check_weight`: 150 + weight harus < 100 |
| Client tersangkut ke lb2 beberapa puluh detik setelah jaringan antar LB pulih | catatan ARP di client masih menunjuk lb2. Di Windows: `arp -d 192.168.10.10` (Command Prompt sebagai administrator). Pastikan `higher_prio_send_advert true` ada di config kedua LB (`site.yml --tags keepalived`) |
| File skrip error `$'\r'` | file tersimpan CRLF; ubah ke LF di VS Code (pojok kanan bawah) |
| VM berstatus *paused* sendiri, `start.sh` menolak karena ruang disk | drive folder VM penuh (disk VM terus membesar). Kosongkan ruang, lalu `"$VBOX_MSI_INSTALL_PATH/VBoxManage.exe" controlvm jarkom-<vm> resume` |
| Node hidup tapi tidak terjangkau lewat jaringan lab; konsol VM penuh `e1000 ... Detected Tx Unit Hang` | kartu eth1 macet: `vagrant ssh <vm> -c "sudo ip link set eth1 down; sleep 1; sudo ip link set eth1 up"` (`start.sh` melakukannya otomatis saat menyalakan lab) |
| `db-recover.yml` berhenti dengan `[FATAL] quorum hilang` | mayoritas anggota DB tidak terlihat, jadi semua tulis dibekukan. Playbook ini memulihkannya sendiri (±2,5 menit), tetapi hanya kalau semua node DB terjangkau; pesannya menyebut node mana yang belum. Nyalakan atau sambungkan node itu, lalu ulangi. Kalau node itu memang tidak akan kembali, pilih sendiri node yang dipercaya: `STOP GROUP_REPLICATION;` di node yang masih ONLINE, lalu `db-recover.yml -e db_recover_primary=<node>` (jalur ini belum diuji dengan node yang benar-benar hilang) |
| `status.yml`: `PERINGATAN: binlog dbX rusak` | rekaman perubahan di node itu tidak utuh lagi, biasanya setelah disk laptop penuh. Datanya sendiri masih benar, dan backup diambil dari node lain. Isi ulang node itu: `db-recover.yml -e db_recover_reclone=dbX -e db_recover_reclone_online=true` (±1 menit, layanan tetap jalan), lalu `backup.yml` supaya peringatannya diperbarui. Kalau node itu sedang PRIMARY, playbook menolak; pindahkan dulu primary-nya |
| `status.yml`: `PERINGATAN: gcs-backup terakhir kali gagal` | `vagrant ssh ctrl -c "sudo journalctl -u gcs-backup -n 30 --no-pager"`. Biasanya cluster DB belum pulih; setelah `db-recover.yml`, jalankan `backup.yml` |
| `restore.yml` berhenti dengan `[FATAL] pemutaran binlog dihentikan MySQL` | tabel asli tidak tersentuh. Di antara backup dan kejadian itu ada perintah yang tidak bisa diputar ulang (mis. `ALTER TABLE` yang menyebut `gcs.telemetry`). Pilih GTID yang lebih awal, atau pakai isi backup saja: `-e backup=<nama>` (daftar nama: `./scripts/ctrl.sh sudo ls /var/backups/gcs`) |
| `site.yml` gagal: `vault_... is undefined` | lab dibuat sebelum rahasia itu ada (Fase 11, 12, atau 14): `vagrant provision ctrl` menambah yang belum ada ke vault |
| Browser: "Koneksi Anda tidak bersifat pribadi" (`ERR_CERT_AUTHORITY_INVALID`) | CA lab belum didaftarkan di Windows, atau sertifikatnya dibuat ulang: lihat bagian Keamanan, lalu tutup semua jendela browser dan buka lagi |
| API telemetry menjawab 401, 403, atau 429 | token tidak ada, salah, atau kirimannya terlalu banyak: lihat bagian Keamanan |
| `site.yml` berhenti di "Firewall di ... dibatalkan" | node itu sudah kembali ke aturan lama. Pesannya memuat keadaan lab sebelum dan sesudahnya: bandingkan mana yang berubah, betulkan `roles/firewall/defaults/main.yml`, lalu `site.yml --tags firewall` |
| `start.sh`: "ada node tanpa firewall" | `site.yml --tags firewall` |
| Grafana tidak terbuka, atau `status.yml`: "monitoring tidak jalan" | layanan drone tidak terpengaruh. `./scripts/ctrl.sh systemctl status grafana-server prometheus --no-pager`; kalau sengaja dimatikan, `sudo systemctl start` |
| Grafik kosong di jam tertentu | ctrl atau pengumpul datanya mati saat itu. Kejadiannya masih bisa dibaca dengan `gcs-log` |
| Task AdminAPI gagal `rc=124` | skrip mysqlsh melewati batas waktu (`innodb_cluster_timeout`), biasanya karena satu server DB macet padahal dua lainnya sehat: `vagrant ssh <db> -c "sudo systemctl restart mysql"` (dimatikan paksa setelah 90 s), lalu `db-recover.yml` |
| API telemetry menjawab 422 | isi laporan salah (koordinat, baterai, `msg_id`, dll.); pesannya menyebut kolomnya. Mengirim ulang tidak akan membantu |
| API telemetry menjawab 503 `database sedang tidak bisa dipakai` | pesan asli MySQL sengaja hanya ada di log web server: `./scripts/ctrl.sh ansible webservers -b -a "grep -a 'gcs ' /var/log/apache2/error.log"` |
| `db-recover.yml` berhenti dengan `[FATAL] ... GTID antar node DB tidak cocok` | data antar node tidak bisa lagi disamakan otomatis, mis. binlog satu node rusak setelah disk laptop penuh (kejadian nyata: `docs/hasil/fase8-fondasi.md`). Pilih node yang datanya dipercaya: disknya tidak pernah error (tidak ada `VERR_DISK_FULL` di `VBox.log` VM itu) dan isi tabel `gcs`-nya lengkap (`CHECKSUM TABLE`). Lalu `db-recover.yml -e db_recover_primary=db3 -e db_recover_reclone=db1,db2`: cluster dinyalakan dari db3, transaksi yang tidak ada di db3 dibuang, db1 dan db2 diisi ulang lewat clone |
| `vagrant halt` / `stop.sh` memaksa mati VM ("Forcing shutdown") | `vagrant ssh <vm> -c "findmnt /vagrant"` harus satu baris. Dua baris = /vagrant ter-mount dua lapis karena masih tercatat di `/etc/fstab` (VM yang dibuat dengan Vagrantfile lama). `vagrant up` dengan Vagrantfile sekarang menghapus baris itu, jadi boot berikutnya bersih; untuk sekarang, `sudo umount /vagrant` sekali sebelum halt (melepas lapisan atas). Penjelasan: `docs/hasil/fase8-fondasi.md` |
| `vagrant up` gagal: `The forwarded port to 22xx is already in use` | port SSH tiap VM tetap: 2200 + oktet terakhir IP (ctrl 2240, lb1 2211, web1 2221, db1 2231). Port itu sedang dipakai program lain: cari dengan `netstat -ano \| findstr :2211`, tutup programnya, ulangi. Jangan kembalikan port otomatis: VM *saved* gagal di-resume kalau portnya diambil VM lain |

## Struktur

```
Vagrantfile            semua VM (ctrl paling atas)
scripts/               provisioning Vagrant, ctrl.sh (jalankan perintah di ctrl), start.sh / stop.sh, peta.sh, lint.sh
.github/workflows/     CI: scripts/lint.sh di setiap push
ansible/               ansible.cfg, inventory + group_vars, roles, playbooks
app/                   PHP: dashboard (index + assets/), health, whoami, API telemetry, status & jejak terbang;
                       peta offline di assets/peta/ (dibuat scripts/peta.sh)
tests/                 uji distribusi, probe downtime, simulator drone, benchmark, selisih jam (jam.sh),
                       matriks skenario (matriks.py, lb_mati_listrik.sh), keamanan, dashboard (layar.mjs,
                       beban_dashboard.py), monitoring dan log (monitoring.py, ctrl_mati.sh)
edge-mesh/             Fase 6: skrip manual mesh fisik (versi VM otomatis: role edge_mesh)
docs/                  ROADMAP, catatan analisis, topologi, hasil uji
```
