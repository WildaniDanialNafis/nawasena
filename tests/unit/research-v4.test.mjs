import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDataset, countOverlapPairs } from "../../research/v4/generate-dataset.mjs";
import { buildTrialSchedule, buildWorkloadRequests } from "../../research/v4/lib/experiment-design.mjs";
import { compareBookingRows, consistencyPercent, percentile } from "../../research/v4/lib/metrics.mjs";
import { confidenceInterval95, sampleStandardDeviation, summarizeTrials } from "../../research/v4/lib/statistics.mjs";
import { parseCsv, stringifyCsv } from "../../research/v4/lib/csv.mjs";
import { assertLocalResearchDbHost, assertCapturedResearchIdentity } from "../../research/v4/local-db-identity.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");
const smallDatasetOptions = { seed: 20261019, baseDate: "2030-01-01", rooms: 10, guests: 100, horizonDays: 60, experimentOffsetDays: 20 };

test("research dataset is deterministic, normalized and explicitly synthetic", () => {
  const first = buildDataset(smallDatasetOptions);
  const second = buildDataset(smallDatasetOptions);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.synthetic, true);
  assert.deepEqual(first.room_types.map((type) => Object.keys(type).sort()), Array.from({ length: first.room_types.length }, () => ["capacity", "code", "name", "rate"]));
  assert.ok(first.room_types.every((type) => !Object.hasOwn(type, "share")));
  assert.equal(first.rooms.length, 10);
  assert.equal(first.guests.length, 100);
  assert.ok(first.baseline_bookings.length >= 100);
  assert.equal(new Set(first.rooms.map((row) => row.room_number)).size, first.rooms.length);
  assert.equal(new Set(first.guests.map((row) => row.email)).size, first.guests.length);
  assert.ok(first.guests.every((guest) => guest.email.endsWith("@example.test")));
  assert.equal(countOverlapPairs(first.baseline_bookings.filter((row) => row.status === "confirmed")), 0);
  assert.ok(!first.baseline_bookings.some((row) => row.status === "confirmed" && row.room_id === first.experiment_reserved_slot.room_id && row.check_in < first.experiment_reserved_slot.check_out && first.experiment_reserved_slot.check_in < row.check_out));
  assert.ok(!first.baseline_bookings.some((row) => first.rooms.find((room) => room.id === row.room_id)?.status !== "available"));
  const availableRoomNights = first.rooms.filter((row) => row.status === "available").length * first.horizon_days;
  const confirmedNights = first.baseline_bookings.filter((row) => row.status === "confirmed").reduce((sum, row) => sum + row.stay_nights, 0);
  assert.equal(first.profile.confirmed_occupancy_percent, Math.round(confirmedNights / availableRoomNights * 10000) / 100);
});

test("all strategy treatments receive the same request bodies within randomized complete blocks", () => {
  const options = { modes: ["s0", "s1", "s2"], userCounts: [10, 50], patterns: ["hotspot", "mixed"], repeats: 2, seed: 101 };
  const first = buildTrialSchedule(options);
  const second = buildTrialSchedule(options);
  assert.deepEqual(first, second);
  assert.equal(first.length, 24);
  const blocks = new Map();
  for (const trial of first) {
    const key = `${trial.blockId}`;
    blocks.set(key, [...(blocks.get(key) || []), trial]);
  }
  assert.equal(blocks.size, 8);
  for (const entries of blocks.values()) {
    assert.deepEqual(entries.map((row) => row.mode).sort(), ["s0", "s1", "s2"]);
    assert.equal(new Set(entries.map((row) => row.blockSeed)).size, 1);
    const requests = entries.map((row) => JSON.stringify(buildWorkloadRequests({ pattern: row.pattern, count: row.concurrency, seed: row.blockSeed, baseDate: "2030-02-01", roomCount: 80, guestCount: 500 })));
    assert.equal(new Set(requests).size, 1);
  }
});

