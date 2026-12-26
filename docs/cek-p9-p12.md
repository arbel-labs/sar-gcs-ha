# Panduan Cek & Verifikasi Pertemuan 9 dan Pertemuan 12

Semua perintah di bawah dijalankan dari **Git Bash** di folder root repo (`sar-gcs-ha`).
Pastikan `VAGRANT_HOME` sudah mengarah ke `D:\.vagrant.d` (sudah di-set di Environment Variables Windows, atau jalankan `export VAGRANT_HOME="/d/.vagrant.d"`).

---

## 1. Cek Pertemuan 9 — Pembatasan Akses Firewall (UFW)

### A. Akses lewat Load Balancer VIP (harus berhasil `200 OK`)
- Buka di browser: http://192.168.10.10
- Atau via Git Bash:
  ```bash
  curl -i http://192.168.10.10/whoami.php
  ```

### B. Akses langsung ke `web1` tanpa lewat LB (harus gagal / diblokir UFW)
```bash
curl --max-time 3 http://192.168.10.21/whoami.php
```
Hasil yang diharapkan: *Connection timed out* (diblokir UFW karena port 80 di `web1–web3` hanya dibuka untuk `lb1`, `lb2`, `ctrl`, dan `ctrl2`).

### C. Lihat aturan UFW di tiap tier
```bash
vagrant ssh lb1  -c "sudo ufw status numbered"
vagrant ssh web1 -c "sudo ufw status numbered"
vagrant ssh db1  -c "sudo ufw status numbered"
vagrant ssh ctrl -c "sudo ufw status numbered"
```

---

## 2. Cek Pertemuan 12 — HA Ansible Controller (`ctrl` + `ctrl2` + VIP `192.168.10.42`)

### A. Cek pemegang VIP `192.168.10.42`
```bash
vagrant ssh ctrl  -c "ip -4 addr show eth1 | grep 192.168.10.42 || echo 'tidak ada VIP'"
vagrant ssh ctrl2 -c "ip -4 addr show eth1 | grep 192.168.10.42 || echo 'tidak ada VIP'"
```
Kondisi normal:
- `ctrl` (`192.168.10.40`, MASTER) memegang `192.168.10.42/24`.
- `ctrl2` (`192.168.10.41`, BACKUP) tidak memegang VIP.

### B. Cek proteksi anti-*concurrent execution* (`ansible-ha-run`)
```bash
vagrant ssh ctrl  -c "ansible-ha-run echo 'ctrl ACTIVE'"
vagrant ssh ctrl2 -c "ansible-ha-run echo 'ctrl2 STANDBY'"
```
Hasil yang diharapkan:
- Di `ctrl`: mencetak `ctrl ACTIVE`.
- Di `ctrl2`: ditolak (`[DITOLAK] Node ctrl2 saat ini STANDBY (tidak memegang VIP 192.168.10.42).`).

### C. Uji Failover (`ctrl` mati → VIP pindah ke `ctrl2`)
```bash
# 1. Matikan keepalived di ctrl
vagrant ssh ctrl -c "sudo systemctl stop keepalived"

# 2. Pastikan VIP berpindah ke ctrl2 dan ctrl2 sekarang boleh menjalankan ansible-ha-run
vagrant ssh ctrl2 -c "ip -4 addr show eth1 | grep 192.168.10.42 && ansible-ha-run echo 'ctrl2 sekarang ACTIVE'"

# 3. Pulihkan lagi keepalived di ctrl (VIP kembali ke ctrl)
vagrant ssh ctrl -c "sudo systemctl start keepalived"
```

### D. Cek sinkronisasi Git di kedua controller
```bash
vagrant ssh ctrl  -c "git -C /opt/ansible-sync log -1 --oneline"
vagrant ssh ctrl2 -c "git -C /opt/ansible-sync log -1 --oneline"
```
Untuk memicu sinkronisasi ulang manual kapan saja:
```bash
vagrant ssh ctrl2 -c "sync-ansible.sh"
```
