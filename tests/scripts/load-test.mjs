import { mkdir, writeFile, appendFile, rename, open, unlink, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { createStandalonePool } from "../../scripts/db-config.mjs";
import { computeExperimentSourceHashes } from "./experiment-source-files.mjs";
import { doubleBookingRate, inspectDatabase, rounded } from "./load-metrics.mjs";

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const MODES = (process.env.MODES || "s0,s1,s2").split(",").map((value) => value.trim()).filter(Boolean);
const USER_COUNTS = (process.env.USERS || "1,10,50,100,200").split(",").map(Number).filter((value) => Number.isInteger(value) && value > 0);
const PATTERNS = (process.env.PATTERNS || "hotspot,acak").split(",").map((value) => value.trim()).filter(Boolean);
const REPEATS = Number(process.env.REPEATS ?? 30);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS ?? 120000);
const CSV_PATH = resolve(process.env.CSV_PATH || "tests/results/load-test-results.csv");
const METADATA_PATH = resolve(process.env.METADATA_PATH || `${CSV_PATH}.meta.json`);
const PARTIAL_METADATA_PATH = `${METADATA_PATH}.partial`;
const PARTIAL_CSV_PATH = `${CSV_PATH}.partial`;
const LOCK_PATH = `${CSV_PATH}.lock`;
const HEADER = ["mode", "pengguna", "pola", "pengulangan", "permintaan_diterima", "pasangan_tumpang_tindih", "tingkat_double_booking", "konsistensi_data", "rata2_respons_ms", "p95_ms", "throughput"];

function utcDate(date) { return date.toISOString().slice(0, 10); }
function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
function effectiveRaceDelay() {
  const parsed = Number.parseInt(process.env.S1_RACE_DELAY_MS ?? "50", 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 0;
}
function safeBaseUrl(value) {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "[invalid-base-url]";
  }
}
function addDays(value, count) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return utcDate(date);
}
function seededRandom(seedText) {
  let state = 2166136261;
  for (const character of seedText) state = Math.imul(state ^ character.charCodeAt(0), 16777619) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
function p95(values) {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * 0.95) - 1)];
}
async function requestJson(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; }
  catch { throw new Error(`${path} returned non-JSON response (${response.status}): ${text.slice(0, 160)}`); }
  return { status: response.status, json };
}

function buildRequests(mode, pattern, count, repeat, baseDate) {
  const random = seededRandom(`${mode}|${pattern}|${count}|${repeat}`);
  const contenderCount = pattern === "acak" ? Math.max(1, Math.round(count * 0.3)) : count;
  return Array.from({ length: count }, (_, index) => {
    let roomId = 1;
    let checkIn = baseDate;
    let duration = 2;
    if (pattern === "acak" && index >= contenderCount) {
      roomId = 1 + Math.floor(random() * 5);
      const offset = Math.floor(random() * 27); // duration 1-4 stays inside a 30-day window
      checkIn = addDays(baseDate, offset);
      duration = 1 + Math.floor(random() * 4);
    }
    return {
      room_id: roomId,
      user_id: (index % 50) + 1,
      check_in: checkIn,
      check_out: addDays(checkIn, duration),
    };
  });
}

