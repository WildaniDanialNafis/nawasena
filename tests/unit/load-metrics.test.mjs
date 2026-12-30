import test from "node:test";
import assert from "node:assert/strict";
import { dataConsistencyPercent, doubleBookingRate } from "../scripts/load-metrics.mjs";

test("double-booking rate uses unique problematic bookings divided by accepted test bookings", () => {
  assert.equal(doubleBookingRate(10, 10), 100);
  assert.equal(doubleBookingRate(4, 10), 40);
  assert.equal(doubleBookingRate(0, 10), 0);
  assert.equal(doubleBookingRate(4, 0), 0);
});

test("data consistency is calculated independently from the overlap rate", () => {
  assert.equal(dataConsistencyPercent({ acceptedCount: 10, matchingPersistedCount: 10, totalBookings: 45, invalidBookings: 0 }), 100);
  assert.equal(dataConsistencyPercent({ acceptedCount: 10, matchingPersistedCount: 9, totalBookings: 45, invalidBookings: 0 }), 90);
  assert.equal(dataConsistencyPercent({ acceptedCount: 10, matchingPersistedCount: 10, totalBookings: 45, invalidBookings: 1 }), 97.78);
  assert.equal(dataConsistencyPercent({ acceptedCount: 0, matchingPersistedCount: 0, totalBookings: 35, invalidBookings: 0 }), 100);
});

test("inspectDatabase independently matches each HTTP 201 payload to its MySQL row", async () => {
  const { inspectDatabase } = await import("../scripts/load-metrics.mjs");
  const fakePool = {
    async execute(sql, params) {
      if (sql.includes("WHERE id IN")) {
        assert.deepEqual(params, [101, 102]);
        return [[
          { id: 101, user_id: 1, room_id: 1, check_in: "2030-01-01", check_out: "2030-01-03", status: "confirmed" },
          { id: 102, user_id: 2, room_id: 2, check_in: "2030-02-01", check_out: "2030-02-03", status: "confirmed" },
        ], []];
      }
      assert.match(sql, /LEFT JOIN users/);
      assert.match(sql, /LEFT JOIN rooms/);
      return [[{ total_count: 46, invalid_count: 0 }], []];
    },
  };
  const responses = [
    { status: 201, json: { booking_id: 101 }, body: { user_id: 1, room_id: 1, check_in: "2030-01-01", check_out: "2030-01-03" } },
    { status: 201, json: { booking_id: 102 }, body: { user_id: 2, room_id: 1, check_in: "2030-02-01", check_out: "2030-02-03" } },
    { status: 409, json: {}, body: { user_id: 3, room_id: 1, check_in: "2030-03-01", check_out: "2030-03-03" } },
  ];
  const result = await inspectDatabase(fakePool, responses);
  assert.equal(result.acceptedCount, 2);
  assert.equal(result.matchingPersistedCount, 1);
  assert.equal(result.invalidBookings, 0);
  assert.equal(result.consistencyPercent, 50);
});


test("zero accepted responses do not imply corrupt data; DB integrity remains the independent bound", () => {
  assert.equal(dataConsistencyPercent({
    acceptedCount: 0,
    matchingPersistedCount: 0,
    totalBookings: 50,
    invalidBookings: 0,
  }), 100);
  assert.equal(dataConsistencyPercent({
    acceptedCount: 0,
    matchingPersistedCount: 0,
    totalBookings: 50,
    invalidBookings: 1,
  }), 98);
});
