"""Tabel Markdown dari hasil matriks.py. Tidak dijalankan langsung: pakai `matriks.py --laporan --folder <folder>`."""
import json
import statistics

JUDUL = {  # urutan di sini = urutan baris tabel
    'normal': 'Normal, tanpa gangguan',
    'web': 'web2 mati (Apache dihentikan)',
    'lb-keepalived': 'Keepalived lb1 dihentikan (sempat pamit)',
    'lb-haproxy': 'HAProxy lb1 mati',
    'lb-haproxy-crash': 'HAProxy lb1 crash, dinyalakan lagi oleh systemd',
    'lb-macet': 'HAProxy lb1 macet (proses ada, tidak menjawab)',
    'lb-crash': 'Keepalived lb1 crash total (tanpa pamit)',
    'lb-vrrp-crash': 'Proses VRRP lb1 crash, dinyalakan lagi oleh induknya',
    'lb-listrik': 'VM lb1 mati mendadak (listrik putus)',
    'split-brain': 'Split brain (advert VRRP antar LB diblokir)',
    'db-primary': 'Primary DB mati',
    'db-partisi': 'Primary DB terputus dari dua node DB lain',
    'db-quorum': 'Quorum DB hilang (jaringan putus, satu MySQL crash, satu macet)',
    'db-bergilir': 'Ketiga node DB di-restart bergiliran (`db-restart.yml`)',
    'gabungan': 'Keepalived lb1 + primary DB mati bersamaan',
    'salah-hapus': 'Salah hapus: laporan drone dihapus di primary DB',
}
# (label di tabel, kunci di trial['waktu']). Yang pertama terisi dipakai sebagai waktu utama di tabel perbandingan.
RUSAK = (('client pindah ke lb2', 'vip_pindah_s'), ('web2 DOWN di HAProxy', 'web_down_s'),
         ('primary baru', 'primary_baru_s'), ('dua LB memegang VIP', 'dua_master_s'),
         ('lb1 melepas VIP', 'lb1_lepas_s'), ('lb2 MASTER', 'lb2_master_s'), ('mysqld berhenti', 'shutdown_s'),
         ('quorum hilang', 'quorum_hilang_s'), ('ketiganya selesai di-restart', 'bergilir_s'))
PULIH = (('client kembali ke lb1', 'vip_kembali_s'), ('web2 UP', 'web_up_s'), ('DB ONLINE lagi', 'rejoin_s'),
         ('lb1 MASTER lagi', 'lb1_master_s'), ('semua DB ONLINE lagi lewat db-recover.yml', 'cluster_pulih_s'),
         ('laporan kembali lewat restore.yml', 'baris_kembali_s'))


def fmt(v, d=2):
    return '–' if v is None else f'{v:.{d}f}'.replace('.', ',')


def agg(values):
    """Rata-rata (min–maks), atau satu angka kalau hanya ada satu nilai."""
    values = [v for v in values if v is not None]
    if not values:
        return '–'
    if len(values) == 1:
        return fmt(values[0])
    return f'{fmt(statistics.mean(values))} ({fmt(min(values))}–{fmt(max(values))})'


def waktu(trials, kunci):
    return [t['waktu'].get(kunci) for t in trials]


def semua_waktu(trials, daftar):
    isi = [f'{label} {agg(waktu(trials, k))}' for label, k in daftar if any(v is not None for v in waktu(trials, k))]
    return ' · '.join(isi) or '–'


def waktu_utama(trials, daftar):
    return next((agg(waktu(trials, k)) for _, k in daftar if any(v is not None for v in waktu(trials, k))), '–')


def gagal(trials, ukur, *fase):
    """Request gagal / semua request, dijumlahkan dari semua putaran."""
    return (f'{sum(t[ukur][f]["gagal"] for t in trials for f in fase)} / '
            f'{sum(t[ukur][f]["total"] for t in trials for f in fase)}')


def gangguan(trials, fase):
    return agg([t['baca'][fase]['gangguan_s'] for t in trials])


def per_skenario(data):
    """{skenario: [percobaan, ...]} dalam urutan JUDUL."""
    return {n: rs for n in JUDUL if (rs := sorted((t for t in data.values() if t['skenario'] == n),
                                                 key=lambda t: t['putaran']))}


def tabel(kepala, baris):
    return '\n'.join(['| ' + ' | '.join(kepala) + ' |', '|' + '---|' * len(kepala)]
                     + ['| ' + ' | '.join(str(sel) for sel in b) + ' |' for b in baris]) + '\n'


