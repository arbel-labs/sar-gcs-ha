# HA GCS Backend — Project Jaringan Komputer Lanjut

Backend GCS (ground control station) drone SAR yang tetap hidup walau ada server yang mati, dan bisa
dibangun ulang dari nol dengan `vagrant up` + satu playbook Ansible. Gabungan materi:

- **P8** load balancing infrastruktur · **P9** load balancing wireless mesh (opsional, `edge-mesh/`)
- **P10** HA load balancer (Keepalived + VIP + HAProxy) + Ansible · **P11** MySQL InnoDB Cluster + Ansible

| Branch | Isi |
|---|---|
| `main-project` (yang ini) | versi dasar, Fase 1–7: materi kuliah P8–P11 |
| [`final-party`](https://github.com/arbel-labs/sar-gcs-ha/tree/final-party) | versi paling lengkap: ditambah failover lebih cepat, tulis tanpa hilang, backup, keamanan, dan monitoring (Fase 8–16) |

Kedua branch memakai nama VM dan alamat IP yang sama, jadi di satu laptop hanya salah satu yang bisa dijalankan.

![Topologi](docs/topologi.svg)

| Komponen | Isi |
|---|---|
| Load balancer | lb1 + lb2: HAProxy (round robin + health check aktif) + Keepalived (VIP 192.168.10.10) |
| Web | web1–web3: Apache + PHP + MySQL Router lokal (web4 untuk demo scale-out) |
| Database | db1–db3: MySQL InnoDB Cluster single-primary (db4 untuk demo scale-out) |
| Kontrol | ctrl: Ansible + MySQL Shell (AdminAPI) |
| Aplikasi | Dashboard GCS + API telemetry drone (`app/`) |
| Uji | distribusi LB, probe downtime, simulator 3 drone, benchmark `ab` (`tests/`) |

**Status:** Fase 1–7 sudah dijalankan di VM dan lulus. Lab bisa dibangun ulang dari nol dengan satu `site.yml` (±14 menit),
dan web4/db4 ditambah/dikeluarkan dengan satu perintah. Rencana dan syarat lulus tiap fase ada di
[`docs/ROADMAP.md`](docs/ROADMAP.md), buktinya di [`docs/hasil/`](docs/hasil/); ringkasan 10 skenario gangguan di
[`docs/hasil/fase7-matriks.md`](docs/hasil/fase7-matriks.md).

## Prasyarat (laptop Windows)

- VirtualBox 7.x dan Vagrant 2.4.x (pastikan versinya saling kompatibel)
- Git for Windows — **semua perintah di bawah dijalankan dari Git Bash di folder repo ini**
- Python 3 (untuk `tests/probe.py` dan `tests/drone_sim.py`, tanpa pip install)
- VS Code + ekstensi Claude Code
- RAM ±6,5 GB khusus VM (lihat "Rencana B" di ROADMAP kalau RAM laptop 8 GB)

## Mulai cepat

```bash
git clone -b main-project https://github.com/arbel-labs/sar-gcs-ha.git && cd sar-gcs-ha
rm ansible/inventory/group_vars/all/vault.yml   # berisi password lab kami (terenkripsi); yang baru dibuat otomatis

vagrant up ctrl          # ctrl duluan: install Ansible, buat SSH key + vault di .lab/
vagrant up               # node lain (pertama kali lama karena unduh box)

./scripts/ctrl.sh ansible all -m ping
./scripts/ctrl.sh ansible-playbook playbooks/site.yml          # semua fase sekaligus
./scripts/ctrl.sh ansible-playbook playbooks/status.yml        # VIP, backend HAProxy, cluster
```

Lalu buka:

- Dashboard "Pusat Kendali GCS": http://192.168.10.10 — satu halaman untuk semuanya, bisa dibuka di PC
  maupun HP (tiap menu muat satu layar tanpa scroll):
  - **Ringkasan**: status dalam bahasa awam, grafik laporan drone per server aplikasi (2 menit terakhir),
    waktu respons, pembagian beban, dan daftar semua server (klik untuk penjelasan; di tablet/HP ada di
    menu **Server**)
  - **Peta**: posisi & jejak drone; tombol *Luncurkan drone simulasi* menerbangkan 3 drone dari browser
    (tidak perlu terminal)
  - **Kejadian**: linimasa otomatis (server mati/hidup, VIP pindah, database utama berganti) + data masuk
  - **Panduan**: alur satu laporan drone (klik kartu untuk penjelasan + analogi), ketahanan saat ini
    (berapa server lagi yang boleh mati), dan tab **Uji failover**: tombol *Matikan web2 / lb1 / database
    utama* dan *Pulihkan semua*. Tombol meminta ctrl menjalankan `sudo systemctl stop|start` lewat SSH
    (layanan `uji-api`, role `uji_api`); hanya bisa dipakai dari laptop ini, dan paling banyak satu server
    mati per lapisan. Kalau `uji-api` tidak jalan, tab ini menampilkan perintah terminalnya
  - Tombol **Sederhana / Detail** di kanan atas: Sederhana = teks singkat (bawaan), Detail = ditambah
    penjelasan untuk presentasi
- Stats HAProxy: http://192.168.10.11:8404/stats dan http://192.168.10.12:8404/stats

Menjalankan per fase (disarankan supaya tiap bagian dipahami): lihat perintah `--tags` di ROADMAP.

## Uji

```bash
./tests/lb_distribution.sh                               # pembagian 30 request ke web1/2/3
python tests/probe.py --csv docs/hasil/fase3-x.csv       # detik gangguan saat failover LB (Ctrl+C untuk ringkasan)
python tests/drone_sim.py --csv docs/hasil/fase4-x.csv   # 3 drone kirim telemetry, lihat primary DB berganti
./scripts/ctrl.sh bash /vagrant/tests/bench.sh normal    # ApacheBench, jalan di ctrl
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py     # semua skenario gangguan 3x (±15 menit) → docs/hasil/fase7-matriks.md
```

## Setelah laptop dimatikan / `vagrant halt`

```bash
vagrant up
./scripts/ctrl.sh ansible-playbook playbooks/db-recover.yml
```

Semua node DB sempat mati bersamaan, jadi InnoDB Cluster perlu dihidupkan lagi
(`dba.rebootClusterFromCompleteOutage`). Playbook itu juga mengembalikan node yang tertinggal.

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
`./scripts/ctrl.sh ansible-vault view inventory/group_vars/all/vault.yml`.

## Kalau ada masalah

| Gejala | Coba |
|---|---|
| `vagrant up` gagal / VM sangat lambat | WSL2/Hyper-V aktif membuat VirtualBox lebih lambat; cek kompatibilitas versi Vagrant–VirtualBox |
| `ansible all -m ping` gagal ke node | `vagrant provision <node>` (pasang ulang public key ctrl) |
| Node lain kehilangan akses setelah ctrl dibuat ulang | `vagrant provision` untuk node-node itu |
| `apt update` error EXPKEYSIG / NO_PUBKEY repo.mysql.com | hapus `/etc/apt/keyrings/mysql.asc` di node itu, jalankan ulang `--tags db` |
| Dashboard: "Status database tidak bisa dibaca" | normal sebelum Fase 4; setelahnya cek `status.yml`, lalu `db-recover.yml` |
| Dashboard: daftar database kosong / error izin `replication_group_members` | `site.yml --tags cluster` (memberi user aplikasi izin baca status cluster) |
| Peta dashboard kosong (hanya titik drone) | ubin peta diambil dari OpenStreetMap, butuh internet di laptop |
| Tab Uji failover hanya menampilkan perintah terminal (tanpa tombol) | `site.yml --tags app,uji`; cek `vagrant ssh ctrl -c "systemctl status uji-api"` |
| Tombol uji ditolak ("... masih mati") | sengaja: paling banyak satu server mati per lapisan. Klik *Pulihkan semua* dulu |
| VIP tidak pindah saat HAProxy lb1 dimatikan | cek `keepalived_check_weight` (harus membuat 150 + weight < 100) |
| File skrip error `$'\r'` | file tersimpan CRLF; ubah ke LF di VS Code (pojok kanan bawah) |

## Struktur

```
Vagrantfile            semua VM (ctrl paling atas)
scripts/               provisioning Vagrant + ctrl.sh (jalankan perintah di ctrl)
ansible/               ansible.cfg, inventory + group_vars, roles, playbooks
app/                   PHP: dashboard (index + assets/), health, whoami, API telemetry & status
tests/                 uji distribusi, probe downtime, simulator drone, benchmark
edge-mesh/             Fase 6: skrip manual mesh fisik (versi VM otomatis: role edge_mesh)
docs/                  ROADMAP, catatan analisis, topologi, hasil uji
```
