import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("account and role status updates narrow untrusted JSON values before MySQL writes", async () => {
  const accountRoute = await readFile(resolve(root, "app/api/admin/access/route.ts"), "utf8");
  const roleRoute = await readFile(resolve(root, "app/api/admin/roles/route.ts"), "utf8");

  assert.match(accountRoute, /const isAccountStatus = \(value: unknown\): value is "active" \| "disabled"/);
  assert.match(accountRoute, /const status = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(accountRoute, /const requestedStatus = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(accountRoute, /\[requestedStatus, id\]/);

  assert.match(roleRoute, /const isRoleStatus = \(value: unknown\): value is "active" \| "disabled"/);
  assert.match(roleRoute, /const status = isRoleStatus\(input\.status\) \? input\.status : null/);
  assert.match(roleRoute, /\[status, \.\.\.ids\]/);
});
