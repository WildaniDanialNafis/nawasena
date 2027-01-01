import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("D1 booking model enforces half-open room-night claims atomically", async () => {
  const helper = await read("lib/d1-booking.ts");
  const migration = await read("db/d1/migrations/0002_booking_night_claims.sql");
  assert.match(helper, /bookingStayDates/);
  assert.match(helper, /cursor < end\.getTime\(\)/);
  assert.match(helper, /d1Batch\(db, buildConfirmedBookingStatements/);
  assert.doesNotMatch(helper, /last_insert_rowid\(\)/);
  assert.match(helper, /SELECT id FROM bookings WHERE user_id = \? AND room_id = \? AND check_in = \? AND check_out = \? AND status = 'confirmed'/);
  assert.match(helper, /ORDER BY id DESC LIMIT 1/);
  assert.match(helper, /booking_night_claims/);
  assert.match(helper, /cancelConfirmedBooking/);
  assert.match(migration, /PRIMARY KEY \(room_id, stay_date\)/);
  assert.match(migration, /UNIQUE \(booking_id, stay_date\)/);
  assert.match(migration, /WHERE status = 'confirmed'/);
  assert.match(migration, /date\(stay_date, '\+1 day'\) < check_out/);
});

test("D1 booking cancellation releases room-night claims in the same atomic batch", async () => {
  const helper = await read("lib/d1-booking.ts");
  const cancel = helper.slice(helper.indexOf("export async function cancelConfirmedBooking"));
  assert.match(cancel, /d1Batch\(db, \[/);
  assert.match(cancel, /UPDATE bookings SET status = 'cancelled'/);
  assert.match(cancel, /DELETE FROM booking_night_claims/);
  assert.match(cancel, /EXISTS \(SELECT 1 FROM bookings/);
});


test("D1 integrity migration adds FK indexes and database-enforced booking invariants", async () => {
  const migration = await read("db/d1/migrations/0003_booking_integrity_and_fk_indexes.sql");
  assert.match(migration, /ix_user_sessions_user_id/);
  assert.match(migration, /ix_guest_feedback_responded_by_admin_id/);
  assert.match(migration, /ix_bookings_room_status_interval/);
  assert.match(migration, /trg_bookings_validate_dates_insert/);
  assert.match(migration, /trg_bookings_validate_dates_update/);
  assert.match(migration, /trg_booking_night_claims_validate_insert/);
  assert.match(migration, /trg_booking_night_claims_validate_update/);
  assert.match(migration, /trg_bookings_release_claims_on_cancel/);
  assert.match(migration, /trg_bookings_prevent_reactivation/);
  assert.match(migration, /trg_bookings_freeze_claimed_interval/);
  assert.match(migration, /0003_booking_integrity_and_fk_indexes/);
});
