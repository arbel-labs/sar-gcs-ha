# Fase 6 — Hasil ukur edge mesh

> Dibuat otomatis oleh `playbooks/mesh-ukur.yml` pada 2026-12-15 13:29 WIB. Jangan diedit tangan:
> jalankan ulang playbook. Data mentah: `fase6-mesh-ukur.json`. Analisis: `fase6-mesh.md`.

Semua uji dari node **A** (drone, 10.10.10.1) lewat relay **B** / **C** ke gateway **D** (192.168.10.50),
15 detik per uji:

- **TCP**: `iperf3 -P 16` ke server iperf3 di D. TCP menyesuaikan lajunya sendiri (seperti upload foto).
- **UDP**: 32 flow beban tetap (port asal 41001–41032, paket 1200 byte), pengirim/penerima `mesh-ukur`.
  Seperti video drone: laju tidak turun walau jalur penuh, jadi kelebihan beban = paket hilang.
- **Pembatas**: `tbf` di bat0 relay (kapasitas "radio" relay ke D). Flow per relay ditentukan dengan
  `ip route get` (5-tuple yang sama dengan paket sungguhan) dan dicocokkan dengan counter `tx_bytes` bat0 relay.

## Ringkasan

| # | Skenario | Batas B / C | TCP total | UDP dikirim → diterima | UDP loss | Delay UDP rata-rata / p95 |
|---|---|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 20Mbit / 20Mbit | 18.6 Mbit/s | 30.0 → 19.8 Mbit/s | 33.94 % | 58.04 / 63.17 ms |
| 2 | ECMP 1:1 | 20Mbit / 20Mbit | 37.7 Mbit/s | 30.0 → 30.0 Mbit/s | 0.00 % | 0.29 / 0.63 ms |
| 3 | Weighted 3:1 | 20Mbit / 20Mbit | 37.8 Mbit/s | 30.0 → 23.6 Mbit/s | 21.29 % | 48.54 / 63.00 ms |
| 4 | B 20 / C 5, ECMP 1:1 | 20Mbit / 5Mbit | 23.5 Mbit/s | 20.0 → 15.6 Mbit/s | 21.93 % | 29.93 / 99.75 ms |
| 5 | B 20 / C 5, weighted 4:1 | 20Mbit / 5Mbit | 23.5 Mbit/s | 20.0 → 20.0 Mbit/s | 0.00 % | 0.42 / 0.95 ms |

## Pembagian per relay

UDP (beban tetap):

| # | Skenario | Flow B / C | Lewat B: dikirim → diterima, loss, delay p95 | Lewat C: dikirim → diterima, loss, delay p95 | Counter bat0 B / C |
|---|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 32 / 0 | 30.0 → 19.8 Mbit/s, 33.94 %, 63.17 ms | 0.0 → 0.0 Mbit/s, 0.00 %, – ms | 37.6 / 0.0 MB (100.0 % lewat B) |
| 2 | ECMP 1:1 | 17 / 15 | 15.9 → 15.9 Mbit/s, 0.00 %, 0.64 ms | 14.1 → 14.1 Mbit/s, 0.00 %, 0.60 ms | 30.24 / 26.68 MB (53.1 % lewat B) |
| 3 | Weighted 3:1 | 28 / 4 | 26.3 → 19.9 Mbit/s, 24.34 %, 63.09 ms | 3.8 → 3.8 Mbit/s, 0.00 %, 0.50 ms | 37.68 / 7.11 MB (84.1 % lewat B) |
| 4 | B 20 / C 5, ECMP 1:1 | 17 / 15 | 10.6 → 10.6 Mbit/s, 0.00 %, 0.52 ms | 9.4 → 5.0 Mbit/s, 46.79 %, 101.36 ms | 20.16 / 9.47 MB (68.0 % lewat B) |
| 5 | B 20 / C 5, weighted 4:1 | 28 / 4 | 17.5 → 17.5 Mbit/s, 0.00 %, 0.97 ms | 2.5 → 2.5 Mbit/s, 0.00 %, 0.85 ms | 33.21 / 4.74 MB (87.5 % lewat B) |

TCP (menyesuaikan laju):

