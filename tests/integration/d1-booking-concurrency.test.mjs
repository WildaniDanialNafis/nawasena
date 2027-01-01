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

test("payment and reservation lifecycle remains consistent across cancellation races", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking } = harness;
  const pendingBookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-02-01", checkOut: "2027-02-03" });
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'pending', 'sandbox_pending')").bind(pendingBookingId, "NWS-201-202702010001", 1300000).run();
  await db.prepare("UPDATE payment_transactions SET status='expired', provider_status='expire' WHERE booking_id=?").bind(pendingBookingId).run();
  const bookingAfterExpiry = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(pendingBookingId).first();
  assert.equal(bookingAfterExpiry.status, "confirmed", "provider expiry must not silently cancel the reservation");
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'pending', 'sandbox_pending')").bind(pendingBookingId, "NWS-201-202702010002", 1300000).run();
  await db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").bind(pendingBookingId).run();
  const pendingAfterCancel = await db.prepare("SELECT status, provider_status FROM payment_transactions WHERE order_id=?").bind("NWS-201-202702010002").first();
  assert.equal(pendingAfterCancel.status, "cancelled");
  assert.equal(pendingAfterCancel.provider_status, "booking_cancelled");
  await assert.rejects(db.prepare("UPDATE payment_transactions SET status='paid' WHERE order_id=?").bind("NWS-201-202702010002").run(), /payment cannot become paid for a cancelled booking/);
  await assert.rejects(db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount) VALUES (?, ?, ?)").bind(pendingBookingId, "NWS-201-202702010003", 1300000).run(), /payment can only be created for a confirmed booking/);
  const paidBookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-02-03", checkOut: "2027-02-05" });
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'paid', 'settlement')").bind(paidBookingId, "NWS-202-202702030001", 1300000).run();
  await assert.rejects(db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").bind(paidBookingId).run(), /booking cancellation requires refund resolution/);
  const paidBookingState = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(paidBookingId).first();
  assert.equal(paidBookingState.status, "confirmed");
  const partialRefundBookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-02-05", checkOut: "2027-02-07" });
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'partially_refunded', 'partial_refund')").bind(partialRefundBookingId, "NWS-203-202702050001", 1300000).run();
  await assert.rejects(db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").bind(partialRefundBookingId).run(), /booking cancellation requires refund resolution/);
  const refundedBookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-02-07", checkOut: "2027-02-09" });
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'refunded', 'refund')").bind(refundedBookingId, "NWS-204-202702070001", 1300000).run();
  await db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").bind(refundedBookingId).run();
  const refundedBookingState = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(refundedBookingId).first();
  assert.equal(refundedBookingState.status, "cancelled");
  const fkViolations = await db.prepare("PRAGMA foreign_key_check").all();
  assert.deepEqual(fkViolations.results, []);
});


test("D1 refund ledger is monotonic, bounded, and idempotent per provider refund event", async (t) => {
  const harness = await createD1BookingHarness(); t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking } = harness;
  const bookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-03-01", checkOut: "2027-03-03" });
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'paid', 'settlement')").bind(bookingId, "NWS-REFUND-001", 1300000).run();
  const payment = await db.prepare("SELECT id FROM payment_transactions WHERE order_id=?").bind("NWS-REFUND-001").first();
  await db.prepare("UPDATE payment_transactions SET refund_amount=200000, refund_checked_at='2027-01-01T00:00:00Z' WHERE id=?").bind(payment.id).run();
  const eventSql = "INSERT OR IGNORE INTO payment_refund_events (payment_id, provider_refund_key, amount, payload_json) VALUES (?, ?, ?, ?)";
  await db.prepare(eventSql).bind(payment.id, "a".repeat(64), 200000, '{"amount":200000,"reason":"guest_request"}').run();
  await db.prepare(eventSql).bind(payment.id, "a".repeat(64), 200000, '{"amount":200000,"reason":"guest_request"}').run();
  const eventCount = await db.prepare("SELECT COUNT(*) AS count FROM payment_refund_events WHERE payment_id=?").bind(payment.id).first();
  assert.equal(eventCount.count, 1);
  await assert.rejects(db.prepare("UPDATE payment_transactions SET refund_amount=100000 WHERE id=?").bind(payment.id).run(), /payment refund amount cannot decrease/);
  await assert.rejects(db.prepare("UPDATE payment_transactions SET refund_amount=1300001 WHERE id=?").bind(payment.id).run(), /CHECK constraint/);
  await assert.rejects(db.prepare("INSERT INTO payment_refund_events (payment_id, provider_refund_key, amount, payload_json) VALUES (?, ?, ?, ?)").bind(payment.id, "b".repeat(64), 1300001, '{"amount":1300001}').run(), /refund event amount exceeds payment amount/);
  const row = await db.prepare("SELECT amount, refund_amount, amount-refund_amount AS net_amount FROM payment_transactions WHERE id=?").bind(payment.id).first();
  assert.equal(row.amount, 1300000); assert.equal(row.refund_amount, 200000); assert.equal(row.net_amount, 1100000);
  const fkViolations = await db.prepare("PRAGMA foreign_key_check").all(); assert.deepEqual(fkViolations.results, []);
});
