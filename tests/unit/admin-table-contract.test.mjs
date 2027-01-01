import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("shared table contract includes search, filters, sorting, paging, export, column visibility and bulk operations", async () => {
  const source = await read("app/admin/data-table.tsx");
  for (const token of ["type DataTableFilter", "matches?", "toggleSort", "aria-sort", "pageSizes","Ekspor CSV", "data-table-columns", "data-table-refresh", "data-table-clear-filters", "runBulkAction", "useUIState", "await confirm","TableSkeleton", "data-table-empty", "data-table-error", "Coba lagi","Pilih semua baris pada halaman ini", "getRowId"]) assert.ok(source.includes(token), `Fitur tabel belum ditemukan: ${token}`);
  const provider = await read("app/components/ui-state-provider.tsx");
  assert.match(provider, /className="ui-confirm-dialog"/); assert.match(provider, /queueRef/);
});
test("core operational and governance tables use the shared table component", async () => {
  for (const path of ["app/admin/page.tsx", "app/admin/kamar/page.tsx", "app/admin/reservasi/page.tsx","app/admin/pengguna/page.tsx", "app/admin/akses/page.tsx", "app/admin/audit/page.tsx","app/panel-penelitian/page.tsx"]) assert.match(await read(path), /import DataTable,?\s*\{/, `${path} harus memakai komponen DataTable bersama`);
});
test("reservation bulk cancellation uses an atomic D1 batch with conditional status update and audit records", async () => {
  const source = await read("app/api/admin/reservations/route.ts");
  assert.match(source, /d1Batch\(db,statements\)/);
  assert.match(source, /UPDATE bookings SET status='cancelled' WHERE id IN \(\$\{marks\}\) AND status='confirmed'/);
  assert.doesNotMatch(source, /DELETE FROM booking_night_claims WHERE booking_id IN/);
  const migration = await read("db/d1/migrations/0003_booking_integrity_and_fk_indexes.sql");
  assert.match(migration, /trg_bookings_release_claims_on_cancel/);
  assert.match(source, /INSERT INTO audit_logs/);
  assert.match(source, /Tidak ada perubahan dilakukan/);
  assert.match(source, /updated!==ids\.length/);
});
test("internal account bulk status protects the active admin and last super admin", async () => {
  const source = await read("app/api/admin/access/route.ts");
  assert.match(source, /action === "bulk_status"/); assert.match(source, /ids\.includes\(admin\.id\)/);
  assert.match(source, /Aksi ini akan menonaktifkan super_admin aktif terakhir/); assert.match(source, /DELETE FROM user_sessions WHERE user_id IN/); assert.match(source, /INSERT INTO audit_logs/);
});
test("roles endpoint protects the reserved super admin role and records catalog changes", async () => {
  const source = await read("app/api/admin/roles/route.ts");
  assert.match(source, /Role super_admin dilindungi/); assert.match(source, /roles\.manage/); assert.match(source, /permissions\.manage/); assert.match(source, /INSERT INTO audit_logs/);
});
