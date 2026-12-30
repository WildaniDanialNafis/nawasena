import test from "node:test";
import assert from "node:assert/strict";
import { buildSeedData } from "../../lib/seed-data.mjs";

function durationNights(booking) {
  return (Date.parse(`${booking.check_out}T00:00:00.000Z`) - Date.parse(`${booking.check_in}T00:00:00.000Z`)) / 86_400_000;
}
function overlaps(a, b) {
  return a.room_id === b.room_id && a.check_in < b.check_out && b.check_in < a.check_out;
}

test("fixture deterministik dan memuat lima kamar, 50 pengguna/kandidat, komposisi 70/30", () => {
  const date = new Date("2030-01-01T00:00:00.000Z");
  const first = buildSeedData(date);
  const second = buildSeedData(date);
  assert.deepEqual(first, second);
  assert.equal(first.rooms.length, 5);
  assert.deepEqual(first.rooms.map((room) => room.type), ["Standard", "Deluxe", "Suite", "Family", "Executive"]);
  assert.equal(first.users.length, 50);
  assert.equal(first.bookings.length, 50);
  assert.equal(first.confirmed_count, 35);
  assert.equal(first.cancelled_overlap_candidates, 15);
});

test("durasi 1–4 malam dan booking confirmed seed tidak saling overlap", () => {
  const seed = buildSeedData(new Date("2030-01-01T00:00:00.000Z"));
  const confirmed = seed.bookings.filter((booking) => booking.status === "confirmed");
  for (const booking of seed.bookings) {
    assert.ok(durationNights(booking) >= 1 && durationNights(booking) <= 4);
    assert.ok(booking.check_in >= seed.base_date);
    assert.ok(booking.check_out <= seed.window_end);
  }
  for (let i = 0; i < confirmed.length; i += 1) {
    for (let j = i + 1; j < confirmed.length; j += 1) {
      assert.equal(overlaps(confirmed[i], confirmed[j]), false);
    }
  }
});

test("15 kandidat cancelled memang bertumpang tindih dengan booking confirmed", () => {
  const seed = buildSeedData(new Date("2030-01-01T00:00:00.000Z"));
  const confirmed = seed.bookings.filter((booking) => booking.status === "confirmed");
  const cancelled = seed.bookings.filter((booking) => booking.status === "cancelled");
  assert.equal(cancelled.length, 15);
  for (const candidate of cancelled) {
    assert.ok(confirmed.some((booking) => overlaps(candidate, booking)));
  }
});
