#!/usr/bin/env python3
"""
Uji API: tombol "Uji failover" di dashboard. Dikelola Ansible (role uji_api), jalan di ctrl sebagai user vagrant.

Alur: dashboard di browser → POST https://ctrl:8090/aksi  {"aksi": "stop", "node": "web2"}
      → ctrl menjalankan lewat SSH di web2:  sudo systemctl stop apache2
        (perintah yang sama dengan uji dari terminal, memakai SSH key yang sama dengan Ansible).

Pengaman:
  1. Hanya node dan layanan dari config (dibuat dari inventory): LB → keepalived, web → apache2, DB → mysql.
     Tidak ada perintah bebas: dari permintaan hanya diambil kata stop/start/pulihkan dan nama node.
  2. Paling banyak satu node mati per lapisan, jadi layanan tidak mungkin ikut mati. Database hanya boleh
     dimatikan kalau semua anggota cluster ONLINE (dibaca dari api/status.php lewat VIP).
  3. Hanya menerima dari IP di allow_ips (laptop lab). Permintaan dari browser harus berasal dari halaman
     dashboard (header Origin), dan POST wajib JSON (memaksa preflight CORS), supaya situs lain yang terbuka
     di browser tidak bisa menekan tombol diam-diam.
  4. Satu aksi pada satu waktu. Semua aksi dicatat ke journal:  journalctl -u uji-api

POST /token-simulasi memberi token drone simulasi (ELANG-1..3) ke dashboard, dengan pengaman nomor 3 yang sama. Token
itu tidak ditaruh di halaman dashboard, karena halaman itu bisa dibuka siapa saja di jaringan lab.

Pemakaian: uji_api.py /etc/uji-api.json
"""
import json
import ssl
import subprocess
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

with open(sys.argv[1], encoding='utf-8') as f:
    CONF = json.load(f)

ALLOW_IPS = set(CONF['allow_ips'])
ALLOW_ORIGINS = set(CONF['allow_origins'])
LAYERS = CONF['layers']  # [{id, service, units, nodes: [{name, ip}]}]; service = yang dinyalakan/dimatikan tombol
NODES = {n['name']: (layer, n) for layer in LAYERS for n in layer['nodes']}
SSH = [
    'ssh', '-i', CONF['ssh_key'],
    '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3', '-o', 'LogLevel=ERROR',
    '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null',
    # Satu koneksi SSH per node dipakai ulang selama 60 s, jadi cek status tiap 2 detik tetap ringan.
    '-o', 'ControlMaster=auto', '-o', 'ControlPath=' + CONF['control_dir'] + '/%C', '-o', 'ControlPersist=60s',
]


def log(msg):
    print(time.strftime('%H:%M:%S ') + msg, flush=True)


def ssh(node, args, timeout):
    return subprocess.run(SSH + [CONF['ssh_user'] + '@' + node['ip']] + args,
                          capture_output=True, text=True, timeout=timeout)


# ---------------------------------------------------------------------------------------------- status
def unit_states(layer, node):
    """systemctl is-active untuk semua unit lapisan ini di satu node, mis. {'apache2': 'active'}."""
    units = layer['units']
    try:
        words = ssh(node, ['systemctl', 'is-active'] + units, timeout=8).stdout.split()
        if len(words) == len(units):
            return dict(zip(units, words))
    except subprocess.TimeoutExpired:
        pass
    return {u: 'unreachable' for u in units}


_status_lock = threading.Lock()
_status_cache = {'at': 0.0, 'data': None}


def status(max_age=1.0):
    """Status semua node (paralel). Permintaan yang datang bersamaan memakai hasil yang sama."""
    with _status_lock:
        if _status_cache['data'] is not None and time.time() - _status_cache['at'] < max_age:
            return _status_cache['data']
        pairs = [(layer, node) for layer in LAYERS for node in layer['nodes']]
        with ThreadPoolExecutor(max_workers=len(pairs)) as ex:
            states = list(ex.map(lambda p: unit_states(*p), pairs))
        data = {node['name']: st for (layer, node), st in zip(pairs, states)}
        _status_cache.update(at=time.time(), data=data)
        return data


def status_payload():
    st = status()
    return {
        'ok': True,
        'busy': _busy,
        'layers': [
            {'id': layer['id'], 'service': layer['service'],
             'nodes': [{'name': n['name'], 'states': st[n['name']]} for n in layer['nodes']]}
            for layer in LAYERS
        ],
    }


