#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { STATE_EVIDENCE_FILE, sha256StateArchive } from "./lib/state-evidence.mjs";
import { createHash } from "node:crypto";
import { stringifyCsv, parseCsv } from "./lib/csv.mjs";
import { summarizeTrials, confidenceInterval95 } from "./lib/statistics.mjs";

const runDir = resolve(process.argv[2] || "research/v4/runs/latest");
// Direct analysis is subject to the same fail-closed evidence checks as the suite.
execFileSync(process.execPath, [resolve(dirname(fileURLToPath(import.meta.url)), "validate-run.mjs"), runDir], { stdio: "inherit" });
const manifest = JSON.parse(await readFile(resolve(runDir, "run-manifest.json"), "utf8"));
const environment = JSON.parse(await readFile(resolve(runDir, "environment.json"), "utf8"));
if (manifest.status !== "completed") throw new Error("Refusing to analyze a run unless run-manifest.json has status=completed.");
const trials = parseCsv(await readFile(resolve(runDir, "trial-level.csv"), "utf8")).map((row) => ({
  ...row,
  concurrency_level: Number(row.concurrency_level),
  repetition: Number(row.repetition),
  request_count: Number(row.request_count),
  accepted_count: Number(row.accepted_count),
  conflict_response_count: Number(row.conflict_response_count),
  room_unavailable_response_count: Number(row.room_unavailable_response_count),
  other_409_response_count: Number(row.other_409_response_count),
  unexpected_response_count: Number(row.unexpected_response_count),
  overlap_pair_count: Number(row.overlap_pair_count),
  conflicted_new_booking_count: Number(row.conflicted_new_booking_count),
  double_booking_rate_percent: Number(row.double_booking_rate_percent),
  consistency_percent: Number(row.consistency_percent),
  mean_latency_ms: Number(row.mean_latency_ms),
  median_latency_ms: Number(row.median_latency_ms),
  p95_latency_ms: Number(row.p95_latency_ms),
  throughput_requests_per_second: Number(row.throughput_requests_per_second),
}));
const summary = summarizeTrials(trials);
const summaryColumns = Object.keys(summary[0] || {});
await writeFile(resolve(runDir, "summary.csv"), stringifyCsv(summary, summaryColumns), "utf8");

const blockMap = new Map();
for (const row of trials) {
  if (!blockMap.has(row.block_id)) blockMap.set(row.block_id, new Map());
  blockMap.get(row.block_id).set(row.strategy, row);
}
const contrasts = [];
for (const [strategyA, strategyB] of [["s0", "s2"], ["s1", "s2"], ["s0", "s1"]]) {
  for (const outcome of ["double_booking_rate_percent", "p95_latency_ms", "throughput_requests_per_second"]) {
    const differences = [];
    for (const strategies of blockMap.values()) {
      const a = strategies.get(strategyA);
      const b = strategies.get(strategyB);
      if (a && b) differences.push(Number(a[outcome]) - Number(b[outcome]));
    }
    const ci = confidenceInterval95(differences);
    contrasts.push({
      comparison: `${strategyA}_minus_${strategyB}`,
      outcome,
      paired_blocks: differences.length,
      mean_difference: ci.mean,
      ci95_lower: ci.lower,
      ci95_upper: ci.upper,
      standard_deviation: ci.standard_deviation,
      interpretation_note: "Descriptive paired difference; CI is not a substitute for preregistered assumptions or a full inferential analysis.",
    });
  }
}
const contrastColumns = Object.keys(contrasts[0] || {});
await writeFile(resolve(runDir, "paired-contrasts.csv"), stringifyCsv(contrasts, contrastColumns), "utf8");

