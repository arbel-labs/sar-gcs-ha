#!/usr/bin/env python3
"""Backup, restore, dan umur data database GCS. Jalan di ctrl, memakai alat resmi MySQL (mysqlsh, mysqlbinlog, mysql).

  gcs-backup backup             periksa binlog semua node, dump dari SECONDARY, buang salinan lama
  gcs-backup umur-data          hapus laporan telemetry yang lebih tua dari batas umur
  gcs-backup status             ringkasan untuk playbooks/status.yml
  gcs-backup akun               buat akun DB untuk dua perintah pertama
  gcs-backup cari [--jam 24]    daftar penghapusan yang tercatat di binlog
  gcs-backup uji                buka backup terakhir di schema terpisah, bandingkan dengan tabel asli
  gcs-backup pulihkan --sebelum GTID|terakhir [--terapkan]   keadaan sesaat sebelum satu transaksi (backup + binlog)
  gcs-backup pulihkan --backup NAMA|terakhir [--terapkan]    isi satu backup saja, kalau binlog-nya ikut hilang

`backup` dan `umur-data` dijalankan systemd (gcs-backup.timer) sebagai user gcsbackup. Sisanya dijalankan Ansible
(playbooks/status.yml, playbooks/restore.yml) sebagai root; login admin DB datang lewat environment dari vault.
Penanda [OK] [CHANGED] [INFO] [WARN] [FATAL] dibaca Ansible, sama seperti skrip AdminAPI di role innodb_cluster.
"""
import argparse
import atexit
import configparser
import contextlib
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

with open(os.environ.get('GCS_BACKUP_CONFIG', '/etc/gcs-backup/config.json'), encoding='utf-8') as fh:
    K = json.load(fh)
DB, PULIH, FOLDER = K['db'], K['schema_pulih'], Path(K['dir'])
TABEL = 'telemetry'
AKUN_PULIH = 'gcspulih'  # akun sementara, hanya ada selama binlog diputar ulang
RUANG = tempfile.TemporaryDirectory(prefix='gcs-backup-')  # tempat log mysqlsh, terhapus sendiri di akhir


class Gagal(Exception):
    """Kesalahan yang sudah jelas sebabnya; dicetak sebagai [FATAL] tanpa traceback."""


def cetak(tanda, pesan):
    print(f'[{tanda}] {pesan}', flush=True)


def angka(n):
    return f'{int(n):,}'.replace(',', '.')


def jalankan(argv, batas=60, masukan=None):
    env = {**os.environ, 'MYSQLSH_USER_CONFIG_HOME': RUANG.name, 'MYSQLSH_TERM_COLOR_MODE': 'nocolor'}
    try:
        r = subprocess.run(argv, input=masukan, capture_output=True, text=True, timeout=batas, check=False, env=env)
    except subprocess.TimeoutExpired:
        raise Gagal(f'{argv[0]} tidak selesai dalam {batas} s') from None
    if r.returncode:
        pesan = [b.strip() for b in (r.stderr or r.stdout).splitlines() if b.strip()]
        raise Gagal(f'{argv[0]}: ' + ' | '.join([b for b in pesan if 'ERROR' in b][-2:] or pesan[-2:]))
    return r.stdout


def sql(ip, perintah, login=K['login_backup'], batas=60):
    """Jalankan SQL, kembalikan daftar baris. Perintah lewat stdin, bukan argumen: isinya bisa memuat password."""
    out = jalankan(['mysql', f'--defaults-extra-file={login}', '--connect-timeout=5', '-h', ip, '-NB'], batas, perintah)
    return [b.split('\t') for b in out.splitlines()]


def satu(ip, perintah, login=K['login_backup']):
    return sql(ip, perintah, login)[0][0]


def berkas_login(user, password):
    """Berkas login sementara di RAM (hanya terbaca root), dihapus saat program selesai."""
    fd, path = tempfile.mkstemp(dir='/dev/shm', prefix='gcs-backup-')
    atexit.register(lambda: os.path.exists(path) and os.unlink(path))
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        f.write(f'[client]\nuser={user}\npassword={password}\nssl-mode=REQUIRED\n')
    return path


def login_admin():
    if not os.environ.get('JL_ADMIN_PASSWORD'):
        raise Gagal('butuh login admin DB (JL_ADMIN_USER, JL_ADMIN_PASSWORD); jalankan lewat playbook')
    return berkas_login(os.environ['JL_ADMIN_USER'], os.environ['JL_ADMIN_PASSWORD'])


