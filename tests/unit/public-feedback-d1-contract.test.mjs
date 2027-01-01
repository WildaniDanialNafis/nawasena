import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("public feedback route uses request-scoped D1 and stays within demo booking ownership", async () => {
  const source = await read("app/api/feedback/route.ts");
  assert.match(source, /getRequestD1/);
  assert.match(source, /d1All/);
  assert.match(source, /d1Run/);
  assert.match(source, /b\.user_id=1/);
  assert.match(source, /bookingId < 51/);
  assert.match(source, /ids\.length > 200/);
  assert.doesNotMatch(source, /mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket/);
});

test("public feedback validates origin and all submitted fields", async () => {
  const source = await read("app/api/feedback/route.ts");
  assert.match(source, /isSameOriginRequest/);
  assert.match(source, /rating < 1 \|\| rating > 5/);
  assert.match(source, /categories\.has\(category\)/);
  assert.match(source, /message\.length < 5 \|\| message\.length > 2000/);
});

test("feedback conditional upsert prevents changes after an admin response", async () => {
  const source = await read("app/api/feedback/route.ts");
  assert.match(source, /ON CONFLICT\(booking_id\) DO UPDATE/);
  assert.match(source, /guest_feedback\.status NOT IN \('responded','closed'\)/);
  assert.match(source, /return json\([\s\S]*?, 409\);/);
  assert.match(source, /return json\([\s\S]*?, 404\);/);
});
