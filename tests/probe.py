#!/usr/bin/env python3
"""Probe ketersediaan layanan lewat VIP (Fase 3 & 4).

Mengirim request tiap --interval detik dan mencetak web server + LB yang menjawab. Saat dihentikan
(Ctrl+C) menampilkan ringkasan: jumlah request, yang gagal, dan jendela gangguan (berapa detik
layanan benar-benar putus). Angka "detik gangguan" inilah yang dimasukkan ke tabel hasil laporan.

Contoh (dari Windows / Git Bash, atau dari ctrl):
    python tests/probe.py
    python tests/probe.py --interval 0.2 --csv docs/hasil/fase3-keepalived-lb1-mati.csv
    python tests/probe.py --quiet            # hanya cetak perubahan (DOWN/UP, ganti server/LB)
    python tests/probe.py --duration 60      # berhenti sendiri setelah 60 detik (untuk dijalankan di background)

Di Windows, kalau `python` membuka Microsoft Store, pakai launcher `py` (mis. `py tests/probe.py`).

Hanya memakai pustaka standar Python, tidak perlu pip install.
"""
import argparse
import csv
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime

import klien


def ts(t: float) -> str:
    return datetime.fromtimestamp(t).strftime('%H:%M:%S.%f')[:-3]


def hit(url: str, timeout: float):
    """Kembalikan (status_http, isi_singkat, lb). status 0 = koneksi gagal / timeout."""
    try:
        with urllib.request.urlopen(url, timeout=timeout, context=klien.TLS) as resp:
            body = resp.read(200).decode('utf-8', 'replace').strip()
            return resp.status, body, resp.headers.get('X-Via-LB', '-')
    except urllib.error.HTTPError as err:
        lb = err.headers.get('X-Via-LB', '-') if err.headers else '-'
        return err.code, f'HTTP {err.code}', lb
    except Exception as err:  # timeout, connection refused, host unreachable, ...
        return 0, type(err).__name__, '-'


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--url', default=f'{klien.VIP}/whoami.php')
    ap.add_argument('--interval', type=float, default=0.2, help='jeda antar request, detik (default 0.2)')
    ap.add_argument('--timeout', type=float, default=1.0, help='batas waktu tiap request, detik (default 1)')
    ap.add_argument('--csv', help='simpan setiap hasil ke file CSV')
    ap.add_argument('--quiet', action='store_true', help='hanya cetak perubahan')
    ap.add_argument('--duration', type=float, default=0,
                    help='berhenti sendiri setelah N detik lalu cetak ringkasan (default 0 = sampai Ctrl+C)')
    args = ap.parse_args()

    fh = open(args.csv, 'w', newline='', encoding='utf-8') if args.csv else None
    writer = csv.writer(fh, lineterminator='\n') if fh else None  # LF, sesuai aturan repo
    if writer:
        writer.writerow(['waktu', 'status', 'server', 'lb'])

    total = ok = 0
    outages = []  # daftar (mulai, selesai)
    down_since = None
    servers = Counter()
    lbs = Counter()
    last_good = None

    stop_at = time.time() + args.duration if args.duration > 0 else None
    how = f'berhenti otomatis setelah {args.duration:g} s' if stop_at else 'tekan Ctrl+C untuk berhenti'
    print(f'Probe {args.url} tiap {args.interval} s, {how}.')
    try:
        while stop_at is None or time.time() < stop_at:
            t0 = time.time()
            status, body, lb = hit(args.url, args.timeout)
            total += 1
            good = status == 200

            if good:
                ok += 1
                servers[body] += 1
                lbs[lb] += 1
                if down_since is not None:
                    outages.append((down_since, t0))
                    print(f'{ts(t0)}  UP lagi setelah {t0 - down_since:.2f} s')
                    down_since = None
            elif down_since is None:
                down_since = t0
                print(f'{ts(t0)}  DOWN ({body})')

            changed = good and (body, lb) != last_good
            if not args.quiet or changed:
                print(f'{ts(t0)}  {status or "ERR":>3}  {body:<12} via {lb}')
            if good:
                last_good = (body, lb)
            if writer:
                writer.writerow([ts(t0), status, body, lb])

            time.sleep(max(0.0, args.interval - (time.time() - t0)))
    except KeyboardInterrupt:
        pass
    finally:
        end = time.time()
        if down_since is not None:
            outages.append((down_since, end))
        if fh:
            fh.close()

    print('\n=== Ringkasan ===')
    print(f'Total request : {total}')
    print(f'Berhasil      : {ok}')
    print(f'Gagal         : {total - ok}')
    if servers:
        print('Per web server: ' + ', '.join(f'{k}={v}' for k, v in sorted(servers.items())))
    if lbs:
        print('Per LB        : ' + ', '.join(f'{k}={v}' for k, v in sorted(lbs.items())))
    if outages:
        for i, (start, stop) in enumerate(outages, 1):
            print(f'Gangguan #{i}  : {ts(start)} → {ts(stop)}  ({stop - start:.2f} s)')
        print(f'Total gangguan: {sum(stop - start for start, stop in outages):.2f} s')
    else:
        print('Tidak ada gangguan tercatat.')
    if args.csv:
        print(f'CSV tersimpan : {args.csv}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
