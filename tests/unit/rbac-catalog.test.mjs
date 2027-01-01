import test from "node:test";
import assert from "node:assert/strict";
import { RBAC_PERMISSIONS, RBAC_ROLES, validateRbacCatalog } from "../../lib/rbac-catalog.mjs";

test("RBAC catalog has unique roles/permissions and only known permission assignments", () => {
  assert.equal(validateRbacCatalog(), true);
  assert.equal(new Set(RBAC_PERMISSIONS.map((permission) => permission.code)).size, RBAC_PERMISSIONS.length);
  assert.equal(new Set(RBAC_ROLES.map((role) => role.code)).size, RBAC_ROLES.length);
});

test("super_admin has every permission and least-privilege roles are scoped", () => {
  const all = RBAC_PERMISSIONS.map((permission) => permission.code).sort();
  const superAdmin = RBAC_ROLES.find((role) => role.code === "super_admin");
  const frontDesk = RBAC_ROLES.find((role) => role.code === "front_desk");
  const researcher = RBAC_ROLES.find((role) => role.code === "researcher");
  assert.deepEqual([...superAdmin.permissions].sort(), all);
  assert.ok(frontDesk.permissions.includes("reservations.cancel"));
  assert.ok(!frontDesk.permissions.includes("users.manage_roles"));
  assert.deepEqual(researcher.permissions, ["research.view"]);
});
