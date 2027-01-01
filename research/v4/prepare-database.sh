#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"
RESEARCH_DB_NAME="hotel_booking_research_v4"

for command in node sed sudo mysql; do
  command -v "$command" >/dev/null 2>&1 || { echo "ERROR: required command missing: $command" >&2; exit 1; }
done
[[ -f .env ]] || { echo "ERROR: .env is required. Run the regular one-command setup first." >&2; exit 1; }
node --env-file=.env --input-type=module -e 'import { assertLocalResearchDbHost } from "./research/v4/local-db-identity.mjs"; assertLocalResearchDbHost();'
APP_DB_USER="$(node --env-file=.env -e 'process.stdout.write(process.env.DB_USER || "")')"
APP_DB_PASSWORD="$(node --env-file=.env -e 'process.stdout.write(process.env.DB_PASSWORD || "")')"
if [[ "$APP_DB_USER" != "hotel_app" ]]; then
  echo "ERROR: research mode expects the dedicated local account DB_USER=hotel_app." >&2
  exit 1
fi
if [[ ! "$APP_DB_PASSWORD" =~ ^[A-Za-z0-9_-]+Aa1\!$ ]]; then
  echo "ERROR: DB_PASSWORD is not in the safe bootstrap-generated format; rerun the normal local bootstrap first." >&2
  exit 1
fi
unset APP_DB_PASSWORD

printf 'Research-only database: %s\n' "$RESEARCH_DB_NAME"
printf 'The production/demo database hotel_booking will not be reset by this script.\n'
sudo mysql --protocol=SOCKET --host=localhost -e "CREATE DATABASE IF NOT EXISTS ${RESEARCH_DB_NAME} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"

for schema in db/schema.sql db/rbac-schema.sql MIDTRANS-PAYMENT-SCHEMA.sql GUEST-EXPERIENCE-SCHEMA.sql; do
  [[ -f "$schema" ]] || { echo "ERROR: schema file missing: $schema" >&2; exit 1; }
  sed "s/\<hotel_booking\>/${RESEARCH_DB_NAME}/g" "$schema" | sudo mysql --protocol=SOCKET --host=localhost
  printf 'Applied isolated schema: %s\n' "$schema"
done
sudo mysql --protocol=SOCKET --host=localhost < research/v4/schema-additions.sql

# Grant only DML to the application's local account on the dedicated research DB.
# Existing grants on hotel_booking are not revoked or modified.
sudo mysql --protocol=SOCKET --host=localhost <<SQL
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${RESEARCH_DB_NAME}\`.* TO 'hotel_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${RESEARCH_DB_NAME}\`.* TO 'hotel_app'@'localhost';
FLUSH PRIVILEGES;
SQL

printf 'OK: isolated schema and least-privilege DML grants are ready.\n'
printf 'Research DB: %s\n' "$RESEARCH_DB_NAME"
