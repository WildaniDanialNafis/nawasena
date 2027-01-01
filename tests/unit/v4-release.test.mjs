import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("V4 is versioned consistently and retains the one-command launcher", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.equal(pkg.version, "4.0.1");
  assert.equal((await read("VERSION")).trim(), "4.0.1");
  assert.match(await read("JALANKAN-NAWASENA.sh"), /scripts\/start-development\.sh/);
  assert.equal(pkg.scripts["smoke:local"], "node scripts/smoke-test.mjs");
  assert.match(pkg.scripts["quality:all"], /node --check scripts\/smoke-test\.mjs/);
  assert.match(await read("scripts/dev-with-ngrok.sh"), /scripts\/smoke-test\.mjs/);
});

test("public tunnel cannot reach reset or research-only APIs by default", async () => {
  const proxy = await read("proxy.ts");
  assert.match(proxy, /pathname === "\/api\/reset"/);
  assert.match(proxy, /process\.env\.NODE_ENV === "production" \|\| !localRequest/);
  assert.match(proxy, /pathname === "\/api\/verify"/);
  assert.match(proxy, /pathname === "\/api\/booking"/);
  assert.match(proxy, /!localRequest && !remoteResearchOptIn/);
  assert.match(proxy, /NAWASENA_ALLOW_REMOTE_RESEARCH === "true"/);
  assert.match(proxy, /mode === "s0" \|\| mode === "s1"/);
});

test("remote research opt-in remains ineffective in production", async () => {
  const proxy = await read("proxy.ts");
  const verifyBranch = proxy.slice(proxy.indexOf('if (pathname === "/api/verify")'), proxy.indexOf('if (pathname === "/api/booking")'));
  const bookingBranch = proxy.slice(proxy.indexOf('if (pathname === "/api/booking")'), proxy.indexOf('return secure(NextResponse.next());', proxy.indexOf('if (pathname === "/api/booking")')));
  assert.match(verifyBranch, /process\.env\.NODE_ENV === "production" && !isolatedResearchRequest/);
  assert.match(bookingBranch, /process\.env\.NODE_ENV === "production" && !isolatedResearchRequest/);
});

test("all dynamic pages and APIs receive a security header baseline", async () => {
  const proxy = await read("proxy.ts");
  assert.match(proxy, /X-Content-Type-Options.*nosniff/);
  assert.match(proxy, /X-Frame-Options.*DENY/);
  assert.match(proxy, /Referrer-Policy.*strict-origin-when-cross-origin/);
  assert.match(proxy, /Permissions-Policy.*camera=\(\)/);
  assert.match(proxy, /Strict-Transport-Security/);
  assert.match(proxy, /matcher: \["\/:path\*"\]/);
});

test("health endpoint is a no-store readiness probe and reports V4 without secrets", async () => {
  const route = await read("app/api/health/route.ts");
  assert.match(route, /SELECT 1 AS ready/);
  assert.match(route, /status: "ready"/);
  assert.match(route, /status: "not_ready"/);
  assert.match(route, /status: 503/);
  assert.match(route, /Cache-Control.*no-store/);
  assert.match(route, /version: "4\.0\.1"/);
  assert.doesNotMatch(route, /password|server_key|MIDTRANS_SERVER_KEY/i);
});

test("smoke test checks only read paths and fails closed on broken readiness", async () => {
  const smoke = await read("scripts/smoke-test.mjs");
  assert.match(smoke, /\/api\/health/);
  assert.match(smoke, /\/api\/rooms/);
  assert.match(smoke, /\/api\/availability\?check_in=/);
  assert.match(smoke, /\/reservasi/);
  assert.match(smoke, /SMOKE FAIL/);
  assert.doesNotMatch(smoke, /POST|DELETE|\/api\/reset|\/api\/booking/);
});

test("documentation describes smoke tests and private configuration", async () => {
  const readme = await read("README.md");
  assert.match(readme, /smoke:local/);
  assert.match(readme, /Jangan commit/i);
});


test("analysis report binds actual run/environment metadata and post-analysis validation runs", async () => {
  const analyzer = await read("research/v4/analyze-results.mjs");
  const suite = await read("research/v4/run-experiment-suite.sh");
  assert.match(analyzer, /environment\.json/);
  assert.match(analyzer, /reportValues/);
  assert.match(analyzer, /unresolved metadata placeholders/);
  assert.ok(suite.indexOf('node research/v4/validate-run.mjs "$RUN_DIR"', suite.indexOf('node research/v4/analyze-results.mjs "$RUN_DIR"')) > -1);
});
