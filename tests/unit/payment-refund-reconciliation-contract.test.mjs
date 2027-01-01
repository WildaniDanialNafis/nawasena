import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("refund migration stores provider totals and idempotent refund event evidence", async () => {
  const migration = await read("db/d1/migrations/0005_payment_refund_ledger.sql");
  assert.match(migration, /ADD COLUMN refund_amount INTEGER DEFAULT 0/);
  assert.match(migration, /SET refund_amount = NULL WHERE status = 'partially_refunded'/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS payment_refund_events/);
  assert.match(migration, /UNIQUE\(payment_id, provider_refund_key\)/);
  assert.match(migration, /trg_payment_refund_amount_monotonic/);
  assert.match(migration, /trg_payment_refund_event_within_gross/);
});

test("Midtrans reconciliation validates refund totals and persists deduplicated evidence atomically", async () => {
  const source = await read("app/payment/_lib.ts");
  const reconciliation = await read("app/payment/reconciliation.ts");
  const parser = await read("app/payment/refunds.ts");
  assert.match(source, /refund_amount/);
  assert.match(parser, /Status refund penuh Midtrans tidak cocok/);
  assert.match(parser, /Status refund sebagian Midtrans tidak cocok/);
  assert.match(parser, /refund_key/);
  assert.match(parser, /refund_chargeback_uuid/);
  assert.match(parser, /refund_chargeback_id/);
  assert.match(parser, /item\.refund_amount/);
  assert.match(reconciliation, /INSERT OR IGNORE INTO payment_refund_events/);
  assert.match(reconciliation, /d1Batch\(db, \[\.\.\.eventStatements, paymentUpdate\]\)/);
  assert.match(reconciliation, /refund_amount = CASE/);
  assert.match(reconciliation, /refund_amount IS NOT NULL AND refund_amount > \?/);
});

test("admin payment projection and dashboard expose gross, refunded, and net amounts", async () => {
  const api = await read("app/api/admin/payments/route.ts");
  const page = await read("app/admin/pembayaran/page.tsx");
  assert.match(api, /p\.refund_amount/);
  assert.match(api, /refunded_amount:/);
  assert.match(api, /net_amount:/);
  assert.match(page, /label: "Dana dikembalikan"/);
  assert.match(page, /label: "Nominal bersih"/);
  assert.match(page, /Belum direkonsiliasi/);
});
