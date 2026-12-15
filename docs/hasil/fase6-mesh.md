# Fase 6 — Edge mesh drone → GCS (batman-adv + ECMP): bukti Cek lulus

Tanggal: 2026-12-15 WIB · VM `edge` (384 MB, 1 vCPU) · dibangun dengan `playbooks/edge-mesh.yml`, diukur dengan
`playbooks/mesh-ukur.yml`. Tabel lengkap (dibuat otomatis): [`fase6-mesh-ukur.md`](fase6-mesh-ukur.md),
data mentah: [`fase6-mesh-ukur.json`](fase6-mesh-ukur.json).

## Topologi: empat node mesh di dalam satu VM

```
  A (drone) ──ke-b══ke-a── B (relay) ──ke-d══ke-b──┐
     │                                             D (gateway = VM edge) ── eth1 ── 192.168.10.0/24 (lab)
     └─────ke-c══ke-a── C (relay) ──ke-d══ke-c─────┘        NAT ke 192.168.10.50, server iperf3
```

| Node | Tempat | bat0 | Peran |
|---|---|---|---|
| A | namespace `A` | 10.10.10.1 | drone, sumber trafik; tempat rute ECMP |
| B | namespace `B` | 10.10.10.2 | relay 1, upload ke D dibatasi 20 Mbit/s |
| C | namespace `C` | 10.10.10.3 | relay 2, upload ke D dibatasi 20 Mbit/s (pertanyaan lanjutan: 5 Mbit/s) |
| D | namespace utama VM | 10.10.10.4 | gateway ke lab (NAT), alamat lab 192.168.10.50 |

- **Kenapa satu VM?** Dengan 9 VM menyala, RAM laptop tinggal ±0,8 GB; empat VM baru tidak muat.
  *Network namespace* memberi tiap node tumpukan jaringan sendiri (kartu, IP, tabel rute, sysctl) di dalam satu
  kernel. Analogi: satu gedung dengan empat kantor; tiap kantor punya resepsionis dan buku alamat sendiri.
- **Kabel** = pasangan veth (MTU 1560, karena batman menambah ±32 byte header). **Mesh** = batman-adv (`bat0`)
  di tiap node. Tidak ada kabel B–C dan A–D, jadi A hanya bisa ke D lewat B atau C (2 hop).
- **Kapasitas "radio" relay** = `tbf` di `bat0` B dan C: hanya paket IP yang diteruskan relay ke D (arah upload
  drone) yang dibatasi. Paket kendali batman (OGM) tidak lewat bat0, jadi mesh tidak ikut "putus" saat jalur penuh.

## Cek lulus

| # | Cek | Hasil |
|---|---|---|
| 1 | Mesh terbentuk: A bertetangga langsung dengan B dan C, D hanya terjangkau lewat relay | ✅ `edge-mesh status` di bawah |
| 2 | ECMP membagi flow ke dua relay | ✅ 32 flow UDP: B 17 / C 15; counter bat0 relay 30,2 / 26,7 MB (53 / 47 %) |
| 3 | Tabel skenario (single vs ECMP vs weighted) + counter relay membuktikan trafik terbagi | ✅ tabel di bawah (5 skenario) |
| 4 | Pertanyaan lanjutan modul: B 20 / C 5 Mbit, ECMP 1:1 vs 4:1 | ✅ loss 21,9 % → 0 % |
| 5 | Playbook idempotent | ✅ run kedua `edge-mesh.yml`: `changed=0` |
| 6 | Mesh terbangun sendiri setelah VM edge reboot | ✅ `edge-mesh.service` aktif, tetangga lengkap, uptime 0 menit |
| 7 | Ujung ke ujung: drone di A → mesh → D (NAT) → VIP → web → DB | ✅ 30/30 telemetry tertulis, web1=10 web2=10 web3=10 |

Idempotensi (`./scripts/ctrl.sh ansible-playbook playbooks/edge-mesh.yml`, run kedua):

```
edge                       : ok=14   changed=0    unreachable=0    failed=0    skipped=0    rescued=0    ignored=0
```

`edge-mesh status` sebelum diukur. A bertetangga langsung dengan B dan C; D tidak pernah jadi tetangga A. Ke D,
batman hanya memakai **satu** jalur terbaik (`*`), di sini lewat B; ECMP di lapisan IP yang membuat C ikut terpakai
(bagian B dan C dipotong; lengkapnya di `fase6-mesh-ukur.md`):

```
A (drone, 10.10.10.1)
    tetangga langsung: B  lewat ke-b  (terakhir terlihat 0.602s)
    tetangga langsung: C  lewat ke-c  (terakhir terlihat 0.538s)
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
```

