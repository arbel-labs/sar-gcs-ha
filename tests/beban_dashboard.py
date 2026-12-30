"""Beban dashboard di database dan web server kalau dibuka 1 lalu 10 tab. Jalan di ctrl, hanya membaca:

  ./scripts/ctrl.sh python3 /vagrant/tests/beban_dashboard.py

Satu tab = satu GET api/status.php tiap detik lewat VIP, seperti poll() di app.js. Yang dihitung hanya query dari akun
aplikasi, jadi lalu lintas Router dan cluster tidak ikut (kecuali "baris dibaca", yang hanya ada per server: latarnya
±100/s). Matikan simulasi drone dan tutup tab dashboard dulu: keduanya memakai akun yang sama. Tiap langkah 60 detik
karena total laporan dihitung ulang sekali tiap menit; jendela yang lebih pendek bisa kebetulan tidak memuatnya."""
import argparse
import statistics
import threading
import time
import urllib.request

import klien
import matriks

# Sama dengan yang dihitung "Questions" di MySQL: perintah SQL saja, tanpa pembukaan dan penutupan sambungan.
# Baris diambil dari InnoDB, bukan dari SUM_ROWS_EXAMINED: COUNT(*) tanpa WHERE tidak tercatat di sana.
JUMLAH = ("SELECT IFNULL(SUM(COUNT_STAR), 0) FROM performance_schema.events_statements_summary_by_user_by_event_name "
          "WHERE USER = '{0}' AND EVENT_NAME LIKE 'statement/sql/%' "
          "UNION ALL SELECT IFNULL(SUM(TOTAL_CONNECTIONS), 0) FROM performance_schema.users WHERE USER = '{0}' "
          "UNION ALL SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME = 'Innodb_rows_read'")


def hitungan(inv):
    total = {'query': 0, 'sambungan': 0, 'baris': 0}
    for n in inv['dbs']:
        for nama, nilai in zip(total, matriks.sql(inv, n, JUMLAH.format(inv['app_user']))):
            total[nama] += int(nilai)
    cpu = {}
    for n in inv['webs']:
        a = [int(x) for x in matriks.di_node(inv['ip'][n], 'head -1 /proc/stat').stdout.split()[1:9]]
        cpu[n] = (sum(a) - a[3] - a[4], sum(a))
    return total, cpu


def tab(url, selesai, lama, gagal):
    while time.time() < selesai:
        t = time.time()
        try:
            with urllib.request.urlopen(url, timeout=5, context=klien.TLS) as r:
                r.read()
            lama.append((time.time() - t) * 1000)
        except OSError as e:
            gagal.append(str(e))
        time.sleep(max(0, 1 - (time.time() - t)))


def ukur(inv, url, jumlah, detik):
    lama, gagal = [], []
    (awal, cpu0), t0 = hitungan(inv), time.time()
    utas = [threading.Thread(target=tab, args=(url, t0 + detik, lama, gagal)) for _ in range(jumlah)]
    for u in utas:
        u.start()
        time.sleep(1 / jumlah)
    for u in utas:
        u.join()
    (akhir, cpu1), d = hitungan(inv), time.time() - t0
    laju = {k: (akhir[k] - awal[k]) / d for k in awal}
    cpu = [100 * (cpu1[n][0] - cpu0[n][0]) / (cpu1[n][1] - cpu0[n][1]) for n in inv['webs']]
    print(f"{jumlah:2} tab: {laju['query']:6.1f} query/s, {laju['baris']:9,.0f} baris dibaca/s, {laju['sambungan']:4.1f} "
          f"sambungan DB/s; CPU web {', '.join(f'{c:.0f}%' for c in cpu)}; balasan median {statistics.median(lama):.0f} ms, "
          f"terlama {max(lama):.0f} ms; {len(lama)} jawaban, {len(gagal)} gagal", flush=True)
    return laju


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--tab', default='1,10', help='jumlah tab tiap langkah')
    p.add_argument('--detik', type=int, default=60, help='lama tiap langkah')
    p.add_argument('--alamat', default='api/status.php')
    a = p.parse_args()
    matriks.CONTROL_DIR.mkdir(mode=0o700, exist_ok=True)
    inv = matriks.read_inventory()
    url = f"https://{inv['vip']}/{a.alamat}"
    # Pemanasan: jawaban pertama tiap web server selalu menghitung total dari awal, dan itu bukan keadaan sehari-hari.
    tab(url, time.time() + 2 * len(inv['webs']), [], [])
    hasil = [ukur(inv, url, int(n), a.detik) for n in a.tab.split(',')]
    if len(hasil) > 1 and hasil[0]['query'] > 0:
        print(f"Query dari langkah pertama ke terakhir: {hasil[-1]['query'] / hasil[0]['query']:.1f} kali lipat")


if __name__ == '__main__':
    main()
