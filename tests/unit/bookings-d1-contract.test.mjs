import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("booking list uses request-scoped D1 and preserves demo/admin scopes", async () => {
  const source = await read("app/api/bookings/route.ts");
  assert.match(source, /getRequestD1/);
  assert.match(source, /d1All/);
  assert.match(source, /scope === "all"/);
  assert.match(source, /adminHasPermission\(admin, "research\.view"\)/);
  assert.match(source, /WHERE b\.user_id = 1/);
  assert.match(source, /ORDER BY b\.created_at DESC, b\.id DESC/);
  assert.match(source, /LIMIT 200/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket|DATE_FORMAT/);
});

test("booking list keeps authentication failures and no-store response headers", async () => {
  const source = await read("app/api/bookings/route.ts");
  assert.match(source, /status: 401/);
  assert.match(source, /status: 403/);
  assert.match(source, /Cache-Control": "no-store"/);
});
