# Panduan Lengkap Setup & Pengujian untuk Developer (`sar-gcs-ha`)

Panduan ini ditujukan untuk anggota tim / developer lain yang baru melakukan `git clone` repo ini di Windows agar bisa langsung menjalankan seluruh lab (**Pertemuan 8, 9, 10, 11, dan 12**) dari awal hingga verifikasi.

---

## 1. Prasyarat (Windows)

- **VirtualBox 7.x** dan **Vagrant 2.4.x** (versi kompatibel)
- **Git for Windows** (semua perintah di bawah dijalankan di **Git Bash**)
- **Python 3** (untuk skrip uji di `tests/`)
- **RAM**: minimal 8 GB (disarankan 16 GB; total 10 VM inti ≈ 7,2 GB RAM)
- **Ruang disk**: minimal **20–30 GB kosong** di drive tempat VM disimpan

> **Tips jika drive `C:` sempit:**
> Pindahkan lokasi Vagrant & VirtualBox ke drive `D:` sebelum `vagrant up`:
> 1. Set Environment Variable Windows (User): `VAGRANT_HOME=D:\.vagrant.d`
>    (di Git Bash sementara: `export VAGRANT_HOME="/d/.vagrant.d"`)
> 2. Di VirtualBox: **File → Preferences → General → Default Machine Folder** → ubah ke `D:\VirtualBox VMs`
>    (atau via PowerShell: `& 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe' setproperty machinefolder 'D:\VirtualBox VMs'`)

---

## 2. Arsitektur & Daftar VM

| VM | IP Address | Peran |
|---|---|---|
| `ctrl` | `192.168.10.40` | Ansible Controller **Primary (MASTER)** + MySQL Shell + `uji-api` |
| `ctrl2` | `192.168.10.41` | Ansible Controller **Standby (BACKUP)** (Pertemuan 12) |
| *(VIP Controller)* | `192.168.10.42` | Virtual IP Keepalived untuk HA Ansible Controller |
| `lb1` | `192.168.10.11` | Load Balancer Primary (HAProxy + Keepalived MASTER) |
| `lb2` | `192.168.10.12` | Load Balancer Backup (HAProxy + Keepalived BACKUP) |
| *(VIP Aplikasi)* | `192.168.10.10` | Virtual IP Keepalived untuk Dashboard GCS & API |
| `web1`–`web3` | `192.168.10.21`–`.23` | Web Server (Apache + PHP + MySQL Router lokal) |
| `db1`–`db3` | `192.168.10.31`–`.33` | Database Server (MySQL 8.4 InnoDB Cluster) |
| `web4`, `db4` | `.24`, `.34` | Opsional — demo scale-out (`autostart: false`) |
| `edge` | `192.168.10.50` | Opsional — edge mesh batman-adv (`autostart: false`) |

---

## 3. Setup Pertama Kali (Dari Nol)

Jalankan semua perintah berikut di **Git Bash** pada folder root repo:

```bash
# 1. Nyalakan ctrl duluan (otomatis install Ansible, buat SSH key & vault.yml di .lab/)
vagrant up ctrl

# 2. Nyalakan seluruh VM inti lainnya (ctrl2, lb1-2, web1-3, db1-3)
vagrant up

# 3. Uji koneksi SSH Ansible dari ctrl ke semua node
./scripts/ctrl.sh ansible all -m ping

# 4. Provision & konfigurasi seluruh stack (P8, P9, P10, P11, P12) — ±15 menit
./scripts/ctrl.sh ansible-playbook playbooks/site.yml

# 5. Cek status VIP, HAProxy, dan MySQL InnoDB Cluster
./scripts/ctrl.sh ansible-playbook playbooks/status.yml
```

---

## 4. Pemakaian Sehari-hari

Setelah lab pernah dibangun dengan `site.yml`:

```bash
# Menyalakan lab dari keadaan mati (cek disk → nyalakan VM → pulihkan InnoDB Cluster → status)
./scripts/start.sh

# Mematikan semua VM dengan bersih
./scripts/stop.sh
```

Akses di browser:
- **Dashboard GCS**: http://192.168.10.10
- **HAProxy Stats (`lb1`)**: http://192.168.10.11:8404/stats
- **HAProxy Stats (`lb2`)**: http://192.168.10.12:8404/stats

---

## 5. Checklist Verifikasi per Pertemuan