| # | Skenario | Flow B / C | Data lewat B / C | Porsi B | Retransmisi |
|---|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 16 / 0 | 37.83 / 0.0 MB | 100.0 % | 989 |
| 2 | ECMP 1:1 | 5 / 11 | 37.83 / 37.85 MB | 50.0 % | 670 |
| 3 | Weighted 3:1 | 11 / 5 | 37.87 / 37.84 MB | 50.0 % | 626 |
| 4 | B 20 / C 5, ECMP 1:1 | 6 / 10 | 37.89 / 9.54 MB | 79.9 % | 672 |
| 5 | B 20 / C 5, weighted 4:1 | 13 / 3 | 37.86 / 9.5 MB | 79.9 % | 730 |

## Latensi saat jaringan sepi (ping 30×)

| # | Skenario | A → D (mesh saja): rata-rata / maks | A → ctrl (sampai lab): rata-rata / maks | Loss |
|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 0.072 / 0.194 ms | 1.010 / 2.166 ms | 0.0 % / 0.0 % |
| 2 | ECMP 1:1 | 0.081 / 0.279 ms | 1.047 / 1.585 ms | 0.0 % / 0.0 % |
| 3 | Weighted 3:1 | 0.077 / 0.357 ms | 0.949 / 1.981 ms | 0.0 % / 0.0 % |
| 4 | B 20 / C 5, ECMP 1:1 | 0.074 / 0.232 ms | 0.955 / 1.822 ms | 0.0 % / 0.0 % |
| 5 | B 20 / C 5, weighted 4:1 | 0.063 / 0.117 ms | 1.120 / 2.642 ms | 0.0 % / 0.0 % |

## CPU VM edge selama uji

Memastikan yang terukur adalah kapasitas relay, bukan CPU VM (1 vCPU) yang habis.

| # | Skenario | CPU sibuk saat TCP | CPU sibuk saat UDP | Durasi TCP (iperf3) |
|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 8.5 % | 7.3 % | 15.0 s |
| 2 | ECMP 1:1 | 8.9 % | 1.8 % | 15.0 s |
| 3 | Weighted 3:1 | 12.6 % | 9.2 % | 15.0 s |
| 4 | B 20 / C 5, ECMP 1:1 | 11.0 % | 5.0 % | 15.0 s |
| 5 | B 20 / C 5, weighted 4:1 | 10.3 % | 2.7 % | 15.0 s |

## Keadaan mesh sebelum diukur (`edge-mesh status`)

```
A (drone, 10.10.10.1)
    tetangga langsung: B  lewat ke-b  (terakhir terlihat 0.602s)
    tetangga langsung: C  lewat ke-c  (terakhir terlihat 0.538s)
B (relay, 10.10.10.2)
    tetangga langsung: A  lewat ke-a  (terakhir terlihat 0.675s)
    tetangga langsung: D  lewat ke-d  (terakhir terlihat 0.412s)
C (relay, 10.10.10.3)
    tetangga langsung: A  lewat ke-a  (terakhir terlihat 0.684s)
    tetangga langsung: D  lewat ke-d  (terakhir terlihat 0.421s)
D (gateway, 10.10.10.4)
    tetangga langsung: B  lewat ke-b  (terakhir terlihat 0.626s)
    tetangga langsung: C  lewat ke-c  (terakhir terlihat 0.499s)
Tabel originator A (jalur batman ke tiap node, * = yang dipakai):
  * ke C  lewat C  (ke-c, TQ 118/255)
    ke D  lewat C  (ke-c, TQ 53/255)
  * ke D  lewat B  (ke-b, TQ 53/255)
    ke B  lewat C  (ke-c, TQ 25/255)
  * ke B  lewat B  (ke-b, TQ 118/255)
Rute A ke lab:
    192.168.10.0/24 
    	nexthop via 10.10.10.2 dev bat0 weight 1 
    	nexthop via 10.10.10.3 dev bat0 weight 1 
Pembatas upload relay:
    B: qdisc tbf 8007: root refcnt 2 rate 20Mbit burst 32Kb lat 50ms 
    C: qdisc tbf 8008: root refcnt 2 rate 20Mbit burst 32Kb lat 50ms 
```

## Ujung ke ujung: drone di A → mesh → D (NAT) → VIP → web → DB

`ip netns exec A drone-sim --duration 10 --interval 1`

```
=== Ringkasan ===
Telemetry dikirim : 30
Berhasil ditulis  : 30
Gagal             : 0
Per web server    : web1=10, web2=10, web3=10
Ditulis di node DB: db3=30
Tidak ada gangguan tulis tercatat.
```
