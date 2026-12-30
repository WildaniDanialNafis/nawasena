#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for cmd in node python3 mysql sudo; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Perintah wajib tidak ditemukan: $cmd" >&2
    exit 1
  fi
done
if [[ ! -f .env ]]; then
  echo 'ERROR: .env belum ada. Jalankan scripts/bootstrap-local.sh.' >&2
  exit 1
fi

# Get credentials from Node's .env parser rather than sourcing .env as shell code.
export MIGRATION_DB_PASSWORD="$(node --env-file=.env -e 'process.stdout.write(process.env.DB_PASSWORD || "")')"
if [[ -z "$MIGRATION_DB_PASSWORD" ]]; then
  echo 'ERROR: DB_PASSWORD kosong di .env.' >&2
  exit 1
fi

# Bootstrap generates a URL-safe password plus Aa1!. Reject unsafe characters
# rather than concatenating untrusted values into administrative SQL.
if [[ ! "$MIGRATION_DB_PASSWORD" =~ ^[A-Za-z0-9_-]+Aa1!$ ]]; then
  echo 'ERROR: DB_PASSWORD harus dibuat melalui bootstrap-local.sh untuk menghindari SQL quoting yang tidak aman.' >&2
  exit 1
fi

# Create/repair both account host entries because MySQL on Ubuntu may resolve a
# TCP loopback client as localhost. Reset only this dedicated local app account.
python3 <<'PY'
import os
import subprocess
password = os.environ['MIGRATION_DB_PASSWORD']
sql = f"""
CREATE USER IF NOT EXISTS 'hotel_app'@'127.0.0.1' IDENTIFIED BY '{password}';
ALTER USER 'hotel_app'@'127.0.0.1' IDENTIFIED BY '{password}';
CREATE USER IF NOT EXISTS 'hotel_app'@'localhost' IDENTIFIED BY '{password}';
ALTER USER 'hotel_app'@'localhost' IDENTIFIED BY '{password}';
FLUSH PRIVILEGES;
"""
subprocess.run(['sudo', 'mysql'], input=sql, text=True, check=True)
PY
unset MIGRATION_DB_PASSWORD

if ! sudo mysql -Nse "SELECT 1 FROM mysql.user WHERE user='hotel_app' AND host='127.0.0.1' LIMIT 1" | grep -qx '1'; then
  echo 'ERROR: Akun MySQL hotel_app@127.0.0.1 belum tersedia setelah bootstrap.' >&2
  exit 1
fi

printf '[1/3] Menyiapkan tabel dasar yang idempoten (booking tidak di-reset)...\n'
sudo mysql < db/schema.sql

printf '[2/3] Membuat skema RBAC menggunakan administrator MySQL...\n'
sudo mysql < db/rbac-schema.sql

printf '[3/3] Membatasi privilege akun aplikasi ke DML...\n'
sudo mysql <<'SQL'
# MySQL requires the ALL PRIVILEGES, GRANT OPTION form without ON.
# This dedicated application account is then re-granted DML only on the app DB.
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'hotel_app'@'127.0.0.1';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'hotel_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON hotel_booking.* TO 'hotel_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON hotel_booking.* TO 'hotel_app'@'localhost';
FLUSH PRIVILEGES;
SQL

echo 'OK: Skema dasar dan RBAC siap; password akun MySQL cocok dengan .env; akun aplikasi hanya punya izin DML pada database hotel_booking.'