test("workload patterns represent hotspot, mixed, and distributed request shapes", () => {
  const base = { count: 50, seed: "same-block", baseDate: "2030-02-01", roomCount: 80, guestCount: 500 };
  const hotspot = buildWorkloadRequests({ ...base, pattern: "hotspot" });
  const mixed = buildWorkloadRequests({ ...base, pattern: "mixed" });
  const distributed = buildWorkloadRequests({ ...base, pattern: "distributed" });
  assert.ok(hotspot.every((row) => row.room_id === 1 && row.check_in === base.baseDate && row.check_out === "2030-02-03"));
  assert.equal(mixed.filter((row) => row.room_id === 1 && row.check_in === base.baseDate && row.check_out === "2030-02-03").length, 15);
  assert.ok(new Set(distributed.map((row) => `${row.room_id}|${row.check_in}|${row.check_out}`)).size > 1);
  assert.ok(distributed.every((row) => row.user_id >= 1 && row.user_id <= 500 && row.room_id >= 1 && row.room_id <= 80));
});

test("overlap metric uses half-open intervals and distinguishes pair count from conflicted bookings", () => {
  const touching = [
    { id: 1, room_id: 1, check_in: "2030-01-01", check_out: "2030-01-03", status: "confirmed" },
    { id: 2, room_id: 1, check_in: "2030-01-03", check_out: "2030-01-04", status: "confirmed" },
  ];
  assert.equal(compareBookingRows(touching, new Set([2])).pairs.length, 0);
  const overlapping = [
    ...touching,
    { id: 3, room_id: 1, check_in: "2030-01-02", check_out: "2030-01-04", status: "confirmed" },
  ];
  const measured = compareBookingRows(overlapping, new Set([3]));
  assert.equal(measured.pairs.length, 2);
  assert.deepEqual([...measured.conflictedNewBookingIds], [3]);
  assert.equal(consistencyPercent({ acceptedCount: 2, matchingPersistedCount: 2, totalBookings: 12, invalidBookings: 0 }), 100);
  assert.equal(consistencyPercent({ acceptedCount: 2, matchingPersistedCount: 1, totalBookings: 12, invalidBookings: 0 }), 50);
});

test("latency percentiles and confidence intervals are reproducible and correctly shaped", () => {
  assert.equal(percentile([3, 1, 4, 2], 0.5), 2);
  assert.equal(sampleStandardDeviation([2, 4, 6]), 2);
  const interval = confidenceInterval95([20, 21, 19, 22, 18]);
  assert.equal(interval.n, 5);
  assert.ok(interval.lower <= interval.mean && interval.mean <= interval.upper);
  const df29Critical = confidenceInterval95(Array.from({ length: 30 }, (_, index) => index + 1));
  assert.ok(df29Critical.upper - df29Critical.mean > 2.04 * df29Critical.standard_deviation / Math.sqrt(30) - 0.0001);
  const df149 = confidenceInterval95(Array.from({ length: 150 }, (_, index) => index + 1));
  assert.ok(df149.upper - df149.mean > 1.975 * df149.standard_deviation / Math.sqrt(150));
  assert.ok(df149.upper - df149.mean < 1.978 * df149.standard_deviation / Math.sqrt(150));
  const summary = summarizeTrials([
    { strategy: "s0", concurrency_level: 10, workload_pattern: "hotspot", double_booking_rate_percent: 100, consistency_percent: 100, mean_latency_ms: 20, p95_latency_ms: 30, throughput_requests_per_second: 20, request_count: 10, accepted_count: 10, overlap_pair_count: 45, unexpected_response_count: 0 },
    { strategy: "s0", concurrency_level: 10, workload_pattern: "hotspot", double_booking_rate_percent: 100, consistency_percent: 100, mean_latency_ms: 22, p95_latency_ms: 32, throughput_requests_per_second: 18, request_count: 10, accepted_count: 10, overlap_pair_count: 45, unexpected_response_count: 0 },
  ]);
  assert.equal(summary[0].repetitions, 2);
  assert.equal(summary[0].mean_double_booking_rate_percent, 100);
});

test("CSV round-trip preserves quotes, commas, and newlines", () => {
  const input = [{ name: 'Nafis, "guest"', note: "line 1\nline 2", value: 4 }, { name: "plain", note: "", value: 0 }];
  const csv = stringifyCsv(input, ["name", "note", "value"]);
  assert.deepEqual(parseCsv(csv), input.map((row) => ({ ...row, value: String(row.value) })));
});

