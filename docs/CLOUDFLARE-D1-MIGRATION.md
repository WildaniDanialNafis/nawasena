# Cloudflare D1 migration — implementation plan

> **Konteks historis (2027-01-02):** status, arsitektur deployment, perintah, dan rencana fase di bawah dicatat pada baseline lama. Kandidat `devtrack/go-by-code` telah memiliki runtime D1, migrasi 0001–0007, CI lokal terisolasi, dan build OpenNext. Lihat [status audit berbasis SHA](../AUDIT_STATUS.md) untuk bukti terkini. Rencana deployment/remote migration bukan instruksi eksekusi atau persetujuan; release dan staging belum diverifikasi dalam audit ini.

Status: **Phase 1 schema baseline reviewed; Phase 2 MySQL query inventory and D1 query contract added; application is not yet D1-backed.**

Phase 1 review: see [D1 schema review](./D1-SCHEMA-REVIEW.md). The initial migration was syntax-smoke-tested with SQLite in memory; this is not a Cloudflare D1 integration test.

This migration is intentionally staged. The current `main` branch still uses MySQL via `mysql2/promise`; do not deploy this branch as a working Cloudflare application until the runtime port and test gates are complete.

## Target architecture

- Next.js App Router on Cloudflare Workers using the supported OpenNext adapter.
- Cloudflare D1 for application data (SQLite-compatible SQL).
- Separate D1 databases and Worker environments for staging and production.
- GitHub Actions for CI, staging deployment, production deployment with GitHub Environment approval.
- No Hyperdrive and no external MySQL dependency in the deployed application.

## Scope

Application tables included in the D1 baseline:

- users, rooms, bookings
- roles, permissions, user_roles, role_permissions
- user_sessions, user_login_attempts, audit_logs
- payment_transactions, guest_feedback

The initial D1 schema is in `db/d1/migrations/0001_initial_schema.sql`.

## Important behavior that must be preserved

1. Booking intervals use half-open ranges `[check_in, check_out)`.
2. The S2 booking flow must remain race-safe. D1 does not support MySQL's `SELECT ... FOR UPDATE`; implement the critical booking operation as a single D1 transactional batch with an explicit concurrency-safe design, then prove it with concurrent integration tests. Do not mechanically remove `FOR UPDATE`.
3. The payment ledger must enforce at most one pending payment per booking. The D1 schema uses a partial unique index on `booking_id WHERE status = 'pending'`.
4. Admin sessions remain server-side; only hashed tokens are stored.
5. Keep the existing production protections for `/api/reset`, `/api/verify`, and research modes.
6. Never run research reset/seed scripts against staging or production.

## Research subsystem boundary

The V4 thesis experiment suite currently uses MySQL-specific scripts and deliberately compares MySQL transaction/locking behavior. Keep that suite isolated as a local research environment unless the research methodology is explicitly redesigned. It must not be bundled into the production Worker runtime or run against D1. The D1 application port must not silently change the research results or claim that a D1 benchmark reproduces the existing MySQL experiment.

## Required implementation phases

### Phase 1 — schema baseline (this branch)
- Establish D1-compatible schema and constraints.
- Review data type, timestamp, JSON, uniqueness, and foreign-key behavior.
- Keep existing MySQL app runtime untouched.

### Phase 2 — database access layer

The source-backed runtime dependency and MySQL query inventory is documented in [MYSQL-QUERY-INVENTORY.md](./MYSQL-QUERY-INVENTORY.md). The typed D1 query contract and request-context integration design are documented in [D1-RUNTIME-ACCESS-CONTRACT.md](./D1-RUNTIME-ACCESS-CONTRACT.md), with initial helpers in `lib/d1.ts`. This is the foundation only: OpenNext binding access is not wired yet and no production API route has been converted.

- Replace `mysql2/promise` usage in application runtime with a typed D1 repository/query layer.
- Convert all application SQL: `DATE_FORMAT`, `UTC_TIMESTAMP`, `UTC_DATE`, boolean aggregates, `INSERT IGNORE`, `ON DUPLICATE KEY`, `FOR UPDATE`, generated columns, and MySQL error-code handling.
- Keep local development strategy explicit (local D1 via Wrangler, not a SQLite file hidden in Worker memory).
- Update admin auth, login rate limiting, audit logging, payments, guest feedback, and all route handlers.
- Preserve parameter binding; never interpolate untrusted values.

### Phase 3 — data migration
- Add a deterministic, resumable export/import tool from MySQL to D1.
- Preserve IDs and foreign-key relationships, verify row counts and checksums, and reconcile pending Midtrans orders before cutover.
- Do not copy secrets, raw cookies, or session tokens. Require admins to log in again after cutover.
- Back up the source database before any production migration.

### Phase 4 — Cloudflare runtime and CI/CD
- Add OpenNext/Cloudflare configuration and D1 bindings.
- Add separate staging and production D1 resources.
- GitHub Actions: PR quality gate; merge to staging deploys staging; promotion to main requires approval and deploys production.
- Run D1 migrations before deploy with environment-specific database IDs.
- Smoke test `/api/health` and verify application DB access after deployment.
- Production deployment must not run demo seed/reset.

### Phase 5 — release verification
- Run lint, typecheck, unit tests, D1 integration tests, booking concurrency tests, auth/RBAC tests, payment-ledger tests, and staging smoke tests.
- Compare API response contracts against the current MySQL baseline.
- Production cutover only after explicit data migration approval and verified rollback/restore procedure.

## Local D1 commands (after runtime wiring)

Expected workflow after Wrangler configuration is added:

```bash
npx wrangler d1 migrations apply nawasena-staging --local
npx wrangler d1 migrations apply nawasena-staging --remote
```

Do not run these commands yet: the Wrangler resource names/configuration will be added in the runtime integration phase.

## Release gate

This migration is **not complete** until the application no longer imports `mysql2/promise` in deployed runtime code, all API routes use D1, the existing MySQL-only research runner remains isolated, and the complete quality/concurrency test suite passes.
