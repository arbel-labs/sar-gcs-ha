#!/usr/bin/env python3
"""Fase 7: jalankan ulang matriks skenario uji di kondisi akhir, lalu tulis tabel hasil.

Dijalankan di ctrl (butuh inventory, SSH key Ansible, dan akses ke VIP):
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py                   # semua skenario, 3 putaran
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --rounds 1 --only web,lb-haproxy
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan         # tulis ulang tabel dari JSON saja
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --amati scaleout  # ukur terus sampai file STOP-scaleout dibuat

Selama tiap percobaan, dua pengukur jalan di ctrl:
    tests/probe.py      baca lewat VIP tiap 0,2 s  → request gagal, detik gangguan baca
    tests/drone_sim.py  3 drone menulis tiap 1 s  → tulis gagal, detik gangguan tulis
Waktu kejadian (web DOWN, VIP pindah, primary baru, anggota ONLINE lagi) dibaca dari /api/status.php lewat VIP,
dengan jam ctrl yang sama dengan kedua pengukur.

Pengaman: sebelum tiap percobaan semua komponen harus sehat; hanya satu node per lapisan yang dimatikan; semua
layanan selalu dinyalakan lagi di akhir (juga kalau skrip error / dihentikan).

Keluaran: docs/hasil/fase7/<skenario>-r<putaran>-{baca,tulis}.csv, docs/hasil/fase7/matriks.json,
dan docs/hasil/fase7-matriks.md.
"""
import argparse
import csv
import json
import re
import signal
import statistics
import subprocess
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import yaml  # ikut terpasang bersama Ansible

ROOT = Path(__file__).resolve().parent.parent          # /vagrant di ctrl
INVENTORY = ROOT / 'ansible' / 'inventory' / 'hosts.ini'
GROUP_VARS = ROOT / 'ansible' / 'inventory' / 'group_vars' / 'all' / 'main.yml'
OUT_DIR = ROOT / 'docs' / 'hasil' / 'fase7'
JSON_PATH = OUT_DIR / 'matriks.json'
SCALEOUT_PATH = OUT_DIR / 'scaleout.json'
MD_PATH = ROOT / 'docs' / 'hasil' / 'fase7-matriks.md'
SSH_KEY = Path.home() / '.ssh' / 'id_ed25519'
CONTROL_DIR = Path('/tmp/matriks-ssh')

PRE = 5    # detik pengukur jalan sebelum aksi (garis dasar)
HOLD = 5   # detik keadaan "rusak" dipertahankan setelah sistem pulih sendiri
POST = 5   # detik pengukur tetap jalan setelah semua kembali normal


def log(msg):
    print(f'{datetime.now():%H:%M:%S}  {msg}', flush=True)


# ---------------------------------------------------------------- inventory

def read_inventory():
    """Baca hosts.ini (grup + ansible_host) dan VIP dari group_vars. Vault sengaja tidak dibuka."""
    groups, hosts, cur = {}, {}, None
    for line in INVENTORY.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith(('#', ';')):
            continue
        m = re.match(r'^\[([^\]:]+)\]$', line)
        if m:
            cur = m.group(1)
            groups.setdefault(cur, [])
            continue
        parts = line.split()
        name, kv = parts[0], dict(p.split('=', 1) for p in parts[1:] if '=' in p)
        if cur:
            groups[cur].append(name)
        if 'ansible_host' in kv:
            hosts.setdefault(name, {}).update(kv)
    vip = yaml.safe_load(GROUP_VARS.read_text(encoding='utf-8'))['vip_address']
    lbs = sorted(groups['loadbalancers'], key=lambda h: -int(hosts[h].get('keepalived_priority', 0)))
    ip = {h: hosts[h]['ansible_host'] for h in hosts}
    return {'vip': vip, 'ip': ip, 'lbs': lbs, 'webs': groups['webservers'], 'dbs': groups['dbservers']}


# ---------------------------------------------------------------- aksi lewat SSH

def ssh_args(ip):
    return ['ssh', '-i', str(SSH_KEY), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no',
            '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'ConnectTimeout=5',
            '-o', 'ControlMaster=auto', '-o', 'ControlPersist=600', '-o', f'ControlPath={CONTROL_DIR}/%C',
            f'vagrant@{ip}']


