import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import test from "node:test";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import mysql from "mysql2/promise";
import { build } from "esbuild";
import { GET as verifyLocal } from "../../research/v4/local-verify.mjs";

// No default port, host from env, .env, real account, or shared DB fallback.
const port = Number(process.env.NAWASENA_NATIVE_MYSQL_PORT);
const password = process.env.NAWASENA_NATIVE_MYSQL_PASSWORD;
const uuid = process.env.NAWASENA_NATIVE_MYSQL_UUID;
const publicKeyPem = process.env.NAWASENA_NATIVE_MYSQL_PUBLIC_KEY;
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, "Run only through the disposable container launcher");
assert.match(password ?? "", /^[0-9a-f]{64}$/);
assert.match(uuid ?? "", /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
// The key is obtained out of band from the exact disposable container, never over TCP.
assert.match(publicKeyPem ?? "", /^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\s*$/);
const publicKey = createPublicKey(publicKeyPem);
assert.equal(publicKey.asymmetricKeyType, "rsa");
const serverPublicKey = publicKey.export({ type: "spki", format: "pem" });
const dbName = "hotel_booking_research_v4";
const bundle = await build({
  entryPoints: [resolve(import.meta.dirname, "../../research/v4/local-api.mjs")], bundle: true,
  platform: "node", format: "esm", target: "node22", write: false,
});
const { createResearchApi } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const origin = "http://127.0.0.1:3100";
const input = (room, user = 1, start = "2031-01-10", end = "2031-01-14") =>
  ({ room_id: room, user_id: user, check_in: start, check_out: end });
const book = (api, mode, payload) => api(new Request(origin + "/api/booking?mode=" + mode, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
})).then(async (response) => ({ status: response.status, body: await response.json(), payload }));
const ordinal = (date) => Date.parse(date + "T00:00:00Z") / 86400000;
function overlapPairs(rows) {
  let pairs = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i], b = rows[j];
      if (a.room_id === b.room_id && a.status === "confirmed" && b.status === "confirmed"
          && Math.max(ordinal(a.check_in), ordinal(b.check_in)) < Math.min(ordinal(a.check_out), ordinal(b.check_out))) pairs++;
    }
  }
  return pairs;
}

