# Naskah video demo — HA GCS Backend drone SAR

Durasi total ±13 menit (12 adegan). Kalau ada batas durasi, adegan 4, 5, dan 11 bisa dipersingkat atau dibuang.

Video dibuat dalam dua rekaman terpisah:

1. **Rekam layar dulu**, mengikuti kolom "Di layar" adegan demi adegan, tanpa bicara.
2. **Rekam suara sesudahnya**, sambil memutar rekaman layar tanpa suara. Dengan begitu yang kamu ucapkan pasti
   cocok dengan yang terjadi di layar (mis. nama DB utama, angka probe).

Huruf **[A]**, **[B]**, ... menandai momen yang sama di kolom layar dan di naskah. Teks dalam *[kurung miring]*
diganti dengan yang benar-benar terlihat di rekamanmu.

---

## Sebelum merekam

**Keadaan lab** (dari Git Bash di folder proyek):

```bash
vagrant status                                          # 9 VM running; web4, db4, edge = poweroff
./scripts/ctrl.sh ansible-playbook playbooks/status.yml # VIP di lb1, 3 web UP, 3 DB ONLINE
```

- Baris `web4`, `db4`, `edge` di `ansible/inventory/hosts.ini` masih dikomentari.
- Kalau DB tidak ONLINE semua (mis. setelah laptop restart): `./scripts/ctrl.sh ansible-playbook playbooks/db-recover.yml`.
- **Untuk adegan 9:** nyalakan VM tambahan lebih dulu, karena booting ±2 menit: `vagrant up web4 db4`
  (inventory **jangan** dibuka dulu; itu bagian dari demo). Beri jeda minimal 3 menit setelah boot sebelum
  menjalankan site.yml: saat uji, site.yml yang langsung jalan setelah boot membuat laptop kewalahan dan dua
  laporan drone sempat timeout.

**Laptop:**

- Tutup aplikasi lain (RAM tinggal ±0,5 GB dengan 11 VM). Matikan notifikasi (Focus assist).
- **Simpan rekaman di drive E:, bukan C:** (C: hampir penuh). Xbox Game Bar (Win+Alt+R) menyimpan ke
  `C:\Users\...\Videos\Captures` secara bawaan; pindahkan folder Captures ke E: atau pakai OBS dengan output di E:.
- Resolusi layar 1920×1080, zoom browser 100 %. Perbesar font Git Bash dan VS Code (Ctrl + =) supaya terbaca di video.

**Jendela yang disiapkan:**

| Jendela | Isi |
|---|---|
| Browser | `http://192.168.10.10` (dashboard), tekan F11 (layar penuh), mode **Sederhana** |
| VS Code | folder proyek; tab `Vagrantfile`, `ansible/inventory/hosts.ini`, `ansible/playbooks/site.yml` |
| Gambar | `docs/topologi.png` |
| Git Bash ×2 | di folder proyek (satu untuk probe/simulator, satu untuk perintah) |

---

## Adegan 1 — Pembuka (±0:30)

**Di layar**

- [A] Dashboard, menu **Ringkasan**. Tekan **Luncurkan drone simulasi**, tunggu grafik terisi ±10 detik.

**Ucapkan**

> [A] Halo, perkenalkan, saya *[nama]*, NIM *[NIM]*. Di video ini saya mendemokan proyek akhir mata kuliah
> Jaringan Komputer Lanjut: backend *ground control station* untuk drone SAR yang *high availability* dan dibangun
> otomatis. Yang terlihat ini dashboard-nya: tiga drone simulasi sedang mengirim laporan posisi, dan semua layanan
> dalam keadaan normal.

## Adegan 2 — Masalah dan tujuan (±0:45)

**Di layar**

- [A] Tetap di Ringkasan. Arahkan kursor ke kartu **Permintaan barusan** di kanan atas.
- [B] Arahkan kursor ke tiga kartu status di kanan: Penjaga pintu, Server aplikasi, Database.

**Ucapkan**

