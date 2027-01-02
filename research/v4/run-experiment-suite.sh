#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

# Historical desktop pilot only. The final thesis path must use the pinned,
# disposable launcher rather than the host MySQL/.env setup.
if [[ "${RESEARCH_PROFILE:-thesis}" != pilot ]]; then
  echo 'REFUSED: use npm run research:thesis with the separately approved launch arguments.' >&2
  exit 2
fi

# Never perform setup as root directly: re-enter as the desktop/project owner.
if [[ "${EUID:-$(id -u)}" -eq 0 && "${NAWASENA_RESEARCH_REEXEC:-0}" != "1" ]]; then
  RUN_AS_USER="${SUDO_USER:-}"
  if [[ -z "$RUN_AS_USER" || "$RUN_AS_USER" == "root" ]]; then
    PROBE_DIR="$ROOT_DIR"
    while [[ "$PROBE_DIR" != "/" ]]; do
      CANDIDATE_USER="$(stat -c '%U' "$PROBE_DIR" 2>/dev/null || true)"
      if [[ -n "$CANDIDATE_USER" && "$CANDIDATE_USER" != "root" ]] && id "$CANDIDATE_USER" >/dev/null 2>&1; then RUN_AS_USER="$CANDIDATE_USER"; break; fi
      PROBE_DIR="$(dirname "$PROBE_DIR")"
    done
  fi
  if [[ -z "$RUN_AS_USER" || "$RUN_AS_USER" == "root" ]] || ! id "$RUN_AS_USER" >/dev/null 2>&1; then
    echo 'ERROR: Could not identify the normal Linux project owner; do not run the research server as root.' >&2
    exit 1
  fi
  RUN_AS_HOME="$(getent passwd "$RUN_AS_USER" | cut -d: -f6)"
  RUN_AS_GROUP="$(id -gn "$RUN_AS_USER")"
  chown -R "$RUN_AS_USER:$RUN_AS_GROUP" "$ROOT_DIR"
  exec runuser -u "$RUN_AS_USER" -- env HOME="$RUN_AS_HOME" NAWASENA_RESEARCH_REEXEC=1 \
    RESEARCH_PROFILE="${RESEARCH_PROFILE:-thesis}" RESEARCH_SEED="${RESEARCH_SEED:-20261019}" bash "$ROOT_DIR/research/v4/run-experiment-suite.sh"
fi

for command in node npm python3 sudo mysql curl; do
  command -v "$command" >/dev/null 2>&1 || { echo "ERROR: required command missing: $command" >&2; exit 1; }
done
[[ -f .env ]] || { echo 'ERROR: .env not found. Run the normal V4 setup once first.' >&2; exit 1; }
[[ "$(node -p "require('./package.json').version")" == "4.0.1" ]] || { echo 'ERROR: This script must run from Nawasena Stay V4.0.1.' >&2; exit 1; }

# Dependencies are installed locally; first install generates the lockfile in the actual test environment.
if [[ -f package-lock.json ]]; then
  npm ci --no-audit --no-fund
else
  # Generate a real dependency lock from the registry on the test machine; never fabricate one.
  npm install --no-audit --no-fund
fi
if [[ ! -f package-lock.json ]]; then
  echo 'ERROR: package-lock.json was not generated. Cannot start a strict research run without a resolved dependency snapshot.' >&2
  exit 1
fi

PROFILE="${RESEARCH_PROFILE:-thesis}"
SEED="${RESEARCH_SEED:-20261019}"
RUN_ID="v4-$(date -u +%Y%m%dT%H%M%SZ)-$$"
RUN_DIR="$ROOT_DIR/research/v4/runs/$RUN_ID"
DATASET_DIR="$RUN_DIR/dataset"
mkdir -p "$DATASET_DIR"
chmod 700 "$RUN_DIR" "$DATASET_DIR"

