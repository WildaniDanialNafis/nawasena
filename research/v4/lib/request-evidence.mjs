import { createHash } from "node:crypto";
import { buildTrialSchedule, buildWorkloadRequests } from "./experiment-design.mjs";
import { percentile, rounded } from "./metrics.mjs";

const reject = (message) => { throw new Error(`Request evidence: ${message}`); };
function same(actual, expected, context) {
  if (String(actual) !== String(expected)) reject(`${context}: expected ${expected}, got ${actual}`);
}
function nonnegative(value, context, integer = false) {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) reject(`${context}: invalid number`);
  const result = Number(value);
  if (!Number.isFinite(result) || (integer && !Number.isSafeInteger(result))) reject(`${context}: invalid number`);
  return result;
}
function seedNumber(seed) {
  return Number.parseInt(createHash("sha256").update(String(seed)).digest("hex").slice(0, 8), 16) >>> 0;
}

/** Reconcile the archived CSV against the declared deterministic experiment, without database access. */
export function assertRequestEvidence({ profile, dataset, trials, requests }) {
  const factors = profile.factors;
  const thesis = profile.profile === "thesis";
  if (!thesis && profile.profile !== "pilot") reject("unknown profile");
  if (!factors || !Number.isSafeInteger(factors.seed) || factors.seed < 1 || factors.seed > 4294967295
    || factors.randomized_complete_blocks !== true) reject("invalid block factors or seed");
  for (const [key, expected] of Object.entries({
    strategies: ["s0", "s1", "s2"],
    concurrency_levels: thesis ? [1, 10, 50, 100, 200] : [10, 50],
    workloads: thesis ? ["hotspot", "mixed", "distributed"] : ["hotspot", "mixed"],
    repetitions: thesis ? 30 : 2,
  })) {
    if (JSON.stringify(factors[key]) !== JSON.stringify(expected)) reject(`factor mismatch: ${key}`);
  }
  if (typeof profile.run_id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(profile.run_id)) reject("invalid run_id");
  const schedule = buildTrialSchedule({
    modes: factors.strategies, userCounts: factors.concurrency_levels,
    patterns: factors.workloads, repeats: factors.repetitions, seed: factors.seed,
  });
  const byTrial = new Map();
  for (const row of trials) {
    if (byTrial.has(row.trial_id)) reject(`duplicate trial_id: ${row.trial_id}`);
    byTrial.set(row.trial_id, row);
  }
  same(byTrial.size, schedule.length, "trial count");
  const byRequestTrial = new Map();
  for (const request of requests) {
    if (!byTrial.has(request.trial_id)) reject(`unknown trial: ${request.trial_id}`);
    if (!byRequestTrial.has(request.trial_id)) byRequestTrial.set(request.trial_id, []);
    byRequestTrial.get(request.trial_id).push(request);
  }
  for (const trial of schedule) {
    const id = `${profile.run_id}-${trial.mode}-${trial.concurrency}-${trial.pattern}-r${trial.repetition}`;
    const metadata = {
      run_id: profile.run_id, trial_id: id, block_id: `${profile.run_id}-${trial.blockId}`,
      order_index: trial.order_index, strategy: trial.mode, workload_pattern: trial.pattern,
      concurrency_level: trial.concurrency, repetition: trial.repetition, random_seed: seedNumber(trial.blockSeed),
    };
    const row = byTrial.get(id);
    if (!row) reject(`missing trial: ${id}`);
    for (const [key, value] of Object.entries(metadata)) same(row[key], value, `${id} ${key}`);
    const expected = buildWorkloadRequests({
      pattern: trial.pattern, count: trial.concurrency, seed: trial.blockSeed,
      baseDate: dataset.experiment_reserved_slot.check_in, roomCount: dataset.rooms.length, guestCount: dataset.guests.length,
    });
    const raw = byRequestTrial.get(id) || [];
    same(raw.length, expected.length, `${id} raw count`);
    same(row.request_count, expected.length, `${id} request_count`);
    const seen = new Set();
    const bookingIds = new Set();
    const latencies = [];
    const counts = { accepted_count: 0, conflict_response_count: 0, room_unavailable_response_count: 0, other_409_response_count: 0, unexpected_response_count: 0 };
    for (const request of raw) {
      const number = nonnegative(request.request_number, `${id} request_number`, true);
      if (number < 1 || number > expected.length || seen.has(number)) reject(`${id} invalid or duplicate request_number`);
      seen.add(number);
      for (const [key, value] of Object.entries({ ...metadata, ...expected[number - 1] })) same(request[key], value, `${id} request ${number} ${key}`);
      if (request.http_status === "201") {
        same(request.accepted, "1", `${id} accepted`);
        const booking = nonnegative(request.booking_id, `${id} booking_id`, true);
        if (booking < 1 || bookingIds.has(booking)) reject(`${id} invalid or duplicate accepted booking_id`);
        bookingIds.add(booking);
        counts.accepted_count++;
      } else if (request.http_status === "409") {
        same(request.accepted, "0", `${id} accepted`);
        same(request.booking_id, "", `${id} rejected booking_id`);
        if (request.response_code === "BOOKING_CONFLICT") counts.conflict_response_count++;
        else if (request.response_code === "ROOM_UNAVAILABLE") counts.room_unavailable_response_count++;
        else counts.other_409_response_count++;
      } else reject(`${id} unexpected HTTP status: ${request.http_status}`);
      latencies.push(nonnegative(request.latency_ms, `${id} latency_ms`));
    }
    for (const [key, value] of Object.entries(counts)) same(row[key], value, `${id} ${key}`);
    const pairs = nonnegative(row.overlap_pair_count, `${id} overlap_pair_count`, true);
    const conflicted = nonnegative(row.conflicted_new_booking_count, `${id} conflicted_new_booking_count`, true);
    if (conflicted > counts.accepted_count || (pairs === 0 && conflicted !== 0) || (pairs > 0 && conflicted === 0)) reject(`${id} inconsistent overlap counts`);
    same(row.double_booking_rate_percent, rounded(counts.accepted_count ? conflicted / counts.accepted_count * 100 : 0), `${id} double_booking_rate_percent`);
    same(row.mean_latency_ms, rounded(latencies.reduce((sum, value) => sum + value, 0) / latencies.length), `${id} mean_latency_ms`);
    same(row.median_latency_ms, rounded(percentile(latencies, 0.5)), `${id} median_latency_ms`);
    same(row.p95_latency_ms, rounded(percentile(latencies, 0.95)), `${id} p95_latency_ms`);
    if (nonnegative(row.throughput_requests_per_second, `${id} throughput`) <= 0) reject(`${id} throughput must be positive`);
  }
}
