# Fase 1 — Fondasi lab: bukti Cek lulus

Tanggal: 2026-12-15 00:50 WIB · Host: Windows 10, VirtualBox 7.2.22r175245 (mode NEM di atas Hyper-V), Vagrant 2.4.9 · box bento/ubuntu-24.04

## 1. `vagrant status` → 9 VM running (web4/db4 memang belum)

```
ctrl                      running (virtualbox)
lb1                       running (virtualbox)
lb2                       running (virtualbox)
web1                      running (virtualbox)
web2                      running (virtualbox)
web3                      running (virtualbox)
db1                       running (virtualbox)
db2                       running (virtualbox)
db3                       running (virtualbox)
web4                      not created (virtualbox)
db4                       not created (virtualbox)
```

## 2. `ansible all -m ping` → semua SUCCESS

```
ctrl | SUCCESS => pong
db1 | SUCCESS => pong
db2 | SUCCESS => pong
db3 | SUCCESS => pong
lb1 | SUCCESS => pong
lb2 | SUCCESS => pong
web1 | SUCCESS => pong
web2 | SUCCESS => pong
web3 | SUCCESS => pong
```

## 3. `--tags common` run pertama (mengubah) dan kedua (harus `changed=0`)

Run pertama:

```
PLAY RECAP *********************************************************************
ctrl                       : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db1                        : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db2                        : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db3                        : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=7    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=7    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=8    changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Run kedua (idempotent):

```
PLAY RECAP *********************************************************************
ctrl                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db1                        : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db2                        : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
db3                        : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=7    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=7    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

## 4. Cek tambahan: zona waktu, IP lab, `/etc/hosts`

`127x` = jumlah baris `127.0.1.1`/`127.0.2.1` di `/etc/hosts` (harus 0); `resolve` = IP hasil resolve hostname sendiri (harus IP lab).

```
ctrl: tz=Asia/Jakarta lab=eth1 UP 192.168.10.40/24  127x=0 resolve=192.168.10.40
db1: tz=Asia/Jakarta lab=eth1 UP 192.168.10.31/24  127x=0 resolve=192.168.10.31
db2: tz=Asia/Jakarta lab=eth1 UP 192.168.10.32/24  127x=0 resolve=192.168.10.32
db3: tz=Asia/Jakarta lab=eth1 UP 192.168.10.33/24  127x=0 resolve=192.168.10.33
lb1: tz=Asia/Jakarta lab=eth1 UP 192.168.10.11/24  127x=0 resolve=192.168.10.11
lb2: tz=Asia/Jakarta lab=eth1 UP 192.168.10.12/24  127x=0 resolve=192.168.10.12
web1: tz=Asia/Jakarta lab=eth1 UP 192.168.10.21/24  127x=0 resolve=192.168.10.21
web2: tz=Asia/Jakarta lab=eth1 UP 192.168.10.22/24  127x=0 resolve=192.168.10.22
web3: tz=Asia/Jakarta lab=eth1 UP 192.168.10.23/24  127x=0 resolve=192.168.10.23
```

`/etc/hosts` di web1:

```
127.0.0.1 localhost

# The following lines are desirable for IPv6 capable hosts
::1     ip6-localhost ip6-loopback
fe00::0 ip6-localnet
ff00::0 ip6-mcastprefix
ff02::1 ip6-allnodes
ff02::2 ip6-allrouters
# BEGIN LAB JARKOM (dikelola Ansible)
192.168.10.40 ctrl
192.168.10.31 db1
192.168.10.32 db2
192.168.10.33 db3
192.168.10.11 lb1
192.168.10.12 lb2
192.168.10.21 web1
192.168.10.22 web2
192.168.10.23 web3
192.168.10.10 vip
# END LAB JARKOM (dikelola Ansible)
```
