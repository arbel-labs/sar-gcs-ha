#!/usr/bin/env bash
# Batasi bandwidth keluar sebuah interface (untuk skenario B 20 Mbps vs C 5 Mbps).
#   sudo ./shape.sh bat0 20mbit    # di node B
#   sudo ./shape.sh bat0 5mbit     # di node C
#   sudo ./shape.sh bat0 clear     # hapus pembatasan
set -euo pipefail
IF="${1:?interface}"
RATE="${2:?rate (mis. 20mbit) atau clear}"

if [ "$RATE" = "clear" ]; then
  tc qdisc del dev "$IF" root 2>/dev/null || true
  echo "Pembatasan di $IF dihapus"
else
  tc qdisc replace dev "$IF" root tbf rate "$RATE" burst 32kbit latency 400ms
  tc qdisc show dev "$IF"
fi
