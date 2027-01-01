#!/usr/bin/env python3
"""Uji monitoring dan log terpusat (Fase 14). Dijalankan di ctrl.

    ./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py                          # sumber, grafik, log (±15 detik)
    ./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py cocok --folder fase14    # dibandingkan dengan hasil matriks.py

Bagian:
    sumber   semua sumber angka terbaca, dan keadaan tiap server di Prometheus sesuai kenyataan
    grafik   dashboard Grafana terbuka tanpa login, semua grafiknya berisi, dan tidak bisa diubah tanpa login
    log      log dari tiap VM sampai di ctrl dalam urutan kejadiannya
    cocok    kejadian yang dicatat matriks.py (web mati, VIP pindah, database utama berganti) terlihat di grafik pada waktu
             yang sama, dan catatan Keepalived kedua LB di ctrl sama persis dengan jurnal di VM-nya
    susulan  dipakai tests/ctrl_mati.sh: tidak ada yang gagal selama ctrl mati, dan log yang tertahan sampai semua

Tiap hasil diawali [OK] atau [GAGAL], dan kode keluar 1 kalau ada yang gagal.
"""
import argparse
import csv
import itertools
import json
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime

import yaml

import klien
import matriks

sys.path.append(str(matriks.ROOT / 'ansible' / 'roles' / 'monitoring' / 'files'))
import gcs_log  # noqa: E402  (program gcs-log yang terpasang di ctrl)

PROMETHEUS = 'http://127.0.0.1:9090/api/v1/query'
gagal = 0


def hasil(lulus, teks):
    global gagal
    gagal += not lulus
    print(f"{'[OK]   ' if lulus else '[GAGAL]'} {teks}", flush=True)


def prom(kueri, saat=None):
    """[(label, nilai)]. Untuk kueri rentang, misalnya x[40s], nilainya daftar (waktu, nilai)."""
    param = {'query': kueri, **({'time': f'{saat:.3f}'} if saat else {})}
    with urllib.request.urlopen(f'{PROMETHEUS}?{urllib.parse.urlencode(param)}', timeout=10) as r:
        data = json.load(r)['data']['result']
    return [(h['metric'], [(t, float(v)) for t, v in h['values']] if 'values' in h else float(h['value'][1]))
            for h in data]


def kurang(daftar):
    return f'; TIDAK ADA: {daftar}' if daftar else ''


def jam(t):
    return f'{datetime.fromtimestamp(t):%H:%M:%S}.{int(t % 1 * 10)}'


# ---------------------------------------------------------------- keadaan sekarang

def uji_sumber(inv):
    print('== Sumber angka')
    lb, web, db = inv['lbs'], inv['webs'], inv['dbs']
    harap = {'vm': len(lb + web + db) + 1, 'vip': len(lb), 'haproxy': len(lb), 'db': len(db), 'layanan': 1}
    ada = {m['job']: int(v) for m, v in prom('count by (job) (up == 1)')}
    hasil(ada == harap, f'sumber yang terbaca: {ada}' + ('' if ada == harap else f', seharusnya {harap}'))
    s = matriks.fresh_status(inv)
    for nama, harap in (('gcs:vip', {h: int(h == s['via_lb']) for h in lb}), ('gcs:web', dict.fromkeys(web, 1)),
                        ('gcs:db', {h: 1 + (h == s['db']['primary']) for h in db})):
        ada = {m['node']: int(v) for m, v in prom(nama)}
        hasil(ada == harap, f'{nama} = {ada}' + ('' if ada == harap else f', menurut dashboard GCS {harap}'))
    hasil(prom('probe_success{job="layanan"}')[0][1] == 1, 'pertanyaan ke layanan lewat VIP dijawab')


