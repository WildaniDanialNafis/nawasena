import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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


test("production refund reconciliation is atomic, idempotent, and monotonic under concurrent and stale snapshots", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, reconcileMidtransPayment } = harness;
  const bookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-04-01", checkOut: "2027-04-03" });
  const orderId = "NWS-REFUND-RECONCILIATION-001";
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'paid', 'settlement')").bind(bookingId, orderId, 1300000).run();
  const local = await db.prepare("SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type, transaction_id, snap_token, redirect_url, expires_at, created_at FROM payment_transactions WHERE order_id=?").bind(orderId).first();

  const partial = {
    order_id: orderId, merchant_id: "G123456789", gross_amount: "1300000.00",
    transaction_status: "partial_refund", transaction_id: "provider-tx-1",
    refund_amount: 300000,
    refunds: [{ refund_key: "refund-a", refund_amount: 300000, reason: "guest_request" }],
  };
  const enrichedPartial = {
    ...partial,
    refunds: [{ refund_key: "refund-a", refund_amount: 300000, reason: "guest_request", updated_by: "provider-ops", metadata: { attempt: 1 } }],
  };
  const full = {
    order_id: orderId, merchant_id: "G123456789", gross_amount: "1300000.00",
    transaction_status: "refund", transaction_id: "provider-tx-1",
    refund_amount: 1300000,
    refunds: [
      { refund_key: "refund-a", refund_amount: 300000, reason: "guest_request", updated_by: "provider-ops", metadata: { attempt: 1 } },
      { refund_key: "refund-b", refund_amount: 1000000, reason: "full_refund_completion" },
    ],
  };

  await Promise.all([
    reconcileMidtransPayment(db, orderId, local, partial, "G123456789"),
    reconcileMidtransPayment(db, orderId, local, enrichedPartial, "G123456789"),
  ]);
  let events = await db.prepare("SELECT provider_refund_key, amount FROM payment_refund_events WHERE payment_id=? ORDER BY amount").bind(local.id).all();
  assert.equal(events.results.length, 1, "metadata enrichment must not duplicate a provider refund event");
  let projection = await db.prepare("SELECT status, refund_amount, refund_checked_at FROM payment_transactions WHERE id=?").bind(local.id).first();
  assert.equal(projection.status, "partially_refunded");
  assert.equal(projection.refund_amount, 300000);

  await Promise.all([
    reconcileMidtransPayment(db, orderId, local, full, "G123456789"),
    reconcileMidtransPayment(db, orderId, local, enrichedPartial, "G123456789"),
  ]);
  projection = await db.prepare("SELECT status, refund_amount, refund_checked_at FROM payment_transactions WHERE id=?").bind(local.id).first();
  assert.equal(projection.status, "refunded");
  assert.equal(projection.refund_amount, 1300000);
  const acceptedFullTimestamp = projection.refund_checked_at;

  await reconcileMidtransPayment(db, orderId, local, partial, "G123456789");
  const afterStale = await db.prepare("SELECT status, refund_amount, refund_checked_at, amount-refund_amount AS net_amount FROM payment_transactions WHERE id=?").bind(local.id).first();
  assert.equal(afterStale.status, "refunded");
  assert.equal(afterStale.refund_amount, 1300000);
  assert.equal(afterStale.refund_checked_at, acceptedFullTimestamp);
  assert.equal(afterStale.net_amount, 0);
  events = await db.prepare("SELECT provider_refund_key, amount FROM payment_refund_events WHERE payment_id=? ORDER BY amount").bind(local.id).all();
  assert.equal(events.results.length, 2);
  assert.deepEqual(events.results.map((event) => event.amount), [300000, 1000000]);
  const fkViolations = await db.prepare("PRAGMA foreign_key_check").all();
  assert.deepEqual(fkViolations.results, []);
});

