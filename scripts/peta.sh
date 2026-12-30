#!/usr/bin/env bash
# Siapkan peta offline untuk dashboard: satu berkas berisi peta jalan di sekitar posko, dilayani web server lab sendiri.
# Butuh internet sekali saja, saat menjalankan skrip ini. Jalankan sebelum berangkat kalau lokasi operasi berpindah.
#
#   ./scripts/peta.sh                      # Jakarta, 10 x 10 km (lokasi bawaan)
#   ./scripts/peta.sh -6.9147 107.6098     # posko di koordinat lain (lintang bujur)
#   ./scripts/peta.sh -6.9147 107.6098 20  # 20 x 20 km; luas 2x lipat sisi = berkas ±3x lebih besar
#
# Datanya OpenStreetMap (lisensi ODbL, sumbernya wajib disebut di peta), dalam bentuk siap pakai buatan Protomaps. Hanya
# potongan yang dibutuhkan yang diunduh. Server ubin openstreetmap.org tidak dipakai: aturannya melarang pengambilan
# massal untuk dipakai offline.
set -euo pipefail

# Alatnya program Linux, jadi dari Windows dijalankan di ctrl.
if [ "$(uname -s)" != Linux ]; then
  exec "$(dirname "$0")/ctrl.sh" bash /vagrant/scripts/peta.sh "$@"
fi

VERSI=1.31.2
SHA256=3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f
LAT=${1:--6.2088}
LON=${2:-106.8456}
KM=${3:-10}
ZOOM=15    # detail tertinggi di sumbernya; diperbesar lebih jauh, gambarnya tetap tajam (peta vektor)
TUJUAN=$(cd "$(dirname "$0")/.." && pwd)/app/assets/peta

# Batas kotak dihitung dari titik tengah; 1 derajat bujur makin pendek menjauhi khatulistiwa.
read -r LAT LON KM BARAT SELATAN TIMUR UTARA < <(python3 - "$LAT" "$LON" "$KM" <<'PY'
import math
import sys
try:
    lat, lon, km = map(float, sys.argv[1:4])
except ValueError:
    sys.exit('[GAGAL] pemakaian: scripts/peta.sh LINTANG BUJUR [SISI_KM]')
if not (-80 <= lat <= 80 and -180 <= lon <= 180 and 1 <= km <= 60):
    sys.exit('[GAGAL] lintang -80..80, bujur -180..180, sisi 1..60 km')
dlat = km / 2 / 111.32
dlon = dlat / math.cos(math.radians(lat))
print(lat, lon, f'{km:g}', *(round(x, 5) for x in (lon - dlon, lat - dlat, lon + dlon, lat + dlat)))
PY
)
[ -n "$UTARA" ] || exit 1

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

ALAT=$HOME/.cache/gcs/pmtiles-$VERSI
if [ ! -x "$ALAT" ]; then
  echo "Mengunduh alat pmtiles $VERSI ..."
  curl -fsSL --retry 3 -o "$TMP/alat.tar.gz" \
    "https://github.com/protomaps/go-pmtiles/releases/download/v$VERSI/go-pmtiles_${VERSI}_Linux_x86_64.tar.gz"
  echo "$SHA256  $TMP/alat.tar.gz" | sha256sum -c --quiet
  tar -xzf "$TMP/alat.tar.gz" -C "$TMP" pmtiles
  install -D -m 755 "$TMP/pmtiles" "$ALAT"
fi

# Berkas dunia dibuat ulang tiap hari dan hanya disimpan seminggu, jadi namanya ditanyakan dulu.
DUNIA=$(curl -fsS --retry 3 https://build-metadata.protomaps.dev/builds.json |
  python3 -c 'import json, sys; print(max(b["key"] for b in json.load(sys.stdin)))')
[[ $DUNIA =~ ^[0-9]{8}\.pmtiles$ ]] || { echo "[GAGAL] nama berkas dunia tidak dikenal: $DUNIA"; exit 1; }
echo "Mengambil potongan $KM x $KM km di sekitar $LAT, $LON dari $DUNIA ..."
# Alat ini tidak mencoba ulang sendiri, dan satu jawaban DNS yang lambat sudah cukup untuk menggagalkannya.
for COBA in 1 2 3; do
  "$ALAT" extract "https://build.protomaps.com/$DUNIA" "$TMP/area.pmtiles" \
    --bbox="$BARAT,$SELATAN,$TIMUR,$UTARA" --maxzoom="$ZOOM" && break
  [ "$COBA" -lt 3 ] || { echo "[GAGAL] peta tidak bisa diunduh, cek internet"; exit 1; }
  echo "Mencoba lagi ..."; sleep 3
done
"$ALAT" verify "$TMP/area.pmtiles"

mkdir -p "$TUJUAN"
cp "$TMP/area.pmtiles" "$TUJUAN/area.pmtiles"
printf '{"lat": %s, "lon": %s, "km": %s, "barat": %s, "selatan": %s, "timur": %s, "utara": %s, "zoom": %s, "data": "%s"}\n' \
  "$LAT" "$LON" "$KM" "$BARAT" "$SELATAN" "$TIMUR" "$UTARA" "$ZOOM" "${DUNIA%.pmtiles}" > "$TUJUAN/area.json"

UKURAN=$(stat -c %s "$TUJUAN/area.pmtiles")
echo "[OK] app/assets/peta/area.pmtiles, $((UKURAN / 1000000)) MB"
if [ "$UKURAN" -gt 50000000 ]; then
  echo "[PERHATIAN] Di atas 50 MB: jangan di-commit, GitHub menolak berkas di atas 100 MB. Kecilkan luasnya."
fi
echo "Pasang ke web server: ./scripts/ctrl.sh ansible-playbook playbooks/site.yml --tags app"
