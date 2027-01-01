#!/usr/bin/env python3
"""Matriks skenario uji: rusak satu komponen, ukur akibatnya bagi client, pulihkan, ulangi, lalu tulis tabelnya.

Dijalankan di ctrl (butuh inventory, SSH key Ansible, dan akses ke VIP):
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py                   # semua skenario, 3 putaran (±35 menit)
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --rounds 1 --only web,lb-haproxy
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --folder fase9    # simpan sebagai hasil Fase 9
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --laporan         # tulis ulang tabel dari JSON saja
    ./scripts/ctrl.sh python3 /vagrant/tests/matriks.py --amati scaleout  # ukur terus sampai file STOP-scaleout dibuat

Skenario lb-listrik (VM lb1 mati mendadak) butuh laptop, karena hanya laptop yang bisa mencabut "listrik" VM:
    ./tests/lb_mati_listrik.sh                                            # dari Git Bash di laptop

Selama tiap percobaan, dua pengukur jalan di ctrl:
    tests/probe.py      baca lewat VIP tiap 0,2 s  → request gagal, detik gangguan baca
    tests/drone_sim.py  3 drone menulis tiap 1 s   → percobaan tulis gagal, detik gangguan tulis
Setelah tiap percobaan, nomor (msg_id) semua laporan yang dibuat drone dicocokkan dengan isi tabel di ketiga node DB:
yang tidak ada = hilang, baris lebih = ganda. Kalau ada yang hilang atau ganda, skrip berakhir dengan kode 1.
Waktu kejadian yang dilihat client (VIP pindah, web DOWN, primary baru) dibaca dari /api/status.php lewat VIP. Waktu
persis perpindahan VRRP dibaca dari journal Keepalived di kedua LB; jam LB mengikuti ctrl (chrony, selisih 1–2 ms).

Pengaman: sebelum tiap percobaan semua komponen harus sehat; hanya satu node per lapisan yang dirusak (kecuali db-quorum,
yang memang menguji ketiga node DB sekaligus); semua gangguan selalu dibatalkan di akhir (juga kalau skrip error /
dihentikan).

Keluaran di docs/hasil/: <folder>/<skenario>-r<putaran>-{baca,tulis}.csv, <folder>/matriks.json, <folder>-matriks.md.
Folder bawaan `uji` tidak ikut git, jadi uji coba tidak menimpa hasil resmi. Tabelnya dibuat matriks_laporan.py.
"""
import argparse
import csv
import json
import os
import random
import re
import shlex
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import yaml  # ikut terpasang bersama Ansible

import klien
import matriks_laporan

ROOT = Path(__file__).resolve().parent.parent          # /vagrant di ctrl
INVENTORY = ROOT / 'ansible' / 'inventory' / 'hosts.ini'
GROUP_VARS = ROOT / 'ansible' / 'inventory' / 'group_vars' / 'all' / 'main.yml'
HASIL = ROOT / 'docs' / 'hasil'
SSH_KEY = Path.home() / '.ssh' / 'id_ed25519'
CONTROL_DIR = Path('/tmp/matriks-ssh')

PRE = 5     # detik pengukur jalan sebelum aksi (garis dasar)
HOLD = 5    # detik keadaan "rusak" dipertahankan setelah sistem pulih sendiri
POST = 5    # detik pengukur tetap jalan setelah semua kembali normal
AMATI = 12  # detik pengamatan untuk proses yang crash lalu dinyalakan lagi otomatis
KUMPUL = 20  # detik laporan dikumpulkan sebelum dihapus (skenario salah-hapus)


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
    umum = yaml.safe_load(GROUP_VARS.read_text(encoding='utf-8'))
    lbs = sorted(groups['loadbalancers'], key=lambda h: -int(hosts[h].get('keepalived_priority', 0)))
    ip = {h: hosts[h]['ansible_host'] for h in hosts}
    return {'vip': umum['vip_address'], 'app_db': umum['app_db_name'], 'app_user': umum['app_db_user'], 'ip': ip, 'lbs': lbs,
            'webs': groups['webservers'], 'dbs': groups['dbservers']}


# ---------------------------------------------------------------- aksi lewat SSH

def ssh_args(ip, *opsi):
    return ['ssh', '-i', str(SSH_KEY), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no',
            '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'ConnectTimeout=5',
            '-o', 'ControlMaster=auto', '-o', 'ControlPersist=600', '-o', f'ControlPath={CONTROL_DIR}/%C',
            *opsi, f'vagrant@{ip}']


def di_node(ip, skrip, wait=True, stdout=subprocess.DEVNULL):
    """Jalankan potongan shell sebagai root di node. wait=False: kembalikan prosesnya, jangan ditunggu."""
    cmd = ssh_args(ip) + ['sudo', '-n', 'sh', '-c', shlex.quote(skrip)]
    if wait:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=240, check=False)
    return subprocess.Popen(cmd, stdout=stdout, stderr=subprocess.DEVNULL, text=True)