## Hasil

Dari A ke gateway D, 15 detik per uji. **TCP** = 16 flow iperf3 (laju menyesuaikan, seperti upload foto).
**UDP** = 32 flow beban tetap dengan port asal tetap (laju tidak bisa turun, seperti video drone).

| # | Skenario | Batas B / C | TCP total | UDP dikirim → diterima | UDP loss | Delay UDP p95 | Flow UDP B / C | Counter relay B / C (UDP) |
|---|---|---|---|---|---|---|---|---|
| 1 | Single path (semua lewat B) | 20 / 20 | 18,6 Mbit/s | 30,0 → 19,8 | **33,9 %** | 63,2 ms | 32 / 0 | 37,6 / 0 MB |
| 2 | ECMP 1:1 | 20 / 20 | **37,7 Mbit/s** | 30,0 → 30,0 | **0 %** | 0,6 ms | 17 / 15 | 30,2 / 26,7 MB |
| 3 | Weighted 3:1 | 20 / 20 | 37,8 Mbit/s | 30,0 → 23,6 | 21,3 % | 63,0 ms | 28 / 4 | 37,7 / 7,1 MB |
| 4 | B 20 / C 5, ECMP 1:1 | 20 / 5 | 23,5 Mbit/s | 20,0 → 15,6 | **21,9 %** | 99,8 ms | 17 / 15 | 20,2 / 9,5 MB |
| 5 | B 20 / C 5, weighted 4:1 | 20 / 5 | 23,5 Mbit/s | 20,0 → 20,0 | **0 %** | 1,0 ms | 28 / 4 | 33,2 / 4,7 MB |

Per relay (UDP), dari `fase6-mesh-ukur.md`:

| # | Skenario | Lewat B: dikirim → diterima, loss | Lewat C: dikirim → diterima, loss |
|---|---|---|---|
| 3 | Weighted 3:1 | 26,3 → 19,9 Mbit/s, **24,3 %** | 3,8 → 3,8 Mbit/s, 0 % |
| 4 | B 20 / C 5, ECMP 1:1 | 10,6 → 10,6 Mbit/s, 0 % | 9,4 → 5,0 Mbit/s, **46,8 %**, delay p95 101 ms |
| 5 | B 20 / C 5, weighted 4:1 | 17,5 → 17,5 Mbit/s, 0 % | 2,5 → 2,5 Mbit/s, 0 % |

Latensi saat sepi: A → D 0,06–0,08 ms (veth, tanpa radio), A → ctrl ±1 ms (lewat kartu VirtualBox). CPU VM edge
selama uji 2–13 % dan durasi TCP tepat 15,0 s, jadi yang terukur adalah kapasitas relay, bukan CPU.

### Cara membaca

1. **Single vs ECMP.** Satu relay = plafon 20 Mbit/s. ECMP memakai dua relay sekaligus: TCP naik 18,6 → 37,7
   Mbit/s (×2). Video 30 Mbit/s lewat satu relay kehilangan 34 % paket dan tertahan 58–63 ms di antrean relay
   (antrean `tbf` 50 ms penuh); dibagi dua relay, loss 0 % dan delay 0,6 ms.
2. **Bobot harus mengikuti kapasitas.** Pada dua relay yang sama kuat, bobot 3:1 justru merusak: B kebanjiran
   (26,3 Mbit/s masuk ke jalur 20) dan kehilangan 24 % paket, sementara C hanya terpakai 3,8 Mbit/s.
3. **Pertanyaan lanjutan B 20 / C 5.** ECMP 1:1 tidak tahu C lebih kecil: separuh flow dikirim ke C (9,4 Mbit/s ke
   jalur 5), C kehilangan 47 % dan delay-nya 101 ms, padahal B masih longgar. Bobot 4:1 (= 20:5) memindahkan beban
   ke B: kedua relay di bawah kapasitas, loss 0 %.
4. **TCP tidak peka bobot.** TCP total 37,7 vs 37,8 (1:1 vs 3:1) dan 23,5 vs 23,5 (B20/C5). TCP memperlambat diri
   sampai muat di jalurnya, jadi selama tiap relay kebagian minimal satu flow, totalnya = jumlah kapasitas
   (20 + 5 = 25, terukur 23,5 setelah overhead). Bobot penting untuk trafik yang **tidak bisa melambat** (video,
   telemetri real-time): di situ salah bobot = paket hilang.
