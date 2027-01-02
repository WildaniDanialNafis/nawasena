import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { researchCiAuth } from "../../research/v4/lib/ci-auth.mjs";
import { readResearchIdentity } from "../../research/v4/local-db-identity.mjs";

test("disposable research CI auth is opt-in, pins RSA key and rejects mismatched connection boundaries", () => {
  assert.deepEqual(researchCiAuth({}), {});
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const valid = { NAWASENA_RESEARCH_CI_PUBLIC_KEY: pem, NAWASENA_RESEARCH_CI_UUID: "12345678-1234-1234-1234-123456789abc",
    DB_HOST: "127.0.0.1", DB_NAME: "hotel_booking_research_v4", DB_USER: "research_ci", DB_PORT: "3307", DB_PASSWORD: "a".repeat(64) };
  assert.deepEqual(researchCiAuth(valid), { serverPublicKey: pem, allowPublicKeyRetrieval: false });
  for (const [key, value] of Object.entries({ DB_HOST: "remote.example", DB_NAME: "hotel_booking", DB_USER: "root",
    DB_PORT: "65536", DB_PASSWORD: "wrong", NAWASENA_RESEARCH_CI_PUBLIC_KEY: "", NAWASENA_RESEARCH_CI_UUID: "" })) {
    assert.throws(() => researchCiAuth({ ...valid, [key]: value }), /Refused invalid/);
  }
  const { publicKey: ec } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  assert.throws(() => researchCiAuth({ ...valid, NAWASENA_RESEARCH_CI_PUBLIC_KEY: ec.export({ type: "spki", format: "pem" }) }), /RSA public key/);
});
test("research identity rejects a different local MySQL UUID when CI pin is set", async () => {
  const previous = process.env.NAWASENA_RESEARCH_CI_UUID;
  try {
    process.env.NAWASENA_RESEARCH_CI_UUID = "12345678-1234-1234-1234-123456789abc";
    const mock = (uuid) => ({ execute: async () => [[{ name: "hotel_booking_research_v4", server_uuid: uuid }]] });
    assert.match(await readResearchIdentity(mock(process.env.NAWASENA_RESEARCH_CI_UUID)), /^[a-f0-9]{64}$/);
    await assert.rejects(readResearchIdentity(mock("abcdefab-1234-1234-1234-123456789abc")), /UUID does not match/);
  } finally {
    if (previous === undefined) delete process.env.NAWASENA_RESEARCH_CI_UUID;
    else process.env.NAWASENA_RESEARCH_CI_UUID = previous;
  }
});
test("CI pilot only runs on approved branch pushes and uses the complete local evidence pipeline", async () => {
  const read = (p) => readFile(new URL("../../" + p, import.meta.url), "utf8");
  const [workflow, launcher, runner, config] = await Promise.all([".github/workflows/ci.yml", "research/v4/run-ci-pilot.sh", "research/v4/run-experiment.mjs", "scripts/db-config.mjs"].map(read));
  const job = workflow.slice(workflow.indexOf("\n  research_pilot:"), workflow.indexOf("\n  deploy_staging:"));
  assert.match(job, /github.event_name == 'push' && github.ref == 'refs\/heads\/devtrack\/go-by-code'/);
  assert.match(job, /needs: quality/);
  assert.doesNotMatch(job, /secrets\.|wrangler|deploy_staging|environment: staging/);
  assert.match(launcher, /env -i/);
  assert.match(launcher, /docker --host unix:\/\/\/var\/run\/docker.sock/);
  assert.match(launcher, /--publish 127\.0\.0\.1::3306/);
  assert.match(launcher, /RESEARCH_PROFILE=pilot RESEARCH_SEED=20261019/);
  assert.doesNotMatch(launcher, /--env-file|sudo mysql|allowPublicKeyRetrieval: true/);
  const steps = ["generate-dataset.mjs", "validate-dataset.mjs", "seed-research-db.mjs", "local-server.mjs", "run-experiment.mjs", "validate-run.mjs", "analyze-results.mjs"];
  let position = 0;
  for (const step of steps) { const next = launcher.indexOf(step, position); assert.ok(next >= position, step); position = next + step.length; }
  assert.match(launcher, /validate-run\.mjs "\$RUN_DIR" --require-analysis/);
  assert.match(launcher, /docker_local rm -f "\$cid"/);
  assert.match(runner, /"research\/v4\/run-ci-pilot.sh"/);
  assert.match(config, /\.\.\.researchCiAuth\(\)/);
});

test("pilot account is created explicitly with exact table DML grants and fail-closed privilege verification", async () => {
  const launcher = await readFile(new URL("../../research/v4/run-ci-pilot.sh", import.meta.url), "utf8");
  assert.doesNotMatch(launcher, /--env MYSQL_USER|--env MYSQL_PASSWORD|REVOKE ALL|GRANT ALL/);
  const create = launcher.indexOf("CREATE USER 'research_ci'@");
  const grant = launcher.indexOf("GRANT SELECT, INSERT, UPDATE, DELETE ON");
  const verify = launcher.indexOf("information_schema.TABLE_PRIVILEGES");
  const seed = launcher.indexOf("node research/v4/seed-research-db.mjs");
  assert.ok(create >= 0 && create < grant && grant < verify && verify < seed);
  assert.match(launcher, /TABLE_SCHEMA='hotel_booking_research_v4' AND TABLE_TYPE='BASE TABLE'/);
  assert.match(launcher, /IS_GRANTABLE='NO'/);
  assert.match(launcher, /information_schema.USER_PRIVILEGES/);
  assert.match(launcher, /information_schema.SCHEMA_PRIVILEGES/);
  assert.match(launcher, /"\$global_count" == 0 && "\$schema_count" == 0/);
});
