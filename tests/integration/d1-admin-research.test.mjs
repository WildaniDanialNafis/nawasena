import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("production admin research route reads D1 and preserves authorization and dashboard contract", async (t) => {
  // Preserve the corruption-reporting regression on a deliberate pre-0008 fixture.
  const harness = await createD1BookingHarness({ legacySchema: true });
  t.after(() => {
    delete globalThis.__NAWASENA_TEST_D1;
    delete globalThis.__NAWASENA_TEST_ADMIN;
    return harness.dispose();
  });
  const { db, userId, roomId, adminResearchGet } = harness;
  globalThis.__NAWASENA_TEST_D1 = db;

  globalThis.__NAWASENA_TEST_ADMIN = null;
  let response = await adminResearchGet(new Request("https://nawasena.test/api/admin/research"));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).success, false);

  globalThis.__NAWASENA_TEST_ADMIN = { id: 7, permissions: ["reservations.view"] };
  response = await adminResearchGet(new Request("https://nawasena.test/api/admin/research"));
  assert.equal(response.status, 403);
  assert.match((await response.json()).message, /research.view/);

  globalThis.__NAWASENA_TEST_ADMIN = { id: 7, permissions: ["research.view"] };
  response = await adminResearchGet(new Request("https://nawasena.test/api/admin/research"));
  assert.equal(response.status, 200);
  let payload = await response.json();
  assert.equal(payload.success, true);
  assert.equal(payload.verification.conflict_pairs, 0);
  assert.equal(payload.verification.consistency_percent, 100);
  assert.equal(payload.verification.total_booking_count, 0);
  assert.equal(payload.rooms.length, 1);
  assert.deepEqual(payload.reservations, []);

  const secondRoom = await db.prepare(
    "INSERT INTO rooms (name, type, capacity, status) VALUES (?, ?, ?, ?)",
  ).bind("Research Suite", "suite", 4, "available").run();
  const secondRoomId = secondRoom.meta.last_row_id;

  // Deliberately insert overlapping confirmed rows directly: this dashboard
  // must report integrity problems faithfully, not rely on the booking writer.
  const insertBooking = db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  await db.batch([
    insertBooking.bind(userId, roomId, "2027-05-01", "2027-05-04", "confirmed", "2027-01-01 10:00:00"),
    insertBooking.bind(userId, roomId, "2027-05-02", "2027-05-05", "confirmed", "2027-01-02 10:00:00"),
    insertBooking.bind(userId, roomId, "2027-05-03", "2027-05-06", "confirmed", "2027-01-03 10:00:00"),
    insertBooking.bind(userId, secondRoomId, "2027-05-01", "2027-05-02", "confirmed", "2027-01-04 10:00:00"),
    insertBooking.bind(userId, roomId, "2027-05-02", "2027-05-06", "cancelled", "2027-01-05 10:00:00"),
  ]);

  response = await adminResearchGet(new Request("https://nawasena.test/api/admin/research"));
  assert.equal(response.status, 200);
  payload = await response.json();
  assert.equal(payload.success, true);
  assert.equal(payload.verification.conflict_pairs, 3);
  assert.equal(payload.verification.problem_booking_count, 3);
  assert.equal(payload.verification.confirmed_booking_count, 4);
  assert.equal(payload.verification.double_booking_denominator, 4);
  assert.equal(payload.verification.double_booking_rate_percent, 75);
  assert.equal(payload.verification.consistency_percent, 100);
  assert.equal(payload.verification.total_booking_count, 5);
  assert.equal(payload.verification.invalid_booking_count, 0);
  assert.equal(payload.verification.sample_pairs.length, 3);
  assert.equal(payload.verification.sample_pairs_truncated, false);
  assert.equal(payload.rooms.length, 2);
  assert.equal(payload.reservations.length, 5);
  assert.equal(payload.reservations[0].check_in, "2027-05-02");
  assert.equal(payload.reservations[0].created_at, "2027-01-05T10:00:00");
  assert.ok(payload.reservations.every((row) => row.guest_name === "D1 Integration User"));
  assert.equal(response.headers.get("cache-control"), "no-store");

  const source = await readFile(resolve(root, "app/api/admin/research/route.ts"), "utf8");
  assert.doesNotMatch(source, /mysql2\/promise|@\/lib\/db|\bgetPool\s*\(/);
});
