#!/usr/bin/env python3
"""Ukur satu skenario edge mesh: dari node A (drone) lewat relay B/C ke gateway D. Keluaran: JSON.

Rute ECMP dan pembatas relay diatur dulu dengan `edge-mesh route ...` / `edge-mesh shape ...`;
alat ini hanya mengukur keadaan yang sedang berlaku:

  1. ping A → D (hanya mesh) dan A → ctrl (ujung ke ujung sampai lab)
  2. TCP banyak flow (iperf3 -P ke server iperf3 di D): throughput total. TCP menyesuaikan laju sendiri
     (seperti upload foto/hasil deteksi: kalau jalur penuh, ia melambat).
  3. UDP beban tetap (pengirim bawaan alat ini): seperti video drone, laju tidak bisa diturunkan.
     Tiap flow punya port asal tetap (41001, 41002, ...), jadi pembagian ECMP bisa diulang dan dicocokkan
     dengan `ip route get`. Tiap paket membawa nomor urut + waktu kirim; pengirim (di A) dan penerima (di D)
     memakai jam VM yang sama, sehingga loss dan delay satu arah bisa dihitung per relay.

Trafik yang benar-benar lewat tiap relay juga dicatat (selisih tx_bytes bat0 di B dan C), begitu juga
beban CPU VM selama uji (memastikan yang diukur kapasitas relay, bukan CPU yang habis).

  mesh-ukur --label ecmp-1-1 --udp-mbit 30
"""
import argparse
import json
import re
import socket
import struct
import subprocess
import sys
import threading
import time

RELAYS = ('B', 'C')
SRC_A = '10.10.10.1'  # alamat A: wajib ikut di `ip route get`, karena alamat asal ikut dihitung dalam hash ECMP
VIA = {'10.10.10.2': 'B', '10.10.10.3': 'C'}
HDR = struct.Struct('!HIQ')  # nomor flow, nomor urut, waktu kirim (ns, jam monotonic VM)
UDP_PORT = 5300
SPORT0 = 41000


def run(cmd, timeout=120):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)


def tx_bytes(node):
    out = run(['ip', '-n', node, '-j', '-s', 'link', 'show', 'dev', 'bat0']).stdout
    return json.loads(out)[0]['stats64']['tx']['bytes']


def counters():
    return {n: tx_bytes(n) for n in RELAYS}


def relay_traffic(before, after):
    mb = {n: round((after[n] - before[n]) / 1e6, 2) for n in RELAYS}
    total = sum(mb.values()) or 1
    return mb, round(100 * mb['B'] / total, 1)


def cpu_ticks():
    with open('/proc/stat') as f:
        v = [int(x) for x in f.readline().split()[1:]]
    return sum(v), v[3] + v[4]  # total, idle + iowait


def cpu_busy(before, after):
    total, idle = after[0] - before[0], after[1] - before[1]
    return round(100 * (1 - idle / total), 1) if total else None


def relay_of(dst, proto, sport, dport):
    out = run(['ip', '-n', 'A', 'route', 'get', dst, 'from', SRC_A, 'ipproto', proto,
               'sport', str(sport), 'dport', str(dport)]).stdout
    via = re.search(r'via (\S+)', out)
    return VIA.get(via.group(1) if via else '', '?')


def ping(dst, count):
    out = run(['ip', 'netns', 'exec', 'A', 'ping', '-q', '-c', str(count), '-i', '0.2', '-W', '1', dst]).stdout
    loss = re.search(r'([\d.]+)% packet loss', out)
    rtt = re.search(r'= ([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+) ms', out)
    res = {'loss_pct': float(loss.group(1)) if loss else 100.0}
    if rtt:
        res.update(zip(('min_ms', 'avg_ms', 'max_ms', 'mdev_ms'), (float(x) for x in rtt.groups())))
    return res


def tcp(target, streams, dur):
    before, cpu0 = counters(), cpu_ticks()
    proc = run(['ip', 'netns', 'exec', 'A', 'iperf3', '-c', target, '-P', str(streams), '-t', str(dur), '-J'],
               timeout=dur + 60)
    cpu1 = cpu_ticks()
    mb, share = relay_traffic(before, counters())
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError:
        sys.exit(f'iperf3 gagal: {proc.stderr.strip() or proc.stdout[:300]}')
    if data.get('error'):
        sys.exit(f"iperf3 gagal: {data['error']}")
    end = data['end']
    flows = {n: 0 for n in RELAYS}
    for c in data['start']['connected']:
        r = relay_of(target, 'tcp', c['local_port'], c['remote_port'])
        flows[r] = flows.get(r, 0) + 1
    return {
        'streams': streams,
        'mbps': round(end['sum_received']['bits_per_second'] / 1e6, 2),
        'seconds': round(end['sum_sent']['seconds'], 1),
        'retransmits': end['sum_sent'].get('retransmits'),
        'flows': flows,
        'relay_mb': mb,
        'share_b_pct': share,
        'cpu_busy_pct': cpu_busy(cpu0, cpu1),
    }


# ---------- UDP: pengirim (jalan di namespace A) ----------

