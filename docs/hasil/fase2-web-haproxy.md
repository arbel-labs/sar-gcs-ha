# Fase 2 — Web tier + HAProxy: bukti Cek lulus

Tanggal: 2026-12-15 WIB · lb1 192.168.10.11 → web1–web3 (round robin, health check `GET /health.php`, `inter 2s fall 2 rise 2`).
db1–db3 sengaja dimatikan (`vagrant halt`) selama Fase 2 untuk menghemat RAM laptop; playbook dijalankan dengan `--limit 'all:!dbservers'`.

## 1. Playbook `--tags common,web,haproxy` (run kedua harus `changed=0`)

Run pertama:

```
PLAY RECAP *********************************************************************
ctrl                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=11   changed=3    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=11   changed=3    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=13   changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=13   changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=13   changed=4    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

Run kedua (idempotent):

```
PLAY RECAP *********************************************************************
ctrl                       : ok=8    changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb1                        : ok=10   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
lb2                        : ok=10   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web1                       : ok=13   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web2                       : ok=13   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
web3                       : ok=13   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

## 2. Distribusi 30 request ke lb1 (`./tests/lb_distribution.sh http://192.168.10.11/whoami.php 30`)

```
Mengirim 30 request ke http://192.168.10.11/whoami.php ...
     10 web3
     10 web2
     10 web1
```

## 3. Dashboard dan stats HAProxy

- `http://192.168.10.11/` → HTTP 200, header `X-Via-LB: lb1`, kartu "Dilayani web server" berisi nama web. Pesan
  "Database belum bisa dihubungi: Connection refused" memang normal di Fase 2 (DB belum dibuat).
- `http://192.168.10.12/whoami.php` → HTTP 200, `X-Via-LB: lb2` (lb2 siap untuk Fase 3).
- `http://192.168.10.11/lb-health` → 200 (dijawab HAProxy sendiri, dipakai Keepalived di Fase 3).
- `http://192.168.10.11:8404/stats` (CSV) sebelum uji: web1, web2, web3 `UP` dengan `L7OK`.

## 4. web2 dimatikan (`vagrant ssh web2 -c "sudo systemctl stop apache2"`)

| Kejadian | Waktu | Keterangan |
|---|---|---|
| apache web2 dihentikan | 01:01:49 | perintah `vagrant ssh` selesai |
| 30 request langsung dikirim (sebelum HAProxy tahu) | 01:01:49–52 | **30/30 HTTP 200** — `option redispatch` + `retries 2` mengalihkan request yang gagal ke web lain |
| HAProxy menandai web2 DOWN | 01:01:52.66 | ±3–4 detik (2 cek gagal × 2 detik), alasan `Layer4 connection problem, Connection refused` |
| apache web2 dinyalakan | 01:02:15 | |
| HAProxy menandai web2 UP | +3,6 detik | `rise 2` → `L7OK` |

Log HAProxy lb1:

```
Dec 15 01:01:52.661069 lb1 haproxy[4288]: [WARNING]  (4288) : Server be_web/web2 is DOWN, reason: Layer4 connection problem, info: "Connection refused", check duration: 0ms. 2 active and 0 backup servers left. 0 sessions active, 0 requeued, 0 remaining in queue.
```

Distribusi saat web2 DOWN:

```
Mengirim 30 request ke http://192.168.10.11/whoami.php ...
     15 web3
     15 web1
```

Distribusi setelah web2 UP lagi:

```
Mengirim 30 request ke http://192.168.10.11/whoami.php ...
     10 web3
     10 web2
     10 web1
```

## 5. Benchmark

Lihat [fase2-benchmark.md](fase2-benchmark.md).