const fmt = (value, digits = 2) => Number(value).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const markdownTable = (rows, columns) => [
  `| ${columns.join(" | ")} |`,
  `| ${columns.map(() => "---").join(" | ")} |`,
  ...rows.map((row) => `| ${columns.map((column) => String(row[column])).join(" | ")} |`),
].join("\n");
const overviewRows = summary.map((row) => ({
  strategy: row.strategy,
  workload: row.workload_pattern,
  concurrency: row.concurrency_level,
  n: row.repetitions,
  violation_pct: fmt(row.mean_double_booking_rate_percent),
  violation_ci95: `${fmt(row.ci95_double_booking_lower)}–${fmt(row.ci95_double_booking_upper)}`,
  mean_latency_ms: fmt(row.mean_latency_ms),
  latency_ci95_ms: `${fmt(row.ci95_mean_latency_lower_ms)}–${fmt(row.ci95_mean_latency_upper_ms)}`,
  mean_p95_ms: fmt(row.mean_trial_p95_latency_ms),
  throughput_rps: fmt(row.mean_throughput_requests_per_second),
}));
const reportTemplate = [
  "# Nawasena Stay V4 — Research Analysis",
  "",
  "- **Run ID:** __DYNAMIC_RUN_ID__",
  "- **Profile:** __DYNAMIC_PROFILE__",
  "- **Status:** __DYNAMIC_STATUS__",
  "- **Dataset:** __DYNAMIC_DATASET__",
  "- **Trials:** __DYNAMIC_TRIAL_COUNT__",
  "- **Environment:** __DYNAMIC_DISTRIBUTION__; Node __DYNAMIC_NODE__; MySQL __DYNAMIC_MYSQL__; transaction isolation __DYNAMIC_ISOLATION__",
  "- **Database:** __DYNAMIC_DB__",
  "- **Concurrency factors:** __DYNAMIC_CONCURRENCY__",
  "- **Workload patterns:** __DYNAMIC_PATTERNS__",
  "- **Repetitions per cell:** __DYNAMIC_REPEATS__",
  "",
  "## Summary by strategy, workload, and concurrency",
  "",
  markdownTable(overviewRows, ["strategy", "workload", "concurrency", "n", "violation_pct", "violation_ci95", "mean_latency_ms", "latency_ci95_ms", "mean_p95_ms", "throughput_rps"]),
  "",
  "## Paired contrasts",
  "",
  "Differences are **strategy A minus strategy B** in matched randomized blocks. A negative latency difference means strategy A had lower latency; a positive double-booking difference means strategy A had more conflict. The 95% intervals are descriptive paired t intervals computed over blocks. They should be interpreted with the design, distribution, and sample size in mind. Do not make causal/significance claims solely because an interval crosses or excludes zero.",
  "",
  markdownTable(contrasts.map((row) => ({ comparison: row.comparison, outcome: row.outcome, n: row.paired_blocks, mean_diff: fmt(row.mean_difference), ci95: `${fmt(row.ci95_lower)}–${fmt(row.ci95_upper)}` })), ["comparison", "outcome", "n", "mean_diff", "ci95"]),
  "",
  "## Interpretation and claim boundaries",
  "",
  "1. This run is empirical measurement of this application on the captured local software/hardware/database configuration, using a generated synthetic hotel workload. It is not real customer data, not a certified TPC-C result, and not a guarantee of production capacity.",
  "2. The scenarios `hotspot`, `mixed`, and `distributed` are defined by this protocol, not distributions claimed to have been sampled from a hotel population. The generator's rates, segments, lead times, room mix, and booking cancellation assumptions are modelling assumptions unless calibrated against authorised anonymised property data.",
  "3. The primary integrity endpoint is overlap among `confirmed` bookings for the same room using half-open intervals `[check_in, check_out)`. `double_booking_rate_percent` is conflicted newly accepted booking IDs divided by accepted booking IDs, while `overlap_pair_count` counts pairwise violations; these are distinct metrics.",
  "4. Latency was measured by the client-side runner over an HTTP request and includes the local app/API/database path. Throughput is the concurrent burst request count divided by elapsed wall-clock seconds, not a sustained arrival-rate benchmark.",
  "5. This report is descriptive. Before final thesis claims, review assumptions, residuals/distributions, outliers, dependence between paired observations, effect sizes, and threats to validity with the thesis supervisor/statistical reviewer. Preserve raw request CSV, manifest, environment snapshot, source hashes, and lockfile copy.",
  "",
  "## Reproducibility artefacts",
  "",
  "- `run-manifest.json`: factor design, timestamps, source hashes, lockfile hash, artifact hashes, environment, and claim boundary.",
  "- `environment.json`: OS/hardware/runtime/MySQL details recorded at run start.",
  "- `package-lock.json`: exact dependency-resolution snapshot used in the run.",
  "- `source-manifest.json`: source and protocol SHA-256 hashes.",
  "- `protocol/`: archived thesis protocol, data dictionary, and references.",
  "- `dataset/`: generated dataset, normalized CSVs, and dataset manifest with checksums.",
  "- `request-level.csv`: one row per request.",
  "- `trial-level.csv`: one row per trial.",
  "- `booking-state.jsonl.gz`: before/after persisted booking snapshots and measured burst durations.",
  "- `summary.csv`: aggregate metrics and 95% confidence intervals.",
  "- `paired-contrasts.csv`: matched block differences.",
  "- `analysis-manifest.json`: checksums of the analysis inputs and outputs.",
  "",
  "Generated from the recorded completed run; no results are fabricated or extrapolated."
].join("\n");
const reportValues = {
  __DYNAMIC_RUN_ID__: manifest.run_id,
  __DYNAMIC_PROFILE__: manifest.profile,
  __DYNAMIC_STATUS__: manifest.status,
  __DYNAMIC_DATASET__: manifest.dataset_id,
  __DYNAMIC_TRIAL_COUNT__: manifest.trial_count,
  __DYNAMIC_DISTRIBUTION__: environment.operating_system?.distribution || environment.operating_system?.platform || "unknown",
  __DYNAMIC_NODE__: environment.runtime?.node || "unknown",
  __DYNAMIC_MYSQL__: environment.database?.mysql_version || "unknown",
  __DYNAMIC_ISOLATION__: environment.database?.isolation_level || "unknown",
  __DYNAMIC_DB__: environment.database?.database_name || "unknown",
  __DYNAMIC_CONCURRENCY__: (manifest.factors?.concurrency_levels || []).join(", "),
  __DYNAMIC_PATTERNS__: (manifest.factors?.workloads || []).join(", "),
  __DYNAMIC_REPEATS__: manifest.factors?.repetitions ?? "unknown",
};
const report = Object.entries(reportValues).reduce((output, [token, value]) => output.replaceAll(token, String(value)), reportTemplate);
if (/__DYNAMIC_[A-Z_]+__/.test(report)) throw new Error("Analysis report contains unresolved metadata placeholders.");
await writeFile(resolve(runDir, "analysis-report.md"), report, "utf8");
const sha256File = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const analysisManifest = {
  analysis_version: "4.0.0",
  run_id: manifest.run_id,
  created_at_utc: new Date().toISOString(),
  method_note: "Descriptive summaries and paired t-intervals only; not an automatic significance test.",
  input_sha256: {
    "run-manifest.json": await sha256File(resolve(runDir, "run-manifest.json")),
    "trial-level.csv": await sha256File(resolve(runDir, "trial-level.csv")),
    "request-level.csv": await sha256File(resolve(runDir, "request-level.csv")),
    [STATE_EVIDENCE_FILE]: await sha256StateArchive(resolve(runDir, STATE_EVIDENCE_FILE)),
  },
  output_sha256: {
    "summary.csv": await sha256File(resolve(runDir, "summary.csv")),
    "paired-contrasts.csv": await sha256File(resolve(runDir, "paired-contrasts.csv")),
    "analysis-report.md": await sha256File(resolve(runDir, "analysis-report.md")),
  },
};
await writeFile(resolve(runDir, "analysis-manifest.json"), `${JSON.stringify(analysisManifest, null, 2)}\n`, "utf8");
console.log("Research analysis written:");
console.log(`- ${resolve(runDir, "summary.csv")}`);
console.log(`- ${resolve(runDir, "paired-contrasts.csv")}`);
console.log(`- ${resolve(runDir, "analysis-report.md")}`);
console.log(`- ${resolve(runDir, "analysis-manifest.json")}`);