def systemctl(ip, verb, unit, wait=True):
    cmd = ssh_args(ip) + ['sudo', '-n', 'systemctl', verb, unit]
    if wait:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=240, check=False)
    return subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def warm_ssh(inv):
    CONTROL_DIR.mkdir(mode=0o700, exist_ok=True)
    for h in inv['lbs'] + inv['webs'] + inv['dbs']:
        subprocess.run(ssh_args(inv['ip'][h]) + ['true'], timeout=30, check=True)


def restore_all(inv):
    """Nyalakan semua layanan yang mungkin dimatikan matriks (no-op kalau sudah jalan)."""
    procs = [systemctl(inv['ip'][h], 'start', u, wait=False)
             for h in inv['lbs'] for u in ('haproxy', 'keepalived')]
    procs += [systemctl(inv['ip'][h], 'start', 'apache2', wait=False) for h in inv['webs']]
    procs += [systemctl(inv['ip'][h], 'start', 'mysql', wait=False) for h in inv['dbs']]
    for p in procs:
        p.wait(timeout=240)


# ---------------------------------------------------------------- status lewat VIP

def status(inv):
    try:
        with urllib.request.urlopen(f"http://{inv['vip']}/api/status.php", timeout=1.5) as r:
            return json.load(r)
    except Exception:  # VIP sedang pindah, LB mati, dsb.
        return None


def fresh_status(inv, tries=10):
    for _ in range(tries):
        s = status(inv)
        if s and s['db'].get('ok'):
            return s
        time.sleep(0.5)
    raise RuntimeError('status.php tidak bisa dibaca lewat VIP')


def member(s, name):
    return next((m for m in s['db'].get('members') or [] if m['name'] == name), {})


def healthy(s, inv):
    if not s or s.get('via_lb') != inv['lbs'][0]:
        return False
    for lb in s['lbs']:
        if not lb.get('haproxy') or set(lb['backends']) != set(inv['webs']):
            return False
        if any(v != 'UP' for v in lb['backends'].values()):
            return False
    db = s['db']
    members = db.get('members') or []
    return bool(db.get('ok') and db.get('primary') and len(members) == len(inv['dbs'])
                and all(m['state'] == 'ONLINE' for m in members))


def watch(inv, conds, timeout, what):
    """Pantau status sampai semua kondisi terpenuhi. Kembalikan {nama: waktu pertama terpenuhi, ...}."""
    seen, last = {}, None
    end = time.time() + timeout
    while time.time() < end:
        s = status(inv)
        now = time.time()
        if s:
            last = s
            for name, fn in conds.items():
                if name not in seen:
                    try:
                        if fn(s):
                            seen[name] = now
                    except (KeyError, TypeError):
                        pass
        if len(seen) == len(conds):
            return seen, last
        time.sleep(0.3)
    raise TimeoutError(f'{what}: belum terpenuhi setelah {timeout} s ({sorted(set(conds) - set(seen))})')


def wait_healthy(inv, timeout=240):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if healthy(status(inv), inv):
            return
        time.sleep(1)
    raise TimeoutError('lab tidak sehat (VIP di LB utama, semua web UP, semua DB ONLINE) setelah 240 s')


# ---------------------------------------------------------------- pengukur

class Pengukur:
    def __init__(self, inv, label):
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        self.baca = OUT_DIR / f'{label}-baca.csv'
        self.tulis = OUT_DIR / f'{label}-tulis.csv'
        vip = inv['vip']
        self.procs = [
            subprocess.Popen([sys.executable, str(ROOT / 'tests' / 'probe.py'), '--quiet',
                              '--url', f'http://{vip}/whoami.php', '--csv', str(self.baca)],
                             stdout=subprocess.DEVNULL),
            subprocess.Popen([sys.executable, str(ROOT / 'tests' / 'drone_sim.py'),
                              '--url', f'http://{vip}/api/telemetry.php', '--csv', str(self.tulis)],
                             stdout=subprocess.DEVNULL),
        ]

    def stop(self):
        for p in self.procs:
            if p.poll() is None:
                p.send_signal(signal.SIGINT)
        for p in self.procs:
            try:
                p.wait(timeout=15)
            except subprocess.TimeoutExpired:
                p.kill()


