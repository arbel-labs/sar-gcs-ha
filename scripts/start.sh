#!/usr/bin/env bash
# Nyalakan lab sampai siap dipakai, dari keadaan apa pun (mati, saved, atau sebagian menyala).
#
#   ./scripts/start.sh            # cek disk -> VM inti -> Ansible siap -> layanan -> cluster DB pulih -> status
#   ./scripts/start.sh --site     # sama, ditambah site.yml (samakan konfigurasi semua node)
#   ./scripts/start.sh --paksa    # tetap jalan walau ruang disk folder VM < 3 GB
#
# db-recover.yml aman walau cluster sudah ONLINE: ia hanya memeriksa ([OK]) dan bertindak kalau perlu
# (rebootClusterFromCompleteOutage setelah semua node DB mati, atau rejoin node yang tertinggal).
# [SIAP] hanya dicetak kalau VIP dipegang LB, semua web UP, semua anggota cluster ONLINE, jam node sinkron, dan firewall
# aktif di semua node.
# web4/db4/edge tidak ikut (autostart: false di Vagrantfile).
set -euo pipefail
cd "$(dirname "$0")/.."

SITE=0
PAKSA=0
for a in "$@"; do
  case "$a" in
    --site) SITE=1 ;;
    --paksa) PAKSA=1 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "argumen tidak dikenal: $a (lihat --help)" >&2; exit 2 ;;
  esac
done

VIP=192.168.10.10
langkah() { printf '\n==> [%s, +%ss] %s\n' "$(date +%H:%M:%S)" "$SECONDS" "$*"; }
gagal() { printf '\n[GAGAL] %s\n' "$*" >&2; exit 1; }

# Output Ansible (format yaml) memotong teks panjang ke beberapa baris. Gabungkan lagi, lalu buang
# awalan "- '" / "msg: '" dan kutip penutup, supaya tiap pesan [OK]/[STATUS]/lbX tampil satu baris.
ringkas() {
  awk '
    inq { s = $0; sub(/^ +/, "", s); buf = buf " " s; if ($0 ~ /\047$/) { print buf; inq = 0 }; next }
    /^ *(- |msg: )\047/ { buf = $0; if ($0 ~ /\047$/) print buf; else inq = 1; next }
    /ok=[0-9]+ / { print }
  ' | sed -E "s/^ *(- |msg: )'//; s/'\$//"
}

# Jalankan playbook di ctrl. Output dikembalikan lewat stdout; kalau gagal, ekornya ditulis ke stderr
# (supaya tetap terlihat walau pemanggil menangkap stdout) lalu berhenti.
playbook() {
  local hasil
  if ! hasil=$(./scripts/ctrl.sh ansible-playbook "$@" 2>&1); then
    printf '%s\n' "$hasil" | tail -40 >&2
    gagal "ansible-playbook $* gagal (output di atas)"
  fi
  printf '%s\n' "$hasil"
}

# VM yang di-resume dari keadaan "saved" kadang kartu jaringan lab-nya (eth1, driver e1000) macet mengirim:
# kernel mencatat "e1000 ... eth1: Detected Tx Unit Hang" dan node tidak terjangkau dari ctrl ("No route to
# host"), padahal VM-nya hidup. Reset kartunya lewat jalur NAT Vagrant (vagrant ssh tidak lewat eth1).
reset_nic() {
  echo "   $1 tidak terjangkau lewat jaringan lab: reset kartu eth1 lewat vagrant ssh"
  vagrant ssh "$1" -c "sudo ip link set eth1 down; sleep 1; sudo ip link set eth1 up" >/dev/null 2>&1 || true
}

