# Fase 2 — Benchmark (ala P8)

Alat: ApacheBench di VM ctrl (`tests/bench.sh`), `n=1000`, `c=50`, endpoint `whoami.php` (hanya mencetak hostname).
Semua VM 1 vCPU; VirtualBox berjalan di atas Hyper-V (mode NEM). File mentah: `bench-fase2-*.txt` di folder ini.

| Skenario | Langsung ke web1 (req/s) | Lewat LB lb1 (req/s) | Request gagal |
|---|---|---|---|
| Normal (web1–3 hidup) | 370,4 | 159,9 | 0 |
| Normal, diulang | 382,5 | 128,9 | 0 |
| web2 mati (skenario C P8) | 374,6 | 210,0 | 0 |
| Normal, `n=3000` (saat ukur CPU) | — | 213,7 dan 210,7 | 0 |

## Temuan

1. **Tidak ada request yang gagal**, juga saat web2 mati: HAProxy hanya mengirim ke web yang sehat.
2. **Lewat LB lebih lambat daripada langsung ke web1** (±130–210 vs ±375 req/s), dan hasilnya naik-turun antar
   percobaan. Jadi web2 mati vs hidup tidak terlihat bedanya di angka ini.
3. **Penyebabnya terukur:** selama benchmark lewat LB (`vmstat 1` di tiap VM):

   | VM | CPU sibuk | Keterangan |
   |---|---|---|
   | lb1 | 97–100% (hampir semua `sy` = kernel) | memproses paket jaringan: tiap request = 2 koneksi TCP (client→LB, LB→web) |
   | web1 | 15–24% | 76–85% menganggur |
   | web2 | 14–18% | 82–86% menganggur |

   Leher botolnya adalah **lb1** (1 vCPU yang memproses jaringan virtual di atas Hyper-V), bukan web server.
   `whoami.php` hampir tidak butuh kerja, jadi yang terukur adalah biaya "lompatan" tambahan lewat LB.

## Kesimpulan untuk laporan

Load balancer memberi keuntungan kecepatan kalau **pekerjaan di web server** yang menjadi leher botol (mis. halaman
yang berat diproses PHP/DB): beban itu dibagi ke 3 server. Untuk halaman seringan `whoami.php`, keuntungan utama LB
di lab ini adalah **ketersediaan** (web mati tetap 0 request gagal), bukan kecepatan. Di dunia nyata LB berjalan di
mesin dengan beberapa core dan kartu jaringan fisik, sehingga biaya lompatan ini jauh lebih kecil.