def uji_grafik(inv):
    print('== Grafik')
    port = yaml.safe_load(matriks.GROUP_VARS.read_text(encoding='utf-8'))['grafana_port']

    def minta(jalur, isi=None):
        p = urllib.request.Request(f"https://{inv['ip']['ctrl']}:{port}{jalur}", isi, {'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(p, timeout=10, context=klien.TLS) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, {}

    kode, d = minta('/api/dashboards/uid/lab')
    hasil(kode == 200, f'dashboard terbuka tanpa login lewat HTTPS (HTTP {kode})')
    panel = [q for p in d.get('dashboard', {}).get('panels', []) for q in (p, *p.get('panels', []))]
    kueri = [(p['title'], t['expr']) for p in panel for t in p.get('targets', [])]
    kosong = [f'{judul}: {q}' for judul, q in kueri
              if not prom(q.replace('$__rate_interval', '1m').replace('$__range', '5m'))]
    hasil(kueri and not kosong, f'{len(kueri)} kueri di dashboard '
                                + (f'yang kosong: {kosong}' if kosong else 'semuanya berisi'))
    kode, _ = minta('/api/dashboards/db', b'{"dashboard": {"title": "coba"}, "overwrite": true}')
    hasil(kode in (401, 403), f'mengubah dashboard tanpa login ditolak (HTTP {kode})')


def uji_log(inv):
    print('== Log terpusat')
    tanda, urutan = secrets.token_hex(4), []
    for putaran, (vm, ip) in itertools.product(range(3), inv['ip'].items()):
        urutan.append((vm, f'{tanda} {putaran}'))
        perintah = ['logger', '-t', 'gcs-uji', urutan[-1][1]]
        if vm == 'ctrl':
            subprocess.run(perintah, check=True)
        else:
            matriks.aksi(ip, f"logger -t gcs-uji '{urutan[-1][1]}'")
    selesai = time.time()
    while True:
        r = subprocess.run(['gcs-log', '-p', 'gcs-uji', '--sejak', '5m'], capture_output=True, text=True, check=True)
        sampai = [(m[1], m[2]) for b in r.stdout.splitlines() if (m := re.match(rf'\S+ +(\S+) +gcs-uji +({tanda} \d)$', b))]
        if len(sampai) >= len(urutan) or time.time() - selesai > 40:
            break
        time.sleep(0.5)
    hasil(sampai == urutan, f'{len(sampai)} dari {len(urutan)} baris ({len(inv["ip"])} VM bergantian, 3 putaran) sampai '
                            f'di ctrl dalam urutan kejadiannya, yang terakhir {time.time() - selesai:.1f} s setelah ditulis')


# ---------------------------------------------------------------- dibandingkan dengan catatan lain

def banding_jurnal(inv, sejak, sampai):
    """Catatan Keepalived kedua LB: jurnal di VM-nya dibandingkan dengan salinannya di ctrl.
    Kembalikan (banyaknya baris, yang tidak ada di ctrl, selisih waktu terbesar)."""
    asli = defaultdict(list)
    for lb in inv['lbs']:
        r = matriks.di_node(inv['ip'][lb], f'journalctl -u keepalived -o short-unix --no-pager --since=@{int(sejak)}')
        for b in r.stdout.splitlines():
            if (m := re.match(r'(\d+\.\d+) \S+ Keepalived\w*\[\d+\]: (.*)', b)) and sejak <= float(m[1]) <= sampai:
                asli[lb].append((float(m[1]), m[2].strip()))
    # Batasnya dilonggarkan 1 s: jam jurnal dan jam rsyslog berbeda beberapa milidetik.
    minta = argparse.Namespace(vm=inv['lbs'], program='keepalived', sejak=datetime.fromtimestamp(sejak - 1).astimezone(),
                               sampai=datetime.fromtimestamp(sampai + 1).astimezone())
    salinan = defaultdict(list)
    for t, lb, _, _, pesan in gcs_log.pilih([b for p in gcs_log.berkas_log(minta.sejak) for b in gcs_log.isi(p)], minta):
        salinan[lb].append((t.timestamp(), pesan))
    hilang, selisih = [], [0.0]
    for lb, daftar in asli.items():
        for t, pesan in daftar:
            sama = min((abs(ts - t) for ts, p in salinan[lb] if p == pesan), default=None)
            if sama is None or sama > 1:
                hilang.append(f'{lb} {jam(t)} {pesan}')
            else:
                selisih.append(sama)
    return sum(map(len, asli.values())), hilang, max(selisih)


def kejadian_matriks(inv, p):
    """[(kejadian, waktu menurut matriks.py, kueri, nilai yang harus muncul)]"""
    aksi = p['mulai_unix'] + p['t_aksi']
    pulih, w, (lb1, lb2) = aksi + p['t_pulih'], p['waktu'], inv['lbs'][:2]
    kena, baru = p['target'].split('+')[-1], p['primary_baru']  # skenario gabungan: "lb1+db3"
    isi = []
    if 'web_down_s' in w:
        isi += [(f'{kena} berhenti dipakai', aksi + w['web_down_s'], f'gcs:web{{node="{kena}"}}', 0),
                (f'{kena} dipakai lagi', pulih + w['web_up_s'], f'gcs:web{{node="{kena}"}}', 1)]
    if 'lb2_master_s' in w:
        isi += [(f'VIP pindah ke {lb2}', aksi + w['lb2_master_s'], f'gcs:vip{{node="{lb2}"}}', 1),
                (f'VIP kembali ke {lb1}', pulih + w['lb1_master_s'], f'gcs:vip{{node="{lb1}"}}', 1)]
    if 'primary_baru_s' in w:
        isi += [(f'database utama jadi {baru}', aksi + w['primary_baru_s'], f'gcs:db{{node="{baru}"}}', 2),
                (f'{kena} bergabung lagi', pulih + w['rejoin_s'], f'gcs:db{{node="{kena}"}}', 1)]
    return sorted(isi, key=lambda k: k[1])


# Perpindahan VIP dan database utama yang seharusnya terlihat. Yang tidak ada di sini tidak dicocokkan: pada crash yang
# langsung sembuh VIP bisa pergi dan kembali di antara dua pengambilan angka (2 s), dan pada split brain ada dua pemegang.
PINDAH = {'web': (0, 0), 'lb-keepalived': (2, 0), 'lb-haproxy': (2, 0), 'lb-macet': (2, 0), 'lb-crash': (2, 0),
          'lb-listrik': (2, 0), 'db-primary': (0, 1), 'db-partisi': (0, 1), 'gabungan': (2, 1)}


def uji_cocok(inv, folder):
    print(f'== Grafik dan log dibandingkan dengan matriks.py ({folder})')
    data = matriks.load_json(matriks.HASIL / folder)
    beda = []
    for label, p in data.items():
        if p['skenario'] not in PINDAH or not p.get('mulai_unix'):
            continue
        kejadian = kejadian_matriks(inv, p)
        for nama, t, kueri, nilai in kejadian:
            titik = prom(f'{kueri}[40s]', t + 20)[0][1]
            ubah = [saat - t for (_, lama), (saat, baru) in itertools.pairwise(titik) if baru == nilai != lama]
            selisih = min(ubah, key=abs, default=None)
            beda += [selisih] if selisih is not None else []
            hasil(selisih is not None and -3 <= selisih <= 5, f'{label:<14} {nama:<27} matriks {jam(t)}, grafik '
                  + (f'{selisih:+.1f} s' if selisih is not None else 'tidak berubah'))
        # Berakhir 5 s setelah kejadian terakhirnya, supaya percobaan berikutnya tidak ikut terhitung.
        awal, akhir = p['mulai_unix'], kejadian[-1][1] + 5
        hitung = tuple(round(prom(f'sum(changes({r}[{akhir - awal:.0f}s])) / 2', akhir)[0][1], 1)
                       for r in ('gcs:vip_pegang', 'gcs:db_utama'))
        hasil(hitung == PINDAH[p['skenario']],
              f'{label:<14} perpindahan di grafik: VIP {hitung[0]:g}, database utama {hitung[1]:g}')
        if PINDAH[p['skenario']][0] and p['skenario'] != 'lb-listrik':  # mati listrik: catatan terakhirnya ikut hilang
            banyak, hilang, jarak = banding_jurnal(inv, awal, akhir)
            hasil(banyak and not hilang, f'{label:<14} {banyak} catatan Keepalived lb1 dan lb2 ada di ctrl, jamnya '
                                         f'berbeda paling banyak {jarak * 1000:.0f} ms{kurang(hilang)}')
    hasil(beda, f'{len(beda)} kejadian; grafik paling cepat {min(beda, default=0):+.1f} s, '
                f'paling lambat {max(beda, default=0):+.1f} s dibanding matriks.py')


def uji_susulan(inv, a):
    """a.dari..a.sampai = ctrl mati; a.pindah = VIP dipindahkan selama itu (gangguan ±1 s di situ memang wajar)."""
    out = matriks.HASIL / a.folder
    print('== Setelah ctrl menyala lagi')
    ref = matriks.tod(a.dari)
    pindah = [matriks.tod(t) for t in a.pindah]
    tulis, _ = matriks.read_tulis(out / 'ctrl-mati-tulis.csv', ref)
    for nama, baris in (('baca', matriks.read_baca(out / 'ctrl-mati-baca.csv', ref)), ('kirim laporan', tulis)):
        salah = [t for t, ok, _ in baris if not ok]
        saat_pindah = sum(pindah[0] <= t <= pindah[1] for t in salah)
        hasil(len(salah) == saat_pindah, f'{nama}: {len(baris)} permintaan, gagal {len(salah) - saat_pindah} '
                                         f'(di luar itu {saat_pindah} gagal saat VIP dipindahkan)')
    with open(out / 'ctrl-mati-tulis.csv', newline='', encoding='utf-8') as fh:
        pertama = [r['msg_id'] for r in itertools.islice(csv.DictReader(fh), 5)]
    awal = matriks.sql(inv, inv['dbs'][0],
                       'SELECT MIN(id) - 1 FROM telemetry WHERE msg_id IN ("' + '", "'.join(pertama) + '")')
    laporan = matriks.periksa_laporan(inv, out / 'ctrl-mati-tulis.csv', int(awal[0]))
    hasil(matriks.utuh(laporan), matriks.teks_laporan(laporan))
    akhir = time.time() + 60  # pengirim log mencoba menyambung lagi tiap 5–30 s
    while True:
        banyak, hilang, jarak = banding_jurnal(inv, a.dari, a.sampai)
        if not hilang or time.time() > akhir:
            break
        time.sleep(2)
    hasil(banyak and not hilang, f'{banyak} catatan Keepalived yang dibuat selama ctrl mati sampai semua, dengan jam '
                                 f'kejadiannya (berbeda paling banyak {jarak * 1000:.0f} ms){kurang(hilang)}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('bagian', nargs='*', help='sumber, grafik, log, cocok, susulan (bawaan: sumber grafik log)')
    ap.add_argument('--folder', default='uji', help='folder hasil di docs/hasil, untuk cocok dan susulan')
    ap.add_argument('--dari', type=float, help='susulan: ctrl mati sejak (detik Unix)')
    ap.add_argument('--sampai', type=float, help='susulan: ctrl menyala lagi')
    ap.add_argument('--pindah', type=float, nargs=2, help='susulan: awal dan akhir perpindahan VIP')
    a = ap.parse_args()
    inv = matriks.read_inventory()
    matriks.warm_ssh(inv)
    uji = {'sumber': lambda: uji_sumber(inv), 'grafik': lambda: uji_grafik(inv), 'log': lambda: uji_log(inv),
           'cocok': lambda: uji_cocok(inv, a.folder), 'susulan': lambda: uji_susulan(inv, a)}
    for bagian in a.bagian or ['sumber', 'grafik', 'log']:
        if bagian not in uji:
            ap.error(f'bagian tidak dikenal: {bagian}')
        uji[bagian]()
    print(f'\n{gagal} pemeriksaan GAGAL' if gagal else '\nSemua lulus.')
    return 1 if gagal else 0


if __name__ == '__main__':
    raise SystemExit(main())