def tabel_fase(by, fase, daftar):
    return tabel(['Skenario', 'Diulang', 'Waktu (s)', 'Baca gagal', 'Gangguan baca (s)', 'Tulis gagal'],
                 [[JUDUL[n], f'{len(rs)}×', semua_waktu(rs, daftar), gagal(rs, 'baca', fase), gangguan(rs, fase),
                   gagal(rs, 'tulis', fase)] for n, rs in by.items() if any(t['baca'][fase]['total'] for t in rs)])


def dicocokkan(by):
    """Skenario yang laporannya dicocokkan dengan isi database (sejak Fase 10)."""
    return {n: rs for n, rs in by.items() if all(t.get('laporan') for t in rs)}


def jumlah(trials, kunci):
    return sum(t['laporan'][kunci] for t in trials)


def tertunda(trials):
    return agg([t['laporan']['terlama_s'] for t in trials])


def tabel_laporan(by):
    return tabel(['Skenario', 'Diulang', 'Laporan dibuat', 'Hilang', 'Ganda', 'Dikirim ulang',
                  'Ternyata sudah tersimpan', 'Paling lama tertunda (s)', 'Isi + GTID semua node DB'],
                 [[JUDUL[n], f'{len(rs)}×', jumlah(rs, 'dibuat'), f"**{jumlah(rs, 'hilang')}**",
                   f"**{jumlah(rs, 'ganda')}**", jumlah(rs, 'kirim_ulang'), jumlah(rs, 'sudah_ada'), tertunda(rs),
                   f"sama di {sum(t['laporan']['node_sama'] for t in rs)} dari {len(rs)} putaran"]
                  for n, rs in dicocokkan(by).items()])


def tabel_terpotong(trials):
    return tabel(['Putaran', 'Node', 'Anggota ONLINE yang dilihatnya', 'Tulis langsung dicoba', 'Diterima',
                  'Baris tersisa setelah pulih'],
                 [[t['putaran'], t['target'], t['terpotong']['anggota_online_terlihat'], t['terpotong']['tulis_dicoba'],
                   f"**{t['terpotong']['tulis_diterima']}**", t['terpotong']['baris_tersisa']] for t in trials])


def tabel_banding(lama, baru):
    """Skenario yang ada di dua kumpulan data, tiap sel "lama → baru"."""
    def sel(fungsi, n, *arg):
        return f'{fungsi(lama[n], *arg)} → {fungsi(baru[n], *arg)}'
    sama = [n for n in baru if n in lama]
    kepala = ['Skenario', 'Diulang', 'Waktu kejadian (s)', 'Baca gagal saat rusak', 'Gangguan saat rusak (s)',
              'Waktu pulih (s)', 'Baca gagal saat pulih', 'Gangguan saat pulih (s)', 'Tulis gagal (rusak + pulih)']
    baris = [[JUDUL[n], sel(lambda rs: f'{len(rs)}×', n), sel(waktu_utama, n, RUSAK),
              sel(gagal, n, 'baca', 'gagal'), sel(gangguan, n, 'gagal'), sel(waktu_utama, n, PULIH),
              sel(gagal, n, 'baca', 'pulih'), sel(gangguan, n, 'pulih'), sel(gagal, n, 'tulis', 'gagal', 'pulih')]
             for n in sama]
    if len(dicocokkan(lama)) == len(lama) and sama:
        kepala.append('Laporan paling lama tertunda (s)')
        for n, b in zip(sama, baris):
            b.append(sel(tertunda, n))
    return tabel(kepala, baris)


def tabel_percobaan(data):
    label = dict((k, v) for v, k in RUSAK + PULIH)
    baris = []
    for t in sorted(data.values(), key=lambda t: t['mulai']):
        b, w = t['baca'], t['tulis']
        baris.append([t['skenario'], t['putaran'], t['mulai'][11:], t['aksi'],
                      ', '.join(f'{label.get(k, k)} {fmt(v)}' for k, v in t['waktu'].items()) or '–']
                     + [f"{b[f]['gagal']}/{b[f]['total']} ({fmt(b[f]['gangguan_s'])} s)" for f in ('gagal', 'pulih')]
                     + [f"{w[f]['gagal']}/{w[f]['total']}" for f in ('gagal', 'pulih')])
    return tabel(['Skenario', 'Putaran', 'Mulai', 'Aksi', 'Waktu (s)', 'Baca gagal saat rusak', 'Baca gagal saat pulih',
                  'Tulis gagal saat rusak', 'Tulis gagal saat pulih'], baris)


def muat(path):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}


