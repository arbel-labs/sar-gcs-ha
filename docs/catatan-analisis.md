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
- **Hitungan priority.** lb1 150, lb2 100, weight health check -60. HAProxy lb1 tidak menjawab → 150 - 60 = 90 < 100
  → lb2 jadi MASTER. Dengan weight -30 (angka di ringkasan modul P10 yang perlu dicek ulang), 150 - 30 = 120
  masih > 100, jadi VIP tidak pindah. Sejak Fase 9 hitungan ini hanya dipakai untuk HAProxy yang macet; kalau
  prosesnya mati, VIP langsung dilepas tanpa menunggu hitungan.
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
  autentikasi, dan jaringan yang andal. Cara cek: `playbooks/status.yml`. Yang berbahaya ternyata bukan saat dua LB
  memegang VIP, tapi saat jaringannya pulih; diukur dan diperbaiki di Fase 9.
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
- **Bangun ulang dari nol terbukti (Fase 5).** 8 VM dihapus (`vagrant destroy`), lalu `vagrant up` (391 s) +
  satu `site.yml` (466 s) → lab utuh lagi dalam ±14 menit, tanpa satu pun error atau perbaikan manual; run kedua
  `changed=0`. Inilah arti "infrastruktur sebagai kode": kalau server rusak, server tidak diperbaiki satu per
  satu, tapi dibuat ulang dari resep. Ibarat rumah prefab: kalau satu modul rusak, pasang modul baru dari cetakan
  yang sama, bukan menambal. Detail: `docs/hasil/fase5-scaleout.md`.
- **Scale-out satu perintah (Fase 5).** Buka komentar web4 + db4 di inventory → `vagrant up web4 db4` (111 s) →
  satu `site.yml` (319 s). Ansible sendiri yang menentukan apa yang perlu diubah: node baru dipasang penuh,
  node lama hanya mendapat `/etc/hosts` baru, kedua LB mendapat baris `server web4` lalu HAProxy di-**reload**
  (bukan restart), dan ctrl menjalankan `addInstance` db4. Selama itu 1438 request ke VIP: **0 gagal**.
  Ibarat menambah kasir di supermarket yang sedang ramai: kasir baru dipasang, antrian lama tidak dibubarkan.
- **Reload vs restart HAProxy.** Reload menyalakan proses HAProxy baru dengan konfigurasi baru, lalu proses lama
  menyelesaikan koneksi yang sedang berjalan sebelum berhenti. Karena itu menambah backend tidak memutus klien.
  web4 baru menerima request ±2 s setelah reload: health check harus lolos 2 kali (`rise 2`, `inter 2s`) dulu.
- **Scale-in juga harus otomatis.** `playbooks/scale-in.yml -e remove_nodes=web4,db4` mengeluarkan db4 dari cluster
  (`removeInstance`, primary dipindah dulu kalau db4 sedang primary) dan membuang web4 dari backend kedua LB.
  Kenapa tidak cukup mematikan VM db4? Cluster tetap mencatat 4 anggota, quorum tetap 3; dengan db4 mati, sisa
  3 node tidak punya cadangan lagi (toleransi gagal 0). Ibarat anggota rapat yang pulang tanpa pamit: kuorum
  tetap dihitung dari daftar hadir lama, jadi satu orang lagi keluar rapat langsung tidak sah.
  Pengaman di playbook: seed db1 tidak boleh dikeluarkan, minimal tersisa 2 web dan 3 DB.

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
- **Hasil terukur Fase 4.** Primary db1 dimatikan saat 3 drone menulis tiap 0,5 s: db2 terpilih jadi primary
  0,47 s setelah db1 menerima perintah mati; hanya satu putaran drone_sim terganggu; **2 dari 585 tulis gagal**. Data di ketiga
  node identik (643 baris, `gtid_executed` sama). Detail: `docs/hasil/fase4-db-ha.md`.
- **Kenapa drone_sim mencatat gangguan 3,3 s padahal pemilihan primary 0,5 s?** Hanya SATU putaran yang gagal,
  dan di putaran itu juga SCOUT-3 sudah berhasil menulis ke db2. Angka 3,3 s adalah lamanya putaran itu, karena
  3 drone dikirim berurutan dan SCOUT-1 menunggu timeout 2 s. Jadi primary baru sudah menerima tulisan dalam
  ±1 s; yang gagal hanya 2 transaksi yang sedang berjalan di db1. Ibarat ganti kasir: kasir baru siap dalam
  setengah detik, tapi pembeli yang sedang dilayani kasir lama harus mengulang dari awal.
- **Apa yang terjadi pada 2 tulis yang gagal?** Keduanya sedang dalam proses sertifikasi Group Replication saat
  db1 mati, lalu di-**rollback**: tidak tersimpan setengah, tidak ada di node mana pun, dan klien menerima error
  (sehingga bisa mengirim ulang). Ini sifat *atomic*: tersimpan utuh di semua node atau tidak sama sekali.
- **Kenapa `systemctl stop mysql` butuh 65 s?** db1 menunggu 2 transaksi itu selesai disertifikasi sebelum
  menyerah. Tidak berpengaruh ke layanan karena cluster sudah pindah ke db2 sejak detik pertama.
- **Rejoin otomatis.** Setelah mysql db1 dinyalakan lagi, db1 masuk lagi sebagai SECONDARY dalam ±9 s tanpa
  perintah manual (`group_replication_start_on_boot` yang diatur AdminAPI) dan hanya mengambil transaksi yang
  terlewat dari anggota lain (*incremental recovery*), bukan clone penuh.
- **Complete outage terbukti.** Setelah semua VM dimatikan lalu dinyalakan: LB dan web pulih sendiri, tapi
  ketiga node DB `OFFLINE` dan tulis gagal dengan HTTP 503. `db-recover.yml` → `rebootClusterFromCompleteOutage`
  → 3 ONLINE, 643 baris lama utuh, tulis baru 45/45 berhasil. Ibarat rapat yang bubar semua: tidak ada yang
  berhak membuka rapat lagi sampai ada yang menunjuk ketua (node dengan catatan rapat paling lengkap).
- **Baca vs tulis terbukti terpisah.** Dashboard: primary (tulis) = db1, pembaca (port 6447) = db2. Beban baca
  bisa disebar ke SECONDARY, tulis tetap satu pintu.
- **Node baru bisa langsung jadi primary (Fase 5).** Dengan 4 node, primary db1 dimatikan saat drone menulis:
  yang terpilih justru **db4**, node yang baru ditambahkan beberapa menit sebelumnya. Clone membuat db4 punya
  data yang sama persis, jadi ia setara dengan anggota lama. Hasilnya sama dengan Fase 4: 2 dari 582 tulis gagal,
  web 0 gagal, db1 rejoin sendiri ±6,5 s, data di 4 node identik (580 baris, GTID sama).
- **Router tidak perlu di-restart saat node DB bertambah.** Router di web1–web3 di-bootstrap sebelum db4 ada,
  tapi langsung ikut mengirim baca ke db4. Router membaca ulang daftar anggota dari metadata cluster secara
  berkala (*metadata cache*), bukan dari file konfigurasi statis.
- **Pindah primary terencana tetap ada jeda kecil.** Saat `scale-in.yml` memindahkan primary dari db4 ke db1,
  2 tulis gagal dengan error `--read-only`: db4 sudah berhenti menerima tulis, tapi Router belum membaca ulang
  metadata (±0,5 s). Klien yang menerima error cukup mengirim ulang.
- **Round robin adil secara total, bukan per klien.** Di skenario gabungan, probe 159 kali dilayani web4 dan
  hanya 2 kali oleh web3. Kalau digabung dengan request drone_sim, tiap web dapat tepat 195. Sebabnya: tiap
  0,5 s ada tepat 4 request (3 drone + 1 probe) dan ada 4 web, jadi giliran probe selalu jatuh di posisi yang
  sama. Ibarat 4 kasir dan rombongan 4 orang yang selalu antre dengan urutan sama: orang ke-4 selalu ke kasir 4.
- **report_host.** Node mengumumkan alamatnya ke anggota lain. Tanpa `report_host`, Ubuntu bisa
  mengumumkan 127.0.1.1 dan node lain gagal menghubunginya.

## Dashboard "Pusat Kendali GCS"

- **Satu halaman untuk semua orang.** Sebelumnya ada 3 halaman terpisah (dashboard teks, stats HAProxy bawaan,
  `whoami.php` untuk skrip). Sekarang publik cukup membuka `https://192.168.10.10`: status dalam bahasa awam,
  grafik, daftar server, peta drone, linimasa kejadian, dan panduan. Stats HAProxy tetap ada untuk teknisi.
- **Dashboard ikut lewat jalur yang sama dengan drone.** Tiap detik browser meminta `api/status.php` lewat VIP,
  jadi permintaan dashboard sendiri juga dibagi HAProxy dan bisa dilayani web mana pun. Kartu "Permintaan
  barusan" menunjukkan jalurnya (lb → web → db). Kalau VIP mati, dashboard sendiri yang pertama tahu.
- **Dari mana dashboard tahu status?** LB dan web: halaman stats HAProxy (CSV) dibaca server aplikasi dari kedua
  LB. Siapa pemegang VIP: LB yang meneruskan permintaan itu (header `X-Via-LB`). Database: tabel
  `performance_schema.replication_group_members` dibaca lewat Router. Daftar server diambil dari inventory,
  jadi web4/db4 otomatis muncul saat scale-out.
- **Grafik per server aplikasi = bukti load balancing.** Tiap laporan drone mencatat web yang menerimanya. Saat
  normal ketiga garis berimpit (beban rata, dekat garis putus-putus "bagian adil" di mode Detail); saat web2
  mati garis web2 turun ke nol dan dua lainnya naik. Ibarat 3 loket: kalau satu tutup, antrean pindah ke dua
  loket lain.
- **Linimasa dicatat browser, bukan server.** Browser membandingkan status tiap detik dan mencatat yang berubah
  (VIP pindah, web mati, database utama berganti). Jadi linimasa mulai kosong tiap halaman dibuka.
- **Simulasi drone dari browser.** Tombol "Luncurkan drone simulasi" membuat 3 drone di browser pengunjung yang
  mengirim laporan ke API yang sama dengan `drone_sim.py`. Polanya *expanding square* (kotak melebar), pola
  pencarian standar SAR: terbang 1 sisi, belok, 1 sisi, belok, 2 sisi, 2 sisi, 3, 3, ...
- **Keamanan kecil tapi penting.** `drone_id` bisa diisi siapa saja, jadi semua teks dari server dimasukkan ke
  halaman sebagai teks biasa (`textContent`), bukan HTML. User aplikasi hanya diberi izin baca SATU tabel status
  cluster, bukan seluruh database sistem.
- **Batas yang jujur.** Dashboard tidak bisa melihat Keepalived langsung; yang terlihat hanyalah siapa yang
  memegang VIP. Kalau keepalived lb1 mati tapi HAProxy-nya hidup, lb1 tampil "Siaga / tidak memegang VIP".
