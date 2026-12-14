# Fase 3 — HA load balancer (Keepalived + VIP): bukti Cek lulus

Tanggal: 2026-12-15 WIB · VIP 192.168.10.10 · lb1 priority 150, lb2 100, `chk_haproxy` weight -60
(`interval 2`, `fall 2`, `rise 2`), VRRP unicast, `advert_int 1`.
Probe: `py tests/probe.py --duration 30 --quiet --csv docs/hasil/fase3-<skenario>.csv` dari laptop Windows
(request ke VIP tiap 0,2 detik, timeout 1 detik). Aksi dijalankan 5 detik setelah probe mulai.

## Playbook `--tags keepalived --limit loadbalancers`

Run pertama:

```
lb1                        : ok=6    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=6    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Run kedua (idempotent):

```
lb1                        : ok=5    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=5    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

ARP Windows setelah Keepalived aktif: `192.168.10.10` dan `192.168.10.11` sama-sama `08-00-27-6d-f8-80`
(MAC lb1) → VIP menempel di kartu lab lb1.

## Ringkasan 5 skenario P10

| # | Skenario | Aksi | Hasil yang diharapkan | Hasil | Request gagal | Detik gangguan |
|---|---|---|---|---|---|---|
| 1 | Normal | — | lb1 memegang VIP | lb1 memegang VIP, 100/100 OK, web 33/33/34 | 0 / 100 | 0 |
| 2 | Keepalived lb1 mati | `systemctl stop keepalived` di lb1 | VIP pindah ke lb2 | lb2 MASTER 0,5 s setelah lb1 mulai stop | 1 / 146 | 1,00 |
| 3 | HAProxy lb1 mati | `systemctl stop haproxy` di lb1 | priority 150 → 90 < 100, VIP pindah ke lb2 | priority turun 2 s setelah gagal pertama, lb2 MASTER ±3 s kemudian | 5 / 128 | 5,00 |
| 4a | Keepalived lb1 hidup lagi | `systemctl start keepalived` di lb1 | VIP kembali ke lb1 (preempt) | lb1 MASTER 3,4 s setelah start | 0 / 150 | 0 |
| 4b | HAProxy lb1 hidup lagi | `systemctl start haproxy` di lb1 | priority 90 → 150, VIP kembali ke lb1 | lb1 MASTER ±4,5 s setelah start | 0 / 150 | 0 |
| 5 | Apache web1 mati | `systemctl stop apache2` di web1 | HAProxy berhenti mengirim ke web1 | web1=DOWN di kedua LB; VIP tetap di lb1 | 0 / 150 | 0 |

Catatan: "detik gangguan" dihitung probe.py dari request gagal pertama sampai request sukses berikutnya, dengan
resolusi ±0,2 s dan batas bawah 1 s (timeout satu request).

## Detail per skenario

### 1-normal

```
Sebelum: VIP di lb1
10 detik setelah aksi: VIP di lb1
=== Ringkasan ===
Total request : 100
Berhasil      : 100
Gagal         : 0
Per web server: web1=33, web2=33, web3=34
Per LB        : lb1=100
Tidak ada gangguan tercatat.
CSV tersimpan : docs/hasil/fase3-1-normal.csv
--- transisi Keepalived (journal) ---
```

### 2-keepalived-lb1-mati

