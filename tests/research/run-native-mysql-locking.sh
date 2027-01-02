#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
# Always create a new local container; no .env, DB_* or remote Docker context.
unset DOCKER_HOST DOCKER_CONTEXT
docker_local() { docker --host unix:///var/run/docker.sock "$@"; }
command -v docker >/dev/null
command -v openssl >/dev/null
export MYSQL_ROOT_PASSWORD="$(openssl rand -hex 32)"
export MYSQL_PASSWORD="$(openssl rand -hex 32)"
export MYSQL_DATABASE=hotel_booking_research_v4
export MYSQL_USER=native_test
cid=""
cleanup() {
  local status=$?
  trap - EXIT
  if [[ "$cid" =~ ^[0-9a-f]{64}$ ]]; then docker_local rm -f "$cid" >/dev/null || status=1; fi
  unset MYSQL_ROOT_PASSWORD MYSQL_PASSWORD NAWASENA_NATIVE_MYSQL_PASSWORD NAWASENA_NATIVE_MYSQL_PUBLIC_KEY
  exit "$status"
}
trap cleanup EXIT
# Record the actual image/digest/server version; this is a regression fixture,
# not the final experiment environment.
cid="$(docker_local run --rm --detach --pull=always --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_PASSWORD --env MYSQL_PASSWORD --env MYSQL_DATABASE --env MYSQL_USER \
  docker.io/library/mysql:8.4)"
[[ "$cid" =~ ^[0-9a-f]{64}$ ]]
image_id="$(docker_local inspect --format '{{.Image}}' "$cid")"
printf 'Native test image ID: %s\n' "$image_id"
docker_local image inspect --format 'Native test image digests: {{json .RepoDigests}}' "$image_id"
# TCP readiness excludes the initial socket-only bootstrap server.
mysql_root() {
  docker_local exec -i -e "MYSQL_PWD=$MYSQL_ROOT_PASSWORD" "$cid" \
    mysql --protocol=TCP --host=127.0.0.1 --user=root "$@"
}
server_uuid=""
for attempt in $(seq 1 90); do
  if server_uuid="$(mysql_root --batch --skip-column-names -e 'SELECT @@server_uuid' 2>/dev/null)" \
     && [[ "$server_uuid" =~ ^[0-9a-fA-F-]{36}$ ]]; then break; fi
  server_uuid=""
  sleep 2
done
[[ "$server_uuid" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "Disposable MySQL failed readiness"; exit 1; }
# Apply real core schema, changing only the database identifier, INSIDE container.
sed 's/\bhotel_booking\b/hotel_booking_research_v4/g' db/schema.sql | mysql_root
mysql_root -e "GRANT SELECT ON performance_schema.* TO 'native_test'@'%';"
binding="$(docker_local port "$cid" 3306/tcp)"
[[ "$binding" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { echo "Unexpected native test port binding"; exit 1; }
export NAWASENA_NATIVE_MYSQL_PORT="$(cut -d: -f2 <<< "$binding")"
export NAWASENA_NATIVE_MYSQL_UUID="$server_uuid"
export NAWASENA_NATIVE_MYSQL_PASSWORD="$MYSQL_PASSWORD"
# Pin the disposable server's RSA public key via the trusted local Docker socket.
# Never read the private key or enable unauthenticated TCP key retrieval.
public_key="$(docker_local exec "$cid" cat /var/lib/mysql/public_key.pem)"
[[ "$public_key" == "-----BEGIN PUBLIC KEY-----"* && "$public_key" == *"-----END PUBLIC KEY-----" ]]
export NAWASENA_NATIVE_MYSQL_PUBLIC_KEY="$public_key"
node --test tests/research/native-mysql-locking.test.mjs
