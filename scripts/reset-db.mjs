import { createStandalonePool } from "./db-config.mjs";
import { rebuildSeedData } from "../lib/seed-data.mjs";

const pool = createStandalonePool();
let connection;
try {
  connection = await pool.getConnection();
  const result = await rebuildSeedData(connection);
  console.log("Reset selesai; baseline identik dimuat ulang:", JSON.stringify(result, null, 2));
} catch (error) {
  console.error("Reset gagal:", error);
  process.exitCode = 1;
} finally {
  connection?.release();
  await pool.end();
}
