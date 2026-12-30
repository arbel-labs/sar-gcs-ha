"""Dipakai bersama oleh program uji: sambungan HTTPS ke lab, dan token drone. Bukan untuk dijalankan sendiri."""
import json
import ssl
from pathlib import Path

VIP = 'https://192.168.10.10'
LAB = Path(__file__).resolve().parent.parent / '.lab'  # tidak ikut git, diisi site.yml (--tags tls dan --tags token)


def _tls() -> ssl.SSLContext:
    """Sertifikat tetap diperiksa. CA lab ditambahkan ke CA umum, tanpa harus dipasang di komputer ini."""
    ctx = ssl.create_default_context()
    if (LAB / 'tls' / 'ca.crt').exists():
        ctx.load_verify_locations(LAB / 'tls' / 'ca.crt')
    return ctx


TLS = _tls()


def token_drone(drones: list) -> dict:
    """{nama drone: token} untuk drone yang diminta; berhenti dengan penjelasan kalau ada yang belum punya."""
    berkas = LAB / 'token-drone.json'
    semua = json.loads(berkas.read_text(encoding='utf-8')) if berkas.exists() else {}
    belum = [d for d in drones if d not in semua]
    if belum:
        raise SystemExit(f'Belum ada token untuk {", ".join(belum)} di {berkas}.\n'
                         'Tambahkan namanya ke drone_terdaftar (ansible/inventory/group_vars/all/main.yml) kalau belum '
                         'ada di sana, lalu:\n  ./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags token')
    return {d: semua[d] for d in drones}