# Ruang disk host. Disk VM (linked clone) terus membesar selama lab dipakai. Kalau drive-nya penuh, VirtualBox
# menjeda VM (state "paused") di tengah jalan; setelah dilanjutkan bisa muncul gangguan lanjutan (kartu jaringan
# macet, cluster DB kehilangan quorum). Jadi cek dulu sebelum menyalakan apa pun.
MIN_GB=3     # di bawah ini menolak (kecuali --paksa)
SARAN_GB=10  # di bawah ini hanya peringatan
unixpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s\n' "$1"; fi; }
cek_disk() {
  local vbm="" folder kb gb
  [ -n "${VBOX_MSI_INSTALL_PATH:-}" ] && vbm="$(unixpath "$VBOX_MSI_INSTALL_PATH")/VBoxManage.exe"
  [ -x "$vbm" ] || vbm=$(command -v VBoxManage 2>/dev/null || true)
  folder=$([ -n "$vbm" ] && "$vbm" list systemproperties 2>/dev/null | sed -n 's/^Default machine folder: *//p' | tr -d '\r' || true)
  if [ -z "$folder" ]; then echo "   folder VM tidak terbaca, cek disk dilewati"; return 0; fi
  kb=$(df -Pk "$(unixpath "$folder")" | awk 'NR == 2 { print $4 }')
  gb=$((kb / 1024 / 1024))
  echo "   ruang kosong di drive folder VM ($folder): $gb GB"
  if [ "$gb" -lt "$MIN_GB" ]; then
    [ "$PAKSA" -eq 1 ] || gagal "ruang disk tinggal $gb GB (< $MIN_GB GB): VM akan dijeda VirtualBox kalau disk penuh. Kosongkan ruang dulu, atau jalankan dengan --paksa"
    echo "   [PERINGATAN] --paksa: lanjut walau ruang < $MIN_GB GB"
  elif [ "$gb" -lt "$SARAN_GB" ]; then
    echo "   [PERINGATAN] ruang < $SARAN_GB GB. Disk VM terus membesar selama lab dipakai, jadi pantau sisanya"
  fi
}

langkah "0/5 cek ruang disk host"
cek_disk

langkah "1/5 nyalakan VM inti (vagrant up)"
vagrant up

langkah "2/5 tunggu semua node bisa dihubungi Ansible"
siap=0
sudah_reset=" "
for i in $(seq 1 12); do
  out=$(./scripts/ctrl.sh ansible all -m ping -o 2>&1 || true)
  ok=$(grep -c '| SUCCESS' <<<"$out" || true)
  bad=$(grep -cE '\| (UNREACHABLE|FAILED)' <<<"$out" || true)
  echo "   percobaan $i: $ok SUCCESS, $bad belum"
  if [ "$ok" -gt 0 ] && [ "$bad" -eq 0 ]; then siap=1; break; fi
  # Beri waktu boot 2 percobaan dulu; setelah itu node yang masih tidak terjangkau di-reset kartunya (sekali).
  if [ "$i" -ge 2 ]; then
    for n in $(grep -oE '^[a-z0-9]+ \| UNREACHABLE' <<<"$out" | cut -d' ' -f1); do
      case "$sudah_reset" in *" $n "*) ;; *) reset_nic "$n"; sudah_reset="$sudah_reset$n " ;; esac
    done
  fi
  sleep 10
done
[ "$siap" -eq 1 ] || { printf '%s\n' "$out"; gagal "ada node yang tidak bisa dihubungi. Cek: vagrant status"; }

# Jam: VM yang di-resume dari keadaan saved tertinggal sejak di-save (bisa beberapa menit). chrony melompatkannya
# (makestep 1 -1) setelah cukup sampel dari ctrl, tapi dengan jadwal tanya biasa itu bisa ±100 s setelah resume atau
# setelah kartu eth1 di-reset. burst = tanya ctrl sekarang, jadi lebih cepat; penilaian akhir menunggu hasilnya
# (chronyc waitsync).
./scripts/ctrl.sh ansible 'all:!controller' -b -o -m command -a "chronyc burst 4/4" >/dev/null 2>&1 || true

# Catatan: playbook dijalankan lewat out=$(...) (bukan langsung di pipeline), supaya kalau gagal
# skrip berhenti di sini (set -e), bukan hanya subshell pipeline-nya.
if [ "$SITE" -eq 1 ]; then
  langkah "    samakan konfigurasi semua node (site.yml)"
  out=$(playbook playbooks/site.yml)
  ringkas <<<"$out" | grep -E 'ok=' || true
fi

