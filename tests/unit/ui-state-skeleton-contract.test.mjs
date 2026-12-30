import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("global UI state is mounted and browser-native confirmations are not used in app UI", async () => {
  const layout = await read("app/layout.tsx");
  const provider = await read("app/components/ui-state-provider.tsx");
  const appFiles = [
    "app/admin/akses/page.tsx", "app/admin/data-table.tsx", "app/admin/feedback/page.tsx",
  ];
  assert.match(layout, /import \{ UIStateProvider \} from "\.\/components\/ui-state-provider"/);
  assert.match(layout, /<UIStateProvider>\{children\}<\/UIStateProvider>/);
  assert.match(provider, /className="ui-confirm-dialog"/);
  assert.match(provider, /queueRef/);
  assert.match(provider, /onCancel=/);
  assert.match(provider, /restoreFocus/);
  assert.match(provider, /ui-global-notice/);
  for (const path of appFiles) assert.doesNotMatch(await read(path), /window\.confirm\(/, `${path} must use the shared confirmation dialog`);
  assert.doesNotMatch(await read("app/admin/data-table.tsx"), /window\.confirm\(/);
});

test("major async views use context-shaped skeletons instead of only generic spinners", async () => {
  const home = await read("app/page.tsx");
  const table = await read("app/admin/data-table.tsx");
  const reservations = await read("app/reservasi/page.tsx");
  const payment = await read("app/pembayaran/payment-workspace.tsx");
  const feedback = await read("app/admin/feedback/page.tsx");
  const dashboard = await read("app/admin/page.tsx");
  const invoiceLoading = await read("app/invoice/[bookingId]/loading.tsx");
  assert.match(home, /RoomGridSkeleton/);
  assert.match(home, /roomsLoading/);
  assert.match(table, /TableSkeleton/);
  assert.match(reservations, /ReservationListSkeleton/);
  assert.match(payment, /PaymentWorkspaceSkeleton/);
  assert.match(feedback, /FeedbackListSkeleton/);
  assert.match(feedback, /FeedbackStatsSkeleton/);
  assert.match(dashboard, /AdminDashboardSkeleton/);
  assert.match(invoiceLoading, /InvoiceSkeleton/);
});
