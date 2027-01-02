import test from "node:test";
import assert from "node:assert/strict";
import { applyMigration, createD1BookingHarness } from "./d1-booking-test-worker.mjs";

const migration = "db/d1/migrations/0008_enforce_complete_room_night_claims.sql";
const insert = (db, userId, roomId, start, end, status = "confirmed", policy = "") =>
  db.prepare("INSERT " + policy + " INTO bookings (user_id,room_id,check_in,check_out,status) VALUES (?,?,?,?,?)")
    .bind(userId, roomId, start, end, status).run();
const snapshot = async (db) => ({
  bookings: (await db.prepare("SELECT id,room_id,check_in,check_out,status FROM bookings ORDER BY id").all()).results,
  claims: (await db.prepare("SELECT booking_id,room_id,stay_date FROM booking_night_claims ORDER BY booking_id,stay_date").all()).results,
});
function assertExactClaims(state) {
  const expected = [];
  for (const b of state.bookings.filter((row) => row.status === "confirmed")) {
    for (let n = Date.parse(b.check_in + "T00:00:00Z"); n < Date.parse(b.check_out + "T00:00:00Z"); n += 86400000) {
      expected.push({ booking_id: b.id, room_id: b.room_id, stay_date: new Date(n).toISOString().slice(0, 10) });
    }
  }
  assert.deepEqual(state.claims, expected);
  assert.equal(new Set(state.claims.map((row) => row.room_id + "/" + row.stay_date)).size, state.claims.length);
}

test("0008 creates complete claims for direct booking writers and protects confirmed claims", async (t) => {
  const h = await createD1BookingHarness();
  t.after(() => h.dispose());
  const { db, userId, roomId } = h;
  const trials = await Promise.allSettled(Array.from({ length: 20 }, () => insert(db, userId, roomId, "2031-01-10", "2031-01-14")));
  assert.equal(trials.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(trials.filter((r) => r.status === "rejected").length, 19);
  for (const r of trials.filter((r) => r.status === "rejected")) assert.match(String(r.reason), /UNIQUE constraint failed.*booking_night_claims/);
  const base = await snapshot(db);
  assert.equal(base.bookings.length, 1);
  assert.equal(base.claims.length, 4);
  assertExactClaims(base);
  const id = base.bookings[0].id;
  for (const policy of ["OR IGNORE", "OR REPLACE"]) {
    await assert.rejects(insert(db, userId, roomId, "2031-01-09", "2031-01-11", "confirmed", policy), /UNIQUE constraint failed.*booking_night_claims/);
    assert.deepEqual(await snapshot(db), base);
  }
  await assert.rejects(db.prepare("INSERT OR REPLACE INTO bookings(id,user_id,room_id,check_in,check_out,status) VALUES (?,?,?,?,?,'cancelled')")
    .bind(id,userId,roomId,"2031-01-10","2031-01-14").run(), /booking identifier already exists/);
  await assert.rejects(db.prepare("DELETE FROM booking_night_claims WHERE booking_id=?").bind(id).run(), /cannot delete a confirmed/);
  await assert.rejects(db.prepare("UPDATE booking_night_claims SET stay_date='2031-01-12' WHERE booking_id=? AND stay_date='2031-01-10'").bind(id).run(), /cannot change a confirmed/);
  await assert.rejects(db.prepare("UPDATE bookings SET id=id+100 WHERE id=?").bind(id).run(), /booking identifier cannot change/);
  assert.deepEqual(await snapshot(db), base);
  await insert(db, userId, roomId, "2031-01-14", "2031-01-16");
  await insert(db, userId, roomId, "2031-01-10", "2031-01-14", "cancelled");
  assertExactClaims(await snapshot(db));
  await db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").bind(id).run();
  assertExactClaims(await snapshot(db));
  await insert(db, userId, roomId, "2031-01-10", "2031-01-14");
  assertExactClaims(await snapshot(db));
  await db.prepare("DELETE FROM bookings").run();
  assert.deepEqual(await snapshot(db), { bookings: [], claims: [] });
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
});

test("0008 reconciles legacy missing nights without rewriting bookings or valid claims", async (t) => {
  const h = await createD1BookingHarness({ legacySchema: true });
  t.after(() => h.dispose());
  const { db, userId, roomId } = h;
  const a = await insert(db, userId, roomId, "2031-01-10", "2031-01-14");
  await insert(db, userId, roomId, "2031-01-14", "2031-01-16");
  await insert(db, userId, roomId, "2031-01-10", "2031-01-14", "cancelled");
  await db.prepare("INSERT INTO booking_night_claims(room_id,stay_date,booking_id) VALUES (?,?,?)").bind(roomId,"2031-01-11",a.meta.last_row_id).run();
  const before = await snapshot(db);
  await applyMigration(db, migration);
  const after = await snapshot(db);
  assert.deepEqual(after.bookings, before.bookings);
  assert.ok(after.claims.some((row) => row.booking_id === a.meta.last_row_id && row.stay_date === "2031-01-11"));
  assert.equal(after.claims.length, 6);
  assertExactClaims(after);
  await applyMigration(db, migration);
  assert.deepEqual(await snapshot(db), after);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE version='0008_enforce_complete_room_night_claims'").first()).n,1);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
});

test("0008 rejects legacy overlap atomically; no cancellation, deletion or false ledger success", async (t) => {
  const h = await createD1BookingHarness({ legacySchema: true });
  t.after(() => h.dispose());
  const { db, userId, roomId } = h;
  await insert(db, userId, roomId, "2031-01-10", "2031-01-14");
  await insert(db, userId, roomId, "2031-01-12", "2031-01-16");
  const before = await snapshot(db);
  await assert.rejects(applyMigration(db, migration), /CHECK constraint failed/);
  assert.deepEqual(await snapshot(db), before);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE version='0008_enforce_complete_room_night_claims'").first()).n,0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('_migration_0008_guard','trg_bookings_claim_all_nights')").first()).n,0);
});
