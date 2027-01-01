import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../..");
for(const route of ["feedback","reservations"])test(`admin ${route} route uses request-scoped D1 without MySQL dependencies`,async()=>{
 const source=await readFile(resolve(root,`app/api/admin/${route}/route.ts`),"utf8");
 assert.match(source,/getRequestD1/);assert.match(source,/d1All/);assert.match(source,/d1Batch/);
 assert.doesNotMatch(source,/mysql2|@\/lib\/db|\bgetPool\b|PoolConnection|RowDataPacket/);
 assert.match(source,/getCurrentAdmin/);
});
test("feedback response and reservation cancellation audit writes use D1 batches",async()=>{
 const f=await readFile(resolve(root,"app/api/admin/feedback/route.ts"),"utf8");
 const r=await readFile(resolve(root,"app/api/admin/reservations/route.ts"),"utf8");
 assert.match(f,/guest_feedback\.responded/);assert.match(f,/d1Batch/);assert.match(f,/isSameOriginAdminMutation/);
 assert.match(r,/reservation\.cancelled/);assert.match(r,/financial_hold/);assert.match(r,/REFUND_RESOLUTION_REQUIRED/);assert.match(r,/reservations\.cancel/);assert.doesNotMatch(r,/DELETE FROM booking_night_claims/);
});


test("reservation cancellation checks paid/refund state before changing booking status",async()=>{
 const route=await readFile(resolve(root,"app/api/admin/reservations/route.ts"),"utf8");
 const migration=await readFile(resolve(root,"db/d1/migrations/0004_payment_reservation_lifecycle_integrity.sql"),"utf8");
 assert.ok(route.includes("p.status IN ('paid','partially_refunded')"));
 assert.match(route,/REFUND_RESOLUTION_REQUIRED/);
 assert.match(migration,/trg_payment_requires_confirmed_booking_insert/);
 assert.match(migration,/trg_payment_paid_requires_confirmed_booking/);
 assert.match(migration,/trg_booking_cancel_requires_refund_resolution/);
 assert.match(migration,/trg_booking_cancel_closes_pending_payments/);
});
