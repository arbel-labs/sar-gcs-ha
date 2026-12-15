#!/usr/bin/env bash
# Hidupkan batman-adv (bat0) di satu node.
#   sudo ./mesh-up.sh <iface> <ip/cidr>
#   contoh: sudo ./mesh-up.sh enp0s9 10.10.10.1/24   (VM / kabel)
#           sudo ./mesh-up.sh wlan0  10.10.10.2/24   (Wi-Fi: iface harus sudah mode IBSS/mesh)
set -euo pipefail
IFACE="${1:?iface, mis. enp0s9 atau wlan0}"
ADDR="${2:?alamat bat0, mis. 10.10.10.1/24}"

command -v batctl >/dev/null || { apt-get update -qq && apt-get install -y -qq batctl; }
if ! modprobe batman-adv 2>/dev/null; then
  # Di image server/VM, modul batman-adv ada di paket linux-modules-extra.
  apt-get install -y -qq "linux-modules-extra-$(uname -r)"
  modprobe batman-adv
fi

ip link set "$IFACE" up
batctl meshif bat0 interface add "$IFACE" 2>/dev/null || batctl if add "$IFACE"
# Bridge Loop Avoidance hanya berguna kalau bat0 di-bridge ke LAN; di sini bat0 di-routing. Di lab VM (namespace)
# BLA aktif membuat ARP broadcast antar node hilang (unicast tetap jalan), jadi dimatikan.
batctl meshif bat0 bridge_loop_avoidance 0
ip link set bat0 up
ip addr replace "$ADDR" dev bat0

echo "bat0 aktif:"
ip -br addr show bat0
echo "Tetangga mesh (tunggu beberapa detik kalau masih kosong):"
batctl meshif bat0 neighbors 2>/dev/null || batctl n