test("production reconciliation rejects invalid refund identity and D1 batch rollback leaves no orphan event", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, reconcileMidtransPayment } = harness;
  const bookingId = await createConfirmedBooking(db, { userId, roomId, checkIn: "2027-04-05", checkOut: "2027-04-07" });
  const orderId = "NWS-REFUND-RECONCILIATION-002";
  await db.prepare("INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'paid', 'settlement')").bind(bookingId, orderId, 1300000).run();
  const local = await db.prepare("SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type, transaction_id, snap_token, redirect_url, expires_at, created_at FROM payment_transactions WHERE order_id=?").bind(orderId).first();
  const invalid = {
    order_id: orderId, merchant_id: "G123456789", gross_amount: "1300000.00",
    transaction_status: "partial_refund", refund_amount: 300000,
    refunds: [{ refund_amount: 300000 }],
  };
  await assert.rejects(reconcileMidtransPayment(db, orderId, local, invalid, "G123456789"), /tidak memiliki refund_key atau ID provider yang stabil/);
  let projection = await db.prepare("SELECT status, refund_amount FROM payment_transactions WHERE id=?").bind(local.id).first();
  let events = await db.prepare("SELECT COUNT(*) AS count FROM payment_refund_events WHERE payment_id=?").bind(local.id).first();
  assert.equal(projection.status, "paid");
  assert.equal(projection.refund_amount, 0);
  assert.equal(events.count, 0);

  await db.prepare(`CREATE TRIGGER reject_refund_projection BEFORE UPDATE OF refund_amount ON payment_transactions
    WHEN NEW.refund_amount > 0 BEGIN SELECT RAISE(ABORT, 'forced projection failure'); END`).run();
  const valid = {
    ...invalid,
    refunds: [{ refund_key: "refund-atomic", refund_amount: 300000 }],
  };
  await assert.rejects(reconcileMidtransPayment(db, orderId, local, valid, "G123456789"), /forced projection failure/);
  projection = await db.prepare("SELECT status, refund_amount FROM payment_transactions WHERE id=?").bind(local.id).first();
  events = await db.prepare("SELECT COUNT(*) AS count FROM payment_refund_events WHERE payment_id=?").bind(local.id).first();
  assert.equal(projection.status, "paid", "failed projection must roll back the payment state");
  assert.equal(projection.refund_amount, 0);
  assert.equal(events.count, 0, "D1 batch failure must roll back the preceding refund event insert");
});


test("unsupported Midtrans statuses fail closed without mutating the payment ledger", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, reconcileMidtransPayment } = harness;
  const bookingId = await createConfirmedBooking(db, {
    userId, roomId, checkIn: "2027-04-10", checkOut: "2027-04-12",
  });
  const orderId = "NWS-UNKNOWN-STATUS-001";
  await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'pending', 'pending')",
  ).bind(bookingId, orderId, 1300000).run();
  const local = await db.prepare(
    "SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type, transaction_id, snap_token, redirect_url, expires_at, created_at FROM payment_transactions WHERE order_id=?",
  ).bind(orderId).first();
  const base = {
    order_id: orderId,
    merchant_id: "G123456789",
    gross_amount: "1300000.00",
  };

  await assert.rejects(
    reconcileMidtransPayment(db, orderId, local, { ...base, transaction_status: "chargeback" }, "G123456789"),
    /Status transaksi Midtrans tidak didukung: chargeback/,
  );
  await assert.rejects(
    reconcileMidtransPayment(db, orderId, local, { ...base, transaction_status: "partial_chargeback" }, "G123456789"),
    /Status transaksi Midtrans tidak didukung: partial_chargeback/,
  );
  await assert.rejects(
    reconcileMidtransPayment(db, orderId, local, { ...base, transaction_status: "future_status" }, "G123456789"),
    /Status transaksi Midtrans tidak didukung: future_status/,
  );
  await assert.rejects(
    reconcileMidtransPayment(db, orderId, local, { ...base, transaction_status: "capture", fraud_status: "unknown" }, "G123456789"),
    /Status fraud Midtrans tidak didukung/,
  );

  const unchanged = await db.prepare(
    "SELECT status, provider_status, last_checked_at, refund_amount FROM payment_transactions WHERE order_id=?",
  ).bind(orderId).first();
  assert.deepEqual(unchanged, {
    status: "pending",
    provider_status: "pending",
    last_checked_at: null,
    refund_amount: 0,
  }, "unsupported provider states must be rejected before any D1 write");

  const booking = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(bookingId).first();
  const claims = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id=?").bind(bookingId).first();
  assert.equal(booking.status, "confirmed", "chargeback status must not cancel the reservation");
  assert.equal(claims.count, 2, "chargeback status must not release the reserved nights");
});


