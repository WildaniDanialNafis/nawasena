#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for cmd in ngrok curl python3 node; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ERROR: Perintah wajib tidak ditemukan: $cmd" >&2
    exit 1
  }
done
[[ -x node_modules/.bin/next ]] || {
  echo 'ERROR: Next.js belum terpasang. Jalankan npm install (atau scripts/bootstrap-local.sh) terlebih dahulu.' >&2
  exit 1
}

PORT="${PORT:-3000}"
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "ERROR: PORT tidak valid: $PORT" >&2
  exit 1
fi

# Read only NGROK_DOMAIN from .env without evaluating/sourcing the file.
ENV_NGROK_DOMAIN="$(python3 - <<'PYTHON'
from pathlib import Path
p = Path('.env')
if p.exists():
    for line in p.read_text().splitlines():
        s = line.strip()
        if not s or s.startswith('#') or '=' not in s:
            continue
        key, value = s.split('=', 1)
        if key.strip() == 'NGROK_DOMAIN':
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            print(value)
            break
PYTHON
)"
NGROK_DOMAIN="${NGROK_DOMAIN:-$ENV_NGROK_DOMAIN}"
if [[ -n "$NGROK_DOMAIN" ]]; then
  NGROK_DOMAIN="${NGROK_DOMAIN#https://}"
  NGROK_DOMAIN="${NGROK_DOMAIN#http://}"
  NGROK_DOMAIN="${NGROK_DOMAIN%/}"
  if [[ ! "$NGROK_DOMAIN" =~ ^[A-Za-z0-9.-]+$ || "$NGROK_DOMAIN" == *..* ]]; then
    echo 'ERROR: NGROK_DOMAIN tidak valid. Isi hanya hostname, misalnya nama.ngrok-free.dev.' >&2
    exit 1
  fi
fi

if curl --max-time 2 -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
  echo "ERROR: Port ${PORT} sudah melayani aplikasi lain. Hentikan server lama, lalu ulangi." >&2
  exit 1
fi

if ! ngrok config check >/dev/null 2>&1; then
  cat >&2 <<'EOF'
ERROR: Konfigurasi ngrok belum valid untuk pengguna Linux yang menjalankan npm run dev.
Siapkan authtoken secara lokal terlebih dahulu:
  ngrok config add-authtoken "TOKEN_NGROK_MILIKMU"
Jangan masukkan authtoken ke archive atau kirimkan ke chat.
EOF
  exit 1
fi

NGROK_LOG="$(mktemp -t nawasena-ngrok.XXXXXX.log)"
NGROK_PID=""
APP_PID=""
cleanup() {
  set +e
  if [[ -n "${APP_PID:-}" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null
    wait "$APP_PID" 2>/dev/null
  fi
  if [[ -n "${NGROK_PID:-}" ]] && kill -0 "$NGROK_PID" 2>/dev/null; then
    kill "$NGROK_PID" 2>/dev/null
    wait "$NGROK_PID" 2>/dev/null
  fi
  rm -f "$NGROK_LOG"
}
trap cleanup EXIT INT TERM

printf '\nNawasena Stay v4.0.1 — npm run dev + ngrok\n'
printf '[ngrok] Membuka tunnel HTTPS ke port %s...\n' "$PORT"
NGROK_ARGS=(http "$PORT" --log=stdout --log-format=logfmt)
if [[ -n "$NGROK_DOMAIN" ]]; then
  NGROK_ARGS+=(--url "https://${NGROK_DOMAIN}")
  printf '[ngrok] Domain dikonfigurasi: https://%s\n' "$NGROK_DOMAIN"
else
  printf '[ngrok] Domain statis tidak diatur; akan memakai URL HTTPS yang diberikan ngrok.\n'
fi
ngrok "${NGROK_ARGS[@]}" >"$NGROK_LOG" 2>&1 &
NGROK_PID=$!

PUBLIC_URL=""
for _ in $(seq 1 60); do
  if ! kill -0 "$NGROK_PID" 2>/dev/null; then
    echo 'ERROR: Proses ngrok berhenti sebelum tunnel siap.' >&2
    cat "$NGROK_LOG" >&2
    exit 1
  fi
  PUBLIC_URL="$(curl --max-time 2 -fsS http://127.0.0.1:4040/api/tunnels 2>/dev/null | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    urls = [item.get("public_url", "") for item in data.get("tunnels", [])]
    print(next((u.rstrip("/") for u in urls if u.startswith("https://")), ""))
except Exception:
    print("")
' 2>/dev/null || true)"
  if [[ "$PUBLIC_URL" =~ ^https://[^/]+$ ]]; then break; fi
  sleep 0.5
done

if [[ ! "$PUBLIC_URL" =~ ^https://[^/]+$ ]]; then
  echo 'ERROR: URL HTTPS ngrok tidak berhasil ditemukan.' >&2
  echo 'Periksa authtoken/domain, koneksi internet, dan log di bawah:' >&2
  cat "$NGROK_LOG" >&2
  exit 1
fi

# Inject the active public origin before Next.js starts for same-origin checks and Midtrans notification override.
export NGROK_PUBLIC_URL="$PUBLIC_URL"
printf '[ngrok] URL publik ditemukan: %s\n' "$PUBLIC_URL"
printf '[app] Menjalankan Next.js development server...\n'
node_modules/.bin/next dev --hostname 0.0.0.0 --port "$PORT" &
APP_PID=$!

READY=0
for _ in $(seq 1 120); do
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    echo 'ERROR: Next.js berhenti saat startup.' >&2
    exit 1
  fi
  if curl --max-time 2 -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.5
done
if [[ "$READY" != "1" ]]; then
  echo "ERROR: Next.js tidak merespons di port ${PORT}." >&2
  exit 1
fi

printf '[smoke] Memverifikasi halaman, database, API baca, dan security headers...\n'
NAWASENA_SMOKE_BASE_URL="http://127.0.0.1:${PORT}" node "$ROOT_DIR/scripts/smoke-test.mjs"

cat <<'STATUS'

Nawasena Stay siap melalui ngrok.
STATUS
printf '  Lokal        : http://127.0.0.1:%s\n' "$PORT"
printf '  HTTPS publik : %s\n' "$PUBLIC_URL"
printf '  Reservasi    : %s/reservasi\n' "$PUBLIC_URL"
printf '  Readiness    : %s/api/health\n' "$PUBLIC_URL"
printf '  Notifikasi   : %s/payment/notification\n' "$PUBLIC_URL"
printf '  Inspector    : http://127.0.0.1:4040\n\n'
printf 'Tekan Ctrl+C untuk menghentikan Next.js dan tunnel ngrok.\n\n'
wait "$APP_PID"
