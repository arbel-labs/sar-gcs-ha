#!/usr/bin/env bash
# Jalankan perintah di container ctrl2 (Ansible Controller cadangan / Standby — Pertemuan 12).
#
#   ./scripts/docker-ctrl2.sh
#   ./scripts/docker-ctrl2.sh ansible-ha-run ansible all -m ping
set -euo pipefail
export MSYS_NO_PATHCONV=1

docker exec -u root jarkom-ctrl2 bash -c '[ -f /vagrant/.lab/vault_pass ] && install -o vagrant -g vagrant -m 600 /vagrant/.lab/vault_pass /home/vagrant/.vault_pass || true'

if [ $# -eq 0 ]; then
  exec docker exec -it -u vagrant -w /vagrant/ansible \
    -e ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg \
    -e ANSIBLE_VAULT_PASSWORD_FILE=/home/vagrant/.vault_pass \
    jarkom-ctrl2 bash
fi

exec docker exec -it -u vagrant -w /vagrant/ansible \
  -e ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg \
  -e ANSIBLE_VAULT_PASSWORD_FILE=/home/vagrant/.vault_pass \
  jarkom-ctrl2 "$@"