test("strict research runner isolates DB, forbids public target, stores raw request rows, and hashes artefacts", async () => {
  const runner = await read("research/v4/run-experiment.mjs");
  const suite = await read("research/v4/run-experiment-suite.sh");
  const validator = await read("research/v4/validate-run.mjs");
  assert.match(runner, /DB_NAME !== REQUIRED_DB/);
  assert.match(runner, /research database host must be loopback/);
  assert.match(runner, /redirect: "error"/);
  assert.match(runner, /health\.body\?\.database !== "mysql"/);
  assert.match(runner, /health\.body\?\.database_name !== REQUIRED_DB/);
  assert.match(runner, /health\.body\?\.database_identity !== databaseIdentity/);
  assert.match(runner, /health\.body\?\.booking_transaction_isolation !== "READ-COMMITTED"/);
  assert.match(runner, /environment\.application\.booking_transaction_isolation = health\.body\.booking_transaction_isolation/);
  assert.match(runner, /research\/v4\/local-api\.mjs/);
  assert.match(runner, /research\/v4\/local-db-identity\.mjs/);
  assert.match(runner, /public tunnels and remote hosts are forbidden/);
  assert.match(runner, /request-level\.csv/);
  assert.match(runner, /artifact_sha256/);
  assert.match(runner, /copyFile.*package-lock\.json/s);
  assert.match(runner, /source-manifest\.json/);
  assert.match(runner, /THESIS-PROTOCOL\.md/);
  assert.match(suite, /node --env-file=\.env research\/v4\/local-server\.mjs/);
  const localServer = await read("research/v4/local-server.mjs");
  assert.match(localServer, /const hostname = "127\.0\.0\.1"/);
  assert.match(localServer, /DB_NAME !== "hotel_booking_research_v4"/);
  assert.match(localServer, /\.listen\(port, hostname\)/);
  assert.match(localServer, /dev: process\.env\.NODE_ENV !== "production"/);
  assert.match(localServer, /req\.socket\.remoteAddress !== hostname/);
  assert.match(suite, /DB_NAME=hotel_booking_research_v4/);
  assert.match(suite, /NAWASENA_RESEARCH_MODE=true NODE_ENV=production/);
  assert.doesNotMatch(suite, /ngrok http|next dev/);
  assert.match(validator, /package-lock SHA-256 is missing/);
  assert.match(validator, /s2 contains an overlap pair/);
  assert.match(validator, /analysis output hash mismatch/);
});

test("production research exception requires local host, explicit flag, and exact isolated DB", async () => {
  const proxy = await read("proxy.ts");
  assert.match(proxy, /NAWASENA_RESEARCH_MODE === "true"/);
  assert.match(proxy, /DB_NAME === "hotel_booking_research_v4"/);
  assert.match(proxy, /localRequest/);
  assert.match(proxy, /pathname === "\/api\/reset"/);
  assert.match(proxy, /process\.env\.NODE_ENV === "production" \|\| !localRequest/);
});


test("research seeding and preparation are hard-pinned to the isolated database", async () => {
  const seed = await read("research/v4/seed-research-db.mjs");
  const prepare = await read("research/v4/prepare-database.sh");
  const suite = await read("research/v4/run-experiment-suite.sh");
  assert.match(seed, /DB_NAME !== REQUIRED_DB/);
  assert.match(seed, /hotel_booking_research_v4/);
  assert.match(prepare, /RESEARCH_DB_NAME="hotel_booking_research_v4"/);
  assert.match(prepare, /Only the isolated research database will be reseeded|research DB/);
  assert.match(suite, /npm ci --no-audit --no-fund/);
  assert.match(suite, /strict research run without a resolved dependency snapshot/);
  assert.match(suite, /node --env-file=\.env research\/v4\/local-server\.mjs/);
  assert.match(await read("research/v4/local-server.mjs"), /\.listen\(port, hostname\)/);
});

