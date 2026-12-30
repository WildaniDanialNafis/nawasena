import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { computeExperimentSourceHashes } from "../../tests/scripts/experiment-source-files.mjs";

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

test("ngrok-only development origin allowlist does not invalidate the stored experiment fingerprint", async () => {
  const hashes = await computeExperimentSourceHashes();
  assert.equal(hashes["next.config.ts"], "17145a9822ec351b92b8a5f8d3a709a531c8690ed92d397a4405ae084ea9acc7");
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
