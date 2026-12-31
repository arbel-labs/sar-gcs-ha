#!/usr/bin/env bash
# VM ctrl (monitoring, backup, Ansible, server jam) dimatikan lalu dinyalakan lagi, selagi drone mengirim laporan.
# Dijalankan dari Git Bash di LAPTOP, ±3 menit.
#
#   ./tests/ctrl_mati.sh [folder]        # folder hasil di docs/hasil, bawaan: uji
#
# Yang dibuktikan:
#   1. selama ctrl mati tidak ada permintaan yang gagal dan tidak ada laporan drone yang hilang
#   2. failover tidak butuh ctrl: VIP dipindahkan ke lb2 dan kembali selagi ctrl mati
#   3. log yang dibuat selama itu menunggu di VM-nya, dan sampai setelah ctrl menyala lagi
# Pemeriksaannya dilakukan tests/monitoring.py (bagian susulan) di ctrl, setelah ctrl menyala lagi.
set -euo pipefail
cd "$(dirname "$0")/.."
FOLDER=${1:-uji}
OUT="docs/hasil/$FOLDER"
LAMA=100   # detik pengukuran: ctrl dimatikan (±30 s), 15 s tanpa gangguan lain, VIP pindah dan kembali (±40 s)
mkdir -p "$OUT"
PY=(python3); command -v py >/dev/null && PY=(py -X utf8)

kata() { echo "$(date +%T)  $*"; }
lb() { vagrant ssh lb1 -c "sudo systemctl $1 haproxy" </dev/null >/dev/null 2>&1; }
lb_aktif() { curl -s -o /dev/null -D - --max-time 2 --cacert .lab/tls/ca.crt --ssl-no-revoke https://192.168.10.10/whoami.php |
             tr -d '\r' | awk 'tolower($1) == "x-via-lb:" {print $2}'; }
tunggu_lb() { for _ in $(seq 60); do [ "$(lb_aktif)" = "$1" ] && return 0; sleep 0.5; done
              echo "client tidak dilayani $1 setelah 30 s" >&2; return 1; }

# Apa pun yang terjadi (selesai, gagal, Ctrl+C): HAProxy lb1 dan ctrl tidak ditinggal dalam keadaan mati.
SELESAI=0
pulihkan() { [ "$SELESAI" = 1 ] || { kata "memulihkan ..."; lb start || true; vagrant up ctrl </dev/null 2>&1 | tail -n 1; }; }
trap pulihkan EXIT

tunggu_lb lb1
kata "drone mulai mengirim, dan client membaca tiap 0,2 s"
"${PY[@]}" tests/probe.py --quiet --duration "$LAMA" --csv "$OUT/ctrl-mati-baca.csv" >/dev/null &
"${PY[@]}" tests/drone_sim.py --duration "$LAMA" --csv "$OUT/ctrl-mati-tulis.csv" >/dev/null &
sleep 5
kata "ctrl dimatikan"
if vagrant halt ctrl </dev/null 2>&1 | grep -i forcing; then echo "ctrl tidak berhenti sendiri dalam 60 s" >&2; exit 1; fi
vagrant status ctrl --machine-readable </dev/null | grep -q 'state,poweroff'
DARI=$(date +%s.%N)
kata "ctrl mati; 15 s tanpa gangguan lain"
sleep 15
kata "HAProxy di lb1 dimatikan"
PINDAH1=$(date +%s.%N); lb stop; tunggu_lb lb2; sleep 3
kata "VIP di lb2; HAProxy di lb1 dinyalakan lagi"
lb start; tunggu_lb lb1; PINDAH2=$(date +%s.%N)
kata "VIP kembali di lb1; menunggu pengukuran selesai"
wait
SAMPAI=$(date +%s.%N)
kata "ctrl dinyalakan"
vagrant up ctrl </dev/null >/dev/null 2>&1
SELESAI=1
kata "ctrl menyala; memeriksa"
./scripts/ctrl.sh python3 /vagrant/tests/monitoring.py susulan sumber --folder "$FOLDER" --dari "$DARI" --sampai "$SAMPAI" \
  --pindah "$PINDAH1" "$PINDAH2" </dev/null
