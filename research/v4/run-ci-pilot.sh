#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
# CI-only. Never source .env, contact a desktop database, use a remote Docker
# socket, or run a thesis profile. Re-exec with a minimal environment.
if [[ "${NAWASENA_CI_PILOT_CLEAN:-}" != 1 ]]; then
  [[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_EVENT_NAME:-}" == push && "${GITHUB_REF:-}" == refs/heads/devtrack/go-by-code ]]
  [[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ && "${GITHUB_SHA:-}" =~ ^[a-f0-9]{64}$ ]]
  exec env -i PATH="$PATH" HOME="$HOME" TZ=UTC CI=true GITHUB_ACTIONS=true GITHUB_EVENT_NAME=push \
    GITHUB_REF="$GITHUB_REF" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    GITHUB_SHA="$GITHUB_SHA" NAWASENA_CI_PILOT_CLEAN=1 bash "$0"
fi
[[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_EVENT_NAME:-}" == push && "${GITHUB_REF:-}" == refs/heads/devtrack/go-by-code ]]
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ && "${GITHUB_SHA:-}" =~ ^[a-f0-9]{64}$ ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ ! -e .env && ! -e .env.local && ! -e .env.production && ! -e .env.production.local ]]
umask 077
RUN_DIR="$PWD/research/v4/runs/ci-pilot-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
[[ ! -e "$RUN_DIR" ]]
mkdir -p "$RUN_DIR/dataset"
cid=""
app_pid=""
unset DOCKER_HOST DOCKER_CONTEXT
docker_local() { docker --host unix:///var/run/docker.sock "$@"; }
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$app_pid" ]] && kill -0 "$app_pid" 2>/dev/null; then
    kill "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if [[ "$cid" =~ ^[a-f0-9]{64}$ ]]; then docker_local rm -f "$cid" >/dev/null || status=1; fi
  unset MYSQL_ROOT_PASSWORD MYSQL_PASSWORD DB_PASSWORD NAWASENA_RESEARCH_CI_PUBLIC_KEY
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export MYSQL_ROOT_PASSWORD="$(openssl rand -hex 32)"
export MYSQL_PASSWORD="$(openssl rand -hex 32)"
[[ "$MYSQL_ROOT_PASSWORD" =~ ^[a-f0-9]{64}$ && "$MYSQL_PASSWORD" =~ ^[a-f0-9]{64}$ ]]
export MYSQL_DATABASE=hotel_booking_research_v4
cid="$(docker_local run --rm --detach --pull=always --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_PASSWORD --env MYSQL_DATABASE \
  docker.io/library/mysql:8.4)"
[[ "$cid" =~ ^[a-f0-9]{64}$ ]]
image_id="$(docker_local inspect --format '{{.Image}}' "$cid")"
docker_local image inspect --format '{{json .RepoDigests}}' "$image_id" >"$RUN_DIR/mysql-image-digests.json"
mysql_root() {
  docker_local exec -i -e "MYSQL_PWD=$MYSQL_ROOT_PASSWORD" "$cid" \
    mysql --protocol=TCP --host=127.0.0.1 --user=root "$@"
}
server_uuid=""
for _ in $(seq 1 90); do
  if server_uuid="$(mysql_root --batch --skip-column-names -e 'SELECT @@server_uuid' 2>/dev/null)" && [[ "$server_uuid" =~ ^[a-fA-F0-9-]{36}$ ]]; then break; fi
  server_uuid=""
  sleep 2
done
[[ "$server_uuid" =~ ^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$ ]]
for schema in db/schema.sql db/rbac-schema.sql MIDTRANS-PAYMENT-SCHEMA.sql GUEST-EXPERIENCE-SCHEMA.sql; do
  sed 's/\bhotel_booking\b/hotel_booking_research_v4/g' "$schema" | mysql_root
done
mysql_root < research/v4/schema-additions.sql
# Create the account explicitly after schema setup rather than depending on a
# container-created database grant. Table-level grants avoid schema-name wildcard
# semantics and never require revoking a grant that may not exist.
printf "CREATE USER 'research_ci'@'%%' IDENTIFIED BY '%s';\n" "$MYSQL_PASSWORD" | mysql_root
tables="$(mysql_root --batch --skip-column-names -e "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='hotel_booking_research_v4' AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME")"
[[ -n "$tables" ]]
mapfile -t pilot_tables <<< "$tables"
for table in "${pilot_tables[@]}"; do
  [[ "$table" =~ ^[A-Za-z0-9_]+$ ]]
  printf "GRANT SELECT, INSERT, UPDATE, DELETE ON \`hotel_booking_research_v4\`.\`%s\` TO 'research_ci'@'%%';\n" "$table" | mysql_root
done
# Fail closed on a missing/extra grant, wrong schema, global/schema privileges,
# or GRANT OPTION. The CI account is fresh; no existing roles are assigned.
grantee="CONCAT(QUOTE('research_ci'), '@', QUOTE('%'))"
table_count="$(mysql_root --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=$grantee")"
valid_count="$(mysql_root --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=$grantee AND TABLE_SCHEMA='hotel_booking_research_v4' AND PRIVILEGE_TYPE IN ('SELECT','INSERT','UPDATE','DELETE') AND IS_GRANTABLE='NO'")"
global_count="$(mysql_root --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=$grantee AND PRIVILEGE_TYPE <> 'USAGE'")"
schema_count="$(mysql_root --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE=$grantee")"
[[ "$table_count" == "$((4 * ${#pilot_tables[@]}))" && "$valid_count" == "$table_count" && "$global_count" == 0 && "$schema_count" == 0 ]]
printf 'Disposable account verified: %s exact table DML grants, no global/schema privileges.\n' "$table_count"
binding="$(docker_local port "$cid" 3306/tcp)"
[[ "$binding" =~ ^127\.0\.0\.1:([0-9]+)$ ]]
export DB_HOST=127.0.0.1 DB_PORT="${BASH_REMATCH[1]}" DB_NAME=hotel_booking_research_v4 DB_USER=research_ci DB_PASSWORD="$MYSQL_PASSWORD" DB_POOL_SIZE=20
export NAWASENA_RESEARCH_CI_UUID="$server_uuid"
# The public key alone is read; no private key or secret from any existing environment.
export NAWASENA_RESEARCH_CI_PUBLIC_KEY="$(docker_local exec "$cid" cat /var/lib/mysql/public_key.pem)"
[[ "$NAWASENA_RESEARCH_CI_PUBLIC_KEY" == "-----BEGIN PUBLIC KEY-----"* && "$NAWASENA_RESEARCH_CI_PUBLIC_KEY" == *"-----END PUBLIC KEY-----" ]]
export RESEARCH_PROFILE=pilot RESEARCH_SEED=20261019 S1_RACE_DELAY_MS=50 REQUEST_TIMEOUT_MS=30000
export RESEARCH_RUN_DIR="$RUN_DIR" RESEARCH_DATASET_JSON="$RUN_DIR/dataset/dataset.json"
export NAWASENA_RESEARCH_MODE=true NAWASENA_ALLOW_REMOTE_RESEARCH=false ENABLE_TEST_RESET=false NODE_ENV=production
export PORT=3100 BASE_URL=http://127.0.0.1:3100
node research/v4/generate-dataset.mjs --seed "$RESEARCH_SEED" --base-date 2026-10-19 --output "$RUN_DIR/dataset"
node research/v4/validate-dataset.mjs "$RESEARCH_DATASET_JSON"
node research/v4/seed-research-db.mjs "$RESEARCH_DATASET_JSON"
# Fail if the port is not free; never reuse an existing server.
node --input-type=module -e 'import { createServer } from "node:net"; const s=createServer(); s.once("error",()=>process.exit(1)); s.listen(3100,"127.0.0.1",()=>s.close());'
node research/v4/local-server.mjs >"$RUN_DIR/application.log" 2>&1 &
app_pid=$!
ready=0
for _ in $(seq 1 120); do
  kill -0 "$app_pid" 2>/dev/null || { echo "Pilot server exited during startup"; exit 1; }
  if curl --noproxy '*' --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
[[ "$ready" == 1 ]]
NAWASENA_SMOKE_BASE_URL="$BASE_URL" node scripts/smoke-test.mjs
node research/v4/run-experiment.mjs
node research/v4/validate-run.mjs "$RUN_DIR"
node research/v4/analyze-results.mjs "$RUN_DIR"
node research/v4/validate-run.mjs "$RUN_DIR" --require-analysis
printf 'Controlled CI pilot complete: %s (not thesis observations)\n' "$RUN_DIR"
