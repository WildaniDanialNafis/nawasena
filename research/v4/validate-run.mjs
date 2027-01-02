#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { parseCsv } from "./lib/csv.mjs";
import { STATE_EVIDENCE_FILE, STATE_EVIDENCE_VERSION, assertStateArchive, sha256StateArchive } from "./lib/state-evidence.mjs";
import { assertRequestEvidence } from "./lib/request-evidence.mjs";
import { assertCapturedResearchIdentity } from "./local-db-identity.mjs";
import { THESIS_LAUNCH_FILE, THESIS_LAUNCH_SOURCES, assertThesisLaunchEvidence } from "./lib/thesis-launch-evidence.mjs";

const runDir = resolve(process.argv[2] || "research/v4/runs/latest");
const requireAnalysis = process.argv.slice(3).includes("--require-analysis");
const fail = (message) => { throw new Error(`RESEARCH RUN VALIDATION FAILED: ${message}`); };
const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const sha256File = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const profile = await readJson(resolve(runDir, "run-manifest.json"));
if (profile.status !== "completed") fail(`manifest status must be completed, got ${profile.status || "missing"}.`);
if (!new Set(["thesis", "pilot"]).has(profile.profile)) fail("unknown research profile.");
if (profile.protocol_version !== "4.0.0") fail("protocol version mismatch.");
if (profile.state_evidence_version !== STATE_EVIDENCE_VERSION) fail("missing or unsupported persisted-state evidence version; historical archives require their original validator.");
const expectedTrials = profile.profile === "thesis" ? 1350 : 24;
if (Number(profile.trial_count) !== expectedTrials) fail(`expected ${expectedTrials} completed trials for ${profile.profile}, got ${profile.trial_count}.`);
if (!Number.isInteger(Number(profile.environment?.dataset?.seed))) {
  fail("environment metadata lacks the deterministic dataset seed.");
}
const trialPath = resolve(runDir, "trial-level.csv");
const requestPath = resolve(runDir, "request-level.csv");
const environmentPath = resolve(runDir, "environment.json");
const datasetPath = resolve(runDir, "dataset/dataset.json");
const datasetManifestPath = resolve(runDir, "dataset/dataset-manifest.json");
const packageLockPath = resolve(runDir, "package-lock.json");
const sourceManifestPath = resolve(runDir, "source-manifest.json");
const protocolDir = resolve(runDir, "protocol");
const protocolFiles = ["THESIS-PROTOCOL.md", "DATA-DICTIONARY.md", "REFERENCES.md", "REFERENCES.bib"];
const artifactPaths = [["trial-level.csv", trialPath], ["request-level.csv", requestPath], ["environment.json", environmentPath], ["source-manifest.json", sourceManifestPath], ["package-lock.json", packageLockPath], ["dataset/dataset.json", datasetPath], ["dataset/dataset-manifest.json", datasetManifestPath], ...protocolFiles.map((name) => [`protocol/${name}`, resolve(protocolDir, name)])];
if (profile.profile === "thesis") artifactPaths.push([THESIS_LAUNCH_FILE, resolve(runDir, THESIS_LAUNCH_FILE)]);
for (const [name, path] of artifactPaths) {
  const expected = profile.artifact_sha256?.[name];
  if (!expected) fail(`manifest lacks hash for ${name}.`);
  const actual = await sha256File(path);
  if (actual !== expected) fail(`${name} SHA-256 mismatch.`);
}
const statePath = resolve(runDir, STATE_EVIDENCE_FILE);
if (!profile.artifact_sha256?.[STATE_EVIDENCE_FILE] || await sha256StateArchive(statePath) !== profile.artifact_sha256[STATE_EVIDENCE_FILE]) fail("booking-state artifact SHA-256 mismatch.");
const dataset = await readJson(datasetPath);
if (dataset.synthetic !== true) fail("current protocol requires a dataset explicitly labelled synthetic.");
if (dataset.dataset_id !== profile.dataset_id) fail("dataset_id differs between dataset and run manifest.");
const trials = parseCsv(await readFile(trialPath, "utf8"));
const requests = parseCsv(await readFile(requestPath, "utf8"));
if (trials.length !== expectedTrials) fail(`trial-level CSV has ${trials.length} rows; expected ${expectedTrials}.`);
const strategies = ["s0", "s1", "s2"];
const users = profile.profile === "thesis" ? [1, 10, 50, 100, 200] : [10, 50];
const patterns = profile.profile === "thesis" ? ["hotspot", "mixed", "distributed"] : ["hotspot", "mixed"];
const repeats = profile.profile === "thesis" ? 30 : 2;
const trialKeys = new Set();
const byTrial = new Map();
for (const row of trials) {
  const requiredStrings = ["run_id", "trial_id", "block_id", "strategy", "workload_pattern"];
  if (requiredStrings.some((key) => !row[key])) fail(`trial row lacks required identifier: ${JSON.stringify(requiredStrings.filter((key) => !row[key]))}`);
  const concurrency = Number(row.concurrency_level);
  const repetition = Number(row.repetition);
  if (!strategies.includes(row.strategy) || !users.includes(concurrency) || !patterns.includes(row.workload_pattern) || repetition < 1 || repetition > repeats) {
    fail(`unexpected factor level in ${row.trial_id}.`);
  }
  const cellKey = `${row.strategy}|${concurrency}|${row.workload_pattern}|${repetition}`;
  if (trialKeys.has(cellKey)) fail(`duplicate cell/repetition ${cellKey}.`);
  trialKeys.add(cellKey);
  const numericFields = ["request_count", "accepted_count", "conflict_response_count", "room_unavailable_response_count", "other_409_response_count", "unexpected_response_count", "overlap_pair_count", "conflicted_new_booking_count", "double_booking_rate_percent", "consistency_percent", "mean_latency_ms", "median_latency_ms", "p95_latency_ms", "throughput_requests_per_second"];
  for (const key of numericFields) if (!Number.isFinite(Number(row[key]))) fail(`${row.trial_id}: ${key} must be numeric.`);
  if (Number(row.request_count) !== concurrency) fail(`${row.trial_id}: request_count does not match concurrency factor.`);
  if (Number(row.accepted_count) < 0 || Number(row.accepted_count) > concurrency) fail(`${row.trial_id}: invalid accepted_count.`);
  if (Number(row.unexpected_response_count) !== 0) fail(`${row.trial_id}: unexpected response count is non-zero.`);
  if (Number(row.consistency_percent) !== 100) fail(`${row.trial_id}: consistency must be 100%.`);
  if (row.strategy === "s2" && Number(row.overlap_pair_count) !== 0) fail(`${row.trial_id}: s2 contains an overlap pair.`);
  if (row.strategy === "s0" && row.workload_pattern === "hotspot" && Number(row.accepted_count) !== concurrency) fail(`${row.trial_id}: s0 hotspot control did not accept every request.`);
  byTrial.set(row.trial_id, row);
}
const expectedCellCount = strategies.length * users.length * patterns.length * repeats;
if (trialKeys.size !== expectedCellCount) fail(`factor matrix has ${trialKeys.size}/${expectedCellCount} unique cells.`);
const requestsByTrial = new Map();
for (const row of requests) {
  if (!byTrial.has(row.trial_id)) fail(`request result refers to unknown trial ${row.trial_id}.`);
  if (!requestsByTrial.has(row.trial_id)) requestsByTrial.set(row.trial_id, []);
  requestsByTrial.get(row.trial_id).push(row);
  if (!Number.isFinite(Number(row.latency_ms)) || Number(row.latency_ms) < 0) fail(`${row.trial_id}: invalid latency.`);
}
const expectedRequests = trials.reduce((sum, row) => sum + Number(row.request_count), 0);
if (requests.length !== expectedRequests) fail(`request-level row count ${requests.length} differs from trial request total ${expectedRequests}.`);
for (const row of trials) {
  const raw = requestsByTrial.get(row.trial_id) || [];
  if (raw.length !== Number(row.request_count)) fail(`${row.trial_id}: raw request count mismatch.`);
  const accepted = raw.filter((item) => item.accepted === "1").length;
  if (accepted !== Number(row.accepted_count)) fail(`${row.trial_id}: accepted responses don't reconcile with request-level CSV.`);
}
try { assertRequestEvidence({ profile, dataset, trials, requests }); }
catch (cause) { fail(cause.message); }
try { await assertStateArchive({ path: statePath, dataset, trials, requests }); }
catch (cause) { fail(cause.message); }
// S1 is the intentionally racy check-then-act baseline. A high-contention hotspot
// should reproduce at least one overlap, otherwise the treatment failed to exercise its intended condition.
const s1HighContentionHotspot = trials.filter((row) => row.strategy === "s1" && row.workload_pattern === "hotspot" && Number(row.concurrency_level) >= 10);
if (!s1HighContentionHotspot.some((row) => Number(row.overlap_pair_count) > 0)) fail("s1 hotspot did not reproduce any race-condition overlap at concurrency >= 10; check load generation and S1_RACE_DELAY_MS before using the run in a thesis.");
const manifest = await readJson(datasetManifestPath).catch(() => null);
if (!manifest || manifest.dataset_id !== dataset.dataset_id || manifest.synthetic !== true) fail("dataset-manifest missing or inconsistent.");
for (const [name, expected] of Object.entries(manifest.output_files || {})) {
  const actual = await sha256File(resolve(dirname(datasetPath), name));
  if (actual !== expected) fail(`dataset file checksum mismatch: ${name}.`);
}
const sourceManifest = await readJson(sourceManifestPath);
for (const [sourcePath, hash] of Object.entries(profile.source_sha256 || {})) {
  if (sourceManifest.source_sha256?.[sourcePath] !== hash) fail(`source-manifest mismatch for ${sourcePath}.`);
}
const environmentFile = await readJson(environmentPath);
for (const relative of ["research/v4/lib/request-evidence.mjs", "research/v4/lib/state-evidence.mjs"]) {
  const hash = profile.source_sha256?.[relative];
  if (!/^[a-f0-9]{64}$/.test(hash || "") || sourceManifest.source_sha256?.[relative] !== hash || environmentFile.source_sha256?.[relative] !== hash) fail(`missing or inconsistent evidence-validator source hash: ${relative}.`);
}
try { assertCapturedResearchIdentity(profile, sourceManifest, environmentFile); }
catch (cause) { fail(cause.message); }
if (profile.profile === "thesis") {
  try {
    const launch = await readJson(resolve(runDir, THESIS_LAUNCH_FILE));
    assertThesisLaunchEvidence(launch, { gitCommit: environmentFile.git_commit, dataset,
      databaseIdentity: environmentFile.database?.identity_sha256 });
    assertThesisLaunchEvidence(launch, { gitCommit: profile.environment?.git_commit, dataset,
      databaseIdentity: profile.environment?.database?.identity_sha256 });
  } catch (cause) { fail(cause.message); }
  for (const relative of THESIS_LAUNCH_SOURCES) {
    const hash = profile.source_sha256?.[relative];
    if (!/^[a-f0-9]{64}$/.test(hash || "") || sourceManifest.source_sha256?.[relative] !== hash || environmentFile.source_sha256?.[relative] !== hash) fail("missing or inconsistent thesis launcher source hash: " + relative);
  }
  for (const captured of [environmentFile, profile.environment]) {
    if (!/^8\.4\./.test(String(captured?.database?.mysql_version || "")) || captured?.application?.booking_transaction_isolation !== "READ-COMMITTED"
        || captured.application.base_url !== "http://127.0.0.1:3100" || captured.application.db_pool_size !== 20
        || captured.application.s1_race_delay_ms !== 50 || captured.application.request_timeout_ms !== 30000
        || captured.dataset?.seed !== 20261019 || captured.protocol?.factors?.seed !== 20261019) fail("thesis environment differs from frozen launch configuration.");
  }
  if (profile.factors?.seed !== 20261019) fail("thesis factor seed differs from frozen launch configuration.");
}
if (environmentFile.database?.database_name !== "hotel_booking_research_v4") fail("environment did not capture the isolated research database.");
if (!/^8\./.test(String(environmentFile.database?.mysql_version || ""))) fail("completed run did not use the required MySQL 8.x environment.");
const capturedSqlModes = String(environmentFile.database?.sql_mode || "").split(",");
if (!capturedSqlModes.includes("STRICT_TRANS_TABLES") && !capturedSqlModes.includes("STRICT_ALL_TABLES")) fail("completed run did not use a strict SQL mode.");
if (environmentFile.application?.bind_mode !== "localhost-only") fail("environment does not state localhost-only binding.");
if (!environmentFile.runtime?.package_lock_sha256) fail("package-lock SHA-256 is missing; dependency resolution is not reproducible.");
if (await sha256File(packageLockPath) !== environmentFile.runtime.package_lock_sha256) fail("archived package-lock.json does not match the exact dependency-resolution hash captured in environment.json.");
for (const relative of ["research/v4/THESIS-PROTOCOL.md", "research/v4/DATA-DICTIONARY.md", "research/v4/REFERENCES.md", "research/v4/REFERENCES.bib"]) {
  const originalHash = profile.source_sha256?.[relative];
  const archivedName = relative.split("/").at(-1);
  if (!originalHash || await sha256File(resolve(protocolDir, archivedName)) !== originalHash) fail(`archived protocol/source reference hash mismatch: ${relative}.`);
}
// If analysis outputs exist, verify their non-circular manifest too. The first
// validation pass is intentionally allowed before analysis has been generated.
const analysisManifest = await readJson(resolve(runDir, "analysis-manifest.json")).catch((cause) => {
  if (cause.code === "ENOENT" && !requireAnalysis) return null;
  fail("analysis manifest missing or unreadable.");
});
if (requireAnalysis && !analysisManifest) fail("analysis manifest is required after analysis.");
if (analysisManifest) {
  if (analysisManifest.run_id !== profile.run_id || analysisManifest.analysis_version !== "4.0.0") fail("analysis manifest does not match this V4 run.");
  for (const [kind, names] of [
    ["input_sha256", ["run-manifest.json", "trial-level.csv", "request-level.csv", STATE_EVIDENCE_FILE]],
    ["output_sha256", ["summary.csv", "paired-contrasts.csv", "analysis-report.md"]],
  ]) {
    for (const name of names) {
      const hash = analysisManifest[kind]?.[name];
      if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) fail("analysis manifest lacks hash for " + name);
    }
  }
  for (const [name, expected] of Object.entries(analysisManifest.input_sha256 || {})) {
    if (await (name === STATE_EVIDENCE_FILE ? sha256StateArchive(resolve(runDir, name)) : sha256File(resolve(runDir, name))) !== expected) fail(`analysis input hash mismatch: ${name}.`);
  }
  for (const [name, expected] of Object.entries(analysisManifest.output_sha256 || {})) {
    if (await sha256File(resolve(runDir, name)) !== expected) fail(`analysis output hash mismatch: ${name}.`);
  }
}
console.log("RESEARCH RUN VALIDATION PASSED");
console.log(JSON.stringify({
  status: profile.status,
  run_id: profile.run_id,
  profile: profile.profile,
  trials: trials.length,
  request_rows: requests.length,
  dataset_id: dataset.dataset_id,
  synthetic_data: true,
  database: environmentFile.database.database_name,
  package_lock_sha256: environmentFile.runtime.package_lock_sha256,
  archived_protocol_documents: protocolFiles.length,
  s0_hotspot_accepted: trials.filter((row) => row.strategy === "s0" && row.workload_pattern === "hotspot").reduce((sum, row) => sum + Number(row.accepted_count), 0),
  s1_hotspot_overlap_trials: s1HighContentionHotspot.filter((row) => Number(row.overlap_pair_count) > 0).length,
  s2_overlap_pairs: trials.filter((row) => row.strategy === "s2").reduce((sum, row) => sum + Number(row.overlap_pair_count), 0),
}, null, 2));
