import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("account and role status routes validate untrusted JSON and use D1 bindings", async () => {
  const accountRoute = await readFile(resolve(root, "app/api/admin/access/route.ts"), "utf8");
  const roleRoute = await readFile(resolve(root, "app/api/admin/roles/route.ts"), "utf8");

  assert.match(accountRoute, /const isAccountStatus = \(value: unknown\): value is "active" \| "disabled"/);
  assert.match(accountRoute, /const status = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(accountRoute, /const requestedStatus = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(accountRoute, /UPDATE users SET status = \?/);
  assert.doesNotMatch(accountRoute, /mysql2|@\/lib\/db|\bgetPool\b/);

  assert.match(roleRoute, /const isStatus = \(value: unknown\): value is "active" \| "disabled"/);
  assert.match(roleRoute, /if \(!isStatus\(input\.status\) \|\| !Array\.isArray\(idsRaw\)/);
  assert.match(roleRoute, /UPDATE roles SET status = \? WHERE id IN/);
  assert.match(roleRoute, /\.bind\(input\.status, \.\.\.ids\)/);
  assert.doesNotMatch(roleRoute, /mysql2|@\/lib\/db|\bgetPool\b/);
});
