import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const bundled = await build({
  entryPoints: [resolve(root, "app/payment/notification/retry-policy.ts")],
  bundle: true, platform: "node", format: "esm", target: "node22", write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`;
const { isRetryableMidtransStatusCode } = await import(moduleUrl);

test("Midtrans transient status API failures are classified for webhook retry", () => {
  for (const code of [0, 408, 425, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableMidtransStatusCode(code), true, `HTTP ${code} should be retryable`);
  }
  for (const code of [200, 400, 401, 403, 404, 422]) {
    assert.equal(isRetryableMidtransStatusCode(code), false, `HTTP ${code} should not be classified transient`);
  }
});

test("notification route returns 503 only for retryable provider failures", async () => {
  const [lib, route, policy] = await Promise.all([
    read("app/payment/_lib.ts"),
    read("app/payment/notification/route.ts"),
    read("app/payment/notification/retry-policy.ts"),
  ]);
  assert.match(lib, /this\.retryable = isRetryableMidtransStatusCode\(statusCode\)/);
  assert.match(lib, /catch \(error\)[\s\S]*new MidtransStatusApiError\(503,/);
  assert.match(lib, /Respons Midtrans Get Status bukan JSON yang valid/);
  assert.match(route, /error instanceof MidtransStatusApiError && error\.retryable/);
  assert.match(route, /Payment provider is temporarily unavailable[\s\S]*status: 503/);
  assert.match(route, /status: 500/);
  assert.match(policy, /statusCode === 429/);
});
