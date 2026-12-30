import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("Midtrans webhook signatures must be canonical 128-character SHA-512 hex before decoding", async () => {
  const lib = await read("app/payment/_lib.ts");
  const validation = lib.indexOf("if (!/^[a-f\\d]{128}$/i.test(payload.signature_key)) return false;");
  const decoding = lib.indexOf('Buffer.from(payload.signature_key, "hex")');

  assert.notEqual(validation, -1, "strict signature format check is required");
  assert.notEqual(decoding, -1, "signature must be decoded for constant-time comparison");
  assert.ok(validation < decoding, "malformed hex must be rejected before Buffer decoding");
  assert.match(lib, /actualBuffer\.length === expectedBuffer\.length && timingSafeEqual\(actualBuffer, expectedBuffer\)/);
});
