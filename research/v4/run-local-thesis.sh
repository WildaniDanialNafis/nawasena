#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# Desktop thesis only. This is not an approval authority: the caller must
# obtain supervisor/owner approval before using the explicit execute flag.
if [[ $# != 4 || "${1:-}" != --execute-thesis || ! "${2:-}" =~ ^[0-9a-f]{64}$ || ! "${3:-}" =~ ^sha256:[0-9a-f]{64}$ || ! "${4:-}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$ ]]; then
  echo 'Usage after separate approval: npm run research:thesis -- --execute-thesis <expected-sha> <mysql-image-digest> <non-secret-approval-reference>' >&2
  exit 2
fi
[[ "${EUID}" != 0 && -z "${CI:-}" && -z "${GITHUB_ACTIONS:-}" ]] || { echo 'REFUSED: use a normal local user outside CI.' >&2; exit 1; }
# Always start a clean process; no caller-controlled "already sanitized" flag.
# Do not copy DB, proxy, Cloudflare, Docker-context or Node option variables.
exec env -i PATH="$PATH" TZ=UTC bash -c "$(cat <<'THESIS'
set -Eeuo pipefail
umask 077
expected_sha="$1"
digest="$2"
approval_ref="$3"
image_ref="docker.io/library/mysql@$digest"
for command in git node npm docker openssl curl mktemp sed date; do
  command -v "$command" >/dev/null || { echo "Missing prerequisite: $command" >&2; exit 1; }
done
assert_checkout() {
  local status
  [[ "$(git symbolic-ref --short HEAD)" == devtrack/go-by-code ]]
  [[ "$(git rev-parse HEAD)" == "$expected_sha" ]]
  status="$(git status --porcelain=v1 --untracked-files=all)"
  [[ -z "$status" ]]
}
assert_checkout
# A fresh checkout prevents Next.js from using pre-existing dotenv or build files.
shopt -s nullglob
for envfile in .env .env.*; do
  [[ "$envfile" == .env.example || ( ! -e "$envfile" && ! -L "$envfile" ) ]] || { echo 'REFUSED: use a clean checkout without dotenv files.' >&2; exit 1; }
done
[[ ! -e .next && ! -L .next && ! -e node_modules && ! -L node_modules && ! -L research/v4/runs ]]
[[ -f package-lock.json && ! -L package-lock.json ]]
node --input-type=module -e 'const [m,n]=process.versions.node.split(".").map(Number); if (!(m>=24 || (m===22 && n>=18))) throw Error("Use Node 22.18+ (22 LTS) or 24+");'
mkdir -p research/v4/runs
RUN_DIR="$(mktemp -d "$PWD/research/v4/runs/thesis-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")"
mkdir "$RUN_DIR/dataset"
private_home=""
cid=""
app_pid=""
docker_local() { docker --config "$HOME/docker" --host unix:///var/run/docker.sock "$@"; }
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$app_pid" ]] && kill -0 "$app_pid" 2>/dev/null; then
    kill "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if [[ "$cid" =~ ^[a-f0-9]{64}$ ]]; then docker_local rm -f -v "$cid" >/dev/null || status=1; fi
  unset MYSQL_ROOT_PASSWORD MYSQL_PASSWORD MYSQL_PWD DB_PASSWORD NAWASENA_RESEARCH_CI_PUBLIC_KEY
  if [[ -n "$private_home" && -d "$private_home" ]]; then rm -rf -- "$private_home" || status=1; fi
  if [[ "$status" != 0 ]]; then printf 'FAILED: preserved partial evidence at %s\n' "$RUN_DIR" >&2; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
private_home="$(mktemp -d /tmp/nawasena-thesis-home.XXXXXXXX)"
export HOME="$private_home"
mkdir "$HOME/docker"
: > "$HOME/npm-user.conf"
: > "$HOME/npm-global.conf"
export NPM_CONFIG_USERCONFIG="$HOME/npm-user.conf" NPM_CONFIG_GLOBALCONFIG="$HOME/npm-global.conf"
# Docker <28 has a documented localhost publishing boundary caveat.
docker_version="$(docker_local version --format '{{.Server.Version}}')"
[[ "$docker_version" =~ ^([0-9]+)\. && "${BASH_REMATCH[1]}" -ge 28 ]]
# No registry access from this launcher. The exact image must already exist.
image_id="$(docker_local image inspect --format '{{.Id}}' "$image_ref")"
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]]
repo_digests="$(docker_local image inspect --format '{{json .RepoDigests}}' "$image_ref")"
node --input-type=module -e 'import { assertPinnedMysqlImage } from "./research/v4/lib/thesis-launch-evidence.mjs"; assertPinnedMysqlImage(process.argv[1], JSON.parse(process.argv[2]));' "$image_ref" "$repo_digests"

# Install/build only from the clean locked checkout; no user npm config.
npm ci --no-audit --no-fund </dev/null
npm run build </dev/null
assert_checkout
export MYSQL_ROOT_PASSWORD="$(openssl rand -hex 32)"
export MYSQL_PASSWORD="$(openssl rand -hex 32)"
[[ "$MYSQL_ROOT_PASSWORD" =~ ^[a-f0-9]{64}$ && "$MYSQL_PASSWORD" =~ ^[a-f0-9]{64}$ ]]
export MYSQL_DATABASE=hotel_booking_research_v4
# No host mounts, no named volumes, no existing DB, no remote Docker context.
cid="$(docker_local run --rm --detach --pull=never --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_PASSWORD --env MYSQL_DATABASE "$image_ref")"
[[ "$cid" =~ ^[a-f0-9]{64}$ ]]
[[ "$(docker_local inspect --format '{{.Image}}' "$cid")" == "$image_id" ]]
mysql_root() {
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" docker_local exec -i -e MYSQL_PWD "$cid" \
    mysql --protocol=TCP --host=127.0.0.1 --user=root "$@"
}
server_uuid=""
for _ in $(seq 1 90); do
  if server_uuid="$(mysql_root --batch --skip-column-names -e 'SELECT @@server_uuid' 2>/dev/null)" && [[ "$server_uuid" =~ ^[a-fA-F0-9-]{36}$ ]]; then break; fi
  server_uuid=""
  sleep 2
done
[[ "$server_uuid" =~ ^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$ ]]
mysql_version="$(mysql_root --batch --skip-column-names -e 'SELECT VERSION()')"
[[ "$mysql_version" =~ ^8\.4\.[0-9]+ ]]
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
[[ "$(mysql_root --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='hotel_booking_research_v4' AND TABLE_TYPE='BASE TABLE' AND ENGINE<>'InnoDB'")" == 0 ]]
mapfile -t thesis_tables <<< "$tables"
for table in "${thesis_tables[@]}"; do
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
[[ "${#thesis_tables[@]}" == 19 && "$table_count" == "$((4 * ${#thesis_tables[@]}))" && "$valid_count" == "$table_count" && "$global_count" == 0 && "$schema_count" == 0 ]]
printf 'Disposable account verified: %s exact table DML grants, no global/schema privileges.\n' "$table_count"
binding="$(docker_local port "$cid" 3306/tcp)"
[[ "$binding" =~ ^127\.0\.0\.1:([0-9]+)$ ]]
export DB_HOST=127.0.0.1 DB_PORT="${BASH_REMATCH[1]}" DB_NAME=hotel_booking_research_v4 DB_USER=research_ci DB_PASSWORD="$MYSQL_PASSWORD" DB_POOL_SIZE=20
export NAWASENA_RESEARCH_CI_UUID="$server_uuid"

# Canonicalize the generated public key with OpenSSL before using it as a pin.
# A malformed key is an error, not a warning to suppress.
docker_local exec "$cid" cat /var/lib/mysql/public_key.pem > "$HOME/mysql-public-key.raw"
export NAWASENA_RESEARCH_CI_PUBLIC_KEY="$(openssl pkey -pubin -in "$HOME/mysql-public-key.raw" -pubout)"
[[ "$NAWASENA_RESEARCH_CI_PUBLIC_KEY" == "-----BEGIN PUBLIC KEY-----"* && "$NAWASENA_RESEARCH_CI_PUBLIC_KEY" == *"-----END PUBLIC KEY-----" ]]
export RESEARCH_PROFILE=thesis RESEARCH_SEED=20261019 S1_RACE_DELAY_MS=50 REQUEST_TIMEOUT_MS=30000
export RESEARCH_RUN_DIR="$RUN_DIR" RESEARCH_DATASET_JSON="$RUN_DIR/dataset/dataset.json"
export NAWASENA_RESEARCH_MODE=true NAWASENA_ALLOW_REMOTE_RESEARCH=false ENABLE_TEST_RESET=false NODE_ENV=production
export PORT=3100 BASE_URL=http://127.0.0.1:3100
# Freeze launcher identity before the first trial; no credentials are recorded.
node --input-type=module - "$RUN_DIR" "$expected_sha" "$image_ref" "$image_id" "$repo_digests" "$docker_version" "$approval_ref" "$server_uuid" "$table_count" <<'NODE'
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
const [, , dir, git_commit, image_ref, image_id, digests, docker_server_version, approval_reference, uuid, count] = process.argv;
const evidence = { version: 1, profile: "thesis", git_commit, image_ref, image_id, repo_digests: JSON.parse(digests), docker_server_version, approval_reference,
  seed: 20261019, base_date: "2026-10-19", table_dml_grants: Number(count),
  database_identity_sha256: createHash("sha256").update("hotel_booking_research_v4").update("\0").update(uuid.toLowerCase()).digest("hex") };
writeFileSync(resolve(dir, "thesis-launch.json"), JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
NODE
node research/v4/generate-dataset.mjs --seed "$RESEARCH_SEED" --base-date 2026-10-19 --output "$RUN_DIR/dataset"
node research/v4/validate-dataset.mjs "$RESEARCH_DATASET_JSON"
node research/v4/seed-research-db.mjs "$RESEARCH_DATASET_JSON"
# Never reuse an existing HTTP process.
node --input-type=module -e 'import { createServer } from "node:net"; const s=createServer(); s.once("error",()=>process.exit(1)); s.listen(3100,"127.0.0.1",()=>s.close());'
node research/v4/local-server.mjs >"$RUN_DIR/application.log" 2>&1 &
app_pid=$!
ready=0
for _ in $(seq 1 120); do
  kill -0 "$app_pid" 2>/dev/null || exit 1
  if curl --noproxy '*' --max-time 2 -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
[[ "$ready" == 1 ]]
NAWASENA_SMOKE_BASE_URL="$BASE_URL" node scripts/smoke-test.mjs
assert_checkout
node research/v4/run-experiment.mjs
assert_checkout
node research/v4/validate-run.mjs "$RUN_DIR"
node research/v4/analyze-results.mjs "$RUN_DIR"
node research/v4/validate-run.mjs "$RUN_DIR" --require-analysis
assert_checkout
printf 'Thesis evidence validated: %s\n' "$RUN_DIR"
THESIS
)" -- "$2" "$3" "$4" </dev/null
