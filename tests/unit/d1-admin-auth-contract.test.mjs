import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("audit history endpoint reads D1 with the existing audit.view authorization gate", async () => {
  const source = await read("app/api/admin/audit/route.ts");
  assert.match(source, /getRequestD1/);
  assert.match(source, /d1All/);
  assert.match(source, /adminHasPermission\(admin, "audit\.view"\)/);
  assert.match(source, /FROM audit_logs a LEFT JOIN users/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|RowDataPacket|DATE_FORMAT/);
});

test("audit history endpoint reads D1 with the existing audit.view authorization gate", async () => {
  const source = await read("app/api/admin/audit/route.ts");
  assert.match(source, /getRequestD1/);
  assert.match(source, /d1All/);
  assert.match(source, /adminHasPermission\\(admin, "audit\\.view"\\)/);
  assert.match(source, /FROM audit_logs a LEFT JOIN users/);
  assert.doesNotMatch(source, /mysql2|@\\/lib\\/db|\\bgetPool\\b|RowDataPacket|DATE_FORMAT/);
});
