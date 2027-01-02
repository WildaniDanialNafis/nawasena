import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildDataset } from "../../research/v4/generate-dataset.mjs";

const generator = resolve(import.meta.dirname, "../../research/v4/generate-dataset.mjs");
const validator = resolve(import.meta.dirname, "../../research/v4/validate-dataset.mjs");
const exec = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const digest = (value) => createHash("sha256").update(value).digest("hex");

test("dataset validator rejects incomplete, inconsistent and rehashed fabricated evidence", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "nawasena-dataset-evidence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const datasetPath = join(dir, "dataset.json");
  const manifestPath = join(dir, "dataset-manifest.json");
  const made = exec(generator, ["--seed", "20261019", "--base-date", "2030-01-01", "--rooms", "10", "--guests", "100", "--horizon-days", "60", "--experiment-offset-days", "20", "--output", dir]);
  assert.equal(made.status, 0, made.stderr);
  const originalManifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const originalDataset = await readFile(datasetPath, "utf8");
  const originalCsv = await readFile(join(dir, "rooms.csv"), "utf8");
  const validate = () => exec(validator, [datasetPath]);
  const initial = validate();
  assert.equal(initial.status, 0, initial.stderr);
  const saveManifest = (manifest) => writeFile(manifestPath, JSON.stringify(manifest));
  const reject = (pattern) => {
    const result = validate();
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, pattern);
  };

  const missing = structuredClone(originalManifest);
  delete missing.output_files["dataset.json"];
  await saveManifest(missing);
  reject(/checksum inventory/);

  const extra = structuredClone(originalManifest);
  extra.output_files["../outside.csv"] = "a".repeat(64);
  await saveManifest(extra);
  reject(/checksum inventory/);

  const wrongMeta = structuredClone(originalManifest);
  wrongMeta.profile.room_count++;
  await saveManifest(wrongMeta);
  reject(/manifest metadata mismatch/);

  const alteredCsv = originalCsv.replace(/Standard/g, "Fabricated");
  assert.notEqual(alteredCsv, originalCsv);
  await writeFile(join(dir, "rooms.csv"), alteredCsv);
  const rehashed = structuredClone(originalManifest);
  rehashed.output_files["rooms.csv"] = digest(alteredCsv);
  await saveManifest(rehashed);
  reject(/rooms.csv value mismatch/);
  await writeFile(join(dir, "rooms.csv"), originalCsv);

  // Forge matching JSON, CSV and hashes but retain the original seed and metadata.
  const fabricated = JSON.parse(originalDataset);
  fabricated.rooms = fabricated.rooms.map((room) => ({ ...room, name: room.name.replaceAll("Kamar", "Fabricated") }));
  const text = JSON.stringify(fabricated) + "\n";
  await writeFile(datasetPath, text);
  // Change only the name field's literal text (not type/type_code).
  const csv = originalCsv.split("\n").map((line, index) => {
    if (index === 0 || !line) return line;
    const fields = line.split(",");
    fields[2] = fields[2].replaceAll("Kamar", "Fabricated");
    return fields.join(",");
  }).join("\n");
  assert.notEqual(text, originalDataset);
  await writeFile(join(dir, "rooms.csv"), csv);
  const fabricatedManifest = structuredClone(originalManifest);
  fabricatedManifest.output_files["dataset.json"] = digest(text);
  fabricatedManifest.output_files["rooms.csv"] = digest(csv);
  await saveManifest(fabricatedManifest);
  reject(/differs from deterministic generator replay/);
  await writeFile(datasetPath, originalDataset);
  await writeFile(join(dir, "rooms.csv"), originalCsv);
  await saveManifest(originalManifest);
  assert.equal(validate().status, 0);
});

test("generator rejects aliased 32-bit seeds and non-integer factors", () => {
  const options = { baseDate: "2030-01-01", rooms: 10, guests: 100, horizonDays: 60, experimentOffsetDays: 20 };
  assert.throws(() => buildDataset({ ...options, seed: 4294967297 }), /32-bit/);
  assert.throws(() => buildDataset({ ...options, rooms: 10.5 }), /bilangan bulat/);
});
