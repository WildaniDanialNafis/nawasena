import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "../..");
const bundle = await build({
  entryPoints: [resolve(root, "research/v4/local-api.mjs")], bundle: true,
  platform: "node", format: "esm", target: "node22", write: false, metafile: true,
});
assert.ok(Object.keys(bundle.metafile.inputs).every((path) => !/mysql2|lib\/db\.ts|db-config\.mjs/.test(path)));
const { createResearchApi } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));

const origin = "http://127.0.0.1:3100";
const input = { room_id: 1, user_id: 2, check_in: "2031-01-01", check_out: "2031-01-02" };
const uuid = "12345678-1234-1234-1234-123456789abc";
const identity = createHash("sha256").update("hotel_booking_research_v4").update("\0").update(uuid).digest("hex");
const room = { id: 1, name: "Research room", type: "standard", capacity: 2, status: "available" };

function harness({ conflict = false, failInsert = false, failRollback = false, failBegin = false, failCommit = false, dbName = "hotel_booking_research_v4", isolation = "READ-COMMITTED", autocommit = 1 } = {}) {
  const events = [];
  const params = [];
  const connection = {
    async query(sql) {
      assert.equal(sql, "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
      events.push("set-isolation");
    },
    async execute(sql, args) {
      params.push([sql, args]);
      if (sql === "SELECT @@session.transaction_isolation AS isolation_level, @@session.autocommit AS autocommit") {
        events.push("verify-session");
        return [[{ isolation_level: isolation, autocommit }]];
      }
      if (sql.startsWith("SELECT id FROM users")) { events.push("user"); return [[{ id: 2 }]]; }
      if (sql.startsWith("SELECT id, status FROM rooms")) {
        events.push(sql.endsWith("FOR UPDATE") ? "lock-room" : "room");
        return [[room]];
      }
      if (sql.startsWith("SELECT id FROM bookings")) { events.push(sql.endsWith("FOR UPDATE") ? "current-conflict" : "conflict"); return [conflict ? [{ id: 4 }] : []]; }
      if (sql.startsWith("INSERT INTO bookings")) {
        events.push("insert");
        if (failInsert) throw new Error("fixture insert error");
        return [{ insertId: 7 }];
      }
      throw new Error("Unexpected SQL in fixture");
    },
    async beginTransaction() { events.push("begin"); if (failBegin) throw new Error("begin failure"); },
    async commit() { events.push("commit"); if (failCommit) throw new Error("commit failure"); },
    async rollback() { events.push("rollback"); if (failRollback) throw new Error("rollback failure"); },
    destroy() { events.push("destroy"); },
    release() { events.push("release"); },
  };
  const pool = {
    async getConnection() { events.push("acquire"); return connection; },
    async execute(sql, args) {
      params.push([sql, args]);
      if (sql === "SELECT DATABASE() AS name, @@server_uuid AS server_uuid") {
        events.push("identity");
        return [[{ name: dbName, server_uuid: uuid }]];
      }
      if (sql.includes("NOT EXISTS")) { events.push("availability"); return [[room]]; }
      if (sql.startsWith("SELECT id, name, type")) { events.push("rooms"); return [[room]]; }
      throw new Error("Unexpected pool query");
    },
  };
  const dispatch = createResearchApi({
    pool, raceDelay: 50, wait: async (ms) => { events.push("delay:" + ms); },
    verify: async (_request, actualPool) => {
      assert.equal(actualPool, pool);
      events.push("verify");
      return Response.json({ success: true });
    },
  });
  return { dispatch, events, params };
}

function book(mode, body = input, headers = { "Content-Type": "application/json" }) {
  return new Request(origin + "/api/booking?mode=" + mode, { method: "POST", headers, body: JSON.stringify(body) });
}

test("Research S0, S1 and S2 preserve MySQL strategy ordering and input parameters", async () => {
  for (const [mode, expected] of [
    ["s0", ["acquire", "set-isolation", "verify-session", "user", "room", "insert", "release"]],
    ["s1", ["acquire", "set-isolation", "verify-session", "user", "room", "conflict", "delay:50", "insert", "release"]],
    ["s2", ["acquire", "set-isolation", "verify-session", "user", "begin", "lock-room", "current-conflict", "insert", "commit", "release"]],
  ]) {
    const h = harness();
    const response = await h.dispatch(book(mode));
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { success: true, mode, booking_id: 7, message: "Pemesanan berhasil" });
    assert.deepEqual(h.events, expected);
    assert.deepEqual(h.params.find(([sql]) => sql.startsWith("INSERT"))[1], [2, 1, input.check_in, input.check_out]);
    if (mode !== "s0") {
      const [sql, params] = h.params.find(([sql]) => sql.startsWith("SELECT id FROM bookings"));
      assert.deepEqual(params, [1, input.check_out, input.check_in]);
      assert.equal(sql.endsWith("FOR UPDATE"), mode === "s2");
    }
  }
});