def tod(t):
    """Detik sejak tengah malam (jam lokal), satuan yang sama dengan kolom waktu CSV."""
    d = datetime.fromtimestamp(t)
    return d.hour * 3600 + d.minute * 60 + d.second + d.microsecond / 1e6


def parse_tod(text, ref):
    h, m, s = text.split(':')
    v = int(h) * 3600 + int(m) * 60 + float(s)
    return v + 86400 if v < ref - 43200 else v  # lewat tengah malam


def outages(events):
    """Jendela gangguan seperti probe.py: dari gagal pertama sampai sukses berikutnya."""
    res, down = [], None
    for t, ok in events:
        if not ok and down is None:
            down = t
        elif ok and down is not None:
            res.append((down, t))
            down = None
    if down is not None and events:
        res.append((down, events[-1][0]))
    return res


def summarize(rows, t_split, events=None):
    """rows: [(waktu_tod, ok, info)]. Bagi menjadi fase 'gagal' (sebelum pemulihan) dan 'pulih'.
    events: deret (waktu, ok) untuk jendela gangguan; default = rows (untuk tulis: per putaran drone)."""
    split = tod(t_split) if t_split else float('inf')
    events = events if events is not None else [(t, ok) for t, ok, _ in rows]
    out = {}
    for phase, keep in (('gagal', lambda t: t < split), ('pulih', lambda t: t >= split)):
        sub = [r for r in rows if keep(r[0])]
        win = [(a, b) for a, b in outages(events) if keep(a)]
        out[phase] = {'total': len(sub), 'gagal': sum(1 for r in sub if not r[1]),
                      'gangguan_s': round(sum(b - a for a, b in win), 2)}
    return out


def read_baca(path, ref):
    with open(path, newline='', encoding='utf-8') as fh:
        return [(parse_tod(r['waktu'], ref), r['status'] == '200', (r['server'], r['lb']))
                for r in csv.DictReader(fh)]


