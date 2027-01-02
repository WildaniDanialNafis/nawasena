#!/usr/bin/env node
import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { resolve, basename, dirname } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { createStandalonePool } from "../../scripts/db-config.mjs";
import { readResearchIdentity } from "./local-db-identity.mjs";
import { THESIS_LAUNCH_FILE, THESIS_LAUNCH_SOURCES, assertThesisLaunchEvidence } from "./lib/thesis-launch-evidence.mjs";
import { buildTrialSchedule, buildWorkloadRequests } from "./lib/experiment-design.mjs";
import { compareBookingRows, consistencyPercent, percentile, rounded } from "./lib/metrics.mjs";
import { stringifyCsvRows } from "./lib/csv.mjs";
import { STATE_EVIDENCE_FILE, STATE_EVIDENCE_VERSION, assertTrialState, encodeStateRecord, sha256StateArchive } from "./lib/state-evidence.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REQUIRED_DB = "hotel_booking_research_v4";
const PROFILE = process.env.RESEARCH_PROFILE || "thesis";
const RUN_DIR = resolve(process.env.RESEARCH_RUN_DIR || "research/v4/runs/manual-run");
const DATASET_PATH = resolve(process.env.RESEARCH_DATASET_JSON || resolve(RUN_DIR, "dataset/dataset.json"));
const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
const BASE_SEED = Number(process.env.RESEARCH_SEED || 20261019);
const S1_DELAY_MS = Number.parseInt(process.env.S1_RACE_DELAY_MS || "50", 10);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || "30000");
const STRATEGIES = (process.env.RESEARCH_MODES || "s0,s1,s2").split(",").map((value) => value.trim()).filter(Boolean);
const USER_COUNTS = (process.env.RESEARCH_USERS || (PROFILE === "pilot" ? "10,50" : "1,10,50,100,200")).split(",").map(Number);
const PATTERNS = (process.env.RESEARCH_PATTERNS || (PROFILE === "pilot" ? "hotspot,mixed" : "hotspot,mixed,distributed")).split(",").map((value) => value.trim()).filter(Boolean);
const REPEATS = Number(process.env.RESEARCH_REPEATS || (PROFILE === "pilot" ? 2 : 30));
const RUN_ID = basename(RUN_DIR).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) || `research-${randomUUID().slice(0, 8)}`;
const TRIAL_COLUMNS = [
  "run_id", "trial_id", "block_id", "order_index", "strategy", "workload_pattern", "concurrency_level", "repetition", "random_seed",
  "started_at_utc", "finished_at_utc", "request_count", "accepted_count", "conflict_response_count", "room_unavailable_response_count", "other_409_response_count", "unexpected_response_count",
  "overlap_pair_count", "conflicted_new_booking_count", "double_booking_rate_percent", "consistency_percent",
  "mean_latency_ms", "median_latency_ms", "p95_latency_ms", "throughput_requests_per_second",
];
const REQUEST_COLUMNS = [
  "run_id", "trial_id", "block_id", "order_index", "strategy", "workload_pattern", "concurrency_level", "repetition", "random_seed",
  "request_number", "user_id", "room_id", "check_in", "check_out", "http_status", "response_code", "booking_id", "latency_ms", "accepted",
];

