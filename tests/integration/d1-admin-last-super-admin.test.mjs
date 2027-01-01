import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("concurrent removal of the last active super_admin rolls back on real local D1", { timeout: 30000 }, async (t) => {
  const harness = await createD1BookingHarness({ includeAdminAccess: true });
  t.after(() => {
    delete globalThis.__NAWASENA_TEST_D1;
    delete globalThis.__NAWASENA_TEST_ADMIN;
    return harness.dispose();
  });
  const { db, userId, adminAccessPost } = harness;
  globalThis.__NAWASENA_TEST_D1 = db;
  globalThis.__NAWASENA_TEST_ADMIN = { id: userId, permissions: ["users.update", "users.manage_roles"] };
  const request = (action, id) => adminAccessPost(new Request("https://nawasena.test/api/admin/access", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, user_id: id, user_ids: [id], status: "disabled", role_code: "super_admin" }),
  }));
  const role = await db.prepare("INSERT INTO roles (code, name) VALUES ('super_admin', 'Super Administrator') RETURNING id").first();
  const ids = [];
  for (const name of ["a", "b"]) {
    const user = await db.prepare("INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active') RETURNING id")
      .bind(name, `guard-${name}@nawasena.com`, "local-fixture-hash").first();
    ids.push(user.id);
  }
  const [a, b] = ids;
  const active = async () => (await db.prepare(`SELECT u.id FROM users u
    JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
    WHERE u.status = 'active' AND r.status = 'active' AND r.code = 'super_admin'
      AND u.password_hash IS NOT NULL AND lower(u.email) LIKE '%@nawasena.com' ORDER BY u.id`).all()).results.map((row) => row.id);
  const countAudits = async () => (await db.prepare("SELECT COUNT(*) AS n FROM audit_logs").first()).n;
  const restore = async () => {
    await db.prepare("UPDATE users SET status = 'active' WHERE id IN (?, ?)").bind(a, b).run();
    for (const id of ids) {
      await db.prepare("INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)").bind(id, role.id).run();
      await db.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(id).run();
      await db.prepare("INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, '2099-01-01 00:00:00')")
        .bind(id, id.toString(16).padStart(64, "0")).run();
    }
  };
  const hasRole = async (id) => Boolean(await db.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = ?").bind(id, role.id).first());
  const hasSession = async (id) => Boolean(await db.prepare("SELECT 1 FROM user_sessions WHERE user_id = ?").bind(id).first());
  const status = async (id) => (await db.prepare("SELECT status FROM users WHERE id = ?").bind(id).first()).status;

  // Force both requests to finish the preliminary reads before either batch.
  // The wrapper only controls scheduling; every SQL statement runs on real D1.
  const race = async (left, right) => {
    let arrived = 0;
    let release;
    const barrier = new Promise((resolve) => { release = resolve; });
    const timer = setTimeout(release, 5000);
    let tail = Promise.resolve();
    globalThis.__NAWASENA_TEST_D1 = {
      prepare: db.prepare.bind(db),
      batch: async (statements) => {
        arrived++;
        if (arrived === 2) release();
        await barrier;
        const result = tail.then(() => db.batch(statements));
        tail = result.catch(() => undefined);
        return result;
      },
    };
    try {
      const responses = await Promise.all([request(left, a), request(right, b)]);
      assert.equal(arrived, 2, "both requests must reach the batch with stale preliminary counts");
      return responses;
    } finally {
      clearTimeout(timer);
      globalThis.__NAWASENA_TEST_D1 = db;
    }
  };

  for (const [left, right] of [
    ["bulk_status", "bulk_status"], ["set_status", "set_status"],
    ["revoke", "revoke"], ["set_status", "revoke"],
    ["revoke", "bulk_status"],
  ]) {
    await restore();
    assert.deepEqual(await active(), ids);
    const before = await countAudits();
    const responses = await race(left, right);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409], `${left}/${right}`);
    const loser = ids[responses.findIndex((r) => r.status === 409)];
    const winner = ids.find((id) => id !== loser);
    const winningAction = winner === a ? left : right;
    assert.equal((await responses[ids.indexOf(loser)].json()).success, false);
    assert.deepEqual(await active(), [loser]);
    assert.equal(await status(loser), "active");
    assert.equal(await hasRole(loser), true);
    assert.equal(await hasSession(loser), true);
    assert.equal(await countAudits(), before + 1);
    if (winningAction === "revoke") {
      assert.equal(await hasRole(winner), false);
      assert.equal(await status(winner), "active");
    } else {
      assert.equal(await status(winner), "disabled");
      assert.equal(await hasSession(winner), false);
    }
    const auditBefore = await countAudits();
    for (const action of ["bulk_status", "set_status", "revoke"]) {
      assert.equal((await request(action, loser)).status, 409);
    }
    assert.deepEqual(await active(), [loser]);
    assert.equal(await hasSession(loser), true);
    assert.equal(await countAudits(), auditBefore);
  }

  // Preserve the documented maximum of 100 IDs without exceeding D1 bindings.
  await restore();
  const fixtureRole = await db.prepare("INSERT INTO roles (code, name) VALUES ('front_desk', 'Front Desk') RETURNING id").first();
  const inserted = await db.batch(Array.from({ length: 100 }, (_, i) => db.prepare(
    "INSERT INTO users (name, email, password_hash, status) VALUES (?, ?, ?, 'active')",
  ).bind("Bulk fixture", `bulk-${i}@nawasena.com`, "local-fixture-hash")));
  const bulkIds = inserted.map((result) => result.meta.last_row_id);
  await db.batch(bulkIds.map((id) => db.prepare("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)").bind(id, fixtureRole.id)));
  const bulk = (action, role_code) => adminAccessPost(new Request("https://nawasena.test/api/admin/access", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, user_ids: bulkIds, role_code, status: "disabled" }),
  }));
  assert.equal((await bulk("revoke", "front_desk")).status, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role_id = ?").bind(fixtureRole.id).first()).n, 0);
  assert.equal((await bulk("bulk_status", "front_desk")).status, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'disabled' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(bulkIds)).first()).n, 100);
  assert.deepEqual(await active(), ids);
});
