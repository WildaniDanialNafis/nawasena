import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "../..");

async function loadRoute() {
  const tempDir = await mkdtemp(join(tmpdir(), "nawasena-verify-route-"));
  const queries = [];
  const bundle = await build({
    entryPoints: [resolve(root, "research/v4/local-verify.mjs")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    write: false,
    alias: { "@": root },
    plugins: [{
      name: "nawasena-local-verify-test-adapters",
      setup(buildApi) {
        buildApi.onResolve({ filter: /^next\/server$/ }, () => ({ path: "next-server", namespace: "verify-test" }));
        buildApi.onResolve({ filter: /^\.\.\/\.\.\/scripts\/db-config\.mjs$/ }, () => ({ path: "mysql-adapter", namespace: "verify-test" }));
        buildApi.onLoad({ filter: /.*/, namespace: "verify-test" }, (args) => ({
          loader: "js",
          contents: args.path === "next-server"
            ? 'export const NextResponse = { json(body, init = {}) { return new Response(JSON.stringify(body), { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } }); } };'
            : `export function createStandalonePool() { globalThis.__VERIFY_CONNECTION_REQUESTS++; return { async getConnection() { return { async execute(sql) { globalThis.__VERIFY_QUERIES.push(sql); if (sql === "SELECT DATABASE() AS name") return [[{ name: globalThis.__VERIFY_DATABASE_NAME }]]; if (sql.includes("JOIN bookings b")) return [[{ booking_a_id: 1, booking_b_id: 2 }]]; if (sql.includes("confirmed_count")) return [[{ confirmed_count: 2 }]]; return [[{ total_count: 2, invalid_count: 0 }]]; }, release() { globalThis.__VERIFY_RELEASES++; } }; } }; }`,
        }));
      },
    }],
  });
  const modulePath = join(tempDir, "verify-route.mjs");
  await writeFile(modulePath, bundle.outputFiles[0].text, "utf8");
  globalThis.__VERIFY_CONNECTION_REQUESTS = 0;
  globalThis.__VERIFY_RELEASES = 0;
  globalThis.__VERIFY_QUERIES = queries;
  globalThis.__VERIFY_DATABASE_NAME = "hotel_booking_research_v4";
  const route = await import(pathToFileURL(modulePath).href);
  return {
    route,
    stats: () => ({ connectionRequests: globalThis.__VERIFY_CONNECTION_REQUESTS, releases: globalThis.__VERIFY_RELEASES, queries: [...queries] }),
    async dispose() {
      delete globalThis.__VERIFY_CONNECTION_REQUESTS;
      delete globalThis.__VERIFY_RELEASES;
      delete globalThis.__VERIFY_QUERIES;
      delete globalThis.__VERIFY_DATABASE_NAME;
      await rm(tempDir, { recursive: true, force: true });
    },
  };
}

test("hosted and non-opted-in requests fail closed before MySQL is loaded", async () => {
  const harness = await loadRoute();
  const previousMode = process.env.NAWASENA_RESEARCH_MODE;
  const previousRemote = process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
  const previousDbName = process.env.DB_NAME;
  try {
    process.env.DB_NAME = "hotel_booking_research_v4";
    process.env.NAWASENA_RESEARCH_MODE = "true";
    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "false";
    const hosted = await harness.route.GET(new Request("https://nawasena.example/api/verify"));
    assert.equal(hosted.status, 404);
    assert.equal(harness.stats().connectionRequests, 0);

    delete process.env.NAWASENA_RESEARCH_MODE;
    const localWithoutOptIn = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify"));
    assert.equal(localWithoutOptIn.status, 404);
    assert.equal(harness.stats().connectionRequests, 0);

    process.env.NAWASENA_RESEARCH_MODE = "true";
    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "true";
    const explicitlyRemote = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify"));
    assert.equal(explicitlyRemote.status, 404);
    assert.equal(harness.stats().connectionRequests, 0);

    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "false";
    for (const dbName of [undefined, "hotel_booking", "hotel_booking_research_v4_other"]) {
      if (dbName === undefined) delete process.env.DB_NAME;
      else process.env.DB_NAME = dbName;
      const wrongDb = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify"));
      assert.equal(wrongDb.status, 404);
      assert.equal(harness.stats().connectionRequests, 0);
    }
    process.env.DB_NAME = "hotel_booking_research_v4";
    const previousHost = process.env.DB_HOST;
    try {
      process.env.DB_HOST = "remote-db.example.invalid";
      const remoteDb = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify"));
      assert.equal(remoteDb.status, 404);
      assert.equal(harness.stats().connectionRequests, 0);
    } finally {
      if (previousHost === undefined) delete process.env.DB_HOST;
      else process.env.DB_HOST = previousHost;
    }
  } finally {
    if (previousMode === undefined) delete process.env.NAWASENA_RESEARCH_MODE;
    else process.env.NAWASENA_RESEARCH_MODE = previousMode;
    if (previousRemote === undefined) delete process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
    else process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = previousRemote;
    if (previousDbName === undefined) delete process.env.DB_NAME;
    else process.env.DB_NAME = previousDbName;
    await harness.dispose();
  }
});

test("explicit localhost Research V4 request preserves verifier response contract", async () => {
  const harness = await loadRoute();
  const previousMode = process.env.NAWASENA_RESEARCH_MODE;
  const previousRemote = process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
  const previousDbName = process.env.DB_NAME;
  try {
    process.env.DB_NAME = "hotel_booking_research_v4";
    process.env.NAWASENA_RESEARCH_MODE = "true";
    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "false";
    const invalid = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify?accepted=-1"));
    assert.equal(invalid.status, 400);
    assert.equal(harness.stats().connectionRequests, 0);

    const response = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify?accepted=4"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.deepEqual(body, {
      success: true,
      conflict_pairs: 1,
      problem_booking_count: 2,
      confirmed_booking_count: 2,
      double_booking_denominator: 4,
      double_booking_rate_percent: 50,
      consistency_percent: 100,
      total_booking_count: 2,
      invalid_booking_count: 0,
      sample_pairs: [{ booking_a_id: 1, booking_b_id: 2 }],
      sample_pairs_truncated: false,
    });
    assert.equal(harness.stats().connectionRequests, 1);
    assert.equal(harness.stats().releases, 1);
    assert.equal(harness.stats().queries[0], "SELECT DATABASE() AS name");
    assert.equal(harness.stats().queries.slice(1).length, 3);
  } finally {
    if (previousMode === undefined) delete process.env.NAWASENA_RESEARCH_MODE;
    else process.env.NAWASENA_RESEARCH_MODE = previousMode;
    if (previousRemote === undefined) delete process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
    else process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = previousRemote;
    if (previousDbName === undefined) delete process.env.DB_NAME;
    else process.env.DB_NAME = previousDbName;
    await harness.dispose();
  }
});