def read_tulis(path, ref):
    rows, rounds = [], {}
    with open(path, newline='', encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            t = parse_tod(r['waktu'], ref)
            ok = r['status'] == '201' and not r['error']
            rows.append((t, ok, (r['web'], r['db_node'])))
            rounds.setdefault(t, []).append(ok)
    return rows, [(t, all(v)) for t, v in sorted(rounds.items())]


# ---------------------------------------------------------------- skenario

def sk_normal(inv, args):
    time.sleep(args.normal)
    return {'aksi': f'tanpa gangguan, {args.normal} s', 't_aksi': None, 't_pulih': None, 'waktu': {}}


def sk_web(inv, args):
    web = inv['webs'][1] if len(inv['webs']) > 1 else inv['webs'][0]
    ip = inv['ip'][web]
    t_a = time.time()
    systemctl(ip, 'stop', 'apache2')
    seen, _ = watch(inv, {'down': lambda s: all(lb['backends'][web].split()[0] == 'DOWN'
                                                 for lb in s['lbs'] if lb.get('haproxy'))}, 60, f'{web} DOWN')
    time.sleep(HOLD)
    t_r = time.time()
    systemctl(ip, 'start', 'apache2')
    back, _ = watch(inv, {'up': lambda s: all(lb['backends'][web] == 'UP' for lb in s['lbs'])}, 60, f'{web} UP')
    return {'aksi': f'systemctl stop apache2 di {web}', 'target': web, 't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'web_down_s': seen['down'] - t_a, 'web_up_s': back['up'] - t_r}}


def sk_lb(unit):
    def run(inv, args):
        holder, other = inv['lbs'][0], inv['lbs'][1]
        ip = inv['ip'][holder]
        t_a = time.time()
        systemctl(ip, 'stop', unit)
        seen, _ = watch(inv, {'vip': lambda s: s.get('via_lb') == other}, 60, f'VIP pindah ke {other}')
        time.sleep(HOLD)
        t_r = time.time()
        systemctl(ip, 'start', unit)
        back, _ = watch(inv, {'vip': lambda s: s.get('via_lb') == holder
                              and all(lb.get('haproxy') for lb in s['lbs'])}, 60, f'VIP kembali ke {holder}')
        return {'aksi': f'systemctl stop {unit} di {holder}', 'target': holder, 't_aksi': t_a, 't_pulih': t_r,
                'waktu': {'vip_pindah_s': seen['vip'] - t_a, 'vip_kembali_s': back['vip'] - t_r}}
    return run


def sk_db(inv, args):
    s = fresh_status(inv)
    old = s['db']['primary']
    ip = inv['ip'][old]
    t_a = time.time()
    stopping = systemctl(ip, 'stop', 'mysql', wait=False)
    seen, s2 = watch(inv, {'primary': lambda s: s['db'].get('ok') and s['db'].get('primary') not in (None, old)},
                     90, 'primary baru')
    new = s2['db']['primary']
    stopping.wait(timeout=240)
    t_stopped = time.time()
    time.sleep(3)
    t_r = time.time()
    systemctl(ip, 'start', 'mysql')
    back, _ = watch(inv, {'online': lambda s: member(s, old).get('state') == 'ONLINE'}, 240, f'{old} ONLINE')
    return {'aksi': f'systemctl stop mysql di {old} (primary)', 'target': old, 'primary_baru': new,
            't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'primary_baru_s': seen['primary'] - t_a, 'shutdown_s': t_stopped - t_a,
                      'rejoin_s': back['online'] - t_r}}


def sk_gabungan(inv, args):
    holder, other = inv['lbs'][0], inv['lbs'][1]
    s = fresh_status(inv)
    old = s['db']['primary']
    t_a = time.time()
    procs = [systemctl(inv['ip'][holder], 'stop', 'keepalived', wait=False),
             systemctl(inv['ip'][old], 'stop', 'mysql', wait=False)]
    seen, s2 = watch(inv, {
        'vip': lambda s: s.get('via_lb') == other,
        'primary': lambda s: s['db'].get('ok') and s['db'].get('primary') not in (None, old),
    }, 90, 'VIP pindah + primary baru')
    new = s2['db']['primary']
    for p in procs:
        p.wait(timeout=240)
    t_stopped = time.time()
    time.sleep(3)
    t_r = time.time()
    for p in [systemctl(inv['ip'][holder], 'start', 'keepalived', wait=False),
              systemctl(inv['ip'][old], 'start', 'mysql', wait=False)]:
        p.wait(timeout=240)
    back, _ = watch(inv, {
        'vip': lambda s: s.get('via_lb') == holder,
        'online': lambda s: member(s, old).get('state') == 'ONLINE',
    }, 240, 'VIP kembali + DB ONLINE')
    return {'aksi': f'systemctl stop keepalived di {holder} + stop mysql di {old} (primary), bersamaan',
            'target': f'{holder}+{old}', 'primary_baru': new, 't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'vip_pindah_s': seen['vip'] - t_a, 'primary_baru_s': seen['primary'] - t_a,
                      'shutdown_s': t_stopped - t_a, 'vip_kembali_s': back['vip'] - t_r,
                      'rejoin_s': back['online'] - t_r}}


SKENARIO = {
    'normal': sk_normal,
    'web': sk_web,
    'lb-keepalived': sk_lb('keepalived'),
    'lb-haproxy': sk_lb('haproxy'),
    'db-primary': sk_db,
    'gabungan': sk_gabungan,
}
BERULANG = ['web', 'lb-keepalived', 'lb-haproxy', 'db-primary', 'gabungan']


def load_json():
    return json.loads(JSON_PATH.read_text(encoding='utf-8')) if JSON_PATH.exists() else {}


def save_json(data):
    JSON_PATH.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')


