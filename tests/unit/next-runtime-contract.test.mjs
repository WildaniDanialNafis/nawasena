import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("admin shell keeps protected route children in the render tree while the session gate is shown", async () => {
  const shell = await read("app/admin/admin-shell.tsx");
  assert.match(shell, /const gateActive = checking \|\| !admin/);
  assert.match(shell, /className=\{`admin-app-shell\$\{gateActive \? " is-auth-gated" : ""\}`\} aria-hidden=\{gateActive\} inert=\{gateActive\}/);
  assert.match(shell, /<main className="admin-content">\{children\}<\/main>/);
  assert.doesNotMatch(shell, /if \(checking\) return/);
  assert.doesNotMatch(shell, /if \(!admin\) return/);
});

test("root layout declares smooth scrolling to Next.js", async () => {
  const layout = await read("app/layout.tsx");
  assert.match(layout, /<html lang="id" data-scroll-behavior="smooth">/);
});

test("private GET APIs explicitly depend on the incoming request before authentication", async () => {
  for (const route of ["app/api/admin/audit/route.ts", "app/api/admin/access/route.ts", "app/api/admin/roles/route.ts", "app/api/admin/payments/route.ts"]) {
    const source = await read(route);
    assert.match(source, /export async function GET\(request: Request\)/, `${route} must accept the request`);
    assert.match(source, /void request\.url;/, `${route} must trigger request-time rendering`);
  }
});


test("private feedback endpoint forces request-time rendering for its admin cookie check", async () => {
  const source = await read("app/api/admin/feedback/route.ts");
  assert.match(source, /export async function GET\(request: Request\)/);
  assert.match(source, /void request\.url/);
});

test("feedback mutations enforce same-origin for both ngrok and local development", async () => {
  const guest = await read("app/api/feedback/route.ts");
  const admin = await read("app/api/admin/feedback/route.ts");
  for (const source of [guest, admin]) {
    assert.match(source, /(?:allowedOrigins|allowed)\.add\(`http:\/\/localhost:\$\{port\}`\)/);
    assert.match(source, /(?:allowedOrigins|allowed)\.add\(`http:\/\/127\.0\.0\.1:\$\{port\}`\)/);
    assert.match(source, /publicUrl\.protocol !== "https:"/);
  }
  assert.match(admin, /isSameOriginAdminMutation\(request\)/);
});

test("D1 runtime binding is resolved asynchronously per request", async () => {
  const adapter = await read("lib/d1-context.ts");
  assert.match(adapter, /await getCloudflareContext\(\{ async: true \}\)/);
  assert.match(adapter, /return requireD1\(env as unknown as NawasenaCloudflareEnv\)/);
  const executableSource = adapter.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
  assert.doesNotMatch(executableSource, /globalThis|let\s+cached|const\s+cached/);
});
