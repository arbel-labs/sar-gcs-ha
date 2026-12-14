# Edge mesh: drone → GCS lewat batman-adv + ECMP (Fase 6, opsional)

Bagian ini mengikuti materi P9 (load balancing wireless mesh). Trafik 3 drone (video, telemetri,
deteksi objek) dari node A dikirim ke GCS lewat dua relay (B dan C) supaya tidak menumpuk di satu jalur.
Ujung tujuannya adalah backend HA di jaringan lab (VIP 192.168.10.10, server iperf3 di ctrl).

```
  A (sumber, 10.10.10.1) ──┬── B (relay, 10.10.10.2) ──┐
                           └── C (relay, 10.10.10.3) ──┴── D (gateway, 10.10.10.4) ── 192.168.10.0/24 (lab)
```

| Node | bat0 | Peran |
|---|---|---|
| A | 10.10.10.1/24 | Sumber trafik drone, tempat ECMP diatur |
| B | 10.10.10.2/24 | Relay 1 |
| C | 10.10.10.3/24 | Relay 2 |
| D | 10.10.10.4/24 | Gateway ke jaringan lab (NAT) |

## Perangkat

- **Laptop/HP Ubuntu nyata**: setup BATMAN dari tugas sebelumnya bisa dipakai ulang. Interface Wi-Fi
  harus sudah dalam mode ad-hoc (IBSS) atau mesh point sebelum `mesh-up.sh`.
- **VM kecil**: tambahkan VM A/B/C/D di VirtualBox dengan satu kartu "Internal Network" bersama
  (mis. `mesh`), lalu D diberi kartu kedua ke jaringan lab. batman-adv jalan di atas kabel virtual juga.

## Langkah

```bash
# 1. Di setiap node (ganti iface & IP sesuai tabel)
sudo ./mesh-up.sh enp0s9 10.10.10.1/24

# 2. Relay B dan C
sudo ./relay.sh

# 3. Gateway D (iface yang terhubung ke 192.168.10.0/24)
sudo ./gateway.sh enp0s8

# 4. Di ctrl: server iperf3
iperf3 -s

# 5. Di A: pilih skenario, lalu ukur
sudo ./routes.sh single      &&  ./measure.sh single
sudo ./routes.sh ecmp        &&  ./measure.sh ecmp
sudo WB=3 WC=1 ./routes.sh weighted && ./measure.sh weighted-3-1
```

Selama tiap pengukuran, jalankan `./counters.sh start` di B dan C sebelum `measure.sh`, lalu
`./counters.sh stop` sesudahnya, untuk melihat berapa MB trafik yang lewat tiap relay.

## Pertanyaan lanjutan dosen: B 20 Mbps, C 5 Mbps

```bash
sudo ./shape.sh bat0 20mbit   # di B
sudo ./shape.sh bat0 5mbit    # di C
# di A: bandingkan pembagian 1:1 dengan 4:1
sudo ./routes.sh ecmp && ./measure.sh ecmp-20-5
sudo WB=4 WC=1 ./routes.sh weighted && ./measure.sh weighted-4-1
sudo ./shape.sh bat0 clear    # di B dan C setelah selesai
```

## Hal penting

- `routes.sh` menyetel `net.ipv4.fib_multipath_hash_policy=1` (hash L4). Dengan nilai default 0, Linux
  hanya melihat IP asal + tujuan, jadi semua flow dari A ke satu server lewat jalur yang sama dan ECMP
  terlihat tidak bekerja.
- Satu koneksi TCP tidak pernah dipecah ke dua jalur. Pembagian baru terlihat dengan banyak flow
  (`iperf3 -P 8`).
- Kalau B dan C memakai kanal radio yang sama, kapasitas totalnya tidak naik dua kali lipat.
