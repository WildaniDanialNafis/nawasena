# D1 Runtime Access Contract

Status: Core hosted application paths use request-scoped D1. Runtime migration is **not complete**: `app/api/admin/research/route.ts` and `app/api/verify/route.ts` still import the MySQL pool. See [Runtime Completion Audit](./RUNTIME-COMPLETION-AUDIT.md).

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

## Current runtime boundary

- Shared admin authentication/RBAC is D1-backed through `lib/admin-auth.ts`.
- Audit writes are D1-backed through `lib/audit-log.ts`.
- Health/readiness checks the request-scoped D1 binding.
- Booking, availability, payment/refund reconciliation, feedback, and admin business routes have D1 implementations and isolated CI coverage.
- `app/api/admin/research/route.ts` now reads overlap, counts, rooms, and reservation samples through request-scoped D1; its existing `research.view` authorization is preserved and covered by an ephemeral-D1 route integration test.
- `app/api/verify/route.ts` still uses MySQL for the local V4 research verification flow. It must be isolated from hosted Worker execution while preserving the local research harness.

## Remaining migration work

- [x] Convert the admin research dashboard read path to request-scoped D1 and test response parity.
- Enforce a local-only boundary for the MySQL-backed research verification endpoint, or move it into a research-only local server.
- Keep `research/v4/**` and its dedicated MySQL research database isolated; do not alter its experiment protocol as part of hosted runtime migration.
- Replace or clearly classify local MySQL provisioning scripts so they cannot be mistaken for hosted deployment tooling.
- Remove MySQL imports from all hosted Worker routes and shared runtime modules before considering removal of `mysql2`.
- Verify migrations 0001–0005 from an empty disposable D1 database, then validate on staging before any production operation.
