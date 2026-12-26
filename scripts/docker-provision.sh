#!/usr/bin/env bash
# Jalankan provisioning awal di container Docker (pengganti vagrant provision).
# Jalankan setelah `docker compose up -d`.
set -euo pipefail
export MSYS_NO_PATHCONV=1

echo "=== Provisioning ctrl ==="
docker exec -u root jarkom-ctrl bash /vagrant/scripts/provision-ctrl.sh
# Salin vault_pass ke filesystem Linux container (tanpa bit executable, karena bind mount Windows selalu 0777)
docker exec -u root jarkom-ctrl bash -c 'install -o vagrant -g vagrant -m 600 /vagrant/.lab/vault_pass /home/vagrant/.vault_pass'

if docker ps --format '{{.Names}}' | grep -qx 'jarkom-ctrl2'; then
  echo "=== Provisioning ctrl2 (HA Controller Standby) ==="
  docker exec -u root jarkom-ctrl2 bash /vagrant/scripts/provision-ctrl.sh
  docker exec -u root jarkom-ctrl2 bash -c 'install -o vagrant -g vagrant -m 600 /vagrant/.lab/vault_pass /home/vagrant/.vault_pass'
fi

echo "=== Provisioning semua node yang berjalan ==="
NODES=$(docker ps --format '{{.Names}}' | grep '^jarkom-' | grep -vE '^jarkom-ctrl2?$' | sort || true)
for node in $NODES; do
  echo "--- $node ---"
  docker exec -u root "$node" bash /vagrant/scripts/provision-node.sh
done

echo "=== Selesai! Uji koneksi dengan: ./scripts/docker-ctrl.sh ansible all -m ping ==="
