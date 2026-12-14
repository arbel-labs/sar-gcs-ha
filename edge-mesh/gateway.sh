#!/usr/bin/env bash
# Node gateway D: jembatan dari mesh (10.10.10.0/24) ke jaringan lab (192.168.10.0/24).
# NAT (MASQUERADE) dipakai supaya LB/web/ctrl tidak perlu rute balik ke subnet mesh.
#   sudo ./gateway.sh <iface-ke-lab>      contoh: sudo ./gateway.sh enp0s8
set -euo pipefail
LAN_IF="${1:?iface yang terhubung ke 192.168.10.0/24}"
MESH_NET="${MESH_NET:-10.10.10.0/24}"

sysctl -qw net.ipv4.ip_forward=1
iptables -t nat -C POSTROUTING -s "$MESH_NET" -o "$LAN_IF" -j MASQUERADE 2>/dev/null \
  || iptables -t nat -A POSTROUTING -s "$MESH_NET" -o "$LAN_IF" -j MASQUERADE
echo "Gateway aktif: $MESH_NET → $LAN_IF (NAT)"