- **Satu layar per menu (versi 2).** Halaman setinggi layar dan tiap menu mengisi sisa ruangnya. Tiap kali data
  baru masuk, skrip memeriksa apakah isi menu muat. Kalau tidak, teks tambahan disembunyikan dan jarak dirapatkan;
  daftar panjang (kejadian, data masuk, kartu drone) hanya menampilkan yang muat, terbaru di atas. Ibarat papan
  pengumuman kecil: yang ditempel cukup judulnya, rinciannya ada di map yang bisa dibuka (klik kartu).
- **Mode Sederhana / Detail.** Sederhana (bawaan) untuk publik: satu kalimat per kartu. Detail untuk presentasi:
  ditambah penjelasan dan analogi. Isinya sama, hanya panjang teksnya yang beda. Pilihan disimpan di browser.
- **Responsif = susunannya berubah, bukan sekadar mengecil.** Layar lebar: 3 kolom. Tablet: kolom server pindah
  ke menu "Server". HP: menu pindah ke bawah (terjangkau jempol) dan angka pelengkap disembunyikan. Ibarat berita
  di koran dan di aplikasi HP: beritanya sama, tata letaknya menyesuaikan layar.
- **"Ketahanan saat ini" = toleransi gagal yang dihitung langsung.** Penjaga pintu dan server aplikasi: jumlah
  yang hidup − 1 (cukup satu yang hidup). Database: anggota ONLINE − kuorum (setengah anggota + 1), jadi 3 dari 3
  hidup → kuorum 2 → "tahan 1 mati"; tinggal 2 → "tanpa cadangan". Untuk penjaga pintu yang dihitung HAProxy-nya,
  karena Keepalived tidak terlihat dari dashboard (lihat poin "Batas yang jujur").
- **Diuji dengan mesin, bukan dikira-kira.** Browser headless membuka 7 ukuran layar (HP 360 px sampai PC
  1920 px) × semua menu × 2 mode dan mengukur tinggi halaman: semuanya muat tanpa scroll. Sejak Fase 13 program ujinya ada di
  `tests/layar.mjs`, dan tema terang serta keadaan ada peringatan ikut dicoba (312 tampilan).
- **Tombol uji failover = remote untuk perintah yang sama.** Klik "Matikan web2" di dashboard → browser meminta
  layanan kecil `uji-api` di ctrl → ctrl menjalankan `sudo systemctl stop apache2` di web2 lewat SSH, persis seperti
  mengetik di terminal. Yang diuji tetap layanan aslinya, bukan animasi. Ibarat latihan kebakaran: alarm uji
  dibunyikan dari ruang kontrol (ctrl), bukan dari dalam gedung yang sedang diuji.
- **Kenapa di ctrl, bukan di web server?** ctrl tidak ada di jalur layanan dan sudah punya akses SSH ke semua node
  (dipakai Ansible). Kalau web server diberi hak mematikan node lain, satu web yang dibobol = seluruh lab bisa
  dimatikan. Jalur kendali sengaja dipisah dari jalur yang diuji.
- **Pengaman berlapis.** (1) Hanya menerima dari IP laptop lab. (2) Hanya dari halaman dashboard (header `Origin`)
  dan wajib JSON, supaya situs lain yang terbuka di browser tidak bisa "menekan" tombol diam-diam (serangan
  CSRF). (3) Hanya 3 layanan dari inventory, tidak ada perintah bebas: nama node `web2; rm -rf /` ditolak.
  (4) Paling banyak satu node mati per lapisan, dan DB hanya boleh dimatikan kalau semua anggota ONLINE, jadi
  tombol ini tidak mungkin menjatuhkan layanan. (5) Semua aksi tercatat di journal beserta IP pengirimnya.
  Konsep menguji ketahanan dengan sengaja mematikan komponen disebut *chaos engineering* (contoh terkenal:
  Chaos Monkey milik Netflix); di produksi biasanya ditambah login dan dibatasi jam kerja.

## Mesh & ECMP (P9)

Bukti dan angka lengkap: `docs/hasil/fase6-mesh.md`.

- **Empat node dalam satu VM (network namespace).** A, B, C adalah namespace: tumpukan jaringan terpisah (kartu,
  IP, tabel rute, sysctl sendiri) di dalam satu kernel; VM-nya sendiri jadi D. Analogi: satu gedung, empat
  kantor, tiap kantor punya resepsionis dan buku alamat sendiri; kabel veth = pipa yang menghubungkan dua kantor.
  Alasannya RAM: empat VM tambahan tidak muat di laptop. Teknik yang sama dipakai Docker dan emulator jaringan
  (Mininet).
- **batman vs ECMP: dua lapisan, dua tugas.** batman-adv (lapisan 2) menyatukan semua node menjadi satu "switch
  virtual" dan memilih **satu** jalur terbaik ke tiap node (tabel originator: ke D lewat B, TQ tertinggi). ECMP
  (lapisan 3, di A) memutuskan relay mana yang jadi gerbang tiap flow, sehingga B **dan** C terpakai. Analogi:
  batman = GPS yang selalu memilih satu jalan tercepat; ECMP = petugas di persimpangan yang membagi mobil ke
  dua jalan.
- **Hash L3 vs L4.** Default Linux memilih jalur ECMP dari IP asal + tujuan saja, jadi semua flow A → GCS lewat
  satu jalur. `fib_multipath_hash_policy=1` memasukkan port (5-tuple), sehingga flow berbeda bisa lewat jalur
  berbeda. sysctl berlaku per namespace, jadi disetel di A.
- **Satu koneksi tidak dipecah.** ECMP membagi per flow, bukan per paket (supaya paket satu koneksi tidak tiba
  acak-urutan). Pembagian baru terlihat dengan banyak flow: 16 flow TCP, 32 flow UDP.
- **Single vs ECMP (relay 20/20 Mbit).** TCP 18,6 → 37,7 Mbit/s (×2). Video 30 Mbit/s lewat satu relay: loss 34 %,
  delay 58–63 ms (antrean penuh); dibagi dua relay: loss 0 %, delay 0,6 ms.
- **Bobot harus sebanding kapasitas.** Pada relay yang sama kuat, bobot 3:1 justru membuat B kebanjiran (loss
  24 % di B, C menganggur). Pertanyaan lanjutan B 20 / C 5: ECMP 1:1 mengirim 9,4 Mbit/s ke jalur 5 Mbit/s, jadi
  C kehilangan 47 % dan delay 101 ms padahal B longgar; bobot 4:1 (= 20:5) membuat loss 0 %. Analogi: dua gerbang
  tol, satu punya 4 loket dan satu punya 1 loket; mobil dibagi 4:1, bukan rata.
- **TCP vs UDP.** TCP memperlambat diri sampai muat di jalurnya, jadi total TCP sama saja untuk bobot berapa pun
  (37,7 vs 37,8; 23,5 vs 23,5 = 20 + 5 dikurangi overhead). UDP berbeban tetap (video, telemetri real-time) tidak
  bisa melambat, jadi kelebihan beban langsung jadi paket hilang. Analogi: TCP = mobil yang mengerem saat macet;
  UDP = ban berjalan yang tidak bisa dihentikan, barang yang tidak muat jatuh. Bobot ECMP penting justru untuk
  trafik jenis kedua.
- **Bobot = peluang, bukan jatah pasti.** Linux membagi ruang hash sesuai bobot; tiap flow jatuh ke satu sisi.
  Dengan 32 flow, 3:1 dan 4:1 sama-sama menghasilkan 28/4, dan setelah reboot pembagian 1:1 berubah dari 17/15
  ke 18/14 (kunci hash diacak tiap boot). Makin banyak flow, makin dekat ke rasio bobot.
- **ICMP redirect harus dimatikan.** Relay menerima paket dari A lewat bat0 dan meneruskannya lewat bat0 juga,
  jadi Linux mengira A salah alamat dan mengirim ICMP redirect: "langsung saja ke D". Kalau A menurut, relay
  dilangkahi. Terbukti: dengan redirect aktif, counter relay B jadi 0 MB dan pembatas 20 Mbit/s ikut terlewati
  (TCP 2,3 Gbit/s). Analogi: kurir yang dibilang resepsionis "lain kali langsung saja ke gudang", lalu tidak lagi
  lewat pos jaga. Perbaikan: B/C `send_redirects=0`, A `accept_redirects=0`.
- **Kapasitas radio disimulasikan dengan `tbf`** (token bucket) di bat0 relay, hanya untuk paket yang diteruskan
  ke D. Paket kendali batman tidak ikut dibatasi, jadi mesh tidak "putus" saat jalur penuh. Antrean dibatasi
  50 ms; delay ±60 ms saat jenuh adalah tanda antrean itu penuh.
- **Ujung pengukuran di gateway D, bukan ctrl.** Yang diteliti kapasitas relay. Ke ctrl, tiap paket harus keluar
  lewat kartu VirtualBox yang mahal untuk CPU: uji 5 detik molor jadi 40 detik dengan CPU 100 %. Pengukuran yang
  sehat menghilangkan leher botol lain dulu (CPU VM saat uji: 2–13 %). Jalur sampai lab tetap dibuktikan dengan
  ping (±1 ms) dan 30 telemetry drone dari A yang tertulis di DB lewat VIP.
- **Bridge Loop Avoidance dimatikan.** Fitur batman untuk mesh yang di-bridge ke LAN (mencegah loop kalau ada dua
  gateway ke LAN yang sama). Di sini bat0 di-routing, dan dengan BLA aktif ARP antar namespace hilang.
- **Kanal radio sama.** Di Wi-Fi nyata, dua relay di kanal yang sama saling berebut udara, jadi kapasitas total
  tidak naik dua kali lipat seperti di lab ini. Lab ini membandingkan antar skenario, bukan angka absolut.

## Uji akhir (Fase 7)

Angka lengkap: `docs/hasil/fase7-matriks.md` (dibuat `tests/matriks.py`, data mentah di `docs/hasil/fase7/`).

- **Cara mengukur.** Satu skrip di ctrl menjalankan semua skenario 3× dengan alat ukur yang sama: probe (baca,
  5 request/detik) dan simulator 3 drone (tulis, 1 laporan/detik/drone), keduanya lewat VIP seperti client
  sungguhan. Waktu kejadian (VIP pindah, backend DOWN, primary baru) dibaca dari `api/status.php` tiap ±0,3 s.
  Setelah tiap percobaan, layanan dinyalakan lagi dan skrip menunggu semua hijau sebelum percobaan berikutnya.
  Analogi: uji tabrak mobil, diulang beberapa kali dengan sensor yang sama, bukan sekali lihat.
- **Baca vs tulis mengukur lapisan berbeda.** `whoami.php` tidak menyentuh database, jadi "baca" = jalur VIP →
  HAProxy → web. "Tulis" = jalur penuh sampai primary. Karena itu saat DB mati baca tetap 0 gagal (memang tidak
  lewat DB), dan saat LB mati tulis ikut gagal (semua lewat VIP).
- **Web mati: 0 request gagal.** HAProxy butuh ±3,7 s untuk menandai web2 DOWN (`inter 2s fall 2`), tetapi
  selama itu request yang sempat dikirim ke web2 ditolak cepat (port tertutup) dan HAProxy mengirim ulang ke web
  lain (`retries 2` + `option redispatch`). Client tidak melihat apa-apa.
