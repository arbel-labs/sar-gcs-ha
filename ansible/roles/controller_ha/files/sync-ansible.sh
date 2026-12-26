#!/usr/bin/env bash
# Sinkronisasi playbook & inventory via Git ke /opt/ansible-sync (Pertemuan 12).
set -euo pipefail

SRC_REPO="/vagrant"
DEST_DIR="/opt/ansible-sync"

git config --global --add safe.directory "$SRC_REPO" 2>/dev/null || true
git config --global --add safe.directory "$DEST_DIR" 2>/dev/null || true

if [ ! -d "$DEST_DIR/.git" ]; then
  git clone --quiet "$SRC_REPO" "$DEST_DIR"
else
  git -C "$DEST_DIR" fetch --quiet origin
  git -C "$DEST_DIR" reset --hard --quiet origin/HEAD
fi
