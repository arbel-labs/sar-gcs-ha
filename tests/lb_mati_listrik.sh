#!/usr/bin/env bash
# VM lb1 mati mendadak seperti listrik putus, lalu dinyalakan lagi. Dijalankan dari Git Bash di LAPTOP, karena VM
# hanya bisa dicabut "listriknya" dari sini (VBoxManage controlvm poweroff, tanpa shutdown).
#
#   ./tests/lb_mati_listrik.sh                               # 3 putaran, hasil di docs/hasil/uji-matriks.md
#   ./tests/lb_mati_listrik.sh 3 --folder fase9              # argumen kedua dst. diteruskan ke matriks.py
#   ./tests/lb_mati_listrik.sh 3 --folder fase9 --mulai 2    # lanjutkan dari putaran 2
#
# Pengukuran tetap dilakukan matriks.py di ctrl. Skrip ini hanya menjalankan dua permintaan yang dicetak matriks.py
# (angka di belakang = jam permintaan, detik Unix):
#   [LAPTOP] poweroff lb1 1798438200   → matikan paksa VM-nya
#   [LAPTOP] startvm lb1 1798438208    → tekan tombol dayanya lagi
#
# Sengaja bukan `vagrant up`: pernah menggantung setelah VM menyala, sehingga permintaan berikutnya mengantre di
# belakangnya. Akibatnya /vagrant tidak ter-mount di lb1 sampai lab dimatikan dan dinyalakan lagi (tidak dipakai LB).
set -euo pipefail
cd "$(dirname "$0")/.."
PUTARAN=${1:-3}
[ $# -eq 0 ] || shift

VBM="$(cygpath -u "${VBOX_MSI_INSTALL_PATH:-}" 2>/dev/null || true)/VBoxManage.exe"
[ -x "$VBM" ] || VBM=$(command -v VBoxManage) || { echo "VBoxManage tidak ditemukan (jalankan dari laptop)" >&2; exit 1; }

menyala() { "$VBM" list runningvms | grep -q '"jarkom-lb1"'; }

nyalakan() {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do   # sesaat setelah poweroff, VirtualBox masih mengunci VM-nya
    menyala && return 0
    "$VBM" startvm jarkom-lb1 --type headless </dev/null 2>&1 | tail -n 1 || true   # ditolak: coba lagi
    sleep "$((i > 1 ? 2 : 1))"
  done
  echo "lb1 belum menyala. Nyalakan manual: vagrant up lb1" >&2
  return 1
}

# Permintaan yang terlambat dibaca tidak dijalankan: pengukurannya sudah lewat.
masih_baru() { [ "$(($(date +%s) - $1))" -le 15 ] || { echo "   permintaan basi, diabaikan"; return 1; }; }

# Apa pun yang terjadi (selesai, gagal, Ctrl+C), lb1 tidak ditinggal dalam keadaan mati.
trap nyalakan EXIT

./scripts/ctrl.sh python3 -u /vagrant/tests/matriks.py --only lb-listrik --rounds "$PUTARAN" "$@" </dev/null |
while IFS= read -r baris; do
  baris=${baris%$'\r'}
  printf '%s\n' "$baris"
  case "$baris" in
    '[LAPTOP] poweroff lb1 '*) if masih_baru "${baris##* }"; then
                                 "$VBM" controlvm jarkom-lb1 poweroff </dev/null 2>&1 | tail -n 1 || true
                               fi ;;
    '[LAPTOP] startvm lb1 '*) nyalakan || true ;;
  esac
done