5. **Bobot = peluang, bukan jatah pasti.** Linux membagi ruang hash sesuai bobot, lalu tiap flow jatuh ke satu
   sisi. Dengan 32 flow, bobot 3:1 (harapan 24/8) dan 4:1 (harapan 25,6/6,4) sama-sama menghasilkan 28/4.
   Kunci hash juga diacak tiap boot: setelah reboot, 32 flow yang sama terbagi 18/14 (sebelumnya 17/15).
   Makin banyak flow, makin dekat ke rasio bobot.

## Temuan saat membangun

| # | Gejala | Akar masalah | Perbaikan |
|---|---|---|---|
| 1 | Antar namespace `batctl ping` (L2) lancar, tapi `ping` IP 100 % gagal; ARP `FAILED`, `tx_dropped` bat0 naik | Bridge Loop Avoidance batman membuang ARP broadcast (dicari dengan mematikan fitur satu per satu: `bl 0` langsung beres) | BLA dimatikan. BLA hanya untuk bat0 yang di-bridge ke LAN; di sini bat0 di-routing |
| 2 | (risiko, dibuktikan di bawah) relay dilangkahi | Relay meneruskan paket keluar lewat kartu yang sama dengan kartu masuk (bat0), jadi Linux mengirim ICMP redirect ke A | B/C `send_redirects=0`, A `accept_redirects=0` |
| 3 | Uji TCP `-t 5` ke ctrl berjalan 40,7 s, CPU VM 100 % *system* | Tiap paket keluar VM lewat kartu VirtualBox (di atas Hyper-V) mahal; 1 vCPU habis sebelum relay penuh | Ujung pengukuran = alamat lab D (192.168.10.50): durasi tepat 5,0 s, CPU ±10 %. Jalur sampai lab dibuktikan dengan ping + drone-sim |
| 4 | `iperf3 -u` tetap membuat CPU 100 % dan loss 0,8 % walau jalur longgar | iperf3 3.16 mengatur laju UDP dengan *busy-loop* | Pengirim/penerima UDP sendiri di `mesh-ukur` (kirim per 5 ms lalu tidur): CPU 2–9 % |
| 5 | Prediksi `ip route get` (20 flow ke B) tidak cocok dengan counter relay (53 / 47 %) | Tanpa `from`, hash dihitung dengan IP asal 0.0.0.0, padahal paket sungguhan memakai 10.10.10.1 | `ip route get ... from 10.10.10.1`: prediksi 17/15 cocok dengan counter |

Bukti temuan 2. Redirect sengaja dinyalakan sebentar (B/C `send_redirects=1`, A `accept_redirects=1`), diukur 5 detik,
lalu dipulihkan dan mesh dibangun ulang:

| Keadaan | TCP total | Data TCP lewat relay B / C | Data UDP lewat relay B / C |
|---|---|---|---|
| Redirect dimatikan (role) | 36,5 Mbit/s | 12,84 / 12,83 MB | 10,07 / 8,89 MB |
| Redirect dinyalakan | **2360,9 Mbit/s** | **0,6** / 12,78 MB | **0,0** / 8,89 MB |

A menerima redirect dari B ("langsung saja ke 10.10.10.4"), sehingga semua flow jatahnya B dikirim langsung ke D.
batman tetap mengantar paket itu lewat salah satu relay di lapisan 2, tetapi tidak lagi lewat lapisan IP relay:
counter B jadi 0, ECMP tidak berlaku lagi, dan pembatas 20 Mbit/s ikut terlewati (2,3 Gbit/s = kecepatan veth tanpa pembatas).

## Cara mengulang

```bash
vagrant up edge
# buka komentar baris edge di ansible/inventory/hosts.ini (grup [mesh])
./scripts/ctrl.sh ansible-playbook playbooks/edge-mesh.yml
./scripts/ctrl.sh ansible mesh -b -a "edge-mesh status"
./scripts/ctrl.sh ansible-playbook playbooks/mesh-ukur.yml      # menimpa fase6-mesh-ukur.md/.json
# selesai: komentari lagi baris edge, lalu vagrant halt edge
```

## Batasan

- Semua node berbagi satu kernel dan CPU. Tidak ada radio sungguhan: tidak ada interferensi atau rebutan kanal,
  kapasitas relay disimulasikan dengan `tbf`, dan latensi jauh lebih kecil daripada Wi-Fi nyata. Yang dibandingkan
  adalah **perbedaan antar skenario**, bukan angka absolut.
- ECMP hanya mengatur arah upload (A → D). Arah balik (ACK TCP, D → A) diantar batman lewat satu jalur terbaik.
  Untuk drone, upload (video, telemetri) adalah arah yang berat.
- Pembagian flow bergantung pada hash (berubah tiap boot), jadi angka per relay bisa sedikit berbeda tiap run.
