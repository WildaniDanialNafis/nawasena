import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

/**
 * Runtime files and runtime dependency declarations that materially affect the
 * stored experiment. The package manifest is represented by its dependencies
 * only so changes to development-only lint tooling do not invalidate a runtime
 * experiment whose Next/React/MySQL runtime dependencies are unchanged.
 */
export const EXPERIMENT_SOURCE_FILES = [
  "app/api/availability/route.ts",
  "app/api/booking/route.ts",
  "app/api/reset/route.ts",
  "app/api/verify/route.ts",
  "db/schema.sql",
  "lib/booking-validation.ts",
  "lib/db.ts",
  "lib/seed-data.mjs",
  "next.config.ts",
  "package.json#runtime-dependencies",
  "scripts/db-config.mjs",
  "research/v4/local-server.mjs",
  "research/v4/local-verify.mjs",
  "research/v4/local-api.mjs",
  "research/v4/local-db-identity.mjs",
  "tests/scripts/experiment-source-files.mjs",
  "tests/scripts/load-metrics.mjs",
  "tests/scripts/load-test.mjs",
  "tests/scripts/validate-results.mjs",
];

async function sourceBytes(relativePath) {
  if (relativePath === "package.json#runtime-dependencies") {
    const manifest = JSON.parse(await readFile(resolve("package.json"), "utf8"));
    const dependencies = Object.fromEntries(
      Object.entries(manifest.dependencies ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    );
    return Buffer.from(JSON.stringify(dependencies));
  }
  if (relativePath === "next.config.ts") {
    const config = await readFile(resolve(relativePath), "utf8");
    // Only this explicitly development-only allowlist is normalized away.
    // Runtime settings remain part of the experiment fingerprint.
    const normalized = config.replace(
      /^\s*\/\/ Allow ngrok free\/reserved domains[^\r\n]*\r?\n\s*allowedDevOrigins:\s*\[[^\]]*\],\r?\n/m,
      "",
    );
    return Buffer.from(normalized);
  }
  return readFile(resolve(relativePath));
}

export async function computeExperimentSourceHashes() {
  const entries = await Promise.all(EXPERIMENT_SOURCE_FILES.map(async (relativePath) => {
    const bytes = await sourceBytes(relativePath);
    return [relativePath, createHash("sha256").update(bytes).digest("hex")];
  }));
  return Object.fromEntries(entries);
}
