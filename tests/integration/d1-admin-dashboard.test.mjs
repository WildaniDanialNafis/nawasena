import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("admin overview and users routes preserve authorization and dashboard contract on local D1", async (t) => {
  const harness = await createD1BookingHarness({ includeAdminDashboard: true });
  t.after(() => {
    delete globalThis.__NAWASENA_TEST_D1;
    delete globalThis.__NAWASENA_TEST_ADMIN;
    return harness.dispose();
  });
  const { db, userId, roomId, adminOverviewGet, adminUsersGet } = harness;
  globalThis.__NAWASENA_TEST_D1 = db;
  const overviewRequest = new Request("https://nawasena.test/api/admin/overview");
  const usersRequest = new Request("https://nawasena.test/api/admin/users");
  const admin = { id: 7, name: "Admin", email: "admin@nawasena.com", roles: ["admin"] };

  globalThis.__NAWASENA_TEST_ADMIN = null;
  for (const response of [await adminOverviewGet(overviewRequest), await adminUsersGet(usersRequest)]) {
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).success, false);
  }
  globalThis.__NAWASENA_TEST_ADMIN = { ...admin, permissions: ["dashboard.view"] };
  assert.equal((await adminUsersGet(usersRequest)).status, 403);
  let response = await adminOverviewGet(overviewRequest);
  assert.equal(response.status, 200);
  let payload = await response.json();
  assert.deepEqual(payload.rooms, { total: 1, available: 1 });
  assert.deepEqual(payload.bookings, { total: 0, confirmed: 0, cancelled: 0, check_in_today: 0, check_out_today: 0 });
  assert.deepEqual(payload.recent, []);

  const secondUser = await db.prepare(
    "INSERT INTO users (name, email, status) VALUES (?, ?, 'active')",
  ).bind("No Bookings", "no-bookings@example.invalid").run();
  await db.prepare("INSERT INTO users (name, email) VALUES (?, ?)")
    .bind("Admin", "ADMIN@nawasena.com").run();
  await db.prepare("INSERT INTO rooms (name, type, status) VALUES (?, ?, ?)")
    .bind("Maintenance", "standard", "maintenance").run();
  const today = await db.prepare("SELECT date('now') AS today, date('now', '+1 day') AS tomorrow, date('now', '-1 day') AS yesterday").first();
  const insert = db.prepare(
    "INSERT INTO bookings (user_id, room_id, check_in, check_out, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  await db.batch([
    insert.bind(userId, roomId, today.yesterday, today.today, "confirmed", "2027-01-01 10:00:00"),
    insert.bind(userId, roomId, today.today, today.tomorrow, "confirmed", "2027-01-01 11:00:00"),
    insert.bind(userId, roomId, today.today, today.tomorrow, "cancelled", "2027-01-01 12:00:00"),
  ]);

  response = await adminOverviewGet(overviewRequest);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  payload = await response.json();
  assert.equal(payload.success, true);
  assert.deepEqual(payload.admin, { name: admin.name, email: admin.email, roles: admin.roles, permissions: ["dashboard.view"] });
  assert.deepEqual(payload.rooms, { total: 2, available: 1 });
  assert.deepEqual(payload.bookings, { total: 3, confirmed: 2, cancelled: 1, check_in_today: 1, check_out_today: 1 });
  assert.deepEqual(payload.users, { total: 2 });
  assert.equal(payload.recent.length, 3);
  assert.deepEqual(payload.recent.map((row) => row.status), ["cancelled", "confirmed", "confirmed"]);
  assert.equal(payload.recent[0].created_at, "2027-01-01T12:00:00");
  assert.equal(payload.recent[0].check_in, today.today);
  assert.equal(payload.recent[0].check_out, today.tomorrow);
  assert.equal(payload.recent[0].guest_name, "D1 Integration User");
  assert.equal(payload.recent[0].room_name, "D1 Integration Room");

  globalThis.__NAWASENA_TEST_ADMIN = { ...admin, permissions: ["users.view"] };
  response = await adminOverviewGet(overviewRequest);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store");
  response = await adminUsersGet(usersRequest);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  payload = await response.json();
  assert.equal(payload.success, true);
  assert.deepEqual(payload.users, [
    { id: secondUser.meta.last_row_id, name: "No Bookings", email: "no-bookings@example.invalid", booking_count: 0, confirmed_count: null },
    { id: userId, name: "D1 Integration User", email: "d1-booking-integration@example.invalid", booking_count: 3, confirmed_count: 2 },
  ]);
});