def kunci():
    """Backup, umur data, uji, dan pemulihan tidak boleh berbarengan. Kunci lepas sendiri saat program berhenti."""
    fd = os.open(FOLDER / '.kunci', os.O_RDONLY | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        cetak('INFO', 'menunggu pekerjaan backup lain selesai')
        fcntl.flock(fd, fcntl.LOCK_EX)


# ---------------------------------------------------------------- node DB

KEADAAN = """SELECT COALESCE(MAX(IF(MEMBER_ID = @@server_uuid, MEMBER_STATE, NULL)), 'OFFLINE'),
  COALESCE(MAX(IF(MEMBER_ID = @@server_uuid, MEMBER_ROLE, NULL)), '-'),
  COALESCE(SUM(MEMBER_STATE = 'ONLINE') * 2 > COUNT(*), 0)
  FROM performance_schema.replication_group_members"""


def node_aktif(login=K['login_backup']):
    """Node DB yang ONLINE dan grupnya punya mayoritas, SECONDARY lebih dulu. Node yang terpisah dari grup tidak ikut:
    datanya mungkin sudah tertinggal."""
    hasil = []
    for n in K['nodes']:
        try:
            state, peran, mayoritas = sql(n['ip'], KEADAAN, login, 15)[0]
        except Gagal as e:
            cetak('WARN', f"{n['name']} tidak bisa dihubungi ({e})")
            continue
        if state == 'ONLINE' and mayoritas == '1':
            hasil.append({**n, 'peran': peran})
        else:
            cetak('WARN', f"{n['name']} tidak ikut dipakai: state {state}, "
                          f"mayoritas {'ada' if mayoritas == '1' else 'tidak ada'}")
    if not hasil:
        raise Gagal('tidak ada node DB yang ONLINE di grup dengan mayoritas (lihat playbooks/db-recover.yml)')
    return sorted(hasil, key=lambda n: n['peran'] == 'PRIMARY')


def primary(nodes):
    for n in nodes:
        if n['peran'] == 'PRIMARY':
            return n
    raise Gagal('PRIMARY tidak ditemukan')


def gtid_termuat(ip, bagian, isi):
    return satu(ip, f"SELECT GTID_SUBSET('{bagian}', '{isi}')") == '1'


# ---------------------------------------------------------------- backup

def daftar_binlog(node):
    return [b[0] for b in sql(node['ip'], 'SHOW BINARY LOGS')]


def binlog_jauh(node, *opsi):
    return ['mysqlbinlog', f"--defaults-extra-file={K['login_backup']}", '-h', node['ip'], '--read-from-remote-server',
            *opsi]


# Pesan mysqlbinlog yang berarti isi berkasnya rusak. Kegagalan lain (login, jaringan, server mati) bukan bukti rusak:
# menyebutnya rusak akan membuat orang mengisi ulang node yang sehat.
TANDA_RUSAK = re.compile(
    r'crc|checksum|corrupt|truncated|bogus|read_log_event|could not (read|construct)|exceeded max', re.I)


def periksa_binlog(node):
    """Baca semua binlog satu node sampai habis dan cocokkan checksum tiap isinya, berhenti di masalah pertama.
    Hasilnya 'utuh', 'rusak: ...', atau 'tidak terperiksa: ...'."""
    try:
        for b in daftar_binlog(node):
            r = subprocess.run(binlog_jauh(node, '--verify-binlog-checksum', '--base64-output=DECODE-ROWS', b),
                               stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=300, check=False)
            if r.returncode:
                pesan = ' '.join(r.stderr.split())[:300]
                return f"{'rusak' if TANDA_RUSAK.search(pesan) else 'tidak terperiksa'}: {b}, {pesan}"
    except (subprocess.TimeoutExpired, Gagal) as e:
        return f'tidak terperiksa: {e}'
    return 'utuh'


def daftar_backup():
    """Ringkasan semua backup yang utuh, dari yang paling lama."""
    return [json.loads((d / 'ringkasan.json').read_text(encoding='utf-8'))
            for d in sorted(FOLDER.iterdir()) if d.is_dir() and not d.name.startswith('.')]


def mysqlsh_util(ip, login, *perintah, batas=600):
    return jalankan(['mysqlsh', f'--defaults-extra-file={login}', '--no-wizard', '--mysql', '-h', ip, '--', 'util',
                     *map(str, perintah), '--threads=2', '--showProgress=false'], batas)


def dump(sumber, tujuan):
    """Salin satu database dari satu node, konsisten pada satu titik waktu, beserta checksum isinya."""
    mysqlsh_util(sumber['ip'], K['login_backup'], 'dump-schemas', DB, f'--outputUrl={tujuan}', '--checksum=true',
                 f"--maxRate={K['laju_maks']}")
    meta = json.loads((tujuan / '@.json').read_text(encoding='utf-8'))
    if not (tujuan / '@.done.json').exists() or not meta.get('gtidExecuted') or meta.get('gtidExecutedInconsistent'):
        raise Gagal('dump tidak lengkap atau tidak konsisten')
    return meta['gtidExecuted'].replace('\n', '')


def checksum_dump(folder):
    """{tabel: (jumlah baris, checksum)} menurut mysqlsh. Rumusnya XOR dari SHA-256 tiap baris, jadi checksum satu tabel
    = XOR checksum semua potongannya, tidak bergantung pada cara tabel itu dipotong saat dump."""
    hasil = {}
    for schema in json.loads((folder / '@.checksums.json').read_text(encoding='utf-8'))['data'].values():
        for tabel, isi in schema.items():
            potongan = [p for partisi in isi['partitions'].values() for p in partisi.values()]
            xor = 0
            for p in potongan:
                xor ^= int(p['checksum'], 16)
            hasil[tabel] = (sum(p['count'] for p in potongan), xor)
    return hasil


def buang_lama():
    """Sisakan salinan terbaru, ditambah salinan terakhir dari tiap hari yang punya backup."""
    nama = [b['nama'] for b in daftar_backup()]
    per_hari = {n[:8]: n for n in nama}  # nama = YYYYMMDD-HHMMSS; yang terakhir di hari itu menimpa yang lain
    simpan = set(nama[-K['simpan_terbaru']:]) | set(sorted(per_hari.values())[-K['simpan_harian']:])
    for n in nama:
        if n not in simpan:
            shutil.rmtree(FOLDER / n)
            cetak('INFO', f'salinan lama {n} dibuang')


def backup(_):
    kunci()
    mulai = time.time()
    for sisa in FOLDER.glob('.sementara-*'):  # sisa backup yang terputus (mis. VM mati di tengah jalan)
        shutil.rmtree(sisa)
        cetak('INFO', f'sisa backup yang terputus dibuang: {sisa.name}')
    nodes = node_aktif()
    binlog = {n['name']: periksa_binlog(n) for n in nodes}
    for nama, hasil in binlog.items():
        if hasil != 'utuh':
            cetak('WARN', f'binlog {nama} {hasil}')
        if hasil.startswith('rusak'):
            cetak('WARN', f'isi ulang {nama} dari node lain: db-recover.yml -e db_recover_reclone={nama} '
                          '-e db_recover_reclone_online=true')
    utuh = ', '.join(sorted(n for n, h in binlog.items() if h == 'utuh'))
    cetak('INFO', f"binlog utuh: {utuh or '-'} ({time.time() - mulai:.0f} s)")

    # Node dengan binlog bermasalah dicoba paling akhir. Kalau sumbernya mati di tengah jalan, diulang dari node lain.
    for sumber in sorted(nodes, key=lambda n: (binlog[n['name']] != 'utuh', n['peran'] == 'PRIMARY')):
        if sumber['peran'] == 'PRIMARY':
            cetak('WARN', 'tidak ada SECONDARY yang bisa dipakai, backup diambil dari PRIMARY')
        nama = datetime.now().strftime('%Y%m%d-%H%M%S')
        kerja = FOLDER / f'.sementara-{nama}'
        kerja.mkdir(mode=0o700)
        t = time.time()
        try:
            gtid = dump(sumber, kerja / 'dump')
        except Gagal as e:
            shutil.rmtree(kerja)
            cetak('WARN', f"dump dari {sumber['name']} gagal, salinan setengah jadi dibuang: {e}")
            continue
        break
    else:
        raise Gagal('backup gagal dari semua node')

    ringkasan = {
        'nama': nama, 'waktu': datetime.now().isoformat(timespec='seconds'), 'sumber': sumber['name'], 'gtid': gtid,
        'baris': sum(b for b, _ in checksum_dump(kerja / 'dump').values()), 'detik': round(time.time() - t, 1),
        'ukuran': sum(f.stat().st_size for f in kerja.rglob('*') if f.is_file()), 'binlog': binlog,
    }
    (kerja / 'ringkasan.json').write_text(json.dumps(ringkasan, indent=1), encoding='utf-8')
    os.rename(kerja, FOLDER / nama)  # baru sekarang dianggap backup: nama tanpa ".sementara" selalu berarti utuh
    cetak('CHANGED', f"backup {nama} dari {sumber['name']}: {angka(ringkasan['baris'])} baris, "
                     f"{ringkasan['ukuran'] / 1e6:.1f} MB, {ringkasan['detik']} s")
    buang_lama()


def umur_data(_):
    kunci()
    utama = primary(node_aktif())
    batas = satu(utama['ip'], f"SELECT NOW(3) - INTERVAL {K['umur_hari']} DAY")
    total = 0
    while True:  # sedikit demi sedikit, supaya tidak ada satu transaksi besar yang menahan laporan drone
        n = int(satu(utama['ip'], f"DELETE FROM `{DB}`.{TABEL} WHERE created_at < '{batas}' ORDER BY created_at "
                                  f"LIMIT {K['umur_per_langkah']}; SELECT ROW_COUNT()", K['login_umur_data']))
        total += n
        if n < K['umur_per_langkah']:
            break
        time.sleep(0.2)
    cetak('CHANGED' if total else 'OK', f"{angka(total)} laporan dihapus karena lebih tua dari {K['umur_hari']} hari "
                                        f"(dibuat sebelum {batas[:19]})")


def status(_):
    semua = daftar_backup()
    if not semua:
        cetak('STATUS', 'PERINGATAN: belum ada backup')
        return
    b = semua[-1]
    menit = int((datetime.now() - datetime.fromisoformat(b['waktu'])).total_seconds() // 60)
    umur = f'{menit} menit' if menit < 120 else f'{menit // 60} jam' if menit < 2880 else f'{menit // 1440} hari'
    cetak('STATUS', f"backup terakhir {b['waktu'].replace('T', ' ')} ({umur} lalu): {angka(b['baris'])} baris dari "
                    f"{b['sumber']}; {len(semua)} salinan tersimpan")
    for nama, hasil in b['binlog'].items():
        if hasil != 'utuh':
            cetak('STATUS', f'PERINGATAN: binlog {nama} {hasil[:120]} (rincian di ctrl: journalctl -u gcs-backup)')
    if subprocess.run(['systemctl', 'is-active', '-q', 'gcs-backup.timer'], check=False).returncode:
        cetak('STATUS', 'PERINGATAN: jadwal backup (gcs-backup.timer) mati')
    for unit in ('gcs-backup', 'gcs-umur-data'):
        if not subprocess.run(['systemctl', 'is-failed', '-q', unit], check=False).returncode:
            cetak('STATUS', f'PERINGATAN: {unit} terakhir kali gagal (rincian di ctrl: journalctl -u {unit})')


# ---------------------------------------------------------------- akun DB

def akun(_):
    """Dua akun dengan hak sekecil mungkin. Dibuat ulang kalau hak atau passwordnya tidak lagi sesuai."""
    admin = login_admin()
    utama = primary(node_aktif(admin))
    hak = {
        # Membaca satu database, plus yang dibutuhkan dump yang konsisten dan pembacaan binlog.
        'login_backup': ['RELOAD, REPLICATION SLAVE, REPLICATION CLIENT ON *.*', 'BACKUP_ADMIN ON *.*',
                         f'SELECT, SHOW VIEW, EVENT, TRIGGER ON `{DB}`.*',
                         'SELECT ON `performance_schema`.`replication_group_members`',
                         # mysqlsh memeriksa role akunnya sendiri. mysql.user (berisi hash password) tidak dibutuhkan.
                         'SELECT ON `mysql`.`role_edges`', 'SELECT ON `mysql`.`default_roles`'],
        # Menghapus baris satu tabel. SELECT perlu karena yang dihapus dipilih menurut created_at.
        'login_umur_data': [f'SELECT, DELETE ON `{DB}`.`{TABEL}`'],
    }
    for kunci_login, daftar in hak.items():
        isi = configparser.ConfigParser(interpolation=None)
        isi.read(K[kunci_login])
        user, password = isi['client']['user'], isi['client']['password']
        siapa = f"'{user}'@'{K['db_host']}'"
        if satu(utama['ip'], 'SELECT COUNT(*) FROM mysql.user '
                             f"WHERE user = '{user}' AND host = '{K['db_host']}'", admin) == '1':
            punya = {rapikan(b[0]) for b in sql(utama['ip'], f'SHOW GRANTS FOR {siapa}', admin)}
            try:
                bisa_masuk = satu(utama['ip'], 'SELECT 1', K[kunci_login]) == '1'
            except Gagal:
                bisa_masuk = False
            if bisa_masuk and punya - {rapikan('GRANT USAGE ON *.* TO')} == {rapikan(f'GRANT {h} TO') for h in daftar}:
                cetak('OK', f'akun {user} sudah ada dengan hak yang sesuai')
                continue
        sql(utama['ip'], f"DROP USER IF EXISTS {siapa}; CREATE USER {siapa} IDENTIFIED BY '{password}';"
            + ''.join(f'GRANT {h} TO {siapa};' for h in daftar), admin)
        cetak('CHANGED', f'akun {user} dibuat, hanya bisa dipakai dari {K["db_host"]}')


def rapikan(grant):
    """'GRANT B, A ON x TO y' -> ({'A', 'B'}, 'x'), supaya urutan penulisan hak tidak berpengaruh."""
    hak, objek = re.match(r'GRANT (.+) ON (\S+) TO', grant).groups()
    return frozenset(hak.split(', ')), objek


# ---------------------------------------------------------------- mencari penghapusan di binlog

# TRUNCATE dan DROP tidak mencatat baris yang hilang di binlog, hanya perintahnya.
PENGOSONG = re.compile(
    r'\b(?:TRUNCATE(?:\s+TABLE)?|DROP\s+(?:TABLE|DATABASE|SCHEMA)(?:\s+IF\s+EXISTS)?)\s+([^;/]+)', re.I)


def mengosongkan(perintah, pakai):
    """Apakah perintah ini mengosongkan tabel telemetry? `pakai` = database yang sedang dipilih dengan USE."""
    m = PENGOSONG.search(perintah)
    sasaran = {nama.strip().replace('`', '') for nama in m[1].split(',')} if m else set()
    return bool(sasaran & {DB, f'{DB}.{TABEL}', TABEL if pakai == DB else DB})


def baca_transaksi(argv, kolom=None):
    """Baca keluaran mysqlbinlog, hasilkan satu dict per transaksi. Baris yang dihapus hanya terbaca dengan --verbose;
    `kolom` = {nama kolom: nomor urutnya}, karena binlog mencatat kolom dengan nomor."""
    kolom = kolom or {}
    p = subprocess.Popen([*argv, '--base64-output=DECODE-ROWS'], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         text=True)
    t, posisi, akhir, pakai, perintah, hapus = None, 0, 0, '', '', False
    try:
        for b in p.stdout:
            if b.startswith('### '):  # isi baris data
                if b.startswith(('### DELETE', '### INSERT', '### UPDATE')):
                    hapus = b.rstrip() == f'### DELETE FROM `{DB}`.`{TABEL}`'
                    t['baris'] += hapus
                elif hapus and b.startswith('###   @'):
                    no, nilai = b[7:].split('=', 1)
                    if no == kolom.get('id'):
                        t['id'].append(int(nilai))
                    elif no == kolom.get('created_at'):
                        t['dibuat'].append(float(nilai))
            elif b.startswith('# at '):
                posisi = int(b[5:])
            elif b.startswith('#') and ' server id ' in b:  # kepala tiap kejadian di binlog
                akhir = int(re.search(r'end_log_pos (\d+)', b)[1])
                if '\tGTID\t' in b:  # transaksi baru
                    if t:
                        yield t
                    t = {'gtid': '', 'waktu': datetime.strptime(b[1:16], '%y%m%d %H:%M:%S'), 'awal': posisi,
                         'sesudah': 0, 'perintah': '', 'baris': 0, 'id': [], 'dibuat': []}
            elif not b.startswith('#'):  # perintah SQL, bisa beberapa baris sampai tanda penutupnya
                perintah += b
                if b.rstrip().endswith('/*!*/;'):
                    if perintah.startswith('use `'):
                        pakai = perintah.split('`')[1]
                    elif t and not t['gtid'] and perintah.startswith('SET @@SESSION.GTID_NEXT='):
                        t['gtid'] = perintah.split("'")[1]
                    elif t and mengosongkan(perintah, pakai):
                        t['perintah'], t['sesudah'] = ' '.join(perintah.split('/*')[0].split()), akhir
                    perintah = ''
        if t:
            yield t
        galat = p.stderr.read().strip()
        if p.wait():
            raise Gagal(f'binlog tidak bisa dibaca: {galat[-300:]}')
    finally:  # juga kalau pemanggilnya berhenti di tengah jalan
        p.kill()
        p.wait()


def cari_hapus(node, jam):
    """Transaksi yang menghapus laporan, dibaca dari binlog satu node, dari yang paling lama."""
    kolom = dict(sql(node['ip'], 'SELECT COLUMN_NAME, ORDINAL_POSITION FROM information_schema.COLUMNS '
                                 f"WHERE TABLE_SCHEMA = '{DB}' AND TABLE_NAME = '{TABEL}'"))
    sejak = (datetime.now() - timedelta(hours=jam)).strftime('%Y-%m-%d %H:%M:%S')
    baca = binlog_jauh(node, '--verbose', f'--start-datetime={sejak}', *daftar_binlog(node))
    hasil = [t for t in baca_transaksi(baca, kolom) if t['baris'] or t['perintah']]
    for t in hasil:
        # Penghapusan rutin: semua barisnya sudah melewati batas umur saat dihapus.
        t['rutin'] = bool(t['dibuat']) and max(t['dibuat']) < t['waktu'].timestamp() - K['umur_hari'] * 86400 + 60
        t['rinci'] = t['perintah'] or f"{angka(t['baris'])} baris" + (
            f", id {min(t['id'])} sampai {max(t['id'])}" if t['id'] else '')
    return hasil


def binlog_terpanjang(nodes):
    """Node yang binlog-nya paling jauh ke belakang. Node yang pernah diisi ulang lewat clone hanya punya binlog sejak
    saat itu, jadi penghapusan sebelumnya tidak terlihat di sana."""
    terbuang = {n['name']: satu(n['ip'], "SELECT REPLACE(@@global.gtid_purged, '\\n', '')") for n in nodes}
    for n in nodes:
        if all(gtid_termuat(n['ip'], terbuang[n['name']], lain) for lain in terbuang.values()):
            return n
    return nodes[0]


def cari(a):
    node = binlog_terpanjang(node_aktif())
    hasil = cari_hapus(node, a.jam)
    cetak('INFO', f"{len(hasil)} penghapusan dalam {a.jam} jam terakhir menurut binlog {node['name']}"
                  + (' (terbaru di bawah). Pilih salah satu GTID untuk -e sebelum=...' if hasil else ''))
    for t in hasil:
        cetak('RUTIN' if t['rutin'] else 'HAPUS', f"{t['waktu']}  {t['rinci']}  GTID {t['gtid']}"
              + ('  (batas umur data)' if t['rutin'] else ''))


# ---------------------------------------------------------------- membuka backup di schema terpisah

def buka_backup(b, utama, admin):
    """Muat satu backup ke schema terpisah di PRIMARY, lalu cocokkan isinya dengan checksum saat backup dibuat. Tidak
    ditulis ke binlog (skipBinlog), jadi schema ini tidak tersalin ke node lain."""
    if PULIH == DB:
        raise Gagal('schema pemulihan tidak boleh sama dengan database aplikasi')
    tutup_backup(utama, admin)
    sql(utama['ip'], 'SET GLOBAL local_infile = 1', admin)  # bawaan MySQL mati; hanya dinyalakan selama memuat
    try:
        mysqlsh_util(utama['ip'], admin, 'load-dump', FOLDER / b['nama'] / 'dump', f'--schema={PULIH}',
                     '--skipBinlog=true', '--progressFile=', batas=900)
    finally:
        sql(utama['ip'], 'SET GLOBAL local_infile = 0', admin)
    # Pencocokan bawaan mysqlsh (load-dump --checksum) tidak bisa dipakai: kalau nama schema tujuannya lain, mysqlsh
    # 8.4.10 gagal, atau diam-diam tidak memeriksa apa pun. Jadi checksum schema ini dihitung lagi oleh mysqlsh dengan
    # rumus yang sama (ddlOnly: tanpa menulis data; consistent=false: tanpa mengunci PRIMARY), lalu dibandingkan.
    hitung = Path(RUANG.name) / 'checksum'
    shutil.rmtree(hitung, ignore_errors=True)
    mysqlsh_util(utama['ip'], admin, 'dump-schemas', PULIH, f'--outputUrl={hitung}', '--ddlOnly=true',
                 '--checksum=true', '--consistent=false')
    if checksum_dump(hitung) != checksum_dump(FOLDER / b['nama'] / 'dump'):
        raise Gagal(f"isi backup {b['nama']} setelah dimuat tidak cocok dengan checksum saat backup dibuat")


def tutup_backup(utama, admin):
    sql(utama['ip'], f"SET sql_log_bin = 0; DROP DATABASE IF EXISTS `{PULIH}`; "
                     f"DROP USER IF EXISTS '{AKUN_PULIH}'@'{K['db_host']}'", admin, 120)


def sidik_jari(ip, schema, syarat, login):
    """Jumlah baris dan SHA-256 dari isi tabel, urut id."""
    p = subprocess.Popen(['mysql', f'--defaults-extra-file={login}', '-h', ip, '-NB', '--quick', '-e',
                          f'SELECT * FROM `{schema}`.{TABEL} WHERE {syarat} ORDER BY id'], stdout=subprocess.PIPE)
    h, baris = hashlib.sha256(), 0
    for blok in iter(lambda: p.stdout.read(1 << 16), b''):
        h.update(blok)
        baris += blok.count(b'\n')
    if p.wait():
        raise Gagal(f'isi {schema}.{TABEL} di {ip} tidak bisa dibaca')
    return baris, h.hexdigest()


def uji(_):
    """Bukti bahwa backup terakhir bisa dipulihkan dan isinya sama dengan tabel asli di semua node."""
    kunci()
    admin = login_admin()
    semua = daftar_backup()
    if not semua:
        raise Gagal('belum ada backup')
    b, nodes = semua[-1], node_aktif()
    utama = primary(nodes)
    mulai = time.time()
    buka_backup(b, utama, admin)
    try:
        lama_muat = time.time() - mulai
        maks = satu(utama['ip'], f'SELECT COALESCE(MAX(id), 0) FROM `{PULIH}`.{TABEL}', admin)
        # Dua hal yang wajar membuat tabel asli berbeda: laporan lama yang sudah melewati batas umur, dan laporan yang
        # sedang ditulis tepat saat backup dibuat (id-nya sudah ada, datanya belum). Keduanya dikecualikan.
        batas = satu(utama['ip'], f"SELECT NOW(3) - INTERVAL {K['umur_hari']} DAY", admin)
        syarat = f"id <= {maks} AND created_at >= '{batas}'"
        bersamaan = [r[0] for r in sql(utama['ip'], f'SELECT id FROM `{DB}`.{TABEL} WHERE {syarat} AND id NOT IN '
                                                    f'(SELECT id FROM `{PULIH}`.{TABEL})', admin)]
        if len(bersamaan) > 20:
            raise Gagal(f'{angka(len(bersamaan))} laporan ada di tabel asli tetapi tidak ada di backup')
        if bersamaan:
            cetak('INFO', f'{len(bersamaan)} laporan ditulis tepat saat backup dibuat, jadi belum ikut (ada di binlog)')
            syarat += f" AND id NOT IN ({','.join(bersamaan)})"
        baris, sidik = sidik_jari(utama['ip'], PULIH, syarat, admin)
        beda = [n['name'] for n in nodes if sidik_jari(n['ip'], DB, syarat, admin) != (baris, sidik)]
        if beda:
            raise Gagal(f"isi backup {b['nama']} BERBEDA dengan tabel asli di {', '.join(beda)}")
        semua_node = ', '.join(sorted(n['name'] for n in nodes))
        cetak('OK', f"backup {b['nama']} dibuka di {PULIH} dalam {lama_muat:.1f} s: {angka(baris)} baris, SHA-256 "
                    f'{sidik[:16]}..., sama persis dengan {DB}.{TABEL} di {semua_node}')
    finally:
        tutup_backup(utama, admin)


# ---------------------------------------------------------------- pemulihan sampai sesaat sebelum satu transaksi

def gtid_sebelum(node, berkas):
    """GTID yang sudah ada sebelum satu berkas binlog dimulai (dicatat MySQL di awal tiap berkas)."""
    for b in sql(node['ip'], f"SHOW BINLOG EVENTS IN '{berkas}' LIMIT 3"):
        if b[2] == 'Previous_gtids':
            return b[5].replace('\\n', '')
    return ''


def pilih_binlog(nodes, dari, gtid):
    """Node dan berkas binlog yang memuat semua perubahan sejak backup (`dari`) sampai transaksi `gtid`."""
    for n in nodes:
        punya, terbuang = sql(n['ip'], "SELECT REPLACE(@@global.gtid_executed, '\\n', ''), "
                                       "REPLACE(@@global.gtid_purged, '\\n', '')")[0]
        if not gtid_termuat(n['ip'], gtid, punya) or not gtid_termuat(n['ip'], terbuang, dari):
            continue
        berkas = []
        for b in reversed(daftar_binlog(n)):
            awal = gtid_sebelum(n, b)
            if berkas or not gtid_termuat(n['ip'], gtid, awal):  # transaksinya ada di berkas ini, atau sudah lewat
                berkas.insert(0, b)
            if berkas and gtid_termuat(n['ip'], awal, dari):
                return n, berkas
    raise Gagal('tidak ada node yang binlog-nya masih lengkap sejak backup itu sampai transaksi tersebut')


def batas_putar(folder, berkas, dari, gtid):
    """Bagian binlog yang perlu diputar: (berkas, posisi awal, posisi akhir). Posisi akhir = awal transaksi `gtid`.

    Kalau sebelum itu tabelnya pernah dikosongkan (TRUNCATE/DROP), laporan sebelum itu tidak berpengaruh lagi: pemutaran
    dimulai sesudahnya, dengan tabel kosong. Perintahnya sendiri tidak bisa diandalkan ikut diputar, karena mysqlbinlog
    melewati perintah yang dijalankan tanpa USE."""
    pertama, awal = 0, None
    for i, b in enumerate(berkas):
        for t in baca_transaksi(['mysqlbinlog', '--no-defaults', f'--exclude-gtids={dari}', os.path.join(folder, b)]):
            if t['gtid'] == gtid:
                return berkas[pertama:], awal, t['awal']
            if t['perintah']:
                pertama, awal = i, t['sesudah']
    raise Gagal(f'transaksi {gtid} tidak ditemukan di {", ".join(berkas)}')


def gabungkan(keluaran, per=1000):
    """Satukan transaksi kecil dari mysqlbinlog: satu commit per `per` transaksi. Setiap commit menunggu disk, dan tiap
    laporan drone adalah satu transaksi, jadi tanpa ini lamanya pemutaran = jumlah laporan x waktu tulis disk.

    Transaksi baru diteruskan setelah lengkap sampai COMMIT. Yang terpotong (node mati saat menulisnya) dibuang, seperti
    yang dilakukan MySQL. Kalau pemutaran gagal di tengah jalan, seluruh pemulihan batal, jadi hasilnya tidak pernah
    setengah-setengah."""
    penutup, perintah, transaksi, belum = b';', [], None, 0
    yield b'SET autocommit = 0;\n'
    for baris in keluaran:
        if not perintah and (baris.startswith(b'#') or not baris.strip()):
            continue
        perintah.append(baris)
        if not (perintah[0].startswith(b'DELIMITER ') or baris.rstrip().endswith(penutup)):
            continue  # satu perintah bisa beberapa baris
        teks, perintah = b''.join(perintah), []
        isi = teks.split(b'/*', 1)[0].strip()
        if isi == b'BEGIN':  # BEGIN tidak diteruskan: perintah itu sendiri men-commit yang sebelumnya
            transaksi = []
        elif isi == b'ROLLBACK':
            transaksi = None
        elif isi == b'COMMIT':
            yield from transaksi or ()
            transaksi, belum = None, belum + 1
        elif transaksi is not None:
            transaksi.append(teks)
        elif teks.startswith((b'SET TIMESTAMP=', b'SET @@session.')):
            yield teks
        elif not teks.startswith(b'SET @@SESSION.GTID_NEXT'):  # ditolak MySQL di tengah transaksi, dan tidak dipakai
            if belum:  # perintah lain (mis. ALTER TABLE) dijalankan di antara dua transaksi, bukan di dalamnya
                yield b'COMMIT' + penutup + b'\n'
                belum = 0
            yield teks
            if teks.startswith(b'DELIMITER '):
                penutup = teks.split()[1]
        if belum == per:
            yield b'COMMIT' + penutup + b'\n'
            belum = 0
    yield b'COMMIT' + penutup + b'\n'


def putar_ulang(folder, berkas, dari, awal, akhir, utama, admin):
    """Jalankan lagi semua perubahan sejak backup, berhenti tepat sebelum posisi `akhir`, di schema pemulihan.

    --rewrite-db mengarahkan perubahan baris ke schema pemulihan, tetapi TIDAK mengubah perintah yang menyebut nama
    database langsung (ALTER TABLE gcs.telemetry). Karena itu dipakai akun sementara yang hanya punya hak di schema
    pemulihan: perintah seperti itu ditolak MySQL, dan tabel asli tidak mungkin tersentuh."""
    password = secrets.token_hex(16)
    siapa = f"'{AKUN_PULIH}'@'{K['db_host']}'"
    sql(utama['ip'], 'SET sql_log_bin = 0; ' + (f'TRUNCATE `{PULIH}`.{TABEL}; ' if awal else '')
        + f"DROP USER IF EXISTS {siapa}; CREATE USER {siapa} IDENTIFIED BY '{password}'; "
          f'GRANT ALL ON `{PULIH}`.* TO {siapa}; '
          f'GRANT REPLICATION_APPLIER, SESSION_VARIABLES_ADMIN ON *.* TO {siapa}', admin)
    with tempfile.TemporaryFile() as galat_baca, tempfile.TemporaryFile() as galat_tulis:
        baca = subprocess.Popen(['mysqlbinlog', '--no-defaults', f'--rewrite-db={DB}->{PULIH}', f'--database={PULIH}',
                                 '--skip-gtids', '--disable-log-bin', f'--exclude-gtids={dari}',
                                 *([f'--start-position={awal}'] if awal else []), f'--stop-position={akhir}',
                                 *[os.path.join(folder, b) for b in berkas]], stdout=subprocess.PIPE, stderr=galat_baca)
        tulis = subprocess.Popen(['mysql', f'--defaults-extra-file={berkas_login(AKUN_PULIH, password)}', '-h',
                                  utama['ip'], '--binary-mode'], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                 stderr=galat_tulis)
        batas = threading.Timer(3600, tulis.kill)
        batas.start()
        try:
            with contextlib.suppress(BrokenPipeError), tulis.stdin:  # MySQL berhenti duluan: alasannya dibaca di bawah
                tulis.stdin.writelines(gabungkan(baca.stdout))
            if tulis.wait():
                raise Gagal('pemutaran binlog dihentikan MySQL, tabel asli tidak tersentuh: '
                            + (ekor(galat_tulis) or 'tidak selesai dalam 1 jam'))
            if baca.wait():
                raise Gagal(f'mysqlbinlog: {ekor(galat_baca)}')
        finally:
            batas.cancel()
            for p in (baca, tulis):
                p.kill()
                p.wait()


def ekor(berkas):
    berkas.seek(0)
    return berkas.read().decode(errors='replace').strip()[-300:]


KOLOM = f"""SELECT COALESCE(GROUP_CONCAT(COLUMN_NAME, ' ', COLUMN_TYPE ORDER BY ORDINAL_POSITION), '')
  FROM information_schema.COLUMNS WHERE TABLE_NAME = '{TABEL}' AND TABLE_SCHEMA = """

# Laporan yang ada sesaat sebelum kejadian tetapi sekarang tidak ada lagi. Laporan dianggap masih ada kalau:
#   1. baris asli dengan id yang sama memang laporan itu, atau
#   2. nomor uniknya (msg_id) ada dengan id lain: dikirim ulang drone, atau sudah dikembalikan dengan id baru, atau
#   3. laporan tanpa msg_id: ada kembarannya (drone dan waktu sama) yang bukan laporan lama, berarti sudah dikembalikan
#      dengan id baru. Tanpa ini, pemulihan yang diulang akan menggandakan laporan lama.
# id_terpakai: id-nya kini dipakai laporan lain (setelah TRUNCATE, id mulai lagi dari 1), jadi perlu id baru.
# READ COMMITTED: tanpa kunci di tabel asli, laporan drone yang sedang masuk tidak tertahan.
HILANG = f"""SET sql_log_bin = 0; SET SESSION transaction_isolation = 'READ-COMMITTED';
DROP TABLE IF EXISTS `{PULIH}`.hilang;
CREATE TABLE `{PULIH}`.hilang (id BIGINT UNSIGNED NOT NULL PRIMARY KEY, id_terpakai TINYINT NOT NULL)
SELECT p.id, t.id IS NOT NULL AS id_terpakai FROM `{PULIH}`.{TABEL} p LEFT JOIN `{DB}`.{TABEL} t ON t.id = p.id
WHERE p.created_at >= NOW(3) - INTERVAL {K['umur_hari']} DAY
  AND (t.id IS NULL OR t.drone_id <> p.drone_id OR t.created_at <> p.created_at)
  AND NOT EXISTS (SELECT 1 FROM `{DB}`.{TABEL} m WHERE m.msg_id = p.msg_id)
  AND NOT EXISTS (SELECT 1 FROM `{DB}`.{TABEL} m WHERE p.msg_id IS NULL AND m.msg_id IS NULL
                  AND m.drone_id = p.drone_id AND m.created_at = p.created_at
                  AND NOT EXISTS (SELECT 1 FROM `{PULIH}`.{TABEL} o
                                  WHERE o.id = m.id AND o.drone_id = m.drone_id AND o.created_at = m.created_at));
SELECT COUNT(*), COALESCE(SUM(id_terpakai), 0) FROM `{PULIH}`.hilang"""


def lompati_id(utama, admin):
    """Setelah TRUNCATE, id mulai lagi dari 1, jadi laporan yang sedang masuk terus mengambil id milik laporan lama yang
    mau dikembalikan. Karena itu id berikutnya dilompatkan dulu melewati semua id lama; sesudahnya tidak bentrok."""
    sekarang, dulu = (int(satu(utama['ip'], f'SELECT COALESCE(MAX(id), 0) FROM `{s}`.{TABEL}', admin))
                      for s in (DB, PULIH))
    if sekarang < dulu:
        sql(utama['ip'], f'ALTER TABLE `{DB}`.{TABEL} AUTO_INCREMENT = {dulu + 1}', admin)


def kembalikan(utama, admin, kolom):
    """Salin baris yang hilang ke tabel asli, per 1.000 baris. Ditulis ke binlog, jadi tersalin ke semua node."""
    for terpakai, isi in ((0, kolom), (1, [k for k in kolom if k != 'id'])):
        ids = [int(r[0]) for r in sql(utama['ip'], f'SELECT id FROM `{PULIH}`.hilang WHERE id_terpakai = {terpakai} '
                                                   'ORDER BY id', admin)]
        for i in range(0, len(ids), 1000):
            bagian = ids[i:i + 1000]
            sql(utama['ip'], "SET SESSION transaction_isolation = 'READ-COMMITTED'; "
                f"INSERT INTO `{DB}`.{TABEL} ({', '.join(isi)}) SELECT {', '.join('p.' + k for k in isi)} "
                f'FROM `{PULIH}`.{TABEL} p JOIN `{PULIH}`.hilang h ON h.id = p.id '
                f'WHERE h.id_terpakai = {terpakai} AND h.id BETWEEN {bagian[0]} AND {bagian[-1]}', admin)


def pulihkan(a):
    kunci()
    admin = login_admin()
    mulai = time.time()
    nodes = node_aktif()
    utama = primary(nodes)
    gtid = a.sebelum
    if gtid == 'terakhir':
        pilihan = [t for t in cari_hapus(binlog_terpanjang(nodes), 24) if not t['rutin']]
        if not pilihan:
            raise Gagal('tidak ada penghapusan dalam 24 jam terakhir')
        gtid = pilihan[-1]['gtid']
        cetak('INFO', f"penghapusan terakhir: {pilihan[-1]['waktu']}, {pilihan[-1]['rinci']}, GTID {gtid}")
    if gtid:
        if not re.fullmatch(r'[0-9a-f-]{36}:\d+', gtid):
            raise Gagal(f'GTID tidak valid: {gtid} (lihat daftarnya: restore.yml tanpa argumen)')
        layak = [b for b in daftar_backup() if not gtid_termuat(utama['ip'], gtid, b['gtid'])]
    else:
        layak = [b for b in daftar_backup() if a.backup in (b['nama'], 'terakhir')]
    if not layak:
        raise Gagal('tidak ada backup dari sebelum transaksi itu' if gtid else f'backup {a.backup} tidak ada')
    b = layak[-1]
    isi_backup = f"backup {b['nama']} ({angka(b['baris'])} baris)"

    with tempfile.TemporaryDirectory(prefix='gcs-pulih-', dir='/var/tmp') as folder:
        if gtid:
            sumber, berkas = pilih_binlog(nodes, b['gtid'], gtid)
            cetak('INFO', f"{isi_backup} + {len(berkas)} berkas binlog dari {sumber['name']}")
            jalankan(binlog_jauh(sumber, '--raw', f'--result-file={folder}/', *berkas), 600)
            berkas, awal, akhir = batas_putar(folder, berkas, b['gtid'], gtid)
            if awal:
                cetak('INFO', 'tabel pernah dikosongkan sesudah backup itu; binlog diputar mulai sesudahnya, dengan '
                              'tabel kosong')
        else:
            cetak('INFO', f'{isi_backup} tanpa binlog: laporan sesudah backup itu tidak ikut')
        try:
            buka_backup(b, utama, admin)
            if satu(utama['ip'], f"{KOLOM}'{DB}'", admin) != satu(utama['ip'], f"{KOLOM}'{PULIH}'", admin):
                raise Gagal(f'tabel {DB}.{TABEL} tidak ada, atau susunan kolomnya berubah sejak backup itu dibuat. '
                            'Kalau tabelnya hilang, buat lagi dengan site.yml --tags db, lalu ulangi')
            if gtid:
                putar_ulang(folder, berkas, b['gtid'], awal, akhir, utama, admin)
            ada = satu(utama['ip'], f'SELECT COUNT(*) FROM `{PULIH}`.{TABEL}', admin)
            hilang, terpakai = map(int, sql(utama['ip'], HILANG, admin, 300)[0])
            cetak('INFO', f"{'keadaan sesaat sebelum transaksi itu' if gtid else 'isi backup itu'}: {angka(ada)} "
                          f'baris; {angka(hilang)} di antaranya sekarang tidak ada di {DB}.{TABEL}')
            if terpakai:
                cetak('INFO', f'{angka(terpakai)} baris akan mendapat id baru, karena id lamanya sudah dipakai '
                              'laporan lain')
            if not hilang:
                cetak('OK', 'tidak ada baris yang perlu dikembalikan')
            elif not a.terapkan:
                cetak('INFO', f'tabel asli BELUM diubah. Untuk mengembalikan {angka(hilang)} baris itu, ulangi dengan '
                              '-e terapkan=true')
            else:
                kolom = [r[0] for r in sql(utama['ip'], 'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE '
                         f"TABLE_SCHEMA = '{DB}' AND TABLE_NAME = '{TABEL}' ORDER BY ORDINAL_POSITION", admin)]
                lompati_id(utama, admin)
                hilang = int(sql(utama['ip'], HILANG, admin, 300)[0][0])  # dihitung lagi setelah id-nya aman
                kembalikan(utama, admin, kolom)
                if sql(utama['ip'], HILANG, admin, 300)[0][0] != '0':
                    raise Gagal('sebagian baris belum kembali; ulangi perintah yang sama')
                cetak('CHANGED', f'{angka(hilang)} baris dikembalikan ke {DB}.{TABEL} dalam '
                                 f'{time.time() - mulai:.1f} s')
        finally:
            tutup_backup(utama, admin)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest='perintah', required=True)
    for nama, fungsi in {'backup': backup, 'umur-data': umur_data, 'status': status, 'akun': akun, 'uji': uji}.items():
        s.add_parser(nama).set_defaults(fungsi=fungsi)
    c = s.add_parser('cari')
    c.add_argument('--jam', type=int, default=24)
    c.set_defaults(fungsi=cari)
    c = s.add_parser('pulihkan')
    pilih = c.add_mutually_exclusive_group(required=True)
    pilih.add_argument('--sebelum', metavar='GTID')
    pilih.add_argument('--backup', metavar='NAMA')
    c.add_argument('--terapkan', action='store_true')
    c.set_defaults(fungsi=pulihkan)
    a = p.parse_args()
    for sinyal in (signal.SIGTERM, signal.SIGHUP):  # dihentikan di tengah jalan: yang sementara tetap dibereskan
        signal.signal(sinyal, lambda nomor, _: sys.exit(128 + nomor))
    try:
        a.fungsi(a)
    except Gagal as e:
        cetak('FATAL', e)
        sys.exit(1)


if __name__ == '__main__':
    main()
