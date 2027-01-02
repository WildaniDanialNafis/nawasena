import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCsv, stringifyCsvRows } from "../../research/v4/lib/csv.mjs";
import { assertTrialState, assertStateArchive, encodeStateRecord, sha256StateArchive } from "../../research/v4/lib/state-evidence.mjs";

function fixture() {
  const baseline = { booking_id: 1, user_id: 1, room_id: 1, check_in: "2026-07-01", check_out: "2026-07-03", status: "confirmed", created_at: "2026-06-01 00:00:00" };
  const dataset = { guests: [{ id: 1 }, { id: 2 }], rooms: [{ id: 1 }], baseline_bookings: [baseline] };
  const before = [{ ...baseline, id: 1, user_exists: 1, room_exists: 1 }];
  const after = [...structuredClone(before), { id: 2, user_id: 2, room_id: 1, check_in: "2026-07-02", check_out: "2026-07-04", status: "confirmed", created_at: "2026-07-01 00:00:00", user_exists: 1, room_exists: 1 }];
  const trial = { run_id: "fixture", trial_id: "fixture-s0", order_index: "1", overlap_pair_count: "1", conflicted_new_booking_count: "1",
    consistency_percent: "100", double_booking_rate_percent: "100", throughput_requests_per_second: "2" };
  const requests = [{ trial_id: trial.trial_id, http_status: "201", user_id: "2", room_id: "1", check_in: "2026-07-02", check_out: "2026-07-04", booking_id: "2" },
    { trial_id: trial.trial_id, http_status: "409", user_id: "1", room_id: "1", check_in: "2026-07-02", check_out: "2026-07-04", booking_id: "" }];
  const record = { version: 1, run_id: trial.run_id, trial_id: trial.trial_id, order_index: 1, elapsed_seconds: 1, before, after };
  return { dataset, trial, requests, record };
}
test("persisted-state fixture recomputes overlap, distinct conflicted IDs and throughput; adjacency is not overlap", () => {
  const f = fixture();
  assert.doesNotThrow(() => assertTrialState(f));
  f.record.after[1].check_in = f.requests[0].check_in = "2026-07-03";
  f.trial.overlap_pair_count = f.trial.conflicted_new_booking_count = f.trial.double_booking_rate_percent = "0";
  assert.doesNotThrow(() => assertTrialState(f));
});
test("persisted-state reconciliation rejects lost, modified, phantom or misattributed rows and fabricated metrics", () => {
  const cases = [
    [(f) => { f.record.before.pop(); }, /baseline count/],
    [(f) => { f.record.before[0].status = "cancelled"; }, /baseline before/],
    [(f) => { f.record.after[0].created_at = "2026-06-02 00:00:00"; }, /baseline after/],
    [(f) => { f.record.after.shift(); }, /missing baseline/],
    [(f) => { f.record.after.pop(); }, /missing.*accepted/],
    [(f) => { f.record.after.push({ ...f.record.after[1], id: 3 }); }, /unexpected.*persisted/],
    [(f) => { f.record.after[1].user_id = 1; }, /accepted user/],
    [(f) => { f.record.after[1].status = "cancelled"; }, /accepted status/],
    [(f) => { f.record.after[1].room_exists = 0; }, /foreign key/],
    [(f) => { f.record.after[1].check_out = f.record.after[1].check_in; }, /invalid booking interval/],
    [(f) => { f.trial.overlap_pair_count = "0"; }, /overlap_pair_count/],
    [(f) => { f.trial.conflicted_new_booking_count = "0"; }, /conflicted_new_booking_count/],
    [(f) => { f.trial.consistency_percent = "99"; }, /strict consistency/],
    [(f) => { f.trial.double_booking_rate_percent = "0"; }, /double_booking_rate_percent/],
    [(f) => { f.record.elapsed_seconds = 2; }, /burst throughput/],
    [(f) => { f.record.elapsed_seconds = 0; }, /invalid measured burst/],
    [(f) => { f.record.order_index = 2; }, /order_index/],
  ];
  for (const [mutate, error] of cases) {
    const f = fixture(); mutate(f);
    assert.throws(() => assertTrialState(f), error);
  }
});
test("compressed archive streams distinct trials and rejects duplicate, missing or corrupt evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "research-state-fixture-"));
  try {
    const path = join(directory, "booking-state.jsonl.gz");
    const first = fixture(), second = fixture();
    second.trial.trial_id = second.record.trial_id = "fixture-s1";
    second.trial.order_index = "2"; second.record.order_index = 2;
    for (const row of second.requests) row.trial_id = second.trial.trial_id;
    const inputs = { path, dataset: first.dataset, trials: [first.trial, second.trial], requests: [...first.requests, ...second.requests] };
    const a = encodeStateRecord(first.record), b = encodeStateRecord(second.record);
    await writeFile(path, Buffer.concat([a, b]));
    await assertStateArchive(inputs);
    const digest = await sha256StateArchive(path);
    assert.match(digest, /^[0-9a-f]{64}$/);
    await writeFile(path, Buffer.concat([a, a]));
    assert.notEqual(await sha256StateArchive(path), digest);
    await assert.rejects(assertStateArchive(inputs), /duplicate trial/);
    await writeFile(path, a);
    await assert.rejects(assertStateArchive(inputs), /incomplete trial/);
    await writeFile(path, Buffer.concat([a, b.subarray(0, b.length - 6)]));
    await assert.rejects(assertStateArchive(inputs));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("runner captures before and after outside timed burst and binds archive into validation and analysis", async () => {
  const read = (name) => readFile(new URL("../../research/v4/" + name, import.meta.url), "utf8");
  const [runner, validator, analyzer] = await Promise.all(["run-experiment.mjs", "validate-run.mjs", "analyze-results.mjs"].map(read));
  const before = runner.indexOf("const beforeState = await captureBookingState(pool)");
  const began = runner.indexOf("const began = performance.now()", before);
  const elapsed = runner.indexOf("const elapsedSeconds =", began);
  const after = runner.indexOf("const afterState = await captureBookingState(pool)", elapsed);
  assert.ok(before >= 0 && began > before && elapsed > began && after > elapsed);
  assert.match(runner, /await appendFile\(statePartial, encodeStateRecord\(stateRecord\)\)/);
  assert.match(runner, /\[STATE_EVIDENCE_FILE\]: await sha256StateArchive\(finalStatePath\)/);
  assert.match(validator, /await assertRequestEvidence|assertRequestEvidence\(\{/);
  assert.match(validator, /await assertStateArchive\(\{/);
  assert.match(validator, /missing or inconsistent evidence-validator source hash/);
  assert.match(analyzer, /execFileSync\(process.execPath, \[resolve\(dirname\(fileURLToPath\(import.meta.url\)\), "validate-run.mjs"\)/);
  assert.match(analyzer, /\[STATE_EVIDENCE_FILE\]: await sha256StateArchive/);
});

test("incremental trial CSV has one header and preserves quoted newlines", async () => {
  const columns = ["trial_id", "note"];
  const first = { trial_id: "one", note: "a,b" };
  const second = { trial_id: "two", note: 'quoted "text"\nnext line' };
  const csv = columns.join(",") + "\n" + stringifyCsvRows([first], columns) + stringifyCsvRows([], columns) + stringifyCsvRows([second], columns);
  assert.deepEqual(parseCsv(csv), [first, second]);
  const runner = await readFile(new URL("../../research/v4/run-experiment.mjs", import.meta.url), "utf8");
  assert.match(runner, /appendFile\(requestPartial, stringifyCsvRows\(/);
  assert.match(runner, /appendFile\(trialPartial, stringifyCsvRows\(/);
});
