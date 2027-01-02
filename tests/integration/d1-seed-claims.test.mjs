import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { build } from "esbuild";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

const DAY_MS = 86400000;
const dateOrdinal = (date) => Date.parse(date + "T00:00:00Z") / DAY_MS;
const ordinalDate = (ordinal) => new Date(ordinal * DAY_MS).toISOString().slice(0, 10);
const orderClaims = (rows) => rows.sort((a, b) => a.room_id - b.room_id
  || a.stay_date.localeCompare(b.stay_date) || a.booking_id - b.booking_id);

// Independent ordinal-day oracle: do not call bookingStayDates or the seed generator.
function expectedClaims(bookings) {
  const rows = [];
  for (const booking of bookings) {
    if (booking.status !== "confirmed") continue;
    const start = dateOrdinal(booking.check_in);
    const end = dateOrdinal(booking.check_out);
    assert.ok(Number.isInteger(start) && Number.isInteger(end) && end > start);
    for (let day = start; day < end; day++) {
      rows.push({ room_id: booking.room_id, stay_date: ordinalDate(day), booking_id: booking.id });
    }
  }
  assert.equal(new Set(rows.map((row) => row.room_id + "/" + row.stay_date)).size, rows.length);
  return orderClaims(rows);
}

test("local D1 reset atomically restores exact occupied nights for every confirmed fixture", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, createConfirmedBooking } = harness;
  const bundle = await build({
    entryPoints: [resolve(import.meta.dirname, "../../lib/d1-seed.ts")],
    bundle: true, platform: "node", format: "esm", target: "node22", write: false,
    alias: { "@": resolve(import.meta.dirname, "../..") },
  });
  const { rebuildD1SeedData } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
  const originalBase = process.env.SEED_BASE_DATE;
  t.after(() => {
    if (originalBase === undefined) delete process.env.SEED_BASE_DATE;
    else process.env.SEED_BASE_DATE = originalBase;
  });
  process.env.SEED_BASE_DATE = "2031-01-01";

  const all = async (sql) => (await db.prepare(sql).all()).results;
  const snapshot = async () => ({
    rooms: await all("SELECT id,name,type,capacity,status FROM rooms ORDER BY id"),
    users: await all("SELECT id,name,email,status FROM users ORDER BY id"),
    bookings: await all("SELECT id,user_id,room_id,check_in,check_out,status FROM bookings ORDER BY id"),
    claims: await all("SELECT room_id,stay_date,booking_id FROM booking_night_claims ORDER BY room_id,stay_date,booking_id"),
    payments: await all("SELECT id,booking_id,order_id,amount,status FROM payment_transactions ORDER BY id"),
  });

  const summary = await rebuildD1SeedData(db);
  assert.deepEqual(summary, {
    base_date: "2031-01-01", window_end: "2031-01-31",
    rooms: 5, users: 50, bookings: 50, confirmed: 35, cancelled_overlap_candidates: 15,
  });
  const baseline = await snapshot();
  assert.equal(baseline.rooms.length, 5);
  assert.equal(baseline.users.length, 50);
  assert.equal(baseline.bookings.length, 50);
  assert.equal(baseline.bookings.filter((b) => b.status === "confirmed").length, 35);
  assert.equal(baseline.bookings.filter((b) => b.status === "cancelled").length, 15);
  assert.deepEqual(baseline.claims, expectedClaims(baseline.bookings));

  // A helper call bypasses the API precheck: the restored claims themselves must prevent overlap.
  const occupied = baseline.bookings.find((b) => b.status === "confirmed");
  await assert.rejects(createConfirmedBooking(db, {
    roomId: occupied.room_id, userId: occupied.user_id,
    checkIn: occupied.check_in, checkOut: occupied.check_out,
  }), /UNIQUE constraint failed.*booking_night_claims/);
  assert.deepEqual(await snapshot(), baseline);

  // Deterministic reset should reproduce the full booking/claim identity and eligibility.
  assert.deepEqual(await rebuildD1SeedData(db), summary);
  assert.deepEqual(await snapshot(), baseline);

  // A real SQLite trigger injects a late failure during claim restoration.
  // The earlier deletes and all new rows must roll back, including an existing payment.
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status) VALUES (?, ?, ?, 'pending')")
    .bind(occupied.id, "seed-rollback-fixture", 10000).run();
  const beforeFailure = await snapshot();
  await db.prepare(`CREATE TRIGGER test_seed_claim_failure
    BEFORE INSERT ON booking_night_claims
    WHEN NEW.booking_id = ${occupied.id}
    BEGIN SELECT RAISE(ABORT, 'seed claim rollback fixture'); END`).run();
  process.env.SEED_BASE_DATE = "2032-02-01";
  await assert.rejects(rebuildD1SeedData(db), /seed claim rollback fixture/);
  assert.deepEqual(await snapshot(), beforeFailure, "reset and claims must roll back together");
  assert.deepEqual(await all("PRAGMA foreign_key_check"), []);
});
