#!/usr/bin/env python3
"""Uji keamanan lab (Fase 12): port yang terbuka, token drone + HTTPS, dan kiriman yang membanjiri.

    ./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py          # di ctrl: port, token, banjir (±3 menit)
    ./scripts/ctrl.sh python3 /vagrant/tests/keamanan.py pindah   # banjir saat HAProxy lb1 dimatikan (±1 menit)
    py -X utf8 tests/keamanan.py                                  # di laptop: port yang terlihat dari laptop (±1 menit)

Tiap hasil diawali [OK] atau [GAGAL], dan kode keluar 1 kalau ada yang gagal. Selama banjir, tiga drone biasa
(tests/drone_sim.py) mengirim dari alamat IP yang sama dengan pembanjir; tidak satu pun kirimannya boleh gagal.
"""
import argparse
import csv
import http.client
import inspect
import itertools
import json
import os
import re
import secrets
import ssl
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import warnings
from collections import Counter
from pathlib import Path

import klien

DI_LAPTOP = os.name == 'nt'
if not DI_LAPTOP:
    import matriks  # SSH ke node dan cek "lab sehat"

ROOT = Path(__file__).resolve().parent.parent
GRUP = {'lb': 'loadbalancers', 'web': 'webservers', 'db': 'dbservers', 'ctrl': 'controller'}

# Port TCP yang boleh terbuka: tujuan → asal → port. Sengaja ditulis sendiri, tidak disalin dari role firewall, supaya
# kesalahan di aturannya ketahuan di sini.
HARAPAN = {
    'lb': {'laptop': {80, 443, 8404}, 'ctrl': {22, 80, 443, 8404, 9100}, 'lb': {80, 443, 10000}, 'web': {80, 443, 8404},
           'db': {80, 443}},
    'web': {'ctrl': {22, 80, 9100}, 'lb': {80}},
    'db': {'ctrl': {22, 3306, 9100}, 'web': {3306}, 'db': {3306}},
    'ctrl': {'laptop': {3000, 8090}, 'lb': {2514}, 'web': {2514}, 'db': {2514}},
}
# Untuk laptop, yang tidak bisa bertanya ke tiap node port apa saja yang sedang dipakai layanannya.
DIKENAL = {*range(1, 1025), 2514, 3000, 3306, 6446, 6447, 6448, 6449, 6450, 8080, 8090, 8404, 8443, 9090, 9100, 9104, 9115,
           10000, 33060, 33061}

gagal = 0


def hasil(lulus, teks):
    global gagal
    gagal += not lulus
    print(f"{'[OK]   ' if lulus else '[GAGAL]'} {teks}", flush=True)


def baca_inventory():
    """{peran: {nama: ip}} dari hosts.ini."""
    isi, grup = {}, None
    for baris in (ROOT / 'ansible' / 'inventory' / 'hosts.ini').read_text(encoding='utf-8').splitlines():
        if m := re.match(r'\[(\w+)\]', baris):
            grup = isi.setdefault(m[1], {})
        elif m := re.match(r'(\w+)\s.*?ansible_host=(\S+)', baris):
            grup[m[1]] = m[2]
    return {peran: isi[g] for peran, g in GRUP.items()}


# ---------------------------------------------------------------- port

def pindai(tugas, bersamaan=400, batas=3.0):
    """Coba buka sambungan TCP. tugas = {ip: [port, ...]}; hasil = {ip: [port yang menerima sambungan]}.
    Berdiri sendiri (import di dalam), karena sumbernya juga dikirim ke node lain lewat SSH."""
    import errno
    import itertools
    import selectors
    import socket
    import time
    sel = selectors.DefaultSelector()
    antrean = iter([(ip, port) for ip, daftar in tugas.items() for port in daftar])
    terbuka = {ip: [] for ip in tugas}
    jalan = {}  # soket -> (ip, port, waktu habis), urut waktu mulai
    while True:
        for ip, port in itertools.islice(antrean, bersamaan - len(jalan)):
            s = socket.socket()
            s.setblocking(False)
            if s.connect_ex((ip, port)) in (0, errno.EINPROGRESS, errno.EWOULDBLOCK):
                sel.register(s, selectors.EVENT_WRITE)
                jalan[s] = (ip, port, time.monotonic() + batas)
            else:
                s.close()
        if not jalan:
            return terbuka
        dijawab = [kunci.fileobj for kunci, _ in sel.select(0.2)]
        for s in dijawab:
            if s.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR) == 0:
                terbuka[jalan[s][0]].append(jalan[s][1])
        sekarang = time.monotonic()
        for s in {*dijawab, *itertools.takewhile(lambda s: jalan[s][2] < sekarang, jalan)}:
            sel.unregister(s)
            s.close()
            del jalan[s]