test("production notification route returns retryable 500 for unsupported chargeback without mutating D1", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, notificationPost } = harness;
  const bookingId = await createConfirmedBooking(db, {
    userId, roomId, checkIn: "2027-04-15", checkOut: "2027-04-17",
  });
  const orderId = "NWS-CHARGEBACK-WEBHOOK-001";
  await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'pending', 'pending')",
  ).bind(bookingId, orderId, 1300000).run();

  const signatureSecret = "integration-signature-secret";
  const signedFields = { order_id: orderId, status_code: "200", gross_amount: "1300000.00" };
  const payload = {
    ...signedFields,
    merchant_id: "G123456789",
    signature_key: createHash("sha512")
      .update(`${signedFields.order_id}${signedFields.status_code}${signedFields.gross_amount}${signatureSecret}`)
      .digest("hex"),
  };
  const envKeys = [
    "MIDTRANS_MERCHANT_ID", "MIDTRANS_CLIENT_KEY", "MIDTRANS_SERVER_KEY",
    "MIDTRANS_SIGNATURE_SECRET_KEY", "MIDTRANS_IS_PRODUCTION",
    "NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION",
  ];
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const previousDb = globalThis.__NAWASENA_TEST_D1;
  const previousConsoleError = console.error;
  try {
    process.env.MIDTRANS_MERCHANT_ID = "G123456789";
    process.env.MIDTRANS_CLIENT_KEY = "SB-Mid-client-integration";
    process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-integration";
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = signatureSecret;
    process.env.MIDTRANS_IS_PRODUCTION = "false";
    process.env.NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION = "false";
    globalThis.__NAWASENA_TEST_D1 = db;
    globalThis.fetch = async (url) => {
      assert.equal(String(url), `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderId)}/status`);
      return new Response(JSON.stringify({
        order_id: orderId,
        merchant_id: "G123456789",
        gross_amount: "1300000.00",
        transaction_status: "chargeback",
        transaction_id: "provider-chargeback-tx",
      }), { status: 200, headers: { "content-type": "application/json" } });
    };

    const response = await notificationPost(new Request("https://nawasena.test/api/payment/notification", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }));
    assert.equal(response.status, 500, "unsupported financial states must not be acknowledged as successfully processed");
    assert.deepEqual(await response.json(), {
      success: false,
      message: "Notification could not be processed.",
    });

    const payment = await db.prepare(
      "SELECT status, provider_status, last_checked_at, refund_amount FROM payment_transactions WHERE order_id=?",
    ).bind(orderId).first();
    assert.deepEqual(payment, {
      status: "pending", provider_status: "pending", last_checked_at: null, refund_amount: 0,
    });
    const refundEvents = await db.prepare(
      "SELECT COUNT(*) AS count FROM payment_refund_events WHERE payment_id=(SELECT id FROM payment_transactions WHERE order_id=?)",
    ).bind(orderId).first();
    assert.equal(refundEvents.count, 0);
    const booking = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(bookingId).first();
    const claims = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id=?").bind(bookingId).first();
    assert.equal(booking.status, "confirmed");
    assert.equal(claims.count, 2);
  } finally {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    globalThis.fetch = previousFetch;
    if (previousDb === undefined) delete globalThis.__NAWASENA_TEST_D1;
    else globalThis.__NAWASENA_TEST_D1 = previousDb;
  }
});