> [A] Dalam operasi pencarian dan pertolongan, drone terus mengirim posisi dan temuan ke ground control station.
> Kalau servernya hanya satu, satu kerusakan saja membuat laporan hilang. Itu yang disebut *single point of
> failure*.
>
> [B] Jadi target proyek ini ada dua. Pertama, layanan tetap jalan walaupun satu load balancer, satu web server,
> atau satu database mati. Kedua, seluruh lab dibangun otomatis: menambah server baru cukup satu baris inventory dan
> satu perintah. Proyek ini menggabungkan materi P8 *load balancing*, P10 *high availability load balancer*, P11
> *high availability database*, dan P9 *load balancing* pada *wireless mesh* sebagai bagian opsional.

## Adegan 3 — Topologi (±1:00)

**Di layar** (buka `docs/topologi.png`, gerakkan kursor sesuai urutan)

- [A] Kotak client/drone dan VIP 192.168.10.10.
- [B] LB1 dan LB2.
- [C] Tier web: web1–web3.
- [D] Tulisan "lewat MySQL Router 6446 / 6447".
- [E] InnoDB Cluster: db1–db3.
- [F] Ansible controller, lalu web4/db4 yang bergaris putus-putus.

**Ucapkan**

> Ini topologinya. Semua berjalan sebagai VM VirtualBox di laptop, di jaringan 192.168.10.0/24.
>
> [A] Drone dan client hanya mengenal satu alamat: VIP 192.168.10.10. Ibaratnya nomor darurat 112: nomornya
> tetap, petugas yang mengangkat bisa berganti.
>
> [B] VIP dipegang salah satu dari dua load balancer yang menjalankan HAProxy dan Keepalived. lb1 bertugas, lb2
> siaga.
>
> [C] HAProxy membagi request secara *round robin* ke tiga web server PHP, dan memeriksa kesehatan tiap web setiap
> dua detik.
>
> [D] Di setiap web server ada MySQL Router, yang mengarahkan tulisan ke database utama dan bacaan ke cadangan.
> Router sengaja dipasang di tiap web, supaya router tidak menjadi titik mati yang baru.
>
> [E] Databasenya MySQL InnoDB Cluster tiga node: satu *primary* yang menerima tulisan, dua *secondary* yang selalu
> menyalin datanya.
>
> [F] Terakhir, VM ctrl adalah Ansible controller yang mengonfigurasi semua node. web4 dan db4 yang bergaris
> putus-putus adalah node tambahan untuk demo scale-out nanti.

## Adegan 4 — Infrastruktur sebagai kode (±1:15)

**Di layar**

- [A] VS Code: `Vagrantfile`, gulir ke tabel `NODES`.
- [B] `ansible/inventory/hosts.ini`.
- [C] Panel Explorer: buka folder `ansible/roles`.
- [D] `ansible/playbooks/site.yml`, gulir pelan.
- [E] Git Bash: `./scripts/ctrl.sh ansible all -m ping -o` → semua `SUCCESS`.
- [F] Git Bash: `./scripts/ctrl.sh ansible-playbook playbooks/site.yml`. Rekam sampai PLAY RECAP (±2 menit;
  **percepat saat mengedit**). Sorot kolom `changed=0` di recap.

**Ucapkan**

> [A] Semua VM didefinisikan di Vagrantfile: nama, IP, dan RAM tiap VM.
>
> [B] Sumber kebenarannya adalah inventory Ansible ini: daftar load balancer, web server, dan database beserta
> IP-nya.
>
> [C] Konfigurasinya dipecah menjadi role: haproxy, keepalived, webserver, aplikasi, MySQL server, InnoDB Cluster,
> MySQL Router, dan lainnya. Setiap file konfigurasi dibuat dari template, jadi tidak ada yang saya ketik manual
> di server.
>
> [D] Playbook site.yml menjalankan semua role itu berurutan.
>
> [E] Ansible berjalan dari VM ctrl. Dengan satu perintah ping, semua node menjawab.
>
> [F] Kalau site.yml dijalankan lagi pada lab yang sudah jadi, hasilnya *changed* sama dengan nol. Artinya
> playbook ini *idempotent*: aman dijalankan berulang kali, ia hanya mengubah yang belum sesuai. Lab ini juga sudah
> saya uji dibangun ulang dari VM kosong dengan satu perintah: selesai sekitar 14 menit tanpa error.

## Adegan 5 — Tur dashboard (±1:00)

**Di layar**

