# Catatan analisis

Bahan untuk bagian analisis laporan dan untuk menjawab pertanyaan dosen. Tambahkan poin baru setiap
selesai satu fase (Claude Code diminta mencatat di sini).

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
- **Split-brain.** Kedua LB sama-sama merasa MASTER dan sama-sama memasang VIP (biasanya karena advert VRRP
  tidak sampai). Gejala: VIP terlihat di `ip addr` kedua LB. Pencegahan: VRRP unicast ke peer yang jelas,
  autentikasi, dan jaringan yang andal. Cara cek: `playbooks/status.yml`.
- **Health check vs ping.** Ping hanya membuktikan host hidup. `option httpchk GET /health.php` membuktikan
  Apache + PHP menjawab 200. Server bisa "hidup" di ping tapi aplikasinya mati.
- **Kenapa `health.php` tidak mengecek DB?** Kalau DB bermasalah dan health check ikut gagal, HAProxy akan
  menganggap SEMUA web server mati sekaligus. Masalah DB ditangani oleh MySQL Router, bukan oleh LB.
- **Round robin vs least connection (P8).** Round robin bergiliran rata; least_conn memilih server dengan
  koneksi aktif paling sedikit, lebih adil kalau lama proses tiap request berbeda-beda.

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