test("duplicate production webhook deliveries keep refund ledger idempotent", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, notificationPost } = harness;
  const bookingId = await createConfirmedBooking(db, {
    userId, roomId, checkIn: "2027-04-21", checkOut: "2027-04-23",
  });
  const orderId = "NWS-DUPLICATE-WEBHOOK-001";
  await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'paid', 'settlement')",
  ).bind(bookingId, orderId, 1300000).run();

  const signatureSecret = "integration-signature-secret";
  const signedFields = { order_id: orderId, status_code: "200", gross_amount: "1300000.00" };
  const payload = {
    ...signedFields,
    merchant_id: "G123456789",
    signature_key: createHash("sha512")
      .update(`${signedFields.order_id}${signedFields.status_code}${signedFields.gross_amount}${signatureSecret}`)
      .digest("hex"),
  };
  const envKeys = [
    "MIDTRANS_MERCHANT_ID", "MIDTRANS_CLIENT_KEY", "MIDTRANS_SERVER_KEY",
    "MIDTRANS_SIGNATURE_SECRET_KEY", "MIDTRANS_IS_PRODUCTION",
    "NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION",
  ];
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const previousDb = globalThis.__NAWASENA_TEST_D1;
  let providerCalls = 0;
  try {
    process.env.MIDTRANS_MERCHANT_ID = "G123456789";
    process.env.MIDTRANS_CLIENT_KEY = "SB-Mid-client-integration";
    process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-integration";
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = signatureSecret;
    process.env.MIDTRANS_IS_PRODUCTION = "false";
    process.env.NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION = "false";
    globalThis.__NAWASENA_TEST_D1 = db;
    globalThis.fetch = async (url) => {
      providerCalls += 1;
      assert.equal(String(url), `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderId)}/status`);
      return new Response(JSON.stringify({
        order_id: orderId,
        merchant_id: "G123456789",
        gross_amount: "1300000.00",
        transaction_status: "partial_refund",
        transaction_id: "provider-tx-duplicate",
        refund_amount: 300000,
        refunds: [{ refund_key: "provider-refund-stable-001", refund_amount: 300000, reason: "guest_request" }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };

    const deliver = () => notificationPost(new Request("https://nawasena.test/api/payment/notification", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }));
    const first = await deliver();
    const second = await deliver();
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(providerCalls, 2, "each delivery must re-fetch authoritative provider status");

    const payment = await db.prepare(
      "SELECT status, provider_status, refund_amount FROM payment_transactions WHERE order_id=?",
    ).bind(orderId).first();
    assert.deepEqual(payment, {
      status: "partially_refunded",
      provider_status: "partial_refund",
      refund_amount: 300000,
    });
    const events = await db.prepare(
      "SELECT provider_refund_key, amount, COUNT(*) OVER () AS total FROM payment_refund_events WHERE payment_id=(SELECT id FROM payment_transactions WHERE order_id=?)",
    ).bind(orderId).all();
    assert.equal(events.results.length, 1, "duplicate deliveries must not duplicate provider refund events");
    assert.equal(events.results[0].provider_refund_key.length, 64);
    assert.equal(events.results[0].amount, 300000);
    const booking = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(bookingId).first();
    const claims = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id=?").bind(bookingId).first();
    assert.equal(booking.status, "confirmed");
    assert.equal(claims.count, 2);
  } finally {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    globalThis.fetch = previousFetch;
    if (previousDb === undefined) delete globalThis.__NAWASENA_TEST_D1;
    else globalThis.__NAWASENA_TEST_D1 = previousDb;
  }
});


test("production notification route returns 503 for transient Midtrans rate limiting without mutating D1", async (t) => {
  const harness = await createD1BookingHarness();
  t.after(() => harness.dispose());
  const { db, userId, roomId, createConfirmedBooking, notificationPost } = harness;
  const bookingId = await createConfirmedBooking(db, {
    userId, roomId, checkIn: "2027-04-18", checkOut: "2027-04-20",
  });
  const orderId = "NWS-TRANSIENT-WEBHOOK-001";
  await db.prepare(
    "INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status) VALUES (?, ?, ?, 'pending', 'pending')",
  ).bind(bookingId, orderId, 1300000).run();

  const signatureSecret = "integration-signature-secret";
  const signedFields = { order_id: orderId, status_code: "200", gross_amount: "1300000.00" };
  const payload = {
    ...signedFields,
    merchant_id: "G123456789",
    signature_key: createHash("sha512")
      .update(`${signedFields.order_id}${signedFields.status_code}${signedFields.gross_amount}${signatureSecret}`)
      .digest("hex"),
  };
  const envKeys = [
    "MIDTRANS_MERCHANT_ID", "MIDTRANS_CLIENT_KEY", "MIDTRANS_SERVER_KEY",
    "MIDTRANS_SIGNATURE_SECRET_KEY", "MIDTRANS_IS_PRODUCTION",
    "NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION",
  ];
  const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const previousDb = globalThis.__NAWASENA_TEST_D1;
  const previousConsoleError = console.error;
  try {
    process.env.MIDTRANS_MERCHANT_ID = "G123456789";
    process.env.MIDTRANS_CLIENT_KEY = "SB-Mid-client-integration";
    process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-integration";
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY = signatureSecret;
    process.env.MIDTRANS_IS_PRODUCTION = "false";
    process.env.NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION = "false";
    globalThis.__NAWASENA_TEST_D1 = db;
    globalThis.fetch = async (url) => {
      assert.equal(String(url), `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderId)}/status`);
      return new Response(JSON.stringify({ message: "PII-LOG-SENTINEL customer@example.invalid secret-provider-detail" }), {
        status: 429,
        headers: { "content-type": "application/json" },
      });
    };
    const capturedLogs = [];
    console.error = (...args) => capturedLogs.push(args.map((value) => typeof value === "string" ? value : JSON.stringify(value)).join(" "));
    
    const response = await notificationPost(new Request("https://nawasena.test/api/payment/notification", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }));
    assert.equal(response.status, 503, "transient provider rate limiting must request notification retry");
    assert.deepEqual(await response.json(), {
      success: false,
      message: "Payment provider is temporarily unavailable; retry notification.",
    });
    assert.equal(capturedLogs.length, 1);
    const logText = capturedLogs.join(" ");
    for (const secret of ["PII-LOG-SENTINEL", "customer@example.invalid", "secret-provider-detail", orderId, payload.signature_key]) {
      assert.equal(logText.includes(secret), false, `logs must not contain sensitive marker: ${secret}`);
    }
    assert.match(logText, /429/);
    assert.match(logText, /retryable/);

    const payment = await db.prepare(
      "SELECT status, provider_status, last_checked_at, refund_amount FROM payment_transactions WHERE order_id=?",
    ).bind(orderId).first();
    assert.deepEqual(payment, {
      status: "pending", provider_status: "pending", last_checked_at: null, refund_amount: 0,
    });
    const refundEvents = await db.prepare(
      "SELECT COUNT(*) AS count FROM payment_refund_events WHERE payment_id=(SELECT id FROM payment_transactions WHERE order_id=?)",
    ).bind(orderId).first();
    assert.equal(refundEvents.count, 0);
    const booking = await db.prepare("SELECT status FROM bookings WHERE id=?").bind(bookingId).first();
    const claims = await db.prepare("SELECT COUNT(*) AS count FROM booking_night_claims WHERE booking_id=?").bind(bookingId).first();
    assert.equal(booking.status, "confirmed");
    assert.equal(claims.count, 2);
  } finally {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    globalThis.fetch = previousFetch;
    console.error = previousConsoleError;
    if (previousDb === undefined) delete globalThis.__NAWASENA_TEST_D1;
    else globalThis.__NAWASENA_TEST_D1 = previousDb;
  }
});
