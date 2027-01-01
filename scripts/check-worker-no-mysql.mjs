import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";

const markers = /mysql2|lib_db_ts|ER_ACCESS_DENIED_ERROR|MySQL server has gone away|createPool\s*[:=(]/i;

// Next 16.5.3 embeds this default optimization list even without the package.
// These exact spans were verified in CI artifact 18408999857; never allowlist
// a package name, an entire file, or changed metadata. Re-audit on upgrades.
const metadataFingerprints = new Map([
  ["middleware/handler.mjs", [
    "5c3ece3ad5c166affa8ddb932c32c1455f47422a135038cf8627a380234d49de",
  ]],
  ["server-functions/default/handler.mjs", [
    "5c3ece3ad5c166affa8ddb932c32c1455f47422a135038cf8627a380234d49de",
    "0c581bf29265a13b6c4cb1928d9957a15e2088afae0893e49439e0bee46be313",
  ]],
  ["server-functions/default/index.mjs", [
    "5296af7e534132531e94a30277b7592ed35f780f0351b71e0e040da178e8a584",
  ]],
  ["server-functions/default/node_modules/next/dist/server/config.js", [
    "fb213e7a34f2d1a9a849f57f37a66645f21641244cb8986259eb9c66ea71a101",
  ]],
]);

function findUnexpectedMarker(name, source) {
  const matches = [...source.matchAll(new RegExp(markers.source, "gi"))];
  if (!matches.length) return undefined;
  const fingerprints = new Set(metadataFingerprints.get(name));
  if (!fingerprints.size) return matches[0];
  const candidates = name.endsWith("/next/dist/server/config.js")
    ? /result\.experimental\.optimizePackageImports = \[[\s\S]*?\n    \](?=;)/g
    : /(?<![\w$])(?:"optimizePackageImports"|optimizePackageImports)\s*:\s*\[[^\]]*\]/g;
  const verifiedOffsets = new Set();
  for (const candidate of source.matchAll(candidates)) {
    const digest = createHash("sha256").update(candidate[0]).digest("hex");
    if (!fingerprints.delete(digest)) continue;
    const literal = /(["'])@effect\/sql-mysql2\1/g;
    for (const item of candidate[0].matchAll(literal)) {
      verifiedOffsets.add(candidate.index + item.index + item[0].indexOf("mysql2"));
    }
  }
  return matches.find((match) => !verifiedOffsets.has(match.index));
}

export async function checkWorker(root) {
  const base = resolve(root);
  if (!(await stat(join(base, "worker.js"))).isFile()) throw new Error("Missing Worker entry point.");
  if (!(await stat(join(base, "server-functions"))).isDirectory()) throw new Error("Missing Worker server functions.");
  let checked = 0;
  let serverFiles = 0;
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(base, path);
      if (entry.isSymbolicLink()) throw new Error(`Uninspected Worker symlink: ${name}`);
      if (markers.test(name)) throw new Error(`MySQL runtime path: ${name}`);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && /\.(?:[cm]?js)$/.test(name)) {
        checked++;
        if (name.startsWith("server-functions/")) serverFiles++;
        const match = findUnexpectedMarker(name, await readFile(path, "utf8"));
        if (match) throw new Error(`MySQL runtime marker: ${name} (${match[0].replace(/\s+/g, " ")})`);
      } else if (entry.isFile() && /(?:^|\/)(?:package\.json|[^/]+\.nft\.json)$/.test(name)) {
        // Traced dependency metadata must never reference MySQL, even if no
        // executable implementation was copied into the artifact.
        const match = markers.exec(await readFile(path, "utf8"));
        if (match) throw new Error(`MySQL dependency marker: ${name} (${match[0].replace(/\s+/g, " ")})`);
      }
    }
  }
  await walk(base);
  if (!serverFiles) throw new Error("No executable Worker server files inspected.");
  return checked;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const checked = await checkWorker(".open-next");
  console.log(`Worker MySQL boundary: ${checked} executable files inspected.`);
}
