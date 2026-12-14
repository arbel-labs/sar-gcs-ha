#!/usr/bin/env bash
# Hitung trafik yang lewat bat0 di node relay selama satu pengujian.
#   ./counters.sh start   # sebelum measure.sh dijalankan di A
#   ./counters.sh stop    # sesudahnya → tampil selisih RX/TX dalam MB
#   ./counters.sh         # nilai counter saat ini
set -euo pipefail
IF="${IF:-bat0}"
STATE="/tmp/counters-$IF"
rx=$(cat "/sys/class/net/$IF/statistics/rx_bytes")
tx=$(cat "/sys/class/net/$IF/statistics/tx_bytes")

case "${1:-show}" in
  start)
    echo "$rx $tx" > "$STATE"
    echo "Titik awal disimpan ($IF di $(hostname))"
    ;;
  stop)
    read -r rx0 tx0 < "$STATE"
    awk -v r=$((rx - rx0)) -v t=$((tx - tx0)) -v h="$(hostname)" -v i="$IF" \
      'BEGIN { printf "%s %s: RX %.2f MB, TX %.2f MB\n", h, i, r / 1048576, t / 1048576 }'
    ;;
  *)
    echo "$IF di $(hostname): RX=$rx byte, TX=$tx byte"
    ;;
esac
