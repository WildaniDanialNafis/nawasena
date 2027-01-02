import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("reset endpoint is gated and uses request-scoped D1 instead of MySQL", async () => {
  const source = await read("app/api/reset/route.ts");
  assert.match(source, /ENABLE_TEST_RESET !== "true"/);
  assert.match(source, /getRequestD1/);
  assert.match(source, /rebuildD1SeedData/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b/);
});

test("D1 reset clears dependent demo records and rebuilds deterministic fixtures atomically", async () => {
  const source = await read("lib/d1-seed.ts");
  assert.match(source, /d1Batch\(db, statements\)/);
  assert.match(source, /DELETE FROM guest_feedback/);
  assert.match(source, /DELETE FROM payment_transactions/);
  assert.match(source, /DELETE FROM bookings/);
  assert.doesNotMatch(source, /DELETE FROM booking_night_claims/);
  assert.match(source, /ON CONFLICT\(id\) DO UPDATE/);
  assert.match(source, /buildSeedData\(configuredBaseDate\(\)\)/);
});