def aksi(ip, skrip):
    """Seperti di_node, tetapi berhenti kalau perintahnya gagal: gangguan yang tidak terjadi = data palsu."""
    r = di_node(ip, f'set -e; {skrip}')
    if r.returncode:
        raise RuntimeError(f'aksi di {ip} gagal (rc {r.returncode}): {skrip} -> {r.stderr.strip()[:300]}')


def systemctl(ip, verb, unit, wait=True):
    return di_node(ip, f'systemctl {verb} {unit}', wait)


def playbook(*argumen):
    """Jalankan playbook di ctrl, sama seperti yang dilakukan orang lewat scripts/ctrl.sh."""
    return subprocess.run(['ansible-playbook', *argumen], cwd=ROOT / 'ansible', capture_output=True, text=True, timeout=900,
                          env={**os.environ, 'ANSIBLE_CONFIG': str(ROOT / 'ansible' / 'ansible.cfg')}, check=False)


def sql(inv, node, perintah):
    """Baris hasil SQL di satu node DB, sebagai root lewat socket lokal (jadi password di vault tidak dibutuhkan)."""
    r = di_node(inv['ip'][node], f"timeout 10 mysql -uroot -NB {inv['app_db']} -e {shlex.quote(perintah)}")
    if r.returncode:
        raise RuntimeError(f'SQL di {node} gagal (rc {r.returncode}): {r.stderr.strip()[:300]}')
    return r.stdout.splitlines()


def jadwal_backup(verb):
    unit = ['gcs-backup.timer'] + (['gcs-backup.service'] if verb == 'stop' else [])
    subprocess.run(['sudo', '-n', 'systemctl', verb, *unit], capture_output=True, timeout=60, check=False)


def warm_ssh(inv):
    """Buka koneksi SSH ke semua node duluan, supaya waktu menyambung tidak ikut terhitung di hasil."""
    CONTROL_DIR.mkdir(mode=0o700, exist_ok=True)
    for h in inv['lbs'] + inv['webs'] + inv['dbs']:
        subprocess.run(ssh_args(inv['ip'][h]) + ['true'], timeout=30, check=True)


# Gangguan "kasar" di LB. Yang tidak wajar diberi alasan, karena cara merusaknya menentukan apa yang diuji.
#
# HAProxy macet: prosesnya masih ada tetapi tidak menjawab (SIGSTOP = dibekukan, SIGCONT = dilanjutkan).
BEKUKAN = 'pkill -STOP -x haproxy'
CAIRKAN = 'pkill -CONT -x haproxy'
# Keepalived = proses induk + anak (proses VRRP). Kalau induknya yang di-kill duluan, anaknya sempat mengirim advert
# prioritas 0 ("saya mundur"). Crash tanpa pamit: bekukan induk, kill anak, baru kill induk.
INDUK = 'i=$(systemctl show -p MainPID --value keepalived); a=$(pgrep -P "$i")'
KILL_KEEPALIVED = f'{INDUK}; kill -STOP "$i"; kill -KILL $a; kill -KILL "$i"'
KILL_VRRP = f'{INDUK}; kill -KILL $a'
# Split brain: advert VRRP (protokol IP 112) dibuang dua arah di satu LB, lalu lintas lain tetap jalan. Satu tabel
# nftables di jalur netdev: membuka blokir = menghapus tabel, jadi dua arah pulih pada saat yang sama, seperti kabel
# yang tersambung lagi. Siapa yang terdengar duluan tetap acak.
TABEL = 'netdev matriks_vrrp'
SAMBUNG = f'nft delete table {TABEL}'


def putus(peer):
    return (f"d=$(ip -o route get {peer} | sed 's/.* dev \\([^ ]*\\).*/\\1/'); echo \"table {TABEL} {{ "
            'chain masuk { type filter hook ingress device $d priority 0; ip protocol 112 drop; }; '
            'chain keluar { type filter hook egress device $d priority 0; ip protocol 112 drop; }; }" | nft -f -')


# Partisi jaringan DB: semua lalu lintas antara satu node DB dan node DB lain dibuang, dua arah. Web, ctrl, dan SSH
# tetap bisa menghubungi node itu, seperti kabel antar-rak yang putus.
TABEL_DB = 'inet matriks_db'
SAMBUNG_DB = f'nft delete table {TABEL_DB}'


def putus_db(inv, node):
    """Perintah untuk memutus satu node DB dari semua node DB lain."""
    alamat = ', '.join(inv['ip'][h] for h in inv['dbs'] if h != node)
    return (f"echo 'table {TABEL_DB} {{ "
            f'chain masuk {{ type filter hook input priority 0; ip saddr {{ {alamat} }} drop; }}; '
            f"chain keluar {{ type filter hook output priority 0; ip daddr {{ {alamat} }} drop; }}; }}' | nft -f -")


