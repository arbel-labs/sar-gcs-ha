# Fase 9: failover load balancer lebih cepat + uji kegagalan kasar

Diuji 28 Desember 2026 di lab yang sama dengan Fase 8 (9 VM inti, Keepalived 2.2.8, HAProxy 2.8.30). Config lama dan
baru diukur di hari yang sama dengan skrip yang sama. Penjelasan sederhana dan analogi: `docs/catatan-analisis.md`,
bagian "Failover LB dan kegagalan kasar (Fase 9)". Tabel lengkap semua percobaan: `fase9-matriks.md`.

## Ringkasan cek lulus

| Cek lulus (`docs/ROADMAP.md`) | Hasil |
|---|---|
| `matriks.py --only lb-haproxy` 3×: VIP pindah ≤ 1,5 s (Fase 7: 5,6 s) | lulus: 1,14 / 1,18 / 1,15 s (§2) |
| HAProxy macet → VIP pindah lewat priority; journal lb2 mencatat advert priority 90 | lulus: 3 dari 3 putaran, masing-masing tiga advert priority 90 di journal lb2 (§3) |
| Skenario baru terukur 3× dan dijelaskan di `catatan-analisis.md` | lulus: lima skenario baru 3×, split brain 8× (§3–5) |
| Skenario Fase 7 lain tidak memburuk | lulus: semua skenario diulang 3×, selisihnya dalam sebaran biasa (§6) |
| `site.yml` run kedua → `changed=0`; `lint.sh` lulus | lulus: dua run penuh berturut-turut `changed=0` di 9 host, sesudah lb1 tiga kali dimatikan paksa; `lint.sh` di ctrl 10 pemeriksaan `[OK]`, tanpa `[SKIP]` |

## 1. Yang diubah

Semua di satu template, `ansible/roles/keepalived/templates/keepalived.conf.j2`:

```
vrrp_track_process proses_haproxy {   # 1. proses HAProxy hilang → FAULT → VIP dilepas saat itu juga
    process haproxy
    quorum 1
    weight 0
}

vrrp_script chk_haproxy { ... weight -60 }   # 2. tetap: HAProxy ada tapi macet → 150 - 60 = 90 < 100

vrrp_instance VI_WEB {
    higher_prio_send_advert true      # 3. setelah split brain, LB yang kalah mengirim satu advert lagi
    track_process { proses_haproxy }
    track_script  { chk_haproxy }
}
```

Memasangnya di lab yang sedang dipakai hampir tidak terasa: LB di-update satu per satu, dan client Windows kehilangan
1 dari 419 request.

## 2. HAProxy lb1 mati: gangguan 5–6 s → 1 s

`systemctl stop haproxy` di lb1, 3 putaran.

| | Config lama | Config baru |
|---|---|---|
| Client pindah ke lb2 | 6,49 / 5,55 / 5,65 s | **1,14 / 1,18 / 1,15 s** |
| Baca gagal (request tiap 0,2 s) | 83 dari 236 | 3 dari 156 |
| Tulis gagal (3 drone) | 57 dari 153 | 0 dari 108 |
| Gangguan di client Windows | 5,0–6,0 s | 1,0–1,2 s |

Urutannya dengan config baru, dari journal kedua LB:

| Detik | Kejadian |
|---|---|
| 0 | HAProxy lb1 berhenti |
| 0,05–0,07 | Keepalived lb1 tahu prosesnya hilang → FAULT, melepas VIP, mengirim advert priority 0 ("saya mundur") |
| 0,67–0,68 | lb2 jadi MASTER. Jedanya *skew time* VRRP: (256 − 100) / 256 = 0,61 s |
| ±1,15 | client dilayani lb2. Paket pembuka koneksi yang hilang di sela itu dikirim ulang TCP setelah 1 s |

Jadi sisa 1 detik itu bukan lagi waktu deteksi, melainkan aturan VRRP dan TCP.

## 3. HAProxy macet: tetap lewat priority 90

`kill -STOP` membekukan HAProxy: prosesnya masih ada, tetapi tidak menjawab. `vrrp_track_process` tidak melihat apa-apa,
jadi yang bekerja adalah `chk_haproxy` dan hitungan P10. Journal putaran 1:

