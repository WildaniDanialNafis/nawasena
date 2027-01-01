#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for cmd in node npm python3 mysql sudo; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Perintah wajib tidak ditemukan: $cmd" >&2
    exit 1
  fi
done

if [[ ! -f .env.example ]]; then
  echo "ERROR: .env.example tidak ditemukan pada root proyek." >&2
  exit 1
fi

printf '\nNawasena Stay v4.0.1 — bootstrap lokal satu perintah\n'
printf 'Database: hotel_booking | akun aplikasi: hotel_app@127.0.0.1\n'
printf 'Akun DB akan diselaraskan otomatis melalui sudo mysql; booking yang ada tidak di-reset.\n'
printf 'Hentikan server Nawasena lama sebelum melanjutkan.\n\n'

# Minta otorisasi sudo sekali di awal; Ubuntu memakai root@localhost via auth_socket.
sudo -v

# Create a local .env if needed but preserve unrelated local settings on reruns.
if [[ ! -f .env ]]; then
  cp .env.example .env
fi
chmod 600 .env

# Ask the operator for the intended Super Admin password every bootstrap run so
# the credential used at the end of this run is known, even after a failed attempt.
read -r -s -p 'Password Super Admin baru (min. 14 karakter; huruf/angka/simbol !@#$%^&*()_+=.,:-): ' ADMIN_PASSWORD_INPUT
printf '\n'
read -r -s -p 'Ulangi password Super Admin: ' ADMIN_PASSWORD_CONFIRM
printf '\n'
if [[ "$ADMIN_PASSWORD_INPUT" != "$ADMIN_PASSWORD_CONFIRM" ]]; then
  echo 'ERROR: Password Super Admin tidak sama.' >&2
  exit 1
fi
if (( ${#ADMIN_PASSWORD_INPUT} < 14 )) || [[ "$ADMIN_PASSWORD_INPUT" =~ (replace-this|change-me|change_me|your-password) ]]; then
  echo 'ERROR: Password Super Admin harus unik, bukan placeholder, dan minimal 14 karakter.' >&2
  exit 1
fi
if [[ "$ADMIN_PASSWORD_INPUT" == *$'\n'* || "$ADMIN_PASSWORD_INPUT" == *$'\r'* ]]; then
  echo 'ERROR: Password tidak boleh memuat baris baru.' >&2
  exit 1
fi

# Generate a dedicated local app-account password, then ensure the exact same
# value is stored in .env and applied to MySQL. Safe alphabet avoids SQL quoting
# ambiguity; password includes lower/upper/digit/symbol classes.
export BOOTSTRAP_DB_PASSWORD="$(python3 - <<'PY'
import secrets
print(secrets.token_urlsafe(32) + 'Aa1!')
PY
)"
export BOOTSTRAP_ADMIN_PASSWORD="$ADMIN_PASSWORD_INPUT"
unset ADMIN_PASSWORD_INPUT ADMIN_PASSWORD_CONFIRM

python3 <<'PY'
from pathlib import Path
import os

import re

admin_password = os.environ['BOOTSTRAP_ADMIN_PASSWORD']
if not re.fullmatch(r'[A-Za-z0-9!@#$%^&*()_+=.,:-]{14,}', admin_password):
    raise SystemExit('ERROR: Password Super Admin minimal 14 karakter dan hanya boleh memakai huruf, angka, serta simbol !@#$%^&*()_+=.,:- (hindari kutip, backslash, spasi, dan baris baru).')

path = Path('.env')
lines = path.read_text().splitlines()
values = {
    'DB_HOST': '127.0.0.1',
    'DB_PORT': '3306',
    'DB_USER': 'hotel_app',
    'DB_PASSWORD': os.environ['BOOTSTRAP_DB_PASSWORD'],
    'DB_NAME': 'hotel_booking',
    'ADMIN_NAME': 'Nawasena Super Admin',
    'ADMIN_EMAIL': 'superadmin@nawasena.com',
    'ADMIN_PASSWORD': os.environ['BOOTSTRAP_ADMIN_PASSWORD'],
    'ADMIN_SESSION_DAYS': '7',
    'ENABLE_TEST_RESET': 'false',
}

def quote(value: str) -> str:
    if '\n' in value or '\r' in value:
        raise SystemExit('ERROR: Nilai .env tidak boleh memuat baris baru.')
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'

for key, value in values.items():
    positions = [i for i, line in enumerate(lines) if line.strip().startswith(f'{key}=')]
    if len(positions) > 1:
        raise SystemExit(f'ERROR: Konfigurasi {key} duplikat di .env; rapikan sebelum melanjutkan.')
    replacement = f'{key}={quote(value)}'
    if positions:
        lines[positions[0]] = replacement
    else:
        lines.append(replacement)
path.write_text('\n'.join(lines) + '\n')
os.chmod(path, 0o600)
PY
unset BOOTSTRAP_DB_PASSWORD BOOTSTRAP_ADMIN_PASSWORD

# Test parsing before touching database credentials.
node --env-file=.env -e '
const required = ["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME", "ADMIN_EMAIL", "ADMIN_PASSWORD"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) { console.error(`ERROR: Environment tidak lengkap: ${missing.join(", ")}`); process.exit(1); }
if (process.env.ADMIN_EMAIL.toLowerCase() !== "superadmin@nawasena.com") { console.error("ERROR: Email bootstrap tidak valid."); process.exit(1); }
if (process.env.ENABLE_TEST_RESET !== "false") { console.error("ERROR: ENABLE_TEST_RESET harus false untuk penggunaan normal."); process.exit(1); }
console.log("OK: .env terbaca, email Super Admin benar, reset destructive nonaktif.");
'

printf '\n[1/6] Instal dependensi...\n'
if [[ -f package-lock.json ]]; then
  npm ci --no-audit --no-fund
else
  echo 'INFO: package-lock.json belum tersedia; npm akan menyelesaikan dependensi dan membuat lockfile lokal.'
  npm install --no-audit --no-fund
fi

printf '\n[2/6] Selaraskan password akun MySQL dan migrasikan skema...\n'
bash scripts/migrate-local-rbac.sh

printf '\n[3/6] Buat katalog RBAC dan akun Super Admin...\n'
node --env-file=.env scripts/setup-admin.mjs

printf '\n[4/6] Jalankan quality gate (lint, typecheck, unit, build)...\n'
npm run quality:all

printf '\n[5/6] Validasi hasil eksperimen tersimpan...\n'
npm run test:results

printf '\n[6/6] Menjalankan server development...\n'
printf 'Login admin: http://localhost:3000/login\n'
printf 'Email: superadmin@nawasena.com\n'
printf 'Password: password yang dimasukkan pada awal bootstrap ini\n'
printf 'ENABLE_TEST_RESET=false; booking eksperimen tidak dihapus oleh bootstrap.\n\n'
if [[ "${NAWASENA_USE_NGROK:-0}" == "1" ]]; then
  exec bash scripts/dev-with-ngrok.sh
fi
npm run dev
