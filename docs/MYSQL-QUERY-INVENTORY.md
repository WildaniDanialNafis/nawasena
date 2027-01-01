# MySQL Query Inventory — Nawasena Hosted Application

**Branch reviewed:** `devtrack/go-by-code`  
**Review date:** 2027-01-01  
**Purpose:** Track the remaining MySQL surface after the hosted application's Cloudflare D1/SQLite migration.  
**Scope:** Hosted API routes, authentication/RBAC helpers, payment helper, local MySQL scripts, and isolated `research/v4/**` tooling. This is a source inventory, not runtime or deployment certification.

## Executive findings

The primary hosted application paths now use request-scoped D1. MySQL remains a deliberate dependency for local Research V4 and local provisioning scripts. The `/api/verify` route is retained only as a local research endpoint and is protected by explicit opt-in plus loopback-host checks; its MySQL adapter is dynamically imported after the guard. Generated Worker artifact inspection remains outstanding.

- `lib/db.ts` creates a process-global `mysql2/promise` pool using `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and `DB_POOL_SIZE`.
- API routes import MySQL row/result/connection types and call `.query()`, `.execute()`, `.getConnection()`, and transaction methods directly.
- `lib/admin-auth.ts` and `lib/audit-log.ts` are shared runtime dependencies, so they must migrate with the API routes rather than after them.
- `app/payment/_lib.ts` is a shared payment workflow dependency and contains transaction locking and timestamp update logic.
- Local scripts in `scripts/**` use a separate MySQL pool and MySQL-specific metadata/upsert statements. These scripts need D1-aware replacements or explicit local-only status; they cannot continue to be treated as hosted deployment tooling.
- The booking write path relies on a transaction plus a room-row lock. D1's SQLite execution model does not accept MySQL `FOR UPDATE`; concurrency protection must be redesigned and load-tested, not mechanically translated.
- Several read queries use `DATE_FORMAT`; writes use `UTC_TIMESTAMP()`. These need SQLite-compatible expressions or application-side date serialization.
- MySQL duplicate-key handling (`ER_DUP_ENTRY`) and `INSERT IGNORE` / `ON DUPLICATE KEY UPDATE` are present and need explicit SQLite conflict semantics.

This inventory is not a completed migration. It defines the conversion surface and the order in which the next implementation batch should proceed.

## Runtime dependency inventory

| Area | Files / endpoints | Current database use | Migration impact |
|---|---|---|---|
| Connection | `lib/db.ts` | MySQL singleton pool | Replace with a Worker-compatible D1 binding accessor; no TCP pool in Workers. |
| Admin identity | `lib/admin-auth.ts` | Session lookup, user lookup, role/permission joins; MySQL types and `UTC_TIMESTAMP()` | Convert first with the database abstraction because nearly every protected route depends on it. |
| Audit | `lib/audit-log.ts` | Parameterized insert via MySQL pool | Convert to D1 prepared statement; preserve best-effort semantics and avoid changing business transaction guarantees. |
| Admin access | `app/api/admin/access/route.ts` | RBAC reads; multi-step user/role writes; transactions, `FOR UPDATE`, `INSERT IGNORE`, duplicate-key error handling | High-risk conversion; preserve authorization and last-super-admin invariants. |
| Admin roles | `app/api/admin/roles/route.ts` | Role/permission reads and writes; transactions, `FOR UPDATE`, duplicate-key error handling | Convert transaction boundaries and uniqueness handling. |
| Admin audit | `app/api/admin/audit/route.ts` | Audit query; `DATE_FORMAT` | SQLite date formatting or return normalized raw timestamps. |
| Admin feedback | `app/api/admin/feedback/route.ts` | Feedback joins/listing and response mutation; `DATE_FORMAT`, transaction, `FOR UPDATE`, `UTC_TIMESTAMP()` | Convert timestamps and row mutation semantics. |
| Admin overview | `app/api/admin/overview/route.ts` | Dashboard counts and recent bookings; `DATE_FORMAT` | Mostly read-only query conversion. |
| Admin payments | `app/api/admin/payments/route.ts` | Payment and unpaid-booking listing; `DATE_FORMAT` | Align output shape with D1 payment schema and payment helper. |
| Admin research | `app/api/admin/research/route.ts` | Research dashboard reads; `DATE_FORMAT` | Keep hosted read-only endpoint separate from local `research/v4` execution. |
| Admin reservations | `app/api/admin/reservations/route.ts` | Reservation list and cancellation; `DATE_FORMAT`, transaction, `FOR UPDATE` | Cancellation must remain atomic with audit writes. |
| Admin rooms | `app/api/admin/rooms/route.ts` | Room reads and updates; prepared writes and audit helper | Convert to D1 prepared statements and retain validation. |
| Admin users | `app/api/admin/users/route.ts` | User listing | Convert read query and row mapping. |
| Login | `app/api/auth/login/route.ts` | Login-attempt throttling, user/password lookup, session writes; transaction, `FOR UPDATE`, `INSERT IGNORE` | Security-critical; preserve rate-limit atomicity and session lifecycle. |
| Logout | `app/api/auth/logout/route.ts` | Session deletion and audit | Convert with auth helper. |
| Session API | `app/api/auth/me/route.ts` | No direct SQL; calls `getCurrentAdmin()` | Indirectly depends on migrated admin-auth helper. |
| Availability | `app/api/availability/route.ts` | Room and booking overlap reads | Convert read path; must agree with booking write invariant. |
| Booking | `app/api/booking/route.ts` | Booking insert and overlap check; transaction and room `FOR UPDATE` | Highest concurrency risk; implement D1-safe serialization/atomic strategy and verify race tests. |
| Booking list | `app/api/bookings/route.ts` | Booking joins/listing; `DATE_FORMAT` | Convert query and preserve local research/demo access restrictions. |
| Guest feedback | `app/api/feedback/route.ts` | Feedback list/create; transactions and `FOR UPDATE`, `DATE_FORMAT` | Convert transactional write path and timestamps. |
| Health | `app/api/health/route.ts` | `SELECT 1 AS ready` via MySQL pool | Make readiness check use the D1 binding and return 503 on binding/query failure. |
| Invoice | `app/api/invoices/[bookingId]/route.ts` | Booking/payment reads; `DATE_FORMAT` and shared payment helper | Convert alongside payment helper and verify invoice output. |
| Reset | `app/api/reset/route.ts` | Runtime DB/reset path (local research restrictions apply) | Must remain blocked from public production; never wire destructive reset into deployment. |
| Verify | `app/api/verify/route.ts` | Local Research V4 verification; explicit `NAWASENA_RESEARCH_MODE=true`, remote mode disabled, and loopback hostname required before deferred MySQL adapter import | Actual-route integration test covers hosted denial before connection access and local response parity; generated Worker artifact inspection remains outstanding. |
| Payment helper | `app/payment/_lib.ts` | Payment reads, transaction lock, update statements, `UTC_TIMESTAMP()`, `COALESCE` and `CASE` | Convert as a cohesive unit; preserve callback idempotency and monotonic payment-state rules. |

## MySQL-specific patterns found

| Pattern | Observed usage | D1/SQLite treatment |
|---|---|---|
| `mysql2/promise` types | Runtime routes/helpers use `RowDataPacket`, `ResultSetHeader`, and `PoolConnection` | Remove from Worker runtime; define small application-level row/result types only where needed. |
| Pool API | `createPool`, `getPool`, `getConnection`, `release`, `end` | Replace with `env.DB` D1 binding and `prepare().bind().first()/all()/run()`; do not emulate a TCP pool. |
| `FOR UPDATE` | Booking, admin access/roles, login, feedback, reservations, payment workflow | Not supported as a MySQL row-locking mechanism in SQLite. Redesign around D1 transaction/batch guarantees, uniqueness/conditional writes, and conflict handling. |
| `beginTransaction/commit/rollback` | Multi-step admin, booking, login, feedback, cancellation, and payment writes | Use D1-supported atomic batches or supported transaction semantics after confirming current Workers D1 API constraints. Keep each logical operation atomic. |
| `DATE_FORMAT(...)` | Admin audit/feedback/overview/payment/research/reservations, bookings, invoice | Prefer ISO serialization in TypeScript or SQLite `strftime` with tested UTC behavior. |
| `UTC_TIMESTAMP()` | Session expiry, login/security and payment updates | Use a consistent UTC timestamp source; bind an ISO UTC value from application code or use SQLite `datetime('now')` with an explicit format contract. |
| `INSERT IGNORE` | RBAC assignments and login-attempt initialization | Use `INSERT ... ON CONFLICT (...) DO NOTHING` only when the exact uniqueness target is confirmed. |
| `ON DUPLICATE KEY UPDATE` | Admin bootstrap and user provisioning scripts | Convert to `INSERT ... ON CONFLICT (...) DO UPDATE` with explicit conflict target and update columns. |
| `ER_DUP_ENTRY` | Admin access and roles error mapping | Detect SQLite constraint errors by code/message carefully; centralize normalization to avoid fragile string matching. |
| Dynamic `IN (?, ...)` | Bulk account/role/reservation actions | D1 bind-parameter limits must be checked; current API validation caps bulk lists at 100. |
| Generated/partial uniqueness | Payment pending-transaction guard in schema | Preserve the partial unique index from the D1 baseline and test concurrent inserts. |

## Operational scripts and tooling

| File | Classification | Current behavior | Target treatment |
|---|---|---|---|
| `scripts/db-config.mjs` | Local/Node tooling | Creates standalone MySQL pool from DB_* variables | Keep only if explicitly needed for legacy local MySQL; do not import from Worker runtime. |
| `scripts/setup-admin.mjs` | Provisioning | Reads MySQL `information_schema`; seeds RBAC and bootstrap admin with MySQL upserts | Replace with a D1-aware provisioning command or documented dashboard/secure one-time bootstrap flow. |
| `scripts/provision-user.mjs` | Provisioning | MySQL metadata check, upsert and role assignment | Replace with D1-aware tool; avoid exposing admin secrets in CI logs. |
| `scripts/seed-db.mjs` | Destructive/demo data | Rebuilds seed fixtures through MySQL connection | Local-only; never run in production deployment. |
| `scripts/reset-db.mjs` | Destructive/demo data | Rebuilds seed fixtures through MySQL connection | Local-only and blocked in public production. |
| `scripts/smoke-test.mjs` | Deployment verification | Must be reviewed separately for endpoint assumptions | Adapt smoke tests to deployed staging Worker and D1-backed health/API checks. |
| `research/v4/**` | Research-only | MySQL-oriented experiment tooling and datasets | Preserve unchanged for reproducibility; exclude from hosted D1 runtime and production deployment steps. |

## Critical invariants to preserve

1. **Booking overlap:** confirmed bookings for one room must not overlap for the half-open interval `[check_in, check_out)`. The current implementation serializes through a room row lock. A replacement must prevent two concurrent requests from both passing the overlap check.
2. **Payment idempotency:** repeated provider callbacks must not regress a terminal payment state or apply a payment more than once. The pending-payment uniqueness index must remain effective.
3. **RBAC safety:** a bulk or single-user operation must not remove/disable the final active `super_admin`; role/permission mutations and audit records must be atomic where currently transactional.
4. **Session security:** disabled users, password resets and logout must invalidate sessions; expired sessions must not authenticate.
5. **Audit consistency:** cancellation and privileged changes should preserve their current audit behavior. Best-effort audit helper behavior must not be silently changed to claim a committed business operation failed.
6. **Research isolation:** no production workflow may execute `research/v4`, `/api/reset`, or local demo seed/reset operations.

## Recommended conversion order

1. **Runtime binding and query contract:** define a D1 binding type and Worker request context; replace the MySQL pool accessor. Confirm how Next.js route handlers receive Cloudflare runtime `env` under the selected OpenNext adapter before coding this interface.
2. **Shared auth and audit:** migrate `lib/admin-auth.ts` and `lib/audit-log.ts`, including session expiry and role/permission mapping.
3. **Read-only routes:** health, rooms, users, admin overview/audit/research, availability, bookings, payment/reservation/feedback reads and invoice reads.
4. **Transactional writes:** booking/availability race protection first; then login, RBAC/admin access, roles, reservations, feedback and payment callback workflows.
5. **Operational tooling:** D1 migrations, safe admin bootstrap/provisioning, staging-only fixtures and smoke tests. Keep legacy MySQL research scripts isolated.
6. **Validation:** typecheck, lint, unit tests, D1 local integration tests, race/concurrency tests, payment callback replay tests, staging smoke tests, and manual production approval.

## Validation limits

- This document is based on source inspection of the migration branch's runtime API/helper files and database scripts.
- It is an inventory, not proof that the D1 adapter compiles or runs on Cloudflare.
- The D1 baseline's SQLite syntax smoke test does not validate Workers binding access, OpenNext compatibility, D1 transaction behavior, or concurrency.
- No production data has been migrated and no production deployment has been performed.
