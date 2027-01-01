import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function read(relativePath) {
  return readFile(resolve(root, relativePath), "utf8");
}

test("lint toolchain uses maintained ESLint 10-compatible React and TypeScript plugins", async () => {
  const manifest = JSON.parse(await read("package.json"));
  const dev = manifest.devDependencies;
  const config = await read("eslint.config.mjs");
  const bootstrap = await read("scripts/bootstrap-local.sh");

  assert.equal(dev.eslint, "10.12.0");
  assert.equal(dev["@eslint/js"], "10.0.1");
  assert.equal(dev["@eslint-react/eslint-plugin"], "5.27.2");
  assert.equal(dev["eslint-plugin-react-a11y"], "2.5.3");
  assert.equal(dev["eslint-plugin-react-hooks"], "7.1.1");
  assert.equal(dev["typescript-eslint"], "8.71.1");
  assert.equal(dev["eslint-plugin-react"], undefined);
  assert.equal(dev["eslint-plugin-jsx-a11y"], undefined);
  assert.match(config, /@eslint-react\/eslint-plugin/);
  assert.match(config, /eslint-plugin-react-a11y/);
  assert.match(config, /"react-a11y\/alt-text": "error"/);
  assert.match(config, /"@eslint-react\/dom-no-missing-button-type": "error"/);
  assert.doesNotMatch(config, /"@eslint-react\/dom\/no-missing-button-type"/);
  assert.doesNotMatch(config, /react-a11y\/img-requires-alt/);
  assert.doesNotMatch(config, /from "eslint-plugin-react"/);
  assert.doesNotMatch(config, /from "eslint-plugin-jsx-a11y"/);
  assert.match(bootstrap, /if \[\[ -f package-lock\.json \]\]; then\s+npm ci --no-audit --no-fund/);
  assert.match(bootstrap, /npm install --no-audit --no-fund/);
  assert.doesNotMatch(bootstrap, /^npm ci\s*$/m);
});

test("runtime-contract regression test has no unnecessary escaped double quotes", async () => {
  const contract = await read("tests/unit/next-runtime-contract.test.mjs");
  assert.equal(contract.includes(String.raw`\"`), false);
});


test("full-archive bootstrap template exists and declares required environment keys", async () => {
  const envExample = await read(".env.example");
  const bootstrap = await read("scripts/bootstrap-local.sh");

  for (const key of [
    "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME",
    "ADMIN_NAME", "ADMIN_EMAIL", "ADMIN_PASSWORD", "ADMIN_SESSION_DAYS",
    "ENABLE_TEST_RESET",
  ]) {
    assert.match(envExample, new RegExp(`^${key}=`, "m"), `${key} missing from .env.example`);
  }
  assert.match(bootstrap, /if \[\[ ! -f \.env\.example \]\]/);
});
