import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const BASE_URL = (process.env.TEST_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const roomId = 1;
const userId = 1;

function addDays(value, amount) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
const testStart = addDays(new Date().toISOString().slice(0, 10), 120);

async function jsonRequest(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, options);
  return { status: response.status, body: await response.json() };
}
async function reset() {
  const result = await jsonRequest("/api/reset", { method: "POST" });
  assert.equal(result.status, 200, `Reset gagal: ${JSON.stringify(result.body)}`);
}
async function book(checkIn, checkOut, user = userId, mode = "s2") {
  return jsonRequest(`/api/booking?mode=${mode}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room_id: roomId, user_id: user, check_in: checkIn, check_out: checkOut }),
  });
}

beforeEach(async () => { await reset(); });

test("s2 menolak check_out yang tidak setelah check_in", async () => {
  const result = await book(testStart, testStart);
  assert.equal(result.status, 400);
});

test("s2 mengizinkan interval berurutan ketika check_in sama dengan check_out sebelumnya", async () => {
  const firstEnd = addDays(testStart, 2);
  assert.equal((await book(testStart, firstEnd, 1)).status, 201);
  assert.equal((await book(firstEnd, addDays(firstEnd, 2), 2)).status, 201);
  const verify = await jsonRequest("/api/verify");
  assert.equal(verify.body.conflict_pairs, 0);
});

test("s2 juga mengizinkan check_out sama dengan check_in pemesanan yang sudah ada", async () => {
  assert.equal((await book(addDays(testStart, 2), addDays(testStart, 4), 1)).status, 201);
  assert.equal((await book(testStart, addDays(testStart, 2), 2)).status, 201);
  const verify = await jsonRequest("/api/verify");
  assert.equal(verify.body.conflict_pairs, 0);
});

test("s2 menolak interval yang identik", async () => {
  const checkOut = addDays(testStart, 3);
  assert.equal((await book(testStart, checkOut, 1)).status, 201);
  const duplicate = await book(testStart, checkOut, 2);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.message, "Kamar sudah dipesan");
});

test("s2 menolak interval yang sepenuhnya berada di dalam pemesanan lain", async () => {
  assert.equal((await book(testStart, addDays(testStart, 8), 1)).status, 201);
  assert.equal((await book(addDays(testStart, 2), addDays(testStart, 4), 2)).status, 409);
});

test("s2 menolak interval baru yang sepenuhnya mencakup pemesanan lain", async () => {
  assert.equal((await book(addDays(testStart, 2), addDays(testStart, 4), 1)).status, 201);
  assert.equal((await book(testStart, addDays(testStart, 8), 2)).status, 409);
});

test("konkurensi s2 menerima satu permintaan dari hotspot dan tidak membuat overlap", async () => {
  const checkOut = addDays(testStart, 2);
  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => book(testStart, checkOut, (index % 50) + 1)));
  assert.equal(responses.filter((response) => response.status === 201).length, 1);
  assert.equal(responses.filter((response) => response.status === 409).length, 19);
  const verify = await jsonRequest("/api/verify");
  assert.equal(verify.body.conflict_pairs, 0);
  assert.equal(verify.body.consistency_percent, 100);
});


test("s1 menolak konflik yang sudah tersimpan pada request berurutan", async () => {
  const checkOut = addDays(testStart, 2);
  assert.equal((await book(testStart, checkOut, 1, "s1")).status, 201);
  const duplicate = await book(testStart, checkOut, 2, "s1");
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, "BOOKING_CONFLICT");
  const verify = await jsonRequest("/api/verify");
  assert.equal(verify.body.conflict_pairs, 0);
});

test("s1 mereproduksi race condition pada hotspot konkuren dengan race window aktif", async () => {
  const checkOut = addDays(testStart, 2);
  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => book(testStart, checkOut, (index % 50) + 1, "s1")));
  const accepted = responses.filter((response) => response.status === 201).length;
  assert.ok(accepted > 1, `S1 diharapkan menerima lebih dari satu request ketika race window aktif; diterima ${accepted}. Periksa DB_POOL_SIZE dan S1_RACE_DELAY_MS.`);
  const verify = await jsonRequest("/api/verify");
  assert.ok(verify.body.conflict_pairs > 0);
  assert.equal(verify.body.consistency_percent, 100);
});

test("verifier separates double-booking rate from independent database integrity", async () => {
  const checkOut = addDays(testStart, 2);
  const first = await jsonRequest("/api/booking?mode=s0", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room_id: roomId, user_id: 1, check_in: testStart, check_out: checkOut }),
  });
  const second = await jsonRequest("/api/booking?mode=s0", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room_id: roomId, user_id: 2, check_in: testStart, check_out: checkOut }),
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  const verify = await jsonRequest("/api/verify?accepted=2");
  assert.equal(verify.status, 200);
  assert.equal(verify.body.conflict_pairs, 1);
  assert.equal(verify.body.problem_booking_count, 2);
  assert.equal(verify.body.double_booking_denominator, 2);
  assert.equal(verify.body.double_booking_rate_percent, 100);
  // Overlap is a business-rule violation, not an FK/date/persistence corruption.
  assert.equal(verify.body.invalid_booking_count, 0);
  assert.equal(verify.body.consistency_percent, 100);
});

test("verifier rejects an invalid accepted denominator", async () => {
  const verify = await jsonRequest("/api/verify?accepted=-1");
  assert.equal(verify.status, 400);
});


test("s0 control intentionally accepts conflicting intervals", async () => {
  const checkOut = addDays(testStart, 2);
  const first = await book(testStart, checkOut, 1, "s0");
  const second = await book(testStart, checkOut, 2, "s0");
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const verify = await jsonRequest("/api/verify?accepted=2");
  assert.equal(verify.body.conflict_pairs, 1);
  assert.equal(verify.body.problem_booking_count, 2);
  assert.equal(verify.body.double_booking_rate_percent, 100);
  assert.equal(verify.body.consistency_percent, 100);
});

test("booking API rejects an unknown experiment mode before touching the database", async () => {
  const result = await jsonRequest("/api/booking?mode=s9", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room_id: 1, user_id: 1, check_in: testStart, check_out: addDays(testStart, 2) }),
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, "INVALID_MODE");
});

test("booking API rejects malformed JSON with a structured 400 response", async () => {
  const result = await jsonRequest("/api/booking?mode=s2", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, "INVALID_JSON");
});

test("booking API rejects non-numeric IDs rather than coercing booleans or strings", async () => {
  const result = await jsonRequest("/api/booking?mode=s2", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room_id: true, user_id: "1", check_in: testStart, check_out: addDays(testStart, 2) }),
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, "INVALID_INPUT");
});