- [A] Ringkasan: arahkan kursor ke grafik **Laporan drone per server**, lalu kartu **Pembagian beban**.
- [B] Kartu kanan: **Permintaan barusan** (lb1 → web → db), lalu tiga kartu status.
- [C] Klik menu **Peta** (ikon peta).
- [D] Klik menu **Kejadian** (ikon lonceng).
- [E] Klik menu **Panduan** → tab **Cara kerja**. Arahkan kursor ke 4 langkah, lalu kotak **Ketahanan saat ini**.

**Ucapkan**

> Untuk memantau, saya membuat dashboard Pusat Kendali GCS yang diakses lewat VIP.
>
> [A] Grafik ini menunjukkan laporan drone per web server. Ketiga garis hampir sama tinggi, artinya beban terbagi
> rata.
>
> [B] Di kanan, kartu "Permintaan barusan" menunjukkan jalur request terakhir: lewat lb1, dilayani salah satu web,
> dan ditulis ke database utama. Di bawahnya status tiap lapisan.
>
> [C] Menu Peta menampilkan posisi drone.
>
> [D] Menu Kejadian mencatat setiap perubahan, misalnya server mati atau database utama berganti.
>
> [E] Menu Panduan menjelaskan perjalanan satu laporan dari VIP sampai database. Kotak "Ketahanan saat ini"
> menghitung berapa node lagi yang boleh mati di tiap lapisan sementara layanan tetap jalan.

## Adegan 6 — Demo 1: web server mati (±1:00)

**Di layar**

- [A] Panduan → tab **Uji failover**. Pilih mode **Detail** (kanan atas), supaya perintah di bawah tiap tombol
  terlihat.
- [B] Klik **Matikan web2**. Tunggu ±5 detik: chip web2 di kanan jadi merah, kartu Server aplikasi "Gangguan".
- [C] Klik menu **Ringkasan**: garis web2 di grafik turun, web1/web3 naik.
- [D] Kembali ke Panduan → Uji failover, klik **Nyalakan web2**. Tunggu chip web2 hijau lagi.

**Ucapkan**

> [A] Sekarang uji ketahanannya. Tombol di tab Uji failover ini meminta VM ctrl menjalankan perintah systemctl
> lewat SSH, persis seperti yang biasa saya ketik di terminal; perintahnya tertulis di bawah tombol. Demi keamanan,
> paling banyak satu server mati per lapisan, dan tombol hanya menerima perintah dari laptop ini.
>
> [B] Saya matikan web server web2. Dalam sekitar empat detik HAProxy menandainya DOWN, karena dua health check
> berturut-turut gagal.
>
> [C] Di grafik, laporan ke web2 berhenti dan bebannya pindah ke web1 dan web3. Tidak ada laporan drone yang
> hilang: request yang kebetulan sedang menuju web2 dikirim ulang ke web lain oleh opsi *redispatch* di HAProxy.
>
> [D] Saya nyalakan lagi web2. Setelah dua health check sukses, web2 kembali menerima beban.

## Adegan 7 — Demo 2: load balancer mati, VIP pindah (±1:30)

**Di layar** (atur layar terbagi: dashboard kiri, Git Bash kanan)

- Sebelum [A], di Git Bash jalankan `py -X utf8 tests/probe.py --quiet` (biarkan jalan).
- [A] Dashboard, Uji failover: klik **Matikan lb1**.
- [B] Git Bash: probe mencetak `DOWN`, lalu `UP lagi setelah ... s` dan `via lb2`.
- [C] Dashboard: kartu **Permintaan barusan** sekarang `lb2 → ...`; kartu Penjaga pintu "VIP di lb2".
- [D] Arahkan kursor ke kartu Penjaga pintu (diam di sini selama narasi D).
- [E] Klik **Nyalakan lb1**. Tunggu "Permintaan barusan" kembali `lb1 → ...` (±4 detik).
- [F] Git Bash: tekan Ctrl+C → ringkasan probe (total, gagal, total gangguan).

**Ucapkan**

