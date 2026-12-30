#!/usr/bin/env bash
# CA lab + sertifikat server, dengan openssl. Dijalankan role tls di ctrl.
#
#   buat-sertifikat.sh <folder> <umur hari> <sisa hari> <jaringan lab> <nama=ip,ip,...> [<nama=ip,...> ...]
#   buat-sertifikat.sh /vagrant/.lab/tls 825 30 192.168.10.0/24 lb=192.168.10.10,192.168.10.11 ctrl=192.168.10.40
#
# Hasil: ca.crt (dipasang di browser dan ctrl) dan <nama>.pem (sertifikat + kunci, dipasang di server).
# Kunci CA hanya ada di RAM selama skrip ini jalan, lalu hilang. Siapa pun yang memegang kunci CA bisa membuat sertifikat
# yang dipercaya laptop, jadi paling aman kalau kuncinya memang tidak ada lagi. Sebagai lapis kedua, CA ini dibatasi:
# sertifikat untuk alamat di luar jaringan lab, atau untuk nama situs apa pun, tidak berlaku (nameConstraints).
set -euo pipefail
umask 077
FOLDER=$1 UMUR=$2 SISA=$3 JARINGAN=$4
shift 4

# 192.168.10.0/24 -> 192.168.10.0/255.255.255.0, bentuk yang diminta openssl
netmask() {
  local m=$(( (0xffffffff << (32 - ${1#*/})) & 0xffffffff ))
  printf '%s/%d.%d.%d.%d' "${1%/*}" $((m >> 24)) $((m >> 16 & 255)) $((m >> 8 & 255)) $((m & 255))
}
# Daftar alamat dalam bentuk dan urutan yang sama, supaya yang diminta bisa dibandingkan dengan yang terpasang.
san() { local ip; for ip in ${1//,/ }; do printf 'IP:%s\n' "$ip"; done | sort | paste -sd,; }
san_terpasang() {
  openssl x509 -in "$1" -noout -ext subjectAltName | sed -n 's/IP Address/IP/g; s/^ *IP:/IP:/p' | tr -d ' ' |
    tr , '\n' | sort | paste -sd,
}

alasan=""
[ -s "$FOLDER/ca.crt" ] || alasan="belum ada"
for l in "$@"; do
  [ -z "$alasan" ] || break
  pem="$FOLDER/${l%%=*}.pem"
  if [ ! -s "$pem" ] || ! openssl verify -CAfile "$FOLDER/ca.crt" "$pem" >/dev/null 2>&1; then alasan="${l%%=*} belum punya sertifikat yang sah"
  elif ! openssl x509 -in "$pem" -noout -checkend $((SISA * 86400)) >/dev/null; then alasan="masa berlakunya tinggal kurang dari $SISA hari"
  elif [ "$(san_terpasang "$pem")" != "$(san "${l#*=}")" ]; then alasan="alamat ${l%%=*} berubah"; fi
done
if [ -z "$alasan" ]; then
  echo "[OK] sertifikat HTTPS berlaku $(openssl x509 -in "$FOLDER/ca.crt" -noout -enddate | sed 's/notAfter=/sampai /')"
  exit 0
fi

RAM=$(mktemp -d -p /dev/shm)
trap 'rm -rf "$RAM"' EXIT
# openssl menulis kemajuannya ke stderr walau berhasil; ditampilkan hanya kalau gagal.
ssl() { openssl "$@" 2>"$RAM/pesan" || { cat "$RAM/pesan" >&2; return 1; }; }
cat > "$RAM/ca.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ca
prompt = no
[dn]
CN = CA Lab GCS SAR
[ca]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical, permitted;IP:$(netmask "$JARINGAN"), permitted;DNS:lab.invalid, permitted;email:lab.invalid
EOF
kunci=(-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes)
ssl req -x509 "${kunci[@]}" -config "$RAM/ca.cnf" -days "$UMUR" -keyout "$RAM/ca.key" -out "$RAM/ca.crt"
for l in "$@"; do
  nama=${l%%=*}
  cat > "$RAM/ext" <<EOF
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
subjectAltName = $(san "${l#*=}")
EOF
  ssl req -new "${kunci[@]}" -subj "/CN=$nama GCS SAR" -keyout "$RAM/kunci" -out "$RAM/csr"
  ssl x509 -req -in "$RAM/csr" -CA "$RAM/ca.crt" -CAkey "$RAM/ca.key" -CAcreateserial -days "$UMUR" \
    -extfile "$RAM/ext" -out "$RAM/sertifikat"
  ssl verify -CAfile "$RAM/ca.crt" "$RAM/sertifikat" >/dev/null
  cat "$RAM/sertifikat" "$RAM/kunci" > "$RAM/$nama.pem"
done
mkdir -p "$FOLDER"
for l in "$@"; do cp "$RAM/${l%%=*}.pem" "$FOLDER/"; done
cp "$RAM/ca.crt" "$FOLDER/"
echo "[CHANGED] CA dan sertifikat HTTPS baru dibuat ($alasan). Browser di laptop perlu diberi tahu: README, bagian Keamanan"