def restore_all(inv):
    """Batalkan semua gangguan dan nyalakan semua layanan (tidak mengubah apa pun kalau memang sudah normal)."""
    procs = [di_node(inv['ip'][h], f'{SAMBUNG}; {CAIRKAN}; systemctl start haproxy keepalived', wait=False)
             for h in inv['lbs']]
    procs += [systemctl(inv['ip'][h], 'start', 'apache2', wait=False) for h in inv['webs']]
    procs += [di_node(inv['ip'][h], f'{SAMBUNG_DB}; pkill -CONT -x mysqld; systemctl start mysql', wait=False)
              for h in inv['dbs']]
    for p in procs:
        p.wait(timeout=240)


# ---------------------------------------------------------------- status lewat VIP

def status(inv):
    try:
        with urllib.request.urlopen(f"https://{inv['vip']}/api/status.php", timeout=1.5, context=klien.TLS) as r:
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


def tunggu(syarat, batas, apa):
    """Tunggu sampai syarat() benar; kembalikan waktunya."""
    end = time.time() + batas
    while time.time() < end:
        if syarat():
            return time.time()
        time.sleep(0.1)
    raise TimeoutError(f'{apa}: belum terjadi setelah {batas} s')


def pemegang_vip(inv):
    """LB yang alamat VIP-nya terpasang di kartu jaringan (dilihat langsung di node, bukan lewat VIP)."""
    return [h for h in inv['lbs'] if di_node(inv['ip'][h], f"ip -4 -o addr show to {inv['vip']}").stdout.strip()]


def wait_healthy(inv, timeout=240):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if healthy(status(inv), inv) and pemegang_vip(inv) == inv['lbs'][:1]:
            return
        time.sleep(1)
    raise TimeoutError(f'lab tidak sehat (VIP hanya di LB utama, semua web UP, semua DB ONLINE) setelah {timeout} s')


# ---------------------------------------------------------------- journal Keepalived

POLA_JURNAL = re.compile(r'Entering \w+ STATE|effective priority|quorum|now returning|priority|Main process|died|'
                         r'respawn', re.IGNORECASE)


def jurnal(inv, sejak, sampai):
    """Kejadian VRRP di kedua LB: [(waktu, lb, pesan)], urut waktu."""
    hasil = []
    for lb in inv['lbs']:
        r = di_node(inv['ip'][lb], f'journalctl -u keepalived -o short-unix --no-pager --since=@{int(sejak)}')
        for baris in r.stdout.splitlines():
            m = re.match(r'(\d+\.\d+) \S+ [^:]+: (.*)', baris)
            if m and sejak <= float(m[1]) <= sampai and POLA_JURNAL.search(m[2]):
                hasil.append((float(m[1]), lb, m[2]))
    return sorted(hasil)


def waktu_vrrp(kejadian, inv, t_a, t_r):
    """Detik sejak aksi: LB utama melepas VIP dan LB cadangan jadi MASTER; sejak pemulihan: LB utama MASTER lagi."""
    utama, cadangan = inv['lbs'][:2]

    def selisih(lb, keadaan, sejak, sampai=float('inf')):
        return next((t - sejak for t, h, p in kejadian
                     if h == lb and sejak <= t < sampai and re.search(f'Entering {keadaan} STATE', p)), None)
    w = {'lb1_lepas_s': selisih(utama, '(?:FAULT|BACKUP)', t_a, t_r or float('inf')),
         'lb2_master_s': selisih(cadangan, 'MASTER', t_a, t_r or float('inf')),
         'lb1_master_s': selisih(utama, 'MASTER', t_r or t_a)}
    return {k: v for k, v in w.items() if v is not None}


# ---------------------------------------------------------------- pengukur

class Pengukur:
    def __init__(self, inv, out, label):
        out.mkdir(parents=True, exist_ok=True)
        self.baca = out / f'{label}-baca.csv'
        self.tulis = out / f'{label}-tulis.csv'
        vip = inv['vip']
        self.procs = [
            subprocess.Popen([sys.executable, str(ROOT / 'tests' / 'probe.py'), '--quiet',
                              '--url', f'https://{vip}/whoami.php', '--csv', str(self.baca)],
                             stdout=subprocess.DEVNULL),
            subprocess.Popen([sys.executable, str(ROOT / 'tests' / 'drone_sim.py'),
                              '--url', f'https://{vip}/api/telemetry.php', '--csv', str(self.tulis)],
                             stdout=subprocess.DEVNULL),
        ]

    def stop(self):
        for p in self.procs:
            if p.poll() is None:
                p.send_signal(signal.SIGINT)
        for p in self.procs:
            try:
                p.wait(timeout=15)  # drone_sim.py mengirim sisa antreannya dulu, paling lama ±12 s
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
            if r['status'] == 'antre':  # laporan dibuat, tetapi di putaran ini belum sempat dikirim
                continue
            t = parse_tod(r['waktu'], ref)
            ok = r['status'] in ('200', '201') and not r['error']
            rows.append((t, ok, (r['web'], r['db_node'])))
            rounds.setdefault(t, []).append(ok)
    return rows, [(t, all(v)) for t, v in sorted(rounds.items())]


# ---------------------------------------------------------------- laporan hilang / ganda

def id_terakhir(inv):
    return max(int(sql(inv, h, 'SELECT COALESCE(MAX(id), 0) FROM telemetry')[0]) for h in inv['dbs'])