> Berikutnya materi P10: *high availability load balancer*. Di kanan saya menjalankan probe yang mengirim request
> ke VIP setiap 0,2 detik.
>
> [A] Saya matikan Keepalived di lb1, yaitu load balancer yang sedang memegang VIP.
>
> [B] lb2 tidak lagi mendengar paket VRRP dari lb1, lalu mengambil alih VIP. Probe mencatat gangguan hanya sekitar
> *[angka di probe]* detik.
>
> [C] Jalur request sekarang lewat lb2. Client tidak perlu mengganti alamat apa pun, karena alamatnya tetap
> 192.168.10.10.
>
> [D] Bagaimana kalau yang mati HAProxy-nya, bukan Keepalived? Keepalived menjalankan skrip pemeriksa HAProxy
> setiap dua detik. Kalau gagal, prioritas lb1 dikurangi 60: seratus lima puluh dikurangi enam puluh menjadi
> sembilan puluh, lebih kecil dari prioritas lb2 yaitu seratus, sehingga VIP ikut pindah. Kalau pengurangnya hanya
> 30, prioritas lb1 masih seratus dua puluh dan VIP tidak pindah walaupun HAProxy mati. Itu salah satu jebakan yang
> saya temukan dan perbaiki.
>
> [E] Saya nyalakan lagi lb1. Karena prioritasnya lebih tinggi, lb1 merebut kembali VIP.
>
> [F] Ringkasan probe: dari *[total]* request, yang gagal hanya *[gagal]*, semuanya tepat saat VIP berpindah.

## Adegan 8 — Demo 3: database utama mati (±1:45)

**Di layar** (layar terbagi seperti adegan 7)

- Sebelum [A], di Git Bash jalankan `py -X utf8 tests/drone_sim.py` (biarkan jalan; tiap baris
  `SCOUT-1 ok web1→db3 | ...`).
- [A] Dashboard, Uji failover: klik tombol ketiga, **Matikan *[nama DB utama]***.
- [B] Git Bash: satu putaran mungkin `GAGAL`, lalu baris berikutnya menulis ke node DB yang lain.
- [C] Dashboard: kartu Database "Gangguan", 2/3 hidup, label **Utama** pindah ke node lain.
- [D] Klik menu **Kejadian**: urutan kejadian (DB dimatikan, database utama berganti).
- [E] Kembali ke Uji failover. Tombol berubah menjadi **Nyalakan *[node lama]*** setelah ±1 menit (MySQL
  menyelesaikan transaksi dulu sebelum berhenti; **potong** bagian menunggu ini saat mengedit). Klik tombolnya.
  Tunggu node lama hijau lagi tanpa label Utama.
- [F] Git Bash: Ctrl+C → ringkasan simulator.

**Ucapkan**

> Materi P11: *high availability database*. Di terminal, simulator drone menulis laporan setiap detik; di tiap baris
> terlihat web yang menerima dan node database yang menulis, sekarang *[nama DB utama]*.
>
> [A] Saya matikan MySQL di database utama.
>
> [B] Dua node yang tersisa masih mayoritas, dua dari tiga. Jadi Group Replication langsung memilih primary baru
> dalam waktu kurang dari satu detik.
>
> [C] MySQL Router di setiap web server otomatis mengarahkan tulisan ke primary baru. Aplikasi PHP tidak perlu diubah,
> karena ia selalu menulis ke Router di port 6446. Hanya laporan yang sedang ditulis tepat saat primary mati yang
> gagal; sesudah itu tulisan lanjut normal.
>
> [D] Di menu Kejadian, urutannya tercatat: database dimatikan, lalu database utama berganti.
>
> [E] Saya nyalakan lagi node yang tadi mati. Ia tidak merebut posisi utama, tetapi bergabung kembali sebagai
> secondary dan mengejar data yang tertinggal secara otomatis.
>
> [F] Satu batasan penting: cluster butuh mayoritas. Dengan tiga node, toleransinya satu node mati. Kalau dua mati
> bersamaan, cluster berhenti menerima tulisan, supaya data tidak bercabang.

## Adegan 9 — Demo 4: tambah web4 dan db4 dengan satu perintah (±2:00)

**Di layar** (VM web4 dan db4 sudah dinyalakan sebelum rekaman, lihat "Sebelum merekam")

- [A] VS Code, `hosts.ini`: hapus tanda `# ` di depan baris `web4 ansible_host=...` dan `db4 ansible_host=...`,
  simpan (Ctrl+S).
