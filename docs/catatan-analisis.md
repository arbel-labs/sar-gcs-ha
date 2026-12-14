# Catatan analisis

Bahan untuk bagian analisis laporan dan untuk menjawab pertanyaan dosen. Tambahkan poin baru setiap
selesai satu fase (Claude Code diminta mencatat di sini).

## Fondasi lab (Fase 1: Vagrant + Ansible)

- **Vagrant + VirtualBox.** VirtualBox adalah "gedung" tempat VM tinggal; Vagrant adalah "kontraktor" yang
  membangun 9 VM sekaligus dari satu file (`Vagrantfile`): nama, IP, RAM. `linked_clone` membuat semua VM
  berbagi satu disk induk dan hanya menyimpan perbedaannya, seperti fotokopi yang hanya mencatat coretan
  tambahan. Hemat disk dan VM baru jadi dalam hitungan detik.
- **Dua kartu jaringan per VM.** `eth0` = NAT bawaan Vagrant: jalan keluar ke internet (apt), IP-nya
  10.0.2.15 di SEMUA VM karena tiap VM punya "router rumah" pribadi, jadi tidak bisa dipakai antar VM.
  `eth1` = host-only 192.168.10.0/24: jaringan lab bersama, seperti switch di ruang lab, tempat semua VM
  dan laptop (192.168.10.1) saling bicara. Karena itu IP selalu diambil dari inventory, bukan dari
  `ansible_default_ipv4` (yang berisi 10.0.2.15).
- **Kenapa ctrl dinyalakan duluan?** ctrl membuat SSH key lab. Node lain memasang public key itu di
  `authorized_keys`, jadi ctrl bisa masuk tanpa password. Analogi: ctrl membuat satu anak kunci, lalu
  gembok yang cocok dipasang di pintu setiap VM. Private key tidak pernah keluar dari ctrl (dan `.lab/`).
- **Kenapa Ansible di VM ctrl, bukan di Windows?** Ansible tidak bisa jadi control node di Windows. ctrl
  adalah "ruang kendali" Linux di dalam jaringan lab yang sama dengan node lain.
- **Ansible Vault.** Password (MySQL, Keepalived) dibuat acak lalu disimpan terenkripsi AES256 di
  `vault.yml`, jadi aman di-commit. Kunci pembukanya (`.lab/vault_pass`) tidak ikut git. Ibarat brankas
  yang boleh dipajang, tapi kodenya disimpan terpisah.
- **Bukti idempotent.** Run pertama `--tags common`: `changed=4` per host (cache apt, paket, zona waktu,
  `/etc/hosts`). Run kedua: `changed=0` di 9 host. Ansible memeriksa keadaan dulu baru bertindak, seperti
  termostat: kalau suhu sudah pas, AC tidak dinyalakan lagi.
- **Kenapa `/etc/hosts` dibersihkan dari `127.0.1.1`?** Ubuntu memetakan hostname sendiri ke 127.0.1.1
  (alamat loopback). Kalau node DB memperkenalkan diri dengan alamat itu, node lain mencoba menghubungi
  127.0.1.1 = dirinya sendiri, dan Group Replication gagal. Setelah role `common`, `getent hosts web1`
  di web1 menghasilkan 192.168.10.21.
- **Hyper-V / NEM.** Karena WSL2 aktif, VirtualBox tidak bisa memakai VT-x langsung dan menumpang di Hyper-V
  (log: "fall back to NEM"). VM tetap jalan, hanya sedikit lebih lambat.

## Load balancer & high availability (P8, P10)

- **Kenapa 3 web server tetap bisa down?** Kalau load balancer cuma satu, LB itu sendiri jadi titik mati
  tunggal. Ibarat restoran dengan 3 koki tapi cuma 1 pintu masuk: pintunya macet, semua koki menganggur.
  Solusinya dua LB berbagi satu alamat (VIP).
- **HAProxy vs Keepalived.** HAProxy membagi request ke web server (kerja di HTTP). Keepalived memastikan
  alamat VIP selalu dipegang LB yang sehat (VRRP). HAProxy = petugas yang membagi antrean; Keepalived = papan
  nama loket yang dipindah ke petugas cadangan kalau petugas utama pingsan.
- **Kenapa kedua LB memakai satu VIP?** Client tidak perlu tahu LB mana yang hidup; alamatnya tetap sama.
  Saat VIP pindah, LB baru mengirim gratuitous ARP supaya switch/host tahu MAC tujuan sudah berganti.
- **Hitungan priority.** lb1 150, lb2 100, weight health check -60. HAProxy lb1 mati → 150 - 60 = 90 < 100
  → lb2 jadi MASTER. Dengan weight -30 (angka di ringkasan modul P10 yang perlu dicek ulang), 150 - 30 = 120
  masih > 100, jadi VIP tidak pindah walau HAProxy lb1 mati.
