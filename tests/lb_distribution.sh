#!/usr/bin/env bash
# Uji distribusi load balancer (Fase 2): kirim N request, hitung jumlah yang dilayani tiap web server.
#
#   ./tests/lb_distribution.sh                                      # 30 request ke VIP
#   ./tests/lb_distribution.sh https://192.168.10.11/whoami.php 30  # langsung ke lb1 (sebelum VIP ada)
#
# curl membuka koneksi baru tiap request, jadi hasilnya tidak terpengaruh keep-alive browser.
set -uo pipefail

URL="${1:-https://192.168.10.10/whoami.php}"
N="${2:-30}"
CA="$(dirname "$0")/../.lab/tls/ca.crt"  # sertifikat lab, dibuat site.yml

echo "Mengirim $N request ke $URL ..."
for _ in $(seq 1 "$N"); do
  # --ssl-no-revoke: CA lab tidak punya daftar sertifikat yang dicabut, yang diminta curl bawaan Windows.
  out=$(curl -s --max-time 3 --cacert "$CA" --ssl-no-revoke "$URL") || out="GAGAL"
  [ -n "$out" ] || out="GAGAL"
  echo "$out"
done | sort | uniq -c | sort -rn