def tulis(hasil, folder, data):
    """Tulis docs/hasil/<folder>-matriks.md dan kembalikan path-nya."""
    by = per_skenario(data)
    tanggal = sorted({t['mulai'][:10] for t in data.values()})
    md = f"""# Matriks skenario uji: {folder}

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl), jangan diedit tangan. Tulis ulang dari data mentah:
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan --folder {folder}`. Data mentah: `{folder}/`.

Tanggal: {', '.join(tanggal) or '–'}. Angka waktu = rata-rata (min–maks) dari semua putaran; "gagal" = jumlah dari semua
putaran. Selama tiap percobaan, dua pengukur berjalan dari ctrl lewat VIP seperti client sungguhan:

- **baca**: `tests/probe.py`, 1 request tiap 0,2 s (timeout 1 s) ke halaman yang tidak menyentuh database, jadi yang
  diukur jalur VIP → HAProxy → web;
- **tulis**: `tests/drone_sim.py`, 3 drone mengirim laporan tiap 1 s (timeout 2 s) sampai ke primary database.

"Gangguan" = jumlah detik dari request gagal pertama sampai request berhasil berikutnya. "Client pindah/kembali" =
dilihat client lewat VIP (dicek tiap ±0,3 s, sama seperti Fase 7). "lb1 melepas VIP" dan "lb1/lb2 MASTER" = waktu
persis dari journal Keepalived; jam semua node mengikuti ctrl (selisih 1–2 ms).

## Saat rusak

Waktu dihitung sejak komponen dirusak.

{tabel_fase(by, 'gagal', RUSAK)}
## Saat pulih

Waktu dihitung sejak komponen diperbaiki. Proses yang dinyalakan lagi otomatis tidak punya langkah perbaikan, jadi
seluruhnya ada di tabel "Saat rusak".

{tabel_fase(by, 'pulih', PULIH)}"""
    if dicocokkan(by):
        md += f"""
## Laporan drone: hilang dan ganda

"Tulis gagal" di tabel lain = percobaan kirim yang gagal. Laporannya sendiri tetap disimpan drone lalu dikirim ulang
dengan nomor (`msg_id`) yang sama. Di tabel ini, nomor semua laporan yang dibuat drone dicocokkan dengan isi tabel di
setiap node DB. "Ternyata sudah tersimpan" = laporannya sudah masuk, tetapi balasannya tidak sampai ke drone; tanpa
nomor unik, kiriman ulangnya akan menjadi data ganda.

{tabel_laporan(by)}"""
    terpotong = [t for t in by.get('db-partisi', []) if t.get('terpotong')]
    if terpotong:
        md += f"""
Selama primary terpotong dari dua node lain, node itu terus dicoba ditulisi langsung (bukan lewat VIP):

{tabel_terpotong(terpotong)}"""
    if by.get('db-bergilir'):
        md += f"""
Selama restart bergiliran, node DB yang ONLINE paling sedikit {min(t['db_online_min'] for t in by['db-bergilir'])} dari 3
(mayoritas butuh 2).
"""
    if by.get('salah-hapus'):
        md += f"""
Laporan yang sengaja dihapus di primary (langsung tersalin ke semua node), lalu dikembalikan `restore.yml` dari backup
dan binlog selagi drone tetap mengirim:

{tabel(['Putaran', 'Dihapus', 'Dikembalikan', 'Lama restore.yml (s)'],
       [[t['putaran'], t['dihapus']['dihapus'], t['dihapus']['dikembalikan'], fmt(t['waktu']['baris_kembali_s'])]
        for t in by['salah-hapus']])}"""
    sebelum = per_skenario(muat(hasil / folder / 'sebelum' / 'matriks.json'))
    if set(sebelum) & set(by):
        md += f"""
## Config lama → config baru

Diukur di lab dan hari yang sama, sebelum dan sesudah config diubah. Data mentah config lama: `{folder}/sebelum/`.

{tabel_banding(sebelum, by)}"""
    fase7 = per_skenario(muat(hasil / 'fase7' / 'matriks.json'))
    if set(fase7) & set(by):
        md += f"""
## Fase 7 → sekarang

Skenario yang juga ada di matriks Fase 7 (`fase7-matriks.md`).
"""
        if dicocokkan(by):
            md += """
Kolom tulis tidak sepenuhnya sebanding: sejak Fase 10 ketiga drone mengirim bersamaan dan laporan yang gagal dikirim
ulang, sedangkan di Fase 7 laporan yang gagal tidak pernah dikirim lagi.
"""
        md += f"""
{tabel_banding(fase7, by)}"""
    md += f"""
## Semua percobaan

{tabel_percobaan(data)}"""
    path = hasil / f'{folder}-matriks.md'
    path.write_text(md, encoding='utf-8')
    return path