```
+2.90 lb1: Script `chk_haproxy` now returning 28                          (curl: waktu habis)
+4.90 lb1: (VI_WEB) Changing effective priority from 150 to 90            (gagal 2 kali)
+5.25 lb2: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
+6.26 lb2: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
+7.26 lb2: (VI_WEB) received lower priority (90) advert from 192.168.10.11 - discarding
+7.86 lb2: (VI_WEB) Entering MASTER STATE
```

lb2 MASTER di 7,86 / 7,56 / 6,89 s; gangguan baca 7,1–8,0 s; tulis gagal 4 per putaran. Ini sekarang kerusakan LB yang
paling lama terasa.

## 4. Kegagalan kasar di lb1

"Kasar" = tidak ada yang sempat berpamitan. lb2 baru yakin setelah 3 advert hilang, jadi lb2 jadi MASTER 2,7–3,2 s
setelah kejadian di ketiga skenario pertama.

| Skenario (3 putaran) | Cara | lb2 MASTER | Baca gagal | Gangguan baca | Tulis gagal |
|---|---|---|---|---|---|
| Keepalived crash total | induk dibekukan, proses VRRP lalu induknya di-`kill -9` | 2,8–3,0 s | 0 / 199 | 0 s | 0 / 135 |
| Hanya proses VRRP yang crash | `kill -9` proses anaknya; induknya menyalakan yang baru | 2,7–3,1 s | 9 / 291 | 3,0 s | 3 / 180 |
| VM lb1 mati listrik | `VBoxManage controlvm jarkom-lb1 poweroff` | 2,7–3,2 s | 10 / 165 | 3,0–4,0 s | 4 / 108 |
| HAProxy crash, dinyalakan lagi systemd | `kill -9` semua proses haproxy | 0,66–0,70 s | 3 / 315 | 1,0 s | 0 / 196 |

- **Keepalived crash total tidak terasa.** VIP masih menempel di lb1 dan HAProxy-nya masih melayani sampai lb2
  mengambil alih. Selama Keepalived lb1 belum dinyalakan lagi, VIP ada di dua mesin, dan lb1 berjalan tanpa penjaga.
- **Proses VRRP yang crash justru terasa 3 s.** Proses baru membersihkan VIP dulu, lalu mulai dari BACKUP, sehingga ada
  ±3 s tanpa pemegang VIP.
- **VM mati listrik: ±3 s.** Client Windows terganggu 3,0 s di ketiga putaran. Saat lb1 menyala lagi, VIP baru diambil
  setelah `chk_haproxy` berhasil: selama lb1 boot dan kembali, 0 dari 820 request baca dan 1 dari 489 tulis gagal.
- **HAProxy crash lalu sembuh sendiri: sedikit lebih lama daripada dulu.** Config lama 0,2–0,4 s (VIP diam di lb1);
  config baru 1,0 s, karena VIP pindah dulu ke lb2. Tulis gagal turun dari 9 menjadi 0.

Membunuh induk Keepalived saja **bukan** uji crash yang benar: proses VRRP-nya sempat berpamitan, jadi hasilnya sama
bagusnya dengan `systemctl stop`.

## 5. Split brain: masalahnya saat jaringan tersambung lagi

Advert VRRP (protokol IP 112) dibuang dua arah di lb2 dengan nftables, seperti kabel antar LB yang bermasalah padahal
client masih menjangkau keduanya. Setelah ±3 s dua LB memegang VIP. Selama itu keduanya melayani: 0 dari 538 request
baca gagal. Blokir lalu dibuka lagi pada saat yang acak, 8 putaran per config. Dengan config baru, 2 dari 345 tulis
gagal: keduanya sedang berjalan persis saat VIP kembali ke lb1.

| | Config lama | Config baru |
|---|---|---|
| Client tersangkut setelah tersambung lagi | **4 dari 8** putaran, 53–56 s | **0 dari 8** |
| Client kembali ke lb1 (putaran lancar) | 0,48–0,87 s | 0,49–0,74 s |
| Client Windows | tersangkut 10–12 s di empat putaran yang sama | tidak ada gangguan |

