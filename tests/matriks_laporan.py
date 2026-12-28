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
    'gabungan': 'Keepalived lb1 + primary DB mati bersamaan',
}
# (label di tabel, kunci di trial['waktu']). Yang pertama terisi dipakai sebagai waktu utama di tabel perbandingan.
RUSAK = (('client pindah ke lb2', 'vip_pindah_s'), ('web2 DOWN di HAProxy', 'web_down_s'),
         ('primary baru', 'primary_baru_s'), ('dua LB memegang VIP', 'dua_master_s'),
         ('lb1 melepas VIP', 'lb1_lepas_s'), ('lb2 MASTER', 'lb2_master_s'), ('mysqld berhenti', 'shutdown_s'))
PULIH = (('client kembali ke lb1', 'vip_kembali_s'), ('web2 UP', 'web_up_s'), ('DB ONLINE lagi', 'rejoin_s'),
         ('lb1 MASTER lagi', 'lb1_master_s'))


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


def tabel_banding(lama, baru):
    """Skenario yang ada di dua kumpulan data, tiap sel "lama → baru"."""
    def sel(fungsi, n, *arg):
        return f'{fungsi(lama[n], *arg)} → {fungsi(baru[n], *arg)}'
    return tabel(['Skenario', 'Diulang', 'Waktu kejadian (s)', 'Baca gagal saat rusak', 'Gangguan saat rusak (s)',
                  'Waktu pulih (s)', 'Baca gagal saat pulih', 'Gangguan saat pulih (s)', 'Tulis gagal (rusak + pulih)'],
                 [[JUDUL[n], sel(lambda rs: f'{len(rs)}×', n), sel(waktu_utama, n, RUSAK),
                   sel(gagal, n, 'baca', 'gagal'), sel(gangguan, n, 'gagal'), sel(waktu_utama, n, PULIH),
                   sel(gagal, n, 'baca', 'pulih'), sel(gangguan, n, 'pulih'), sel(gagal, n, 'tulis', 'gagal', 'pulih')]
                  for n in baru if n in lama])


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

{tabel_banding(fase7, by)}"""
    md += f"""
## Semua percobaan

{tabel_percobaan(data)}"""
    path = hasil / f'{folder}-matriks.md'
    path.write_text(md, encoding='utf-8')
    return path