- **Hasil terukur Fase 3** (probe tiap 0,2 s ke VIP): keepalived lb1 mati → gangguan 1,0 s; HAProxy lb1
  mati → 5,0 s; lb1 hidup lagi (2 kasus) → 0 s; apache web1 mati → 0 s. Detail di `docs/hasil/fase3-failover.md`.
- **Kenapa keepalived mati (1 s) jauh lebih cepat daripada HAProxy mati (5 s)?** Saat keepalived dihentikan
  dengan rapi, ia "berpamitan": mengirim advert priority 0, sehingga lb2 langsung jadi MASTER (±0,5 s). Saat
  HAProxy mati, keepalived lb1 masih hidup dan masih mengirim advert. Prosesnya dua tahap: (1) deteksi
  `chk_haproxy` gagal 2× dengan jeda 2 s → ±2 s, priority 150 → 90; (2) lb2 mengabaikan advert priority 90
  dan menunggu timer VRRP habis (±3 × `advert_int` = ±3 s) baru mengambil alih. Ibarat ketua kelas: yang
  pamit pulang langsung digantikan; yang masih duduk tapi sakit, wakilnya harus menunggu beberapa saat dulu.
- **Kenapa kembalinya VIP ke lb1 (preempt) tanpa request gagal?** Saat lb1 kembali, lb2 masih sehat dan masih
  melayani sampai detik VIP berpindah; lb1 lalu mengirim gratuitous ARP sehingga laptop langsung tahu MAC baru.
  Tidak ada saat di mana tidak ada yang memegang VIP. Terukur lb1 MASTER ±3,4–4,5 s setelah service hidup.
- **Bukti VIP menempel di lb1.** Tabel ARP Windows: MAC 192.168.10.10 = MAC 192.168.10.11 (lb1). Setelah
  failover, MAC VIP berganti ke MAC lb2. VIP bukan mesin sendiri, hanya alamat tambahan di kartu LB yang aktif.
- **Web mati ≠ LB pindah.** Apache web1 mati → HAProxy menandai web1 DOWN di kedua LB, VIP tetap di lb1
  (Keepalived hanya mengecek HAProxy, bukan web). Dua lapisan HA yang terpisah: Keepalived menjaga LB,
  HAProxy menjaga web.
- **Split-brain.** Kedua LB sama-sama merasa MASTER dan sama-sama memasang VIP (biasanya karena advert VRRP
  tidak sampai). Gejala: VIP terlihat di `ip addr` kedua LB. Pencegahan: VRRP unicast ke peer yang jelas,
  autentikasi, dan jaringan yang andal. Cara cek: `playbooks/status.yml`.
- **Health check vs ping.** Ping hanya membuktikan host hidup. `option httpchk GET /health.php` membuktikan
  Apache + PHP menjawab 200. Server bisa "hidup" di ping tapi aplikasinya mati.
- **Kenapa `health.php` tidak mengecek DB?** Kalau DB bermasalah dan health check ikut gagal, HAProxy akan
  menganggap SEMUA web server mati sekaligus. Masalah DB ditangani oleh MySQL Router, bukan oleh LB.
- **Round robin vs least connection (P8).** Round robin bergiliran rata; least_conn memilih server dengan
  koneksi aktif paling sedikit, lebih adil kalau lama proses tiap request berbeda-beda.
- **Bukti round robin (Fase 2).** 30 request ke lb1 → web1 10, web2 10, web3 10. Seperti pembagi kartu yang
  membagikan kartu satu per satu ke tiap pemain secara bergiliran.
- **Berapa lama sampai web mati terdeteksi?** `inter 2s fall 2` = cek tiap 2 detik, dinyatakan DOWN setelah 2 kali
  gagal → terukur ±3–4 detik. `rise 2` = harus 2 kali sehat berturut-turut sebelum dipakai lagi → UP setelah 3,6
  detik. Ibarat satpam yang mengetuk pintu tiap 2 detik: dua kali tidak dijawab, ruangan dianggap kosong.
- **Kenapa tidak ada request gagal di jendela 3–4 detik itu?** `option redispatch` + `retries 2`: kalau koneksi
  ke web2 ditolak, HAProxy langsung mencoba web lain. Terbukti 30/30 request tetap 200 padahal dikirim sebelum
  web2 ditandai DOWN. Seperti kurir yang, kalau pintu rumah pertama tertutup, langsung mengantar ke cabang lain.
- **L4CON vs L7OK di halaman stats.** `L7OK` = cek HTTP (lapisan 7) dapat 200. `L4CON` = gagal di lapisan 4
  (TCP ditolak karena Apache mati). Kalau Apache hidup tapi PHP error, statusnya akan `L7STS` (kode HTTP salah).
- **Kenapa lewat LB malah lebih lambat di benchmark?** Endpoint `whoami.php` hampir tanpa kerja, sedangkan
  lb1 (1 vCPU di atas Hyper-V) harus memproses 2 koneksi TCP per request. Terukur lb1 CPU 97–100% (kernel),
  web 76–86% menganggur → leher botolnya LB, bukan web. LB mempercepat kalau pekerjaan berat ada di web
  server; untuk halaman ringan keuntungan utamanya adalah ketersediaan. Ibarat menambah kasir tidak
  mempercepat antrean kalau yang lambat justru pintu masuknya.

