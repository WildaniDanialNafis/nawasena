import mysql, { type Pool } from "mysql2/promise";

const globalForMysql = globalThis as typeof globalThis & {
  mysqlPool?: Pool;
};

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Singleton pool; DB_POOL_SIZE controls the maximum simultaneous MySQL connections. */
export function getPool(): Pool {
  if (!globalForMysql.mysqlPool) {
    globalForMysql.mysqlPool = mysql.createPool({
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
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
    });
  }

  return globalForMysql.mysqlPool;
}
