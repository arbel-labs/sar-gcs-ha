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
exec vagrant ssh ctrl -c "export ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg; cd /vagrant/ansible && ${CMD}"
