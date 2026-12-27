#!/usr/bin/env bash
# Pemeriksaan otomatis sebelum perubahan dijalankan di VM. Dipakai di ctrl dan di GitHub Actions.
#
#   ./scripts/ctrl.sh bash /vagrant/scripts/lint.sh     # dari Windows (dijalankan di ctrl)
#   bash scripts/lint.sh                                # di Linux mana pun (CI)
#
# Yang dicek: YAML (yamllint), Ansible (syntax-check + ansible-lint), PHP (php -l), shell (shellcheck),
# Python (parse), JavaScript (node --check), dan config LB hasil template (haproxy -c, keepalived -t).
# Alat yang tidak terpasang dilewati dengan [SKIP]; CI dan ctrl (scripts/provision-ctrl.sh) memasang semuanya.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT=$(pwd)
GAGAL=0
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

ada() { command -v "$1" >/dev/null 2>&1; }
# cek <nama> <perintah...>: output perintah hanya ditampilkan kalau gagal. Di GitHub Actions alasannya juga ditulis
# sebagai anotasi (::error), yang bisa dibaca tanpa login; log lengkap CI butuh login.
cek() {
  local nama=$1 out; shift
  if out=$("$@" 2>&1); then echo "[OK]    $nama"; return 0; fi
  echo "[GAGAL] $nama"; printf '%s\n' "$out" | sed 's/^/        /'; GAGAL=1
  if [ "${GITHUB_ACTIONS:-}" = true ]; then
    out=$(tail -n 15 <<<"$out"); out=${out//'%'/%25}; out=${out//$'\r'/}
    echo "::error title=lint.sh ${nama%% (*}::${out//$'\n'/%0A}"
  fi
  return 1
}
skip() { echo "[SKIP]  $1"; }

# Ansible dijalankan terpisah dari lab: ansible.cfg kosong, bukan ansible.cfg lab (yang butuh vault +
# inventory lab). Ansible hanya menerima file config berekstensi .cfg, jadi dibuat file kosong sementara.
: > "$TMP/ansible.cfg"
export ANSIBLE_CONFIG="$TMP/ansible.cfg" ANSIBLE_ROLES_PATH="$ROOT/ansible/roles" ANSIBLE_NOCOLOR=1
export ANSIBLE_LOCALHOST_WARNING=False ANSIBLE_INVENTORY_UNPARSED_WARNING=False ANSIBLE_DEPRECATION_WARNINGS=False

mapfile -t SH < <(ls scripts/*.sh tests/*.sh edge-mesh/*.sh)
mapfile -t PHP < <(find app -name '*.php' -not -path '*/vendor/*' | sort)
mapfile -t PY < <(ls tests/*.py ansible/roles/*/files/*.py)
mapfile -t PB < <(ls ansible/playbooks/*.yml)

if ada yamllint; then cek "yamllint" yamllint -s .; else skip "yamllint tidak terpasang"; fi

if ada ansible-playbook; then
  syntax() { local pb; for pb in "${PB[@]}"; do ansible-playbook -i localhost, --syntax-check "$pb" >/dev/null || return 1; done; }
  cek "ansible-playbook --syntax-check (${#PB[@]} playbook)" syntax
else skip "ansible tidak terpasang"; fi

if ada ansible-lint; then cek "ansible-lint" ansible-lint -q --offline; else skip "ansible-lint tidak terpasang"; fi

if ada shellcheck; then cek "shellcheck (${#SH[@]} skrip)" shellcheck -S warning "${SH[@]}"; else skip "shellcheck tidak terpasang"; fi

if ada php; then
  phplint() { local f; for f in "${PHP[@]}"; do php -l "$f" >/dev/null || return 1; done; }
  cek "php -l (${#PHP[@]} berkas)" phplint
else skip "php tidak terpasang"; fi

cek "python parse (${#PY[@]} berkas)" python3 -c 'import ast, sys
for f in sys.argv[1:]:
    ast.parse(open(f, encoding="utf-8").read(), f)' "${PY[@]}"

if ada node; then cek "node --check app.js" node --check app/assets/app.js; else skip "node tidak terpasang"; fi

# Render template HAProxy + Keepalived dari inventory, lalu validasi dengan programnya sendiri
# (sama seperti role memvalidasi sebelum memasang). Inventory disalin tanpa vault; password diganti
# nilai palsu dan kartu jaringan diganti kartu milik mesin ini.
if ada ansible-playbook && { ada haproxy || ada keepalived; }; then
  mkdir -p "$TMP/inv/group_vars/all"
  cp ansible/inventory/hosts.ini "$TMP/inv/"
  cp ansible/inventory/group_vars/*.yml "$TMP/inv/group_vars/"
  cp ansible/inventory/group_vars/all/main.yml "$TMP/inv/group_vars/all/"
  IFACE=$(ip -o -4 route show to default 2>/dev/null | awk '{print $5; exit}')
  render() {
    ansible-playbook -i "$TMP/inv/hosts.ini" ansible/playbooks/lint-render.yml \
      -e "out_dir=$TMP" -e "lab_interface=${IFACE:-lo}" -e keepalived_auth_pass=lintpass >/dev/null
  }
  if cek "render template LB" render; then
    if ada haproxy; then
      hacheck() { local f; for f in "$TMP"/haproxy-*.cfg; do haproxy -c -q -f "$f" || return 1; done; }
      cek "haproxy -c (config hasil template)" hacheck
    else skip "haproxy tidak terpasang"; fi
    if ada keepalived; then
      # keepalived -t dijalankan sebagai root, sama seperti di LB dan seperti `validate` di role keepalived. Sebagai
      # user biasa, keepalived tidak bisa berganti ke `script_user root`, jadi skrip cek chk_haproxy dinilai tidak
      # aman dan config ditolak (rc 5) walaupun config-nya benar.
      if [ "$(id -u)" -eq 0 ]; then ka=(keepalived)
      elif sudo -n true 2>/dev/null; then ka=(sudo -n keepalived)
      else ka=(); fi
      if [ "${#ka[@]}" -gt 0 ]; then
        kacheck() { local f; for f in "$TMP"/keepalived-*.conf; do "${ka[@]}" -t -f "$f" || return 1; done; }
        cek "keepalived -t (config hasil template)" kacheck
      else skip "keepalived -t (butuh root atau sudo tanpa password)"; fi
    else skip "keepalived tidak terpasang"; fi
  fi
else skip "validasi config LB (butuh ansible + haproxy/keepalived)"; fi

echo
if [ "$GAGAL" -eq 0 ]; then echo "Semua pemeriksaan lulus."; else echo "Ada pemeriksaan yang GAGAL (lihat di atas)."; fi
exit "$GAGAL"