langkah "3/5 pastikan layanan inti menyala (services.yml)"
out=$(playbook playbooks/services.yml)
nyala=$(grep -oE '^changed: \[[a-z0-9]+\]( => \(item=[a-z0-9-]+\))?' <<<"$out" \
  | sed -E 's/^changed: \[([a-z0-9]+)\]( => \(item=([a-z0-9-]+)\))?/\1 \3/; s/ +$//' | paste -sd, - | sed 's/,/, /g' || true)
if [ -n "$nyala" ]; then echo "   dinyalakan lagi: $nyala"; else echo "   semua layanan sudah menyala"; fi

langkah "4/5 pulihkan / periksa cluster database (db-recover.yml)"
out=$(playbook playbooks/db-recover.yml)
ringkas <<<"$out" | grep -E '^\[(OK|CHANGED|WARN|FATAL)\]' || true

langkah "5/5 status lab"
out=$(playbook playbooks/status.yml)
status=$(ringkas <<<"$out" | grep -E '^(lb[0-9]+:|\[STATUS\])' || true)
printf '%s\n' "$status"

# Jam tiap node selain ctrl harus tersinkron dengan sisa koreksi < 10 ms (tunggu paling lama 30 s). ctrl tidak
# diperiksa: saat internet putus ia memakai jamnya sendiri (local stratum 10), yang oleh waitsync selalu dianggap
# belum sinkron, padahal node lain tetap seragam mengikutinya.
jam=$(./scripts/ctrl.sh ansible 'all:!controller' -b -o -m command -a "chronyc waitsync 30 0.01 0 1" 2>&1 || true)
jam_ok=$(grep -c '| CHANGED' <<<"$jam" || true)
jam_belum=$(grep -oE '^[a-z0-9]+ \| (FAILED|UNREACHABLE)' <<<"$jam" | cut -d' ' -f1 | paste -sd, - | sed 's/,/, /g' || true)
if [ -n "$jam_belum" ]; then echo "jam: belum sinkron di $jam_belum"; else echo "jam: $jam_ok node mengikuti ctrl, sisa koreksi < 10 ms"; fi

# Penilaian akhir: VIP dipegang LB, tidak ada backend DOWN, semua anggota cluster ONLINE, jam sinkron, firewall aktif,
# dan VIP menjawab lewat HTTPS.
masalah=()
grep -q 'MEMEGANG VIP' <<<"$status" || masalah+=("tidak ada LB yang memegang VIP")
if grep -qE '=(DOWN|MAINT|NOLB)|tidak menjawab' <<<"$status"; then masalah+=("ada web server yang tidak UP di HAProxy"); fi
if grep -qE '^\[STATUS\] ONLINE ([0-9]+) dari ([0-9]+)' <<<"$status"; then
  read -r on tot < <(sed -nE 's/^\[STATUS\] ONLINE ([0-9]+) dari ([0-9]+).*/\1 \2/p' <<<"$status")
  [ "$on" = "$tot" ] || masalah+=("cluster DB baru $on dari $tot anggota ONLINE")
else masalah+=("status cluster DB tidak terbaca"); fi
if [ -n "$jam_belum" ] || [ "$jam_ok" -eq 0 ]; then masalah+=("jam belum sinkron${jam_belum:+ di: $jam_belum}"); fi
grep -qF '[STATUS] firewall aktif di semua node' <<<"$status" || masalah+=("ada node tanpa firewall")
# --ssl-no-revoke: CA lab tidak punya daftar sertifikat yang dicabut, yang diminta curl bawaan Windows.
kode=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 --cacert .lab/tls/ca.crt --ssl-no-revoke \
  "https://$VIP/health.php" || true)
[ "$kode" = "200" ] || masalah+=("https://$VIP belum menjawab (HTTP $kode)")

if [ "${#masalah[@]}" -gt 0 ]; then
  printf '\n[PERHATIAN] lab menyala tapi belum sehat (%s detik):\n' "$SECONDS"
  printf '  - %s\n' "${masalah[@]}"
  echo "  Coba: ./scripts/start.sh --site, lalu ./scripts/ctrl.sh ansible-playbook playbooks/status.yml"
  exit 1
fi
printf '\n[SIAP] dalam %s detik. Dashboard: https://%s  ·  stats HAProxy: http://192.168.10.11:8404/stats\n' "$SECONDS" "$VIP"