def run_trial(inv, args, name, rnd):
    label = f'{name}-r{rnd}'
    log(f'== {label}: menunggu lab sehat')
    wait_healthy(inv)
    m = Pengukur(inv, label)
    t_start = time.time()
    try:
        time.sleep(PRE)
        res = SKENARIO[name](inv, args)
        time.sleep(POST)
    finally:
        m.stop()
    ref = tod(t_start)
    baca = read_baca(m.baca, ref)
    tulis_rows, tulis_rounds = read_tulis(m.tulis, ref)
    hasil = {
        'skenario': name, 'putaran': rnd, 'mulai': datetime.fromtimestamp(t_start).isoformat(timespec='seconds'),
        'aksi': res['aksi'], 'target': res.get('target'), 'primary_baru': res.get('primary_baru'),
        'waktu': {k: round(v, 2) for k, v in res['waktu'].items()},
        'baca': summarize(baca, res.get('t_pulih')),
        'tulis': summarize(tulis_rows, res.get('t_pulih'), tulis_rounds),
        'per_web': {}, 'per_lb': {}, 'per_db': {},
        'csv': [m.baca.name, m.tulis.name],
    }
    for t, ok, (server, lb) in baca:
        if ok:
            hasil['per_web'][server] = hasil['per_web'].get(server, 0) + 1
            hasil['per_lb'][lb] = hasil['per_lb'].get(lb, 0) + 1
    for t, ok, (web, node) in tulis_rows:
        if ok:
            hasil['per_db'][node] = hasil['per_db'].get(node, 0) + 1
    b, w = hasil['baca'], hasil['tulis']
    log(f"   {res['aksi']}: waktu {hasil['waktu']} | baca gagal {b['gagal']['gagal']}/{b['gagal']['total']} "
        f"({b['gagal']['gangguan_s']} s) | tulis gagal {w['gagal']['gagal']}/{w['gagal']['total']}")
    return label, hasil


# ---------------------------------------------------------------- laporan

def fmt(v, d=2):
    return '–' if v is None else f'{v:.{d}f}'.replace('.', ',')


def agg(values, d=2):
    values = [v for v in values if v is not None]
    if not values:
        return '–'
    if len(values) == 1:
        return fmt(values[0], d)
    return f'{fmt(statistics.mean(values), d)} ({fmt(min(values), d)}–{fmt(max(values), d)})'