Penyebabnya terlihat di journal, cocok di 8 dari 8 putaran config lama: siapa yang lebih dulu mendengar lawannya.

```
lancar (putaran 1)     +9.07 lb1: Received advert from .12 with lower priority 100, ours 150, forcing new election
                       +9.07 lb2: Master received advert from .11 with higher priority 150, ours 100 → BACKUP
tersangkut (putaran 2) +8.32 lb2: Master received advert from .11 with higher priority 150, ours 100 → BACKUP
```

Baris pertama membuat lb1 mengumumkan ulang alamat kartunya (*gratuitous ARP*). Kalau lb2 mundur duluan, lb1 tidak
pernah tahu ada lawan dan tidak mengumumkan apa-apa, sehingga client terus mengirim ke lb2 yang sudah melepas VIP.
`higher_prio_send_advert true` membuat lb2 mengirim satu advert lagi sebelum mundur. Dengan config baru, baris `forcing
new election` muncul di 8 dari 8 putaran, termasuk 3 putaran (1, 4, 6) dengan urutan yang dulu selalu tersangkut.

## 6. Skenario Fase 7 diulang

| Skenario (3 putaran) | Fase 7 | Fase 9 |
|---|---|---|
| web2 mati: DOWN di HAProxy | 3,74 s, 0 gagal | 4,00 s, 0 gagal |
| Keepalived lb1 dihentikan: client pindah | 1,12 s | 1,16 s |
| Primary DB mati: primary baru | 0,65 s | 0,64 s |
| Primary DB mati: tulis gagal | 8 dari 723 | 7 dari 744 |
| Keepalived lb1 + primary DB mati: client pindah | 1,42 s (1,19–1,88) | 1,91 s (1,88–1,95) |

Baris terakhir tampak lebih lambat, jadi diperiksa di data per request. Jeda dari jawaban terakhir lb1 ke jawaban
pertama lb2 adalah 1,21 s di ketiga putaran (Fase 7: 1,20 / 1,20 / 0,20 s), dan lb2 sudah MASTER di 0,67–0,70 s. Angka
1,9 s berasal dari halaman status yang dipakai mengamati: halaman itu juga membaca database, yang sedang berganti
primary. Perpindahan LB-nya sendiri tidak melambat.

## 7. Batasan

- HAProxy macet butuh ±8 s. Bisa dipercepat dengan `interval 1` di `chk_haproxy`; belum dikerjakan.
- Paket Keepalived Ubuntu tidak menyalakan ulang dirinya setelah crash total (unit-nya tanpa `Restart=`). `start.sh`
  menyalakannya lagi; status di dashboard dan `status.yml` menunjukkan LB mana yang memegang VIP.
- Koneksi yang sedang berjalan persis saat VIP kembali ke lb1 bisa terputus. Dari Windows, 4 dari 24 perpindahan balik
  memunculkan satu request gagal (0,2–0,3 s); dari Linux (ctrl) tidak ada.
- Waktu lb1 kembali setelah mati listrik tidak bisa dibandingkan antar putaran. Putaran 1 dinyalakan dengan `vagrant up`
  (60 s), putaran 2 dan 3 langsung lewat VirtualBox (45–46 s), karena `vagrant up` menggantung setelah VM-nya menyala
  dan percobaan berikutnya tertunda. Waktu pindah ke lb2 tidak terpengaruh.
- Semua VM ada di satu laptop, jadi yang diuji adalah matinya satu VM, bukan matinya mesin fisik atau switch.

## 8. Cara mengulang

```bash
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only lb-haproxy,lb-haproxy-crash,lb-macet,lb-crash,lb-vrrp-crash
./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --only split-brain --rounds 8
./tests/lb_mati_listrik.sh 3        # dari Git Bash di laptop: VM lb1 dimatikan paksa 3 kali
```

Hasilnya masuk `docs/hasil/uji-matriks.md` (tidak ikut git), jadi angka resmi di folder ini tidak tertimpa. Data mentah:
`fase9/` (config baru) dan `fase9/sebelum/` (config lama).
