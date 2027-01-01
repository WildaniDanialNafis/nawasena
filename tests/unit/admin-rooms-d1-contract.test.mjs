import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("admin rooms route uses request-scoped D1 for reads and writes", async () => {
  const source = await readFile(resolve(root, "app/api/admin/rooms/route.ts"), "utf8");
  assert.match(source, /getRequestD1/);
  assert.match(source, /d1All/);
  assert.match(source, /d1Run/);
  assert.match(source, /d1Batch/);
  assert.match(source, /rooms\.view/);
  assert.match(source, /rooms\.create/);
  assert.match(source, /rooms\.update/);
  assert.match(source, /room\.bulk_status_updated/);
  assert.match(source, /INSERT INTO audit_logs/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket/);
});

test("admin rooms route validates input and preserves bulk update protections", async () => {
  const source = await readFile(resolve(root, "app/api/admin/rooms/route.ts"), "utf8");
  assert.match(source, /Number\(capacity\) > 20/);
  assert.match(source, /Number\.isInteger\(capacity\)/);
  assert.match(source, /allowedStatuses/);
  assert.match(source, /input\.ids\.length > 100/);
  assert.match(source, /found\.length !== ids\.length/);
  assert.match(source, /Satu atau lebih kamar tidak ditemukan/);
});