def periksa_laporan(inv, path, id_awal, batas=20):
    """Cocokkan nomor semua laporan yang dibuat drone (dari CSV) dengan baris baru di tabel, di SETIAP node DB."""
    with open(path, newline='', encoding='utf-8') as fh:
        semua = list(csv.DictReader(fh))
    kirim = [r for r in semua if r['status'] != 'antre']
    dibuat = {r['msg_id'] for r in semua}
    end = time.time() + batas
    while True:  # node yang baru bergabung bisa tertinggal sebentar
        isi = {h: Counter(sql(inv, h, "SELECT COALESCE(msg_id, 'tanpa nomor') FROM telemetry "
                                      f"WHERE id > {id_awal} AND drone_id LIKE 'SCOUT-%'")) for h in inv['dbs']}
        gtid = {h: sql(inv, h, 'SELECT @@global.gtid_executed') for h in inv['dbs']}
        sama = all(isi[h] == isi[inv['dbs'][0]] and gtid[h] == gtid[inv['dbs'][0]] for h in inv['dbs'])
        if sama or time.time() > end:
            break
        time.sleep(1)
    return {
        'dibuat': len(dibuat),
        'hilang': max(sum(m not in baris for m in dibuat) for baris in isi.values()),
        'ganda': max(sum(baris.values()) - sum(m in baris for m in dibuat) for baris in isi.values()),
        'node_sama': sama,  # isi tabel dan gtid_executed sama persis di semua node DB
        'kirim_ulang': len(kirim) - len({r['msg_id'] for r in kirim}),
        'sudah_ada': sum(r['status'] == '200' for r in kirim),  # sudah tersimpan, hanya balasannya yang tidak sampai
        'terlama_s': round(max((float(r['umur_s']) for r in kirim if r['status'] in ('200', '201')), default=0), 2),
    }


def teks_laporan(p):
    return (f"laporan dibuat {p['dibuat']}, hilang {p['hilang']}, ganda {p['ganda']}, dikirim ulang {p['kirim_ulang']} "
            f"(sudah tersimpan {p['sudah_ada']}), paling lama {p['terlama_s']} s, "
            f"isi + GTID semua node DB {'sama' if p['node_sama'] else 'BERBEDA'}")


def utuh(p):
    return p['hilang'] == 0 and p['ganda'] == 0 and p['node_sama']


# ---------------------------------------------------------------- skenario

def sk_normal(inv, args):
    time.sleep(args.normal)
    return {'aksi': f'tanpa gangguan, {args.normal} s', 't_aksi': None, 't_pulih': None, 'waktu': {}}


