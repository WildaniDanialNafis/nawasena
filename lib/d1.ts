/**
 * Minimal structural contracts for Cloudflare D1.
 *
 * Keep this module independent from mysql2 and from OpenNext context lookup:
 * request-context acquisition belongs in the runtime adapter, while query
 * semantics belong here. A D1 binding must be acquired per request and must
 * never be stored in globalThis.
 */

export type D1BindValue = string | number | null | ArrayBuffer | ArrayBufferView;

export interface D1ResultMeta {
  changes: number;
  last_row_id: number;
  duration: number;
  rows_read?: number;
  rows_written?: number;
}

export interface D1Result<T = unknown> {
  success: boolean;
  results?: T[];
  meta: D1ResultMeta;
  error?: string;
}

export interface D1PreparedStatement {
  bind(...values: D1BindValue[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(columnName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<{ count: number; duration: number }>;
}

export interface NawasenaCloudflareEnv {
  DB: D1Database;
}

/** Fail closed if the Worker environment does not contain the expected D1 binding. */
export function requireD1(env: Partial<NawasenaCloudflareEnv> | null | undefined): D1Database {
  if (!env?.DB || typeof env.DB.prepare !== "function" || typeof env.DB.batch !== "function") {
    throw new Error("Cloudflare D1 binding 'DB' is not available in this runtime.");
  }
  return env.DB;
}

/** Build a parameterized statement. Values must never be interpolated into SQL text. */
export function d1Statement(
  db: D1Database,
  sql: string,
  values: readonly D1BindValue[] = [],
): D1PreparedStatement {
  const statement = db.prepare(sql);
  return values.length ? statement.bind(...values) : statement;
}

function assertD1Success<T>(result: D1Result<T>, operation: string): D1Result<T> {
  if (!result.success) {
    throw new Error(result.error || `D1 ${operation} failed.`);
  }
  return result;
}

export async function d1All<T>(
  db: D1Database,
  sql: string,
  values: readonly D1BindValue[] = [],
): Promise<T[]> {
  const result = assertD1Success(await d1Statement(db, sql, values).all<T>(), "query");
  return result.results ?? [];
}

export async function d1First<T>(
  db: D1Database,
  sql: string,
  values: readonly D1BindValue[] = [],
): Promise<T | null> {
  return d1Statement(db, sql, values).first<T>();
}

export async function d1Run(
  db: D1Database,
  sql: string,
  values: readonly D1BindValue[] = [],
): Promise<D1Result<unknown>> {
  return assertD1Success(await d1Statement(db, sql, values).run(), "write");
}

/**
 * Execute a group of prepared statements atomically.
 * D1 owns the transaction; callers must not issue BEGIN/COMMIT/ROLLBACK SQL.
 */
export async function d1Batch(
  db: D1Database,
  statements: readonly D1PreparedStatement[],
): Promise<D1Result<unknown>[]> {
  if (statements.length === 0) return [];
  const results = await db.batch([...statements]);
  return results.map((result) => assertD1Success(result, "batch"));
}