- [B] Git Bash: `./scripts/ctrl.sh ansible-playbook playbooks/site.yml`. Rekam sampai PLAY RECAP (±5 menit;
  **percepat** saat mengedit). Kalau sempat, berhenti sebentar saat baris `[CHANGED] 192.168.10.34 masuk cluster`
  lewat.
- [C] Sorot PLAY RECAP: web4 dan db4 banyak `changed`, node lama sedikit.
- [D] Dashboard Ringkasan: kartu Server aplikasi 4/4 dengan web4, garis web4 muncul di grafik; kartu Database 4/4.
- [E] (opsional) Git Bash: `./scripts/ctrl.sh ansible-playbook playbooks/status.yml`, tunjukkan 4 ONLINE.

**Ucapkan**

> Sekarang scale-out: menambah satu web server dan satu database. VM web4 dan db4 sudah saya nyalakan dengan
> vagrant up sebelum rekaman, karena booting VM butuh sekitar dua menit.
>
> [A] Yang perlu saya lakukan hanya membuka komentar dua baris ini di inventory.
>
> [B] Lalu menjalankan perintah yang sama seperti tadi: site.yml. Bagian ini saya percepat. Ansible memasang
> Apache, PHP, dan MySQL Router di web4, lalu menambahkan web4 ke konfigurasi HAProxy di kedua load balancer
> dengan *reload*, bukan restart, jadi koneksi yang sedang berjalan tidak terputus. Untuk db4, Ansible menjalankan
> AdminAPI addInstance dengan metode *clone*: db4 menyalin seluruh data dari cluster, lalu bergabung.
>
> [C] Di ringkasan terlihat node lama hanya berubah di bagian yang memang perlu.
>
> [D] Di dashboard, web4 muncul dan langsung ikut menerima laporan, dan database sekarang empat node. Selama proses
> ini layanan tetap jalan: pada pengujian kami tidak ada request baca yang gagal, dan dari sekitar seribu laporan
> drone hanya dua yang terlambat, karena laptop sedang sibuk menyalakan VM baru.
>
> [E] Untuk mengembalikannya, ada playbook scale-in yang mengeluarkan db4 dari cluster dan web4 dari HAProxy dengan
> rapi, baru VM-nya dimatikan.

## Adegan 10 — Hasil pengujian (±1:00)

**Di layar**

- [A] VS Code: buka `docs/hasil/fase7-matriks.md`, tekan Ctrl+Shift+V (preview). Gulir ke tabel **Matriks**.
- [B] Sorot baris 1 (normal) dan 2 (web2 mati).
- [C] Sorot baris 3 dan 4 (Keepalived lb1 mati, HAProxy lb1 mati).
- [D] Sorot baris 6, 7, dan 10 (DB utama mati, DB pulih, gabungan).
- [E] Sorot baris 8 dan 9 (tambah web4, tambah db4).

**Ucapkan**

> [A] Demo tadi saya ukur secara sistematis. Setiap skenario diulang tiga kali dengan skrip `matriks.py`: selama
> pengujian, satu pengukur membaca halaman lewat VIP lima kali per detik, dan simulator tiga drone menulis laporan
> setiap detik. Waktu kejadian dicatat dari API status.
>
> [B] Dalam kondisi normal, tidak ada request yang gagal dan beban terbagi rata ke tiga web server. Saat web2 mati,
> HAProxy mendeteksinya dalam sekitar 3,7 detik, dan tidak ada satu pun request yang gagal, karena request
> dialihkan ke web lain.
>
> [C] Saat Keepalived di lb1 mati, VIP pindah ke lb2 dalam sekitar 1,1 detik. Yang gagal hanya satu request per
> percobaan. Kalau yang mati HAProxy-nya, VIP baru pindah setelah sekitar 5,6 detik, karena Keepalived perlu dua
> kali pemeriksaan gagal dengan jeda dua detik. Ini skenario terlemah kami, dan bisa dipercepat dengan memperpendek
> jeda pemeriksaan.
>
> [D] Saat database utama mati, primary baru terpilih dalam kurang dari satu detik dan semua request baca tetap
> berhasil. Dari sekitar 585 laporan drone, hanya 8 yang gagal, yaitu transaksi yang sedang berjalan tepat saat
> primary mati. Node yang mati bergabung kembali dalam sekitar 11 detik setelah dinyalakan. Bahkan ketika load
> balancer dan database utama dimatikan bersamaan, layanan tetap jalan: hanya 2 dari 990 request baca yang gagal.
>
> [E] Terakhir, menambah node. web4 masuk ke kedua load balancer dengan nol request gagal. db4 bergabung lewat
> clone dalam 41 detik dan datanya sama dengan node lain. Dua laporan drone sempat timeout, tetapi itu terjadi saat
> laptop sibuk menyalakan VM baru, bukan karena proses penambahan node: saat kami uji terpisah, nol yang gagal.
> Dari semua pengujian ini, skenario terlemah adalah HAProxy mati, dan perbaikannya sudah kami catat sebagai saran
> pengembangan.