def mulai_pindai(ip, tugas):
    """Jalankan pindai() di node lain. Kembalikan prosesnya; hasilnya dibaca hasil_pindai()."""
    p = subprocess.Popen(matriks.ssh_args(ip) + ['python3', '-'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         text=True)
    p.stdin.write(f'{inspect.getsource(pindai)}\nimport json\nprint(json.dumps(pindai({tugas!r})))\n')
    p.stdin.close()
    return p


def hasil_pindai(p):
    teks = p.stdout.read()
    if p.wait(timeout=600):
        raise RuntimeError('pemindaian lewat SSH gagal')
    return json.loads(teks)


def daftar_port(port):
    return ', '.join(map(str, sorted(port))) or 'tidak ada'


def nilai_port(asal, tujuan, ketemu):
    """Satu baris per pasangan peran. ketemu = {(nama asal, nama tujuan): port terbuka}."""
    harapan = HARAPAN[tujuan].get(asal, set())
    beda = {f'{a}→{t}': daftar_port(p) for (a, t), p in ketemu.items() if set(p) != harapan}
    hasil(not beda, f'dari {asal:<6} ke {tujuan:<4} ({len(ketemu)} pasangan node): {daftar_port(harapan)}'
                    + (f'; ternyata {beda}' if beda else ''))


def uji_port_dari_laptop(inv):
    print('== Port TCP yang terbuka, dilihat dari laptop')
    mulai = time.time()
    terbuka = pindai({ip: sorted(DIKENAL) for node in inv.values() for ip in node.values()})
    for peran, node in inv.items():
        nilai_port('laptop', peran, {('laptop', nama): terbuka[ip] for nama, ip in node.items()})
    print(f'        port 1–1024 dan {len(DIKENAL) - 1024} port layanan lain, {time.time() - mulai:.0f} s')


def uji_port(inv):
    print('== Port TCP yang terbuka, dilihat dari tiap peran')
    # Port yang benar-benar dipakai layanan (selain di alamat loopback), dibaca di tiap node. Port tanpa layanan tidak bisa
    # dimasuki, jadi cukup port ini yang dicoba dari semua node ke semua node.
    dipakai = {}
    for nama, ip in {n: i for node in inv.values() for n, i in node.items()}.items():
        r = subprocess.run(matriks.ssh_args(ip) + ['ss', '-Hltn'], capture_output=True, text=True, timeout=30,
                           check=True)
        alamat = [baris.split()[3].rsplit(':', 1) for baris in r.stdout.splitlines()]
        dipakai[nama] = {int(port) for ip_dengar, port in alamat if not re.match(r'127\.|\[::1\]', ip_dengar)}
    coba = sorted({p for port in dipakai.values() for p in port}
                  | {p for asal in HARAPAN.values() for port in asal.values() for p in port})
    print(f'        port yang dipakai layanan di node mana pun, atau yang seharusnya terbuka: {daftar_port(coba)}')
    proses = {}
    for asal, node in inv.items():
        for nama, ip in node.items():
            tugas = {i: coba for lain in inv.values() for n, i in lain.items() if n != nama}
            proses[asal, nama] = mulai_pindai(ip, tugas)
    terbuka = {kunci: hasil_pindai(p) for kunci, p in proses.items()}
    for tujuan, node_tujuan in inv.items():
        for asal, node_asal in inv.items():
            ketemu = {(a, t): terbuka[asal, a][ip] for a in node_asal for t, ip in node_tujuan.items() if a != t}
            if ketemu:
                nilai_port(asal, tujuan, ketemu)

    # Bukti kedua yang tidak bergantung pada daftar di atas: semua port, satu node per peran.
    pertama = {peran: next(iter(node.items())) for peran, node in inv.items()}
    cadangan = list(inv['lb'].items())[1]  # memindai ctrl dari luar ctrl
    semua = list(range(1, 65536))
    mulai = time.time()
    dari_lb = mulai_pindai(cadangan[1], {pertama['ctrl'][1]: semua})
    dari_ctrl = pindai({pertama[p][1]: semua for p in ('lb', 'web', 'db')})
    for peran in ('lb', 'web', 'db'):
        nama, ip = pertama[peran]
        hasil(set(dari_ctrl[ip]) == HARAPAN[peran]['ctrl'],
              f'semua 65.535 port {nama}, dari ctrl: {daftar_port(dari_ctrl[ip])}')
    ketemu = hasil_pindai(dari_lb)[pertama['ctrl'][1]]
    hasil(set(ketemu) == HARAPAN['ctrl']['lb'], f'semua 65.535 port ctrl, dari {cadangan[0]}: {daftar_port(ketemu)}')
    print(f'        {time.time() - mulai:.0f} s')


# ---------------------------------------------------------------- token dan HTTPS

def minta(url, isi=None, tls=klien.TLS, **header):
    """Satu permintaan HTTP: (kode, header balasan, isi). Pengalihan tidak diikuti."""
    skema, _, host, jalur = url.split('/', 3)
    c = (http.client.HTTPSConnection(host, timeout=5, context=tls) if skema == 'https:'
         else http.client.HTTPConnection(host, timeout=5))
    try:
        if isi is not None:
            header['Content-Type'] = 'application/json'
        header = {k.replace('_', '-'): v for k, v in header.items()}
        c.request('GET' if isi is None else 'POST', f'/{jalur}', isi, header)
        r = c.getresponse()
        return r.status, r.headers, r.read().decode()
    finally:
        c.close()


def laporan(drone, **lain):
    return json.dumps({'msg_id': str(uuid.uuid4()), 'drone_id': drone, 'lat': -6.2, 'lon': 106.8, **lain})


def uji_token(inv, token):
    print('== Token drone')
    api = f'{klien.VIP}/api/telemetry.php'
    sah = laporan('SCOUT-1')
    for nama, harapan, url, isi, t in (
            ('tanpa token', 401, api, sah, None),
            ('token asal-asalan', 403, api, sah, secrets.token_hex(32)),
            ('token SCOUT-1 dipakai atas nama SCOUT-2', 403, api, laporan('SCOUT-2'), token['SCOUT-1']),
            ('token dan nama cocok', 201, api, sah, token['SCOUT-1']),
            ('laporan yang sama dikirim lagi', 200, api, sah, token['SCOUT-1']),
            ('token benar, isi laporan salah', 422, api, laporan('SCOUT-1', lat=200), token['SCOUT-1']),
            ('token benar, tetapi lewat http tanpa enkripsi', 403, api.replace('https', 'http'), sah, token['SCOUT-1']),
            ('membaca laporan tetap tanpa token', 200, api, None, None)):
        kode, _, balasan = minta(url, isi, **({'X_Drone_Token': t} if t else {}))
        pesan = json.loads(balasan).get('error') if kode >= 400 else ''
        hasil(kode == harapan, f'{nama}: {kode}' + (f' ({pesan})' if pesan else ''))

    print('== HTTPS')
    alamat = {'VIP': klien.VIP, **{n: f'https://{ip}' for n, ip in inv['lb'].items()}}
    for nama, url in alamat.items():
        kode, *_ = minta(f'{url}/health.php')
        hasil(kode == 200, f'sertifikat {nama} sah menurut CA lab, /health.php: {kode}')
    kode, header, _ = minta(klien.VIP.replace('https', 'http') + '/')
    hasil(kode == 302 and header['Location'] == f'{klien.VIP}/', f"alamat http dialihkan: {kode} ke {header['Location']}")
    try:
        minta(f'{klien.VIP}/health.php', tls=ssl.create_default_context(capath='/dev/null'))
        hasil(False, 'program yang tidak mengenal CA lab tetap tersambung')
    except ssl.SSLCertVerificationError as e:
        hasil(True, f'program yang tidak mengenal CA lab menolak tersambung ({e.verify_message})')
    kuno = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    kuno.check_hostname, kuno.verify_mode = False, ssl.CERT_NONE
    kuno.set_ciphers('ALL:@SECLEVEL=0')
    with warnings.catch_warnings():  # Python memperingatkan bahwa versi ini usang; memang itu yang diuji
        warnings.simplefilter('ignore', DeprecationWarning)
        kuno.minimum_version = kuno.maximum_version = ssl.TLSVersion.TLSv1_1
    try:
        minta(f'{klien.VIP}/health.php', tls=kuno)
        hasil(False, 'TLS 1.1 diterima')
    except ssl.SSLError as e:
        hasil('PROTOCOL_VERSION' in str(e.reason), f'TLS 1.1 ditolak server ({e.reason})')

    print('== Tombol uji di dashboard (uji-api di ctrl)')
    api = f"https://{next(iter(inv['ctrl'].values()))}:8090/token-simulasi"
    for nama, harapan, asal in (('halaman dashboard', 200, klien.VIP), ('halaman lain', 403, 'https://contoh.example')):
        kode, *_ = minta(api, '{}', Origin=asal)
        hasil(kode == harapan, f'token simulasi diminta dari {nama}: {kode}')


# ---------------------------------------------------------------- banjir

def banjiri(detik, buat, utas=8):
    """POST secepat mungkin dari beberapa utas. buat() = (token, alamat, isi). Hasil: Counter kode balasan, 0 = tidak ada
    balasan."""
    selesai = time.monotonic() + detik
    hitung = [Counter() for _ in range(utas)]

    def kirim(h):
        c = http.client.HTTPSConnection(klien.VIP.split('/')[2], timeout=3, context=klien.TLS)
        while time.monotonic() < selesai:
            token, alamat, isi = buat()
            try:
                c.request('POST', alamat, isi, {'Content-Type': 'application/json', 'X-Drone-Token': token})
                r = c.getresponse()
                r.read()
                h[r.status] += 1
            except (OSError, http.client.HTTPException):
                h[0] += 1
                c.close()
                time.sleep(0.1)
        c.close()
    semua = [threading.Thread(target=kirim, args=(h,)) for h in hitung]
    for t in semua:
        t.start()
    for t in semua:
        t.join()
    return sum(hitung, Counter())


def sah(token):
    """Pembuat kiriman untuk banjiri(): SCOUT-20 dengan tokennya sendiri."""
    return lambda: (token['SCOUT-20'], '/api/telemetry.php', laporan('SCOUT-20'))


class DroneBiasa:
    """Tiga drone yang mengirim seperti biasa di latar belakang, dari alamat IP yang sama dengan pembanjir."""

    def __enter__(self):
        self.folder = tempfile.TemporaryDirectory()
        self.csv = Path(self.folder.name) / 'drone.csv'
        self.proses = subprocess.Popen([sys.executable, str(ROOT / 'tests' / 'drone_sim.py'), '--csv', str(self.csv)],
                                       stdout=subprocess.DEVNULL)
        return self

    def __exit__(self, *_):
        self.berhenti()
        self.folder.cleanup()

    def berhenti(self):
        if self.proses.poll() is None:
            self.proses.send_signal(matriks.signal.SIGINT)
            self.proses.wait(timeout=20)

    def kiriman(self, mulai=0, sampai=float('inf')):
        """Kiriman antara dua waktu (detik Unix)."""
        with open(self.csv, newline='', encoding='utf-8') as fh:
            baris = [r for r in csv.DictReader(fh) if r['status'] != 'antre']
        ref = matriks.tod(time.time())
        a, b = matriks.tod(mulai) if mulai else 0, matriks.tod(sampai) if sampai != float('inf') else sampai
        return [r for r in baris if int(a) <= matriks.parse_tod(r['waktu'], ref) <= b]


def ringkas(h):
    return ', '.join(f"{k or 'tanpa balasan'} × {n}" for k, n in sorted(h.items()))


def umur(baris):
    """Median dan yang terlama, dari laporan dibuat sampai terkonfirmasi (milidetik)."""
    nilai = [float(r['umur_s']) * 1000 for r in baris]
    return f'median {statistics.median(nilai):.0f} ms, paling lama {max(nilai):.0f} ms'


def uji_banjir(token, detik=15):
    print(f'== Banjir kiriman, {detik} s tiap percobaan')
    def tenang():
        time.sleep(10)
    with DroneBiasa() as biasa:
        waktu = {}

        def babak(nama, fungsi):
            mulai = time.time()
            h = fungsi()
            waktu[nama] = (mulai, time.time())
            return h
        time.sleep(2)
        babak('tenang', tenang)
        h = babak('token sah', lambda: banjiri(detik, sah(token)))
        hasil(0 < h[201] <= 130 and h[429] > 10 * h[201] and set(h) <= {201, 429},
              f'satu drone membanjiri dengan tokennya sendiri, {sum(h.values()) / detik:.0f} per detik: {ringkas(h)}')
        # Isinya berganti antara laporan biasa, bukan JSON, dan POST ke halaman lain yang membalas 200: ketiganya harus
        # sama-sama terhitung sebagai kiriman tanpa token yang sah.
        jalan = itertools.cycle([('/api/telemetry.php', laporan('SCOUT-1')), ('/api/telemetry.php', 'bukan JSON'),
                                 ('/whoami.php', '{}')])
        h = babak('token palsu', lambda: banjiri(detik, lambda: (secrets.token_hex(32), *next(jalan))))
        lolos = sum(h.values()) - h[429]
        hasil(0 < lolos <= 60 and h[429] > 10 * lolos and set(h) <= {200, 400, 403, 429},
              f'token palsu yang terus berganti, {sum(h.values()) / detik:.0f} per detik: {ringkas(h)}')
        time.sleep(11)
        kode, *_ = minta(f'{klien.VIP}/api/telemetry.php', laporan('SCOUT-20'), X_Drone_Token=token['SCOUT-20'])
        hasil(kode == 201, f'drone yang tadi membanjiri boleh mengirim lagi setelah tenang: {kode}')
        biasa.berhenti()
        for nama, (a, b) in waktu.items():
            baris = biasa.kiriman(a, b)
            kode = Counter(int(r['status']) for r in baris)
            hasil(set(kode) == {201}, f'3 drone biasa selama "{nama}": {ringkas(kode)}; {umur(baris)}')


def uji_pindah(token, detik=30):
    """Hitungan kuota harus ikut pindah bersama VIP: kalau tidak, pembanjir mendapat jatah baru di LB cadangan."""
    print(f'== Banjir {detik} s, HAProxy lb1 dimatikan di detik ke-10 dan dinyalakan lagi di detik ke-20')
    inv = matriks.read_inventory()
    matriks.warm_ssh(inv)
    matriks.wait_healthy(inv)
    ip = inv['ip'][inv['lbs'][0]]
    jadwal = [threading.Timer(10, matriks.aksi, (ip, 'systemctl stop haproxy')),
              threading.Timer(20, matriks.aksi, (ip, 'systemctl start haproxy'))]
    try:
        with DroneBiasa() as biasa:
            time.sleep(5)
            for t in jadwal:
                t.start()
            h = banjiri(detik, sah(token))
            time.sleep(3)
            biasa.berhenti()
            kode = Counter(int(r['status']) for r in biasa.kiriman())
        hasil(0 < h[201] <= 130, f'pembanjir tetap dibatasi di kedua LB: {ringkas(h)}')
        hasil(kode[429] == 0 and kode[201] > 0,
              f'3 drone biasa (gagal hanya saat VIP pindah, lalu dikirim ulang): {ringkas(kode)}')
    finally:
        for t in jadwal:
            t.cancel()
        matriks.restore_all(inv)
        matriks.wait_healthy(inv)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('bagian', nargs='*', help='port, token, banjir, pindah (di ctrl; default: tiga yang pertama)')
    args = ap.parse_args()
    inv = baca_inventory()
    if DI_LAPTOP:
        uji_port_dari_laptop(inv)
    else:
        matriks.CONTROL_DIR.mkdir(mode=0o700, exist_ok=True)
        token = klien.token_drone(['SCOUT-1', 'SCOUT-2', 'SCOUT-20'])
        jalan = {'port': lambda: uji_port(inv), 'token': lambda: uji_token(inv, token),
                 'banjir': lambda: uji_banjir(token), 'pindah': lambda: uji_pindah(token)}
        if asing := set(args.bagian) - set(jalan):
            ap.error(f'bagian tidak dikenal: {", ".join(asing)}')
        for b in args.bagian or ['port', 'token', 'banjir']:
            jalan[b]()
    print(f'\n{gagal} pemeriksaan GAGAL.' if gagal else '\nSemua pemeriksaan lulus.')
    return 1 if gagal else 0


if __name__ == '__main__':
    raise SystemExit(main())
