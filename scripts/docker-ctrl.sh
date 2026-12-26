#!/usr/bin/env bash
# Jalankan perintah di container ctrl (pengganti scripts/ctrl.sh untuk mode Docker).
#
#   ./scripts/docker-ctrl.sh                                        # masuk shell ctrl
#   ./scripts/docker-ctrl.sh ansible all -m ping
#   ./scripts/docker-ctrl.sh ansible-playbook playbooks/site.yml
set -euo pipefail
export MSYS_NO_PATHCONV=1

# Pastikan vault_pass ada di filesystem Linux container tanpa bit executable (fix bind mount Windows 0777)
docker exec -u root jarkom-ctrl bash -c '[ -f /vagrant/.lab/vault_pass ] && install -o vagrant -g vagrant -m 600 /vagrant/.lab/vault_pass /home/vagrant/.vault_pass || true'

if [ $# -eq 0 ]; then
  exec docker exec -it -u vagrant -w /vagrant/ansible \
    -e ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg \
    -e ANSIBLE_VAULT_PASSWORD_FILE=/home/vagrant/.vault_pass \
    jarkom-ctrl bash
fi

exec docker exec -it -u vagrant -w /vagrant/ansible \
  -e ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg \
  -e ANSIBLE_VAULT_PASSWORD_FILE=/home/vagrant/.vault_pass \
  jarkom-ctrl "$@"
