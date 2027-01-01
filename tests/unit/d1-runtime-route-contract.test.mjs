import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("public room and availability reads use request-scoped D1 only", async () => {
  for (const path of ["app/api/rooms/route.ts", "app/api/availability/route.ts"]) {
    const source = await read(path);
    assert.match(source, /getRequestD1/);
    assert.match(source, /d1All/);
    assert.doesNotMatch(source, /mysql2|\bgetPool\b|PoolConnection|RowDataPacket/);
  }
});

test("availability preserves half-open overlap semantics in SQLite-compatible SQL", async () => {
  const source = await read("app/api/availability/route.ts");
  assert.match(source, /b\.check_in < \? AND b\.check_out > \?/);
  assert.match(source, /b\.status = 'confirmed'/);
  assert.match(source, /NOT EXISTS/);
});
