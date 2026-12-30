#!/usr/bin/env python3
"""Simulator drone scout yang mengirim telemetry ke backend GCS lewat VIP (Fase 4; antrean kirim ulang: Fase 10).

Setiap --interval detik tiap drone membuat satu laporan bernomor unik (msg_id) dan menaruhnya di antreannya sendiri.
Antrean dikirim mulai dari yang tertua, dan laporan baru dihapus setelah server menjawab "tersimpan". Kalau gagal,
laporan yang sama dikirim lagi di putaran berikutnya dengan nomor yang SAMA, jadi server tahu itu kiriman ulang dan
tidak menyimpannya dua kali. Satu baris output per putaran menunjukkan web server yang menerima dan node DB (primary)
yang menulis, misalnya:

    10:15:02  SCOUT-1 ok web2→db1 | SCOUT-2 ok web3→db1 | SCOUT-3 ok web1→db1
    10:15:03  SCOUT-1 GAGAL (TimeoutError), antre 1 | SCOUT-2 ok web1→db2 | SCOUT-3 ok web2→db2
    10:15:05  SCOUT-1 ok web3→db2 (+2 susulan) | SCOUT-2 ok web1→db2 | SCOUT-3 ok web2→db2

Saat primary DB dimatikan, kolom "→dbX" akan berganti ke primary baru. Ctrl+C untuk berhenti: sisa antrean dikirim
dulu (paling lama 10 detik), lalu ringkasannya dicetak. Ctrl+C sekali lagi = berhenti tanpa menunggu antrean.

    python tests/drone_sim.py
    python tests/drone_sim.py --drones 3 --interval 1 --csv docs/hasil/fase4-primary-mati.csv
    python tests/drone_sim.py --duration 60    # berhenti sendiri setelah 60 detik (untuk di background)

Tiap kiriman membawa token milik drone itu (Fase 12), dibaca dari .lab/token-drone.json.

CSV: satu baris per percobaan kirim. status 201 = tersimpan, 200 = ternyata sudah tersimpan sebelumnya, 0 = tidak ada
jawaban, "antre" = laporan dibuat tetapi belum sempat dikirim karena laporan sebelumnya masih gagal. umur_s = umur
laporan saat percobaan itu selesai.

Di Windows, kalau `python` membuka Microsoft Store, pakai launcher `py` (mis. `py tests/drone_sim.py`).

Hanya memakai pustaka standar Python, tidak perlu pip install.
"""
import argparse
import csv
import json
import random
import signal
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import Counter, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import klien

BASE_LAT, BASE_LON = -6.2088, 106.8456  # titik awal: Jakarta

MAX_OUTBOX = 600     # laporan yang disimpan tiap drone (10 menit pada 1 laporan/detik); penuh = yang tertua dibuang
MAX_PER_ROUND = 5    # laporan per drone per putaran, supaya antrean panjang tidak membanjiri server sekaligus
FLUSH_S = 10         # detik paling lama untuk mengirim sisa antrean sebelum program selesai


def ts(t: float) -> str:
    return datetime.fromtimestamp(t).strftime('%H:%M:%S')


