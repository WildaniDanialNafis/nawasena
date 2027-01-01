import { percentile, rounded } from "./metrics.mjs";

const T_CRITICAL_95 = [
  0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262,
  2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093,
  2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045,
];

// Student-t 97.5th percentile. Exact tabulated values cover df 1-29;
// a Cornish-Fisher expansion provides a much better finite-df approximation
// than substituting 1.96 for every larger sample (for example df=149).
function tCritical95(degreesOfFreedom) {
  if (degreesOfFreedom >= 1 && degreesOfFreedom < T_CRITICAL_95.length) return T_CRITICAL_95[degreesOfFreedom];
  if (degreesOfFreedom < 1) return 0;
  const z = 1.959963984540054;
  const v = degreesOfFreedom;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  return z
    + (z3 + z) / (4 * v)
    + (5 * z5 + 16 * z3 + 3 * z) / (96 * v ** 2)
    + (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * v ** 3);
}

export function mean(values) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

export function sampleStandardDeviation(values) {
  if (values.length < 2) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + ((value - average) ** 2), 0) / (values.length - 1));
}

export function confidenceInterval95(values) {
  if (values.length === 0) return { lower: 0, upper: 0, mean: 0, standard_deviation: 0, n: 0 };
  const average = mean(values);
  const sd = sampleStandardDeviation(values);
  if (values.length === 1) return { lower: average, upper: average, mean: rounded(average), standard_deviation: 0, n: 1 };
  const df = values.length - 1;
  const critical = tCritical95(df);
  const margin = critical * sd / Math.sqrt(values.length);
  return {
    lower: rounded(average - margin),
    upper: rounded(average + margin),
    mean: rounded(average),
    standard_deviation: rounded(sd),
    n: values.length,
  };
}

export function summarizeTrials(rows, groupKeys = ["strategy", "concurrency_level", "workload_pattern"]) {
  const groups = new Map();
  for (const row of rows) {
    const key = groupKeys.map((column) => row[column]).join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const rate = confidenceInterval95(group.map((row) => Number(row.double_booking_rate_percent)));
    const throughput = confidenceInterval95(group.map((row) => Number(row.throughput_requests_per_second)));
    const meanLatency = confidenceInterval95(group.map((row) => Number(row.mean_latency_ms)));
    const p95Latency = group.map((row) => Number(row.p95_latency_ms));
    return {
      strategy: first.strategy,
      concurrency_level: Number(first.concurrency_level),
      workload_pattern: first.workload_pattern,
      repetitions: group.length,
      mean_double_booking_rate_percent: rate.mean,
      ci95_double_booking_lower: Math.max(0, rate.lower),
      ci95_double_booking_upper: Math.min(100, rate.upper),
      sd_double_booking_rate_percent: rate.standard_deviation,
      mean_consistency_percent: rounded(mean(group.map((row) => Number(row.consistency_percent)))),
      mean_latency_ms: meanLatency.mean,
      ci95_mean_latency_lower_ms: Math.max(0, meanLatency.lower),
      ci95_mean_latency_upper_ms: Math.max(0, meanLatency.upper),
      median_trial_mean_latency_ms: rounded(percentile(group.map((row) => Number(row.mean_latency_ms)), 0.5)),
      mean_trial_p95_latency_ms: rounded(mean(p95Latency)),
      mean_throughput_requests_per_second: throughput.mean,
      ci95_throughput_lower: Math.max(0, throughput.lower),
      ci95_throughput_upper: Math.max(0, throughput.upper),
      total_requests: group.reduce((sum, row) => sum + Number(row.request_count), 0),
      total_accepted: group.reduce((sum, row) => sum + Number(row.accepted_count), 0),
      total_overlap_pairs: group.reduce((sum, row) => sum + Number(row.overlap_pair_count), 0),
      total_unexpected_responses: group.reduce((sum, row) => sum + Number(row.unexpected_response_count), 0),
    };
  }).sort((a, b) => a.strategy.localeCompare(b.strategy)
    || a.concurrency_level - b.concurrency_level
    || a.workload_pattern.localeCompare(b.workload_pattern));
}
