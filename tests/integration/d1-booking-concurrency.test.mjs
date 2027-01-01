import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("production D1 booking helper is atomic under concurrent room-night claims", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());

  const { db, userId, roomId, createConfirmedBooking, cancelConfirmedBooking } = harness;
  const sameStay = {
    userId,
    roomId,
    checkIn: "2027-01-10",
    checkOut: "2027-01-12",
  };

  const attempts = await Promise.allSettled(
    Array.from({ length: 20 }, () => createConfirmedBooking(db, sameStay)),
  );
  const fulfilled = attempts.filter((result) => result.status === "fulfilled");
  const rejected = attempts.filter((result) => result.status === "rejected");

  assert.equal(fulfilled.length, 1, "exactly one concurrent booking must commit");
  assert.equal(rejected.length, 19, "the other 19 overlapping bookings must conflict");
  for (const result of rejected) {
    assert.match(
      String(result.reason?.message ?? result.reason),
      /UNIQUE constraint failed.*booking_night_claims/,
      "every rejected request must fail on the room-night uniqueness invariant",
    );
  }

  const winningBookingId = fulfilled[0].value;

  const fkViolations = await db.prepare("PRAGMA foreign_key_check").all();
  assert.deepEqual(fkViolations.results, [], "all migrated D1 foreign-key relationships must be valid");

  for (const [table, expectedIndex] of [
    ["user_sessions", "ix_user_sessions_user_id"],
    ["guest_feedback", "ix_guest_feedback_responded_by_admin_id"],
    ["bookings", "ix_bookings_room_status_interval"],
  ]) {
    const indexes = await db.prepare("PRAGMA index_list('" + table + "')").all();
    assert.ok(indexes.results.some((index) => index.name === expectedIndex), expectedIndex + " must exist");
  }

  await assert.rejects(
    db.prepare("INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')")
      .bind(userId, roomId, "2027-02-30", "2027-03-02").run(),
    /booking dates must be valid canonical YYYY-MM-DD dates/,
    "the database must reject impossible calendar dates when API validation is bypassed",
  );

  await assert.rejects(
    db.prepare("INSERT INTO booking_night_claims (room_id, stay_date, booking_id) VALUES (?, ?, ?)")
      .bind(roomId, "2027-01-20", winningBookingId).run(),
    /room-night claim must match a confirmed booking interval/,
    "a claim must belong to its booking room and occupied interval",
  );
  const bookingCount = await db.prepare("SELECT COUNT(*) AS count FROM bookings").first();
  const claimCount = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims").first();
  assert.equal(bookingCount.count, 1);
  assert.equal(claimCount.count, 2);

  const adjacentBookingId = await createConfirmedBooking(db, {
    userId,
    roomId,
    checkIn: "2027-01-12",
    checkOut: "2027-01-14",
  });
  assert.ok(adjacentBookingId > 0, "a stay beginning on the previous check-out date must be accepted");

  await assert.rejects(
    createConfirmedBooking(db, {
      userId,
      roomId,
      checkIn: "2027-01-11",
      checkOut: "2027-01-13",
    }),
    /UNIQUE constraint failed.*booking_night_claims/,
    "a partially overlapping stay must be rejected",
  );

  const afterRollbackBookings = await db.prepare("SELECT COUNT(*) AS count FROM bookings").first();
  const afterRollbackClaims = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims").first();
  assert.equal(afterRollbackBookings.count, 2, "failed claim must roll back its booking row");
  assert.equal(afterRollbackClaims.count, 4, "failed claim must not leave partial room-night rows");

  // Direct status transitions must also release claims, outside the shared helper.
  await db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").bind(adjacentBookingId).run();
  const adjacentClaimsAfterDirectCancel = await db.prepare(
    "SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id = ?",
  ).bind(adjacentBookingId).first();
  assert.equal(adjacentClaimsAfterDirectCancel.count, 0, "database cancellation trigger must release claims");

  await assert.rejects(
    db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = ?").bind(adjacentBookingId).run(),
    /cancelled bookings must be recreated/,
    "a cancelled booking cannot be reactivated without rebuilding its claims",
  );

  const cancelled = await cancelConfirmedBooking(db, winningBookingId);
  assert.equal(cancelled, true);
  const releasedClaims = await db.prepare(
    "SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id = ?",
  ).bind(winningBookingId).first();
  assert.equal(releasedClaims.count, 0, "cancellation must release all claims atomically");

  const replacementBookingId = await createConfirmedBooking(db, sameStay);
  assert.ok(replacementBookingId > 0, "released room-nights must be bookable again");
});
