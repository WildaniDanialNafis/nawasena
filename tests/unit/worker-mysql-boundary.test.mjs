import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkWorker } from "../../scripts/check-worker-no-mysql.mjs";

test("Worker scan fails closed on missing server code and detects MySQL artifacts", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "worker-mysql-boundary-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(checkWorker(root));
  await mkdir(join(root, "server-functions"));
  await writeFile(join(root, "worker.js"), "export default {};");
  await assert.rejects(checkWorker(root), /No executable Worker server files/);
  const chunk = join(root, "server-functions", "index.mjs");
  await writeFile(chunk, "export const handler = () => 404;");
  assert.equal(await checkWorker(root), 2);
  await writeFile(chunk, 'import("mysql2/promise");');
  await assert.rejects(checkWorker(root), /MySQL runtime marker: .*index\.mjs \(mysql2\)/);
});
