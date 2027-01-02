import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("D1 route admits only safe bookings and preserves interval invariants", async (t) => {
  const h = await createD1BookingHarness({ includeBookingRoutes: true });
  t.after(() => h.dispose());
  const { db, userId, roomId, bookingPost } = h;
  const priorDb = globalThis.__NAWASENA_TEST_D1;
  const priorEnv = process.env.NODE_ENV;
  t.after(() => {
    if (priorDb === undefined) delete globalThis.__NAWASENA_TEST_D1;
    else globalThis.__NAWASENA_TEST_D1 = priorDb;
    if (priorEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorEnv;
  });
  const date = (day) => "2031-01-" + String(day).padStart(2, "0");
  const users = [userId];
  for (let i = 1; i < 20; i++) {
    const result = await db.prepare("INSERT INTO users (name, email, status) VALUES (?, ?, 'active')")
      .bind("Test " + i, "mode-test-" + i + "@example.invalid").run();
    users.push(result.meta.last_row_id);
  }
  const send = async (mode, body) => {
    const response = await bookingPost(new Request("https://nawasena.test/api/booking" +
      (mode === undefined ? "" : "?mode=" + mode), {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }));
    return { status: response.status, body: await response.json() };
  };
  const book = (start, end, user = userId, mode = "s2") => send(mode, JSON.stringify({
    user_id: user, room_id: roomId, check_in: date(start), check_out: date(end),
  }));
  const inspect = async (expected) => {
    const bookings = (await db.prepare("SELECT id, room_id, check_in, check_out, status FROM bookings ORDER BY id").all()).results;
    const claims = (await db.prepare("SELECT booking_id, room_id, stay_date FROM booking_night_claims ORDER BY booking_id, stay_date").all()).results;
    assert.equal(bookings.length, expected);
    const ordinal = (value) => Date.parse(value + "T00:00:00Z") / 86400000;
    const expectedClaims = [];
    for (const booking of bookings) {
      assert.equal(booking.status, "confirmed");
      assert.equal(booking.room_id, roomId);
      assert.ok(ordinal(booking.check_in) < ordinal(booking.check_out));
      for (let n = ordinal(booking.check_in); n < ordinal(booking.check_out); n++) {
        expectedClaims.push({ booking_id: booking.id, room_id: roomId, stay_date: new Date(n * 86400000).toISOString().slice(0, 10) });
      }
    }
    assert.deepEqual(claims, expectedClaims);
    assert.equal(new Set(claims.map((row) => row.room_id + ":" + row.stay_date)).size, claims.length);
    // Independent pair oracle, not the production SQL overlap predicate.
    for (const [i, a] of bookings.entries()) {
      for (const b of bookings.slice(i + 1)) {
        assert.ok(Math.max(ordinal(a.check_in), ordinal(b.check_in)) >= Math.min(ordinal(a.check_out), ordinal(b.check_out)));
      }
    }
    assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
    return bookings;
  };
  const clear = async () => {
    await db.batch([db.prepare("DELETE FROM booking_night_claims"), db.prepare("DELETE FROM bookings")]);
    globalThis.__NAWASENA_TEST_D1 = db;
    await inspect(0);
  };

  await t.test("S0/S1 and unknown modes fail before any database operation in all environments", async () => {
    let calls = 0;
    globalThis.__NAWASENA_TEST_D1 = { prepare() { calls++; assert.fail("rejected mode reached D1"); } };
    for (const env of ["development", "test", "production"]) {
      process.env.NODE_ENV = env;
      for (const mode of ["s0", "s1"]) {
        const response = await book(10, 12, userId, mode);
        assert.equal(response.status, 403);
        assert.equal(response.body.code, "EXPERIMENT_MODE_DISABLED");
        assert.equal(Object.hasOwn(response.body, "booking_id"), false);
      }
      const unknown = await book(10, 12, userId, "s9");
      assert.equal(unknown.status, 400);
      assert.equal(unknown.body.code, "INVALID_MODE");
    }
    assert.equal(calls, 0);
    await inspect(0);
    globalThis.__NAWASENA_TEST_D1 = db;
  });

  await t.test("invalid and malformed inputs never write a booking", async () => {
    assert.equal((await book(10, 10)).status, 400);
    const malformed = await send("s2", "{");
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.code, "INVALID_JSON");
    const invalid = await send("s2", JSON.stringify({ room_id: true, user_id: "1", check_in: date(10), check_out: date(12) }));
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.code, "INVALID_INPUT");
    await inspect(0);
  });

  await t.test("default S2 and explicit S2 accept adjacent stays in either order", async () => {
    for (const reverse of [false, true]) {
      await clear();
      const ranges = reverse ? [[12, 14], [10, 12]] : [[10, 12], [12, 14]];
      const first = await send(undefined, JSON.stringify({ user_id: userId, room_id: roomId, check_in: date(ranges[0][0]), check_out: date(ranges[0][1]) }));
      assert.equal(first.status, 201);
      assert.equal(first.body.mode, "s2");
      const second = await book(...ranges[1], users[1], "s2");
      assert.equal(second.status, 201);
      assert.deepEqual((await inspect(2)).map((row) => row.id), [first.body.booking_id, second.body.booking_id]);
    }
  });

  await t.test("identical, contained, containing and partial overlaps reject without mutation", async () => {
    await clear();
    assert.equal((await book(10, 14)).status, 201);
    const before = await inspect(1);
    for (const [start, end] of [[10, 14], [11, 13], [9, 15], [8, 11], [13, 16]]) {
      const result = await book(start, end, users[1]);
      assert.equal(result.status, 409);
      assert.equal(result.body.message, "Kamar sudah dipesan");
      assert.equal(result.body.code, "BOOKING_CONFLICT");
      assert.deepEqual(await inspect(1), before);
    }
  });

  await t.test("20 concurrent distinct users produce exactly one confirmed booking and two claims", async () => {
    await clear();
    const results = await Promise.all(users.map((user) => book(10, 12, user)));
    const winners = results.filter((result) => result.status === 201);
    assert.equal(winners.length, 1);
    const losers = results.filter((result) => result.status === 409);
    assert.equal(losers.length, 19);
    for (const loser of losers) assert.equal(loser.body.code, "BOOKING_CONFLICT");
    assert.equal((await inspect(1))[0].id, winners[0].body.booking_id);
  });
});
