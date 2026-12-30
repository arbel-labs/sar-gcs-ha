#!/usr/bin/env bash
# Benchmark ala modul P8 dengan ApacheBench (ab). Jalankan DI CTRL, karena ab terpasang di sana:
#
#   ./scripts/ctrl.sh bash /vagrant/tests/bench.sh normal
#   # Skenario C (P8): matikan apache di web2 dulu, lalu:
#   ./scripts/ctrl.sh bash /vagrant/tests/bench.sh web2-mati
#   # Sebelum VIP ada (Fase 2), arahkan ke lb1:
#   ./scripts/ctrl.sh env LB_URL=https://192.168.10.11 bash /vagrant/tests/bench.sh fase2
#
# Hasil disimpan di docs/hasil/bench-<label>-<waktu>.txt
set -euo pipefail

LABEL="${1:-run}"
N="${N:-1000}"
C="${C:-50}"
LB_URL="${LB_URL:-https://192.168.10.10}"
WEB1_URL="${WEB1_URL:-http://192.168.10.21}"
OUT_DIR=/vagrant/docs/hasil
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/bench-${LABEL}-$(date +%Y%m%d-%H%M%S).txt"

run() {
  local name="$1" url="$2"
  echo "=== $name — $url (n=$N, c=$C)"
  ab -q -n "$N" -c "$C" "$url" 2>&1 \
    | grep -E 'Complete requests|Failed requests|Non-2xx|Requests per second|Time per request|Transfer rate' || true
  echo
}

{
  echo "Benchmark '$LABEL' — $(date '+%Y-%m-%d %H:%M:%S')"
  echo
  run "A: langsung ke web1" "$WEB1_URL/whoami.php"
  run "B: lewat load balancer" "$LB_URL/whoami.php"
} | tee "$OUT"

echo "Disimpan di $OUT"
