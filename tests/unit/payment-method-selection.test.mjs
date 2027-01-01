import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("payment methods are selected in the branded Nawasena page and sent to Snap as enabled_payments", async () => {
  const ui = await read("app/pembayaran/payment-workspace.tsx");
  const route = await read("app/payment/route.ts");
  const css = await read("app/globals.css");
  for (const method of ["all", "bank_transfer", "bca_va", "bni_va", "bri_va", "permata_va", "echannel", "other_qris", "gopay", "shopeepay", "credit_card"]) {
    assert.ok(ui.includes(`value: "${method}"`), `UI option missing: ${method}`);
    assert.ok(route.includes(`"${method}"`), `API allowlist missing: ${method}`);
  }
  assert.match(ui, /body: JSON\.stringify\(\{ booking_id: invoice\.booking_id, payment_method: selectedMethod \}\)/);
  assert.match(route, /enabled_payments: ENABLED_PAYMENT_METHODS\[input\.paymentMethod\]/);
  assert.match(route, /parsePaymentMethod\(requestBody\.payment_method\)/);
  assert.match(route, /INVALID_PAYMENT_METHOD/);
  assert.match(css, /\.payment-method-options/);
  assert.match(css, /\.payment-method-option:has\(input:focus-visible\)/);
});

test("payment preference is persisted and safely migrated for existing ledgers", async () => {
  const schema = await read("MIDTRANS-PAYMENT-SCHEMA.sql");
  const lib = await read("app/payment/_lib.ts");
  const reconciliation = await read("app/payment/reconciliation.ts");
  const route = await read("app/payment/route.ts");
  assert.match(schema, /requested_payment_method VARCHAR\(32\) NOT NULL DEFAULT 'all'/);
  assert.match(schema, /INFORMATION_SCHEMA\.COLUMNS/);
  assert.match(schema, /PREPARE nawasena_payment_method_stmt/);
  assert.match(lib, /requested_payment_method: string/);
  assert.match(lib, /requested_payment_method: payment\.requested_payment_method \|\| "all"/);
  assert.match(route, /INSERT INTO payment_transactions \(booking_id, order_id, amount, status, requested_payment_method, expires_at\)/);
});

test("legacy payment ledgers are upgraded with the unique pending-booking guard", async () => {
  const schema = await read("MIDTRANS-PAYMENT-SCHEMA.sql");
  assert.match(schema, /COLUMN_NAME = 'active_booking_id'/);
  assert.match(schema, /ADD COLUMN active_booking_id BIGINT UNSIGNED GENERATED ALWAYS AS/);
  assert.match(schema, /INDEX_NAME = 'uq_payment_transactions_active_booking'/);
  assert.match(schema, /CREATE UNIQUE INDEX uq_payment_transactions_active_booking/);
  assert.match(schema, /Do not silently cancel\/delete historical pending transactions/);
});

test("Snap receives the guest email from the booking instead of a hard-coded demo address", async () => {
  const route = await read("app/payment/route.ts");
  assert.match(route, /u\.email AS guest_email/);
  assert.match(route, /customerEmail: \//);
  assert.doesNotMatch(route, /customerEmail: "tamu@example\.test"/);
});

test("payment status sync uses an atomic guarded D1 update for status and provider metadata", async () => {
  const lib = await read("app/payment/_lib.ts");
  const reconciliation = await read("app/payment/reconciliation.ts");
  assert.match(lib, /getRequestD1\(\)/);
  assert.match(reconciliation, /const allowedTransition =/);
  assert.match(reconciliation, /status = CASE WHEN/);
  assert.match(reconciliation, /provider_status = CASE WHEN/);
  assert.match(reconciliation, /status <> 'paid' OR \\? IN \\('refunded', 'partially_refunded'\\)/);
  assert.match(reconciliation, /status <> 'partially_refunded' OR \\? = 'refunded'/);
  assert.match(reconciliation, /status NOT IN \\('cancelled', 'expired', 'failed'\\)/);
  assert.match(reconciliation, /COALESCE\\(\\?, provider_status\\)/);
  assert.doesNotMatch(lib, /FOR UPDATE|beginTransaction|connection\\.commit/);
});

test("expired external payments must be verified with Midtrans before they are expired locally", async () => {
  const route = await read("app/payment/route.ts");
  const expiredStart = 'if (latest?.status === "pending" && !isFutureUtcDatabaseDate(latest.expires_at))';
  const expiredEnd = 'if (latest?.status === "pending" && latest.provider_status === "local_simulation_pending"';
  const expiredBranch = route.slice(route.indexOf(expiredStart), route.indexOf(expiredEnd));
  assert.match(expiredBranch, /await syncPaymentWithMidtrans\(latest\.order_id\)/);
  assert.match(expiredBranch, /PAYMENT_STATUS_UNVERIFIED/);
  assert.match(expiredBranch, /Midtrans masih melaporkan transaksi berstatus menunggu/);
  assert.match(expiredBranch, /PAYMENT_STILL_PENDING/);
  assert.match(expiredBranch, /MidtransStatusApiError/);
  assert.doesNotMatch(expiredBranch, /UPDATE payment_transactions SET status = 'expired'.*creation_timeout_recovered/s);
});


test("ambiguous Snap creation outcomes stay pending and are reconciled before any retry", async () => {
  const route = await read("app/payment/route.ts");
  assert.match(route, /class SnapCreateError extends Error/);
  assert.match(route, /"rejected" \| "unknown"/);
  assert.match(route, /provider_status = \?, last_checked_at = strftime\('%Y-%m-%dT%H:%M:%fZ','now'\)/);
  assert.match(route, /updated_at = strftime\('%Y-%m-%dT%H:%M:%fZ','now'\)/);
  assert.match(route, /definitivelyRejected \? "failed" : "pending"/);
  assert.match(route, /definitivelyRejected \? "creation_failed" : "creation_unknown"/);
  assert.match(route, /CHECKOUT_LINK_UNAVAILABLE/);
  assert.match(route, /creation_not_found/);
  assert.match(route, /statusCode === 404/);
});

test("local expiry does not override the authoritative Midtrans status", async () => {
  const reconciliation = await read("app/payment/reconciliation.ts");
  assert.match(reconciliation, /const nextStatus = mapProviderStatus\\(providerStatus\\)/);
  assert.match(reconciliation, /status = CASE WHEN/);
  assert.doesNotMatch(reconciliation, /UPDATE payment_transactions[\\s\\S]*?SET status = 'expired'[\\s\\S]*?expires_at/);
});

test("manual status refresh supports refund reconciliation after a missed webhook", async () => {
  const route = await read("app/payment/route.ts");
  const invoice = await read("app/api/invoices/[bookingId]/route.ts");
  assert.match(route, /Explicit status checks also reconcile a missed refund webhook/);
  assert.match(route, /status_sync: statusSync/);
  assert.match(invoice, /missed webhook/);
  assert.match(invoice, /knownLocalCreationFailure/);
});
