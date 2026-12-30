import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("invoice API keeps demo guest access scoped and admin invoice access permissioned", async () => {
  const source = await read("app/api/invoices/[bookingId]/route.ts");
  assert.match(source, /adminHasPermission\(admin, "reservations\.view"\)/);
  assert.match(source, /Number\(row\.user_id\) === 1 && Number\(row\.id\) >= 51/);
  assert.match(source, /invoice_number: `NWS-INV-/);
});

test("invoice distinguishes a bill from an actual paid receipt", async () => {
  const api = await read("app/api/invoices/[bookingId]/route.ts");
  const page = await read("app/invoice/[bookingId]/page.tsx");
  assert.match(api, /document_type: isPaid \? "receipt" : isRefund \? "refund-record" : "bill"/);
  assert.match(api, /confirmedProviderStatuses = new Set\(\["settlement", "capture"\]\)/);
  assert.match(api, /row\.payment_status === "paid" && confirmedProviderStatuses\.has\(String\(row\.provider_status \?\? ""\)\.toLowerCase\(\)\) && !isLocalSimulation/);
  assert.match(api, /is_paid: isPaid/);
  assert.match(page, /CATATAN PENGEMBALIAN DANA/);
  assert.match(page, /RINCIAN TAGIHAN/);
  assert.match(page, /bukan bukti pembayaran lunas/);
  assert.match(page, /window\.print\(\)/);
});

test("guest feedback validates rating/message and ignores experiment seed booking IDs", async () => {
  const source = await read("app/api/feedback/route.ts");
  assert.match(source, /bookingId < 51/);
  assert.match(source, /rating < 1 \|\| rating > 5/);
  assert.match(source, /message\.length < 5 \|\| message\.length > 2000/);
  assert.match(source, /user_id = 1/);
});

test("admin feedback reply requires reservation permission and writes an audit record", async () => {
  const source = await read("app/api/admin/feedback/route.ts");
  assert.match(source, /adminHasPermission\(admin, "reservations\.view"\)/);
  assert.match(source, /guest_feedback\.responded/);
  assert.match(source, /status = 'responded'/);
});

test("startup installs feedback schema idempotently without changing research schema", async () => {
  const startup = await read("scripts/start-development.sh");
  const schema = await read("GUEST-EXPERIENCE-SCHEMA.sql");
  assert.match(startup, /sudo mysql hotel_booking < GUEST-EXPERIENCE-SCHEMA\.sql/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS guest_feedback/);
  assert.doesNotMatch(schema, /TRUNCATE TABLE bookings|DELETE FROM bookings|DROP TABLE bookings/i);
});

test("user/admin UI provides invoice access and an admin feedback workflow", async () => {
  const reservations = await read("app/reservasi/page.tsx");
  const adminReservations = await read("app/admin/reservasi/page.tsx");
  const adminFeedback = await read("app/admin/feedback/page.tsx");
  const shell = await read("app/admin/admin-shell.tsx");
  assert.match(reservations, /\/invoice\/\$\{reservation\.id\}/);
  assert.match(reservations, /GuestFeedbackPanel/);
  assert.match(adminReservations, /payment_status/);
  assert.match(adminReservations, /\/invoice\/\$\{row\.id\}/);
  assert.match(adminFeedback, /Kirim balasan/);
  assert.match(shell, /\/admin\/feedback/);
});


test("dynamic invoice params are covered by the route loading Suspense boundary", async () => {
  const page = await read("app/invoice/[bookingId]/page.tsx");
  const loading = await read("app/invoice/[bookingId]/loading.tsx");
  assert.match(page, /const \{ bookingId \} = use\(params\)/);
  const skeleton = await read("app/components/ui-skeleton.tsx");
  assert.match(loading, /export default function InvoiceLoading/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /InvoiceSkeleton/);
  assert.match(skeleton, /ui-invoice-skeleton/);
  assert.match(skeleton, /Menyiapkan dokumen/);
});