```
Sebelum: VIP di lb1
Aksi: vagrant ssh lb1 -c "sudo systemctl stop keepalived"
Aksi selesai: 01:18:21.979
10 detik setelah aksi: VIP di lb2
01:18:21.060  DOWN (URLError)
01:18:22.064  UP lagi setelah 1.00 s
=== Ringkasan ===
Total request : 146
Berhasil      : 145
Gagal         : 1
Per web server: web1=48, web2=48, web3=49
Per LB        : lb1=54, lb2=91
Gangguan #1  : 01:18:21.060 → 01:18:22.064  (1.00 s)
Total gangguan: 1.00 s
CSV tersimpan : docs/hasil/fase3-2-keepalived-lb1-mati.csv
--- transisi Keepalived (journal) ---
Dec 15 01:18:20.905470 lb1 Keepalived[5937]: Stopping
Dec 15 01:18:20.906405 lb1 systemd[1]: Stopping keepalived.service - Keepalive Daemon (LVS and VRRP)...
Dec 15 01:18:21.915697 lb1 Keepalived_vrrp[5939]: Stopped
Dec 15 01:18:21.916788 lb1 Keepalived[5937]: Stopped Keepalived v2.2.8 (04/04,2023), git commit v2.2.7-154-g292b299e+
Dec 15 01:18:21.917727 lb1 systemd[1]: Stopped keepalived.service - Keepalive Daemon (LVS and VRRP).
Dec 15 01:18:21.400269 lb2 Keepalived_vrrp[5817]: (VI_WEB) Entering MASTER STATE
```

### 3-haproxy-lb1-mati

```
Sebelum: VIP di lb1
Aksi: vagrant ssh lb1 -c "sudo systemctl stop haproxy"
Aksi selesai: 01:20:00.627
10 detik setelah aksi: VIP di lb2
01:20:00.699  DOWN (URLError)
01:20:05.701  UP lagi setelah 5.00 s
=== Ringkasan ===
Total request : 128
Berhasil      : 123
Gagal         : 5
Per web server: web1=41, web2=41, web3=41
Per LB        : lb1=54, lb2=69
Gangguan #1  : 01:20:00.699 → 01:20:05.701  (5.00 s)
Total gangguan: 5.00 s
CSV tersimpan : docs/hasil/fase3-3-haproxy-lb1-mati.csv
--- transisi Keepalived (journal) ---
Dec 15 01:20:00.796624 lb1 Keepalived_vrrp[6897]: Script `chk_haproxy` now returning 7
Dec 15 01:20:02.800009 lb1 Keepalived_vrrp[6897]: VRRP_Script(chk_haproxy) failed (exited with status 7)
Dec 15 01:20:02.800019 lb1 Keepalived_vrrp[6897]: (VI_WEB) Changing effective priority from 150 to 90
Dec 15 01:20:05.878484 lb1 Keepalived_vrrp[6897]: (VI_WEB) Master received advert from 192.168.10.12 with higher priority 100, ours 90
Dec 15 01:20:05.879029 lb1 Keepalived_vrrp[6897]: (VI_WEB) Entering BACKUP STATE
Dec 15 01:20:03.204846 lb2 Keepalived_vrrp[5817]: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
Dec 15 01:20:04.205870 lb2 Keepalived_vrrp[5817]: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
Dec 15 01:20:05.209048 lb2 Keepalived_vrrp[5817]: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
Dec 15 01:20:05.813704 lb2 Keepalived_vrrp[5817]: (VI_WEB) Entering MASTER STATE
```

### 4a-keepalived-lb1-hidup

