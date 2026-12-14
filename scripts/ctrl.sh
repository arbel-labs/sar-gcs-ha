#!/usr/bin/env bash
# Jalankan perintah di VM ctrl (Ansible controller) dari Windows / Git Bash.
# Perintah dijalankan dari folder /vagrant/ansible di dalam ctrl.
#
#   ./scripts/ctrl.sh                                        # masuk shell ctrl
#   ./scripts/ctrl.sh ansible all -m ping
#   ./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags common
#   ./scripts/ctrl.sh ansible-playbook playbooks/status.yml
set -euo pipefail
cd "$(dirname "$0")/.."

if [ $# -eq 0 ]; then
  exec vagrant ssh ctrl
fi

# printf %q menjaga argumen yang mengandung spasi/tanda kutip tetap utuh di sisi ctrl.
CMD=$(printf '%q ' "$@")
SCRIPT="export ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg; cd /vagrant/ansible && ${CMD}"

# vagrant.exe di Windows mengurai ulang baris perintah dengan aturan kutip Windows, sehingga
# tanda kutip ganda di dalam -c merusak perintah (mis. -a "..." dianggap nama VM). Karena itu
# perintah dikirim sebagai base64 (hanya A-Z a-z 0-9 + / =) lalu di-decode di ctrl. Skrip ditulis
# ke file sementara (bukan di-pipe ke bash) supaya stdin tetap terminal, misalnya untuk ansible-vault edit.
B64=$(printf '%s' "$SCRIPT" | base64 | tr -d '\n')
exec vagrant ssh ctrl -c "f=\$(mktemp); echo ${B64} | base64 -d > \$f; bash \$f; rc=\$?; rm -f \$f; exit \$rc"
