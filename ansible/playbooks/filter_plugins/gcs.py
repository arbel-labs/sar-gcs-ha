"""Filter Ansible milik proyek ini. Ansible memuatnya sendiri karena foldernya di samping playbook."""
import hashlib
import hmac


def token_drone(drone, kunci, seri):
    """Token satu drone. `seri` = {nama drone: nomor seri token}. Rumus yang sama ada di app/api/telemetry.php."""
    return hmac.new(kunci.encode(), f'{drone}\n{seri.get(drone, 1)}'.encode(), hashlib.sha256).hexdigest()


class FilterModule:
    def filters(self):
        return {'token_drone': token_drone}
