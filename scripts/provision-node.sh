#!/usr/bin/env bash
# Provisioning node selain ctrl: pasang public key ctrl supaya Ansible bisa SSH tanpa password.
# Dijalankan Vagrant sebagai root. Aman dijalankan ulang: `vagrant provision <nama-node>`.
set -euo pipefail

PUB=/vagrant/.lab/ctrl_id_ed25519.pub
AUTH=/home/vagrant/.ssh/authorized_keys

if [ ! -f "$PUB" ]; then
  echo "[$(hostname)] PERINGATAN: $PUB belum ada." >&2
  echo "[$(hostname)] Nyalakan ctrl dulu (vagrant up ctrl), lalu jalankan: vagrant provision $(hostname)" >&2
  exit 0
fi

install -d -o vagrant -g vagrant -m 700 /home/vagrant/.ssh
touch "$AUTH"
# Hapus kunci ctrl lama (kalau ctrl pernah dibuat ulang), lalu pasang yang sekarang.
sed -i '/jarkom-lab-ctrl$/d' "$AUTH"
cat "$PUB" >> "$AUTH"
chown vagrant:vagrant "$AUTH"
chmod 600 "$AUTH"
echo "[$(hostname)] public key ctrl terpasang."
