import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { computeExperimentSourceHashes, EXPERIMENT_SOURCE_FILES } from "../../tests/scripts/experiment-source-files.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("ngrok development launcher discovers HTTPS URL before starting Next.js", async () => {
  const script = await read("scripts/dev-with-ngrok.sh");
  assert.match(script, /NGROK_ARGS=\(http "\$PORT"/);
  assert.match(script, /127\.0\.0\.1:4040\/api\/tunnels/);
  assert.match(script, /export NGROK_PUBLIC_URL="\$PUBLIC_URL"/);
  assert.ok(script.indexOf('export NGROK_PUBLIC_URL="$PUBLIC_URL"') < script.indexOf('node_modules/.bin/next dev'));
});

test("ngrok hostname patterns are allowed for Next.js development assets", async () => {
  const config = await read("next.config.ts");
  assert.match(config, /allowedDevOrigins: \["\*\.ngrok-free\.app", "\*\.ngrok-free\.dev", "\*\.ngrok\.app", "\*\.ngrok\.dev", "\*\.ngrok\.io"\]/);
});

test("Snap Sandbox transaction sends notification override to the current ngrok callback", async () => {
  const route = await read("app/payment/route.ts");
  assert.match(route, /"X-Override-Notification": input\.notificationUrl/);
  assert.match(route, /notificationUrl: `\$\{checkoutOrigin\}\/payment\/notification`/);
  assert.match(route, /publicUrl\.protocol !== "https:"/);
  assert.match(route, /allowedOrigins\.add\(new URL\(request\.url\)\.origin\)/);
  assert.match(route, /allowedOrigins\.add\(getPublicApplicationOrigin\(request\)\)/);
  assert.match(route, /http:\/\/localhost:\$\{port\}/);
  assert.match(route, /process\.env\.NODE_ENV !== "production"/);
  assert.match(route, /https:\/\/app\.sandbox\.midtrans\.com/);
  assert.doesNotMatch(route, /https:\/\/app\.midtrans\.com\/snap/);
});


test("npm run dev starts ngrok launcher and local-only dev remains available", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.equal(pkg.name, "nawasena-stay");
  assert.equal(pkg.version, "4.0.1");
  assert.equal(pkg.scripts.dev, "bash scripts/dev-with-ngrok.sh");
  assert.equal(pkg.scripts["dev:local"], "next dev");
});

test("ngrok launcher respects configured domain and template ships no domain", async () => {
  const script = await read("scripts/dev-with-ngrok.sh");
  const envExample = await read(".env.example");
  assert.match(script, /NGROK_ARGS\+=\(--url "https:\/\/\$\{NGROK_DOMAIN\}"\)/);
  assert.match(envExample, /^NGROK_DOMAIN=(?:"")?$/m);
  assert.doesNotMatch(envExample, /[A-Za-z0-9-]+\.ngrok-free\.dev/);
  assert.doesNotMatch(script, /ngrok config add-authtoken [^\n]*[A-Za-z0-9_-]{20,}/);
});


test("root bootstrap reuses ngrok configuration without hard-coding a Linux username", async () => {
  const script = await read("scripts/start-development.sh");
  assert.match(script, /ROOT_NGROK_CONFIG="\/root\/\.config\/ngrok\/ngrok\.yml"/);
  assert.match(script, /RUN_AS_USER="\$\{SUDO_USER:-\}"/);
  assert.match(script, /CANDIDATE_USER="\$\(stat -c '%U' "\$PROBE_DIR"/);
  assert.match(script, /RUN_AS_HOME="\$\(getent passwd "\$RUN_AS_USER" \| cut -d: -f6\)"/);
  assert.match(script, /runuser -u "\$RUN_AS_USER" -- env HOME="\$RUN_AS_HOME" ngrok config check/);
  assert.match(script, /install -o "\$RUN_AS_USER" -g "\$RUN_AS_GROUP" -m 600 "\$ROOT_NGROK_CONFIG" "\$USER_NGROK_CONFIG"/);
  assert.match(script, /chown -R "\$RUN_AS_USER:\$RUN_AS_GROUP" "\$ROOT_DIR"/);
  assert.doesNotMatch(script, /runuser -u nafis|\/home\/nafis/);
  assert.doesNotMatch(script, /ngrok config add-authtoken [^\n]*[A-Za-z0-9_-]{20,}/);
});

test("current runtime fingerprint differs from the historical experiment after the Workers rendering change", async () => {
  const hashes = await computeExperimentSourceHashes();
  assert.equal(hashes["next.config.ts"], "5c7dcb11f4e5d046d9bc7ae3645e58384e1979df516da80781f2bad12d844d71");
  assert.notEqual(hashes["next.config.ts"], "7277d0de409fc7b4a4157d2c42597e8425e125389da213412362db5ff7d30bad");
});

test("ngrok-only development origin changes preserve the fingerprint but runtime settings invalidate it", async (t) => {
  const cwd = await mkdtemp(resolve(tmpdir(), "nawasena-experiment-fingerprint-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  // Run the actual hash implementation in an isolated copy; do not modify
  // the working tree or rewrite any stored historical experiment evidence.
  for (const entry of EXPERIMENT_SOURCE_FILES) {
    const path = entry === "package.json#runtime-dependencies" ? "package.json" : entry;
    const destination = resolve(cwd, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, await readFile(resolve(root, path)));
  }
  const moduleUrl = new URL("../../tests/scripts/experiment-source-files.mjs", import.meta.url);
  function hashFixture() {
    const result = spawnSync(process.execPath, [
      "--input-type=module",
      "--eval",
      `import { computeExperimentSourceHashes } from ${JSON.stringify(moduleUrl.href)}; console.log(JSON.stringify(await computeExperimentSourceHashes()));`,
    ], { cwd, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const current = await computeExperimentSourceHashes();
  assert.deepEqual(hashFixture(), current);
  const config = await read("next.config.ts");
  const configPath = resolve(cwd, "next.config.ts");
  const changedAllowlist = config.replace('"*.ngrok-free.app"', '"*.ngrok-example.test"');
  assert.notEqual(changedAllowlist, config);
  await writeFile(configPath, changedAllowlist);
  assert.deepEqual(hashFixture(), current);
  const changedRuntime = changedAllowlist.replace("cacheComponents: false", "cacheComponents: true");
  assert.notEqual(changedRuntime, changedAllowlist);
  await writeFile(configPath, changedRuntime);
  const changedHashes = hashFixture();
  assert.notEqual(changedHashes["next.config.ts"], current["next.config.ts"]);
  assert.deepEqual(changedHashes, { ...current, "next.config.ts": changedHashes["next.config.ts"] });
});


test("payment checkout uses the themed full-page route and never opens the Snap modal", async () => {
  const home = await read("app/page.tsx");
  const reservations = await read("app/reservasi/page.tsx");
  const checkout = await read("app/pembayaran/payment-workspace.tsx");
  const route = await read("app/payment/route.ts");
  assert.match(home, /window\.location\.assign\(`\/pembayaran\?booking_id=\$\{bookingId\}`\)/);
  assert.match(reservations, /window\.location\.assign\(`\/pembayaran\?booking_id=\$\{reservation\.id\}`\)/);
  assert.match(checkout, /window\.location\.assign\(redirect\.toString\(\)\)/);
  assert.match(checkout, /hostname !== "app\.sandbox\.midtrans\.com"/);
  assert.doesNotMatch(home + reservations + checkout, /window\.snap\.pay|snap\.pay\(/);
  assert.match(route, /\/pembayaran\?booking_id=\$\{input\.bookingId\}&order_id=/);
});
