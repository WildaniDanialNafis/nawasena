import assert from "node:assert/strict";
import test from "node:test";
import { applyMigration, createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("all D1 migrations install cleanly on an empty database with constraints and ledger intact", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId } = harness;

  const migrations = await db.prepare(
    "SELECT version, applied_at FROM schema_migrations ORDER BY version",
  ).all();
  assert.deepEqual(
    migrations.results.map((row) => row.version),
    [
      "0001_d1_initial_schema",
      "0002_booking_night_claims",
      "0003_booking_integrity_and_fk_indexes",
      "0004_payment_reservation_lifecycle_integrity",
      "0005_payment_refund_ledger",
      "0006_reconcile_booking_claims_ledger",
      "0007_limit_booking_duration",
      "0008_enforce_complete_room_night_claims",
    ],
  );

  await applyMigration(db, "db/d1/migrations/0006_reconcile_booking_claims_ledger.sql");
  await applyMigration(db, "db/d1/migrations/0007_limit_booking_duration.sql");
  await applyMigration(db, "db/d1/migrations/0008_enforce_complete_room_night_claims.sql");
  const reapplied = await db.prepare(
    "SELECT version, applied_at FROM schema_migrations ORDER BY version",
  ).all();
  assert.deepEqual(reapplied.results, migrations.results);

  const objects = await db.prepare(
    "SELECT type, name FROM sqlite_master WHERE type IN ('index', 'trigger')",
  ).all();
  const objectNames = new Set(objects.results.map((row) => row.name));
  for (const name of [
    "ix_booking_night_claims_booking",
    "ix_user_sessions_user_id",
    "ix_guest_feedback_responded_by_admin_id",
    "ix_bookings_room_status_interval",
    "ix_payment_refund_events_payment",
    "trg_bookings_validate_dates_insert",
    "trg_bookings_validate_dates_update",
    "trg_booking_night_claims_validate_insert",
    "trg_booking_night_claims_validate_update",
    "trg_bookings_release_claims_on_cancel",
    "trg_bookings_prevent_reactivation",
    "trg_bookings_freeze_claimed_interval",
    "trg_bookings_limit_duration_insert",
    "trg_bookings_limit_duration_update",
    "trg_bookings_claim_all_nights",
    "trg_claims_protect_confirmed_delete",
    "trg_claims_protect_confirmed_update",
    "trg_bookings_prevent_replace",
    "trg_bookings_freeze_id",
    "trg_payment_requires_confirmed_booking_insert",
    "trg_payment_paid_requires_confirmed_booking",
    "trg_booking_cancel_requires_refund_resolution",
    "trg_booking_cancel_closes_pending_payments",
    "trg_payment_refund_amount_monotonic",
    "trg_payment_refund_event_within_gross",
  ]) {
    assert.ok(objectNames.has(name), `missing migrated schema object: ${name}`);
  }

  const foreignKeyViolations = await db.prepare("PRAGMA foreign_key_check").all();
  assert.deepEqual(foreignKeyViolations.results, []);

  await assert.rejects(
    db.prepare(
      "INSERT INTO bookings (user_id, room_id, check_in, check_out) VALUES (?, ?, ?, ?)",
    ).bind(userId, roomId, "2027-02-30", "2027-03-03").run(),
  );

  await assert.rejects(
    db.prepare(
      "INSERT INTO bookings (user_id, room_id, check_in, check_out) VALUES (?, ?, ?, ?)",
    ).bind(999999, roomId, "2027-03-01", "2027-03-03").run(),
  );

  const firstBooking = await db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
  ).bind(userId, roomId, "2027-03-01", "2027-03-03").run();
  const firstBookingId = firstBooking.meta.last_row_id;

  const nights = await db.prepare("SELECT stay_date FROM booking_night_claims WHERE booking_id = ? ORDER BY stay_date").bind(firstBookingId).all();
  assert.deepEqual(nights.results.map((row) => row.stay_date), ["2027-03-01", "2027-03-02"]);
  await assert.rejects(
    db.prepare("INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')")
      .bind(userId, roomId, "2027-03-01", "2027-03-02").run(),
    /UNIQUE constraint failed.*booking_night_claims/,
  );
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM bookings").first()).n, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM booking_night_claims").first()).n, 2);

  await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status) VALUES (?, ?, ?, 'pending')",
  ).bind(firstBookingId, "migration-pending-0001", 10000).run();
  await db.prepare(
    "UPDATE bookings SET status = 'cancelled' WHERE id = ?",
  ).bind(firstBookingId).run();

  const releasedClaims = await db.prepare(
    "SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id = ?",
  ).bind(firstBookingId).first();
  assert.equal(releasedClaims.count, 0);
  const closedPayment = await db.prepare(
    "SELECT status FROM payment_transactions WHERE order_id = ?",
  ).bind("migration-pending-0001").first();
  assert.equal(closedPayment.status, "cancelled");

  const paidBooking = await db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
  ).bind(userId, roomId, "2027-04-01", "2027-04-02").run();
  const paidPayment = await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status) VALUES (?, ?, ?, 'paid')",
  ).bind(paidBooking.meta.last_row_id, "migration-paid-0001", 10000).run();

  await assert.rejects(
    db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?")
      .bind(paidBooking.meta.last_row_id).run(),
  );

  await db.prepare(
    "UPDATE payment_transactions SET refund_amount = 100 WHERE id = ?",
  ).bind(paidPayment.meta.last_row_id).run();
  await assert.rejects(
    db.prepare("UPDATE payment_transactions SET refund_amount = 90 WHERE id = ?")
      .bind(paidPayment.meta.last_row_id).run(),
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO payment_refund_events (payment_id, provider_refund_key, amount, payload_json) VALUES (?, ?, ?, ?)",
    ).bind(paidPayment.meta.last_row_id, "a".repeat(64), 10001, "{}").run(),
  );

  await db.prepare(
    "INSERT INTO payment_refund_events (payment_id, provider_refund_key, amount, payload_json) VALUES (?, ?, ?, ?)",
  ).bind(paidPayment.meta.last_row_id, "b".repeat(64), 500, "{}").run();
  await assert.rejects(
    db.prepare(
      "INSERT INTO payment_refund_events (payment_id, provider_refund_key, amount, payload_json) VALUES (?, ?, ?, ?)",
    ).bind(paidPayment.meta.last_row_id, "b".repeat(64), 500, "{}").run(),
  );
});
