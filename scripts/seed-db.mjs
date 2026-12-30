import { createStandalonePool } from "./db-config.mjs";
import { rebuildSeedData } from "../lib/seed-data.mjs";

const pool = createStandalonePool();
let connection;
try {
  connection = await pool.getConnection();
  const result = await rebuildSeedData(connection);
  console.log("Seed selesai:", JSON.stringify(result, null, 2));
} catch (error) {
  console.error("Seed gagal:", error);
  process.exitCode = 1;
} finally {
  connection?.release();
  await pool.end();
}
