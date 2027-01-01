#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$ROOT_DIR/scripts/start-development.sh" ]]; then
  echo "ERROR: Struktur proyek tidak lengkap: scripts/start-development.sh tidak ditemukan." >&2
  exit 1
fi
exec bash "$ROOT_DIR/scripts/start-development.sh"