printf '\nNawasena Stay V4.0.1 — controlled local research suite\n'
printf 'Profile: %s | seed: %s | DB: hotel_booking_research_v4\n' "$PROFILE" "$SEED"
printf 'This suite uses explicitly synthetic data and the optimized production server bound to localhost; it does not open ngrok.\n'
printf 'Only the isolated research database will be reseeded. The hotel_booking database is not the target.\n'
printf 'Full thesis profile: 1,350 trials / 97,470 request attempts. Pilot profile: 24 trials.\n\n'

# Run source checks before creating the isolated V4 dataset. The separate
# V3 benchmark validator (npm run test:results) requires historical observations
# and their matching source revision; never use it as evidence for a V4 run.
npm run quality:all

bash research/v4/prepare-database.sh
BASE_DATE="$(date -u +%F)"
node research/v4/generate-dataset.mjs --seed "$SEED" --base-date "$BASE_DATE" --output "$DATASET_DIR"
node research/v4/validate-dataset.mjs "$DATASET_DIR/dataset.json"
DB_NAME=hotel_booking_research_v4 node --env-file=.env research/v4/seed-research-db.mjs "$DATASET_DIR/dataset.json"

PORT="${RESEARCH_PORT:-3100}"
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then echo "ERROR: invalid RESEARCH_PORT: $PORT" >&2; exit 1; fi
if curl --max-time 1 -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "ERROR: port $PORT already serves an app. Stop it or change RESEARCH_PORT; refusing to use an unknown server." >&2
  exit 1
fi
APP_LOG="$RUN_DIR/application.log"
APP_PID=""
cleanup() {
  set +e
  if [[ -n "${APP_PID:-}" ]] && kill -0 "$APP_PID" 2>/dev/null; then kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; fi
}
trap cleanup EXIT INT TERM

# Node 22.13–22.17 needs explicit type stripping for the shared TS validator.
RESEARCH_NODE_OPTIONS="${NODE_OPTIONS:-}"
if node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major === 22 && minor < 18 ? 0 : 1)'; then
  RESEARCH_NODE_OPTIONS="${RESEARCH_NODE_OPTIONS:+$RESEARCH_NODE_OPTIONS }--experimental-strip-types"
fi
NODE_OPTIONS="$RESEARCH_NODE_OPTIONS" DB_NAME=hotel_booking_research_v4 ENABLE_TEST_RESET=false NAWASENA_ALLOW_REMOTE_RESEARCH=false \
NAWASENA_RESEARCH_MODE=true NODE_ENV=production S1_RACE_DELAY_MS=50 PORT="$PORT" \
node --env-file=.env research/v4/local-server.mjs >"$APP_LOG" 2>&1 &
APP_PID=$!
READY=0
for _ in $(seq 1 120); do
  if ! kill -0 "$APP_PID" 2>/dev/null; then cat "$APP_LOG" >&2; echo 'ERROR: production research server exited during startup.' >&2; exit 1; fi
  if curl --max-time 2 -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then READY=1; break; fi
  sleep 0.5
done
if [[ "$READY" != "1" ]]; then cat "$APP_LOG" >&2; echo 'ERROR: production research server readiness timeout.' >&2; exit 1; fi
NAWASENA_SMOKE_BASE_URL="http://127.0.0.1:${PORT}" node scripts/smoke-test.mjs

export DB_NAME=hotel_booking_research_v4
export BASE_URL="http://127.0.0.1:${PORT}"
export S1_RACE_DELAY_MS=50
export RESEARCH_PROFILE="$PROFILE"
export RESEARCH_SEED="$SEED"
export RESEARCH_RUN_DIR="$RUN_DIR"
export RESEARCH_DATASET_JSON="$DATASET_DIR/dataset.json"
node --env-file=.env research/v4/run-experiment.mjs
node research/v4/validate-run.mjs "$RUN_DIR"
node research/v4/analyze-results.mjs "$RUN_DIR"
node research/v4/validate-run.mjs "$RUN_DIR" --require-analysis

printf '\nRESEARCH RUN FINISHED. Artifacts: %s\n' "$RUN_DIR"
printf 'The suite is complete only if run-manifest.json reports status=completed and validate-run.mjs passed.\n'
printf 'Application log: %s\n' "$APP_LOG"
