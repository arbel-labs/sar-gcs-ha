#!/usr/bin/env bash
# Matikan lab dengan bersih.
#
#   ./scripts/stop.sh
#
# Menolak kalau web4/db4 masih aktif di inventory: db4 yang dimatikan saat masih anggota cluster membuat
# cluster 4 anggota (quorum 3) tidak punya toleransi gagal lagi. Keluarkan dulu dengan scale-in.yml.
# Setelah semua VM mati, nyalakan lagi dengan ./scripts/start.sh (cluster DB dipulihkan otomatis).
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-}" in
  -h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "argumen tidak dikenal: $1 (lihat --help)" >&2; exit 2 ;;
esac

aktif=$(grep -oE '^(web4|db4)\b' ansible/inventory/hosts.ini | paste -sd, - || true)
if [ -n "$aktif" ]; then
  echo "[TOLAK] $aktif masih aktif di ansible/inventory/hosts.ini. Keluarkan dulu:" >&2
  echo "  ./scripts/ctrl.sh ansible-playbook playbooks/scale-in.yml -e remove_nodes=$aktif" >&2
  echo "  lalu komentari lagi barisnya di hosts.ini, dan jalankan ./scripts/stop.sh lagi" >&2
  exit 1
fi

vagrant halt
echo
vagrant status | grep -E ' (running|poweroff|saved|aborted) '
printf '\nSelesai dalam %s detik.\n' "$SECONDS"
