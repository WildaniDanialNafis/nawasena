# D1 Runtime Access Contract

> **Kontrak terkini pada kandidat `devtrack/go-by-code` (2027-01-02).** Hosted `app/api/verify/route.ts:1–7` selalu mengembalikan 404; tidak ada adapter MySQL di handler tersebut. Research V4 memakai `research/v4/local-server.mjs:7–27`, server loopback dengan database MySQL terisolasi, dan verifier lokal. Semua modul hosted menggunakan D1 per request; `lib/d1-context.ts:10–12` adalah batas binding. Batch booking atomik memakai klaim unik, maksimal 365 malam dan satu array JSON terikat (`lib/d1-booking.ts:18–58`); trigger migrasi 0007 membatasi insert/perubahan interval. Migrations 0001–0007 dan regresi diuji dalam CI disposable, bukan database remote. Hasil pemindaian artifact dan tujuh gate ada di [AUDIT_STATUS.md](../AUDIT_STATUS.md).
>
> Bagian lama di bawah adalah riwayat audit kontrak dan tidak menggantikan addendum ini. Jangan menjalankan migration remote, preview, atau deployment berdasarkan dokumen ini.

Status: Core hosted application paths use request-scoped D1. The MySQL-backed `/api/verify` handler is now guarded by explicit local Research V4 opt-in plus a loopback-only request host; it defers loading the MySQL adapter until after both checks. This is source-level isolation, not proof from a deployed Worker artifact. See [Runtime Completion Audit](./RUNTIME-COMPLETION-AUDIT.md).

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
- `app/api/verify/route.ts` retains MySQL only behind `NAWASENA_RESEARCH_MODE=true`, `NAWASENA_ALLOW_REMOTE_RESEARCH` not equal to `true`, and a `localhost`/`127.0.0.1`/`[::1]` request hostname. The local V4 runner already starts Next on `127.0.0.1` and sets the explicit mode flag; the MySQL adapter is dynamically loaded only after the guard passes.
- The new route integration test exercises the actual handler and verifies hosted/non-opted-in/remote-enabled requests return 404 before a connection is requested, while explicit loopback mode preserves the response contract.

## Remaining migration work

- [x] Convert the admin research dashboard read path to request-scoped D1 and test response parity.
- [x] Enforce a fail-closed local-only boundary for the MySQL-backed research verification endpoint and cover both hosted denial and local response parity in an actual-route integration test.
- Keep `research/v4/**` and its dedicated MySQL research database isolated; do not alter its experiment protocol as part of hosted runtime migration.
- Replace or clearly classify local MySQL provisioning scripts so they cannot be mistaken for hosted deployment tooling.
- Remove MySQL imports from all hosted Worker routes and shared runtime modules before considering removal of `mysql2`.
- Verify migrations 0001–0005 from an empty disposable D1 database, then validate on staging before any production operation.


## Generated Worker artifact finding — 2027-01-01

The OpenNext artifact for source SHA `2f702b50f74032aed12e9b5ccd1763fc247c775761cd329785f65721272c9de4` was downloaded from GitHub Actions Run #149 (artifact ID `18401110844`; ZIP SHA-256 `9421e0bdcc499689bc26963fb80c4f88ba9cc37a6592b8f1d00817d5fa73b2b3`). White-box inspection confirms that the generated route manifest includes `/api/verify`, its emitted route loader references the `lib_db` dynamic chunk, and the root server chunk contains the MySQL2 implementation and `createPool` factory. The emitted route retains the explicit research-mode, remote-disable, loopback-host and input-validation guards before loading the adapter. Thus ordinary hosted requests remain fail-closed by source logic, but the Worker artifact is **not MySQL-free** and still packages a dynamic import path to the Node MySQL adapter.

Next required work: move the local Research V4 verification implementation outside the hosted Worker compilation boundary while preserving its local runner contract, then repeat exact-SHA artifact inspection. Keep `mysql2` installed for local research scripts until their dependency boundary is deliberately separated. No Worker preview/deployment or remote database operation was performed.
