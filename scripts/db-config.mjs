import mysql from "mysql2/promise";
import { researchCiAuth } from "../research/v4/lib/ci-auth.mjs";

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createStandalonePool() {
  return mysql.createPool({
    host: process.env.DB_HOST || "127.0.0.1",
    port: positiveInteger(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || "hotel_app",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "hotel_booking",
    waitForConnections: true,
    connectionLimit: positiveInteger(process.env.DB_POOL_SIZE, 20),
    queueLimit: 0,
    dateStrings: true,
    timezone: "Z",
    ...researchCiAuth(),
  });
}