## Adegan 11 — (Opsional) Edge mesh P9 (±1:00)

**Di layar**

- [A] VS Code preview `docs/hasil/fase6-mesh.md`: gambar topologi A–B/C–D di atas.
- [B] Gulir ke tabel **Hasil**, sorot baris 1 dan 2.
- [C] Sorot baris 4 dan 5.

**Ucapkan**

> [A] Bagian opsional, materi P9: jalur drone ke GCS lewat jaringan mesh. Drone A mengirim lewat dua relay, B dan C,
> ke gateway D. batman-adv membentuk mesh-nya, tetapi batman hanya memakai satu jalur terbaik. Dengan ECMP di node
> A, aliran data dibagi ke kedua relay.
>
> [B] Dengan kapasitas tiap relay 20 megabit per detik, throughput TCP naik dari 18,6 menjadi 37,7 megabit, dan
> video 30 megabit yang tadinya kehilangan 34 persen paket menjadi nol persen.
>
> [C] Untuk pertanyaan modul, relay B 20 dan C 5 megabit: pembagian rata satu banding satu membuat relay C
> kebanjiran dan kehilangan 47 persen paket. Dengan bobot empat banding satu, sesuai kapasitasnya, tidak ada paket
> yang hilang. Pelajarannya: bobot ECMP harus sebanding dengan kapasitas jalur.

## Adegan 12 — Penutup (±0:30)

**Di layar**

- [A] Kembali ke dashboard Ringkasan, semua normal.

**Ucapkan**

> [A] Kesimpulannya, dengan load balancer ganda dan VIP, web server kembar, dan database cluster, layanan GCS tetap
> berjalan walaupun satu komponen di setiap lapisan mati, dan gangguannya hanya hitungan detik. Seluruh lab dibangun
> dan dikembangkan dengan Ansible: satu inventory, satu perintah, dan aman dijalankan berulang. Kode lengkap dan
> semua bukti pengujian ada di repositori proyek ini. Terima kasih.

---

## Kalau ada yang tidak sesuai saat merekam

| Gejala | Yang dilakukan |
|---|---|
| Tab Uji failover hanya berisi perintah terminal, tanpa tombol | `./scripts/ctrl.sh sudo systemctl restart uji-api`, lalu muat ulang halaman |
| Tombol ditolak "... masih mati" | sengaja: satu server mati per lapisan. Klik **Pulihkan semua**, tunggu semua hijau |
| Tombol DB abu-abu "Tunggu ... selesai pulih" | node DB belum ONLINE lagi; tunggu ±10 detik |
| VIP tidak kembali ke lb1 | klik **Pulihkan semua**; cek `./scripts/ctrl.sh ansible-playbook playbooks/status.yml` |
| Grafik kosong | tekan **Luncurkan drone simulasi** lagi |

## Sesudah merekam: kembalikan lab

```bash
./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=web4,db4
# komentari lagi baris web4 dan db4 di ansible/inventory/hosts.ini
vagrant halt web4 db4
```

## Tips mengedit

- Potong bagian menunggu (booting, shutdown MySQL ±1 menit) atau percepat 4–8× dengan tulisan "dipercepat".
- Beri teks kecil di layar untuk angka penting (mis. "VIP pindah ±1 detik", "0 request gagal").
- Rekam suara per adegan (file `01.wav`, `02.wav`, ...); sisakan jeda 1 detik di awal dan akhir supaya mudah
  disambung.