# ---------------------------------------------------------------------------------------------- pengaman
def cluster_problem():
    """None kalau cluster database sehat penuh; kalau tidak, alasan dalam bahasa awam."""
    try:
        with urllib.request.urlopen(CONF['status_url'], timeout=4) as r:
            db = json.load(r)['db']
    except Exception:  # noqa: BLE001 — apa pun sebabnya, jangan matikan database
        return 'Status cluster tidak terbaca, jadi database tidak dimatikan.'
    if not db.get('ok') or not db.get('primary'):
        return 'Cluster database sedang tidak sehat, jadi database tidak dimatikan.'
    waiting = [m['name'] for m in db.get('members', []) if m.get('state') != 'ONLINE']
    if waiting:
        return 'Tunggu ' + ', '.join(waiting) + ' selesai pulih (ONLINE) dulu.'
    return None


def stop_problem(layer, target, st):
    """Tolak kalau mematikan target membuat lapisan ini tanpa cadangan."""
    if len(layer['nodes']) < 2:
        return 'Lapisan ini hanya punya satu node; kalau dimatikan, layanan ikut mati.'
    for node in layer['nodes']:
        if node['name'] == target:
            continue
        down = [u for u, s in st[node['name']].items() if s != 'active']
        if down:
            return node['name'] + ' masih mati (' + ', '.join(down) + '). Nyalakan dulu supaya layanan tetap jalan.'
    if layer['id'] == 'db':
        return cluster_problem()
    return None


# ---------------------------------------------------------------------------------------------- aksi
_action_lock = threading.Lock()
_busy = None


def systemctl(node, verb, unit):
    r = ssh(node, ['sudo', '-n', 'systemctl', verb, unit], timeout=CONF.get('action_timeout', 150))
    if r.returncode != 0:
        lines = (r.stderr or r.stdout).strip().splitlines()
        raise RuntimeError(lines[-1] if lines else 'exit ' + str(r.returncode))


def restore_all():
    st = status(max_age=0)
    todo, unreachable = [], []
    for layer in LAYERS:
        for node in layer['nodes']:
            states = st[node['name']]
            if all(s == 'unreachable' for s in states.values()):
                unreachable.append(node['name'])
                continue
            units = [u for u in layer['units'] if states[u] != 'active']  # urutan units: haproxy dulu, baru keepalived
            if units:
                todo.append((node, units))
    note = (' Tidak terjangkau: ' + ', '.join(unreachable) + '.') if unreachable else ''
    if not todo:
        return 200, {'ok': True, 'pesan': 'Semua layanan sudah hidup.' + note}

    def run(item):
        node, units = item
        for unit in units:
            systemctl(node, 'start', unit)
        return node['name'] + ' (' + ', '.join(units) + ')'

    t0 = time.time()
    with ThreadPoolExecutor(max_workers=len(todo)) as ex:
        done = list(ex.map(run, todo))
    return 200, {'ok': True, 'pesan': 'Dinyalakan lagi: ' + ', '.join(done) + '.' + note,
                 'perintah': 'sudo systemctl start', 'detik': round(time.time() - t0, 1)}


def do_action(aksi, name):
    if aksi == 'pulihkan':
        return restore_all()
    layer, node = NODES[name]
    unit = layer['service']
    cmd = 'sudo systemctl ' + aksi + ' ' + unit
    state = status(max_age=0)
    current = state[name][unit]
    if current == 'unreachable':
        return 502, {'ok': False, 'pesan': name + ' tidak bisa dihubungi lewat SSH (VM-nya mati?).', 'node': name}
    if aksi == 'stop':
        if current != 'active':
            return 200, {'ok': True, 'pesan': name + ' sudah mati.', 'node': name}
        problem = stop_problem(layer, name, state)
        if problem:
            return 409, {'ok': False, 'pesan': problem, 'node': name}
    elif current == 'active':
        return 200, {'ok': True, 'pesan': name + ' sudah hidup.', 'node': name}
    t0 = time.time()
    systemctl(node, aksi, unit)
    word = 'dimatikan' if aksi == 'stop' else 'dinyalakan'
    return 200, {'ok': True, 'pesan': name + ' ' + word + '.', 'node': name, 'perintah': cmd,
                 'detik': round(time.time() - t0, 1)}


