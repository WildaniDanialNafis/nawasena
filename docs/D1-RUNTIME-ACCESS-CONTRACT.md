# D1 Runtime Access Contract

Status: Request-scoped D1 access adapter and query primitives are implemented. Application runtime migration is in progress; MySQL-backed routes remain and prevent Architecture/Database GO.

## Request-scoped binding

The runtime adapter imports getCloudflareContext from @opennextjs/cloudflare, awaits getCloudflareContext({ async: true }), and validates env.DB through requireD1. The binding is resolved inside each request and must not be cached in module scope or globalThis.

## Query and transaction rules

- Use DB.prepare(...).bind(...); never interpolate user values into SQL.
- Use d1First, d1All, and d1Run for single statements.
- Use d1Batch for ordered atomic writes.
- Do not issue BEGIN, COMMIT, ROLLBACK, or SELECT ... FOR UPDATE through D1.
- A batch is atomic, but domain invariants still require database constraints.

## Booking concurrency invariant

Bookings occupy half-open intervals [check_in, check_out). Migration 0002_booking_night_claims.sql adds one row per occupied room-night with primary key (room_id, stay_date). The D1 booking writer inserts the booking and all claims in one batch. A duplicate room-night claim aborts the batch, rolling back the booking row too. Cancellation updates the booking and releases claims in one batch.

This source-code design is not a substitute for deployed D1 race testing; that belongs to Release readiness.

## Remaining migration work

- Convert every hosted API route, authentication/RBAC, audit, payment, invoice, and feedback path to D1.
- Replace MySQL provisioning scripts with D1-compatible local migration/seed tooling.
- Keep the MySQL-only V4 research environment isolated from the Worker runtime.
- Remove mysql2 from production dependencies only after no hosted runtime imports remain.
- Add D1-backed repository tests and verify all migrations from an empty database.
