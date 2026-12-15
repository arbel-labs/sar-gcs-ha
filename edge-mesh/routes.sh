#!/usr/bin/env bash
# Atur rute dari node A (sumber trafik drone) ke jaringan GCS.
#   sudo ./routes.sh single               # semua lewat B
#   sudo ./routes.sh ecmp                 # B dan C, bobot 1:1
#   sudo WB=3 WC=1 ./routes.sh weighted   # B dan C, bobot 3:1
# Variabel opsional: DST (192.168.10.0/24), GCS (192.168.10.40), B (10.10.10.2), C (10.10.10.3)
set -euo pipefail
MODE="${1:?mode: single | ecmp | weighted}"
DST="${DST:-192.168.10.0/24}"
GCS="${GCS:-192.168.10.40}"
B="${B:-10.10.10.2}"
C="${C:-10.10.10.3}"
WB="${WB:-3}"
WC="${WC:-1}"

# Hash ECMP berdasarkan 5-tuple (L4). Default Linux (0) hanya memakai IP asal + tujuan, jadi semua
# flow dari A ke satu server lewat jalur yang SAMA dan ECMP terlihat tidak bekerja.
sysctl -qw net.ipv4.fib_multipath_hash_policy=1
# Tolak ICMP redirect dari relay (lihat relay.sh): A harus tetap memakai pilihan ECMP-nya sendiri.
sysctl -qw net.ipv4.conf.all.accept_redirects=0 net.ipv4.conf.bat0.accept_redirects=0

case "$MODE" in
  single)   ip route replace "$DST" via "$B" dev bat0 ;;
  ecmp)     ip route replace "$DST" nexthop via "$B" dev bat0 weight 1 nexthop via "$C" dev bat0 weight 1 ;;
  weighted) ip route replace "$DST" nexthop via "$B" dev bat0 weight "$WB" nexthop via "$C" dev bat0 weight "$WC" ;;
  *) echo "mode tidak dikenal: $MODE" >&2; exit 1 ;;
esac

ip route show "$DST"
echo "Jalur yang dipilih per flow (port asal berbeda):"
for sport in 40001 40002 40003 40004 40005 40006; do
  printf '  sport %s → ' "$sport"
  ip route get "$GCS" ipproto tcp sport "$sport" dport 5201 | head -1
done
