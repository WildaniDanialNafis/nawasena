import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const setupAdmin = await readFile(new URL("../../scripts/setup-admin.mjs", import.meta.url), "utf8");
const migrationSql = await readFile(new URL("../../db/rbac-schema.sql", import.meta.url), "utf8");
const migrateShell = await readFile(new URL("../../scripts/migrate-local-rbac.sh", import.meta.url), "utf8");
const bootstrapShell = await readFile(new URL("../../scripts/bootstrap-local.sh", import.meta.url), "utf8");

test("bootstrap admin uses DML only; it does not require CREATE or ALTER privileges", () => {
  assert.doesNotMatch(setupAdmin, /\bCREATE\s+TABLE\b/i);
  assert.doesNotMatch(setupAdmin, /\bALTER\s+TABLE\b/i);
  assert.match(setupAdmin, /information_schema\.TABLES/);
  assert.match(setupAdmin, /Skema RBAC belum lengkap/);
});

test("RBAC SQL migration is rerunnable and extends the existing fixture user table safely", () => {
  assert.match(migrationSql, /information_schema\.COLUMNS/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS roles/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS user_login_attempts/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS audit_logs/);
  assert.match(migrationSql, /ALTER TABLE users AUTO_INCREMENT = 1000/);
  assert.doesNotMatch(migrationSql, /DROP\s+TABLE/i);
  assert.doesNotMatch(migrationSql, /DELETE\s+FROM\s+bookings/i);
});

test("local migration runs schema under sudo MySQL and grants only application DML", () => {
  assert.match(migrateShell, /sudo mysql < db\/schema\.sql/);
  assert.match(migrateShell, /sudo mysql < db\/rbac-schema\.sql/);
  assert.match(migrateShell, /ALTER USER 'hotel_app'@'127\.0\.0\.1' IDENTIFIED BY/);
  assert.match(migrateShell, /ALTER USER 'hotel_app'@'localhost' IDENTIFIED BY/);
  assert.match(migrateShell, /GRANT SELECT, INSERT, UPDATE, DELETE ON hotel_booking\.\* TO 'hotel_app'@'127\.0\.0\.1'/);
  assert.match(migrateShell, /GRANT SELECT, INSERT, UPDATE, DELETE ON hotel_booking\.\* TO 'hotel_app'@'localhost'/);
  assert.doesNotMatch(migrateShell, /GRANT .*CREATE/i);
});

test("single-command bootstrap configures secrets safely and runs checks before dev", () => {
  assert.match(bootstrapShell, /read -r -s -p/);
  assert.match(bootstrapShell, /ADMIN_EMAIL.*superadmin@nawasena\.com/);
  assert.match(bootstrapShell, /npm run quality:all/);
  assert.match(bootstrapShell, /BOOTSTRAP_DB_PASSWORD/);
  assert.match(bootstrapShell, /Password Super Admin baru/);
  assert.match(bootstrapShell, /npm run test:results/);
  assert.match(bootstrapShell, /npm run dev/);
  assert.doesNotMatch(bootstrapShell, /npm run db:reset|npm run db:seed/);
});
