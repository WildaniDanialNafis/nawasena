import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("D1 payment ledger preserves the payment state and provider metadata contract", async () => {
  const schema = await read("db/d1/migrations/0001_initial_schema.sql");
  const tableStart = schema.indexOf("CREATE TABLE IF NOT EXISTS payment_transactions");
  const tableEnd = schema.indexOf("\nCREATE TABLE IF NOT EXISTS guest_feedback", tableStart);
  assert.ok(tableStart >= 0 && tableEnd > tableStart, "payment ledger table must exist in the initial D1 schema");
  const table = schema.slice(tableStart, tableEnd);

  for (const column of [
    "booking_id INTEGER NOT NULL REFERENCES bookings(id)",
    "order_id TEXT NOT NULL UNIQUE",
    "amount INTEGER NOT NULL CHECK (amount >= 0)",
    "currency TEXT NOT NULL DEFAULT 'IDR'",
    "provider_status TEXT",
    "requested_payment_method TEXT NOT NULL DEFAULT 'all'",
    "payment_type TEXT",
    "transaction_id TEXT",
    "snap_token TEXT",
    "redirect_url TEXT",
    "expires_at TEXT",
    "paid_at TEXT",
    "last_checked_at TEXT",
    "created_at TEXT NOT NULL",
    "updated_at TEXT NOT NULL",
  ]) {
    assert.ok(table.includes(column), `D1 payment ledger is missing contract: ${column}`);
  }

  for (const status of ["pending", "paid", "cancelled", "expired", "failed", "refunded", "partially_refunded"]) {
    assert.ok(table.includes(`'${status}'`), `D1 payment ledger is missing state: ${status}`);
  }
});

test("D1 payment ledger enforces one active pending transaction per booking", async () => {
  const schema = await read("db/d1/migrations/0001_initial_schema.sql");
  assert.match(
    schema,
    /CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_active_booking\s+ON payment_transactions\(booking_id\) WHERE status = 'pending'/,
  );
  assert.match(schema, /CREATE INDEX IF NOT EXISTS ix_payment_transactions_booking ON payment_transactions\(booking_id, id\)/);
});

test("D1 payment schema uses SQLite constraints rather than MySQL-only DDL", async () => {
  const schema = await read("db/d1/migrations/0001_initial_schema.sql");
  const tableStart = schema.indexOf("CREATE TABLE IF NOT EXISTS payment_transactions");
  const tableEnd = schema.indexOf("\nCREATE TABLE IF NOT EXISTS guest_feedback", tableStart);
  const table = schema.slice(tableStart, tableEnd);
  assert.doesNotMatch(table, /AUTO_INCREMENT|UNSIGNED|ENGINE\s*=|ON UPDATE CURRENT_TIMESTAMP/i);
  assert.match(table, /CHECK \(status IN \(/);
  assert.match(table, /REFERENCES bookings\(id\)/);
});

test("D1 query adapter exposes prepared first/run and atomic batch primitives for payment operations", async () => {
  const adapter = await read("lib/d1.ts");
  assert.match(adapter, /export async function d1First/);
  assert.match(adapter, /export async function d1Run/);
  assert.match(adapter, /export async function d1Batch/);
  assert.match(adapter, /db\.batch\(\[\.\.\.statements\]\)/);
});
