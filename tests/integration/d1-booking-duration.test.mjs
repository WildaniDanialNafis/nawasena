import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("booking duration is bounded at the API, helper and D1 layers without exceeding the bind limit", async (t) => {
  const h = await createD1BookingHarness({ includeBookingRoutes: true });
  t.after(() => h.dispose());
  const { db, userId, roomId, bookingPost, availabilityGet, createConfirmedBooking } = h;
  const start = "2027-01-01";
  const maxEnd = "2028-01-01";
  const tooLong = "2028-01-02";
  const request = (checkIn, checkOut) => bookingPost(new Request("https://nawasena.test/api/booking", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user_id: userId, room_id: roomId, check_in: checkIn, check_out: checkOut }),
  }));
  const availability = (checkIn, checkOut) => availabilityGet(new Request(
    `https://nawasena.test/api/availability?check_in=${checkIn}&check_out=${checkOut}`,
  ));
  const counts = async () => ({
    bookings: (await db.prepare("SELECT COUNT(*) AS n FROM bookings").first()).n,
    claims: (await db.prepare("SELECT COUNT(*) AS n FROM booking_night_claims").first()).n,
  });
  const previous = globalThis.__NAWASENA_TEST_D1;
  t.after(() => {
    if (previous === undefined) delete globalThis.__NAWASENA_TEST_D1;
    else globalThis.__NAWASENA_TEST_D1 = previous;
  });

  // Rejection must occur before even preparing a database statement.
  globalThis.__NAWASENA_TEST_D1 = { prepare() { assert.fail("invalid duration reached D1"); } };
  for (const [checkIn, checkOut] of [[start, tooLong], ["1000-01-01", "9999-12-31"]]) {
    const response = await request(checkIn, checkOut);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "INVALID_INPUT");
    assert.equal((await availability(checkIn, checkOut)).status, 400);
    await assert.rejects(createConfirmedBooking(globalThis.__NAWASENA_TEST_D1, {
      userId, roomId, checkIn, checkOut,
    }), /maksimal 365 malam/);
  }
  assert.deepEqual(await counts(), { bookings: 0, claims: 0 });
  globalThis.__NAWASENA_TEST_D1 = db;
  assert.equal((await availability(start, maxEnd)).status, 200);

  // Exactly 365 nights is accepted, with each occupied date claimed once.
  const response = await request(start, maxEnd);
  assert.equal(response.status, 201);
  const { booking_id: id } = await response.json();
  const nights = await db.prepare("SELECT stay_date FROM booking_night_claims WHERE booking_id = ? ORDER BY stay_date").bind(id).all();
  assert.equal(nights.results.length, 365);
  assert.equal(nights.results[0].stay_date, start);
  assert.equal(nights.results.at(-1).stay_date, "2027-12-31");
  assert.equal(new Set(nights.results.map((row) => row.stay_date)).size, 365);

  // A conflict at the final night rolls back all preceding claims and the booking.
  await assert.rejects(createConfirmedBooking(db, {
    userId, roomId, checkIn: "2026-12-15", checkOut: "2027-01-02",
  }), /UNIQUE constraint failed.*booking_night_claims/);
  assert.deepEqual(await counts(), { bookings: 1, claims: 365 });

  // 17 nights previously required 102 bind parameters; adjacent stays still work.
  const adjacent = await request(maxEnd, "2028-01-18");
  assert.equal(adjacent.status, 201);
  assert.deepEqual(await counts(), { bookings: 2, claims: 382 });

  await assert.rejects(db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')",
  ).bind(userId, roomId, start, tooLong).run(), /booking duration exceeds 365 nights/);
  const unclaimed = await db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'cancelled')",
  ).bind(userId, roomId, start, maxEnd).run();
  await assert.rejects(db.prepare("UPDATE bookings SET check_out = ? WHERE id = ?")
    .bind(tooLong, unclaimed.meta.last_row_id).run(), /booking duration exceeds 365 nights/);
  assert.equal((await db.prepare("SELECT check_out FROM bookings WHERE id = ?")
    .bind(unclaimed.meta.last_row_id).first()).check_out, maxEnd);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
});
