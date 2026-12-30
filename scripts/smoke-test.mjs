#!/usr/bin/env node
/** Non-destructive HTTP smoke test for a running Nawasena Stay instance. */

const baseUrl = (process.env.NAWASENA_SMOKE_BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const timeoutMs = Number(process.env.NAWASENA_SMOKE_TIMEOUT_MS || 8000);

if (!/^https?:\/\/[^\s/]+(?::\d+)?$/i.test(baseUrl)) {
  console.error("SMOKE FAIL: NAWASENA_SMOKE_BASE_URL harus berupa origin HTTP(S) tanpa path.");
  process.exit(2);
}

async function request(path) {
  const response = await fetch(`${baseUrl}${path}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: "application/json, text/html;q=0.9, */*;q=0.8" },
  });
  return response;
}

async function expectStatus(path, expectedStatus = 200) {
  const response = await request(path);
  if (response.status !== expectedStatus) {
    throw new Error(`${path}: status ${response.status}, diharapkan ${expectedStatus}`);
  }
  return response;
}

async function expectJson(path, validate) {
  const response = await expectStatus(path);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`${path}: respons bukan JSON valid`);
  }
  if (!validate(payload)) throw new Error(`${path}: kontrak respons tidak cocok`);
  return response;
}

const checks = [
  async () => {
    const response = await expectStatus("/");
    console.log(`PASS GET / (${response.status})`);
  },
  async () => {
    const response = await expectStatus("/login");
    console.log(`PASS GET /login (${response.status})`);
  },
  async () => {
    const response = await expectStatus("/reservasi");
    console.log(`PASS GET /reservasi (${response.status})`);
  },
  async () => {
    const response = await expectJson("/api/health", (body) =>
      body?.success === true && body?.status === "ready" && body?.version === "4.0.1",
    );
    if (response.headers.get("cache-control") !== "no-store") {
      throw new Error("/api/health: harus menggunakan Cache-Control: no-store");
    }
    console.log("PASS GET /api/health (database ready; version 4.0.1; no-store)");
  },
  async () => {
    await expectJson("/api/rooms", (body) => body?.success === true && Array.isArray(body?.rooms));
    console.log("PASS GET /api/rooms (database response contract)");
  },
  async () => {
    const response = await expectJson(
      "/api/availability?check_in=2031-01-01&check_out=2031-01-02",
      (body) => body?.success === true && Array.isArray(body?.rooms),
    );
    console.log(`PASS GET /api/availability (${response.status}; read-only)`);
  },
  async () => {
    const response = await expectStatus("/login");
    const expectedHeaders = [
      ["x-content-type-options", "nosniff"],
      ["x-frame-options", "DENY"],
      ["referrer-policy", "strict-origin-when-cross-origin"],
    ];
    const missing = expectedHeaders.filter(([name, value]) => response.headers.get(name) !== value);
    if (missing.length) throw new Error(`/login: security headers missing or wrong (${missing.map(([name]) => name).join(", ")})`);
    console.log("PASS security headers on page response");
  },
];

try {
  for (const check of checks) await check();
  console.log(`SMOKE PASS: ${checks.length} pemeriksaan berhasil pada ${baseUrl}`);
} catch (error) {
  const message = error instanceof Error ? error.message : "Kesalahan tidak diketahui";
  console.error(`SMOKE FAIL: ${message}`);
  process.exit(1);
}
