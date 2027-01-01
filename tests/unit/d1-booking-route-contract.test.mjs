import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("booking endpoint uses request-scoped D1 and preserves the three experiment modes", async () => {
  const source = await read("app/api/booking/route.ts");
  assert.match(source, /getRequestD1/);
  assert.match(source, /createConfirmedBooking/);
  assert.ok(source.includes("SELECT id, status FROM users WHERE id = ? LIMIT 1"));
  assert.match(source, /USER_INACTIVE/);
  assert.match(source, /mode === "s0"/);
  assert.match(source, /mode === "s1"/);
  assert.match(source, /process\.env\.NODE_ENV === "production" && mode !== "s2"/);
  assert.match(source, /EXPERIMENT_MODE_DISABLED/);
  assert.match(source, /searchParams\.get\("mode"\) \?\? "s2"/);
  assert.match(source, /S1 deliberately retains a check-then-insert race/);
  assert.match(source, /isNightClaimConflict/);
  assert.doesNotMatch(source, /mysql2|\bgetPool\b|PoolConnection|RowDataPacket|FOR UPDATE/);
});

test("S2 booking writes are guarded by atomic room-night claims", async () => {
  const source = await read("app/api/booking/route.ts");
  const helper = await read("lib/d1-booking.ts");
  const migration = await read("db/d1/migrations/0002_booking_night_claims.sql");
  assert.match(source, /createConfirmedBooking\(db/);
  assert.match(helper, /d1Batch\(db, buildConfirmedBookingStatements/);
  assert.match(helper, /booking_night_claims/);
  assert.match(migration, /PRIMARY KEY \(room_id, stay_date\)/);
});

test("booking endpoint keeps half-open conflict semantics and input validation", async () => {
  const source = await read("app/api/booking/route.ts");
  assert.match(source, /check_in < \? AND check_out > \?/);
  assert.match(source, /parseBookingInput/);
  assert.match(source, /INVALID_INPUT/);
});

test("D1 integration harness executes the production booking helper against isolated local D1", async () => {
  const harness = await read("tests/integration/d1-booking-test-worker.mjs");
  const integration = await read("tests/integration/d1-booking-concurrency.test.mjs");
  assert.match(harness, /new Miniflare/);
  assert.match(harness, /getD1Database\("DB"\)/);
  assert.match(harness, /lib\/d1-booking\.ts/);
  assert.match(harness, /0001_initial_schema\.sql/);
  assert.match(harness, /0002_booking_night_claims\.sql/);
  assert.match(harness, /0003_booking_integrity_and_fk_indexes\.sql/);
  assert.doesNotMatch(harness, /wrangler\.jsonc|remote:\s*true|database_id/);
  assert.match(integration, /Array\.from\(\{ length: 20 \}/);
  assert.match(integration, /fulfilled\.length, 1/);
  assert.match(integration, /rejected\.length, 19/);
  assert.match(integration, /afterRollbackBookings/);
  assert.match(integration, /checkIn: "2027-01-12"/);
});