test("native InnoDB booking admission and room-lock contention", { timeout: 180000 }, async (t) => {
  const pool = mysql.createPool({ host: "127.0.0.1", port, user: "native_test", password,
    database: dbName, serverPublicKey, allowPublicKeyRetrieval: false,
    connectionLimit: 20, waitForConnections: true, dateStrings: true, timezone: "Z" });
  t.after(() => pool.end());
  // Verify identity before writing any fixture rows. Wrong server/schema,
  // nonempty data or a different engine fails, never skips.
  const [[identity]] = await pool.query("SELECT DATABASE() AS name, @@server_uuid AS uuid, VERSION() AS version, @@version_comment AS flavor, @@session.transaction_isolation AS default_isolation, @@session.autocommit AS autocommit");
  assert.equal(identity.name, dbName);
  assert.equal(identity.uuid.toLowerCase(), uuid.toLowerCase());
  assert.match(identity.version, /^8\./);
  assert.match(identity.flavor, /MySQL/i);
  assert.equal(Number(identity.autocommit), 1);
  const [tables] = await pool.query("SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME");
  assert.deepEqual(tables.map((row) => [row.name, row.engine]), [["bookings", "InnoDB"], ["rooms", "InnoDB"], ["users", "InnoDB"]]);
  for (const table of ["bookings", "rooms", "users"]) {
    const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM " + table);
    assert.equal(Number(row.n), 0, "Fixture database must initially be empty");
  }
  t.diagnostic("MySQL " + identity.version + " / " + identity.flavor + "; InnoDB; default " + identity.default_isolation + "; API READ-COMMITTED");
  await pool.execute("INSERT INTO users (id,name,email) VALUES (1,'Test A','a@example.test'),(2,'Test B','b@example.test')");
  for (let room = 1; room <= 20; room++) {
    await pool.execute("INSERT INTO rooms (id,name,type,capacity,status) VALUES (?,?, 'standard',2,'available')", [room, "Native room " + room]);
  }
  const verify = async () => { throw new Error("Native booking test does not use verify route"); };
  const api = createResearchApi({ pool, verify });
  const rows = async (room) => {
    const [result] = await pool.execute("SELECT id,user_id,room_id,check_in,check_out,status FROM bookings WHERE room_id=? ORDER BY id", [room]);
    return result;
  };
  const insert = async (connection, payload) => {
    const [res] = await connection.execute("INSERT INTO bookings (user_id,room_id,check_in,check_out,status) VALUES (?,?,?,?,'confirmed')",
      [payload.user_id,payload.room_id,payload.check_in,payload.check_out]);
    return res.insertId;
  };
  const accepted = (result, state) => {
    assert.equal(result.status, 201);
    assert.equal(result.body.success, true);
    const matched = state.filter((row) => row.id === result.body.booking_id);
    assert.equal(matched.length, 1, "Every HTTP 201 identifies one persisted row");
    const { id, ...persisted } = matched[0];
    assert.equal(id, result.body.booking_id);
    assert.deepEqual(persisted, { ...result.payload, status: "confirmed" });
  };
  const conflict = (result) => {
    assert.equal(result.status, 409);
    assert.equal(result.body.code, "BOOKING_CONFLICT");
    assert.equal(result.body.success, false);
    assert.equal(Object.hasOwn(result.body, "booking_id"), false);
  };
  const hotspot = (room, count, mode = "s2", target = api) =>
    Promise.all(Array.from({ length: count }, (_, i) => book(target, mode, input(room, 1 + i % 2))));

  await t.test("empty hotspots N=1/10/50/100/200: exactly one winner and no hidden writes", async (st) => {
    for (const [i, count] of [1, 10, 50, 100, 200].entries()) {
      const room = i + 1;
      const results = await hotspot(room, count);
      const winners = results.filter((r) => r.status === 201);
      const state = await rows(room);
      assert.equal(winners.length, 1);
      assert.equal(state.length, 1);
      accepted(winners[0], state);
      for (const result of results.filter((r) => r.status !== 201)) conflict(result);
      assert.equal(overlapPairs(state), 0);
      st.diagnostic("N=" + count + ": 1 accepted, " + (count - 1) + " conflict, 1 confirmed row");
    }
  });

  await t.test("occupied hotspot and boundary admission; rejection preserves baseline", async () => {
    const initial = await book(api, "s2", input(6));
    const before = await rows(6);
    accepted(initial, before);
    for (const result of await hotspot(6, 10)) conflict(result);
    for (const payload of [input(6, 2, "2031-01-08", "2031-01-11"), input(6, 2, "2031-01-13", "2031-01-16"),
      input(6, 2, "2031-01-11", "2031-01-13"), input(6, 2, "2031-01-08", "2031-01-16")]) {
      conflict(await book(api, "s2", payload));
    }
    assert.deepEqual(await rows(6), before);
    const inputs = [input(6, 2, "2031-01-08", "2031-01-10"), input(6, 2, "2031-01-14", "2031-01-16"), input(7)];
    const results = await Promise.all(inputs.map((payload) => book(api, "s2", payload)));
    const state = [...await rows(6), ...await rows(7)];
    assert.equal(state.length, 4);
    for (const result of results) accepted(result, state);
    assert.equal(overlapPairs(state), 0);
    const invalid = await book(api, "s2", input(8, 1, "2031-01-10", "2031-01-10"));
    assert.equal(invalid.status, 400);
    assert.deepEqual(await rows(8), []);
  });

  // Observe native engine wait, not a guessed wall-clock delay.
  async function observeWait(holderId) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const [waits] = await pool.execute(
        "SELECT rq.PROCESSLIST_ID AS requester, bl.PROCESSLIST_ID AS blocker " +
        "FROM performance_schema.data_lock_waits w " +
        "JOIN performance_schema.data_locks l ON l.ENGINE=w.ENGINE AND l.ENGINE_LOCK_ID=w.REQUESTING_ENGINE_LOCK_ID " +
        "JOIN performance_schema.threads rq ON rq.THREAD_ID=w.REQUESTING_THREAD_ID " +
        "JOIN performance_schema.threads bl ON bl.THREAD_ID=w.BLOCKING_THREAD_ID " +
        "WHERE l.OBJECT_SCHEMA=DATABASE() AND l.OBJECT_NAME='rooms' AND l.INDEX_NAME='PRIMARY' " +
        "AND l.LOCK_STATUS='WAITING' AND bl.PROCESSLIST_ID=?",
        [holderId]);
      if (waits.length) {
        assert.ok(waits.some((w) => Number(w.requester) > 0 && Number(w.requester) !== holderId));
        return;
      }
      await sleep(25);
    }
    assert.fail("No InnoDB waiting room-primary-key lock observed before deadline");
  }

  for (const [room, decision] of [[9, "commit"], [10, "rollback"]]) {
    await t.test("native lock wait then holder " + decision, async (st) => {
      const holder = await pool.getConnection();
      let pending, holderOpen = false;
      try {
        await holder.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
        const [[session]] = await holder.query("SELECT CONNECTION_ID() AS id");
        await holder.beginTransaction();
        holderOpen = true;
        await holder.execute("SELECT id FROM rooms WHERE id=? FOR UPDATE", [room]);
        const held = input(room, 1);
        const heldId = await insert(holder, held);
        pending = book(api, "s2", input(room, 2));
        await observeWait(Number(session.id));
        st.diagnostic("Observed InnoDB data_lock_waits edge on rooms PRIMARY before " + decision);
        if (decision === "commit") await holder.commit();
        else await holder.rollback();
        holderOpen = false;
        const result = await pending;
        const state = await rows(room);
        assert.equal(state.length, 1);
        if (decision === "commit") {
          conflict(result);
          accepted({ status: 201, body: { success: true, booking_id: heldId }, payload: held }, state);
        } else {
          accepted(result, state);
          assert.notEqual(state[0].id, heldId, "Rolled-back row must not persist");
        }
        assert.equal(overlapPairs(state), 0);
      } finally {
        try { if (holderOpen) await holder.rollback(); }
        finally { holder.release(); }
        if (pending) await pending;
      }
    });
  }

  await t.test("cancelled interval, duration and references preserve eligibility rules", async () => {
    await pool.execute("INSERT INTO bookings (user_id,room_id,check_in,check_out,status) VALUES (1,13,'2031-01-10','2031-01-14','cancelled')");
    const admitted = await book(api, "s2", input(13, 2));
    const cancelledState = await rows(13);
    assert.equal(cancelledState.length, 2);
    assert.equal(cancelledState[0].status, "cancelled");
    accepted(admitted, cancelledState);
    assert.equal(overlapPairs(cancelledState), 0);
    const tooLong = await book(api, "s2", input(14, 1, "2031-01-01", "2032-01-02"));
    assert.equal(tooLong.status, 400);
    assert.deepEqual(await rows(14), []);
    const maxStay = await book(api, "s2", input(14, 1, "2031-01-01", "2032-01-01"));
    const maxState = await rows(14);
    assert.equal(maxState.length, 1);
    accepted(maxStay, maxState);
    const badUser = await book(api, "s2", input(15, 999));
    assert.equal(badUser.status, 400);
    assert.equal(badUser.body.code, "USER_NOT_FOUND");
    const badRoom = await book(api, "s2", input(999));
    assert.equal(badRoom.status, 400);
    assert.equal(badRoom.body.code, "ROOM_NOT_FOUND");
    await pool.execute("UPDATE rooms SET status='maintenance' WHERE id=15");
    const unavailable = await book(api, "s2", input(15));
    assert.equal(unavailable.status, 409);
    assert.equal(unavailable.body.code, "ROOM_UNAVAILABLE");
    assert.deepEqual(await rows(15), []);
  });

  await t.test("S1 sequential control and S0 verifier distinguish overlap from integrity", async (st) => {
    const initial = await book(api, "s1", input(16));
    const baseline = await rows(16);
    accepted(initial, baseline);
    conflict(await book(api, "s1", input(16, 2)));
    assert.deepEqual(await rows(16), baseline);
    assert.equal(overlapPairs(baseline), 0);

    const first = await book(api, "s0", input(17));
    const second = await book(api, "s0", input(17, 2));
    const state = await rows(17);
    assert.equal(state.length, 2);
    accepted(first, state);
    accepted(second, state);
    assert.equal(overlapPairs(state), 1);

    const settings = { NAWASENA_RESEARCH_MODE: "true", NAWASENA_ALLOW_REMOTE_RESEARCH: "false",
      DB_NAME: dbName, DB_HOST: "127.0.0.1" };
    const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
    st.after(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    });
    Object.assign(process.env, settings);
    const request = (accepted) => new Request(origin + "/api/verify?accepted=" + accepted);
    const response = await verifyLocal(request(2), pool);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.conflict_pairs, 1);
    assert.equal(result.problem_booking_count, 2);
    assert.equal(result.double_booking_denominator, 2);
    assert.equal(result.double_booking_rate_percent, 100);
    assert.equal(result.invalid_booking_count, 0);
    assert.equal(result.consistency_percent, 100);
    assert.equal((await verifyLocal(request(-1), pool)).status, 400);
  });

  await t.test("S0 and deterministic S1 controls retain overlap instead of false safety", async () => {
    const direct = await hotspot(11, 10, "s0");
    const state0 = await rows(11);
    assert.equal(state0.length, 10);
    for (const result of direct) accepted(result, state0);
    assert.equal(new Set(direct.map((r) => r.body.booking_id)).size, 10);
    assert.equal(overlapPairs(state0), 45);
    for (const [room, count] of [[12, 10], [18, 20]]) {
      let arrived = 0, release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const racyApi = createResearchApi({ pool, verify, raceDelay: 50, wait: async () => {
        if (++arrived === count) release();
        const timeout = AbortSignal.timeout(10000);
        await Promise.race([barrier, new Promise((_, reject) => {
          timeout.addEventListener("abort", () => reject(new Error("Both S1 reads did not reach the barrier")), { once: true });
        })]);
      } });
      const racy = await hotspot(room, count, "s1", racyApi);
      const state1 = await rows(room);
      assert.equal(arrived, count);
      assert.equal(state1.length, count);
      for (const result of racy) accepted(result, state1);
      assert.equal(new Set(racy.map((r) => r.body.booking_id)).size, count);
      assert.equal(overlapPairs(state1), count * (count - 1) / 2);
    }
  });
  const [all] = await pool.query("SELECT id,user_id,room_id,check_in,check_out,status FROM bookings ORDER BY id");
  assert.equal(all.length, 57, "No unexpected row outside the per-case fixtures");
  assert.equal(overlapPairs(all.filter((row) => ![11, 12, 17, 18].includes(row.room_id))), 0);
  assert.equal(overlapPairs(all.filter((row) => [11, 12].includes(row.room_id))), 90);
  assert.equal(overlapPairs(all), 281, "Only the intentional S0/S1 controls overlap");
  const [[integrity]] = await pool.query("SELECT COUNT(*) AS n FROM bookings b LEFT JOIN users u ON u.id=b.user_id LEFT JOIN rooms r ON r.id=b.room_id WHERE b.check_out<=b.check_in OR u.id IS NULL OR r.id IS NULL");
  assert.equal(Number(integrity.n), 0, "Intentional S0/S1 overlap must not corrupt referential or date integrity");
});