def send_udp(a):
    """Mode --kirim: dipanggil lewat `ip netns exec A`. Mencetak jumlah paket terkirim per flow."""
    per_flow = a.mbit * 1e6 / 8 / (a.size + 28) / a.flows  # paket/detik per flow (28 = header IP + UDP)
    socks = []
    for i in range(a.flows):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(('', SPORT0 + 1 + i))
        s.connect((a.to, UDP_PORT))
        socks.append(s)
    pad = b'\0' * (a.size - HDR.size)
    sent = [0] * a.flows
    start = time.monotonic()
    tick = start
    while True:
        now = time.monotonic()
        if now - start >= a.dur:
            break
        due = int((now - start) * per_flow) + 1
        for i, s in enumerate(socks):
            while sent[i] < due:
                try:
                    s.send(HDR.pack(i, sent[i], time.monotonic_ns()) + pad)
                except OSError:
                    pass  # antrean penuh di pengirim: tetap dihitung terkirim (= hilang)
                sent[i] += 1
        tick += 0.005  # kirim per jatah 5 ms, sisanya tidur (tidak memutar CPU)
        time.sleep(max(0.0, tick - time.monotonic()))
    print(json.dumps({'sent': sent, 'seconds': round(time.monotonic() - start, 3)}))


# ---------- UDP: penerima (jalan di D, namespace utama) + rekap ----------

def percentile(values, p):
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, int(p / 100 * len(values)))]


def udp(target, flows, mbit, dur, size):
    rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 << 20)
    rx.bind((target, UDP_PORT))
    rx.settimeout(0.2)
    got = [0] * flows
    delays = [[] for _ in range(flows)]
    stop = threading.Event()

    def receive():
        while not stop.is_set():
            try:
                data = rx.recv(4096)
            except socket.timeout:
                continue
            now = time.monotonic_ns()
            f, _seq, t = HDR.unpack_from(data)
            if f < flows:
                got[f] += 1
                delays[f].append((now - t) / 1e6)

    th = threading.Thread(target=receive, daemon=True)
    th.start()
    before, cpu0 = counters(), cpu_ticks()
    proc = run(['ip', 'netns', 'exec', 'A', sys.executable, __file__, '--kirim', '--to', target,
                '--flows', str(flows), '--mbit', str(mbit), '--dur', str(dur), '--size', str(size)],
               timeout=dur + 60)
    time.sleep(1.0)  # tunggu paket yang masih antre di relay
    stop.set()
    th.join()
    rx.close()
    cpu1 = cpu_ticks()
    mb, share = relay_traffic(before, counters())
    try:
        sender = json.loads(proc.stdout)
    except json.JSONDecodeError:
        sys.exit(f'pengirim UDP gagal: {proc.stderr.strip()[:300]}')
    secs = sender['seconds']
    bits = (size + 28) * 8

    def summary(idx):
        sent = sum(sender['sent'][i] for i in idx)
        recv = sum(got[i] for i in idx)
        d = [x for i in idx for x in delays[i]]
        return {
            'flows': len(idx),
            'offered_mbit': round(sent * bits / secs / 1e6, 2),
            'recv_mbit': round(recv * bits / secs / 1e6, 2),
            'loss_pct': round(100 * (sent - recv) / sent, 2) if sent else 0.0,
            'delay_avg_ms': round(sum(d) / len(d), 2) if d else None,
            'delay_p95_ms': round(percentile(d, 95), 2) if d else None,
        }

    path = [relay_of(target, 'udp', SPORT0 + 1 + i, UDP_PORT) for i in range(flows)]
    per_relay = {n: summary([i for i in range(flows) if path[i] == n]) for n in RELAYS}
    res = summary(list(range(flows)))
    res.update({
        'seconds': secs,
        'per_relay': per_relay,
        'relay_mb': mb,
        'share_b_pct': share,
        'cpu_busy_pct': cpu_busy(cpu0, cpu1),
    })
    return res


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--label', help='nama skenario (wajib untuk pengukuran)')
    ap.add_argument('--target', default='192.168.10.50', help='alamat lab gateway D: server iperf3 + penerima UDP')
    ap.add_argument('--gcs', default='192.168.10.40', help='ctrl, untuk ping ujung ke ujung')
    ap.add_argument('--dur', type=int, default=15, help='detik per uji TCP / UDP (default 15)')
    ap.add_argument('--tcp-streams', type=int, default=16)
    ap.add_argument('--udp-flows', type=int, default=32)
    ap.add_argument('--udp-mbit', type=float, default=30, help='beban UDP total, Mbit/s (default 30)')
    ap.add_argument('--size', type=int, default=1200, help='ukuran data UDP per paket, byte')
    ap.add_argument('--pings', type=int, default=30)
    # mode internal pengirim UDP
    ap.add_argument('--kirim', action='store_true', help=argparse.SUPPRESS)
    ap.add_argument('--to', help=argparse.SUPPRESS)
    ap.add_argument('--flows', type=int, help=argparse.SUPPRESS)
    ap.add_argument('--mbit', type=float, help=argparse.SUPPRESS)
    a = ap.parse_args()

    if a.kirim:
        send_udp(a)
        return
    if not a.label:
        ap.error('--label wajib')

    route = ' '.join(run(['ip', '-n', 'A', 'route', 'show', 'match', a.target]).stdout.split())
    shape = {n: run(['tc', '-n', n, 'qdisc', 'show', 'dev', 'bat0']).stdout for n in RELAYS}
    rate = {n: (re.search(r'rate (\S+)', s).group(1) if 'rate' in s else 'tanpa batas') for n, s in shape.items()}

    result = {
        'label': a.label,
        'route': route,
        'rate': rate,
        'ping_mesh': ping(a.target, a.pings),
        'ping_gcs': ping(a.gcs, a.pings),
        'tcp': tcp(a.target, a.tcp_streams, a.dur),
        'udp': udp(a.target, a.udp_flows, a.udp_mbit, a.dur, a.size),
    }
    print(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
