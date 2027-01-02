import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createGunzip, gzipSync } from "node:zlib";
import { rounded } from "./metrics.mjs";

export const STATE_EVIDENCE_FILE = "booking-state.jsonl.gz";
export const STATE_EVIDENCE_VERSION = 1;
const fail = (message) => { throw new Error("Booking state evidence: " + message); };
const same = (actual, expected, field) => { if (actual !== expected) fail(field + " mismatch"); };
const fields = ["id", "user_id", "room_id", "check_in", "check_out", "status", "created_at"];
const key = (row) => JSON.stringify(fields.map((field) => row[field]));
const validId = (value) => Number.isSafeInteger(value) && value > 0;
function indexRows(rows, guests, rooms) {
  if (!Array.isArray(rows)) fail("missing booking snapshot");
  const byId = new Map();
  for (const row of rows) {
    if (!row || !validId(row.id) || !validId(row.user_id) || !validId(row.room_id) || byId.has(row.id)) fail("invalid or duplicate booking ID");
    if (!guests.has(row.user_id) || !rooms.has(row.room_id) || row.user_exists !== 1 || row.room_exists !== 1) fail("invalid foreign key evidence");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.check_in) || !/^\d{4}-\d{2}-\d{2}$/.test(row.check_out) || row.check_in >= row.check_out) fail("invalid booking interval");
    byId.set(row.id, row);
  }
  return byId;
}

// Independently recompute overlaps from all confirmed persisted rows, not from HTTP success flags.
function overlaps(rows, newIds) {
  const rooms = new Map();
  for (const row of rows) {
    if (row.status !== "confirmed") continue;
    if (!rooms.has(row.room_id)) rooms.set(row.room_id, []);
    rooms.get(row.room_id).push(row);
  }
  let pairCount = 0;
  const conflicted = new Set();
  for (const list of rooms.values()) {
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const first = list[a], second = list[b];
      if (first.check_in < second.check_out && second.check_in < first.check_out) {
        pairCount++;
        if (newIds.has(first.id)) conflicted.add(first.id);
        if (newIds.has(second.id)) conflicted.add(second.id);
      }
    }
  }
  return { pairCount, conflicted: conflicted.size };
}

export function assertTrialState({ dataset, trial, requests, record }) {
  same(record?.version, STATE_EVIDENCE_VERSION, "record version");
  same(record.run_id, trial.run_id, "run_id");
  same(record.trial_id, trial.trial_id, "trial_id");
  same(record.order_index, Number(trial.order_index), "order_index");
  const guests = new Set(dataset.guests.map((row) => row.id));
  const rooms = new Set(dataset.rooms.map((row) => row.id));
  const expected = new Map(dataset.baseline_bookings.map((row) => [row.booking_id, { ...row, id: row.booking_id }]));
  const before = indexRows(record.before, guests, rooms);
  const after = indexRows(record.after, guests, rooms);
  same(before.size, expected.size, "baseline count");
  for (const [id, row] of expected) {
    if (!before.has(id) || !after.has(id)) fail("missing baseline booking");
    same(key(before.get(id)), key(row), "baseline before");
    same(key(after.get(id)), key(row), "baseline after");
  }
  same(overlaps(record.before, new Set()).pairCount, 0, "baseline overlap");
  const accepted = requests.filter((row) => Number(row.http_status) === 201);
  const newIds = new Set();
  for (const request of accepted) {
    const id = Number(request.booking_id);
    const row = after.get(id);
    if (!validId(id) || expected.has(id) || newIds.has(id) || !row) fail("missing, duplicate or reused accepted booking");
    newIds.add(id);
    same(row.status, "confirmed", "accepted status");
    same(row.user_id, Number(request.user_id), "accepted user");
    same(row.room_id, Number(request.room_id), "accepted room");
    same(row.check_in, request.check_in, "accepted check_in");
    same(row.check_out, request.check_out, "accepted check_out");
  }
  same(after.size, expected.size + newIds.size, "unexpected or missing persisted booking");
  const result = overlaps(record.after, newIds);
  same(result.pairCount, Number(trial.overlap_pair_count), "overlap_pair_count");
  same(result.conflicted, Number(trial.conflicted_new_booking_count), "conflicted_new_booking_count");
  same(Number(trial.consistency_percent), 100, "strict consistency");
  same(Number(trial.double_booking_rate_percent), rounded(newIds.size ? result.conflicted / newIds.size * 100 : 0), "double_booking_rate_percent");
  if (!Number.isFinite(record.elapsed_seconds) || record.elapsed_seconds < 0.001) fail("invalid measured burst duration");
  same(Number(trial.throughput_requests_per_second), rounded(requests.length / record.elapsed_seconds), "burst throughput");
}

// Each member is one newline-terminated JSON record; concatenated gzip members preserve trial boundaries.
export function encodeStateRecord(record) {
  return gzipSync(Buffer.from(JSON.stringify(record) + "\n"));
}

export async function sha256StateArchive(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function assertStateArchive({ path, dataset, trials, requests }) {
  const expected = new Map(trials.map((row) => [row.trial_id, row]));
  const grouped = new Map();
  for (const request of requests) {
    if (!grouped.has(request.trial_id)) grouped.set(request.trial_id, []);
    grouped.get(request.trial_id).push(request);
  }
  const seen = new Set();
  const input = createReadStream(path);
  const decoded = createGunzip();
  input.on("error", (error) => decoded.destroy(error));
  input.pipe(decoded);
  decoded.setEncoding("utf8");
  let pending = "";
  try {
    for await (const chunk of decoded) {
      pending += chunk;
      let newline;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const record = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        const trial = expected.get(record.trial_id);
        if (!trial || seen.has(record.trial_id)) fail("unknown or duplicate trial snapshot");
        assertTrialState({ dataset, trial, requests: grouped.get(record.trial_id) || [], record });
        seen.add(record.trial_id);
      }
    }
    if (pending !== "" || seen.size !== expected.size) fail("incomplete trial snapshot coverage");
  } finally {
    input.destroy();
    decoded.destroy();
  }
}
