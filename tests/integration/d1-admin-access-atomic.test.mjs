import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";
import { verifyPassword } from "../../lib/admin-auth-crypto.mjs";

test("create_user commits account, active role and audit atomically on local D1", async (t) => {
  const harness = await createD1BookingHarness({ includeAdminAccess: true });
  t.after(() => {
    delete globalThis.__NAWASENA_TEST_D1;
    delete globalThis.__NAWASENA_TEST_ADMIN;
    return harness.dispose();
  });
  const { db, userId, adminAccessPost } = harness;
  globalThis.__NAWASENA_TEST_D1 = db;
  const actor = { id: userId, permissions: ["users.create", "users.manage_roles"] };
  const password = "Synthetic local fixture 49!";
  const create = (email, roleCode = "front_desk") => adminAccessPost(new Request(
    "https://nawasena.test/api/admin/access", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create_user", name: "New Internal", email, password, role_code: roleCode }),
    },
  ));
  const counts = async () => ({
    users: (await db.prepare("SELECT COUNT(*) AS n FROM users").first()).n,
    roles: (await db.prepare("SELECT COUNT(*) AS n FROM user_roles").first()).n,
    audits: (await db.prepare("SELECT COUNT(*) AS n FROM audit_logs").first()).n,
  });
  await db.prepare("INSERT INTO roles (code, name, status) VALUES ('front_desk', 'Front Desk', 'active')").run();
  await db.prepare("INSERT INTO roles (code, name, status) VALUES ('super_admin', 'Super Admin', 'active')").run();
  await db.prepare("INSERT INTO roles (code, name, status) VALUES ('disabled_role', 'Disabled', 'disabled')").run();
  const before = await counts();

  globalThis.__NAWASENA_TEST_ADMIN = null;
  assert.equal((await create("unauth@nawasena.com")).status, 401);
  globalThis.__NAWASENA_TEST_ADMIN = { ...actor, permissions: [] };
  assert.equal((await create("denied@nawasena.com")).status, 403);
  globalThis.__NAWASENA_TEST_ADMIN = { ...actor, permissions: ["users.create"] };
  assert.equal((await create("privileged@nawasena.com", "super_admin")).status, 403);
  globalThis.__NAWASENA_TEST_ADMIN = actor;
  assert.equal((await create("disabled@nawasena.com", "disabled_role")).status, 404);
  assert.deepEqual(await counts(), before);

  const email = "created@nawasena.com";
  const response = await create(email);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.success, true);
  const user = await db.prepare("SELECT id, password_hash, status FROM users WHERE email = ?").bind(email).first();
  assert.equal(payload.user_id, user.id);
  assert.equal(user.status, "active");
  assert.ok(verifyPassword(password, user.password_hash));
  const role = await db.prepare("SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?").bind(user.id).first();
  assert.equal(role.code, "front_desk");
  const audit = await db.prepare("SELECT actor_user_id, action_code, entity_type, entity_id, metadata FROM audit_logs WHERE entity_id = ?")
    .bind(String(user.id)).first();
  assert.deepEqual(audit, {
    actor_user_id: userId, action_code: "user.created", entity_type: "user",
    entity_id: String(user.id), metadata: JSON.stringify({ email, role_code: "front_desk" }),
  });
  const after = { users: before.users + 1, roles: before.roles + 1, audits: before.audits + 1 };
  assert.deepEqual(await counts(), after);
  assert.equal((await create(email.toUpperCase())).status, 409);
  assert.deepEqual(await counts(), after);

  // Fail each subsequent write at the database itself, not in a mocked batch.
  for (const table of ["user_roles", "audit_logs"]) {
    await db.prepare(`CREATE TRIGGER inject_create_failure BEFORE INSERT ON ${table}
      BEGIN SELECT RAISE(ABORT, 'synthetic create_user failure'); END`).run();
    try {
      const failedEmail = `failed-${table}@nawasena.com`;
      const failure = await create(failedEmail);
      assert.equal(failure.status, 500);
      assert.equal((await failure.json()).success, false);
      assert.equal(await db.prepare("SELECT id FROM users WHERE email = ?").bind(failedEmail).first(), null);
      assert.deepEqual(await counts(), after);
    } finally {
      await db.prepare("DROP TRIGGER inject_create_failure").run();
    }
  }

  // Simulate a role becoming disabled after the route's preliminary lookup.
  await db.prepare(`CREATE TRIGGER disable_role_during_create AFTER INSERT ON users
    BEGIN UPDATE roles SET status = 'disabled' WHERE code = 'front_desk'; END`).run();
  try {
    assert.equal((await create("role-race@nawasena.com")).status, 500);
    assert.deepEqual(await counts(), after);
    assert.equal((await db.prepare("SELECT status FROM roles WHERE code = 'front_desk'").first()).status, "active");
  } finally {
    await db.prepare("DROP TRIGGER disable_role_during_create").run();
  }
  const concurrent = await Promise.all([create("contested@nawasena.com"), create("contested@nawasena.com")]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual(await counts(), { users: after.users + 1, roles: after.roles + 1, audits: after.audits + 1 });
});
