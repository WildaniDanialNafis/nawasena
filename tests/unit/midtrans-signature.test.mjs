import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const bundle = await build({
  entryPoints: [resolve(root, "app/payment/signature.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`;
const { verifyNotificationSignature, resolveSignatureSecretKey } = await import(moduleUrl);

function signedPayload(key) {
  const payload = { order_id: "NWS-123-20270101", status_code: "200", gross_amount: "1300000.00" };
  return {
    ...payload,
    signature_key: createHash("sha512")
      .update(`${payload.order_id}${payload.status_code}${payload.gross_amount}${key}`)
      .digest("hex"),
  };
}

test("Midtrans webhook signatures reject malformed hex before constant-time comparison", async () => {
  const signature = await read("app/payment/signature.ts");
  assert.ok(signature.includes("if (!/^[a-f\\d]{128}$/i.test(payload.signature_key)) return false;"));
  assert.ok(signature.includes("return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);"));
});

test("legacy key fallback and rotated Signature Secret Key are resolved correctly", () => {
  assert.equal(resolveSignatureSecretKey(undefined, "legacy-server-key"), "legacy-server-key");
  assert.equal(resolveSignatureSecretKey("  rotated-signature-key  ", "server-key"), "rotated-signature-key");
  assert.equal(resolveSignatureSecretKey("", "legacy-server-key"), "legacy-server-key");
});

test("webhook verification accepts the dedicated Signature Secret Key independently of Server Key", () => {
  const serverKey = "SB-Mid-server-example";
  const signatureSecretKey = "signature-secret-key-after-rotation";
  const payload = signedPayload(signatureSecretKey);
  assert.equal(verifyNotificationSignature(payload, signatureSecretKey), true);
  assert.equal(verifyNotificationSignature(payload, serverKey), false);
});

test("webhook verification rejects malformed signatures and non-string signed fields", () => {
  const key = "legacy-shared-key";
  const payload = signedPayload(key);
  assert.equal(verifyNotificationSignature(payload, key), true);
  assert.equal(verifyNotificationSignature({ ...payload, signature_key: "a".repeat(127) }, key), false);
  assert.equal(verifyNotificationSignature({ ...payload, signature_key: "g".repeat(128) }, key), false);
  assert.equal(verifyNotificationSignature({ ...payload, order_id: 123 }, key), false);
  assert.equal(verifyNotificationSignature({ ...payload, gross_amount: 1300000 }, key), false);
});

test("webhook route uses the dedicated signature secret while API authentication retains Server Key", async () => {
  const [lib, route] = await Promise.all([
    read("app/payment/_lib.ts"),
    read("app/payment/notification/route.ts"),
  ]);
  assert.ok(lib.includes("resolveSignatureSecretKey(process.env.MIDTRANS_SIGNATURE_SECRET_KEY, serverKey)"));
  assert.ok(lib.includes('return { merchantId, clientKey, serverKey, signatureSecretKey, environment: "sandbox" };'));
  assert.ok(route.includes("verifyNotificationSignature(notification, config.signatureSecretKey)"));
  assert.ok(lib.includes('Authorization: `Basic ${Buffer.from(`${config.serverKey}:`).toString("base64")}`'));
});