def write_report(data):
    trials = sorted(data.values(), key=lambda r: (r['mulai']))
    by = {}
    for r in trials:
        by.setdefault(r['skenario'], []).append(r)
    scale = json.loads(SCALEOUT_PATH.read_text(encoding='utf-8')) if SCALEOUT_PATH.exists() else {}
    n_rounds = max((len(v) for k, v in by.items() if k != 'normal'), default=0)

    def col(name, path):
        out = []
        for r in by.get(name, []):
            v = r
            for p in path:
                v = v.get(p) if isinstance(v, dict) else None
            out.append(v)
        return out

    def read_row(name, phase):
        g = col(name, ['baca', phase, 'gagal'])
        tot = col(name, ['baca', phase, 'total'])
        s = col(name, ['baca', phase, 'gangguan_s'])
        if not g:
            return '–', '–'
        return f"{sum(g)} / {sum(tot)}", agg(s)

    def write_row(name, phase):
        g = col(name, ['tulis', phase, 'gagal'])
        tot = col(name, ['tulis', phase, 'total'])
        if not g:
            return '–'
        return f"{sum(g)} / {sum(tot)}"

    rows = []

    def add(no, judul, harapan, name, phase, waktu, hasil_fn):
        """waktu: daftar (label, kunci di r['waktu'])."""
        if name not in by:
            rows.append(f'| {no} | {judul} | {harapan} | belum diukur | – | – | – | – |')
            return
        rg, rs = read_row(name, phase)
        w = ' · '.join(f"{label} {agg(col(name, ['waktu', key]))}" for label, key in waktu) or '–'
        rows.append(f"| {no} | {judul} | {harapan} | {hasil_fn(by[name])} | {rg} | {rs} | {write_row(name, phase)} | "
                    f"{w} |")

    lb_main, lb_backup = 'lb1', 'lb2'
    if by.get('lb-keepalived'):
        lb_main = by['lb-keepalived'][0]['target']

    def dist(rs):
        r = rs[-1]
        return 'round robin ' + ' / '.join(f'{k}={v}' for k, v in sorted(r['per_web'].items()))

    def primaries(rs):
        return ', '.join(f"{r['target']}→{r['primary_baru']}" for r in rs)

    add(1, 'Normal', 'round robin 3 web', 'normal', 'gagal', [], dist)
    add(2, 'web2 mati', 'tetap 200, web2 DOWN', 'web', 'gagal',
        [('DOWN di HAProxy', 'web_down_s'), ('UP lagi setelah start', 'web_up_s')],
        lambda rs: f'web2 DOWN di kedua LB, layanan tetap jalan ({len(rs)}/{len(rs)})')
    add(3, 'Keepalived lb1 mati', 'VIP pindah ke lb2', 'lb-keepalived', 'gagal', [('VIP pindah', 'vip_pindah_s')],
        lambda rs: f'VIP pindah ke {lb_backup} ({len(rs)}/{len(rs)})')
    add(4, 'HAProxy lb1 mati', 'VIP pindah ke lb2', 'lb-haproxy', 'gagal', [('VIP pindah', 'vip_pindah_s')],
        lambda rs: f'VIP pindah ke {lb_backup} ({len(rs)}/{len(rs)})')
    add('5a', 'lb1 pulih (Keepalived)', 'VIP kembali ke lb1', 'lb-keepalived', 'pulih',
        [('VIP kembali', 'vip_kembali_s')], lambda rs: f'VIP kembali ke {lb_main} ({len(rs)}/{len(rs)})')
    add('5b', 'lb1 pulih (HAProxy)', 'VIP kembali ke lb1', 'lb-haproxy', 'pulih',
        [('VIP kembali', 'vip_kembali_s')], lambda rs: f'VIP kembali ke {lb_main} ({len(rs)}/{len(rs)})')
    add(6, 'Primary DB mati', 'primary baru, tulis lanjut', 'db-primary', 'gagal',
        [('primary baru', 'primary_baru_s'), ('mysqld selesai berhenti', 'shutdown_s')],
        lambda rs: 'primary baru: ' + primaries(rs))
    add(7, 'DB lama pulih', 'rejoin sebagai secondary', 'db-primary', 'pulih', [('ONLINE lagi', 'rejoin_s')],
        lambda rs: f'rejoin sebagai SECONDARY ({len(rs)}/{len(rs)})')
    for no, key, judul, harapan in ((8, 'web4', 'Tambah web4', 'masuk backend 2 LB'),
                                    (9, 'db4', 'Tambah db4', '4 ONLINE, data sinkron')):
        sc = scale.get(key)
        if sc:
            rows.append(f"| {no} | {judul} | {harapan} | {sc['hasil']} | {sc.get('baca_gagal', '–')} | "
                        f"{fmt(sc.get('gangguan_s'))} | {sc.get('tulis_gagal', '–')} | "
                        f"vagrant up {fmt(sc['vagrant_up_s'], 0)} + site.yml {fmt(sc['site_yml_s'], 0)} |")
        else:
            rows.append(f'| {no} | {judul} | {harapan} | belum diukur | – | – | – | – |')
    add(10, 'lb1 + primary DB mati bersamaan', 'layanan tetap jalan', 'gabungan', 'gagal',
        [('VIP pindah', 'vip_pindah_s'), ('ONLINE lagi', 'rejoin_s')],
        lambda rs: f'VIP pindah ke {lb_backup} + primary baru ({primaries(rs)}), layanan tetap jalan')

    detail = []
    for r in trials:
        w = ', '.join(f"{k} {fmt(v)}" for k, v in r['waktu'].items()) or '–'
        b, t = r['baca'], r['tulis']
        detail.append(f"| {r['skenario']} | {r['putaran']} | {r['mulai'][11:]} | {r['aksi']} | {w} | "
                      f"{b['gagal']['gagal']}/{b['gagal']['total']} ({fmt(b['gagal']['gangguan_s'])} s) | "
                      f"{b['pulih']['gagal']}/{b['pulih']['total']} ({fmt(b['pulih']['gangguan_s'])} s) | "
                      f"{t['gagal']['gagal']}/{t['gagal']['total']} | {t['pulih']['gagal']}/{t['pulih']['total']} |")

    tanggal = trials[0]['mulai'][:10] if trials else datetime.now().date().isoformat()
    md = f"""# Fase 7 — Matriks skenario di kondisi akhir

> Dibuat otomatis oleh `tests/matriks.py` (dijalankan di ctrl). Jangan diedit tangan: jalankan
> `./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan`. Data mentah: `fase7/matriks.json`, CSV per
> percobaan di `fase7/`.

Tanggal {tanggal}. Skenario gangguan diulang {n_rounds}× (angka = rata-rata (min–maks); kolom "gagal" = jumlah
dari semua putaran). Selama tiap percobaan, dari ctrl:

- **baca**: `tests/probe.py`, GET `/whoami.php` lewat VIP tiap 0,2 s (timeout 1 s). Halaman ini tidak menyentuh
  database, jadi "baca" mengukur jalur client → VIP → HAProxy → web;
- **tulis**: `tests/drone_sim.py`, 3 drone POST telemetry lewat VIP tiap 1 s (timeout 2 s). Mengukur jalur penuh
  sampai primary database (web → MySQL Router → primary);
- **waktu kejadian**: `/api/status.php` lewat VIP dipantau tiap ±0,3 s (LB pemegang VIP, status backend HAProxy,
  primary, anggota cluster). Semua memakai jam ctrl yang sama.

"Detik gangguan" = jumlah jendela dari request gagal pertama sampai request berhasil berikutnya (definisi yang
sama dengan `probe.py`). Baris "pulih" (5a, 5b, 7) dihitung sejak perintah `systemctl start`.

## Matriks

| # | Skenario | Harapan | Hasil | Baca gagal | Detik gangguan baca | Tulis gagal | Waktu (s) |
|---|---|---|---|---|---|---|---|
""" + '\n'.join(rows) + """

### Cara membaca

- **1 request baca gagal ≈ 1,00 s gangguan.** Probe menunggu jawaban maksimal 1 s (timeout); satu request yang
  gagal membuat jendela gangguan ±1 s sampai request berikutnya berhasil. Gangguan sebenarnya ≤ 1 s.
- **HAProxy lb1 mati (4) lebih lama daripada Keepalived lb1 mati (3).** Keepalived yang dihentikan dengan
  `systemctl stop` sempat mengirim advert VRRP berprioritas 0 ("saya mundur"), jadi lb2 langsung mengambil VIP
  (±1 s). Kalau VM lb1 mati mendadak (listrik/kernel), pesan itu tidak terkirim dan lb2 baru mengambil alih setelah
  3 advert hilang (3 × `advert_int 1` + skew ≈ 3,6 s; tidak diuji di matriks). Kalau hanya HAProxy yang mati,
  Keepalived lb1 masih hidup dan tetap mengirim advert, jadi ada dua tahap: (1) skrip pemeriksa (`interval 2`,
  `fall 2`) butuh 2 kali gagal berturut-turut sebelum prioritas lb1 turun 150 → 90 (2–4 s); (2) lb2 mengabaikan
  advert berprioritas 90 itu dan baru menjadi MASTER ±3,6 s (3 × `advert_int` + skew) setelah advert berprioritas
  150 terakhir. Journal lb2:
  "received lower priority (90) advert from 192.168.10.11 - discarding" tiga kali, lalu "Entering MASTER STATE".
  Selama ±5,6 s itu VIP masih di lb1 yang HAProxy-nya mati, sehingga request ditolak.
- **Tulis gagal saat primary mati (6, 10)**: request yang sampai di primary lama pada detik yang sama ia berhenti.
  Ada tiga bentuk di CSV: koneksi diputus ("MySQL server has gone away"), commit ditolak karena node sudah keluar
  dari grup ("Error on observer ... before_commit"), dan timeout 2 s di sisi drone. Yang timeout adalah transaksi
  yang sedang menunggu sertifikasi saat node keluar dari grup: di server ia tertahan ±50 s lalu di-rollback (log
  error primary lama: "some transactions were unable to be certified and will now rollback"). Itulah sebabnya
  "mysqld selesai berhenti" ±60 s. Grup sendiri sudah memilih primary baru ±0,6 s setelah perintah stop, dan
  tulisan berikutnya langsung ke primary baru. Transaksi yang gagal tidak tersimpan setengah (di-rollback); drone
  sungguhan cukup mengirim ulang.
- **Skenario 10**: status cluster dibaca lewat VIP, jadi selama VIP berpindah status tidak terbaca. Waktu primary
  baru di skenario ini tidak bisa diukur terpisah (pada skenario 6 sendiri: ±0,65 s).

## Semua percobaan

| Skenario | Putaran | Mulai | Aksi | Waktu kejadian (s) | Baca gagal saat rusak | Baca gagal saat pulih | Tulis gagal saat rusak | Tulis gagal saat pulih |
|---|---|---|---|---|---|---|---|---|
""" + '\n'.join(detail) + '\n'
    if scale.get('catatan'):
        md += '\n## Catatan scale-out (8, 9)\n\n' + scale['catatan'] + '\n'
    MD_PATH.write_text(md, encoding='utf-8')
    log(f'Tabel ditulis: {MD_PATH.relative_to(ROOT)}')