async function runOne(mode, count, pattern, repeat, baseDate) {
  const reset = await requestJson("/api/reset", { method: "POST" });
  if (reset.status !== 200 || reset.json.success !== true) {
    throw new Error(`Reset gagal (${reset.status}): ${reset.json.message || "respons tidak valid"}. Pastikan ENABLE_TEST_RESET=true.`);
  }

  const requests = buildRequests(mode, pattern, count, repeat, baseDate);
  const timings = [];
  const startedAt = performance.now();
  const responses = await Promise.all(requests.map(async (body) => {
    const start = performance.now();
    try {
      const response = await requestJson(`/api/booking?mode=${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      timings.push(performance.now() - start);
      return { ...response, body };
    } catch (error) {
      timings.push(performance.now() - start);
      return { status: 0, json: { message: String(error) }, body };
    }
  }));
  const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.001);
  const unexpectedResponses = responses.filter((response) => response.status !== 201 && response.status !== 409);
  if (unexpectedResponses.length > 0) {
    const sample = unexpectedResponses.slice(0, 5).map((item) => `${item.status}: ${item.json?.message || "no message"}`).join("; ");
    throw new Error(`Trial dihentikan: ${unexpectedResponses.length}/${responses.length} request mendapat respons selain 201/409. Sampel: ${sample}`);
  }
  const accepted = responses.filter((response) => response.status === 201).length;
  const verifyResponse = await requestJson(`/api/verify?accepted=${accepted}`);
  if (verifyResponse.status !== 200 || verifyResponse.json.success !== true) {
    throw new Error(`Verifikasi gagal (${verifyResponse.status}): ${verifyResponse.json.message || "respons tidak valid"}`);
  }
  const verify = verifyResponse.json;
  const integrity = await inspectDatabase(databasePool, responses);
  const measuredRate = doubleBookingRate(Number(verify.problem_booking_count || 0), accepted);
  if (Number(verify.double_booking_rate_percent) !== measuredRate) {
    throw new Error(`Metrik double booking API dan runner berbeda: ${verify.double_booking_rate_percent} vs ${measuredRate}`);
  }
  if (Number(verify.invalid_booking_count ?? -1) !== integrity.invalidBookings) {
    throw new Error(`Pemeriksaan integritas API dan MySQL berbeda: ${verify.invalid_booking_count} vs ${integrity.invalidBookings}`);
  }
  const expectedIntegrityPercent = integrity.totalBookings === 0
    ? 100
    : rounded(((integrity.totalBookings - integrity.invalidBookings) / integrity.totalBookings) * 100);
  if (Number(verify.consistency_percent) !== expectedIntegrityPercent) {
    throw new Error(`Persentase integritas API dan MySQL berbeda: ${verify.consistency_percent} vs ${expectedIntegrityPercent}`);
  }
  const row = {
    mode,
    pengguna: count,
    pola: pattern,
    pengulangan: repeat,
    permintaan_diterima: accepted,
    pasangan_tumpang_tindih: Number(verify.conflict_pairs || 0),
    tingkat_double_booking: measuredRate,
    // Separate from the overlap metric: exact 201-response persistence + direct DB integrity.
    konsistensi_data: integrity.consistencyPercent,
    rata2_respons_ms: rounded(timings.reduce((sum, value) => sum + value, 0) / Math.max(timings.length, 1)),
    p95_ms: rounded(p95(timings)),
    throughput: rounded(count / elapsedSeconds),
  };

  const csvLine = HEADER.map((key) => String(row[key])).join(",") + "\n";
  await appendFile(PARTIAL_CSV_PATH, csvLine, "utf8");
  console.log(`${mode.padEnd(2)} | ${String(count).padStart(3)} | ${pattern.padEnd(7)} | run ${String(repeat).padStart(2)} | accepted ${String(accepted).padStart(3)} | pairs ${String(row.pasangan_tumpang_tindih).padStart(5)} | double ${row.tingkat_double_booking}% | consistency ${row.konsistensi_data}% (${integrity.matchingPersistedCount}/${integrity.acceptedCount} persisted; DB invalid ${integrity.invalidBookings}) | avg ${row.rata2_respons_ms} ms | p95 ${row.p95_ms} ms | ${row.throughput} req/s`);
}

const rawModeValues = (process.env.MODES || "s0,s1,s2").split(",").map((value) => value.trim()).filter(Boolean);
const rawPatternValues = (process.env.PATTERNS || "hotspot,acak").split(",").map((value) => value.trim()).filter(Boolean);
const rawUserValues = (process.env.USERS || "1,10,50,100,200").split(",").map((value) => value.trim());
if (!Number.isInteger(REPEATS) || REPEATS < 1) throw new Error("REPEATS harus bilangan bulat >= 1.");
if (!Number.isInteger(REQUEST_TIMEOUT_MS) || REQUEST_TIMEOUT_MS < 1000 || REQUEST_TIMEOUT_MS > 600000) {
  throw new Error("REQUEST_TIMEOUT_MS harus bilangan bulat antara 1000 dan 600000 ms.");
}
if (rawModeValues.length === 0 || MODES.some((mode) => !["s0", "s1", "s2"].includes(mode))) {
  throw new Error("MODES harus berisi satu atau lebih dari s0,s1,s2.");
}
if (new Set(MODES).size !== MODES.length) throw new Error("MODES tidak boleh memiliki nilai duplikat.");
if (rawPatternValues.length === 0 || PATTERNS.some((pattern) => !["hotspot", "acak"].includes(pattern))) {
  throw new Error("PATTERNS harus berisi satu atau lebih dari hotspot,acak.");
}
if (new Set(PATTERNS).size !== PATTERNS.length) throw new Error("PATTERNS tidak boleh memiliki nilai duplikat.");
if (USER_COUNTS.length === 0 || USER_COUNTS.length !== rawUserValues.length) {
  throw new Error("USERS harus berisi bilangan bulat positif yang dipisahkan koma.");
}
if (new Set(USER_COUNTS).size !== USER_COUNTS.length) throw new Error("USERS tidak boleh memiliki nilai duplikat.");

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (year < 1000 || year > 9969) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const configuredStart = process.env.BOOKING_TEST_BASE_DATE;
const defaultStart = addDays(utcDate(new Date()), 60);
const baseDate = configuredStart || defaultStart;
if (!isCalendarDate(baseDate)) throw new Error("BOOKING_TEST_BASE_DATE harus tanggal valid berformat YYYY-MM-DD dan menyisakan rentang 30 hari yang didukung MySQL.");
if (process.env.SEED_BASE_DATE) {
  const seedStart = process.env.SEED_BASE_DATE;
  if (!isCalendarDate(seedStart)) throw new Error("SEED_BASE_DATE harus tanggal valid berformat YYYY-MM-DD dan menyisakan rentang 30 hari yang didukung MySQL.");
  const seedEnd = addDays(seedStart, 30);
  const testEnd = addDays(baseDate, 30);
  if (baseDate < seedEnd && seedStart < testEnd) {
    throw new Error(`Jendela seed [${seedStart}, ${seedEnd}) tumpang tindih dengan jendela eksperimen [${baseDate}, ${testEnd}). Ubah salah satu tanggal awal.`);
  }
}

if ([CSV_PATH, PARTIAL_CSV_PATH, LOCK_PATH].includes(METADATA_PATH)) {
  throw new Error("METADATA_PATH tidak boleh sama dengan CSV_PATH, file .partial, atau lock file.");
}
// Legacy runner paired the hosted D1 HTTP surface with MySQL verification.
// Never generate mixed-database evidence; Research V4 owns new experiments.
function requireResearchV4Runner() {
  throw new Error("Legacy load runner is retired. Use npm run research:pilot or npm run research:thesis with the isolated MySQL Research V4 process.");
}
requireResearchV4Runner();
await mkdir(dirname(CSV_PATH), { recursive: true });
await mkdir(dirname(METADATA_PATH), { recursive: true });
const databasePool = createStandalonePool();
let lockHandle;
try {
  lockHandle = await open(LOCK_PATH, "wx");
  await lockHandle.writeFile(`${JSON.stringify({ pid: process.pid, started_at: new Date().toISOString(), csv_path: CSV_PATH })}\n`, "utf8");
} catch (error) {
  await databasePool.end();
  if (lockHandle) {
    await lockHandle.close().catch(() => {});
    await unlink(LOCK_PATH).catch(() => {});
  }
  if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
    throw new Error(`Eksperimen lain sedang berjalan atau lock file tertinggal: ${LOCK_PATH}. Jangan hapus lock sebelum memastikan tidak ada load test aktif.`, { cause: error });
  }
  throw error;
}

try {
  await writeFile(PARTIAL_CSV_PATH, HEADER.join(",") + "\n", "utf8");
  const [serverRows] = await databasePool.execute("SELECT VERSION() AS mysql_version, @@transaction_isolation AS transaction_isolation");
  const databaseMeta = serverRows[0] || {};
  const sourceHashes = await computeExperimentSourceHashes();
  const startedAt = new Date();
  console.log(`Target: ${BASE_URL}; base date: ${baseDate}; repeats: ${REPEATS}; CSV: ${CSV_PATH}`);
  console.log(`Timeout/request: ${REQUEST_TIMEOUT_MS} ms; MySQL: ${databaseMeta.mysql_version || "unknown"}; isolation: ${databaseMeta.transaction_isolation || "unknown"}`);
  console.log("WARNING: /api/reset deletes and reseeds bookings; use only an isolated test database.");
  console.log(`Eksklusivitas run dijaga oleh lock file ${LOCK_PATH}.`);

  for (const mode of MODES) {
    for (const count of USER_COUNTS) {
      for (const pattern of PATTERNS) {
        for (let repeat = 1; repeat <= REPEATS; repeat += 1) {
          await runOne(mode, count, pattern, repeat, baseDate);
        }
      }
    }
  }
  // Publish atomically only after every configured run passed. If a run fails,
  // the previous completed CSV remains untouched and *.partial is diagnostic data.
  const finishedAt = new Date();
  const csvBytes = await readFile(PARTIAL_CSV_PATH);
  const csvSha256 = createHash("sha256").update(csvBytes).digest("hex");
  const metadata = {
    schema_version: 1,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_seconds: rounded((finishedAt.getTime() - startedAt.getTime()) / 1000),
    node_version: process.version,
    platform: process.platform,
    architecture: process.arch,
    base_url: safeBaseUrl(BASE_URL),
    database: {
      host: process.env.DB_HOST || "127.0.0.1",
      port: positiveInteger(process.env.DB_PORT, 3306),
      name: process.env.DB_NAME || "hotel_booking",
      mysql_version: String(databaseMeta.mysql_version || "unknown"),
      transaction_isolation: String(databaseMeta.transaction_isolation || "unknown"),
      pool_size: positiveInteger(process.env.DB_POOL_SIZE, 20),
    },
    experiment: {
      modes: MODES,
      users: USER_COUNTS,
      patterns: PATTERNS,
      repeats: REPEATS,
      base_date: baseDate,
      s1_race_delay_ms: effectiveRaceDelay(),
      request_timeout_ms: REQUEST_TIMEOUT_MS,
    },
    csv_path: CSV_PATH,
    csv_sha256: csvSha256,
    source_sha256: sourceHashes,
  };
  await writeFile(PARTIAL_METADATA_PATH, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  await rename(PARTIAL_CSV_PATH, CSV_PATH);
  await rename(PARTIAL_METADATA_PATH, METADATA_PATH);
  console.log(`Selesai. Hasil CSV: ${CSV_PATH}`);
  console.log(`Metadata eksperimen: ${METADATA_PATH}`);
} finally {
  await databasePool.end();
  await lockHandle.close();
  await unlink(LOCK_PATH).catch(() => {});
}
