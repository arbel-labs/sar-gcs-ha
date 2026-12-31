#!/usr/bin/env bash
# Pemeriksaan otomatis sebelum perubahan dijalankan di VM. Dipakai di ctrl dan di GitHub Actions.
#
#   ./scripts/ctrl.sh bash /vagrant/scripts/lint.sh     # dari Windows (dijalankan di ctrl)
#   bash scripts/lint.sh                                # di Linux mana pun (CI)
#
# Yang dicek: YAML (yamllint), Ansible (syntax-check + ansible-lint), PHP (php -l), shell (shellcheck),
# Python (parse), JavaScript (node --check), dashboard Grafana (JSON), config LB hasil template (haproxy -c,
# keepalived -t), aturan firewall tiap peran (nft -c), dan aturan monitoring (promtool, termasuk ujinya).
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
# Kegagalan task ditulis ke stderr, supaya alasannya tetap terlihat walaupun output biasa dibuang (>/dev/null).
export ANSIBLE_DISPLAY_FAILED_STDERR=True

mapfile -t SH < <(ls scripts/*.sh tests/*.sh edge-mesh/*.sh; grep -rlE '^#!.*\bbash$' ansible/roles/*/files)
mapfile -t PHP < <(find app -name '*.php' -not -path '*/vendor/*' | sort)
mapfile -t PY < <(ls tests/*.py ansible/roles/*/files/*.py ansible/playbooks/filter_plugins/*.py)
mapfile -t JS < <(ls app/assets/*.js tests/*.mjs)
mapfile -t PB < <(ls ansible/playbooks/*.yml)
mapfile -t JSON < <(ls ansible/roles/*/files/*.json)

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

cek "json (${#JSON[@]} berkas)" python3 -c 'import json, sys
for f in sys.argv[1:]:
    json.load(open(f, encoding="utf-8"))' "${JSON[@]}"

if ada node; then
  nodelint() { local f; for f in "${JS[@]}"; do node --check "$f" || return 1; done; }
  cek "node --check (${#JS[@]} berkas)" nodelint
else skip "node tidak terpasang"; fi

# Render template HAProxy, Keepalived, firewall, dan Prometheus dari inventory, lalu validasi dengan programnya sendiri
# (sama seperti role memvalidasi sebelum memasang). Inventory disalin tanpa vault; password diganti
# nilai palsu, sertifikat diganti sertifikat sementara, dan kartu jaringan diganti kartu milik mesin ini.
if ada ansible-playbook && { ada haproxy || ada keepalived || ada nft || ada promtool; }; then
  mkdir -p "$TMP/inv/group_vars/all"
  cp ansible/inventory/hosts.ini "$TMP/inv/"
  cp ansible/inventory/group_vars/*.yml "$TMP/inv/group_vars/"
  cp ansible/inventory/group_vars/all/main.yml "$TMP/inv/group_vars/all/"
  IFACE=$(ip -o -4 route show to default 2>/dev/null | awk '{print $5; exit}')
  render() {
    bash ansible/roles/tls/files/buat-sertifikat.sh "$TMP/tls" 30 1 192.168.10.0/24 lb=192.168.10.10 >/dev/null &&
    ansible-playbook -i "$TMP/inv/hosts.ini" ansible/playbooks/lint-render.yml \
      -e "out_dir=$TMP" -e "lab_interface=${IFACE:-lo}" -e keepalived_auth_pass=lintpass \
      -e "haproxy_sertifikat=$TMP/tls/lb.pem" -e "firewall_kartu_nat=${IFACE:-lo}" >/dev/null
  }
  # keepalived -t dan nft -c butuh root. Untuk keepalived: sama seperti di LB dan seperti `validate` di role. Sebagai
  # user biasa, ia tidak bisa berganti ke `script_user root`, jadi skrip cek chk_haproxy dinilai tidak aman dan
  # config ditolak (rc 5) walaupun config-nya benar.
  if [ "$(id -u)" -eq 0 ]; then ROOT_CMD=(env); elif sudo -n true 2>/dev/null; then ROOT_CMD=(sudo -n); else ROOT_CMD=(); fi
  if cek "render template LB, firewall, Prometheus" render; then
    if ada haproxy; then
      hacheck() { local f; for f in "$TMP"/haproxy-*.cfg; do haproxy -c -q -f "$f" || return 1; done; }
      cek "haproxy -c (config hasil template)" hacheck
    else skip "haproxy tidak terpasang"; fi
    if ada nft && [ "${#ROOT_CMD[@]}" -gt 0 ]; then
      nftcheck() { local f; for f in "$TMP"/firewall-*.nft; do "${ROOT_CMD[@]}" nft -c -f "$f" || return 1; done; }
      cek "nft -c (firewall tiap peran)" nftcheck
    else skip "nft -c (butuh nftables, dan root atau sudo tanpa password)"; fi
    if ada keepalived && [ "${#ROOT_CMD[@]}" -gt 0 ]; then
      kacheck() { local f; for f in "$TMP"/keepalived-*.conf; do "${ROOT_CMD[@]}" keepalived -t -f "$f" || return 1; done; }
      cek "keepalived -t (config hasil template)" kacheck
    else skip "keepalived -t (butuh keepalived, dan root atau sudo tanpa password)"; fi
    if ada promtool; then
      promcheck() {
        cp tests/aturan-monitoring.yml "$TMP/" && promtool check config --syntax-only "$TMP/prometheus.yml" &&
        promtool check rules "$TMP/aturan.yml" && promtool test rules "$TMP/aturan-monitoring.yml"
      }
      cek "promtool (pengaturan dan uji aturan monitoring)" promcheck
    else skip "promtool tidak terpasang (paket prometheus; di ctrl dipasang --tags monitoring)"; fi
  fi
else skip "validasi config hasil template (butuh ansible + haproxy/keepalived/nftables/prometheus)"; fi

echo
if [ "$GAGAL" -eq 0 ]; then echo "Semua pemeriksaan lulus."; else echo "Ada pemeriksaan yang GAGAL (lihat di atas)."; fi
exit "$GAGAL"
