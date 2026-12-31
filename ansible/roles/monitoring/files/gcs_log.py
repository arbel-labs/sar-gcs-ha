#!/usr/bin/env python3
"""Log semua VM dalam satu urutan waktu. Dikelola Ansible (role monitoring), jalan di ctrl.

    gcs-log                                    50 baris terakhir dari semua VM
    gcs-log lb1 lb2 -p keepalived              hanya VM dan program tertentu
    gcs-log --sejak 10m                        10 menit terakhir (30s, 10m, 2h, 1d, atau jam: 12:30)
    gcs-log --sejak 12:30 --sampai 12:35:10
    gcs-log -f                                 terus tampilkan yang baru, sampai Ctrl+C

Jam semua VM mengikuti ctrl, jadi urutan kejadian antar-VM bisa dipercaya. Log yang tertahan selama ctrl mati tampil di
waktu kejadiannya, bukan di waktu sampainya.
"""
import argparse
import gzip
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

FOLDER = Path('/var/log/gcs')
BARIS = re.compile(r'(\S+) (\S+) (\S+) (\S+) *(.*)')
# MySQL menulis jamnya sendiri (UTC) dan nomor thread di depan tiap baris; jam yang dipakai adalah jam rsyslog.
JAM_MYSQL = re.compile(r'^\d{4}-\d\d-\d\dT[\d:.]+Z \d+ ')
WARNA = {'emerg': 31, 'alert': 31, 'crit': 31, 'err': 31, 'warning': 33}
SATUAN = {'s': 1, 'm': 60, 'h': 3600, 'd': 86400}


def waktu(teks):
    """'10m' = 10 menit yang lalu; '12:30' = hari ini jam 12:30; selain itu tanggal dan jam lengkap."""
    kini = datetime.now().astimezone()
    if m := re.fullmatch(r'(\d+)([smhd])', teks):
        return kini - timedelta(seconds=int(m[1]) * SATUAN[m[2]])
    if re.fullmatch(r'\d\d?:\d\d(:\d\d)?(\.\d+)?', teks):
        teks = f'{kini:%Y-%m-%d} {teks.zfill(5)}'
    try:
        return datetime.fromisoformat(teks).astimezone()
    except ValueError as e:
        raise argparse.ArgumentTypeError(f'waktu tidak dikenal: {teks} (contoh: 10m, 12:30)') from e


def berkas_log(sejak):
    """Berkas log yang mungkin berisi kejadian sejak waktu itu, termasuk yang sudah dirotasi."""
    for p in FOLDER.glob('*.log*'):
        if sejak is None or p.stat().st_mtime >= sejak.timestamp():
            yield p


def isi(p):
    with (gzip.open if p.suffix == '.gz' else open)(p, 'rt', encoding='utf-8', errors='replace') as f:
        return f.read().splitlines()


def urai(baris):
    """(waktu, VM, tingkat, program, pesan), atau None kalau barisnya tidak utuh."""
    m = BARIS.match(baris)
    try:
        return datetime.fromisoformat(m[1]), m[2], m[3], m[4], JAM_MYSQL.sub('', m[5].strip())
    except (TypeError, ValueError):
        return None


def pilih(baris, a):
    """Baris yang diminta, urut waktu. Baris yang sama persis berarti terkirim dua kali: cukup satu."""
    semua = filter(None, map(urai, set(baris)))
    return sorted(k for k in semua
                  if (not a.vm or k[1] in a.vm)
                  and (not a.program or k[3].lower().startswith(a.program.lower()))
                  and (a.sejak is None or k[0] >= a.sejak) and (a.sampai is None or k[0] <= a.sampai))


def cetak(kejadian, berwarna, tanggal=[None]):
    for t, vm, tingkat, program, pesan in kejadian:
        if t.date() != tanggal[0]:
            tanggal[0] = t.date()
            print(f'--- {t:%d-%m-%Y}')
        teks = f'{t:%H:%M:%S}.{t.microsecond // 1000:03d}  {vm:<5} {program:<16} {pesan}'
        print(f'\033[{WARNA[tingkat]}m{teks}\033[0m' if berwarna and tingkat in WARNA else teks)
    sys.stdout.flush()


def ikuti(a, berwarna):
    """Tampilkan baris baru tiap setengah detik. Yang datang bersamaan dari beberapa VM diurutkan dulu."""
    posisi = {p: p.stat().st_size for p in FOLDER.glob('*.log')}
    while True:
        time.sleep(0.5)
        baru = []
        for p in FOLDER.glob('*.log'):
            ukuran = p.stat().st_size
            if ukuran < posisi.get(p, 0):  # berkasnya baru saja dirotasi
                posisi[p] = 0
            if ukuran > posisi.get(p, 0):
                with open(p, 'rb') as f:
                    f.seek(posisi.get(p, 0))
                    utuh = f.read().rpartition(b'\n')[0]
                posisi[p] = posisi.get(p, 0) + len(utuh) + 1 if utuh else posisi.get(p, 0)
                baru += utuh.decode('utf-8', 'replace').splitlines()
        cetak(pilih(baru, a), berwarna)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('vm', nargs='*', help='nama VM (bawaan: semua)')
    ap.add_argument('-p', '--program', help='awal nama program, mis. keepalived, haproxy, mysqld, systemd')
    ap.add_argument('--sejak', type=waktu, help='mulai kapan')
    ap.add_argument('--sampai', type=waktu, help='sampai kapan')
    ap.add_argument('-n', type=int, default=50, help='banyaknya baris kalau --sejak tidak diisi (bawaan 50)')
    ap.add_argument('-f', '--ikuti', action='store_true', help='terus tampilkan yang baru')
    a = ap.parse_args()
    try:
        baris = [b for p in berkas_log(a.sejak) for b in isi(p)]
    except PermissionError:
        sys.exit('gcs-log: tidak boleh membaca /var/log/gcs. Jalankan sebagai anggota grup adm, atau dengan sudo.')
    kejadian = pilih(baris, a)
    berwarna = sys.stdout.isatty()
    cetak(kejadian if a.sejak else kejadian[-a.n:], berwarna)
    if a.ikuti:
        ikuti(a, berwarna)


if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
