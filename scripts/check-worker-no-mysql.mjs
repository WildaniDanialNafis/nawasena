import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";

const markers = /mysql2|lib_db_ts|ER_ACCESS_DENIED_ERROR|MySQL server has gone away|createPool\s*[:=(]/i;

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
        const match = markers.exec(await readFile(path, "utf8"));
        if (match) throw new Error(`MySQL runtime marker: ${name} (${match[0].replace(/\s+/g, " ")})`);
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
