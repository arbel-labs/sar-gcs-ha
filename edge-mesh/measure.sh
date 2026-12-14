#!/usr/bin/env bash
# Ukur satu skenario dari node A ke server iperf3 (default ctrl 192.168.10.40; jalankan `iperf3 -s` di sana).
#   ./measure.sh single
#   ./measure.sh ecmp
#   ./measure.sh weighted-3-1
# Variabel opsional: GCS (192.168.10.40), DUR (30 detik), OUT_DIR (./hasil)
set -euo pipefail
LABEL="${1:?label skenario}"
GCS="${GCS:-192.168.10.40}"
DUR="${DUR:-30}"
OUT_DIR="${OUT_DIR:-./hasil}"
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/${LABEL}-$(date +%Y%m%d-%H%M%S).txt"

{
  echo "Skenario: $LABEL — $(date '+%F %T')"
  ip route show 192.168.10.0/24
  echo
  echo "--- Latensi (ping -c 50)"
  ping -c 50 -i 0.2 "$GCS" | tail -2
  echo
  echo "--- Throughput TCP (iperf3 -P 8 -t $DUR)"
  iperf3 -c "$GCS" -P 8 -t "$DUR" | grep -E '\[SUM\].*(sender|receiver)'
  echo
  echo "--- UDP 5 Mbps (jitter & packet loss, sisi receiver)"
  iperf3 -c "$GCS" -u -b 5M -t "$DUR" | grep -E 'receiver'
} | tee "$OUT"

echo "Disimpan di $OUT. Jangan lupa counters.sh start/stop di B dan C untuk pembagian trafik per relay."
