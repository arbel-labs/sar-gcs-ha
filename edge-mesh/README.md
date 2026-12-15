# Edge mesh: drone → GCS lewat batman-adv + ECMP (Fase 6, opsional)

Bagian ini mengikuti materi P9 (load balancing wireless mesh). Trafik 3 drone (video, telemetri,
deteksi objek) dari node A dikirim ke GCS lewat dua relay (B dan C) supaya tidak menumpuk di satu jalur.
Ujung tujuannya adalah backend HA di jaringan lab (VIP 192.168.10.10). Throughput diukur sampai gateway D,
karena yang diteliti kapasitas relay B/C; hop D → lab (kabel) bukan leher botolnya.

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

## Cara utama: lab VM otomatis (dipakai untuk laporan)

Satu VM `edge` (384 MB) berisi keempat node: A, B, C adalah *network namespace* (tumpukan jaringan
terpisah di dalam satu kernel), VM-nya sendiri adalah D. Kabel antar node = pasangan veth (A–B, A–C, B–D,
C–D, MTU 1560), di atasnya batman-adv. Semua dibangun role Ansible `edge_mesh`.

```bash
vagrant up edge
# buka komentar baris edge di ansible/inventory/hosts.ini (grup [mesh])
./scripts/ctrl.sh ansible-playbook playbooks/edge-mesh.yml        # bangun (run kedua: changed=0)
./scripts/ctrl.sh ansible mesh -b -a "edge-mesh status"            # tetangga batman, rute, pembatas
./scripts/ctrl.sh ansible-playbook playbooks/mesh-ukur.yml         # 5 skenario, ±5 menit
# hasil: docs/hasil/fase6-mesh-ukur.md (+ .json); analisis: docs/hasil/fase6-mesh.md
# selesai: komentari lagi baris edge, lalu vagrant halt edge (RAM laptop kembali longgar)
```

Perintah di VM edge (`vagrant ssh edge`, lalu `sudo`):

| Perintah | Fungsi |
|---|---|
| `edge-mesh status` | tetangga langsung tiap node, tabel originator A, rute A, pembatas B/C |
| `edge-mesh route single` · `route ecmp` · `route weighted 4 1` | rute A ke lab |
| `edge-mesh shape 20mbit 5mbit` · `shape off off` | batasi upload relay B / C |
| `edge-mesh paths 32` | relay yang dipilih ECMP untuk 32 flow contoh |
| `edge-mesh default` | kembali ke keadaan awal (ECMP 1:1, 20 / 20 Mbit) |
| `mesh-ukur --label coba --udp-mbit 30` | ukur keadaan sekarang (ping, TCP 16 flow, UDP 32 flow), keluaran JSON |
| `ip netns exec A drone-sim --duration 10` | 3 drone di A mengirim telemetry ke VIP lewat mesh |
| `ip netns exec A bash` | "masuk" ke node A (keluar dengan `exit`) |

Layanan `edge-mesh.service` membangun ulang mesh setiap VM edge menyala.

## Cara manual: perangkat fisik / VM terpisah

Skrip di folder ini untuk mesh di perangkat nyata (atau 4 VM terpisah).

### Perangkat

- **Laptop/HP Ubuntu nyata**: setup BATMAN dari tugas sebelumnya bisa dipakai ulang. Interface Wi-Fi
  harus sudah dalam mode ad-hoc (IBSS) atau mesh point sebelum `mesh-up.sh`.
- **VM kecil**: tambahkan VM A/B/C/D di VirtualBox dengan satu kartu "Internal Network" bersama
  (mis. `mesh`), lalu D diberi kartu kedua ke jaringan lab. batman-adv jalan di atas kabel virtual juga.

### Langkah

```bash
# 1. Di setiap node (ganti iface & IP sesuai tabel)
sudo ./mesh-up.sh enp0s9 10.10.10.1/24

# 2. Relay B dan C
sudo ./relay.sh

# 3. Gateway D (iface yang terhubung ke 192.168.10.0/24)
sudo ./gateway.sh enp0s8

# 4. Di D: server iperf3
iperf3 -s

# 5. Di A: pilih skenario, lalu ukur (GCS = alamat D di jaringan lab, bukan 10.10.10.4)
export GCS=192.168.10.50
sudo ./routes.sh single      &&  ./measure.sh single
sudo ./routes.sh ecmp        &&  ./measure.sh ecmp
sudo WB=3 WC=1 ./routes.sh weighted && ./measure.sh weighted-3-1
```

Selama tiap pengukuran, jalankan `./counters.sh start` di B dan C sebelum `measure.sh`, lalu
`./counters.sh stop` sesudahnya, untuk melihat berapa MB trafik yang lewat tiap relay.

### Pertanyaan lanjutan dosen: B 20 Mbps, C 5 Mbps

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
- **ICMP redirect**: relay B/C menerima paket dari A lewat bat0 dan meneruskannya lewat bat0 juga (ke D).
  Linux lalu mengirim ICMP redirect ke A ("langsung saja ke D"). Kalau A menurut, rute ECMP dilangkahi.
  Karena itu B/C `send_redirects=0` dan A `accept_redirects=0` (sudah di `relay.sh`, `routes.sh`, role `edge_mesh`).
- **Ujung pengukuran harus alamat lab D** (mis. 192.168.10.50). Alamat mesh D (10.10.10.4) satu subnet dengan
  bat0, jadi tidak lewat rute ECMP; batman yang memilih satu jalur.
- **`ip route get` harus pakai `from <IP A>`** untuk memprediksi jalur sebuah flow. Tanpa itu hash dihitung
  dengan IP asal 0.0.0.0 dan hasilnya berbeda dengan paket sungguhan.
- **Bridge Loop Avoidance** batman dimatikan (`mesh-up.sh`, role `edge_mesh`): hanya berguna kalau bat0
  di-bridge ke LAN. Di lab namespace, BLA aktif membuat ARP broadcast antar node hilang.
