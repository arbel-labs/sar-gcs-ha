#!/usr/bin/env bash
# Node relay (B atau C): teruskan trafik ke gateway D.
#   sudo ./relay.sh
set -euo pipefail
DST="${DST:-192.168.10.0/24}"
D="${D:-10.10.10.4}"

sysctl -qw net.ipv4.ip_forward=1
# Paket dari A masuk lewat bat0 dan keluar lagi lewat bat0 (ke D). Linux lalu mengirim ICMP redirect ke A:
# "langsung saja ke D". Kalau A menurut, rute ECMP di A dilangkahi dan semua trafik ikut jalur batman tunggal.
# Jadi redirect dimatikan (nilai efektif = all ATAU per-interface, keduanya harus 0).
sysctl -qw net.ipv4.conf.all.send_redirects=0 net.ipv4.conf.bat0.send_redirects=0
ip route replace "$DST" via "$D" dev bat0
ip route show "$DST"
