#!/usr/bin/env python3
"""Simulator drone scout yang mengirim telemetry ke backend GCS lewat VIP (Fase 4).

Setiap --interval detik, tiap drone mengirim POST JSON ke /api/telemetry.php. Satu baris output per
putaran menunjukkan web server yang menerima dan node DB (primary) yang menulis, misalnya:

    10:15:02  SCOUT-1 ok web2→db1 | SCOUT-2 ok web3→db1 | SCOUT-3 ok web1→db1

Saat primary DB dimatikan, kolom "→dbX" akan berganti ke primary baru. Ctrl+C untuk berhenti dan
melihat ringkasan: tulis gagal, jendela gangguan, pembagian per web server dan per node DB.

    python tests/drone_sim.py
    python tests/drone_sim.py --drones 3 --interval 1 --csv docs/hasil/fase4-primary-mati.csv
    python tests/drone_sim.py --duration 60    # berhenti sendiri setelah 60 detik (untuk di background)

Di Windows, kalau `python` membuka Microsoft Store, pakai launcher `py` (mis. `py tests/drone_sim.py`).

Hanya memakai pustaka standar Python, tidak perlu pip install.
"""
import argparse
import csv
import json
import random
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime

BASE_LAT, BASE_LON = -6.2088, 106.8456  # titik awal: Jakarta


def ts(t: float) -> str:
    return datetime.fromtimestamp(t).strftime('%H:%M:%S')


def post(url: str, payload: dict, timeout: float):
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data, method='POST', headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as err:
        try:
            body = json.loads(err.read().decode('utf-8') or '{}')
        except Exception:
            body = {}
        return err.code, body
    except Exception as err:  # timeout, connection refused, ...
        return 0, {'error': type(err).__name__}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--url', default='http://192.168.10.10/api/telemetry.php')
    ap.add_argument('--drones', type=int, default=3)
    ap.add_argument('--interval', type=float, default=1.0, help='detik antar putaran (default 1)')
    ap.add_argument('--timeout', type=float, default=2.0, help='batas waktu tiap request, detik (default 2)')
    ap.add_argument('--csv', help='simpan setiap hasil ke file CSV')
    ap.add_argument('--duration', type=float, default=0,
                    help='berhenti sendiri setelah N detik lalu cetak ringkasan (default 0 = sampai Ctrl+C)')
    args = ap.parse_args()

    drones = [
        {
            'id': f'SCOUT-{i + 1}',
            'lat': BASE_LAT + random.uniform(-0.01, 0.01),
            'lon': BASE_LON + random.uniform(-0.01, 0.01),
            'battery': 100.0,
        }
        for i in range(args.drones)
    ]

    fh = open(args.csv, 'w', newline='', encoding='utf-8') if args.csv else None
    writer = csv.writer(fh, lineterminator='\n') if fh else None  # LF, sesuai aturan repo
    if writer:
        writer.writerow(['waktu', 'drone', 'status', 'web', 'db_node', 'error'])

    sent = ok = 0
    per_web = Counter()
    per_db = Counter()
    outages = []  # (mulai, selesai) — putaran yang punya minimal satu tulis gagal
    down_since = None

    stop_at = time.time() + args.duration if args.duration > 0 else None
    how = f'berhenti otomatis setelah {args.duration:g} s' if stop_at else 'Ctrl+C untuk berhenti'
    print(f'Mengirim telemetry {args.drones} drone ke {args.url} tiap {args.interval} s, {how}.')
    try:
        while stop_at is None or time.time() < stop_at:
            t0 = time.time()
            parts = []
            round_failed = False
            for d in drones:
                d['lat'] += random.uniform(-0.0003, 0.0003)
                d['lon'] += random.uniform(-0.0003, 0.0003)
                d['battery'] = max(0.0, d['battery'] - 0.05)
                payload = {
                    'drone_id': d['id'],
                    'lat': round(d['lat'], 6),
                    'lon': round(d['lon'], 6),
                    'battery': int(d['battery']),
                    'rssi': random.randint(-85, -45),
                }
                status, body = post(args.url, payload, args.timeout)
                sent += 1
                web = body.get('served_by') or '-'
                node = body.get('db_node') or '-'
                if status == 201 and body.get('ok'):
                    ok += 1
                    per_web[web] += 1
                    per_db[node] += 1
                    parts.append(f"{d['id']} ok {web}→{node}")
                else:
                    round_failed = True
                    reason = body.get('error') or f'HTTP {status}'
                    parts.append(f"{d['id']} GAGAL ({str(reason)[:40]})")
                if writer:
                    writer.writerow([ts(t0), d['id'], status, web, node, body.get('error', '')])

            if round_failed and down_since is None:
                down_since = t0
            elif not round_failed and down_since is not None:
                outages.append((down_since, t0))
                down_since = None

            print(f'{ts(t0)}  ' + ' | '.join(parts))
            time.sleep(max(0.0, args.interval - (time.time() - t0)))
    except KeyboardInterrupt:
        pass
    finally:
        if down_since is not None:
            outages.append((down_since, time.time()))
        if fh:
            fh.close()

    print('\n=== Ringkasan ===')
    print(f'Telemetry dikirim : {sent}')
    print(f'Berhasil ditulis  : {ok}')
    print(f'Gagal             : {sent - ok}')
    if per_web:
        print('Per web server    : ' + ', '.join(f'{k}={v}' for k, v in sorted(per_web.items())))
    if per_db:
        print('Ditulis di node DB: ' + ', '.join(f'{k}={v}' for k, v in sorted(per_db.items())))
    if outages:
        for i, (start, stop) in enumerate(outages, 1):
            print(f'Gangguan tulis #{i}: {ts(start)} → {ts(stop)}  (±{stop - start:.1f} s)')
    else:
        print('Tidak ada gangguan tulis tercatat.')
    if args.csv:
        print(f'CSV tersimpan     : {args.csv}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
