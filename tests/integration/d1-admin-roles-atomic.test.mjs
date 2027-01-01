import test from "node:test";
import assert from "node:assert/strict";
import { createD1BookingHarness } from "./d1-booking-test-worker.mjs";

test("role creation commits role, active permissions and audit atomically on local D1", async (t) => {
  const harness = await createD1BookingHarness({ includeAdminRoles: true });
  t.after(() => {
    delete globalThis.__NAWASENA_TEST_D1;
    delete globalThis.__NAWASENA_TEST_ADMIN;
    return harness.dispose();
  });
  const { db, userId, adminRolesPost } = harness;
  globalThis.__NAWASENA_TEST_D1 = db;
  const admin = { id: userId, permissions: ["roles.manage", "permissions.manage"] };
  const create = (code, permissions = ["fixture.view", "fixture.update"]) => adminRolesPost(new Request(
    "https://nawasena.test/api/admin/roles", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create", code, name: "Fixture role", description: "Local fixture", permission_codes: permissions }),
    },
  ));
  const counts = async () => ({
    roles: (await db.prepare("SELECT COUNT(*) AS n FROM roles").first()).n,
    permissions: (await db.prepare("SELECT COUNT(*) AS n FROM role_permissions").first()).n,
    audits: (await db.prepare("SELECT COUNT(*) AS n FROM audit_logs").first()).n,
  });
  await db.prepare("INSERT INTO permissions (code, name) VALUES ('fixture.view', 'View'), ('fixture.update', 'Update')").run();
  await db.prepare("INSERT INTO permissions (code, name, status) VALUES ('fixture.disabled', 'Disabled', 'disabled')").run();
  const before = await counts();

  globalThis.__NAWASENA_TEST_ADMIN = null;
  assert.equal((await create("unauth")).status, 401);
  globalThis.__NAWASENA_TEST_ADMIN = { ...admin, permissions: [] };
  assert.equal((await create("forbidden", [])).status, 403);
  globalThis.__NAWASENA_TEST_ADMIN = { ...admin, permissions: ["roles.manage"] };
  assert.equal((await create("permission_denied")).status, 403);
  globalThis.__NAWASENA_TEST_ADMIN = admin;
  assert.equal((await create("super_admin", [])).status, 400);
  assert.equal((await create("permission_missing", ["fixture.missing"])).status, 400);
  assert.equal((await create("permission_disabled", ["fixture.disabled"])).status, 400);
  assert.deepEqual(await counts(), before);

  const response = await create("fixture_role", ["fixture.view", "fixture.update", "fixture.view"]);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.success, true);
  const role = await db.prepare("SELECT id, status, name, description FROM roles WHERE code = 'fixture_role'").first();
  assert.equal(payload.role_id, role.id);
  assert.deepEqual(role, { id: role.id, status: "active", name: "Fixture role", description: "Local fixture" });
  const links = await db.prepare("SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? ORDER BY p.code").bind(role.id).all();
  assert.deepEqual(links.results, [{ code: "fixture.update" }, { code: "fixture.view" }]);
  const audit = await db.prepare("SELECT actor_user_id, action_code, entity_type, entity_id, metadata FROM audit_logs WHERE entity_type = 'role' AND entity_id = ?")
    .bind(String(role.id)).first();
  assert.deepEqual(audit, {
    actor_user_id: userId, action_code: "role.created", entity_type: "role",
    entity_id: String(role.id), metadata: JSON.stringify({ code: "fixture_role", permission_count: 2 }),
  });
  const after = { roles: before.roles + 1, permissions: before.permissions + 2, audits: before.audits + 1 };
  assert.deepEqual(await counts(), after);
  assert.equal((await create("fixture_role")).status, 409);
  assert.deepEqual(await counts(), after);

  // Fail the second permission insert, then the audit insert, at the real DB.
  await db.prepare(`CREATE TRIGGER inject_permission_failure BEFORE INSERT ON role_permissions
    WHEN NEW.permission_id = (SELECT id FROM permissions WHERE code = 'fixture.update')
    BEGIN SELECT RAISE(ABORT, 'synthetic permission failure'); END`).run();
  try {
    assert.equal((await create("failed_permission")).status, 500);
    assert.equal(await db.prepare("SELECT id FROM roles WHERE code = 'failed_permission'").first(), null);
    assert.deepEqual(await counts(), after);
  } finally {
    await db.prepare("DROP TRIGGER inject_permission_failure").run();
  }
  await db.prepare(`CREATE TRIGGER inject_role_audit_failure BEFORE INSERT ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END`).run();
  try {
    assert.equal((await create("failed_audit")).status, 500);
    assert.equal((await create("failed_empty_audit", [])).status, 500);
    assert.deepEqual(await counts(), after);
  } finally {
    await db.prepare("DROP TRIGGER inject_role_audit_failure").run();
  }
  await db.prepare(`CREATE TRIGGER disable_permission_during_create AFTER INSERT ON roles
    BEGIN UPDATE permissions SET status = 'disabled' WHERE code = 'fixture.update'; END`).run();
  try {
    assert.equal((await create("permission_race")).status, 500);
    assert.deepEqual(await counts(), after);
    assert.equal((await db.prepare("SELECT status FROM permissions WHERE code = 'fixture.update'").first()).status, "active");
  } finally {
    await db.prepare("DROP TRIGGER disable_permission_during_create").run();
  }
  const concurrent = await Promise.all([create("contested_role"), create("contested_role")]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 409]);
  globalThis.__NAWASENA_TEST_ADMIN = { ...admin, permissions: ["roles.manage"] };
  assert.equal((await create("empty_role", [])).status, 201);
  assert.deepEqual(await counts(), { roles: after.roles + 2, permissions: after.permissions + 2, audits: after.audits + 2 });
});