# ---------------------------------------------------------------- amati (scale-out dari Windows)

def amati(inv, label):
    stop_file = OUT_DIR / f'STOP-{label}'
    stop_file.unlink(missing_ok=True)
    m = Pengukur(inv, label)
    t_start = time.time()
    log(f'Mengukur {label}. Buat file docs/hasil/fase7/STOP-{label} untuk berhenti.')
    try:
        while not stop_file.exists():
            time.sleep(1)
    finally:
        m.stop()
        stop_file.unlink(missing_ok=True)
    ref = tod(t_start)
    baca = read_baca(m.baca, ref)
    tulis_rows, tulis_rounds = read_tulis(m.tulis, ref)
    b = summarize(baca, None)['gagal']
    w = summarize(tulis_rows, None, tulis_rounds)['gagal']
    log(f"{label}: {round(time.time() - t_start)} s, baca gagal {b['gagal']}/{b['total']} ({b['gangguan_s']} s), "
        f"tulis gagal {w['gagal']}/{w['total']}")
    print(json.dumps({'baca': b, 'tulis': w}))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--rounds', type=int, default=3, help='putaran tiap skenario gangguan (default 3)')
    ap.add_argument('--only', help='skenario dipisah koma: ' + ','.join(SKENARIO))
    ap.add_argument('--normal', type=int, default=60, help='lama skenario normal, detik (default 60)')
    ap.add_argument('--laporan', action='store_true', help='hanya tulis ulang tabel dari matriks.json')
    ap.add_argument('--amati', metavar='LABEL', help='ukur baca/tulis sampai file STOP-LABEL dibuat')
    args = ap.parse_args()

    # Sesi SSH ke ctrl putus (SIGHUP) / kill biasa: perlakukan seperti Ctrl+C supaya layanan tetap dipulihkan.
    def interrupted(signum, _frame):
        raise KeyboardInterrupt(signal.Signals(signum).name)
    signal.signal(signal.SIGHUP, interrupted)
    signal.signal(signal.SIGTERM, interrupted)

    inv = read_inventory()
    if args.laporan:
        write_report(load_json())
        return 0
    if args.amati:
        amati(inv, args.amati)
        return 0

    names = args.only.split(',') if args.only else list(SKENARIO)
    unknown = set(names) - set(SKENARIO)
    if unknown:
        ap.error(f'skenario tidak dikenal: {", ".join(sorted(unknown))}')
    plan = [(n, 1) for n in names if n == 'normal']
    plan += [(n, r) for r in range(1, args.rounds + 1) for n in BERULANG if n in names]

    warm_ssh(inv)
    data = load_json()
    log(f"{len(plan)} percobaan: {', '.join(f'{n}-r{r}' for n, r in plan)}")
    try:
        for name, rnd in plan:
            label, hasil = run_trial(inv, args, name, rnd)
            data[label] = hasil
            save_json(data)
    except BaseException as err:  # termasuk Ctrl+C: tetap pulihkan semua layanan
        log(f'BERHENTI: {type(err).__name__}: {err}')
        raise
    finally:
        log('Memastikan semua layanan menyala lagi ...')
        restore_all(inv)
        write_report(data)
    log('Selesai.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
