#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Re-enter as the regular desktop user if invoked from a root shell.
# Prefer sudo's original user, then the project owner. Never embed ngrok credentials
# in the archive or .env; only copy the local ngrok config with owner-only permissions.
if [[ "${EUID:-$(id -u)}" -eq 0 && "${NAWASENA_REEXEC_AS_USER:-0}" != "1" ]]; then
  RUN_AS_USER="${SUDO_USER:-}"
  if [[ -z "$RUN_AS_USER" || "$RUN_AS_USER" == "root" ]]; then
    # ZIPs may be extracted from a root shell. Walk upward until a non-root-owned
    # directory reveals the regular desktop user who owns Downloads/Home.
    PROBE_DIR="$ROOT_DIR"
    while [[ "$PROBE_DIR" != "/" ]]; do
      CANDIDATE_USER="$(stat -c '%U' "$PROBE_DIR" 2>/dev/null || true)"
      if [[ -n "$CANDIDATE_USER" && "$CANDIDATE_USER" != "root" ]] && id "$CANDIDATE_USER" >/dev/null 2>&1; then
        RUN_AS_USER="$CANDIDATE_USER"
        break
      fi
      PROBE_DIR="$(dirname "$PROBE_DIR")"
    done
  fi
  if [[ -z "$RUN_AS_USER" || "$RUN_AS_USER" == "root" ]] || ! id "$RUN_AS_USER" >/dev/null 2>&1; then
    LOGIN_USER="$(logname 2>/dev/null || true)"
    if [[ -n "$LOGIN_USER" && "$LOGIN_USER" != "root" ]] && id "$LOGIN_USER" >/dev/null 2>&1; then
      RUN_AS_USER="$LOGIN_USER"
    fi
  fi
  if [[ -z "$RUN_AS_USER" || "$RUN_AS_USER" == "root" ]] || ! id "$RUN_AS_USER" >/dev/null 2>&1; then
    echo 'ERROR: Pengguna Linux biasa tidak dapat dideteksi. Jalankan dari akun desktop biasa (jangan dari shell root terpisah).' >&2
    exit 1
  fi
  RUN_AS_HOME="$(getent passwd "$RUN_AS_USER" | cut -d: -f6)"
  RUN_AS_GROUP="$(id -gn "$RUN_AS_USER")"
  if [[ -z "$RUN_AS_HOME" || ! -d "$RUN_AS_HOME" ]]; then
    echo "ERROR: Home directory pengguna $RUN_AS_USER tidak ditemukan." >&2
    exit 1
  fi
  ROOT_NGROK_CONFIG="/root/.config/ngrok/ngrok.yml"
  USER_NGROK_CONFIG="$RUN_AS_HOME/.config/ngrok/ngrok.yml"
  if [[ -f "$ROOT_NGROK_CONFIG" ]] && ngrok config check >/dev/null 2>&1; then
    if ! runuser -u "$RUN_AS_USER" -- env HOME="$RUN_AS_HOME" ngrok config check >/dev/null 2>&1; then
      install -d -o "$RUN_AS_USER" -g "$RUN_AS_GROUP" -m 700 "$RUN_AS_HOME/.config/ngrok"
      install -o "$RUN_AS_USER" -g "$RUN_AS_GROUP" -m 600 "$ROOT_NGROK_CONFIG" "$USER_NGROK_CONFIG"
      printf 'OK: Konfigurasi ngrok lokal disiapkan untuk pengguna %s (izin 600).\n' "$RUN_AS_USER"
    fi
  fi
  chown -R "$RUN_AS_USER:$RUN_AS_GROUP" "$ROOT_DIR"
  exec runuser -u "$RUN_AS_USER" -- env HOME="$RUN_AS_HOME" NAWASENA_REEXEC_AS_USER=1 bash "$ROOT_DIR/scripts/start-development.sh"
fi

for cmd in node npm python3 mysql sudo curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "ERROR: Perintah wajib tidak ditemukan: $cmd" >&2; exit 1; }
done
if ! command -v ngrok >/dev/null 2>&1; then
  cat >&2 <<'EOF'
ERROR: ngrok belum terpasang.
1. Instal ngrok dari https://ngrok.com/download/linux
2. Ambil authtoken dari dashboard ngrok.
3. Jalankan: ngrok config add-authtoken "TOKEN_NGROK_MILIKMU"
4. Ulangi: bash scripts/start-development.sh
EOF
  exit 1
fi
if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  cat <<'EOF'
INFO: .env belum ada; template lokal telah dibuat otomatis dengan permission 600.
Launcher akan lanjut tanpa berhenti. Karena kredensial Midtrans belum tersedia, checkout provider
akan tetap nonaktif sampai MIDTRANS_MERCHANT_ID, MIDTRANS_CLIENT_KEY, dan MIDTRANS_SERVER_KEY
Sandbox ditambahkan ke .env. Konfigurasi Production tetap terkunci nonaktif.
EOF
fi
[[ -f MIDTRANS-PAYMENT-SCHEMA.sql ]] || { echo 'ERROR: Skema pembayaran tidak ditemukan.' >&2; exit 1; }
[[ -f GUEST-EXPERIENCE-SCHEMA.sql ]] || { echo 'ERROR: Skema feedback tamu tidak ditemukan.' >&2; exit 1; }

