import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assertRequestEvidence } from "../../research/v4/lib/request-evidence.mjs";
import { buildTrialSchedule, buildWorkloadRequests } from "../../research/v4/lib/experiment-design.mjs";
import { rounded, percentile } from "../../research/v4/lib/metrics.mjs";

function fixture() {
  const profile = { run_id: "fixture", profile: "pilot", factors: {
    strategies: ["s0", "s1", "s2"], concurrency_levels: [10, 50], workloads: ["hotspot", "mixed"],
    repetitions: 2, seed: 20261019, randomized_complete_blocks: true,
  } };
  const dataset = { rooms: Array(80), guests: Array(500), experiment_reserved_slot: { check_in: "2026-07-01" } };
  const trials = [], requests = [];
  const strings = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)]));
  for (const trial of buildTrialSchedule({ modes: profile.factors.strategies, userCounts: profile.factors.concurrency_levels,
    patterns: profile.factors.workloads, repeats: profile.factors.repetitions, seed: profile.factors.seed })) {
    const metadata = { run_id: profile.run_id, trial_id: `fixture-${trial.mode}-${trial.concurrency}-${trial.pattern}-r${trial.repetition}`,
      block_id: `fixture-${trial.blockId}`, order_index: trial.order_index, strategy: trial.mode, workload_pattern: trial.pattern,
      concurrency_level: trial.concurrency, repetition: trial.repetition,
      random_seed: Number.parseInt(createHash("sha256").update(trial.blockSeed).digest("hex").slice(0, 8), 16) };
    const bodies = buildWorkloadRequests({ pattern: trial.pattern, count: trial.concurrency, seed: trial.blockSeed,
      baseDate: dataset.experiment_reserved_slot.check_in, roomCount: dataset.rooms.length, guestCount: dataset.guests.length });
    const latencies = bodies.map((body) => body.request_number * 1.25);
    const accepted = trial.mode === "s0" ? bodies.length : 1;
    for (const body of bodies) {
      const ok = body.request_number <= accepted;
      requests.push(strings({ ...metadata, ...body, http_status: ok ? 201 : 409, accepted: ok ? 1 : 0,
        booking_id: ok ? body.request_number : "", response_code: ok ? "" : "BOOKING_CONFLICT", latency_ms: latencies[body.request_number - 1] }));
    }
    const overlap = trial.mode === "s0" && trial.pattern === "hotspot";
    trials.push(strings({ ...metadata, request_count: bodies.length, accepted_count: accepted, conflict_response_count: bodies.length - accepted,
      room_unavailable_response_count: 0, other_409_response_count: 0, unexpected_response_count: 0,
      overlap_pair_count: overlap ? accepted * (accepted - 1) / 2 : 0, conflicted_new_booking_count: overlap ? accepted : 0,
      double_booking_rate_percent: overlap ? 100 : 0, consistency_percent: 100,
      mean_latency_ms: rounded(latencies.reduce((sum, value) => sum + value, 0) / latencies.length),
      median_latency_ms: rounded(percentile(latencies, 0.5)), p95_latency_ms: rounded(percentile(latencies, 0.95)), throughput_requests_per_second: 20 }));
  }
  return { profile, dataset, trials, requests };
}

test("request evidence accepts a structurally consistent deterministic pilot fixture (not a measured run)", () => {
  const evidence = fixture();
  assert.equal(evidence.trials.length, 24);
  assert.equal(evidence.requests.length, 720);
  assert.doesNotThrow(() => assertRequestEvidence(evidence));
});
test("request evidence rejects tampered schedule, payload, status, counts and latency", () => {
  const cases = [
    ["duplicate trial", (e) => { e.trials[1].trial_id = e.trials[0].trial_id; }, /duplicate trial_id/],
    ["fractional repetition", (e) => { e.trials[0].repetition = "1.5"; }, /repetition/],
    ["wrong order", (e) => { e.trials[0].order_index = "999"; }, /order_index/],
    ["wrong run", (e) => { e.requests[0].run_id = "other"; }, /run_id/],
    ["wrong seed", (e) => { e.requests[0].random_seed = "0"; }, /random_seed/],
    ["duplicate request", (e) => { e.requests[1].request_number = e.requests[0].request_number; }, /duplicate request_number/],
    ["wrong payload", (e) => { e.requests[0].check_out = "2099-01-01"; }, /check_out/],
    ["forged accepted", (e) => { e.requests[0].accepted = "0"; }, /accepted/],
    ["unexpected status", (e) => { e.requests[0].http_status = "500"; }, /unexpected HTTP status/],
    ["duplicate booking", (e) => { const row = e.requests.find((r) => r.strategy === "s0" && r.request_number === "2"); row.booking_id = "1"; }, /duplicate accepted booking_id/],
    ["rejected booking ID", (e) => { e.requests.find((r) => r.http_status === "409").booking_id = "1"; }, /rejected booking_id/],
    ["response counts", (e) => { e.trials[0].other_409_response_count = "1"; }, /other_409_response_count/],
    ["empty latency", (e) => { e.requests[0].latency_ms = ""; }, /latency_ms/],
    ["forged mean", (e) => { e.trials[0].mean_latency_ms = "0"; }, /mean_latency_ms/],
    ["forged p95", (e) => { e.trials[0].p95_latency_ms = "0"; }, /p95_latency_ms/],
    ["forged rate", (e) => { e.trials[0].double_booking_rate_percent = "99"; }, /double_booking_rate_percent/],
    ["wrong factors", (e) => { e.profile.factors.repetitions = 3; }, /factor mismatch/],
  ];
  for (const [name, mutate, expected] of cases) {
    const evidence = fixture();
    mutate(evidence);
    assert.throws(() => assertRequestEvidence(evidence), expected, name);
  }
});
