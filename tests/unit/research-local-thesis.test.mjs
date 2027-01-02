import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertPinnedMysqlImage, assertThesisLaunchEvidence, THESIS_LAUNCH_FILE, THESIS_LAUNCH_SOURCES } from "../../research/v4/lib/thesis-launch-evidence.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const digest = "sha256:" + "a".repeat(64);
const sha = "b".repeat(64);
const identity = "c".repeat(64);
const valid = {
  version: 1, profile: "thesis", git_commit: sha,
  image_ref: "docker.io/library/mysql@" + digest,
  image_id: "sha256:" + "d".repeat(64),
  repo_digests: ["mysql@" + digest], docker_server_version: "28.0.0",
  approval_reference: "review-001", seed: 20261019, base_date: "2026-10-19",
  table_dml_grants: 76, database_identity_sha256: identity,
};
const runtime = { gitCommit: sha, dataset: { synthetic: true, seed: 20261019, base_date: "2026-10-19" }, databaseIdentity: identity };

test("thesis launcher requires the approved pinned official image and exact observed launch identity", () => {
  assert.doesNotThrow(() => assertThesisLaunchEvidence(valid, runtime));
  for (const bad of [
    { profile: "pilot" }, { image_ref: "mysql:8.4" }, { image_ref: "docker.io/other/mysql@" + digest },
    { repo_digests: ["other/mysql@" + digest] }, { repo_digests: [] }, { image_id: "unverified" },
    { git_commit: "e".repeat(64) }, { docker_server_version: "27.5.1" },
    { table_dml_grants: 75 }, { table_dml_grants: 77 }, { approval_reference: "" },
    { seed: 42 }, { base_date: "2027-01-02" }, { database_identity_sha256: "a".repeat(64) },
  ]) assert.throws(() => assertThesisLaunchEvidence({ ...valid, ...bad }, runtime));
  for (const bad of [{ gitCommit: "e".repeat(64) }, { databaseIdentity: "a".repeat(64) },
    { dataset: { ...runtime.dataset, synthetic: false } }, { dataset: { ...runtime.dataset, seed: 42 } }]) {
    assert.throws(() => assertThesisLaunchEvidence(valid, { ...runtime, ...bad }));
  }
  assert.doesNotThrow(() => assertPinnedMysqlImage(valid.image_ref, [valid.image_ref]));
});

test("thesis launcher rejects missing execution authorization arguments and CI before reaching Docker", () => {
  const launcher = "research/v4/run-local-thesis.sh";
  for (const [args, env] of [
    [[], {}],
    [["--execute-thesis", sha, "mysql:8.4", "review-001"], {}],
    [["--execute-thesis", sha, digest, "review-001"], { CI: "true" }],
    [["--execute-thesis", sha, digest, "review-001"], { GITHUB_ACTIONS: "true" }],
  ]) {
    const result = spawnSync("bash", [launcher, ...args], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, ...env }, timeout: 2000 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Usage after separate approval|REFUSED: use a normal local user outside CI/);
  }
});

test("local thesis has a separate frozen launcher with no inherited DB or deployment credential path", async () => {
  const read = (p) => readFile(new URL("../../" + p, import.meta.url), "utf8");
  const [launcher, legacy, pkg, runner, validator, workflow] = await Promise.all([
    THESIS_LAUNCH_SOURCES[0], "research/v4/run-experiment-suite.sh", "package.json",
    "research/v4/run-experiment.mjs", "research/v4/validate-run.mjs", ".github/workflows/ci.yml",
  ].map(read));
  assert.equal(JSON.parse(pkg).scripts["research:thesis"], "bash research/v4/run-local-thesis.sh");
  assert.match(legacy, /\[\[ "\$\{RESEARCH_PROFILE:-thesis\}" != pilot \]\]/);
  assert.match(launcher, /exec env -i PATH="\$PATH" TZ=UTC bash -c/);
  assert.match(launcher, /git status --porcelain=v1 --untracked-files=all/);
  assert.match(launcher, /--host unix:\/\/\/var\/run\/docker.sock/);
  assert.match(launcher, /--pull=never --publish 127\.0\.0\.1::3306/);
  assert.match(launcher, /docker_local rm -f -v "\$cid"/);
  assert.match(launcher, /NAWASENA_RESEARCH_CI_UUID="\$server_uuid"/);
  assert.match(launcher, /"\$global_count" == 0 && "\$schema_count" == 0/);
  assert.match(launcher, /RESEARCH_PROFILE=thesis RESEARCH_SEED=20261019 S1_RACE_DELAY_MS=50 REQUEST_TIMEOUT_MS=30000/);
  assert.doesNotMatch(launcher, /--env-file|sudo mysql|--privileged|--network host|--mount|wrangler deploy|ngrok http/);
  const steps = ["generate-dataset.mjs", "validate-dataset.mjs", "seed-research-db.mjs", "local-server.mjs", "run-experiment.mjs", "validate-run.mjs", "analyze-results.mjs", 'validate-run.mjs "$RUN_DIR" --require-analysis'];
  let position = 0;
  for (const step of steps) {
    const next = launcher.indexOf(step, position);
    assert.ok(next >= position, step);
    position = next + step.length;
  }
  assert.equal(THESIS_LAUNCH_FILE, "thesis-launch.json");
  assert.match(runner, /artifactHashes\[THESIS_LAUNCH_FILE\] = thesisLaunchHash/);
  assert.match(runner, /\.\.\.THESIS_LAUNCH_SOURCES/);
  assert.match(validator, /artifactPaths\.push\(\[THESIS_LAUNCH_FILE/);
  assert.match(validator, /assertThesisLaunchEvidence\(launch,/);
  assert.doesNotMatch(workflow, /run-local-thesis\.sh|npm run research:thesis/);
});