test("verifier refuses an unexpected connected database before reading booking data", async () => {
  const harness = await loadRoute();
  const previousMode = process.env.NAWASENA_RESEARCH_MODE;
  const previousRemote = process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
  const previousDbName = process.env.DB_NAME;
  try {
    process.env.NAWASENA_RESEARCH_MODE = "true";
    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "false";
    process.env.DB_NAME = "hotel_booking_research_v4";
    globalThis.__VERIFY_DATABASE_NAME = "hotel_booking";
    const response = await harness.route.GET(new Request("http://127.0.0.1:3100/api/verify"));
    assert.equal(response.status, 500);
    assert.deepEqual(harness.stats().queries, ["SELECT DATABASE() AS name"]);
    assert.equal(harness.stats().connectionRequests, 1);
    assert.equal(harness.stats().releases, 1);
  } finally {
    if (previousMode === undefined) delete process.env.NAWASENA_RESEARCH_MODE;
    else process.env.NAWASENA_RESEARCH_MODE = previousMode;
    if (previousRemote === undefined) delete process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
    else process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = previousRemote;
    if (previousDbName === undefined) delete process.env.DB_NAME;
    else process.env.DB_NAME = previousDbName;
    await harness.dispose();
  }
});

test("hosted verifier denies even opted-in loopback requests without a MySQL adapter", async () => {
  const bundle = await build({
    entryPoints: [resolve(root, "app/api/verify/route.ts")],
    bundle: true, platform: "node", format: "esm", write: false, metafile: true,
  });
  assert.ok(Object.keys(bundle.metafile.inputs).every((path) => !/mysql2|lib\/db\.ts|local-verify/.test(path)));
  const route = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
  const previousMode = process.env.NAWASENA_RESEARCH_MODE;
  const previousRemote = process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
  try {
    process.env.NAWASENA_RESEARCH_MODE = "true";
    process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = "false";
    for (const url of ["https://nawasena.example/api/verify", "http://127.0.0.1:3100/api/verify?accepted=4"]) {
      const response = await route.GET(new Request(url));
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal((await response.json()).success, false);
    }
  } finally {
    if (previousMode === undefined) delete process.env.NAWASENA_RESEARCH_MODE;
    else process.env.NAWASENA_RESEARCH_MODE = previousMode;
    if (previousRemote === undefined) delete process.env.NAWASENA_ALLOW_REMOTE_RESEARCH;
    else process.env.NAWASENA_ALLOW_REMOTE_RESEARCH = previousRemote;
  }
});
