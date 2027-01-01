import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("proxy keeps reset local-only and blocks public research endpoints by default", async () => {
  const proxy = await read("proxy.ts");
  assert.match(proxy, /pathname === "\/api\/reset"/);
  assert.match(proxy, /function isLoopbackRequest\(request: NextRequest\)/);
  assert.match(proxy, /process\.env\.NODE_ENV === "production" \|\| !localRequest/);
  assert.match(proxy, /pathname === "\/api\/verify"/);
  assert.match(proxy, /mode === "s0" \|\| mode === "s1"/);
  assert.match(proxy, /!localRequest && !remoteResearchOptIn/);
  assert.match(proxy, /NAWASENA_ALLOW_REMOTE_RESEARCH === "true"/);
  assert.match(proxy, /matcher: \["\/:path\*"\]/);
});

test("research controls are hidden in production while local research remains available", async () => {
  const home = await read("app/page.tsx");
  assert.match(home, /process\.env\.NODE_ENV !== "production" && \(\s*<section id="research"/);
  assert.match(home, /process\.env\.NODE_ENV !== "production" && <a className="text-link" href="#research">/);
});

test("repository ignores secrets and the env template ships safe defaults", async () => {
  const ignore = await read(".gitignore");
  const example = await read(".env.example");
  assert.match(ignore, /^\.env\*$/m);
  assert.match(ignore, /^!\.env\.example$/m);
  assert.match(example, /^MIDTRANS_IS_PRODUCTION="?false"?$/m);
  assert.match(example, /^NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION="?false"?$/m);
  assert.match(example, /^MIDTRANS_SERVER_KEY=(?:"")?$/m);
});
