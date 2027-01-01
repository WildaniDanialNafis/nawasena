import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const bundle = await build({ entryPoints: [resolve(root, "app/payment/refunds.ts")], bundle: true, platform: "node", format: "esm", target: "node22", write: false });
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`;
const { parseMidtransRefundSnapshot } = await import(moduleUrl);

test("parses documented Midtrans partial refund payload and cumulative amount", () => {
  const parsed = parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "12000.00", refunds: [
    { refund_chargeback_id: 1, refund_amount: "5000.00", refund_key: "reference1", reason: "first" },
    { refund_chargeback_id: 2, refund_amount: "7000.00", refund_key: "reference2", reason: "second" },
  ] }, 30000);
  assert.equal(parsed.total, 12000); assert.deepEqual(parsed.events.map((event) => event.amount), [5000, 7000]);
});
test("keeps event identity stable when bank confirmation metadata is added later", () => {
  const first = parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "5000.00", refunds: [{ refund_key: "refund-reference-1", refund_chargeback_id: 11, refund_amount: "5000.00", created_at: "2027-01-01 10:00:00" }] }, 30000);
  const later = parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "5000.00", refunds: [{ refund_key: "refund-reference-1", refund_chargeback_id: 11, refund_amount: "5000.00", created_at: "2027-01-01 10:00:00", bank_confirmed_at: "2027-01-02 10:00:00", refund_method: "online" }] }, 30000);
  assert.equal(first.events[0].key, later.events[0].key); assert.notEqual(first.events[0].payload, later.events[0].payload);
});
test("uses provider UUID or chargeback ID if refund_key is absent", () => {
  const uuid = parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "1000.00", refunds: [{ refund_chargeback_uuid: "f0a0", refund_amount: "1000.00" }] }, 10000);
  const id = parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "1000.00", refunds: [{ refund_chargeback_id: 123, refund_amount: "1000.00" }] }, 10000);
  assert.notEqual(uuid.events[0].key, id.events[0].key);
});
test("rejects mismatched event totals, missing IDs, duplicate IDs and invalid amounts", () => {
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "12000.00", refunds: [{ refund_key: "r1", refund_amount: "5000.00" }] }, 30000), /tidak cocok dengan refund_amount kumulatif/);
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "1000.00", refunds: [{ refund_amount: "1000.00" }] }, 30000), /identitas refund yang stabil/);
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "2000.00", refunds: [{ refund_key: "r1", refund_amount: "1000.00" }, { refund_key: "r1", refund_amount: "1000.00", bank_confirmed_at: "later" }] }, 30000), /identitas refund duplikat/);
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "1000.00", refunds: [{ refund_key: "r1", refund_amount: "1.5" }] }, 30000), /Nominal pada riwayat refund Midtrans tidak valid/);
});
test("requires full and partial statuses to agree with cumulative refund amount", () => {
  assert.equal(parseMidtransRefundSnapshot({ transaction_status: "refund", refund_amount: "30000.00" }, 30000).total, 30000);
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "refund", refund_amount: "29999.00" }, 30000), /refund penuh Midtrans tidak cocok/);
  assert.throws(() => parseMidtransRefundSnapshot({ transaction_status: "partial_refund", refund_amount: "30000.00" }, 30000), /refund sebagian Midtrans tidak cocok/);
});