printf '\nNawasena Stay v4.0.1 — satu-perintah development dengan ngrok\n'
printf 'Mode terkunci: Midtrans Sandbox; endpoint Production tidak digunakan.\n'
printf 'Kredensial Sandbox valid di .env akan dipertahankan; tanpa kredensial Sandbox, checkout eksternal dinonaktifkan.\n'
printf 'Booking eksperimen tidak akan di-reset. Hentikan server lama sebelum melanjutkan.\n\n'

# Validate the ngrok agent configuration before setup can mutate local databases.
if ! ngrok config check >/dev/null 2>&1; then
  cat >&2 <<'EOF'
ERROR: Konfigurasi ngrok belum valid.
1. Instal ngrok dari https://ngrok.com/download/linux
2. Ambil authtoken dari dashboard ngrok.
3. Jalankan: ngrok config add-authtoken "TOKEN_NGROK_MILIKMU"
4. Ulangi: bash scripts/start-development.sh
EOF
  exit 1
fi

# Ensure there is exactly one entry for each Midtrans setting. Preserve credentials
# only when they are a complete, correctly labelled Sandbox set; otherwise clear
# the entire set, including previously pasted Production keys, before any DB action.
python3 <<'PYTHON'
from pathlib import Path
import os, re

path=Path('.env')
lines=path.read_text().splitlines()
keys={
  'MIDTRANS_IS_PRODUCTION':'false',
  'NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION':'false',
  'MIDTRANS_MERCHANT_ID':'',
  'MIDTRANS_CLIENT_KEY':'',
  'MIDTRANS_SERVER_KEY':'',
}
values={}
positions={k: [] for k in keys}
for i,line in enumerate(lines):
  if line and not line.lstrip().startswith('#') and '=' in line:
    k,v=line.split('=',1); k=k.strip()
    if k in keys:
      positions[k].append(i)
      value=v.strip()
      if len(value)>=2 and value[0]==value[-1] and value[0] in ('"', "'"):
        value=value[1:-1]
      values[k]=value
for k,idxs in positions.items():
  if len(idxs)>1:
    raise SystemExit(f'ERROR: Variabel {k} duplikat di .env; hapus duplikat sebelum melanjutkan.')

mode_ok=values.get('MIDTRANS_IS_PRODUCTION','false').lower()=='false' and values.get('NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION','false').lower()=='false'
merchant=values.get('MIDTRANS_MERCHANT_ID','')
client=values.get('MIDTRANS_CLIENT_KEY','')
server=values.get('MIDTRANS_SERVER_KEY','')
sandbox_ok=(mode_ok and bool(re.fullmatch(r'G[A-Za-z0-9_-]+',merchant))
            and bool(re.fullmatch(r'(?:SB-)?Mid-client-[A-Za-z0-9_-]+',client))
            and bool(re.fullmatch(r'(?:SB-)?Mid-server-[A-Za-z0-9_-]+',server)))

if not sandbox_ok:
  keys['MIDTRANS_MERCHANT_ID']=''
  keys['MIDTRANS_CLIENT_KEY']=''
  keys['MIDTRANS_SERVER_KEY']=''
  message='Midtrans Sandbox belum dikonfigurasi: checkout eksternal dinonaktifkan. Aplikasi tetap dapat dijalankan.'
else:
  keys['MIDTRANS_MERCHANT_ID']=merchant
  keys['MIDTRANS_CLIENT_KEY']=client
  keys['MIDTRANS_SERVER_KEY']=server
  message='Kredensial terisi; checkout tetap terkunci pada endpoint Sandbox. Validitas akan dikonfirmasi oleh Midtrans.'

out=[]; seen=set()
for line in lines:
  if line and not line.lstrip().startswith('#') and '=' in line:
    k=line.split('=',1)[0].strip()
    if k in keys:
      if k not in seen:
        out.append(f'{k}={keys[k]}'); seen.add(k)
      continue
  out.append(line)
for k,v in keys.items():
  if k not in seen: out.append(f'{k}={v}')
path.write_text('\n'.join(out)+'\n')
os.chmod(path,0o600)
print('OK: Mode pembayaran development diverifikasi. Nilai kredensial tidak ditampilkan.')
print(message)
if not sandbox_ok:
  print('Untuk mengaktifkan Sandbox nanti: isi tiga MIDTRANS_* di .env dengan data dari dashboard Sandbox, lalu jalankan ulang script ini.')
PYTHON
# Do not allow shell-exported secrets/mode flags to override the guarded .env.
unset MIDTRANS_IS_PRODUCTION NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION MIDTRANS_MERCHANT_ID MIDTRANS_CLIENT_KEY MIDTRANS_SERVER_KEY || true

printf '\n[1/3] Menyiapkan skema booking, pembayaran, dan feedback tamu (idempoten)...\n'
sudo mysql < db/schema.sql
sudo mysql hotel_booking < MIDTRANS-PAYMENT-SCHEMA.sql
sudo mysql hotel_booking < GUEST-EXPERIENCE-SCHEMA.sql

printf '\n[2/3] Bootstrap akun admin, quality gate, dan validasi hasil eksperimen...\n'
export NAWASENA_USE_NGROK=1
bash scripts/bootstrap-local.sh
