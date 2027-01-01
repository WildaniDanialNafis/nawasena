import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("admin authentication and session authorization use request-scoped D1", async () => {
  const auth = await read("lib/admin-auth.ts");
  const login = await read("app/api/auth/login/route.ts");
  const logout = await read("app/api/auth/logout/route.ts");
  for (const source of [auth, login, logout]) {
    assert.match(source, /getRequestD1/);
    assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket|FOR UPDATE|UTC_TIMESTAMP/);
  }
  assert.match(auth, /hashSessionToken/);
  assert.match(auth, /role_permissions/);
  assert.match(login, /recordFailedLogin/);
  assert.match(login, /Retry-After/);
  assert.match(login, /d1Batch/);
  assert.match(logout, /DELETE FROM user_sessions/);
});

test("admin audit events persist through parameterized D1 statements", async () => {
  const audit = await read("lib/audit-log.ts");
  assert.match(audit, /d1Run/);
  assert.match(audit, /getRequestD1/);
  assert.match(audit, /INSERT INTO audit_logs/);
  assert.doesNotMatch(audit, /mysql2|@\/lib\/db|\bgetPool\b/);
});
