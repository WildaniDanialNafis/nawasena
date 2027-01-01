# D1 Module Migration Plan

> **Addendum 2027-01-02:** baseline dan status BELUM DITERAPKAN di bawah adalah riwayat desain, bukan status terkini. Runtime hosted D1 dan bukti pengujian modul pada kandidat tercatat di [AUDIT_STATUS.md](../../AUDIT_STATUS.md). Rencana pengujian tetap dipertahankan; klaim code-level tidak mencakup staging, production, maupun provider nyata.

Baseline: e964cd0ef857ee24ba7262a4365f8d4e77e0814cbcd8c944ef206be78523a8a5

**All implementation items below: BELUM DITERAPKAN — BELUM DIUJI.**
This is a design and acceptance plan, not evidence of implementation.

## 1. Runtime adapter and repository boundary

Current evidence:
- lib/db.ts imports mysql2/promise.
- lib/d1.ts contains D1 statement helpers.
- wrangler.jsonc defines D1 bindings.

Draft change:
- Replace hosted getPool() usage with request-scoped D1 binding access.
- Acquire bindings through the OpenNext runtime adapter using getCloudflareContext({ async: true }).
- Never store request-specific D1 bindings in globalThis.
- Use prepared statements and typed repository functions.
- Remove MySQL runtime types from hosted modules.
- Keep research V4 MySQL scripts and dependencies isolated.

Tests:
- Missing D1 binding fails closed.
- Prepared statement parameter binding and result contracts.
- Request context resolves the correct DB binding.
- Hosted routes and modules do not import mysql2.

## 2. Auth, session and RBAC

Draft change:
- Migrate lib/admin-auth.ts and login/logout/session routes.
- Replace MySQL date functions with tested UTC timestamp handling.
- Preserve hashed session tokens, expiry, disabled-user rejection, password-reset invalidation and logout invalidation.
- Migrate role and permission lookups.
- Preserve the final active super_admin invariant.
- Use atomic writes for role changes and required audit events.

Tests:
- Valid and invalid login.
- Expired and revoked session.
- Disabled account.
- Permission denied.
- Role assignment and removal.
- Last-super-admin protection.
- Session invalidation after password reset.

## 3. Booking and availability

Draft change:
- Migrate booking and availability repository queries.
- Preserve half-open intervals [check_in, check_out).
- Replace SELECT FOR UPDATE with a D1-compatible atomic design.
- Evaluate room-night claims with a unique room/date constraint.
- Ensure cancellation releases claimed slots.
- Make retries and duplicate requests idempotent.

Tests:
- Adjacent stays are allowed.
- Overlapping stays are rejected.
- Cancelled bookings release availability.
- Concurrent requests for the same room/date result in exactly one successful claim.
- Repeated requests do not create duplicate bookings.

## 4. Midtrans payment

Draft change:
- Migrate payment helpers and payment API routes.
- Verify webhook signatures before state mutation.
- Preserve pending-payment uniqueness.
- Make callback processing idempotent.
- Prevent terminal payment states from regressing.
- Keep credentials in environment secret storage, never source files.

Tests:
- Valid signature.
- Invalid signature.
- Replayed callback.
- Duplicate transaction.
- Out-of-order status callback.
- Payment amount/order mismatch.

## 5. Audit log

Draft change:
- Migrate lib/audit-log.ts and admin audit endpoints.
- Use parameterized D1 inserts.
- Preserve metadata sanitization and event ordering.
- Preserve existing business-operation failure semantics.
- Make privileged mutation and audit event atomic where required.

Tests:
- Event creation.
- Metadata serialization.
- Null actor.
- Constraint failure.
- Audit consistency after privileged mutation.

## 6. Feedback

Draft change:
- Migrate guest feedback and admin feedback routes.
- Replace MySQL transaction/locking assumptions with D1-supported writes.
- Preserve booking ownership, rating bounds, status transitions and response fields.

Tests:
- Valid feedback.
- Duplicate feedback for one booking.
- Unauthorized submission.
- Admin response and status changes.
- Database failure behavior.

## 7. Invoice

Draft change:
- Migrate invoice routes and shared payment read helpers.
- Preserve booking/payment association, amount, currency and date formatting.
- Prevent cross-user invoice access.

Tests:
- Existing paid invoice.
- Pending payment.
- Missing booking.
- Unauthorized user.
- Amount and currency consistency.

## 8. Local D1 and integration testing

Required:
- Apply migrations to an empty local D1 database.
- Test foreign keys, unique constraints and indexes.
- Use Wrangler createTestHarness() where suitable.
- Apply D1 migrations before clean test fixtures.
- Test DB.batch() atomicity and rollback behavior.
- Test all migrated route contracts.

## 9. Booking concurrency acceptance

Required invariant:
For the same room and overlapping [check_in, check_out) interval, at most one confirmed booking can claim the room.

Test:
- Launch concurrent booking requests against local D1.
- Assert exactly one successful claim for the contested slot.
- Assert no duplicate confirmed booking.
- Assert cancellation releases the slot.
- Repeat with adjacent intervals and retry requests.

A local test is necessary but does not replace staging Worker verification.

## 10. OpenNext build and CI

Required:
- npm run quality:all
- npm run cf:build
- Local D1 migration and integration tests.
- Booking concurrency tests.
- CI run tied to exact candidate SHA.

No test may be weakened to obtain a passing result.

## 11. Isolation and safety
- Research V4 MySQL remains isolated.
- Do not run reset or seed scripts against production.
- Do not access production data or secrets.
- No production migration or deployment is part of code GO.
- Keep each module marked BELUM DITERAPKAN — BELUM DIUJI until implementation and evidence exist.


## 13. Candidate implementation status — 2027-01-01
The Midtrans payment and invoice source migration has been implemented on candidate branch `devtrack/go-by-code` at parent SHA `95e26f50f0084035432591bf5f558abcac566e42e4bab64071628a6660dfe248`.

Implemented candidate paths:
- `app/payment/_lib.ts`
- `app/payment/route.ts`
- `app/api/invoices/[bookingId]/route.ts`

The notification handler continues to delegate to the shared payment helper and has no direct database dependency.

The implementation uses request-scoped D1 bindings and guarded atomic status transitions. The source-contract tests are static checks only. Exact-commit CI and D1 runtime/integration validation remain pending; this section does not claim runtime GO.
