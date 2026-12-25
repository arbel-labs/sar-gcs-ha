#!/usr/bin/env bash
# Ukur selisih jam tiap node terhadap ctrl, dari luar chrony (ICMP timestamp, alat clockdiff).
# Jalan di ctrl:
#   ./scripts/ctrl.sh bash /vagrant/tests/jam.sh
#
# Keluaran: satu baris per node, "delta" dalam milidetik (positif = jam node lebih cepat dari ctrl).
# Dipakai Fase 8 untuk membandingkan sebelum chrony (hanya VirtualBox Guest Additions) dan sesudahnya.
set -euo pipefail

INV=/vagrant/ansible/inventory/hosts.ini
mapfile -t NODES < <(grep -E '^[a-z0-9]+ +ansible_host=' "$INV" | grep -v 'ansible_connection=local' \
  | sed -E 's/^([a-z0-9]+) +ansible_host=([0-9.]+).*/\1 \2/')

printf '%-6s %-15s %s\n' node ip "delta (ms)"
maks=0
for baris in "${NODES[@]}"; do
  read -r nama ip <<<"$baris"
  # Kalau output bukan terminal, clockdiff mencetak "<epoch> <delta_ms> <delta_ms>"; di terminal
  # mencetak "host=... delta=<n>ms/...". Keduanya ditangani.
  out=$(sudo clockdiff "$ip" 2>/dev/null || true)
  if grep -q 'delta=' <<<"$out"; then hasil=$(grep -oE 'delta=-?[0-9]+' <<<"$out" | cut -d= -f2)
  else hasil=$(awk 'NF >= 3 && $2 ~ /^-?[0-9]+$/ { print $2; exit }' <<<"$out"); fi
  printf '%-6s %-15s %s\n' "$nama" "$ip" "${hasil:-gagal}"
  if [ -n "$hasil" ]; then a=${hasil#-}; [ "$a" -gt "$maks" ] && maks=$a; fi
done
echo "selisih terbesar terhadap ctrl: ${maks} ms"