test("dataset manifests are checksummed and the generator does not label data as observed", async () => {
  const generator = await read("research/v4/generate-dataset.mjs");
  const validator = await read("research/v4/validate-dataset.mjs");
  const protocol = await read("research/v4/THESIS-PROTOCOL.md");
  assert.match(generator, /synthetic: true/);
  assert.match(generator, /output_files: checksums/);
  assert.match(validator, /checksum mismatch/);
  assert.match(validator, /baseline contains/);
  assert.match(protocol, /bukan rekaman pelanggan/);
  assert.match(protocol, /Threats to validity/);
});

test("research seed and preparation reject remote DB hosts before destructive work", async () => {
  for (const host of [undefined, "localhost", "127.0.0.1", "::1"]) {
    assert.doesNotThrow(() => assertLocalResearchDbHost({ DB_HOST: host }));
  }
  for (const host of ["example.invalid", "192.0.2.1", "0.0.0.0"]) {
    assert.throws(() => assertLocalResearchDbHost({ DB_HOST: host }), /loopback/);
  }
  const seed = await read("research/v4/seed-research-db.mjs");
  const hostGuard = seed.indexOf("assertLocalResearchDbHost();");
  assert.ok(hostGuard >= 0 && hostGuard < seed.indexOf("const pool = createStandalonePool()"));
  const identityGuard = seed.indexOf("await readResearchIdentity(connection);");
  assert.ok(identityGuard >= 0 && identityGuard < seed.indexOf("await connection.beginTransaction()"));
  const prepare = await read("research/v4/prepare-database.sh");
  const prepareGuard = prepare.indexOf("assertLocalResearchDbHost();");
  assert.ok(prepareGuard >= 0 && prepareGuard < prepare.indexOf("sudo mysql --protocol=SOCKET"));
  assert.doesNotMatch(prepare, /(?:^|\|\s*)sudo mysql(?! --protocol=SOCKET --host=localhost)/m);
});

test("new V4 evidence requires matching database identity and isolated runtime source hashes", () => {
  const source = Object.fromEntries(["local-server", "local-api", "local-db-identity", "local-verify"]
    .map((name) => ["research/v4/" + name + ".mjs", "a".repeat(64)]));
  const environment = { database: { identity_sha256: "b".repeat(64) },
    application: { node_env: "production" }, source_sha256: source };
  const profile = { environment: structuredClone(environment), source_sha256: { ...source } };
  const manifest = { source_sha256: { ...source } };
  assert.doesNotThrow(() => assertCapturedResearchIdentity(profile, manifest, environment));
  const wrong = structuredClone(environment);
  wrong.database.identity_sha256 = "c".repeat(64);
  assert.throws(() => assertCapturedResearchIdentity(profile, manifest, wrong), /identity/);
  const missing = structuredClone(manifest);
  delete missing.source_sha256["research/v4/local-api.mjs"];
  assert.throws(() => assertCapturedResearchIdentity(profile, missing, environment), /source hash/);
  const development = structuredClone(environment);
  development.application.node_env = "development";
  assert.throws(() => assertCapturedResearchIdentity(profile, manifest, development), /production mode/);
});

test("V4 does not require historical V3 observations and retains mandatory final analysis validation", async () => {
  const suite = await read("research/v4/run-experiment-suite.sh");
  const validator = await read("research/v4/validate-run.mjs");
  const pkg = JSON.parse(await read("package.json"));
  assert.equal(pkg.scripts["test:results"], "node tests/scripts/validate-results.mjs");
  assert.doesNotMatch(suite, /^\s*npm run test:results\s*$/m);
  assert.match(suite, /npm run quality:all/);
  const first = suite.indexOf('node research/v4/validate-run.mjs "$RUN_DIR"');
  const analysis = suite.indexOf('node research/v4/analyze-results.mjs "$RUN_DIR"');
  const final = suite.indexOf('node research/v4/validate-run.mjs "$RUN_DIR" --require-analysis');
  assert.ok(first >= 0 && first < analysis && analysis < final);
  assert.match(validator, /assertCapturedResearchIdentity\(profile, sourceManifest, environmentFile\)/);
  assert.match(validator, /analysis manifest is required after analysis/);
  assert.match(validator, /analysis manifest lacks hash/);
  assert.match(validator, /s2 contains an overlap pair/);
});
