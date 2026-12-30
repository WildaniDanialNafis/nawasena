import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { RBAC_PERMISSIONS, RBAC_ROLES, validateRbacCatalog } from "../../lib/rbac-catalog.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("payment dashboard is separately permission-gated and listed in admin navigation", async () => {
  const route = await read("app/api/admin/payments/route.ts");
  const shell = await read("app/admin/admin-shell.tsx");
  assert.match(route, /adminHasPermission\(admin, "payments\.view"\)/);
  assert.match(shell, /href: "\/admin\/pembayaran", label: "Pembayaran".*permission: "payments\.view"/);
  assert.ok(RBAC_PERMISSIONS.some((item) => item.code === "payments.view"));
  assert.ok(RBAC_ROLES.find((role) => role.code === "super_admin")?.permissions.includes("payments.view"));
  assert.equal(validateRbacCatalog(), true);
});

test("payment dashboard enumerates all provider states and does not expose payment secrets", async () => {
  const page = await read("app/admin/pembayaran/page.tsx");
  const route = await read("app/api/admin/payments/route.ts");
  for (const status of ["unpaid", "pending", "paid", "cancelled", "expired", "failed", "refunded", "partially_refunded"]) {
    assert.ok(page.includes(`${status}:`), `missing UI status ${status}`);
  }
  assert.match(route, /ORDER BY p\.created_at DESC, p\.id DESC LIMIT 1000/);
  assert.match(route, /NOT EXISTS \(SELECT 1 FROM payment_transactions/);
  assert.doesNotMatch(route, /snap_token|server_key|client_key/i);
  assert.match(page, /invoice\/\$\{row\.booking_id\}/);
  assert.match(page, /label: "Periode menginap"/);
  assert.match(page, /date\(row\.check_in\)/);
  assert.match(page, /date\(row\.check_out\)/);
  assert.match(page, /if \(row\.provider_status\?\.startsWith\("local_simulation_"\)\) return "neutral"/);
  assert.match(page, /function statusTone\(row: PaymentRow\): StatusTone/);
  assert.match(page, /<StatusBadge tone=\{statusTone\(row\)\} className="payment-status-pill">/);
});

test("GuestFeedback contract matches the API's updated_at field used by React remount key", async () => {
  const component = await read("app/components/guest-feedback-panel.tsx");
  const page = await read("app/reservasi/page.tsx");
  assert.match(component, /updated_at: string \| null/);
  assert.match(page, /feedback\?\.updated_at/);
});


test("payment dashboard excludes research/load-test bookings from customer payment reporting", async () => {
  const route = await read("app/api/admin/payments/route.ts");
  assert.match(route, /WHERE b\.id >= 51 AND b\.user_id = 1\s+ORDER BY p\.created_at DESC/);
  assert.match(route, /WHERE b\.id >= 51 AND b\.user_id = 1 AND b\.status = 'confirmed'/);
  assert.match(route, /booking milik fixture\/load-test penelitian dikecualikan/);
});

test("admin payment page offers an explicit provider status reconciliation action", async () => {
  const page = await read("app/admin/pembayaran/page.tsx");
  const route = await read("app/payment/route.ts");
  assert.match(page, /Periksa status/);
  assert.match(page, /status_sync/);
  assert.match(page, /Midtrans belum bisa dihubungi/);
  assert.match(route, /status_sync: statusSync/);
});
