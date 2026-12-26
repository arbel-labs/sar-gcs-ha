#!/usr/bin/env bash
# Provisioning VM ctrl (Ansible controller). Dijalankan Vagrant sebagai root saat `vagrant up`.
# Aman dijalankan ulang: `vagrant provision ctrl`.
#
# Yang dikerjakan:
#   1. Install Ansible + alat uji (ab, iperf3, jq, clockdiff) + alat pemeriksa untuk scripts/lint.sh.
#   2. SSH key lab (ed25519). Disalin ke .lab/ supaya tetap sama walau ctrl dibuat ulang;
#      node lain mengambil public key-nya lewat scripts/provision-node.sh.
#   3. Password vault (.lab/vault_pass) + vault.yml terenkripsi berisi password acak.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

LAB_DIR=/vagrant/.lab
VAULT_FILE=/vagrant/ansible/inventory/group_vars/all/vault.yml
SSH_DIR=/home/vagrant/.ssh
SSH_KEY="$SSH_DIR/id_ed25519"
AUTH="$SSH_DIR/authorized_keys"

log() { echo "[ctrl] $*"; }

# String acak alfanumerik (aman dipakai di URI dan SQL tanpa escaping).
randstr() {
  python3 -c 'import secrets, string, sys; a = string.ascii_letters + string.digits; print("".join(secrets.choice(a) for _ in range(int(sys.argv[1]))))' "$1"
}

mkdir -p "$LAB_DIR"

log "install Ansible + alat uji + alat pemeriksa (lint)..."
apt-get update -qq
apt-get install -y -qq ansible apache2-utils iperf3 curl jq python3 iputils-clockdiff >/dev/null
# Alat pemeriksa scripts/lint.sh: sama dengan yang dipasang CI (.github/workflows/ci.yml), ditambah node yang
# sudah ada di runner CI, supaya lint di ctrl menjalankan semua pemeriksaan CI (tanpa [SKIP]). haproxy dan
# keepalived di ctrl hanya untuk memvalidasi config LB hasil template; layanannya dimatikan.
apt-get install -y -qq yamllint ansible-lint shellcheck php-cli haproxy keepalived >/dev/null
apt-get install -y -qq --no-install-recommends nodejs >/dev/null
systemctl disable --now haproxy keepalived >/dev/null 2>&1 || true

log "SSH key lab..."
install -d -o vagrant -g vagrant -m 700 "$SSH_DIR"
if [ -s "$LAB_DIR/ctrl_id_ed25519" ] && [ -s "$LAB_DIR/ctrl_id_ed25519.pub" ]; then
  install -o vagrant -g vagrant -m 600 "$LAB_DIR/ctrl_id_ed25519" "$SSH_KEY"
  install -o vagrant -g vagrant -m 644 "$LAB_DIR/ctrl_id_ed25519.pub" "$SSH_KEY.pub"
  log "memakai SSH key yang sudah ada di .lab/"
else
  rm -f "$SSH_KEY" "$SSH_KEY.pub"
  sudo -u vagrant ssh-keygen -q -t ed25519 -N "" -C "jarkom-lab-ctrl" -f "$SSH_KEY"
  cp "$SSH_KEY" "$LAB_DIR/ctrl_id_ed25519"
  cp "$SSH_KEY.pub" "$LAB_DIR/ctrl_id_ed25519.pub"
  log "SSH key baru dibuat dan disalin ke .lab/"
fi
touch "$AUTH"
sed -i '/jarkom-lab-ctrl$/d' "$AUTH"
cat "$SSH_KEY.pub" >> "$AUTH"
chown vagrant:vagrant "$AUTH"
chmod 600 "$AUTH"

log "vault Ansible..."
if [ ! -s "$LAB_DIR/vault_pass" ]; then
  randstr 32 > "$LAB_DIR/vault_pass"
  log "password vault baru dibuat di .lab/vault_pass"
fi
if [ ! -f "$VAULT_FILE" ]; then
  TMP=$(mktemp)
  cat > "$TMP" <<EOF
---
# Dibuat otomatis oleh scripts/provision-ctrl.sh. Lihat isinya dengan:
#   ./scripts/ctrl.sh ansible-vault view inventory/group_vars/all/vault.yml
vault_mysql_cluster_admin_password: "$(randstr 24)"
vault_app_db_password: "$(randstr 24)"
# Keepalived memotong auth_pass jadi 8 karakter, jadi sengaja dibuat 8.
vault_keepalived_auth_pass: "$(randstr 8)"
EOF
  ansible-vault encrypt --vault-password-file "$LAB_DIR/vault_pass" --output "$VAULT_FILE" "$TMP"
  rm -f "$TMP"
  log "vault.yml dibuat dan dienkripsi."
elif ! ansible-vault view --vault-password-file "$LAB_DIR/vault_pass" "$VAULT_FILE" >/dev/null 2>&1; then
  log "PERINGATAN: $VAULT_FILE tidak bisa dibuka dengan .lab/vault_pass."
  log "Kalau ini lab baru (belum ada DB yang jalan), hapus vault.yml lalu: vagrant provision ctrl"
fi

log "environment untuk user vagrant..."
cat > /etc/profile.d/jarkom-lab.sh <<'EOF'
export ANSIBLE_CONFIG=/vagrant/ansible/ansible.cfg
EOF
chmod 644 /etc/profile.d/jarkom-lab.sh
grep -q 'cd /vagrant/ansible' /home/vagrant/.bashrc || echo 'cd /vagrant/ansible 2>/dev/null || true' >> /home/vagrant/.bashrc

log "selesai. Uji dari Windows (Git Bash): ./scripts/ctrl.sh ansible all -m ping"
