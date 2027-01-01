import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

// Independent snapshot of Next 16.5.3's optimization metadata in artifact 18408999857.
const packages = [
  "lucide-react", "date-fns", "lodash-es", "ramda", "antd", "react-bootstrap", "ahooks",
  "@ant-design/icons", "@headlessui/react", "@headlessui-float/react",
  "@heroicons/react/20/solid", "@heroicons/react/24/solid", "@heroicons/react/24/outline",
  "@visx/visx", "@tremor/react", "rxjs", "@mui/material", "@mui/icons-material", "recharts",
  "react-use", "effect", "@effect/schema", "@effect/platform", "@effect/platform-node",
  "@effect/platform-browser", "@effect/platform-bun", "@effect/sql", "@effect/sql-mssql",
  "@effect/sql-mysql2", "@effect/sql-pg", "@effect/sql-sqlite-node", "@effect/sql-sqlite-bun",
  "@effect/sql-sqlite-wasm", "@effect/sql-sqlite-react-native", "@effect/rpc",
  "@effect/rpc-http", "@effect/typeclass", "@effect/experimental", "@effect/opentelemetry",
  "@material-ui/core", "@material-ui/icons", "@tabler/icons-react", "mui-core",
  "react-icons/ai", "react-icons/bi", "react-icons/bs", "react-icons/cg", "react-icons/ci",
  "react-icons/di", "react-icons/fa", "react-icons/fa6", "react-icons/fc", "react-icons/fi",
  "react-icons/gi", "react-icons/go", "react-icons/gr", "react-icons/hi", "react-icons/hi2",
  "react-icons/im", "react-icons/io", "react-icons/io5", "react-icons/lia", "react-icons/lib",
  "react-icons/lu", "react-icons/md", "react-icons/pi", "react-icons/ri", "react-icons/rx",
  "react-icons/si", "react-icons/sl", "react-icons/tb", "react-icons/tfi", "react-icons/ti",
  "react-icons/vsc", "react-icons/wi",
];
const compact = "optimizePackageImports:" + JSON.stringify(packages);
const quoted = '"optimizePackageImports":' + JSON.stringify(packages);
const spaced = '"optimizePackageImports": [' + packages.map((p) => JSON.stringify(p)).join(", ") + "]";
const vendor = [
  "result.experimental.optimizePackageImports = [",
  "        ...new Set([",
  "            ...userProvidedOptimizePackageImports,",
  ...packages.flatMap((p, i) => [
    ...(p === "react-icons/ai" ? [
      "            // We don't support wildcard imports for these configs, e.g. `react-icons/*`",
      "            // so we need to add them manually.",
      "            // In the future, we should consider automatically detecting packages that",
      "            // need to be optimized.",
    ] : []),
    "            '" + p + "'" + (i === packages.length - 1 ? "" : ","),
  ]),
  "        ])",
  "    ];",
].join("\n");

test("only audited Next metadata is accepted; all other MySQL evidence fails closed", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "worker-mysql-metadata-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const middleware = join(root, "middleware", "handler.mjs");
  const handler = join(root, "server-functions", "default", "handler.mjs");
  const index = join(root, "server-functions", "default", "index.mjs");
  const config = join(root, "server-functions", "default", "node_modules", "next", "dist", "server", "config.js");
  await mkdir(dirname(middleware), { recursive: true });
  await mkdir(dirname(config), { recursive: true });
  await writeFile(join(root, "worker.js"), "export default {};");
  const middlewareSource = "const config = {" + compact + "};";
  await writeFile(middleware, middlewareSource);
  await writeFile(handler, "const a = {" + quoted + "}; const b = {" + compact + "};");
  await writeFile(index, "const config = {" + spaced + "};");
  await writeFile(config, vendor);
  assert.equal(await checkWorker(root), 5);

  for (const executable of [
    'import("mysql2/promise");',
    'require("mysql2");',
    'import("@effect/sql-mysql2");',
    'const pool = createPool();',
    'const legacy = "lib_db_ts";',
    'const error = "ER_ACCESS_DENIED_ERROR";',
    'const error = "MySQL server has gone away";',
  ]) {
    await writeFile(middleware, middlewareSource + "\n" + executable);
    await assert.rejects(checkWorker(root), /MySQL runtime marker: middleware\/handler\.mjs/);
  }
  await writeFile(middleware, "const config = {" + compact.replace("lucide-react", "changed") + "};");
  await assert.rejects(checkWorker(root), /MySQL runtime marker/);
  await writeFile(middleware, middlewareSource + "\nconst duplicate = {" + compact + "};");
  await assert.rejects(checkWorker(root), /MySQL runtime marker/);
  await writeFile(middleware, middlewareSource);

  const unrelated = join(root, "unrelated.mjs");
  await writeFile(unrelated, middlewareSource);
  await assert.rejects(checkWorker(root), /MySQL runtime marker: unrelated\.mjs/);
  await rm(unrelated);

  const manifest = join(root, "server-functions", "default", "package.json");
  await writeFile(manifest, '{"dependencies":{"mysql2":"3.27.0"}}');
  await assert.rejects(checkWorker(root), /MySQL dependency marker/);
  await rm(manifest);
  const trace = join(root, "server-functions", "default", "route.js.nft.json");
  await writeFile(trace, '{"files":["node_modules/mysql2/index.js"]}');
  await assert.rejects(checkWorker(root), /MySQL dependency marker/);
  await rm(trace);
  const mysqlPath = join(root, "server-functions", "default", "mysql2");
  await mkdir(mysqlPath);
  await assert.rejects(checkWorker(root), /MySQL runtime path/);
  await rm(mysqlPath, { recursive: true });
  assert.equal(await checkWorker(root), 5);
});