- **Keepalived mati ≠ VM LB mati.** `systemctl stop keepalived` membuat lb1 sempat berpamitan: advert VRRP
  prioritas 0. lb2 langsung mengambil VIP (±1,1 s, 1 request gagal). Kalau VM lb1 mati mendadak, tidak ada pamit;
  lb2 menunggu 3 advert hilang (≈3,6 s). Analogi: satpam yang pamit pulang vs satpam yang pingsan.
- **HAProxy mati: skenario terlemah (5,6 s, ±26 request gagal).** Keepalived lb1 masih hidup dan terus
  mengirim advert. Dua tahap: skrip pemeriksa butuh 2 gagal berjarak 2 s (prioritas 150 → 90), lalu lb2
  mengabaikan advert prioritas 90 dan baru menjadi MASTER setelah timer 3 advert habis (journal lb2: "received
  lower priority (90) advert ... discarding" tiga kali). Selama itu VIP menunjuk LB yang pintunya tertutup.
  Diperbaiki di Fase 9 (jadi ±1,2 s).
- **Pulih tanpa gangguan.** lb1 merebut kembali VIP (preempt) 3,7 s (Keepalived) / 6,3 s (HAProxy, perlu `rise 2`)
  setelah dinyalakan, dengan 0 request gagal: lb2 tetap melayani sampai detik VIP pindah.
- **Primary mati: pemilihan 0,65 s, beberapa tulisan gagal.** Bukti dari log: `Received SHUTDOWN` di db3
  07:00:27,84 → `A new primary ... was elected` di db1 07:00:28,47. Tulis gagal (2–4 per percobaan) hanya request
  di detik itu: koneksi diputus, commit ditolak ("before_commit"), atau transaksi yang menunggu sertifikasi
  (timeout di drone; di server ditahan ±50 s lalu di-rollback, itu sebabnya `systemctl stop mysql` butuh ±60 s).
  Tidak ada data setengah tersimpan. Perbaikan: retry sekali di aplikasi/drone.
- **Node DB kembali: rejoin ±11 s** lewat *incremental recovery* (hanya mengambil transaksi yang tertinggal dari
  binlog donor), bukan clone. Ia kembali sebagai SECONDARY; primary tidak direbut balik (berbeda dengan VRRP
  preempt). Analogi: pegawai yang kembali dari cuti membaca notulen rapat yang terlewat, bukan menyalin seluruh
  arsip.
- **LB + primary mati bersamaan: lapisan saling bebas.** Hasilnya ≈ jumlah dua skenario terpisah (VIP 1,4 s,
  2/990 baca gagal, 6/582 tulis gagal). Inilah gunanya memisahkan lapisan: tiap lapisan punya cadangan sendiri.
- **Tambah node tidak mengganggu layanan; laptop yang sibuk iya.** web4: 0/967 baca, 0/570 tulis gagal. db4
  (clone 41 s): 0/1730 baca, 2/1002 tulis timeout. Kedua timeout terjadi saat `apt update` berjalan di 11 VM tepat
  setelah db4 boot, bersamaan dengan peringatan kernel VM DB `blk_mq_run_work_fn hogged CPU`. `apt update` tanpa
  VM yang baru boot: 0 gagal. Artinya disk laptop (semua VM + pagefile di satu SSD) jenuh dan commit MySQL tertunda
  lebih dari 2 s. Analogi: dapur restoran tetap rapi saat koki baru masuk, tetapi kalau semua koki berebut satu
  wastafel, pesanan tetap telat. Di produksi tiap server punya disk sendiri.
- **Scale-in harus membersihkan semua daftar yang diambil dari inventory.** Daftar node di dashboard
  (`config.php`) dan tombol uji (`uji-api.json`) dibuat dari inventory, sama seperti backend HAProxy. Sebelum
  Fase 7, `scale-in.yml` hanya membersihkan HAProxy dan cluster, jadi web4 yang sudah di-halt tetap tercantum dan
  pengaman uji-api akan menolak tombol Matikan ("web4 masih mati"). Perbaikan: variabel `app_exclude_nodes` /
  `uji_api_exclude_nodes` (pola yang sama dengan `haproxy_exclude_backends`) diisi `remove_nodes`. Pelajaran:
  setiap template yang membaca `groups[...]` ikut terdampak saat node dikeluarkan.

## Fondasi dan jaring pengaman (Fase 8)

Bukti dan angka: `docs/hasil/fase8-fondasi.md`.

- **Satu perintah untuk menyalakan dan mematikan lab.** `scripts/start.sh` menjalankan urutan yang dulu
  dikerjakan manual: cek ruang disk → `vagrant up` VM inti → tunggu semua node bisa dihubungi Ansible →
  nyalakan layanan yang tertinggal mati (`services.yml`) → pulihkan cluster DB (`db-recover.yml`) → status.
  Hasilnya dinilai: `[SIAP]` hanya kalau VIP di lb1, 3 web UP, 3 DB ONLINE, dan jam semua node sinkron; kalau
  tidak, `[PERHATIAN]` beserta bagian yang kurang. `scripts/stop.sh` menolak mematikan lab selama web4/db4 masih
  aktif di inventory (keluarkan dulu dengan scale-in), lalu `vagrant halt`. Analogi: checklist pilot sebelum
  terbang, urutannya selalu sama dan tidak ada langkah yang terlewat karena lupa.
- **Uji pertama `start.sh` menemukan dua masalah.** (1) VM yang dilanjutkan dari keadaan *saved* tidak bisa
  di-ping lewat jaringan lab karena kartu jaringan emulasi Intel e1000 macet ("Detected Tx Unit Hang" di konsol).
  `start.sh` sekarang me-reset kartu `eth1` lewat `vagrant ssh` (jalur NAT yang masih hidup) kalau ada node yang
  tidak terjangkau. (2) Versi awal mencetak `[SIAP]` padahal web2 DOWN dan db1 tidak di grup, karena layanan yang
  dimatikan tombol "Uji failover" tetap mati setelah VM menyala lagi. Karena itu ditambahkan `services.yml` dan
  penilaian akhir. Pelajaran: skrip "siap" harus memeriksa hasilnya, bukan sekadar selesai tanpa error.
- **Cek ruang disk sebelum menyalakan.** Disk VM (*linked clone*) terus membesar selama lab dipakai (±28 GB untuk
  12 VM). Saat disk laptop penuh, VirtualBox menjeda (*pause*) VM yang sedang menulis, sehingga beberapa VM beku
  bersamaan. Setelah dilanjutkan, jaringan dan cluster DB bisa kacau (terjadi di Fase 8, lihat poin quorum).
  `start.sh` menolak menyalakan lab kalau sisa ruang < 3 GB dan memberi peringatan di bawah 10 GB. Analogi: cek
  bensin sebelum berangkat, bukan saat mobil mogok di tengah tol.
- **Jam: chrony, dengan ctrl sebagai server NTP lab.** Sebelumnya jam VM hanya disamakan VirtualBox Guest
  Additions, dan selisih antar node sampai ±1,7 s. Sekarang ctrl mengambil waktu dari internet (pool NTP Ubuntu)
  dan node lain menyamakan diri ke ctrl. Kalau internet putus, ctrl tetap jadi patokan (`local stratum 10`), jadi
  node tetap seragam satu sama lain. Sinkron jam Guest Additions dimatikan (`GetHostTimeDisabled`) supaya tidak ada
  dua pengatur jam yang saling mengoreksi. `makestep 1 -1` membolehkan jam dilompatkan kalau selisihnya > 1 s. Ini
  penting untuk VM yang dilanjutkan dari keadaan *saved*, karena jamnya tertinggal sejak di-save. Hasil setelah
  boot dingin: semua node mengikuti ctrl, selisih terbesar terhadap ctrl 2 ms (`tests/jam.sh`).
  Analogi: satu jam dinding di aula yang dicocokkan semua orang, bukan tiap orang memakai jam tangannya sendiri.
- **`[SIAP]` sempat keluar saat jam satu node masih meleset 2 menit.** Uji `start.sh` dari keadaan campur: lb1 dan
  web1 di-resume dengan jam tertinggal ±2–3 menit. chrony memang melompatkannya, tetapi baru setelah cukup sampel
  dari ctrl, ±100 s setelah resume atau setelah kartu `eth1` yang macet di-reset. Akibatnya `[SIAP]` keluar 35 s
  sebelum jam lb1 benar. Data telemetry aman karena cap waktunya diambil dari jam DB PRIMARY, tetapi skrip "siap"
  tidak boleh mengklaim sesuatu yang belum diperiksa. Sekarang `start.sh` meminta chrony menanyai ctrl saat itu juga
  (`chronyc burst`), dan `[SIAP]` baru keluar setelah `chronyc waitsync` memastikan semua node tersinkron dengan sisa
  koreksi < 10 ms. ctrl tidak ikut diperiksa: saat internet putus ia memakai jamnya sendiri, dan `waitsync` selalu
  menganggap jam lokal "belum sinkron". Uji ulang: jam web1 (kartunya macet) benar 25 s sebelum `[SIAP]`. Analogi:
  sebelum rapat dimulai, moderator memastikan semua jam peserta sudah dicocokkan, bukan hanya menyuruh mencocokkan.
- **Halt dipaksa mati: /vagrant ter-mount dua lapis.** `vagrant halt` menunggu 60 s lalu memaksa mati VM ("Forcing
  shutdown"). Ini terjadi sejak Fase 4 (17 Desember: 6 dari 9 VM). Selama shutdown, daftar job systemd ditulis ke file
  tiap 2 detik, jadi tetap terbaca walau VM dimatikan paksa. Saat macet selalu ada satu job stop yang menunggu
  selamanya padahal tidak ada lagi yang menghalanginya: di lb2 `remote-fs-pre.target`, di ctrl
  `network-online.target`. Keduanya diurutkan sebelum `vagrant.mount` (folder /vagrant). Penyebabnya: Vagrant menulis
  /vagrant ke `/etc/fstab`, jadi saat boot systemd me-mount-nya, lalu `vagrant up` me-mount sekali lagi di atasnya.
  Saat shutdown lapisan atas dilepas duluan. Lapisan sisanya terlihat tanpa opsi `_netdev` (penanda mount jaringan),
  jadi systemd menganggapnya mount lokal dan menulis ulang daftar urutan `vagrant.mount` di tengah job stop. Target
  yang sedang menunggu ikut terhapus dari daftar. Saat /vagrant selesai dilepas, systemd hanya membangunkan unit di
  daftar yang baru, jadi target tadi menunggu terus. Bukti: melepas lapisan atas dengan tangan mengubah
  `After=network-online.target remote-fs-pre.target ...` menjadi `After=local-fs-pre.target ...`, dan itu terjadi di
  9 VM. Perbaikan cukup satu baris di Vagrantfile, `config.vm.allow_fstab_modification = false`, sehingga /vagrant
  hanya di-mount sekali oleh Vagrant. Hasil: 48 dari 48 halt bersih (4 kali `stop.sh` seluruh lab dan 2 kali halt
  6 VM, 5–18 s per VM); `stop.sh` selesai dalam 97–128 s, sebelumnya 363 s dengan 4 VM dipaksa mati. Analogi:
  petugas loket punya daftar orang yang harus dipanggil setelah ia selesai. Di tengah pekerjaan daftarnya ditulis
  ulang dan dua nama hilang. Saat selesai ia memanggil sesuai daftar baru, sedangkan dua orang tadi menunggu terus
  sampai satpam (Vagrant, 60 s) menutup gedung.
- **Dua dugaan salah, dan itu dicatat.** (1) Guest Additions (`vboxadd stop`) melepas semua mount vboxsf sendiri, di
  luar kendali systemd. Urutannya diperbaiki dengan drop-in `Before=vagrant.mount`; log membuktikan urutan baru benar,
  tetapi halt tetap dipaksa 4 dari 4 kali, jadi dibatalkan. (2) iSCSI: `remote-fs-pre.target` aktif hanya karena
  `open-iscsi.service` memintanya saat boot. Setelah iSCSI dimatikan lb2 bersih 5 kali berturut-turut, tetapi
  `stop.sh` seluruh lab masih memaksa 4 dari 9 VM, dan ctrl macet 2 dari 2 kali di `network-online.target`. Jadi
  iSCSI hanya salah satu "korban", bukan penyebab; perubahan itu juga dibatalkan dan iSCSI kembali ke bawaan Ubuntu.
  Debug penuh systemd juga menyesatkan: dengan log sebanyak itu shutdown jadi lambat dan masalahnya hilang (ciri
  *race condition*), karena itu dipakai cara ringan (hanya daftar job). Pelajaran: lulus di satu VM belum berarti
  lulus di seluruh lab.
- **Quorum hilang dan Group Replication macet.** Ini insiden nyata saat disk penuh: db1 dan db2 dijeda VirtualBox,
  db3 kehilangan jaringan (e1000 macet), dan setelah dilanjutkan db2 tidak lagi melihat mayoritas. Anggota tanpa
  mayoritas tidak boleh menyetujui tulis (aturan quorum). db3 bahkan tidak menjawab `SELECT 1`, dan
  `systemctl restart mysql` ikut menggantung karena bawaan paket MySQL adalah `TimeoutSec=0` (menunggu tanpa batas).
  Pemulihan manual: `STOP GROUP_REPLICATION` di db2, matikan paksa mysqld db3 (`systemctl kill -s KILL mysql`), lalu
  `db-recover.yml` menyalakan cluster dari nol (`rebootClusterFromCompleteOutage`). Analogi: rapat yang tidak
  memenuhi kuorum tidak boleh mengambil keputusan; kalau pesertanya juga tidak bisa ditanya, rapat dibubarkan lalu
  dimulai ulang.
- **Jaring pengaman dari insiden itu.** (1) Skrip AdminAPI memeriksa quorum dari sudut pandang tiap node (lebih
  dari separuh anggota di view-nya ONLINE). Kalau quorum hilang, skrip berhenti dengan `[FATAL] quorum hilang`
  beserta langkah pemulihan, bukan menunggu tanpa akhir. (2) Setiap panggilan `mysqlsh` dibungkus `timeout` (900 s,
  status 60 s), jadi playbook gagal dengan `rc=124` alih-alih menggantung. (3) `TimeoutStopSec=90` untuk mysql.
  Berhenti normal butuh ±7 s (±60 s kalau ada transaksi yang menunggu sertifikasi). Kalau lebih dari 90 s, mysqld
  dimatikan paksa dan InnoDB memulihkan diri saat start berikutnya; data yang sudah commit aman. Analogi: alarm
  dapur, kalau masakan belum matang setelah batas waktu ada yang turun tangan, bukan ditunggu semalaman.
- **Disk penuh juga merusak binlog db1, dan baru ketahuan dua jam kemudian.** Saat disk laptop penuh, VirtualBox tidak
  hanya menjeda VM. Tulisan yang sudah dikonfirmasi ke VM gagal disimpan ke file disk (`BLKCACHE_IOERR ...
  VERR_DISK_FULL` di `VBox.log` db1, pukul 00:09). Akibatnya baru terlihat saat semua VM DB dimatikan lalu dinyalakan
  lagi: binlog db1 rusak di satu titik ("Could not read entry at offset 14910645"), jadi 2.131 transaksi sesudahnya
  tidak bisa dibaca dari binlog. db1 tetap tercatat paling baru, tetapi db2/db3 tidak bisa mengejar darinya, sehingga
  AdminAPI menolak menyalakan cluster ("incompatible GTID set"). Data aplikasi aman: tabel `gcs` sama persis di tiga
  node (21.101 baris telemetry); yang berbeda hanya 12 transaksi *check-in* MySQL Router. Kerusakan ini ketahuan
  karena binlog memakai checksum (CRC32, bawaan MySQL). Pemulihan: cluster dinyalakan dari node yang disknya tidak
  pernah error (db3), lalu db1 dan db2 diisi ulang lewat clone (data lama dibuang, disalin utuh dari db3). Langkah
  itu sekarang opsi `db-recover.yml` (`-e db_recover_primary=db3 -e db_recover_reclone=db1,db2`). Hasilnya: selesai
  dalam 53 s, `gcs` tetap sama persis di tiga node, `gtid_executed` sama, dan binlog yang rusak ikut hilang (db1
  mulai dengan binlog baru). Memilih node mana yang dipercaya tetap keputusan operator, karena ada transaksi yang
  dibuang. Tanpa opsi itu, `db-recover.yml` berhenti dengan `[FATAL]` yang menuliskan perintahnya. Analogi: buku
  catatan yang satu halamannya basah. Halaman itu tidak terbaca, dan teman yang mau menyalin dari buku itu macet di
  sana. Buku itu tidak dipakai lagi; isinya disalin ulang dari buku teman yang utuh.
- **Lint + CI.** `scripts/lint.sh` memeriksa YAML, aturan Ansible (ansible-lint), sintaks playbook, PHP, skrip
  shell, dan Python dalam beberapa menit di ctrl. GitHub Actions menjalankan hal yang sama setiap push. Salah ketik
  ketahuan sebelum menyentuh VM. Analogi: pemeriksa ejaan sebelum surat dikirim.
- **CI pertama merah, padahal lint di ctrl hijau.** Di ctrl haproxy dan keepalived belum terpasang, jadi validasi
  config LB selalu `[SKIP]` dan baru benar-benar jalan di CI. Di sana `keepalived -t` gagal ("Disabling track script
  chk_haproxy due to insecure"), padahal config-nya benar. Config meminta skrip cek dijalankan sebagai root
  (`script_user root`), sedangkan CI menjalankan pemeriksaan sebagai user biasa. User biasa tidak bisa menjadi root,
  jadi keepalived menganggap skrip itu tidak aman. Di LB keepalived berjalan sebagai root, dan config yang sama lulus.
  Perbaikan: `lint.sh` menjalankan `keepalived -t` sebagai root (seperti `validate` di role), dan ctrl sekarang
  memasang alat yang sama dengan CI, jadi tidak ada pemeriksaan yang dilewati. Pelajarannya: `[SKIP]` bukan "lulus",
  tapi "belum diperiksa". Analogi: staf magang diminta mengecek prosedur darurat yang berbunyi "dijalankan oleh
  kepala gedung". Karena ia bukan kepala gedung, ia menandai prosedur itu "tidak bisa dijalankan", padahal
  prosedurnya benar. Yang salah adalah siapa yang mengecek.
- **CI kedua masih merah: alat yang dipakai bukan alat yang dipasang.** Runner GitHub sudah membawa Ansible sendiri
  (ansible-core 2.21, tanpa modul tambahan `community.general`), dan foldernya ada di depan `PATH`, yaitu daftar
  folder tempat Linux mencari program. Ansible 2.16 yang kita pasang dari apt jadi tidak pernah dipanggil. Perbaikan:
  `ci.yml` menaruh `/usr/bin` paling depan. Pelajarannya: menemukan satu kesalahan belum berarti menemukan semua
  penyebabnya; cocokkan dulu versi alat dengan tempat kegagalannya. Karena itu `lint.sh` sekarang menulis alasan
  kegagalan di halaman CI. Analogi: kita membawa obeng sendiri, tapi montir mengambil obeng dari laci teratas
  bengkel, yang ukurannya lain.
- **Kunci versi.** `box_version` di Vagrantfile dan tabel "Versi yang teruji" di README membuat lab yang dibangun
  ulang bulan depan memakai bahan yang sama. Router/Shell 8.4.10 sedikit di bawah server 8.4.13 karena repo
  `mysql-tools` belum punya versi yang lebih baru; kombinasi ini lulus semua uji.

## Failover LB dan kegagalan kasar (Fase 9)

Bukti dan angka: `docs/hasil/fase9-failover-lb.md`; tabel lengkap `docs/hasil/fase9-matriks.md`.

- **HAProxy mati: gangguan 5–6 s → ±1 s.** Dulu Keepalived hanya menanyai HAProxy tiap 2 detik, lalu menurunkan
  priority, lalu lb2 masih menunggu 3 advert. Sekarang kernel langsung memberi tahu Keepalived begitu proses HAProxy
  hilang (`vrrp_track_process`). lb1 masuk keadaan FAULT: dalam 0,07 s VIP dilepas dan lb1 berpamitan (advert
  priority 0), lalu lb2 jadi MASTER di detik 0,68. Client melihatnya ±1,15 s karena paket pembuka koneksi yang hilang
  di sela itu baru dikirim ulang TCP setelah 1 detik. Analogi: dulu satpam cadangan menelepon tiap beberapa menit
  untuk menanyakan kabar; sekarang ada bel yang langsung berbunyi begitu satpam utama meninggalkan pos.
- **Kenapa hitungan 150 − 60 = 90 tetap ada?** Untuk HAProxy yang *macet*: prosesnya masih ada, tapi tidak menjawab.
  Kernel tidak melihat ada yang salah, jadi hanya pertanyaan lewat HTTP (`chk_haproxy`) yang bisa mengetahuinya.
  Urutannya tetap seperti P10: 2 kali gagal → 150 − 60 = 90 → lb2 mengabaikan 3 advert berprioritas 90 → lb2 MASTER.
  Totalnya ±8 s, sekarang yang paling lambat di antara kerusakan LB. Analogi: satpamnya masih duduk di kursi tapi
  tertidur. Bel tidak berbunyi, jadi harus ditegur dua kali dulu.
- **Split brain berbahaya saat pulih, bukan saat terjadi.** Selama advert antar LB terputus, dua LB memegang VIP dan
  keduanya melayani, jadi 0 request baca gagal. Masalahnya muncul saat jaringan tersambung lagi. Dengan config lama, 4 dari
  8 pemulihan membuat client tersangkut 53–56 s (laptop Windows 10–12 s). Penyebabnya siapa yang terdengar duluan:
  - lb1 mendengar lb2 duluan: lb1 sadar ada yang ikut memegang VIP, lalu mengumumkan ulang alamat kartunya
    (*gratuitous ARP*). Client pindah ke lb1 dalam ±0,5 s;
  - lb2 mendengar lb1 duluan: lb2 langsung mundur tanpa suara. lb1 tidak pernah tahu, jadi tidak mengumumkan apa-apa.
    Client tetap mengirim ke lb2 yang sudah melepas VIP, sampai catatan ARP-nya kedaluwarsa.
  `higher_prio_send_advert true` mewajibkan lb2 mengirim satu advert lagi sebelum mundur, sehingga lb1 selalu
  mengumumkan ulang. Hasilnya 0 dari 8 tersangkut, termasuk 3 putaran dengan urutan yang dulu selalu macet. Analogi:
  dua loket sama-sama buka. Loket kedua tutup diam-diam, dan antreannya tetap berdiri di depan loket kosong. Sekarang
  petugasnya harus berteriak "saya tutup" dulu, lalu loket pertama memanggil antrean itu.
- **Keepalived crash total: 0 request gagal.** Tidak ada yang berpamitan, jadi lb2 menunggu 3 advert hilang (±3 s).
  Selama itu VIP masih menempel di lb1 dan HAProxy lb1 masih bekerja, jadi client tidak merasakan apa-apa. Yang perlu
  diingat: paket Keepalived Ubuntu tidak menyalakan ulang dirinya (`Restart=` tidak ada), jadi lb1 tetap tanpa
  penjaga sampai dinyalakan lagi (`start.sh` melakukannya).
- **VM lb1 mati listrik: ±3 s gangguan.** lb2 menunggu 3 advert hilang, sama seperti crash total. Bedanya, tidak ada
  lagi mesin yang memegang VIP selama menunggu, jadi client merasakannya penuh. Saat lb1 menyala lagi, ia tidak
  langsung merebut VIP: Keepalived bisa hidup lebih dulu daripada HAProxy, jadi lb1 menunggu `chk_haproxy` berhasil.
  Hasilnya 0 dari 820 request baca gagal selama lb1 boot dan kembali. Analogi: satpam yang pingsan baru ketahuan
  setelah tiga kali tidak menjawab panggilan; saat sembuh, ia baru boleh berjaga setelah membuktikan pintunya bisa
  dibuka.
- **Hanya proses VRRP yang crash: ±3 s gangguan.** Induk Keepalived langsung menyalakan proses baru. Proses baru itu
  membersihkan VIP dulu dan mulai dari BACKUP, sehingga ada ±3 s tanpa pemegang VIP sampai lb2, lalu lb1,
  mengambilnya. Ironisnya, "sembuh sendiri" di sini lebih terasa daripada mati total.
- **HAProxy crash yang langsung dinyalakan lagi systemd: sedikit lebih lama daripada dulu.** Dulu VIP diam di lb1 dan
  gangguannya hanya selama HAProxy menyala ulang (0,2–0,4 s). Sekarang VIP pindah ke lb2 dulu (±1 s, 1 request baca
  gagal), lalu kembali tanpa gangguan. Ini harga yang disengaja: `terminate_delay` 0,5 s bisa mencegahnya, tetapi
  membuat HAProxy yang benar-benar mati ikut lebih lambat pindah.
- **Cara merusak menentukan apa yang diuji.** Percobaan pertama meng-`kill -9` induk Keepalived saja. Hasilnya bagus,
  tetapi menipu: proses VRRP (anaknya) sadar induknya mati dan sempat berpamitan, sama saja dengan `systemctl stop`.
  Crash sungguhan ditiru dengan membekukan induknya, mematikan anaknya, baru mematikan induknya. Analogi: menguji
  alarm kebakaran dengan memberi tahu petugasnya dulu bukan ujian yang jujur.

## Tulis tanpa kehilangan data + partisi DB (Fase 10)

Bukti dan angka: `docs/hasil/fase10-tulis-tanpa-hilang.md`; tabel lengkap `docs/hasil/fase10-matriks.md`.

- **Masalahnya bukan di database.** Sampai Fase 9, setiap primary mati membuat 2–4 laporan drone gagal. Database sudah
  benar: laporan yang gagal tidak tersimpan setengah, dan pengirim diberi tahu "gagal". Yang kurang, tidak ada yang
  mengirimnya lagi. Sekarang laporan disimpan dulu di antrean drone dan baru dihapus setelah server menjawab
  "tersimpan" (*store-and-forward*). Analogi: kurir yang menemukan kantor tutup membawa pulang paketnya dan datang lagi,
  bukan membuangnya.
- **Kirim ulang saja bisa membuat data ganda.** Kadang laporannya sudah tersimpan, tetapi balasannya hilang di jalan
  karena servernya mati. Drone mengira gagal, lalu mengirim lagi. Karena itu tiap laporan diberi nomor unik oleh drone
  (`msg_id`, UUID), dan kolomnya `UNIQUE` di database. Kiriman kedua dengan nomor yang sama tidak disimpan lagi, hanya
  dijawab "sudah ada" (HTTP 200, bukan 201). Istilahnya: dikirim *minimal* satu kali, tercatat *tepat* satu kali.
  Analogi: surat tercatat dengan nomor resi. Kalau tanda terimanya tidak datang, pengirim mengirim lagi dengan nomor
  resi yang sama, dan petugas cukup melihat bukunya: "nomor ini sudah masuk".
- **Kenapa nomornya dari drone, bukan dari server?** Nomor dari server (`id`) baru ada setelah laporan tersimpan, jadi
  dua kiriman untuk laporan yang sama akan mendapat dua nomor berbeda. Hanya pengirim yang tahu bahwa dua kiriman itu
  sebenarnya satu laporan.
- **Kenapa masih ada "tulis gagal" di tabel?** Itu *percobaan kirim* yang gagal, bukan laporan yang hilang. Yang
  dihitung sejak Fase 10 adalah isi database: nomor semua laporan yang dibuat drone dicocokkan dengan tabel di ketiga
  node. Hasilnya 4.842 laporan, 0 hilang, 0 ganda.
- **Server ikut mencoba ulang, tapi hanya 1,5 detik.** Primary baru biasanya siap dalam ±1 s, jadi `telemetry.php`
  mencoba lagi tiap 0,3 s selama 1,5 s sebelum menyerah. Tidak lebih lama, karena drone hanya menunggu 2 s, dan request
  yang menunggu terlalu lama menghabiskan tempat di web server. Kalau tetap gagal, laporannya aman di antrean drone.
- **Jam drone tidak dipercaya.** Drone hanya mengirim *umur* laporan ("dibuat 12 detik lalu"), lalu database menghitung
  waktunya sendiri (`reported_at`). Jam drone bisa salah, sedangkan selisih waktu di drone sendiri tetap benar.
  `created_at` = saat tersimpan, `reported_at` = saat dibuat; selisihnya adalah lama laporan mengantre.
- **Partisi: primary hidup, tetapi terputus dari dua node lain.** Ini lebih berbahaya daripada mati, karena web masih
  bisa menghubunginya. Kalau ia tetap menerima tulis sementara dua node lain memilih primary baru, datanya bercabang
  dua. Aturan quorum mencegahnya: tulis harus disetujui lebih dari separuh anggota, dan node yang sendirian tidak punya
  itu. Selama terputus, node itu terus dicoba ditulisi langsung: 54 kali dicoba, 0 diterima. Setelah tersambung lagi,
  data di ketiga node identik. Analogi: satu dari tiga pengurus terkurung di lift. Ia masih bisa ditelepon, tetapi
  keputusannya tidak sah karena butuh dua tanda tangan. Dua pengurus di luar tetap bisa memutuskan.
- **`consistency = BEFORE_ON_PRIMARY_FAILOVER`.** Primary baru menyelesaikan dulu sisa transaksi dari primary lama, baru
  menjawab query. Tanpa itu, kiriman ulang bisa dibandingkan dengan data yang belum lengkap. Ini sudah bawaan MySQL 8.4,
  tetapi sekarang dijaga role supaya tidak berubah diam-diam. Analogi: kasir pengganti mencatat dulu nota yang ditinggal
  kasir lama sebelum melayani antrean.
- **Kenapa butuh ±22 s, padahal primary yang mati biasa hanya ±1 s?** Node yang dimatikan normal sempat berpamitan.
  Node yang terputus hanya diam, dan yang lain tidak tahu bedanya dengan jaringan yang tersendat. MySQL menunggu 5 s
  sebelum curiga, memberi waktu 5 s lagi (`member_expel_timeout`), lalu mengeluarkannya di pemeriksaan berikutnya.
  Waktu ini sengaja tidak dipendekkan: di laptop ini jaringan VM kadang tersendat beberapa detik, dan node yang
  sebenarnya sehat tidak boleh ikut dikeluarkan. Laporan selama 22 s itu menunggu di antrean drone.
- **Cacat yang ditemukan uji partisi: Router terus mengirim ke node yang terputus.** Primary baru sudah ada di detik
  22, tetapi sebagian web tetap menulis ke primary lama sampai jaringannya tersambung lagi. Sebabnya: tiap ±5 s MySQL
  Router menulis tanda hadir ke primary, bersamaan dengan memperbarui petanya. Di node yang terputus, tulisan itu tidak
  pernah selesai, dan bawaannya Router rela menunggu 30 s sambil memakai peta lama. Sekarang batasnya 2 s
  (`read_timeout`), jadi Router segera bertanya ke node lain. Laporan yang paling lama tertahan turun dari 32–33 s
  menjadi 22 s. Analogi: resepsionis menelepon cabang lama yang tidak diangkat-angkat, dan selama menunggu tetap
  mengarahkan tamu ke sana. Sekarang setelah dua detik ia menutup telepon dan menanyai cabang lain.
- **Quorum hilang: kapan boleh dipulihkan otomatis?** Kalau semua node saling terputus, tidak ada yang punya mayoritas
  dan semua tulis berhenti. `db-recover.yml` sekarang membongkar grup yang membeku itu lalu menyalakannya lagi dari node
  yang datanya paling lengkap, *hanya* kalau semua node DB bisa dihubungi dan tidak satu pun masih punya mayoritas.
  Kalau ada satu node yang tidak terjangkau, ia berhenti dengan `[FATAL]`: bisa jadi node itu masih melayani tulis, dan
  menyalakan grup kedua akan membelah data. Analogi: rapat yang bubar boleh dimulai ulang kalau semua peserta sudah
  ditanya. Kalau ada yang tidak bisa dihubungi, mungkin ia sedang memimpin rapat di ruangan lain.
- **Dua VM DB yang dijeda bersamaan ternyata sembuh sendiri.** Dugaan awal, quorum yang hilang harus selalu dipulihkan
  dengan tangan. Ternyata selama dua dari tiga node dijeda, tidak ada yang bisa mengeluarkan siapa pun (butuh mayoritas),
  jadi keanggotaannya tetap utuh dan grup berjalan lagi begitu kedua VM dilanjutkan. Yang tidak bisa sembuh sendiri:
  ada MySQL yang ikut crash atau macet selama terputus. Karena itu skenario `db-quorum` di matriks memakai kejadian
  itu.
- **Playbook tidak lagi menggantung saat VM dijeda.** VM yang dijeda tidak menutup sambungan SSH-nya, hanya diam, jadi
  Ansible menunggu tanpa batas. Sekarang SSH bertanya "masih di sana?" tiap 5 detik, dan setelah tiga kali tidak dijawab
  node itu dianggap tidak terjangkau (`ServerAliveInterval` di `ansible.cfg`). Analogi: telepon yang tiba-tiba hening.
  Setelah beberapa kali "halo?" tanpa jawaban, teleponnya ditutup.
- **Pesan error untuk drone dibuat umum, detailnya di log.** Dulu pesan asli MySQL (nama host, nama user) ikut terkirim
  ke pengirim. Sekarang pengirim hanya tahu "database sedang tidak bisa dipakai", dan operator membaca detailnya di log
  Apache. Koordinat yang mustahil (lintang di luar ±90) ditolak dengan 422, supaya drone tahu mengirim ulang tidak akan
  menolong. Analogi: kasir bilang "sistem sedang gangguan", bukan membacakan isi layar mesinnya ke pelanggan.
- **Batas yang masih ada.** Antrean drone disimpan di memori, paling banyak 600 laporan (10 menit). Kalau program drone
  mati sebelum antreannya terkirim, isinya hilang. Drone sungguhan sebaiknya menyimpannya di kartu memori.

## Backup, restore, dan umur data (Fase 11)

Bukti dan angka: `docs/hasil/fase11-backup-restore.md`; tabel lengkap `docs/hasil/fase11-matriks.md`.

- **Punya tiga salinan database bukan berarti punya backup.** InnoDB Cluster menyalin *setiap* perubahan ke semua node,
  termasuk yang salah. `DELETE` yang keliru hilang dari ketiga node saat itu juga. HA menjawab "bagaimana kalau servernya
  mati?", backup menjawab "bagaimana kalau datanya salah?". Analogi: tiga buku catatan yang diisi bersamaan oleh tiga
  murid dari satu orang yang mendikte. Kalau satu buku hilang, masih ada dua. Kalau yang didiktekan "coret halaman 5",
  halaman 5 tercoret di ketiganya.
- **Bahan pemulihannya dua: foto dan rekaman.** Backup adalah foto isi tabel pada satu saat. Binlog adalah rekaman setiap
  perubahan, lengkap dengan nomor urutnya. Foto saja hanya bisa mengembalikan keadaan saat difoto, jadi laporan sesudahnya
  hilang. Rekaman saja harus diputar dari hari pertama. Digabung: buka foto terakhir sebelum kejadian, putar rekaman
  sampai tepat sebelum `DELETE`, berhenti. Istilahnya *point-in-time recovery*. Analogi: papan tulis yang tidak sengaja
  dihapus. Ada foto papan jam 9 dan rekaman video kelas, jadi isi papan tepat sebelum dihapus bisa disusun lagi.
- **Kenapa berhenti di nomor transaksi, bukan di jam?** Dalam satu detik bisa ada banyak transaksi, jadi "kembali ke jam
  11:05:49" bisa kelebihan atau kekurangan. Setiap transaksi punya nomor unik (GTID), jadi titik berhentinya pasti.
  Analogi: "berhenti di halaman 128" lebih pasti daripada "berhenti sekitar menit kesepuluh".
- **Kenapa tidak langsung menimpa tabel asli?** Kalau tabelnya dikembalikan ke keadaan sebelum `DELETE`, laporan drone
  yang masuk *setelah* itu ikut hilang. Karena itu keadaan lama disusun di schema terpisah (`gcs_pulih`), dibandingkan
  dengan tabel asli, lalu hanya baris yang hilang yang disalin kembali. Layanan tetap jalan. Analogi: arsip lama dibuka
  di meja lain, lalu hanya halaman yang hilang yang difotokopi ke buku yang sedang dipakai.
- **Rekaman diputar oleh akun yang tidak punya hak ke tabel asli.** Perintah seperti `ALTER TABLE gcs.telemetry` di dalam
  rekaman menyebut nama tabel asli, dan alat bawaan MySQL tidak mengalihkannya. Daripada berharap perintah itu tidak ada,
  pemutarnya diberi akun sementara yang hanya bisa menyentuh `gcs_pulih`. MySQL sendiri yang menolak kalau ada yang
  salah alamat. Analogi: tukang yang memperbaiki kamar tamu hanya diberi kunci kamar tamu.
- **Backup yang belum pernah dibuka belum bisa disebut backup.** `restore.yml -e uji=true` memuat backup terakhir, lalu
  mencocokkan jumlah baris dan sidik jarinya (SHA-256) dengan tabel asli di ketiga node. Sidik jari = ringkasan isi; satu
  huruf berubah, ringkasannya beda total. Analogi: ban serep yang tidak pernah dicek baru ketahuan kempis saat dibutuhkan.
- **Alat pengujinya juga harus diuji.** mysqlsh punya pilihan bawaan untuk mencocokkan checksum. Ternyata kalau backup
  dibuka dengan nama schema lain, pilihan itu gagal, atau lebih buruk, bilang "cocok" tanpa memeriksa apa pun. Ketahuannya
  karena sengaja diberi checksum yang salah. Sekarang pencocokannya dilakukan program sendiri, dan sudah dibuktikan
  menolak data yang satu nilainya diubah atau satu barisnya hilang. Analogi: alarm asap diuji dengan asap, bukan dengan
  melihat lampunya menyala.
- **Kenapa backup diambil dari SECONDARY dan disimpan di ctrl?** Primary sedang melayani semua tulis, jadi pekerjaan
  tambahan diberikan ke node cadangan. ctrl tidak menyimpan database, jadi backup tidak ikut hilang kalau node DB rusak.
  Kalau node sumbernya mati di tengah jalan, salinan setengah jadinya dibuang dan diulang dari node lain.
- **Rekamannya diperiksa dulu sebelum memotret.** Setiap kejadian di binlog punya angka pemeriksa. Sebelum backup, semua
  binlog di semua node dibaca dan angkanya dicocokkan. Rekaman yang rusak di tengah tidak bisa diputar melewati titik itu,
  dan itu tidak ketahuan sampai dibutuhkan (kejadian nyata Fase 8, setelah disk laptop penuh). Kalau ada yang rusak,
  node itu cukup diisi ulang dari node lain selagi layanan jalan. Analogi: petugas memutar kaset CCTV tiap hari untuk
  memastikan kasetnya tidak kusut, bukan menunggu ada pencurian.
- **`TRUNCATE` lebih licik daripada `DELETE`.** `DELETE` mencatat setiap baris yang dihapus. `TRUNCATE` hanya mencatat
  perintahnya, dan nomor `id` mulai lagi dari 1, jadi laporan baru memakai `id` laporan lama. Percobaan pertama
  mengembalikannya gagal karena nomornya bentrok, dan kalau diulang laporan lama tercatat dua kali. Sekarang nomor
  berikutnya dilompatkan dulu melewati semua nomor lama, dan laporan lama yang nomornya sudah terpakai mendapat nomor
  baru. Analogi: buku tamu disobek lalu nomornya mulai dari 1 lagi. Sebelum halaman lama ditempel kembali, tamu
  berikutnya diminta mulai dari nomor sesudah halaman terakhir.
- **Umur data: salin dulu, baru buang.** Laporan yang lebih tua dari 30 hari dihapus supaya tabel tidak tumbuh tanpa
  batas. Penghapusan ini hanya jalan setelah backup sukses, seribu baris sekali hapus supaya laporan yang sedang masuk
  tidak tertahan. Penjadwal bawaan MySQL (EVENT) sengaja tidak dipakai: di cluster, jadwalnya hanya aktif di node tempat
  ia dibuat, jadi setelah primary pindah pembersihan berhenti tanpa pemberitahuan. Analogi: gudang arsip hanya boleh
  dikosongkan setelah petugas fotokopi menandatangani "sudah disalin".
- **Dua akun, dua kunci kecil.** Akun backup hanya bisa membaca, akun umur data hanya bisa menghapus baris telemetry, dan
  keduanya hanya berlaku dari ctrl. Kalau salah satunya bocor, kerusakannya terbatas. Login admin DB tidak ditaruh di
  berkas konfigurasi program ini; ia hanya diambil dari vault selama playbook jalan. Analogi: petugas kebersihan memegang
  kunci ruang yang dibersihkannya, bukan kunci induk gedung.
- **Makin lama jarak backup terakhir, makin lama pemulihannya.** Semua laporan sesudah backup harus diputar ulang. Itu
  sebabnya backup dibuat berkala, bukan sekali saja. Analogi: kalau foto papan diambil jam 9 dan papannya terhapus jam
  9.05, cukup menonton rekaman 5 menit. Kalau terhapus jam 3 sore, yang harus ditonton 6 jam.
- **Memutar ulangnya dipercepat di Fase 12.** Dulu tiap laporan disimpan ke disk sendiri-sendiri (16–46 ms per laporan).
  Sekarang 1.000 laporan ditulis dulu, baru disimpan sekali (±5 ms). Yang lambat memang bukan menulisnya, melainkan
  menunggu disk memastikan tulisannya aman. Analogi: memasukkan 1.000 surat ke kotak pos dalam satu kali jalan, bukan
  1.000 kali bolak-balik.
- **Batas yang masih ada.** Backup dan database ada di disk laptop yang sama, jadi laptop yang rusak atau hilang membawa
  keduanya. Untuk sistem sungguhan, salinannya harus ada di tempat lain (aturan 3-2-1: tiga salinan, dua jenis media,
  satu di lokasi lain). Baris yang *diubah* (`UPDATE`) juga belum dikembalikan otomatis, hanya yang dihapus.

## Keamanan (Fase 12)

Bukti dan angka: `docs/hasil/fase12-keamanan.md`; matriks setelah firewall aktif `docs/hasil/fase12-matriks.md`.

- **Tiga pertanyaan yang berbeda.** Firewall menjawab "siapa yang boleh mengetuk pintu mana?". HTTPS menjawab "apakah
  percakapannya bisa disadap, dan benarkah ini servernya?". Token menjawab "siapa yang mengirim laporan ini?". Kalau salah
  satu tidak ada, dua yang lain tidak menggantikannya. Analogi: gedung kantor punya satpam di pintu, telepon yang tidak
  bisa disadap, dan kartu pegawai.
- **Firewall: yang diizinkan hanya yang tertulis.** Semua yang tidak ada di daftar ditolak. Database hanya menerima web,
  node DB lain, dan ctrl; web hanya menerima LB. Penyerang yang berhasil masuk ke satu drone tidak bisa langsung
  mengetuk database. Aturannya diambil dari inventory, jadi web4 yang ditambahkan otomatis ikut diizinkan. Analogi:
  daftar tamu per ruangan, bukan daftar orang yang dilarang.
- **Memasang firewall dari jauh bisa mengunci diri sendiri di luar.** Kalau aturan baru salah dan memutus SSH, Ansible
  tidak bisa lagi masuk untuk membetulkannya. Karena itu tiap node memasang alarm 60 detik sebelum memakai aturan baru.
  Ansible harus masuk lagi lewat sambungan baru dan membuktikan lab tetap sehat, baru alarmnya dimatikan. Kalau tidak,
  node itu kembali sendiri ke aturan lama. Analogi: Windows yang bertanya "Pertahankan resolusi layar ini?" dan kembali ke
  semula kalau tidak dijawab.
- **Satu node demi satu.** Aturan yang salah berhenti di node pertama, bukan mematikan sembilan node sekaligus. LB cadangan
  selalu lebih dulu daripada LB yang sedang memegang VIP.
- **Pengamannya sendiri juga harus diuji.** Aturan yang sengaja salah dipasang untuk melihat apakah ketahuan, dan satu
  ternyata lolos: izin VRRP yang terlupa. Lb2 berhenti mendengar lb1, sempat mengambil VIP, dan mengirim satu tanda
  sendiri. Sejak itu tanda dari lb1 dianggap "balasan" dan diizinkan masuk, jadi semuanya terlihat normal lagi dalam
  sekejap. Sekarang "balasan" hanya berlaku untuk UDP dan ping, dan kesalahan itu ketahuan. Analogi: alarm kebakaran
  diuji dengan asap sungguhan, bukan cukup melihat lampunya menyala.
- **Firewall ini sengaja tidak mencatat sambungan TCP.** Firewall Linux biasanya mengingat setiap sambungan (conntrack), dan
  daftar ingatannya terbatas. Pengirim yang membanjiri bisa memenuhi daftar itu, lalu sambungan yang sah ikut ditolak. Di
  sini yang diperiksa hanya paket pembuka (SYN): tanpa pembuka, tidak ada percakapan yang bisa dimulai. Analogi: satpam
  memeriksa orang di pintu masuk, tidak mencatat setiap orang yang sedang berjalan di dalam gedung.
- **HTTPS berakhir di load balancer.** LB membuka enkripsinya lalu meneruskan ke web server lewat jaringan lab. Hanya LB
  yang memegang kunci, sertifikatnya cukup dipasang di dua tempat, dan HAProxy bisa membaca token untuk menghitung kuota.
  Batasnya: antara LB dan web, lalu lintasnya tidak terenkripsi. Jalur web ke database memakai TLS sejak Fase 4.
- **CA sendiri, dan kuncinya dimusnahkan.** CA umum tidak menerbitkan sertifikat untuk alamat IP jaringan lokal, jadi lab
  membuat CA sendiri dan laptop diberi tahu untuk mempercayainya. Itu berbahaya kalau kunci CA-nya bocor: pemegangnya bisa
  memalsukan situs apa pun di laptop itu. Karena itu kuncinya hanya ada di memori saat sertifikat dibuat, lalu hilang, dan
  CA itu sendiri dibatasi hanya untuk 192.168.10.0/24. Analogi: stempel resmi yang dihancurkan setelah dua surat dicap, dan
  di stempelnya tertulis "hanya berlaku di gedung ini".
- **Alamat http dialihkan ke https, tetapi tidak untuk laporan.** Orang yang mengetik `http://` diantar ke `https://`.
  Laporan drone lewat http ditolak: tokennya sudah telanjur terkirim tanpa enkripsi, jadi salah pengaturan itu harus
  langsung ketahuan, bukan dibetulkan diam-diam.
- **Satu token per drone, tanpa daftar token di server.** Token = hasil hitung (HMAC) dari nama drone dengan kunci rahasia
  di server. Server menghitung ulang dari nama di laporan lalu mencocokkannya, jadi tidak ada daftar yang harus disalin ke
  semua web server, dan token satu drone tidak bisa dipakai atas nama drone lain. Token yang dicuri dimatikan dengan
  menaikkan nomor serinya. Analogi: tanda tangan panitia di kartu peserta. Petugas cukup mengenali tanda tangannya, tidak
  perlu membawa daftar semua peserta.
- **401 dan 403 berbeda.** 401 = "kamu belum menunjukkan kartu". 403 = "kartumu tidak cocok". Drone menyimpan laporannya
  di kedua kasus, karena yang salah tokennya, bukan laporannya.
- **Kuota: yang membanjiri dibatasi, yang lain tidak ikut.** HAProxy menghitung kiriman per token, bukan hanya per alamat
  IP, karena semua drone di belakang gateway mesh (Fase 6) terlihat sebagai satu alamat. Kiriman yang berlebihan dijawab
  429 oleh LB dan tidak pernah sampai ke web server. Token palsu yang terus berganti dibatasi per alamat IP, tetapi token
  yang sudah pernah diterima tetap lewat. Analogi: loket bank memberi jatah per nasabah, bukan per pintu masuk.
- **Hitungannya disalin antar LB.** Kalau tidak, pembanjir mendapat jatah baru setiap kali VIP pindah. HAProxy punya
  fasilitas bawaan untuk ini (*peers*).
- **Password admin database tidak lagi sampai ke web server.** Dulu MySQL Router dipasang dengan login admin cluster, dan
  password-nya ditulis di argumen perintah, yang bisa dilihat semua user lewat `ps`. Sekarang ada akun khusus Router yang
  hanya bisa membaca susunan cluster, dan password-nya dikirim lewat stdin. Analogi: kurir diberi kunci kotak surat, bukan
  kunci rumah.
- **Router tidak perlu absen tiap 7 detik.** Setiap Router mencatat "saya masih hidup" ke database, dan tiap catatan
  ikut menyalin seluruh pengaturannya (±16 KB). Akibatnya rekaman perubahan (binlog) membesar 32 MB per jam di tiap node
  walau tidak ada satu pun laporan drone. Catatan itu hanya informasi untuk admin, bukan penentu failover, jadi cukup
  tiap 5 menit: tinggal 0,5 MB per jam. Analogi: satpam menulis buku tamu lengkap tiap 7 detik hanya untuk bilang ia masih
  berjaga.

## Dashboard di lapangan (Fase 13)

Bukti dan angka: `docs/hasil/fase13-dashboard.md`.

- **Masalah yang diselesaikan.** Tim SAR sering bekerja di tempat tanpa internet dan di bawah matahari, sedangkan
  dashboard lama mengambil gambar petanya dari internet dan warnanya gelap. Selain itu, setiap dashboard yang dibuka
  menambah beban database sebesar satu dashboard penuh: 10 orang membuka = 10 kali lipat pekerjaan.
- **Peta disimpan di server sendiri, dalam satu berkas.** Area operasi (bawaan 10 × 10 km di sekitar posko) diunduh sekali
  sebelum berangkat dengan `scripts/peta.sh`. Isinya bukan gambar, melainkan data garis jalan, sungai, bangunan, dan
  namanya (*vector tiles*); browser yang menggambarnya. Karena itu satu berkas 11 MB cukup untuk mode gelap dan terang, dan
  tetap tajam saat diperbesar.
- **Browser tidak mengunduh 11 MB.** Di depan berkas PMTiles ada daftar isi. Browser membaca daftar itu, lalu meminta
  potongan yang sedang dilihat saja ("kirim byte ke-500.000 sampai 540.000", HTTP *Range*), dan Apache biasa sudah bisa
  melayaninya. Analogi: kamus tebal. Untuk mencari satu kata cukup membuka indeks dan satu halaman, tidak perlu
  memfotokopi seluruh kamus.
- **Kenapa tidak menyalin gambar peta dari openstreetmap.org?** Server itu dibiayai donasi, dan aturannya melarang
  pengambilan massal untuk dipakai offline. Data OpenStreetMap-nya sendiri bebas dipakai asal sumbernya disebut (tertulis
  di pojok peta), jadi yang diunduh adalah kumpulan data yang memang disediakan untuk itu.
- **Tiga web server harus terlihat seperti satu.** Potongan peta bisa dilayani web yang berbeda-beda. Apache menandai versi
  berkas dari ukuran dan waktu berkasnya (*ETag*); kalau waktunya beda di tiap web, browser mengira petanya baru diganti
  dan berhenti. Karena itu Ansible menyamakan waktu berkasnya di semua web. Analogi: tiga cabang perpustakaan harus punya
  buku cetakan yang sama, supaya "halaman 120" berarti sama di mana pun.
- **Jawaban disimpan 1 detik di tiap web server.** Dulu setiap dashboard membuat web bertanya ke dua LB dan database. Sekarang
  jawaban yang umurnya belum 1 detik dipakai bersama (APCu, memori milik Apache). Analogi: papan pengumuman. Satu orang
  bertanya ke dalam dan menuliskan jawabannya, yang lain cukup membaca papan.
- **Kenapa 10 tab = 2,6 kali, bukan 1 kali?** Papannya ada tiga, satu per web server. Satu tab bertanya sekali per detik,
  jadi selalu ada satu papan yang diperbarui. Sepuluh tab membuat ketiga papan diperbarui tiap detik, jadi paling banyak
  3 kali, dan berhenti di situ: 100 tab pun tetap 3 kali. Kalau dipakai satu papan bersama (misalnya server Redis), angkanya
  1 kali, tetapi server itu menjadi titik mati baru yang harus dibuat HA juga.
- **Menghitung semua laporan itu mahal.** `SELECT COUNT(*)` di MySQL membaca seluruh tabel. Dengan 47 ribu laporan belum
  terasa, tetapi dulu dilakukan tiap detik untuk tiap tab dan bertambah berat setiap hari. Sekarang seluruhnya dihitung
  sekali per menit, dan di antaranya hanya ditambah laporan yang baru masuk. Analogi: penjaga museum menghitung semua orang
  di dalam sekali per jam; di antaranya cukup menghitung yang lewat pintu.
- **Peringatan punya dua batas, menyala dan padam.** Baterai menyala di bawah 20 %, tetapi baru padam di 23 %. Tanpa jarak
  itu, sinyal yang naik turun di sekitar batas akan membunyikan alarm berkali-kali. Istilahnya histeresis. Analogi: AC
  yang menyala di 26 derajat dan mati di 24, bukan menyala-mati terus di 25.
- **Drone hilang, atau layanannya yang bermasalah?** Kalau database sedang berpindah, laporan semua drone tertahan beberapa
  detik. Itu bukan drone yang hilang. Dashboard baru membunyikan "hilang kontak" kalau layanannya sendiri sudah normal
  selama 10 detik. Alarm yang sering salah akhirnya diabaikan orang, dan itu lebih berbahaya daripada tidak ada alarm.
- **"Kontak" berbeda dari "posisi".** Drone yang baru tersambung lagi mengirim laporan lama dari antreannya. Posisinya lama,
  tetapi kontaknya sudah ada. Karena itu yang diukur untuk peringatan adalah kapan laporan terakhir *sampai*, bukan kapan
  dibuat.
- **Tab yang tidak dilihat berhenti bertanya.** Banyak orang membiarkan dashboard terbuka di tab lain. Browser memberi tahu
  halaman kalau sedang tersembunyi, dan dashboard berhenti bertanya sampai dibuka lagi. Pengecualiannya kalau suara
  peringatan dinyalakan: ia tetap bertanya tiap 10 detik, karena justru itu gunanya alarm.
- **Mode terang bukan sekadar warna dibalik.** Di bawah matahari yang menentukan adalah kontras, yaitu perbandingan terang
  antara tulisan dan latarnya. Pedoman WCAG meminta minimal 4,5 banding 1. Program uji mengukur semua tulisan di halaman:
  mode terang paling rendah 5,3. Mode gelap ikut dinaikkan, karena beberapa tulisan abu-abunya ternyata di bawah batas itu.
- **Warna grafik dihitung untuk mata buta warna.** Sekitar 5–8 % laki-laki sulit membedakan merah dan hijau. Dua dari tiga
  garis di grafik mode gelap yang lama nyaris sama bagi mereka (jarak warna 3,6; target minimal 8), sekarang 11,5.
- **Diuji di browser sungguhan, tanpa orang.** `tests/layar.mjs` membuka dashboard di Edge tanpa jendela, memblokir semua
  alamat di luar lab, mencoba 312 kombinasi tampilan, menekan tombolnya, dan memalsukan keadaan drone di dalam browser.
  Database tidak disentuh sama sekali.

## Monitoring dan log terpusat (Fase 14)

- **Bedanya dengan dashboard GCS.** Dashboard GCS menjawab "bagaimana keadaannya sekarang?", seperti spidometer. Monitoring
  menjawab "apa yang terjadi tadi, dan urutannya bagaimana?", seperti kotak hitam pesawat. Tanpa itu, kejadian jam dua
  malam hanya bisa ditebak.
- **Prometheus = buku catatan, Grafana = papan gambarnya.** Prometheus mengumpulkan dan menyimpan angka. Grafana tidak
  menyimpan apa pun: ia bertanya ke Prometheus lalu menggambar. Grafana boleh dimatikan, catatannya tetap berjalan.
- **Prometheus yang bertanya, bukan server yang melapor.** Tiap 2 detik ctrl mendatangi setiap server. Analogi: petugas ronda
  yang mengetuk tiap pintu. Kalau petugas hanya menunggu laporan, rumah yang kosong dan rumah yang lupa melapor terlihat
  sama. Dengan mengetuk, yang tidak menjawab langsung ketahuan.
- **Kenapa ditaruh di ctrl dan tidak dibuat HA?** Karena layanan tidak bergantung padanya. ctrl mati berarti grafiknya bolong,
  bukan drone yang gagal melapor; ini diuji dengan benar-benar mematikan ctrl. Membuat monitoring ikut HA butuh VM tambahan
  untuk sesuatu yang bukan layanan utama.
- **Monitoring harus mengalah.** ctrl juga menjalankan Ansible dan backup. Semua program monitoring dimasukkan ke satu
  kelompok (*slice* systemd) dengan jatah RAM bersama dan giliran CPU paling belakang. Analogi: penonton boleh berdiri di
  pinggir jalan, tetapi minggir kalau ambulans lewat.
- **Angka mentah belum menjawab pertanyaan.** Aturan di Prometheus meringkasnya jadi satu angka per server, misalnya "1 =
  memegang VIP, 0 = siaga, -1 = mati". Grafik dan program uji membaca angka yang sama, jadi yang diuji memang yang
  ditampilkan.
- **Database yang terputus tetap mengaku sebagai database utama.** Ia tidak tahu dua temannya sudah memilih yang baru. Kalau
  semua pengakuan dipercaya, grafiknya menampilkan dua database utama. Karena itu yang dipakai hanya pendapat node yang
  masih melihat lebih dari separuh anggota. Analogi: ketua rapat yang terkunci di luar ruangan tetap merasa ketua; yang
  ditanya adalah orang-orang di dalam ruangan.
- **"Tidak tahu" bukan "mati".** Kalau yang rusak adalah program pengumpul datanya, grafik dibiarkan kosong, bukan digambar
  merah. Versi pertamanya salah di sini: saat pengumpul data di-restart, ketiga database tergambar mati selama 4 detik.
  Aturannya dibetulkan, dan kasus itu sekarang ikut diuji otomatis tanpa VM (`promtool test rules`).
- **Log dikirim seperti surat tercatat.** Pengiriman log yang umum (UDP) seperti melempar kertas lewat pagar: kalau
  penerimanya tidak ada, hilang. Di sini dipakai RELP: tiap baris harus dijawab "sudah diterima". Selama ctrl mati, log
  menunggu di VM-nya masing-masing, lalu dikirim dengan jam kejadiannya, bukan jam sampainya. Kalau satu baris terkirim dua
  kali, `gcs-log` membuang kembarannya.
- **Surat tercatat juga punya sisi buruk: menunggu tanda terima.** ctrl mengirim lognya sendiri ke dirinya sendiri. Saat
  dimatikan, bagian penerimanya berhenti lebih dulu, lalu bagian pengirimnya menunggu tanda terima yang tidak akan datang. Dengan
  batas 30 detik, mematikan ctrl butuh 46 detik, mendekati 60 detik saat Vagrant mencabut paksa. Batasnya sekarang 10 detik.
- **Kenapa urutan antar-VM bisa dipercaya?** Karena jam semua VM disamakan ke ctrl (Fase 8, selisih 1–2 ms). Tanpa itu, log
  bisa menunjukkan lb2 mengambil VIP sebelum lb1 melepasnya.
- **Tidak semua log dikirim.** Catatan tiap permintaan HAProxy, tiap login SSH, dan tiap langkah Ansible jumlahnya ribuan dan
  menenggelamkan satu baris yang dicari. Semuanya tetap ada di VM asalnya.
- **Firewall dan AppArmor ikut diuji, bukan dimatikan.** rsyslog dijaga AppArmor, yang melarangnya melihat isi folder
  `/var/log`. Akibatnya baru terasa setelah berkas log diganti (rotasi harian): kadang berkas barunya tidak ditemukan, dan
  sejak itu lognya diam-diam berhenti terkirim. Yang ditambahkan hanya izin yang kurang itu.
- **Program bawaan yang tidak dipakai dimatikan.** Tiga layanan Ubuntu (untuk disk jaringan kantor, modem, dan flashdisk)
  menghabiskan ±50 MB di tiap VM. Di VM 384–512 MB itu lebih dari sepersepuluh RAM-nya.

## Restart bergiliran dan batas proyek (Fase 15–16)

- **Masalahnya: mengubah satu pengaturan mematikan semua database.** MySQL harus di-restart supaya pengaturan barunya
  berlaku. Ansible mengerjakan ketiga node DB bersamaan, jadi ketiganya di-restart bersamaan juga, dan penyimpanan laporan
  berhenti ±2 menit. Server cadangan tidak menolong, karena yang mematikan adalah perawatannya sendiri. Analogi: rumah
  sakit punya tiga genset, lalu teknisi menyervis ketiganya pada jam yang sama.
- **Sekarang satu demi satu, database utama paling akhir.** Dua node lain selalu hidup, jadi mayoritasnya (2 dari 3) tidak
  pernah hilang. Sebelum node terakhir di-restart, tugas database utama diserahkan dulu ke node yang sudah selesai.
  Hasilnya 0 kiriman gagal. Analogi: kasir menunggu penggantinya duduk di mejanya dulu, baru pergi istirahat.
- **Kenapa diserahkan, tidak dimatikan saja?** Kalau database utama mati, dua node lain perlu ±1 detik untuk memilih yang baru,
  dan kiriman di detik itu gagal lalu diulang. Pada penyerahan, transaksi yang sedang berjalan diselesaikan dulu.
- **Node berikutnya menunggu semua ONLINE.** Tanpa menunggu, node kedua bisa mati saat yang pertama belum kembali. Yang
  tersisa satu dari tiga: tidak ada mayoritas, dan semua tulis dibekukan.
- **Kalau keadaannya sudah buruk, restart ditolak.** Satu node sudah mati berarti tidak ada lagi yang boleh dimatikan. Playbook
  berhenti dengan pesan yang menyebut penyebabnya, dan node yang hidup tidak disentuh.
- **Salah ketik ketahuan sebelum dipasang.** MySQL diminta memeriksa berkas pengaturannya dulu (`mysqld --validate-config`),
  sama seperti HAProxy, Keepalived, dan firewall. Nilai yang lolos pemeriksaan tetapi membuat MySQL gagal menyala hanya
  menjatuhkan satu node cadangan, lalu playbook berhenti di situ.
- **Kenapa tandanya umur berkas, bukan "berkasnya baru berubah"?** Kalau playbook terputus setelah berkasnya ditulis, run
  berikutnya melihat berkasnya sudah sama dan mengira tidak ada pekerjaan, padahal MySQL masih memakai pengaturan lama.
  Membandingkan umur berkas dengan kapan MySQL menyala selalu benar, siapa pun yang mengubahnya dan kapan pun terputusnya.
- **Grafik pernah menampilkan dua database utama, padahal hanya ada satu.** Database utama yang jaringannya putus lalu tersambung
  lagi masih mengaku utama selama 2–4 detik, sebelum sadar sudah digantikan. Sekarang grafik memakai suara terbanyak: satu node
  yang mengaku sendiri kalah dari dua node yang menyebut nama lain. Analogi: ketua kelas yang baru kembali dari ruangan tanpa
  sinyal masih merasa jadi ketua, padahal yang lain sudah memilih ketua baru. Yang dipercaya adalah kelasnya. Datanya sendiri
  tidak pernah terancam, karena tulisan lewat node itu butuh persetujuan mayoritas.
- **Kenapa ini baru ketahuan di akhir?** Fase 14 mencocokkan grafik dengan tiga skenario, dan partisi tidak termasuk. Setelah semua
  skenario dicocokkan, selisihnya langsung terlihat. Alat pemantau juga harus diuji dengan gangguan sungguhan.
- **"Kalau laptopnya mati bagaimana?"** Semua ikut mati, karena sembilan server ini disimulasikan di satu laptop. Yang
  dibuktikan adalah cara server saling menggantikan. Di penerapan nyata, server cadangan ditaruh di mesin dan sumber
  listrik yang berbeda. Analogi: ban serep di bagasi menolong kalau satu ban bocor, tetapi tidak menolong kalau mobilnya
  yang hilang.
- **Kenapa tidak dicoba dengan dua laptop saja?** Database memutuskan dengan mayoritas, 2 dari 3. Kalau tiga node dibagi ke dua
  laptop, salah satunya memegang dua. Kalau laptop itu yang mati, tersisa satu node, dan satu suara bukan mayoritas. Jadi
  minimal tiga laptop, dengan jaringan kabel. Rancangannya disimpan di `docs/ROADMAP.md`, bagian Fase 15.

## Ide pengembangan (kalau ada waktu)

- Beberapa laptop, supaya server cadangan ada di mesin yang berbeda. Rancangannya ada di `docs/ROADMAP.md` (Fase 15,
  dilewati).
- Kartu jaringan virtio, bukan e1000 emulasi, supaya tidak ada lagi "Tx Unit Hang" setelah VM di-resume. Perlu
  `default_nic_type` untuk semua kartu dan uji ulang urutan nama interface (`eth0` NAT, `eth1` lab).

Ide lama (sudah masuk ROADMAP):

- `consistency: BEFORE_ON_PRIMARY_FAILOVER` di InnoDB Cluster supaya primary baru tidak melayani data basi. Selesai di
  Fase 10 (ternyata sudah bawaan MySQL 8.4; sekarang dijaga oleh role).
- Firewall dengan aturan eksplisit: VRRP (protokol 112) antar LB, 3306 antar DB, 80 dari LB. Selesai di Fase 12.
- Monitoring (Prometheus + Grafana) untuk grafik saat failover. Selesai di Fase 14.
- Mempercepat failover saat HAProxy *macet* (sekarang ±8 s, Fase 9): `interval 1` di `chk_haproxy`. HAProxy yang mati
  sudah ditangani di Fase 9.
- Keepalived menyalakan ulang dirinya setelah crash total: drop-in systemd `Restart=on-failure` (paket Ubuntu tidak
  mengaturnya).
- Mengurangi tulis gagal saat pindah primary: aplikasi mengirim ulang otomatis bila menerima error `read-only` /
  `gone away`. Selesai di Fase 10.