function nowSql() { return new Date().toISOString().replace("T", " ").replace("Z", ""); }
function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function digestFile(path) { return readFile(path).then((bytes) => sha256(bytes)); }
function numericSeed(text) { return Number.parseInt(sha256(String(text)).slice(0, 8), 16) >>> 0; }
function safeJson(value) { return JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item); }
function requireConfig() {
  if (!existsSync(resolve(ROOT, "package-lock.json"))) throw new Error("STRICT RESEARCH REFUSED: package-lock.json is required. Run npm install on this machine first, then retain the generated lockfile.");
  if (PROFILE !== "thesis" && PROFILE !== "pilot") throw new Error("RESEARCH_PROFILE must be thesis or pilot.");
  if (process.env.DB_NAME !== REQUIRED_DB) throw new Error(`REFUSED: DB_NAME must be exactly ${REQUIRED_DB}. Never run destructive experiments on hotel_booking.`);
  if (!["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST || "127.0.0.1")) throw new Error("REFUSED: research database host must be loopback.");
  const url = new URL(BASE_URL);
  if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname)) throw new Error("REFUSED: experiment target must be localhost; public tunnels and remote hosts are forbidden.");
  if (url.protocol !== "http:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("REFUSED: experiment target must be a plain loopback HTTP origin.");
  if (!Number.isInteger(BASE_SEED) || BASE_SEED < 1 || BASE_SEED > 4294967295) throw new Error("RESEARCH_SEED must be an integer from 1 to 4294967295.");
  if (!Number.isInteger(S1_DELAY_MS) || S1_DELAY_MS < 0 || S1_DELAY_MS > 1000) throw new Error("S1_RACE_DELAY_MS must be between 0 and 1000.");
  if (!Number.isInteger(REQUEST_TIMEOUT_MS) || REQUEST_TIMEOUT_MS < 1000 || REQUEST_TIMEOUT_MS > 600000) throw new Error("REQUEST_TIMEOUT_MS must be 1000–600000 ms.");
  if (PROFILE === "thesis" && (REPEATS !== 30 || STRATEGIES.join(",") !== "s0,s1,s2" || USER_COUNTS.join(",") !== "1,10,50,100,200" || PATTERNS.join(",") !== "hotspot,mixed,distributed")) {
    throw new Error("Strict thesis profile requires modes s0,s1,s2; users 1,10,50,100,200; patterns hotspot,mixed,distributed; and 30 repetitions. Use RESEARCH_PROFILE=pilot for short smoke trials.");
  }
  if (new Set(STRATEGIES).size !== STRATEGIES.length || STRATEGIES.some((mode) => !["s0", "s1", "s2"].includes(mode))) throw new Error("RESEARCH_MODES contains invalid or duplicate strategies.");
  if (new Set(USER_COUNTS).size !== USER_COUNTS.length || USER_COUNTS.some((count) => !Number.isInteger(count) || count < 1 || count > 200)) throw new Error("RESEARCH_USERS must contain unique integer request counts from 1 to 200.");
  if (new Set(PATTERNS).size !== PATTERNS.length || PATTERNS.some((pattern) => !["hotspot", "mixed", "distributed"].includes(pattern))) throw new Error("RESEARCH_PATTERNS contains invalid or duplicate patterns.");
  if (!Number.isInteger(REPEATS) || REPEATS < 1 || REPEATS > 100) throw new Error("RESEARCH_REPEATS must be 1–100.");
  if (PROFILE === "thesis" && REPEATS < 30) throw new Error("Thesis profile requires at least 30 repetitions per cell.");
}

async function shaSourceFiles(datasetPath) {
  const sourcePaths = [
    "app/api/booking/route.ts", "app/api/availability/route.ts", "app/api/health/route.ts", "app/api/verify/route.ts", "app/api/reset/route.ts",
    "db/schema.sql", "db/rbac-schema.sql", "MIDTRANS-PAYMENT-SCHEMA.sql", "GUEST-EXPERIENCE-SCHEMA.sql",
    "lib/booking-validation.ts", "lib/db.ts", "scripts/db-config.mjs", "scripts/smoke-test.mjs", "next.config.ts", "proxy.ts",
    "research/v4/schema-additions.sql", "research/v4/prepare-database.sh", "research/v4/run-experiment-suite.sh", "research/v4/run-ci-pilot.sh", ".github/workflows/ci.yml", "research/v4/generate-dataset.mjs", "research/v4/validate-dataset.mjs", "research/v4/seed-research-db.mjs",
    "research/v4/local-server.mjs", "research/v4/local-verify.mjs", "research/v4/local-api.mjs", "research/v4/local-db-identity.mjs",
    "research/v4/run-experiment.mjs", "research/v4/validate-run.mjs", "research/v4/analyze-results.mjs", "research/v4/lib/csv.mjs", "research/v4/lib/experiment-design.mjs", "research/v4/lib/request-evidence.mjs", "research/v4/lib/state-evidence.mjs", "research/v4/lib/ci-auth.mjs", "research/v4/lib/metrics.mjs", "research/v4/lib/statistics.mjs",
    "research/v4/THESIS-PROTOCOL.md", "research/v4/DATA-DICTIONARY.md", "research/v4/REFERENCES.md", "research/v4/REFERENCES.bib",
    "package.json", "package-lock.json", ...THESIS_LAUNCH_SOURCES,
  ];
  const output = {};
  for (const relative of sourcePaths) {
    const path = resolve(ROOT, relative);
    try { output[relative] = await digestFile(path); }
    catch (error) {
      if (relative !== "package-lock.json") throw error;
      output[relative] = null;
    }
  }
  output["dataset:dataset.json"] = await digestFile(datasetPath);
  return output;
}

async function readEnvironment(pool, dataset, config, sourceHashes) {
  const [databaseRows] = await pool.query(`SELECT VERSION() AS mysql_version, @@version_comment AS mysql_flavor, @@transaction_isolation AS isolation_level, @@sql_mode AS sql_mode, @@max_connections AS max_connections, @@time_zone AS session_time_zone, @@system_time_zone AS system_time_zone, @@character_set_database AS character_set_database, @@collation_database AS collation_database, DATABASE() AS database_name`);
  const packageJson = JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf8"));
  const installedPackages = {};
  for (const name of ["next", "react", "react-dom", "mysql2", "typescript", "eslint"]) {
    try { installedPackages[name] = JSON.parse(await readFile(resolve(ROOT, "node_modules", name, "package.json"), "utf8")).version; }
    catch { installedPackages[name] = "not-installed"; }
  }
  let distro = "unknown";
  try { distro = (await readFile("/etc/os-release", "utf8")).split("\n").find((line) => line.startsWith("PRETTY_NAME="))?.split("=").slice(1).join("=").replace(/^"|"$/g, "") || distro; } catch { /* Non-Linux environment. */ }
  let cpuModel = os.cpus()[0]?.model || "unknown";
  let npmVersion = "unknown";
  try { npmVersion = execFileSync("npm", ["--version"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim(); } catch { /* The runner records unknown rather than inventing a version. */ }
  const environment = {
    captured_at_utc: new Date().toISOString(),
    operating_system: { platform: os.platform(), release: os.release(), architecture: os.arch(), distribution: distro },
    hardware: { logical_cpu_count: os.cpus().length, cpu_model: cpuModel, total_memory_bytes: os.totalmem(), free_memory_bytes_at_capture: os.freemem(), load_average_at_capture: os.loadavg() },
    runtime: { node: process.version, npm_version: npmVersion, npm_user_agent: process.env.npm_config_user_agent || null, packages: installedPackages, package_manifest_version: packageJson.version, package_lock_sha256: sourceHashes["package-lock.json"] },
    database: databaseRows[0],
    application: { node_env: process.env.NODE_ENV || "development", bind_mode: "localhost-only", base_url: BASE_URL, db_pool_size: Number(process.env.DB_POOL_SIZE || 20), s1_race_delay_ms: S1_DELAY_MS, request_timeout_ms: REQUEST_TIMEOUT_MS },
    dataset: { dataset_id: dataset.dataset_id, seed: dataset.seed, profile: dataset.profile, experiment_reserved_slot: dataset.experiment_reserved_slot },
    protocol: { version: "4.0.0", profile: PROFILE, factors: config, request_model: "one concurrent burst per trial; not a sustained open-loop production traffic model" },
    source_sha256: sourceHashes,
  };
  try { environment.git_commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim(); }
  catch { environment.git_commit = null; }
  return environment;
}

async function fetchJson(path, options = {}) {
  const started = performance.now();
  try {
    const response = await fetch(`${BASE_URL}${path}`, { ...options, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { code: "NON_JSON_RESPONSE" }; }
    return { status: response.status, body, latency: performance.now() - started };
  } catch (error) {
    return { status: 0, body: { code: "NETWORK_ERROR", message: error instanceof Error ? error.message : "unknown" }, latency: performance.now() - started };
  }
}

async function resetToSnapshot(pool, expectedRows) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("DELETE FROM bookings");
    await connection.query(`INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, created_at)
      SELECT source_booking_id, user_id, room_id, check_in, check_out, status, created_at
      FROM research_v4_booking_fixtures ORDER BY source_booking_id`);
    const [rows] = await connection.query("SELECT COUNT(*) AS total FROM bookings");
    if (Number(rows[0]?.total) !== expectedRows) throw new Error(`Baseline restore mismatch: ${rows[0]?.total}/${expectedRows}.`);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

async function captureBookingState(pool) {
  const [rows] = await pool.query(`SELECT b.id, b.user_id, b.room_id,
    DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in, DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
    b.status, DATE_FORMAT(b.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
    (u.id IS NOT NULL) AS user_exists, (r.id IS NOT NULL) AS room_exists
    FROM bookings b LEFT JOIN users u ON u.id=b.user_id LEFT JOIN rooms r ON r.id=b.room_id ORDER BY b.id`);
  return rows.map((row) => ({ ...row, id: Number(row.id), user_id: Number(row.user_id), room_id: Number(row.room_id),
    user_exists: Number(row.user_exists), room_exists: Number(row.room_exists) }));
}

async function inspectAfterTrial(pool, responses) {
  const accepted = responses.filter((response) => response.http_status === 201 && Number.isSafeInteger(response.booking_id) && response.booking_id > 0);
  const ids = accepted.map((response) => response.booking_id);
  const uniqueIds = [...new Set(ids)];
  const idMultiplicity = new Map();
  for (const id of ids) idMultiplicity.set(id, (idMultiplicity.get(id) || 0) + 1);
  let persisted = [];
  if (uniqueIds.length) {
    const [rows] = await pool.execute(`SELECT id, user_id, room_id, DATE_FORMAT(check_in, '%Y-%m-%d') AS check_in,
      DATE_FORMAT(check_out, '%Y-%m-%d') AS check_out, status FROM bookings WHERE id IN (${uniqueIds.map(() => "?").join(",")})`, uniqueIds);
    persisted = rows;
  }
  const persistedById = new Map(persisted.map((row) => [Number(row.id), row]));
  const matchingPersistedCount = accepted.filter((response) => {
    const row = persistedById.get(response.booking_id);
    return idMultiplicity.get(response.booking_id) === 1 && row && row.status === "confirmed"
      && Number(row.user_id) === response.user_id && Number(row.room_id) === response.room_id
      && row.check_in === response.check_in && row.check_out === response.check_out;
  }).length;
  const [integrityRows] = await pool.query(`SELECT COUNT(*) AS total_count,
    COALESCE(SUM(CASE WHEN b.check_out <= b.check_in OR u.id IS NULL OR r.id IS NULL THEN 1 ELSE 0 END),0) AS invalid_count
    FROM bookings b LEFT JOIN users u ON u.id=b.user_id LEFT JOIN rooms r ON r.id=b.room_id`);
  const [confirmedRows] = await pool.query(`SELECT id, user_id, room_id, DATE_FORMAT(check_in, '%Y-%m-%d') AS check_in,
    DATE_FORMAT(check_out, '%Y-%m-%d') AS check_out, status FROM bookings WHERE status='confirmed' ORDER BY room_id, check_in, id`);
  const newIds = new Set(uniqueIds);
  const overlaps = compareBookingRows(confirmedRows, newIds);
  return {
    acceptedCount: accepted.length,
    matchingPersistedCount,
    totalBookings: Number(integrityRows[0]?.total_count || 0),
    invalidBookings: Number(integrityRows[0]?.invalid_count || 0),
    overlapPairCount: overlaps.pairs.length,
    conflictedNewBookingCount: overlaps.conflictedNewBookingIds.size,
    consistencyPercent: consistencyPercent({
      acceptedCount: accepted.length,
      matchingPersistedCount,
      totalBookings: Number(integrityRows[0]?.total_count || 0),
      invalidBookings: Number(integrityRows[0]?.invalid_count || 0),
    }),
  };
}

async function main() {
  requireConfig();
  // Refuse a direct thesis invocation without the disposable launch contract
  // before opening a database connection. The pilot path remains unchanged.
  let thesisLaunch = null;
  let thesisLaunchHash = null;
  if (PROFILE === "thesis") {
    if (["run-manifest.json", "run-status.json", "trial-level.csv", "trial-level.csv.partial",
      "request-level.csv", "request-level.csv.partial", STATE_EVIDENCE_FILE, STATE_EVIDENCE_FILE + ".partial",
      "package-lock.json", "protocol", "environment.json", "source-manifest.json", "analysis-manifest.json"]
      .some((name) => existsSync(resolve(RUN_DIR, name)))) {
      throw new Error("Thesis run directory already contains run evidence; choose a new directory.");
    }
    const dataset = JSON.parse(await readFile(DATASET_PATH, "utf8"));
    const bytes = await readFile(resolve(RUN_DIR, THESIS_LAUNCH_FILE));
    thesisLaunch = JSON.parse(bytes);
    thesisLaunchHash = sha256(bytes);
    const uuid = process.env.NAWASENA_RESEARCH_CI_UUID || "";
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid)
        || !process.env.NAWASENA_RESEARCH_CI_PUBLIC_KEY || process.env.DB_HOST !== "127.0.0.1"
        || process.env.DB_USER !== "research_ci" || BASE_URL !== "http://127.0.0.1:3100"
        || BASE_SEED !== 20261019 || S1_DELAY_MS !== 50 || REQUEST_TIMEOUT_MS !== 30000
        || process.env.DB_POOL_SIZE !== "20") {
      throw new Error("Thesis requires the frozen disposable local launch configuration.");
    }
    const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    if (execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: ROOT, encoding: "utf8" }).trim()) {
      throw new Error("Thesis requires a clean source checkout.");
    }
    assertThesisLaunchEvidence(thesisLaunch, { gitCommit, dataset,
      databaseIdentity: createHash("sha256").update(REQUIRED_DB).update("\0").update(uuid.toLowerCase()).digest("hex") });
  }
  await mkdir(RUN_DIR, { recursive: true });
  // Capture reproducibility inputs immediately, including for a failed/partial run.
  await copyFile(resolve(ROOT, "package-lock.json"), resolve(RUN_DIR, "package-lock.json"));
  const initialProtocolDir = resolve(RUN_DIR, "protocol");
  await mkdir(initialProtocolDir, { recursive: true });
  for (const relative of ["THESIS-PROTOCOL.md", "DATA-DICTIONARY.md", "REFERENCES.md", "REFERENCES.bib"]) {
    await copyFile(resolve(ROOT, "research/v4", relative), resolve(initialProtocolDir, relative));
  }
  const dataset = JSON.parse(await readFile(DATASET_PATH, "utf8"));
  if (dataset.synthetic !== true) throw new Error("Refusing dataset not explicitly marked synthetic.");
  const pool = createStandalonePool();
  const startedAt = new Date();
  let runInserted = false;
  let finishedSuccessfully = false;
  const trialPartial = resolve(RUN_DIR, "trial-level.csv.partial");
  const requestPartial = resolve(RUN_DIR, "request-level.csv.partial");
  const finalTrialPath = resolve(RUN_DIR, "trial-level.csv");
  const finalRequestPath = resolve(RUN_DIR, "request-level.csv");
  const statePartial = resolve(RUN_DIR, STATE_EVIDENCE_FILE + ".partial");
  const finalStatePath = resolve(RUN_DIR, STATE_EVIDENCE_FILE);
  let runStatus = "failed";

  const factors = { strategies: STRATEGIES, concurrency_levels: USER_COUNTS, workloads: PATTERNS, repetitions: REPEATS, seed: BASE_SEED, randomized_complete_blocks: true };
  try {
    const [databaseNameRows] = await pool.query("SELECT DATABASE() AS name");
    if (databaseNameRows[0]?.name !== REQUIRED_DB) throw new Error("Connected database did not match the hard research database guard.");
    const databaseIdentity = await readResearchIdentity(pool);
    const [dbEnvironmentRows] = await pool.query("SELECT VERSION() AS mysql_version, @@sql_mode AS sql_mode");
    const mysqlVersion = String(dbEnvironmentRows[0]?.mysql_version || "");
    const sqlModes = String(dbEnvironmentRows[0]?.sql_mode || "").split(",");
    if (!/^8\./.test(mysqlVersion)) throw new Error(`Strict V4 research protocol requires MySQL 8.x; connected server reports ${mysqlVersion || "unknown"}.`);
    if (!sqlModes.includes("STRICT_TRANS_TABLES") && !sqlModes.includes("STRICT_ALL_TABLES")) throw new Error("Strict V4 research protocol requires STRICT_TRANS_TABLES or STRICT_ALL_TABLES in @@sql_mode.");
    const [counts] = await pool.query(`SELECT
      (SELECT COUNT(*) FROM rooms) AS rooms_count,
      (SELECT COUNT(*) FROM research_v4_guest_profiles) AS guests_count,
      (SELECT COUNT(*) FROM research_v4_booking_fixtures) AS fixture_count`);
    if (Number(counts[0]?.rooms_count) !== dataset.rooms.length
        || Number(counts[0]?.guests_count) !== dataset.guests.length
        || Number(counts[0]?.fixture_count) !== dataset.baseline_bookings.length) {
      throw new Error(`Research DB fixture counts do not match dataset: ${safeJson(counts[0])}. Run seed-research-db.mjs again.`);
    }
    const [baselineOverlap] = await pool.query(`SELECT COUNT(*) AS pair_count FROM bookings a JOIN bookings b ON a.room_id=b.room_id AND a.id<b.id
      WHERE a.status='confirmed' AND b.status='confirmed' AND a.check_in < b.check_out AND b.check_in < a.check_out`);
    if (Number(baselineOverlap[0]?.pair_count) !== 0) throw new Error("Current baseline is not overlap-free; re-seed the isolated research database.");

    const health = await fetchJson("/api/health");
    if (health.status !== 200 || health.body?.success !== true || health.body?.status !== "ready" || health.body?.version !== "4.0.1"
        || health.body?.database !== "mysql" || health.body?.database_name !== REQUIRED_DB
        || health.body?.database_identity !== databaseIdentity || health.body?.node_env !== "production"
        || health.body?.booking_transaction_isolation !== "READ-COMMITTED") {
      throw new Error(`Local application readiness/database identity failed (${health.status}; ${health.body?.version || "no version"}). Start application V4.0.1 locally with DB_NAME=${REQUIRED_DB}.`);
    }
    const sourceHashes = await shaSourceFiles(DATASET_PATH);
    const environment = await readEnvironment(pool, dataset, factors, sourceHashes);
    environment.database.identity_sha256 = databaseIdentity;
    environment.application.node_env = health.body.node_env;
    // The runner pool and the booking API pool are distinct sessions.
    environment.application.booking_transaction_isolation = health.body.booking_transaction_isolation;
    if (thesisLaunch) {
      assertThesisLaunchEvidence(thesisLaunch, { gitCommit: environment.git_commit, dataset, databaseIdentity });
      if (!/^8\.4\./.test(mysqlVersion)) throw new Error("Thesis requires MySQL 8.4.");
    }

    const [existingRun] = await pool.execute("SELECT run_id FROM research_v4_runs WHERE run_id=? LIMIT 1", [RUN_ID]);
    if (existingRun.length) throw new Error(`Run ID already exists in DB: ${RUN_ID}. Choose a new RESEARCH_RUN_DIR.`);
    await pool.execute(`INSERT INTO research_v4_runs (run_id, protocol_version, dataset_id, started_at, run_status, configuration, environment, source_sha256)
      VALUES (?, '4.0.0', ?, ?, 'running', ?, ?, ?)`, [RUN_ID, dataset.dataset_id, nowSql(), safeJson(factors), safeJson(environment), safeJson(sourceHashes)]);
    runInserted = true;
    await writeFile(trialPartial, `${TRIAL_COLUMNS.join(",")}\n`, "utf8");
    await writeFile(requestPartial, `${REQUEST_COLUMNS.join(",")}\n`, "utf8");
    await writeFile(statePartial, Buffer.alloc(0), { flag: "wx" });

    const schedule = buildTrialSchedule({ modes: STRATEGIES, userCounts: USER_COUNTS, patterns: PATTERNS, repeats: REPEATS, seed: BASE_SEED });
    console.log(`Research V4 run: ${RUN_ID}`);
    console.log(`Profile=${PROFILE}; trials=${schedule.length}; dataset=${dataset.dataset_id}; target=${BASE_URL}; DB=${REQUIRED_DB}`);
    console.log(`Baseline=${dataset.baseline_bookings.length} reservations; rooms=${dataset.rooms.length}; guests=${dataset.guests.length}; occupancy=${dataset.profile.confirmed_occupancy_percent}%.`);
    console.log("Data is synthetic. Requests are burst-concurrent. The target is localhost; no ngrok/public URL is allowed.");

    const resultRows = [];
    for (const trial of schedule) {
      const trialId = `${RUN_ID}-${trial.mode}-${trial.concurrency}-${trial.pattern}-r${trial.repetition}`;
      const randomSeed = numericSeed(trial.blockSeed);
      const bodies = buildWorkloadRequests({ pattern: trial.pattern, count: trial.concurrency, seed: trial.blockSeed, baseDate: dataset.experiment_reserved_slot.check_in, roomCount: dataset.rooms.length, guestCount: dataset.guests.length });
      await resetToSnapshot(pool, dataset.baseline_bookings.length);
      const beforeState = await captureBookingState(pool);
      const startDate = new Date();
      const began = performance.now();
      const responses = await Promise.all(bodies.map(async (body) => {
        const result = await fetchJson(`/api/booking?mode=${trial.mode}`, {
          method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({
            user_id: body.user_id, room_id: body.room_id, check_in: body.check_in, check_out: body.check_out,
          }),
        });
        return {
          ...body,
          http_status: result.status,
          response_code: String(result.body?.code || (result.status === 0 ? "NETWORK_ERROR" : "")),
          booking_id: Number.isSafeInteger(Number(result.body?.booking_id)) && Number(result.body.booking_id) > 0 ? Number(result.body.booking_id) : null,
          latency_ms: rounded(result.latency),
          accepted: result.status === 201,
        };
      }));
      const elapsedSeconds = Math.max((performance.now() - began) / 1000, 0.001);
      const afterState = await captureBookingState(pool);
      const inspection = await inspectAfterTrial(pool, responses);
      const latencies = responses.map((response) => response.latency_ms);
      const acceptedCount = responses.filter((response) => response.http_status === 201).length;
      const conflictResponses = responses.filter((response) => response.http_status === 409 && response.response_code === "BOOKING_CONFLICT").length;
      const roomUnavailableResponses = responses.filter((response) => response.http_status === 409 && response.response_code === "ROOM_UNAVAILABLE").length;
      const other409Responses = responses.filter((response) => response.http_status === 409 && !["BOOKING_CONFLICT", "ROOM_UNAVAILABLE"].includes(response.response_code)).length;
      const unexpectedCount = responses.filter((response) => ![201, 409].includes(response.http_status)).length;
      const averageLatency = latencies.reduce((sum, value) => sum + value, 0) / Math.max(latencies.length, 1);
      const finishedDate = new Date();
      const summary = {
        run_id: RUN_ID, trial_id: trialId, block_id: `${RUN_ID}-${trial.blockId}`, order_index: trial.order_index,
        strategy: trial.mode, workload_pattern: trial.pattern, concurrency_level: trial.concurrency, repetition: trial.repetition, random_seed: randomSeed,
        started_at_utc: startDate.toISOString(), finished_at_utc: finishedDate.toISOString(),
        request_count: responses.length, accepted_count: acceptedCount, conflict_response_count: conflictResponses, room_unavailable_response_count: roomUnavailableResponses, other_409_response_count: other409Responses, unexpected_response_count: unexpectedCount,
        overlap_pair_count: inspection.overlapPairCount, conflicted_new_booking_count: inspection.conflictedNewBookingCount,
        double_booking_rate_percent: acceptedCount ? rounded(inspection.conflictedNewBookingCount / acceptedCount * 100) : 0,
        consistency_percent: inspection.consistencyPercent,
        mean_latency_ms: rounded(averageLatency), median_latency_ms: rounded(percentile(latencies, 0.5)), p95_latency_ms: rounded(percentile(latencies, 0.95)),
        throughput_requests_per_second: rounded(responses.length / elapsedSeconds),
      };
      await pool.execute(`INSERT INTO research_v4_trials (
        trial_id, run_id, block_id, strategy, workload_pattern, concurrency_level, repetition, random_seed, started_at, finished_at,
        request_count, accepted_count, conflict_response_count, room_unavailable_response_count, other_409_response_count, unexpected_response_count, overlap_pair_count, conflicted_new_booking_count,
        double_booking_rate_percent, consistency_percent, mean_latency_ms, median_latency_ms, p95_latency_ms, throughput_requests_per_second
      ) VALUES (${Array.from({ length: 24 }, () => "?").join(",")})`, [
        summary.trial_id, summary.run_id, summary.block_id, summary.strategy, summary.workload_pattern, summary.concurrency_level, summary.repetition, summary.random_seed,
        summary.started_at_utc.replace("T", " ").replace("Z", ""), summary.finished_at_utc.replace("T", " ").replace("Z", ""),
        summary.request_count, summary.accepted_count, summary.conflict_response_count, summary.room_unavailable_response_count, summary.other_409_response_count, summary.unexpected_response_count, summary.overlap_pair_count,
        summary.conflicted_new_booking_count, summary.double_booking_rate_percent, summary.consistency_percent, summary.mean_latency_ms, summary.median_latency_ms,
        summary.p95_latency_ms, summary.throughput_requests_per_second,
      ]);
      const requestRowsForTrial = responses.map((response) => ({
        run_id: RUN_ID, trial_id: trialId, block_id: `${RUN_ID}-${trial.blockId}`, order_index: trial.order_index,
        strategy: trial.mode, workload_pattern: trial.pattern, concurrency_level: trial.concurrency, repetition: trial.repetition, random_seed: randomSeed,
        request_number: response.request_number, user_id: response.user_id, room_id: response.room_id, check_in: response.check_in, check_out: response.check_out,
        http_status: response.http_status, response_code: response.response_code, booking_id: response.booking_id, latency_ms: response.latency_ms, accepted: response.accepted ? 1 : 0,
      }));
      if (requestRowsForTrial.length) {
        const columns = ["trial_id", "request_number", "user_id", "room_id", "check_in", "check_out", "http_status", "response_code", "booking_id", "latency_ms", "accepted"];
        const batchSize = 100;
        for (let offset = 0; offset < requestRowsForTrial.length; offset += batchSize) {
          const batch = requestRowsForTrial.slice(offset, offset + batchSize);
          const placeholders = batch.map(() => `(${columns.map(() => "?").join(",")})`).join(",");
          const values = batch.flatMap((row) => columns.map((column) => row[column]));
          await pool.execute(`INSERT INTO research_v4_request_results (${columns.join(",")}) VALUES ${placeholders}`, values);
        }
      }
      const csvRequests = requestRowsForTrial.map((row) => ({ ...row, order_index: trial.order_index }));
      await appendFile(requestPartial, stringifyCsvRows(csvRequests, REQUEST_COLUMNS), "utf8");
      await appendFile(trialPartial, stringifyCsvRows([summary], TRIAL_COLUMNS), "utf8");
      const stateRecord = { version: STATE_EVIDENCE_VERSION, run_id: RUN_ID, trial_id: trialId,
        order_index: trial.order_index, elapsed_seconds: elapsedSeconds, before: beforeState, after: afterState };
      // Retain raw evidence even if the existing or additional integrity checks fail.
      await appendFile(statePartial, encodeStateRecord(stateRecord));
      assertTrialState({ dataset, trial: summary, requests: requestRowsForTrial, record: stateRecord });
      resultRows.push(summary);
      console.log(`${String(trial.order_index).padStart(4)} | ${trial.mode.padEnd(2)} | ${String(trial.concurrency).padStart(3)} | ${trial.pattern.padEnd(11)} | r${String(trial.repetition).padStart(2)} | accepted ${String(acceptedCount).padStart(3)} | overlap ${String(inspection.overlapPairCount).padStart(5)} | violation ${summary.double_booking_rate_percent}% | consistency ${inspection.consistencyPercent}% | p95 ${summary.p95_latency_ms} ms`);
      if (unexpectedCount > 0) throw new Error(`Trial ${trialId} contained ${unexpectedCount} unexpected status codes. Raw rows were retained; run marked failed.`);
      if (inspection.consistencyPercent < 100) throw new Error(`Trial ${trialId} failed strict persistence/data-integrity consistency (${inspection.consistencyPercent}%). Raw rows were retained; run marked failed.`);
      if (trial.mode === "s2" && inspection.overlapPairCount > 0) throw new Error(`S2 invariant violation in ${trialId}: ${inspection.overlapPairCount} confirmed overlap pairs. Run marked failed.`);
    }

    await rename(trialPartial, finalTrialPath);
    await rename(requestPartial, finalRequestPath);
    await rename(statePartial, finalStatePath);
    const environmentPath = resolve(RUN_DIR, "environment.json");
    await writeFile(environmentPath, `${JSON.stringify(environment, null, 2)}\n`, "utf8");
    // Snapshot exact dependency resolution and the protocol documents beside raw results.
    await copyFile(resolve(ROOT, "package-lock.json"), resolve(RUN_DIR, "package-lock.json"));
    const protocolDir = resolve(RUN_DIR, "protocol");
    await mkdir(protocolDir, { recursive: true });
    for (const relative of ["THESIS-PROTOCOL.md", "DATA-DICTIONARY.md", "REFERENCES.md", "REFERENCES.bib"]) {
      await copyFile(resolve(ROOT, "research/v4", relative), resolve(protocolDir, relative));
    }
    await writeFile(resolve(RUN_DIR, "source-manifest.json"), `${JSON.stringify({ source_sha256: sourceHashes }, null, 2)}\n`, "utf8");
    const artifactHashes = {
      "trial-level.csv": await digestFile(finalTrialPath),
      "request-level.csv": await digestFile(finalRequestPath),
      [STATE_EVIDENCE_FILE]: await sha256StateArchive(finalStatePath),
      "environment.json": await digestFile(environmentPath),
      "source-manifest.json": await digestFile(resolve(RUN_DIR, "source-manifest.json")),
      "package-lock.json": await digestFile(resolve(RUN_DIR, "package-lock.json")),
      "protocol/THESIS-PROTOCOL.md": await digestFile(resolve(protocolDir, "THESIS-PROTOCOL.md")),
      "protocol/DATA-DICTIONARY.md": await digestFile(resolve(protocolDir, "DATA-DICTIONARY.md")),
      "protocol/REFERENCES.md": await digestFile(resolve(protocolDir, "REFERENCES.md")),
      "protocol/REFERENCES.bib": await digestFile(resolve(protocolDir, "REFERENCES.bib")),
      "dataset/dataset.json": await digestFile(DATASET_PATH),
      "dataset/dataset-manifest.json": await digestFile(resolve(dirname(DATASET_PATH), "dataset-manifest.json")),
    };
    if (thesisLaunch) {
      if (await digestFile(resolve(RUN_DIR, THESIS_LAUNCH_FILE)) !== thesisLaunchHash) {
        throw new Error("Thesis launch evidence changed during the run.");
      }
      if (execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim() !== thesisLaunch.git_commit
          || execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: ROOT, encoding: "utf8" }).trim()) {
        throw new Error("Thesis source changed during the run.");
      }
      artifactHashes[THESIS_LAUNCH_FILE] = thesisLaunchHash;
    }
    const completedManifest = {
      status: "completed", run_id: RUN_ID, protocol_version: "4.0.0", profile: PROFILE, dataset_id: dataset.dataset_id,
      started_at_utc: startedAt.toISOString(), finished_at_utc: new Date().toISOString(), trial_count: resultRows.length,
      factors, environment, source_sha256: sourceHashes, artifact_sha256: artifactHashes, state_evidence_version: STATE_EVIDENCE_VERSION,
      output_files: { trial_level_csv: "trial-level.csv", request_level_csv: "request-level.csv", booking_state: STATE_EVIDENCE_FILE, dependency_lock: "package-lock.json", source_manifest: "source-manifest.json", protocol: "protocol/", dataset_json: "dataset/dataset.json" },
      claim_boundary: "These are empirical measurements from this recorded local environment using a synthetic workload. They are not real customer observations, not a certified TPC-C result, and not proof of production capacity.",
    };
    await writeFile(resolve(RUN_DIR, "run-manifest.json"), `${JSON.stringify(completedManifest, null, 2)}\n`, "utf8");
    await pool.execute("UPDATE research_v4_runs SET finished_at=?, run_status='completed', artifact_sha256=? WHERE run_id=?", [nowSql(), safeJson(artifactHashes), RUN_ID]);
    runStatus = "completed";
    finishedSuccessfully = true;
    console.log(`RUN COMPLETE: ${resultRows.length} trials. Data saved under ${RUN_DIR}`);
    console.log("Next steps: run node research/v4/validate-run.mjs <run-directory> and node research/v4/analyze-results.mjs <run-directory>.");
  } catch (error) {
    runStatus = "failed";
    const failure = { status: runStatus, run_id: RUN_ID, failed_at_utc: new Date().toISOString(), message: error instanceof Error ? error.message : String(error), profile: PROFILE };
    await writeFile(resolve(RUN_DIR, "run-status.json"), `${JSON.stringify(failure, null, 2)}\n`, "utf8").catch(() => {});
    if (runInserted) await pool.execute("UPDATE research_v4_runs SET finished_at=?, run_status='failed' WHERE run_id=?", [nowSql(), RUN_ID]).catch(() => {});
    throw error;
  } finally {
    if (!finishedSuccessfully) {
      // Keep *.partial files deliberately; they are diagnostic, incomplete data and must not be analyzed as final results.
      const status = { status: runStatus, run_id: RUN_ID, ended_at_utc: new Date().toISOString(), final_artifacts_published: false };
      await writeFile(resolve(RUN_DIR, "run-status.json"), `${JSON.stringify(status, null, 2)}\n`, "utf8").catch(() => {});
    }
    await pool.end();
  }
}

main().catch((error) => { console.error(`RESEARCH RUN FAILED: ${error instanceof Error ? error.stack || error.message : String(error)}`); process.exitCode = 1; });
