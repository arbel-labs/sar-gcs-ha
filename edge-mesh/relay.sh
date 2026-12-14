#!/usr/bin/env bash
# Node relay (B atau C): teruskan trafik ke gateway D.
#   sudo ./relay.sh
set -euo pipefail
DST="${DST:-192.168.10.0/24}"
D="${D:-10.10.10.4}"

sysctl -qw net.ipv4.ip_forward=1
ip route replace "$DST" via "$D" dev bat0
ip route show "$DST"