test("Research S2 conflict and failure roll back; an unusable connection is destroyed", async () => {
  const h = harness({ conflict: true });
  assert.equal((await h.dispatch(book("s2"))).status, 409);
  assert.deepEqual(h.events, ["acquire", "set-isolation", "verify-session", "user", "begin", "lock-room", "current-conflict", "rollback", "release"]);
  const s1 = harness({ conflict: true });
  assert.equal((await s1.dispatch(book("s1"))).status, 409);
  assert.deepEqual(s1.events, ["acquire", "set-isolation", "verify-session", "user", "room", "conflict", "release"]);
  const failed = harness({ failInsert: true });
  assert.equal((await failed.dispatch(book("s2"))).status, 500);
  assert.deepEqual(failed.events, ["acquire", "set-isolation", "verify-session", "user", "begin", "lock-room", "current-conflict", "insert", "rollback", "release"]);
  const broken = harness({ failInsert: true, failRollback: true });
  assert.equal((await broken.dispatch(book("s2"))).status, 500);
  assert.deepEqual(broken.events, ["acquire", "set-isolation", "verify-session", "user", "begin", "lock-room", "current-conflict", "insert", "rollback", "destroy"]);
});

test("Research health, rooms, availability and verifier use the same isolated pool", async () => {
  const h = harness();
  const health = await h.dispatch(new Request(origin + "/api/health"));
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.deepEqual(await health.json(), {
    success: true, status: "ready", service: "nawasena-stay", version: "4.0.1",
    database: "mysql", database_name: "hotel_booking_research_v4", database_identity: identity,
    booking_transaction_isolation: "READ-COMMITTED",
    node_env: process.env.NODE_ENV || "development",
  });
  assert.deepEqual(await (await h.dispatch(new Request(origin + "/api/rooms"))).json(), { success: true, rooms: [room] });
  const available = await h.dispatch(new Request(origin + "/api/availability?check_in=2031-01-01&check_out=2031-01-02"));
  assert.deepEqual(await available.json(), { success: true, check_in: input.check_in, check_out: input.check_out, rooms: [room] });
  assert.deepEqual(h.params[2][1], [input.check_out, input.check_in]);
  assert.equal((await h.dispatch(new Request(origin + "/api/verify"))).status, 200);
  assert.deepEqual(h.events, ["identity", "rooms", "availability", "verify"]);
  const wrong = harness({ dbName: "hotel_booking" });
  assert.equal((await wrong.dispatch(new Request(origin + "/api/health"))).status, 503);
  assert.deepEqual(wrong.events, ["identity"]);
});

test("Research routing rejects cross-origin, unsupported methods and invalid input before DB access", async () => {
  const h = harness();
  for (const [request, status] of [
    [new Request("https://nawasena.example/api/health"), 404],
    [new Request(origin + "/api/rooms", { headers: { "x-forwarded-for": "192.0.2.1" } }), 404],
    [book("s0", input, { "Content-Type": "application/json", Origin: "https://nawasena.example" }), 404],
    [new Request(origin + "/api/reset", { method: "POST" }), 404],
    [new Request(origin + "/api/booking"), 405],
    [book("other"), 400],
    [book("s2", { ...input, check_out: input.check_in }), 400],
    [book("s2", input, { "Content-Type": "text/plain" }), 415],
    [new Request(origin + "/api/availability?check_in=bad&check_out=2031-01-02"), 400],
  ]) assert.equal((await h.dispatch(request)).status, status);
  assert.deepEqual(h.events, []);
});

test("Research modes share the duration boundary without altering strategy execution", async () => {
  for (const mode of ["s0", "s1", "s2"]) {
    const h = harness();
    const response = await h.dispatch(book(mode, { ...input, check_out: "2032-01-02" }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "INVALID_INPUT");
    assert.deepEqual(h.events, []);
    assert.equal((await h.dispatch(book(mode, { ...input, check_out: "2032-01-01" }))).status, 201);
    assert.deepEqual(h.params.find(([sql]) => sql.startsWith("INSERT"))[1], [2, 1, input.check_in, "2032-01-01"]);
  }
  const h = harness();
  assert.equal((await h.dispatch(new Request(origin + "/api/availability?check_in=2031-01-01&check_out=2032-01-02"))).status, 400);
  assert.deepEqual(h.events, []);
  assert.equal((await h.dispatch(new Request(origin + "/api/availability?check_in=2031-01-01&check_out=2032-01-01"))).status, 200);
  assert.deepEqual(h.events, ["availability"]);
});

test("Research strategies fail closed before booking writes when session isolation or autocommit is wrong", async () => {
  for (const mode of ["s0", "s1", "s2"]) {
    for (const config of [{ isolation: "REPEATABLE-READ" }, { autocommit: 0 }]) {
      const h = harness(config);
      const response = await h.dispatch(book(mode));
      assert.equal(response.status, 500);
      assert.equal((await response.json()).code, "DATABASE_ERROR");
      assert.deepEqual(h.events, ["acquire", "set-isolation", "verify-session", "destroy"]);
    }
  }
});

test("Research S2 does not report success on ambiguous begin or commit failures", async () => {
  const begin = harness({ failBegin: true });
  const response1 = await begin.dispatch(book("s2"));
  assert.equal(response1.status, 500);
  assert.deepEqual(begin.events, ["acquire", "set-isolation", "verify-session", "user", "begin", "rollback", "release"]);
  const commit = harness({ failCommit: true });
  const response2 = await commit.dispatch(book("s2"));
  assert.equal(response2.status, 500);
  assert.equal((await response2.json()).code, "DATABASE_ERROR");
  assert.deepEqual(commit.events, ["acquire", "set-isolation", "verify-session", "user", "begin", "lock-room", "current-conflict", "insert", "commit", "rollback", "release"]);
});