```
Sebelum: VIP di lb2
Aksi: vagrant ssh lb1 -c "sudo systemctl start keepalived"
Aksi selesai: 01:19:10.820
10 detik setelah aksi: VIP di lb1
=== Ringkasan ===
Total request : 150
Berhasil      : 150
Gagal         : 0
Per web server: web1=50, web2=51, web3=49
Per LB        : lb1=79, lb2=71
Tidak ada gangguan tercatat.
CSV tersimpan : docs/hasil/fase3-4a-keepalived-lb1-hidup.csv
--- transisi Keepalived (journal) ---
Dec 15 01:19:10.749257 lb1 systemd[1]: Starting keepalived.service - Keepalive Daemon (LVS and VRRP)...
Dec 15 01:19:10.759841 lb1 Keepalived[6896]: Starting Keepalived v2.2.8 (04/04,2023), git commit v2.2.7-154-g292b299e+
Dec 15 01:19:10.760424 lb1 Keepalived[6896]: NOTICE: setting config option max_auto_priority should result in better keepalived performance
Dec 15 01:19:10.761352 lb1 Keepalived_vrrp[6897]: (VI_WEB) Entering BACKUP STATE (init)
Dec 15 01:19:10.761528 lb1 Keepalived[6896]: Starting VRRP child process, pid=6897
Dec 15 01:19:10.789293 lb1 Keepalived_vrrp[6897]: VRRP_Script(chk_haproxy) succeeded
Dec 15 01:19:11.587210 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:19:12.587673 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:19:13.588822 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:19:14.183902 lb1 Keepalived_vrrp[6897]: (VI_WEB) Entering MASTER STATE
Dec 15 01:19:14.094682 lb2 Keepalived_vrrp[5817]: (VI_WEB) Master received advert from 192.168.10.11 with higher priority 150, ours 100
Dec 15 01:19:14.094693 lb2 Keepalived_vrrp[5817]: (VI_WEB) Entering BACKUP STATE
```

### 4b-haproxy-lb1-hidup

```
Sebelum: VIP di lb2
Aksi: vagrant ssh lb1 -c "sudo systemctl start haproxy"
Aksi selesai: 01:20:56.687
10 detik setelah aksi: VIP di lb1
=== Ringkasan ===
Total request : 150
Berhasil      : 150
Gagal         : 0
Per web server: web1=51, web2=49, web3=50
Per LB        : lb1=70, lb2=80
Tidak ada gangguan tercatat.
CSV tersimpan : docs/hasil/fase3-4b-haproxy-lb1-hidup.csv
--- transisi Keepalived (journal) ---
Dec 15 01:20:56.834915 lb1 Keepalived_vrrp[6897]: Script `chk_haproxy` now returning 0
Dec 15 01:20:58.842305 lb1 Keepalived_vrrp[6897]: VRRP_Script(chk_haproxy) succeeded
Dec 15 01:20:58.842312 lb1 Keepalived_vrrp[6897]: (VI_WEB) Changing effective priority from 90 to 150
Dec 15 01:20:58.961343 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:20:59.966552 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:21:00.967832 lb1 Keepalived_vrrp[6897]: (VI_WEB) received lower priority (100) advert from 192.168.10.12 - discarding
Dec 15 01:21:01.371094 lb1 Keepalived_vrrp[6897]: (VI_WEB) Entering MASTER STATE
Dec 15 01:21:01.335432 lb2 Keepalived_vrrp[5817]: (VI_WEB) Master received advert from 192.168.10.11 with higher priority 150, ours 100
Dec 15 01:21:01.335440 lb2 Keepalived_vrrp[5817]: (VI_WEB) Entering BACKUP STATE
```

### 5-apache-web1-mati

```
Sebelum: VIP di lb1
Aksi: vagrant ssh web1 -c "sudo systemctl stop apache2"
Aksi selesai: 01:21:46.400
10 detik setelah aksi: VIP di lb1
=== Ringkasan ===
Total request : 150
Berhasil      : 150
Gagal         : 0
Per web server: web1=18, web2=66, web3=66
Per LB        : lb1=150
Tidak ada gangguan tercatat.
CSV tersimpan : docs/hasil/fase3-5-apache-web1-mati.csv
--- transisi Keepalived (journal) ---
```

### status.yml saat web1 mati (skenario 5)

```
    msg: 'lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=DOWN web2=UP web3=UP'
    msg: 'lb2: standby (tidak memegang VIP) | backend: web1=DOWN web2=UP web3=UP'
```

### Keadaan akhir (web1 dinyalakan lagi)

```
    msg: 'lb1: MEMEGANG VIP 192.168.10.10 | backend: web1=UP web2=UP web3=UP'
    msg: 'lb2: standby (tidak memegang VIP) | backend: web1=UP web2=UP web3=UP'
```