### Pertemuan 8 — Load Balancing Infrastruktur
```bash
./tests/lb_distribution.sh
```
30 request ke `http://192.168.10.10/whoami.php` terbagi merata ke `web1`, `web2`, `web3`.

### Pertemuan 9 — Pembatasan Akses Firewall (UFW)
```bash
# Akses lewat LB VIP → harus 200 OK
curl -i http://192.168.10.10/whoami.php

# Akses langsung ke web1 tanpa lewat LB → harus gagal / timeout (diblokir UFW)
curl --max-time 3 http://192.168.10.21/whoami.php

# Cek aturan UFW di masing-masing tier
vagrant ssh lb1  -c "sudo ufw status numbered"
vagrant ssh web1 -c "sudo ufw status numbered"
vagrant ssh db1  -c "sudo ufw status numbered"
vagrant ssh ctrl -c "sudo ufw status numbered"
```

### Pertemuan 10 — HA Load Balancer (Keepalived + HAProxy)
- Buka http://192.168.10.10 → tab **Panduan → Uji failover** → klik **Matikan lb1**, pastikan layanan tetap hidup dan VIP `192.168.10.10` pindah ke `lb2`.
- Atau via terminal: `python tests/probe.py` sambil menjalankan `vagrant ssh lb1 -c "sudo systemctl stop keepalived"`.

### Pertemuan 11 — HA Database (MySQL InnoDB Cluster)
- Buka http://192.168.10.10 → tab **Peta** → klik **Luncurkan drone simulasi**, lalu matikan primary DB di tab **Uji failover**.
- Atau via terminal: `python tests/drone_sim.py` dan cek cluster dengan `./scripts/ctrl.sh ansible-playbook playbooks/status.yml`.

### Pertemuan 12 — HA Ansible Controller (`ctrl` + `ctrl2` + VIP `192.168.10.42`)
```bash
# 1. Cek pemegang VIP 192.168.10.42 (normal: di ctrl, tidak ada di ctrl2)
vagrant ssh ctrl  -c "ip -4 addr show eth1 | grep 192.168.10.42 || echo 'no VIP'"
vagrant ssh ctrl2 -c "ip -4 addr show eth1 | grep 192.168.10.42 || echo 'no VIP'"

# 2. Cek proteksi anti-concurrent execution (ctrl jalan, ctrl2 ditolak)
vagrant ssh ctrl  -c "ansible-ha-run echo 'ctrl ACTIVE'"
vagrant ssh ctrl2 -c "ansible-ha-run echo 'ctrl2 STANDBY'"

# 3. Uji Failover (matikan keepalived di ctrl → VIP pindah ke ctrl2)
vagrant ssh ctrl  -c "sudo systemctl stop keepalived"
vagrant ssh ctrl2 -c "ip -4 addr show eth1 | grep 192.168.10.42 && ansible-ha-run echo 'ctrl2 sekarang ACTIVE'"
vagrant ssh ctrl  -c "sudo systemctl start keepalived"

# 4. Cek sinkronisasi Git
vagrant ssh ctrl  -c "git -C /opt/ansible-sync log -1 --oneline"
vagrant ssh ctrl2 -c "git -C /opt/ansible-sync log -1 --oneline"
```

---

## 6. Troubleshooting Umum

| Masalah | Solusi |
|---|---|
| `Errno::ENOSPC` / `No space left on device` | Drive `C:` penuh. Pindahkan `.vagrant.d` dan `VirtualBox VMs` ke `D:` (lihat Bagian 1). |
| `vault_app_db_password is undefined` | Hapus `ansible/inventory/group_vars/all/vault.yml`, lalu jalankan `vagrant ssh ctrl -c "sudo bash /vagrant/scripts/provision-ctrl.sh"`. |
| `Access denied for user 'clusteradmin'@'ctrl'` | Password `vault.yml` berubah setelah DB dibuat. Reset user `clusteradmin` di `db1–db3` dengan `SET SESSION sql_log_bin = 0; DROP USER IF EXISTS 'clusteradmin'@'%';` lalu jalankan ulang `site.yml`. |
| `dpkg was interrupted` / `Structure needs cleaning` di `ctrl` | Disk VM sempat korup. Buat ulang `ctrl`: `vagrant destroy -f ctrl && vagrant up ctrl`. |
| `ansible all -m ping` gagal ke node tertentu | Jalankan `vagrant provision <nama_node>` untuk memasang ulang SSH public key `ctrl`. |