def sk_web(inv, args):
    web = inv['webs'][1] if len(inv['webs']) > 1 else inv['webs'][0]
    ip = inv['ip'][web]
    t_a = time.time()
    aksi(ip, 'systemctl stop apache2')
    seen, _ = watch(inv, {'down': lambda s: all(lb['backends'][web].split()[0] == 'DOWN'
                                                 for lb in s['lbs'] if lb.get('haproxy'))}, 60, f'{web} DOWN')
    time.sleep(HOLD)
    t_r = time.time()
    aksi(ip, 'systemctl start apache2')
    back, _ = watch(inv, {'up': lambda s: all(lb['backends'][web] == 'UP' for lb in s['lbs'])}, 60, f'{web} UP')
    return {'aksi': f'systemctl stop apache2 di {web}', 'target': web, 't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'web_down_s': seen['down'] - t_a, 'web_up_s': back['up'] - t_r}}


def tunggu_pindah(inv, lb, batas=60):
    """Tunggu sampai client dilayani LB ini (dan HAProxy di kedua LB menjawab, kalau itu LB utama)."""
    utama = lb == inv['lbs'][0]
    seen, _ = watch(inv, {'vip': lambda s: s.get('via_lb') == lb
                          and (not utama or all(x.get('haproxy') for x in s['lbs']))}, batas, f'client dilayani {lb}')
    return seen['vip']


def sk_lb(teks, rusak, pulih):
    """Rusak LB utama, tunggu client dilayani LB cadangan, pulihkan, tunggu client kembali ke LB utama."""
    def run(inv, args):
        holder, other = inv['lbs'][:2]
        ip = inv['ip'][holder]
        t_a = time.time()
        aksi(ip, rusak)
        t_pindah = tunggu_pindah(inv, other)
        pemegang = pemegang_vip(inv)
        time.sleep(HOLD)
        t_r = time.time()
        aksi(ip, pulih)
        t_kembali = tunggu_pindah(inv, holder)
        return {'aksi': f'{teks} di {holder}', 'target': holder, 'pemegang_vip': pemegang, 't_aksi': t_a,
                't_pulih': t_r, 'waktu': {'vip_pindah_s': t_pindah - t_a, 'vip_kembali_s': t_kembali - t_r}}
    return run


def sk_sembuh_sendiri(teks, rusak):
    """Proses di LB utama crash lalu dinyalakan lagi otomatis: tidak ada langkah pemulihan, cukup diamati."""
    def run(inv, args):
        holder = inv['lbs'][0]
        t_a = time.time()
        aksi(inv['ip'][holder], rusak)
        time.sleep(AMATI)
        return {'aksi': f'{teks} di {holder}', 'target': holder, 't_aksi': t_a, 't_pulih': None, 'waktu': {}}
    return run


def sk_split(inv, args):
    holder, other = inv['lbs'][:2]
    ip = inv['ip'][other]
    t_a = time.time()
    aksi(ip, putus(inv['ip'][holder]))
    t_dua = tunggu(lambda: len(pemegang_vip(inv)) == 2, 15, 'dua LB memegang VIP')
    time.sleep(HOLD + random.random())  # acak: saat tersambung lagi, advert LB mana pun bisa sampai duluan
    t_r = time.time()
    aksi(ip, SAMBUNG)
    t_kembali = tunggu_pindah(inv, holder, 120)
    tunggu(lambda: pemegang_vip(inv) == [holder], 15, f'VIP hanya di {holder}')
    return {'aksi': f'advert VRRP diblokir dua arah di {other}', 'target': other, 'pemegang_vip': [holder, other],
            't_aksi': t_a, 't_pulih': t_r, 'waktu': {'dua_master_s': t_dua - t_a, 'vip_kembali_s': t_kembali - t_r}}


def minta_laptop(perintah, vm):
    """Permintaan ke tests/lb_mati_listrik.sh, yang membaca output skrip ini di laptop. Jamnya ikut dikirim supaya
    permintaan yang terlambat dibaca tidak dijalankan."""
    print(f'[LAPTOP] {perintah} {vm} {int(time.time())}', flush=True)


def sk_listrik(inv, args):
    """VM LB utama mati mendadak. Saat matinya = balasan ping terakhir (ping tiap 0,1 s)."""
    holder, other = inv['lbs'][:2]
    ip = inv['ip'][holder]
    with tempfile.NamedTemporaryFile('w+') as fh:
        ping = subprocess.Popen(['ping', '-n', '-D', '-i', '0.1', ip], stdout=fh, stderr=subprocess.DEVNULL)

        def balasan_terakhir():
            waktu = re.findall(r'^\[(\d+\.\d+)\] \d+ bytes from', Path(fh.name).read_text(encoding='utf-8'), re.M)
            return float(waktu[-1]) if waktu else time.time()
        try:
            minta_laptop('poweroff', holder)
            tunggu(lambda: time.time() - balasan_terakhir() > 1, 30, f'{holder} mati')
            t_a = balasan_terakhir()
        finally:
            ping.kill()
            ping.wait()
    # Koneksi SSH lama ke VM yang mati akan menggantung; tutup supaya sambungan berikutnya dibuat baru.
    subprocess.run(ssh_args(ip, '-O', 'exit'), capture_output=True, timeout=30, check=False)
    t_pindah = tunggu_pindah(inv, other)
    time.sleep(HOLD)
    t_r = time.time()
    minta_laptop('startvm', holder)
    t_kembali = tunggu_pindah(inv, holder, 300)
    return {'aksi': f'VBoxManage controlvm poweroff VM {holder}', 'target': holder, 't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'vip_pindah_s': t_pindah - t_a, 'vip_kembali_s': t_kembali - t_r}}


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


ANGGOTA_ONLINE = ("SELECT CONCAT(SUM(MEMBER_STATE = 'ONLINE'), ' dari ', COUNT(*)) "
                  'FROM performance_schema.replication_group_members')


def sk_partisi(inv, args):
    """Primary terputus dari dua node DB lain, tetapi web masih bisa menghubunginya. Selama terputus, node itu terus
    dicoba ditulisi langsung: satu tulis saja yang diterima berarti datanya bercabang dua."""
    lama = fresh_status(inv)['db']['primary']
    ip = inv['ip'][lama]
    id_awal = id_terakhir(inv)
    sisipan = "INSERT INTO telemetry (msg_id, drone_id, lat, lon) VALUES (UUID(), 'UJI-PARTISI', 0, 0)"
    coba = (f'while nft list table {TABEL_DB} >/dev/null 2>&1; do timeout 1 mysql -uroot {inv["app_db"]} '
            f'-e "{sisipan}" 2>/dev/null && echo diterima || echo ditolak; sleep 0.5; done')
    t_a = time.time()
    aksi(ip, putus_db(inv, lama))
    penulis = di_node(ip, coba, wait=False, stdout=subprocess.PIPE)
    seen, s2 = watch(inv, {'primary': lambda s: s['db'].get('ok') and s['db'].get('primary') not in (None, lama)},
                     90, 'primary baru')
    time.sleep(HOLD)
    terlihat = sql(inv, lama, ANGGOTA_ONLINE)[0]
    t_r = time.time()
    aksi(ip, SAMBUNG_DB)
    percobaan = penulis.communicate(timeout=30)[0].split()
    back, _ = watch(inv, {'online': lambda s: member(s, lama).get('state') == 'ONLINE'}, 240, f'{lama} ONLINE')
    hitung = f"SELECT COUNT(*) FROM telemetry WHERE id > {id_awal} AND drone_id = 'UJI-PARTISI'"
    tersisa = max(int(sql(inv, h, hitung)[0]) for h in inv['dbs'])
    return {'aksi': f'jaringan {lama} (primary) ke dua node DB lain diputus', 'target': lama,
            'primary_baru': s2['db']['primary'], 't_aksi': t_a, 't_pulih': t_r,
            'terpotong': {'anggota_online_terlihat': terlihat, 'tulis_dicoba': len(percobaan),
                          'tulis_diterima': percobaan.count('diterima'), 'baris_tersisa': tersisa},
            'waktu': {'primary_baru_s': seen['primary'] - t_a, 'rejoin_s': back['online'] - t_r}}


def sk_quorum(inv, args):
    """Quorum hilang dan grupnya tidak bisa sembuh sendiri: ketiga node DB saling terputus, lalu satu MySQL crash dan
    menyala lagi (di luar grup), satu lagi macet. Pemulihannya sepenuhnya oleh db-recover.yml, seperti di start.sh."""
    utama = fresh_status(inv)['db']['primary']
    crash, macet = [h for h in inv['dbs'] if h != utama][:2]
    t_a = time.time()
    for h in inv['dbs']:
        aksi(inv['ip'][h], putus_db(inv, h))
    t_beku = tunggu(lambda: all(sql(inv, h, ANGGOTA_ONLINE)[0].startswith('1 ') for h in inv['dbs']), 40,
                    'semua node DB kehilangan mayoritas')
    aksi(inv['ip'][crash], 'pkill -KILL -x mysqld')
    aksi(inv['ip'][macet], 'pkill -STOP -x mysqld')
    tunggu(lambda: di_node(inv['ip'][crash], 'mysql -uroot -e "SELECT 1"').returncode == 0, 60, f'{crash} menyala lagi')
    time.sleep(HOLD)
    t_r = time.time()
    for h in inv['dbs']:
        aksi(inv['ip'][h], SAMBUNG_DB)
    r = playbook('playbooks/db-recover.yml')
    if r.returncode or '[CHANGED] quorum hilang' not in r.stdout:
        raise RuntimeError(f'db-recover.yml rc {r.returncode}: {r.stdout[-1500:]}')
    back, _ = watch(inv, {'online': lambda s: all(member(s, h).get('state') == 'ONLINE' for h in inv['dbs'])}, 120,
                    'semua node DB ONLINE')
    time.sleep(20)  # beri waktu antrean drone habis terkirim
    return {'aksi': f'jaringan antar node DB diputus, MySQL {crash} di-kill -9, MySQL {macet} dibekukan; lalu '
                    'db-recover.yml', 'target': '+'.join(inv['dbs']), 't_aksi': t_a, 't_pulih': t_r,
            'waktu': {'quorum_hilang_s': t_beku - t_a, 'cluster_pulih_s': back['online'] - t_r}}


def sk_bergilir(inv, args):
    """MySQL di ketiga node DB di-restart satu demi satu oleh db-restart.yml, seperti saat pengaturan atau paketnya
    diperbarui. Jumlah node ONLINE dicatat terus: tidak boleh kurang dari 2, supaya cluster selalu punya mayoritas."""
    t_a, paling_sedikit = time.time(), len(inv['dbs'])
    with ThreadPoolExecutor(1) as kerja:
        tugas = kerja.submit(playbook, 'playbooks/db-restart.yml')
        while not tugas.done():
            s = status(inv)
            if s and s['db'].get('ok'):
                paling_sedikit = min(paling_sedikit, sum(m['state'] == 'ONLINE' for m in s['db']['members']))
            time.sleep(0.3)
    t_selesai, r = time.time(), tugas.result()
    if r.returncode:
        raise RuntimeError(f'db-restart.yml rc {r.returncode}: {r.stdout[-1500:]}')
    return {'aksi': 'db-restart.yml', 'target': '+'.join(inv['dbs']), 'primary_baru': fresh_status(inv)['db']['primary'],
            't_aksi': t_a, 't_pulih': None, 'db_online_min': paling_sedikit, 'waktu': {'bergilir_s': t_selesai - t_a}}


def sk_gabungan(inv, args):
    holder, other = inv['lbs'][:2]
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


def sk_salah_hapus(inv, args):
    """Laporan yang baru masuk dihapus di PRIMARY (langsung tersalin ke semua node), lalu dikembalikan restore.yml dari
    backup + binlog, selagi drone tetap mengirim. Yang dihapus hanya laporan buatan percobaan ini."""
    utama = fresh_status(inv)['db']['primary']
    id_awal = id_terakhir(inv)
    time.sleep(KUMPUL)
    t_a = time.time()
    dihapus = int(sql(inv, utama, f"DELETE FROM telemetry WHERE id > {id_awal} AND drone_id LIKE 'SCOUT-%'; "
                                  'SELECT ROW_COUNT()')[0])
    if not dihapus:
        raise RuntimeError('tidak ada laporan yang terhapus, percobaan tidak sah')
    time.sleep(HOLD)  # laporan yang masuk SETELAH penghapusan juga tidak boleh hilang
    t_r = time.time()
    r = playbook('playbooks/restore.yml', '-e', 'sebelum=terakhir', '-e', 'terapkan=true')
    m = re.search(r'\[CHANGED\] ([\d.]+) baris\s+dikembalikan', r.stdout)
    if r.returncode or not m:
        raise RuntimeError(f'restore.yml rc {r.returncode}: {r.stdout[-1500:]}')
    return {'aksi': f'DELETE {dihapus} laporan di {utama} (primary); lalu restore.yml', 'target': utama, 't_aksi': t_a,
            't_pulih': t_r, 'dihapus': {'dihapus': dihapus, 'dikembalikan': int(m[1].replace('.', ''))},
            'waktu': {'baris_kembali_s': time.time() - t_r}}


SKENARIO = {  # urutan jalan di tiap putaran; judul untuk tabel ada di matriks_laporan.py
    'normal': sk_normal,
    'web': sk_web,
    'lb-keepalived': sk_lb('systemctl stop keepalived', 'systemctl stop keepalived', 'systemctl start keepalived'),
    'lb-haproxy': sk_lb('systemctl stop haproxy', 'systemctl stop haproxy', 'systemctl start haproxy'),
    'lb-haproxy-crash': sk_sembuh_sendiri('kill -9 haproxy (systemd menyalakannya lagi)', 'pkill -KILL -x haproxy'),
    'lb-macet': sk_lb('kill -STOP haproxy (dibekukan)', BEKUKAN, CAIRKAN),
    'lb-crash': sk_lb('kill -9 keepalived tanpa pamit', KILL_KEEPALIVED, 'systemctl start keepalived'),
    'lb-vrrp-crash': sk_sembuh_sendiri('kill -9 proses VRRP (dinyalakan lagi oleh induknya)', KILL_VRRP),
    'split-brain': sk_split,
    'db-primary': sk_db,
    'db-partisi': sk_partisi,
    'db-quorum': sk_quorum,
    'db-bergilir': sk_bergilir,
    'gabungan': sk_gabungan,
    'salah-hapus': sk_salah_hapus,
    'lb-listrik': sk_listrik,
}
BUTUH_LAPTOP = {'lb-listrik'}  # tidak ikut kalau --only tidak diisi


def load_json(out):
    path = out / 'matriks.json'
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}


def save_json(out, data):
    text = json.dumps(data, indent=1, ensure_ascii=False)
    (out / 'matriks.json').write_text(text + '\n', encoding='utf-8')


def run_trial(inv, args, out, name, rnd):
    label = f'{name}-r{rnd}'
    log(f'== {label}: menunggu lab sehat')
    warm_ssh(inv)
    wait_healthy(inv)
    id_awal = id_terakhir(inv)
    m = Pengukur(inv, out, label)
    t_start = time.time()
    try:
        time.sleep(PRE)
        res = SKENARIO[name](inv, args)
        time.sleep(POST)
    finally:
        m.stop()
    t_a, t_r = res['t_aksi'], res.get('t_pulih')
    kejadian = jurnal(inv, t_a, time.time()) if t_a else []
    res['waktu'].update(waktu_vrrp(kejadian, inv, t_a, t_r))
    ref = tod(t_start)
    baca = read_baca(m.baca, ref)
    tulis_rows, tulis_rounds = read_tulis(m.tulis, ref)
    hasil = {
        'skenario': name, 'putaran': rnd, 'mulai': datetime.fromtimestamp(t_start).isoformat(timespec='seconds'),
        'mulai_unix': round(t_start, 2),  # dipakai tests/monitoring.py untuk mencocokkan grafik
        'aksi': res['aksi'], 'target': res.get('target'), 'primary_baru': res.get('primary_baru'),
        'pemegang_vip': res.get('pemegang_vip'), 'terpotong': res.get('terpotong'),
        'dihapus': res.get('dihapus'), 'db_online_min': res.get('db_online_min'),
        'waktu': {k: round(v, 2) for k, v in res['waktu'].items()},
        'baca': summarize(baca, t_r),
        'tulis': summarize(tulis_rows, t_r, tulis_rounds),
        'laporan': periksa_laporan(inv, m.tulis, id_awal),
        'per_web': {}, 'per_lb': {}, 'per_db': {},
        't_aksi': round(t_a - t_start, 2) if t_a else None,  # detik sejak 'mulai'
        't_pulih': round(t_r - t_a, 2) if t_r else None,
        'jurnal': [f'{t - t_a:+.2f} {lb}: {pesan}' for t, lb, pesan in kejadian],  # detik sejak aksi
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
    log(f"   {res['aksi']}: waktu {hasil['waktu']} | saat rusak: baca gagal {b['gagal']['gagal']}/{b['gagal']['total']} "
        f"({b['gagal']['gangguan_s']} s), tulis gagal {w['gagal']['gagal']}/{w['gagal']['total']} | saat pulih: baca "
        f"gagal {b['pulih']['gagal']}/{b['pulih']['total']} ({b['pulih']['gangguan_s']} s), tulis gagal "
        f"{w['pulih']['gagal']}/{w['pulih']['total']}")
    log(f"   {teks_laporan(hasil['laporan'])}")
    if hasil['terpotong']:
        log(f"   node terpotong: {hasil['terpotong']}")
    return label, hasil


# ---------------------------------------------------------------- amati (scale-out dari Windows)

def amati(inv, out, label):
    id_awal = id_terakhir(inv)
    m = Pengukur(inv, out, label)
    stop_file = out / f'STOP-{label}'
    stop_file.unlink(missing_ok=True)
    t_start = time.time()
    log(f'Mengukur {label}. Buat file {stop_file.relative_to(ROOT)} untuk berhenti.')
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
    # Selama mengamati, web4/db4 bisa ditambah atau dikeluarkan: daftar node DB dibaca lagi dari inventory.
    laporan = periksa_laporan(read_inventory(), m.tulis, id_awal)
    log(teks_laporan(laporan))
    print(json.dumps({'baca': b, 'tulis': w, 'laporan': laporan}))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--rounds', type=int, default=3, help='putaran tiap skenario gangguan (default 3)')
    ap.add_argument('--mulai', type=int, default=1, help='putaran pertama, untuk melanjutkan (default 1)')
    ap.add_argument('--only', help='skenario dipisah koma: ' + ','.join(SKENARIO))
    ap.add_argument('--normal', type=int, default=60, help='lama skenario normal, detik (default 60)')
    ap.add_argument('--folder', default='uji', help='folder keluaran di docs/hasil (default uji, tidak ikut git)')
    ap.add_argument('--laporan', action='store_true', help='hanya tulis ulang tabel dari matriks.json')
    ap.add_argument('--amati', metavar='LABEL', help='ukur baca/tulis sampai file STOP-LABEL dibuat')
    args = ap.parse_args()
    if not re.fullmatch(r'[a-z0-9-]+(/[a-z0-9-]+)?', args.folder):
        ap.error('--folder: huruf kecil, angka, dan tanda hubung saja, paling banyak satu subfolder')
    if args.folder == 'fase7':
        ap.error('hasil Fase 7 sudah final (dibuat matriks.py versi Fase 7). Pakai --folder lain')
    out = HASIL / args.folder

    # Sesi SSH ke ctrl putus (SIGHUP) / kill biasa: perlakukan seperti Ctrl+C supaya layanan tetap dipulihkan.
    def interrupted(signum, _frame):
        raise KeyboardInterrupt(signal.Signals(signum).name)
    signal.signal(signal.SIGHUP, interrupted)
    signal.signal(signal.SIGTERM, interrupted)

    def tulis_laporan(data):
        if '/' not in args.folder:  # subfolder (mis. fase9/sebelum) dibaca laporan folder induknya
            log(f'Tabel ditulis: {matriks_laporan.tulis(HASIL, args.folder, data).relative_to(ROOT)}')

    if args.laporan:
        tulis_laporan(load_json(out))
        return 0
    inv = read_inventory()
    if args.amati:
        amati(inv, out, args.amati)
        return 0

    names = args.only.split(',') if args.only else [n for n in SKENARIO if n not in BUTUH_LAPTOP]
    unknown = set(names) - set(SKENARIO)
    if unknown:
        ap.error(f'skenario tidak dikenal: {", ".join(sorted(unknown))}')
    plan = [(n, 1) for n in names if n == 'normal']
    plan += [(n, r) for r in range(args.mulai, args.rounds + 1) for n in SKENARIO if n in names and n != 'normal']

    warm_ssh(inv)
    # Backup terjadwal ditahan selama pengukuran: ia memakai CPU ctrl, tempat kedua pengukur berjalan. Timer yang
    # dinyalakan lagi langsung menjalankan backup yang tertunda.
    jadwal_backup('stop')
    data = load_json(out)
    rusak = []
    log(f"{len(plan)} percobaan: {', '.join(f'{n}-r{r}' for n, r in plan)}")
    try:
        for name, rnd in plan:
            label, hasil = run_trial(inv, args, out, name, rnd)
            data[label] = hasil
            save_json(out, data)
            if not utuh(hasil['laporan']) or (hasil['terpotong'] or {}).get('tulis_diterima'):
                rusak.append(label)
    except BaseException as err:  # termasuk Ctrl+C: tetap pulihkan semua layanan
        log(f'BERHENTI: {type(err).__name__}: {err}')
        raise
    finally:
        log('Memastikan semua layanan menyala lagi ...')
        restore_all(inv)
        jadwal_backup('start')
        tulis_laporan(data)
    if rusak:
        log(f'[GAGAL] data tidak utuh di: {", ".join(rusak)}')
        return 1
    log('Selesai. Tidak ada laporan yang hilang atau ganda.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
