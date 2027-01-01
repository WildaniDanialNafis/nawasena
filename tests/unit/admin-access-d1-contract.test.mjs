import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("admin access account status validation uses D1 and rejects untrusted JSON values", async () => {
  const source = await readFile(resolve(root, "app/api/admin/access/route.ts"), "utf8");
  assert.match(source, /const isAccountStatus = \(value: unknown\): value is "active" \| "disabled"/);
  assert.match(source, /const status = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(source, /const requestedStatus = isAccountStatus\(input\.status\) \? input\.status : null/);
  assert.match(source, /UPDATE users SET status = \?/);
  assert.match(source, /DELETE FROM user_sessions/);
  assert.match(source, /d1Batch/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket/);
});

test("admin access keeps role assignment, last-super-admin protection, and audit writes", async () => {
  const source = await readFile(resolve(root, "app/api/admin/access/route.ts"), "utf8");
  assert.match(source, /action === "create_user"/);
  assert.match(source, /action === "bulk_status"/);
  assert.match(source, /action === "set_status" \|\| action === "reset_password"/);
  assert.match(source, /action === "assign" \|\| action === "revoke"/);
  assert.match(source, /users\.manage_roles/);
  assert.match(source, /super_admin aktif terakhir/);
  assert.match(source, /user_sessions WHERE user_id/);
  assert.match(source, /INSERT OR IGNORE INTO user_roles/);
  assert.match(source, /INSERT INTO audit_logs/);
});

test("admin access only exposes internal Nawasena accounts and active permissions", async () => {
  const source = await readFile(resolve(root, "app/api/admin/access/route.ts"), "utf8");
  assert.match(source, /lower\(email\) LIKE '%@nawasena\.com'/);
  assert.match(source, /password_hash IS NOT NULL/);
  assert.match(source, /permissions WHERE status = 'active'/);
  assert.match(source, /Cache-Control/);
});