## Otomasi (P10, P11)

- **Infrastructure as code.** Vagrant membuat VM, Ansible mengisi konfigurasinya. Lab bisa dibangun ulang
  dari nol dengan hasil yang sama. Ibarat resep masakan: siapa pun yang mengikuti resep mendapat rasa yang sama.
- **Idempotent.** Playbook boleh dijalankan berkali-kali; run kedua tidak mengubah apa pun (`changed=0`).
- **Menambah web4.** Cukup buka komentar di inventory → `site.yml` → template HAProxy di KEDUA LB otomatis
  memuat web4 karena backend di-loop dari grup `webservers`.
- **Replikasi aplikasi vs replikasi database.** Ansible menyalin KODE yang sama ke semua web (aplikasi
  stateless). Data tidak disalin oleh Ansible; data disinkronkan Group Replication antar node DB. Menambah
  web server tidak menyalin data apa pun.
- **Version mismatch.** Server, Shell, dan Router diambil dari satu repo resmi MySQL. Shell/Router boleh
  lebih baru dari server, tidak boleh lebih lama.

## Database HA (P11)

- **Single-primary.** Hanya satu node yang menerima tulis; yang lain menyalin dan melayani baca. Kalau
  primary mati, anggota lain memilih primary baru otomatis.
- **Quorum.** Grup butuh mayoritas anggota hidup. 3 node → butuh 2, toleransi gagal 1. 4 node → butuh 3,
  toleransi gagal tetap 1. 5 node → butuh 3, toleransi 2. Jadi menambah db4 menambah kapasitas baca, bukan
  toleransi gagal (`status.yml` menampilkan hitungannya).
- **MySQL Router di setiap web server.** Router tahu node mana yang sedang primary. Kalau Router cuma satu,
  Router jadi titik mati tunggal baru; menaruhnya di tiap web server juga sesuai rekomendasi dokumentasi MySQL.
  Ibarat resepsionis: lebih aman tiap gedung punya resepsionis sendiri daripada satu resepsionis untuk semua.
- **Port 6446 vs 6447.** 6446 diteruskan ke primary (tulis), 6447 ke secondary (baca; kembali ke primary
  kalau secondary tidak ada).
- **Clone.** Node baru menyalin seluruh data dari anggota lain (lalu restart sekali), bukan memutar ulang
  semua transaksi dari awal.
- **Complete outage.** Kalau semua node DB mati bersamaan, tidak ada yang bisa memastikan dirinya punya data
  terbaru, jadi grup tidak terbentuk otomatis. `dba.rebootClusterFromCompleteOutage()` (lewat
  `playbooks/db-recover.yml`) menghidupkan grup dari node dengan data paling baru.
- **TLS ke Router.** Akun MySQL 8.4 memakai `caching_sha2_password`; login penuh lewat TCP butuh koneksi aman,
  jadi PHP konek ke Router dengan TLS.
- **report_host.** Node mengumumkan alamatnya ke anggota lain. Tanpa `report_host`, Ubuntu bisa
  mengumumkan 127.0.1.1 dan node lain gagal menghubunginya.

## Mesh & ECMP (P9)

- **Hash L3 vs L4.** Default Linux memilih jalur ECMP dari IP asal + tujuan saja, jadi semua flow A → GCS lewat
  satu jalur. `fib_multipath_hash_policy=1` memasukkan port, sehingga flow berbeda bisa lewat jalur berbeda.
- **Satu koneksi TCP tidak dipecah.** Pembagian baru terlihat dengan banyak flow (`iperf3 -P 8`).
- **B 20 Mbps, C 5 Mbps.** Pembagian 1:1 membuat jalur C jenuh duluan. Bobot sebanding kapasitas (4:1)
  lebih masuk akal; buktikan dengan pengukuran.
- **Kanal radio sama.** Dua jalur di kanal yang sama saling berebut udara, jadi kapasitas total tidak naik
  dua kali lipat.

## Ide pengembangan (kalau ada waktu)

- `consistency: BEFORE_ON_PRIMARY_FAILOVER` di InnoDB Cluster supaya primary baru tidak melayani data basi.
- Firewall (ufw) dengan aturan eksplisit: VRRP (protokol 112) antar LB, 3306/33061 antar DB, 80 dari VIP.
- Monitoring (Prometheus + Grafana) untuk grafik saat failover.
- Mempercepat failover saat HAProxy mati (sekarang 5 s): `interval 1` di `chk_haproxy` (deteksi ±1–2 s), atau
  track script tanpa weight sehingga lb1 masuk FAULT dan langsung melepas VIP seperti skenario keepalived mati
  (±1 s). Konsekuensinya: tidak lagi memperagakan hitungan priority 150 − 60 = 90 dari modul P10.
