#!/usr/bin/env bash
# Uji distribusi load balancer (Fase 2): kirim N request, hitung jumlah yang dilayani tiap web server.
#
#   ./tests/lb_distribution.sh                                      # 30 request ke VIP
#   ./tests/lb_distribution.sh http://192.168.10.11/whoami.php 30   # langsung ke lb1 (sebelum VIP ada)
#
# curl membuka koneksi baru tiap request, jadi hasilnya tidak terpengaruh keep-alive browser.
set -uo pipefail

URL="${1:-http://192.168.10.10/whoami.php}"
N="${2:-30}"

echo "Mengirim $N request ke $URL ..."
for _ in $(seq 1 "$N"); do
  out=$(curl -s --max-time 3 "$URL") || out="GAGAL"
  [ -n "$out" ] || out="GAGAL"
  echo "$out"
done | sort | uniq -c | sort -rn