def handle_action(req, ip):
    global _busy
    aksi = req.get('aksi') if isinstance(req, dict) else None
    name = req.get('node') if isinstance(req, dict) else None
    if aksi not in ('stop', 'start', 'pulihkan'):
        return 400, {'ok': False, 'pesan': 'Aksi tidak dikenal.'}
    if aksi != 'pulihkan' and (not isinstance(name, str) or name not in NODES):
        return 400, {'ok': False, 'pesan': 'Node tidak dikenal.'}
    if not _action_lock.acquire(blocking=False):
        return 409, {'ok': False, 'pesan': 'Masih menjalankan aksi sebelumnya, tunggu sebentar.'}
    _busy = {'aksi': aksi, 'node': name, 'sejak': int(time.time())}
    try:
        code, body = do_action(aksi, name)
    except subprocess.TimeoutExpired:
        code, body = 504, {'ok': False, 'pesan': 'Perintah tidak selesai dalam batas waktu.'}
    except Exception as e:  # noqa: BLE001 — laporkan ke dashboard, layanan tetap jalan
        code, body = 502, {'ok': False, 'pesan': 'Gagal: ' + str(e)}
    finally:
        _busy = None
        _status_cache['at'] = 0.0
        _action_lock.release()
    log(ip + ' ' + aksi + ' ' + (name or '-') + ' -> ' + str(code) + ' ' + body.get('pesan', ''))
    return code, body


# ---------------------------------------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = 'uji-api'
    sys_version = ''
    timeout = 15  # detik; sambungan yang diam ditutup

    def log_message(self, fmt, *args):  # noqa: D401 — GET /status tiap 2 detik terlalu ramai untuk journal
        pass

    def cors(self):
        origin = self.headers.get('Origin')
        if origin in ALLOW_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')

    def reply(self, code, body):
        data = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.cors()
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        if self.client_address[0] not in ALLOW_IPS:
            self.reply(403, {'ok': False, 'pesan': 'Tombol uji hanya bisa dipakai dari laptop lab.'})
            return False
        origin = self.headers.get('Origin')
        if origin is not None and origin not in ALLOW_ORIGINS:
            self.reply(403, {'ok': False, 'pesan': 'Halaman ini tidak diizinkan memakai tombol uji.'})
            return False
        return True

    def do_OPTIONS(self):  # noqa: N802 — preflight CORS
        if not self.allowed():
            return
        self.send_response(204)
        self.cors()
        self.send_header('Access-Control-Allow-Methods', 'GET, POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):  # noqa: N802
        if not self.allowed():
            return
        if self.path.split('?', 1)[0] != '/status':
            return self.reply(404, {'ok': False, 'pesan': 'Tidak ada.'})
        self.reply(200, status_payload())

    def do_POST(self):  # noqa: N802
        if not self.allowed():
            return
        if self.path not in ('/aksi', '/token-simulasi'):
            return self.reply(404, {'ok': False, 'pesan': 'Tidak ada.'})
        if not self.headers.get('Content-Type', '').startswith('application/json'):
            return self.reply(415, {'ok': False, 'pesan': 'Permintaan harus JSON.'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            length = -1
        if length < 0 or length > 1024:
            return self.reply(413, {'ok': False, 'pesan': 'Permintaan terlalu besar.'})
        try:
            req = json.loads(self.rfile.read(length) or b'null')
        except ValueError:
            return self.reply(400, {'ok': False, 'pesan': 'JSON tidak valid.'})
        if self.path == '/token-simulasi':
            log(self.client_address[0] + ' meminta token drone simulasi')
            return self.reply(200, {'ok': True, 'token': CONF['token_simulasi']})
        self.reply(*handle_action(req, self.client_address[0]))


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # Sambungan putus, atau browser yang belum mempercayai CA lab: cukup satu baris di journal.
        log(client_address[0] + ' sambungan gagal: ' + repr(sys.exc_info()[1]))


def main():
    server = Server((CONF['listen'], int(CONF['port'])), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(CONF['sertifikat'])
    # Jabat tangan TLS dikerjakan thread tiap sambungan, bukan saat menerima sambungan: satu pengirim yang diam di
    # tengah jabat tangan tidak boleh menahan yang lain.
    server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    log('Uji API siap di https://%s:%s · IP yang diizinkan: %s'
        % (CONF['listen'], CONF['port'], ', '.join(sorted(ALLOW_IPS))))
    server.serve_forever()


if __name__ == '__main__':
    main()
