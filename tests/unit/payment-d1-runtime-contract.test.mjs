import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../../" + path, import.meta.url), "utf8");

test("hosted payment and invoice modules use request-scoped D1 instead of MySQL", async () => {
  const [paymentLib, paymentRoute, invoiceRoute, notificationRoute] = await Promise.all([
    read("app/payment/_lib.ts"),
    read("app/payment/route.ts"),
    read("app/api/invoices/[bookingId]/route.ts"),
    read("app/payment/notification/route.ts"),
  ]);
  for (const [name, source] of [["payment helper", paymentLib], ["payment route", paymentRoute], ["invoice route", invoiceRoute]]) {
    for (const legacy of ["mysql2/promise", "getPool(", "UTC_TIMESTAMP()", "FOR UPDATE", "DATE_FORMAT("]) {
      assert.equal(source.includes(legacy), false, name + " retains legacy dependency: " + legacy);
    }
    assert.ok(source.includes("getRequestD1()"), name + " must resolve a request-scoped D1 binding");
  }
  assert.ok(paymentLib.includes("d1First<PaymentRecord>"));
  assert.ok(paymentRoute.includes("d1All<PaymentRecord>"));
  assert.ok(paymentRoute.includes("d1First<Record<string, unknown>>"));
  assert.ok(paymentRoute.includes("d1Run("));
  assert.ok(invoiceRoute.includes("d1First<InvoiceRow>"));
  assert.equal(notificationRoute.includes("getPool("), false);
  assert.ok(notificationRoute.includes("syncPaymentWithMidtrans"));
});

test("Midtrans reconciliation guards persisted state transitions in one D1 update", async () => {
  const source = await read("app/payment/reconciliation.ts");
  assert.ok(source.includes("UPDATE payment_transactions"));
  assert.ok(source.includes("status = CASE WHEN"));
  assert.ok(source.includes("status <> 'refunded'"));
  assert.ok(source.includes("status <> 'paid' OR ? IN ('refunded', 'partially_refunded')"));
  assert.ok(source.includes("status <> 'partially_refunded' OR ? = 'refunded'"));
  assert.ok(source.includes("status NOT IN ('cancelled', 'expired', 'failed')"));
  assert.ok(source.includes("provider_status = CASE WHEN"));
  assert.ok(source.includes("updated_at = ${checkedAt}"));
});

test("payment route handles SQLite timestamps and active-payment uniqueness conflicts", async () => {
  const source = await read("app/payment/route.ts");
  assert.ok(source.includes("Date.parse(hasTimezone ? normalized : "));
  assert.ok(source.includes("UNIQUE constraint failed:"));
  assert.ok(source.includes("active.provider_status === \"local_simulation_pending\""));
  assert.ok(source.includes(".toISOString()"));
  const simulationUpdateStart = source.indexOf("SET status = ?, provider_status = ?, payment_type = 'local_simulation'");
  const simulationUpdateEnd = source.indexOf("WHERE order_id = ?", simulationUpdateStart);
  const simulationUpdate = source.slice(simulationUpdateStart, simulationUpdateEnd);
  assert.equal((simulationUpdate.match(/updated_at =/g) || []).length, 1);
  assert.equal(source.includes(String.fromCharCode(34) + "UPDATE payment_transactions SET status = 'failed'"), false);
  assert.equal(source.includes("sudo mysql hotel_booking"), false);
});

test("invoice D1 reader preserves booking and latest-payment projection", async () => {
  const source = await read("app/api/invoices/[bookingId]/route.ts");
  assert.ok(source.includes("LEFT JOIN ("));
  assert.ok(source.includes("MAX(id) AS latest_id"));
  assert.ok(source.includes("b.check_in AS check_in"));
  assert.ok(source.includes("strftime('%Y-%m-%dT%H:%M:%S', p.paid_at) AS paid_at"));
  assert.equal(source.includes("DATE_FORMAT"), false);
});