def post(url: str, payload: dict, token: str, timeout: float):
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data, method='POST',
                                 headers={'Content-Type': 'application/json', 'X-Drone-Token': token})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=klien.TLS) as resp:
            return resp.status, json.loads(resp.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as err:
        try:
            body = json.loads(err.read().decode('utf-8') or '{}')
        except Exception:
            body = {}
        return err.code, body
    except Exception as err:  # timeout, connection refused, ...
        return 0, {'error': type(err).__name__}


class Drone:
    def __init__(self, drone_id: str, token: str):
        self.id = drone_id
        self.token = token
        self.lat = BASE_LAT + random.uniform(-0.01, 0.01)
        self.lon = BASE_LON + random.uniform(-0.01, 0.01)
        self.battery = 100.0
        self.outbox = deque()
        self.created = self.dropped = 0

    def make_report(self, created: float) -> None:
        """Buat satu laporan. Nomornya dibuat sekali di sini dan tidak berubah di kiriman ulang."""
        self.lat += random.uniform(-0.0003, 0.0003)
        self.lon += random.uniform(-0.0003, 0.0003)
        self.battery = max(0.0, self.battery - 0.05)
        if len(self.outbox) >= MAX_OUTBOX:
            self.outbox.popleft()
            self.dropped += 1
        self.outbox.append({'created': created, 'tries': 0, 'noted': False, 'body': {
            'msg_id': str(uuid.uuid4()),
            'drone_id': self.id,
            'lat': round(self.lat, 6),
            'lon': round(self.lon, 6),
            'battery': int(self.battery),
            'rssi': random.randint(-85, -45),
        }})
        self.created += 1

    def send_outbox(self, url: str, timeout: float) -> list:
        """Kirim antrean dari yang tertua, berhenti di kegagalan pertama.
        Hasil: [(laporan, hasil, status, balasan, umur)]."""
        attempts = []
        while self.outbox and len(attempts) < MAX_PER_ROUND:
            report = self.outbox[0]
            # Umur, bukan jam: jam drone bisa salah, sedangkan selisih waktu di drone sendiri tetap benar.
            age = round(time.monotonic() - report['created'], 3)
            status, reply = post(url, {**report['body'], 'age_s': age}, self.token, timeout)
            report['tries'] += 1
            if status in (200, 201) and reply.get('ok'):
                result = 'ok'
            elif status in (400, 422):
                result = 'ditolak'   # isi laporannya salah: dikirim ulang pun tetap ditolak
            else:
                result = 'gagal'     # server bermasalah, kuota habis (429), token salah (401/403): simpan, coba lagi
            attempts.append((report, result, status, reply, time.monotonic() - report['created']))
            if result == 'gagal':
                break
            self.outbox.popleft()
        return attempts


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--url', default=f'{klien.VIP}/api/telemetry.php')
    ap.add_argument('--drones', type=int, default=3)
    ap.add_argument('--interval', type=float, default=1.0, help='detik antar laporan tiap drone (default 1)')
    ap.add_argument('--timeout', type=float, default=2.0, help='batas waktu tiap request, detik (default 2)')
    ap.add_argument('--csv', help='simpan setiap percobaan kirim ke file CSV')
    ap.add_argument('--duration', type=float, default=0,
                    help='berhenti sendiri setelah N detik lalu cetak ringkasan (default 0 = sampai Ctrl+C)')
    args = ap.parse_args()

    tokens = klien.token_drone([f'SCOUT-{i + 1}' for i in range(args.drones)])
    drones = [Drone(name, token) for name, token in tokens.items()]
    pool = ThreadPoolExecutor(max_workers=args.drones)  # drone saling lepas: satu yang macet tidak menahan yang lain

    # Tulis per baris, supaya isi CSV tetap lengkap walau program dihentikan paksa. LF, sesuai aturan repo.
    fh = open(args.csv, 'w', newline='', encoding='utf-8', buffering=1) if args.csv else None
    writer = csv.writer(fh, lineterminator='\n') if fh else None
    if writer:
        writer.writerow(['waktu', 'drone', 'status', 'web', 'db_node', 'error', 'msg_id', 'umur_s'])

    results = Counter()
    per_web = Counter()
    per_db = Counter()
    outages = []  # (mulai, selesai) — putaran yang punya minimal satu percobaan gagal
    down_since = None
    slowest = 0.0  # umur tertua sebuah laporan saat dipastikan tersimpan

    def send_round() -> None:
        """Semua drone mengirim antreannya bersamaan; catat dan cetak hasilnya."""
        nonlocal down_since, slowest
        t0 = time.time()
        parts = []
        round_failed = False
        for d, attempts in zip(drones, pool.map(lambda d: d.send_outbox(args.url, args.timeout), drones)):
            text = ''
            stored = 0
            for report, result, status, reply, age in attempts:
                web = reply.get('served_by') or '-'
                node = reply.get('db_node') or '-'
                results[result] += 1
                results['ulang'] += report['tries'] > 1
                report['noted'] = True
                if result == 'ok':
                    stored += 1
                    results['sudah ada'] += status == 200
                    per_web[web] += 1
                    per_db[node] += 1
                    slowest = max(slowest, age)
                    text = f'ok {web}→{node}' + (f' (+{stored - 1} susulan)' if stored > 1 else '')
                else:
                    round_failed = True
                    reason = str(reply.get('error') or f'HTTP {status}')[:40]
                    text = f'{result.upper()} ({reason})'
                if writer:
                    writer.writerow([ts(t0), d.id, status, web, node, reply.get('error', ''),
                                     report['body']['msg_id'], f'{age:.3f}'])
            for report in d.outbox:
                if writer and not report['noted']:
                    report['noted'] = True
                    writer.writerow([ts(t0), d.id, 'antre', '-', '-', '', report['body']['msg_id'], ''])
            if text:
                parts.append(f'{d.id} {text}' + (f', antre {len(d.outbox)}' if d.outbox else ''))

        if round_failed and down_since is None:
            down_since = t0
        elif not round_failed and down_since is not None:
            outages.append((down_since, t0))
            down_since = None
        print(f'{ts(t0)}  ' + ' | '.join(parts))

    # Ctrl+C pertama hanya menandai "berhenti", jadi tidak ada request yang terpotong di tengah jalan.
    stop = threading.Event()

    def on_interrupt(_signum, _frame):
        if stop.is_set():
            raise KeyboardInterrupt
        stop.set()
    signal.signal(signal.SIGINT, on_interrupt)

    how = f'berhenti otomatis setelah {args.duration:g} s' if args.duration > 0 else 'Ctrl+C untuk berhenti'
    print(f'Mengirim telemetry {args.drones} drone ke {args.url} tiap {args.interval} s, {how}.')
    due = time.monotonic()
    stop_at = due + args.duration if args.duration > 0 else float('inf')
    try:
        while not stop.is_set() and time.monotonic() < stop_at:
            # Request yang lama membuat putaran terlambat. Laporan untuk detik yang terlewat tetap dibuat, seperti drone
            # sungguhan yang terus merekam posisi selagi menunggu jawaban.
            while due <= time.monotonic():
                for d in drones:
                    d.make_report(due)
                due += args.interval
            send_round()
            stop.wait(max(0.0, min(due, stop_at) - time.monotonic()))
        flush_until = time.monotonic() + FLUSH_S
        while any(d.outbox for d in drones) and time.monotonic() < flush_until:
            send_round()
            if any(d.outbox for d in drones):
                time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        pool.shutdown(wait=True)
        if down_since is not None:
            outages.append((down_since, time.time()))
        if fh:
            fh.close()

    print('\n=== Ringkasan ===')
    print(f'Laporan dibuat    : {sum(d.created for d in drones)}')
    print(f'Tersimpan         : {results["ok"]}  (paling lama {slowest:.1f} s setelah dibuat)')
    print(f'Percobaan gagal   : {results["gagal"]}  (kiriman ulang {results["ulang"]}, di antaranya '
          f'{results["sudah ada"]} ternyata sudah tersimpan)')
    print(f'Masih di antrean  : {sum(len(d.outbox) for d in drones)}')
    if results['ditolak'] or any(d.dropped for d in drones):
        print(f'Tidak terkirim    : {results["ditolak"]} ditolak server, {sum(d.dropped for d in drones)} dibuang '
              'karena antrean penuh')
    if per_web:
        print('Per web server    : ' + ', '.join(f'{k}={v}' for k, v in sorted(per_web.items())))
    if per_db:
        print('Ditulis di node DB: ' + ', '.join(f'{k}={v}' for k, v in sorted(per_db.items())))
    if outages:
        for i, (start, end) in enumerate(outages, 1):
            print(f'Gangguan tulis #{i}: {ts(start)} → {ts(end)}  (±{end - start:.1f} s)')
    else:
        print('Tidak ada gangguan tulis tercatat.')
    if args.csv:
        print(f'CSV tersimpan     : {args.csv}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
