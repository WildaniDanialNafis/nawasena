# Cloudflare D1 Migration & CI/CD Plan

> **Konteks historis (2027-01-02):** status, arsitektur deployment, perintah, dan rencana fase di bawah dicatat pada baseline lama. Kandidat `devtrack/go-by-code` telah memiliki runtime D1, migrasi 0001–0007, CI lokal terisolasi, dan build OpenNext. Lihat [status audit berbasis SHA](../AUDIT_STATUS.md) untuk bukti terkini. Rencana deployment/remote migration bukan instruksi eksekusi atau persetujuan; release dan staging belum diverifikasi dalam audit ini.

Status: Phase 0 source inventory completed; application runtime has not yet been migrated.
Target branch: `infra/cloudflare-d1-migration`

## 1. Goals and non-goals

### Goals
- Move the hosted Nawasena application from MySQL to Cloudflare D1 (SQLite).
- Deploy the Next.js application to Cloudflare Workers using the supported OpenNext adapter.
- Maintain independent staging and production Workers and D1 databases.
- Gate production deployment behind GitHub Environment approval.
- Preserve existing booking, admin authentication, RBAC, audit, invoice, feedback, and payment behaviour.
- Keep the existing MySQL-based V4 research experiment reproducible and isolated.

### Non-goals
- Do not silently rewrite or reinterpret V4 research measurements.
- Do not copy production data into staging.
- Do not run destructive reset/seed scripts against production.
- Do not claim production readiness until the full test and deployment gates pass.

## 2. Target architecture

```text
GitHub repository
  ├─ Pull request / feature branch
  │    └─ CI: lint, typecheck, unit tests, research validation, build
  ├─ staging branch
  │    └─ GitHub Actions → Cloudflare Workers (nawasena-staging)
  │                           └─ Cloudflare D1 (nawasena-staging-db)
  └─ main branch (after PR from staging)
       └─ GitHub Environment: production approval
            └─ Cloudflare Workers (nawasena-production)
                 └─ Cloudflare D1 (nawasena-production-db)
```

Use a separate D1 database binding per environment. Do not point staging and production at the same D1 database.

## 3. Migration principles

1. **Inventory first:** enumerate every MySQL import, SQL statement, schema, seed, migration, script, and test.
2. **Preserve research:** the `research/v4/**` MySQL experiment remains an explicitly separate legacy research runtime. It must not be imported into the Worker bundle or deployed as a public API.
3. **Use a D1 repository boundary:** application routes call typed data-access functions; route handlers must not depend on mysql2 Pool/PoolConnection/RowDataPacket types.
4. **SQLite correctness:** use parameterized D1 prepared statements; use `RETURNING` or `last_row_id` intentionally; convert MySQL-only functions and date formatting; use integer/ISO date representations consistently.
5. **Concurrency:** D1 transactions are not MySQL row locks. Re-design booking conflict protection using a single atomic write/transaction strategy and test overlapping requests against the real D1 runtime. Do not mechanically translate `SELECT ... FOR UPDATE`.
6. **Fail closed:** payment, admin auth, reset, verify, and research protections must remain secure by default.
7. **No destructive production migrations:** migrations are forward-only, reviewed, and applied before deployment with a separate, explicit production gate.

## 4. Execution phases

### Phase 0 — Baseline and inventory
- Record current main SHA and branch SHA.
- Run and record the existing `npm run quality:all` result before changing application behaviour.
- [x] Inventory MySQL usage in hosted `app/**`, `lib/**`, and operational `scripts/**`; classify research V4 as a separate legacy runtime. See [MySQL query inventory](./MYSQL-QUERY-INVENTORY.md).
- [x] Classify runtime, local provisioning/seed/reset tooling, and research-only usage in the query inventory.
- Map all MySQL tables, indexes, foreign keys, enum-like values, date/time fields, and auto-increment IDs.
- Capture API contracts and current unit/functional test expectations.

Exit criteria: source dependency/query/table inventory is documented. Remaining before Phase 0 can be fully closed: run and record the baseline `npm run quality:all`, capture API contracts/test expectations, and finish the SQL compatibility matrix alongside implementation.

### Phase 1 — D1 schema and local development
- Create versioned SQL migrations under `db/d1/migrations/`.
- Translate `db/schema.sql` and `db/rbac-schema.sql` into SQLite-compatible DDL.
- Add explicit indexes and foreign-key constraints; enable foreign keys in local D1 configuration.
- Add separate local D1 database configuration and deterministic test fixtures.
- Add scripts for local D1 migration, seed, and inspection.
- Keep MySQL scripts available for local research only; rename/document them clearly rather than deleting them.

Exit criteria: clean local D1 database can migrate and seed; schema constraints and indexes are tested.

### Phase 2 — Runtime adapter and repository layer
- Add Cloudflare/OpenNext adapter configuration and Worker entry/build configuration.
- Introduce a typed D1 binding contract (for example `DB`) and a single server-only accessor.
- Implement repository functions for users, rooms, bookings, admin sessions, roles/permissions, audit records, invoices/payments, and feedback.
- Remove `mysql2` imports from hosted application routes and shared runtime modules.
- Ensure route handlers use the Node-compatible/Web-standard APIs supported by the selected Worker runtime.
- Set explicit runtime declarations where required and validate unsupported Node APIs.

Exit criteria: no hosted route imports mysql2; typecheck and tests pass using D1-backed repositories.

### Phase 3 — Feature migration
Migrate in dependency order:
1. Health/readiness endpoint.
2. Rooms and availability.
3. User and admin authentication/session handling.
4. Booking create/list/update flows.
5. RBAC and audit logging.
6. Invoice and payment flows, including Midtrans signature verification and idempotency.
7. Feedback and remaining admin endpoints.
8. Non-production research/verification routes: keep disabled in public deployments and separate from the D1 production app.

For each feature, add tests for success, invalid input, missing references, authorization, and database failure.

Exit criteria: API contract tests pass and no feature silently changes behaviour.

### Phase 4 — Booking consistency and data integrity
- Define the booking overlap invariant: same room, confirmed status, and half-open interval `[check_in, check_out)`.
- Implement the conflict check and insert as one atomic D1 write strategy (e.g. a transaction/batch with a guarded insert and uniqueness/constraint support where applicable).
- Verify behaviour with concurrent requests in a deployed staging Worker; local mocks alone are insufficient.
- Test adjacent intervals, overlapping intervals, cancelled bookings, retries, and duplicate submissions.
- Confirm idempotency for payment callbacks and booking confirmation.

Exit criteria: concurrent overlap test demonstrates that no two confirmed bookings can claim the same room/time interval.

### Phase 5 — CI and staging deployment
- CI on pull requests and pushes: install with lockfile, lint, typecheck, unit/functional tests, research validation, and Worker build.
- Add staging deployment workflow triggered only by pushes/merges to `staging`.
- Apply staging D1 migrations before deployment.
- Deploy to the staging Worker and run HTTP smoke tests, health check, and critical booking/auth checks.
- Keep staging secrets and variables isolated from production.

Exit criteria: staging deployment and smoke tests pass repeatedly from a clean checkout.

### Phase 6 — Production release
- Protect `main`; accept changes through PR from `staging`.
- Configure GitHub Environment `production` with required reviewer approval.
- Apply production D1 migrations only after approval and pre-migration backup/export verification.
- Deploy production Worker and run smoke tests.
- If health or critical smoke checks fail, stop rollout and follow the documented rollback/recovery procedure.
- Keep rollback instructions explicit: Worker code can be rolled back, but schema rollback is not assumed; use forward-fix migrations or restore from a verified backup.

Exit criteria: production approval, migration, deploy, smoke checks, and recovery procedure are documented and tested.

## 5. Environment and secrets

| Setting | Local | Staging | Production |
|---|---|---|---|
| Worker name | local preview | `nawasena-staging` | `nawasena-production` |
| D1 binding | local D1 | staging D1 | production D1 |
| Midtrans | sandbox/test | sandbox | production credentials only after merchant activation |
| Admin/session secrets | local-only values | staging-only secrets | production-only secrets |
| Research mode | isolated opt-in | disabled | disabled |
| Reset/verify endpoints | local isolated only | disabled | disabled |

Never commit credentials, database IDs, API tokens, private keys, or real customer data. Store Cloudflare API token/account identifiers as GitHub Actions secrets or variables. Store application secrets in the appropriate Worker secret store. D1 database IDs are configuration identifiers, not passwords, but should still be environment-specific.

## 6. Migration and data cutover

- Do not migrate live records until schema and application parity tests pass.
- Create a read-only source snapshot and record row counts/checksums for each table.
- Build a one-time export/transform/import utility with explicit MySQL-to-SQLite type mappings.
- Validate foreign keys, row counts, date values, monetary values, booking statuses, admin roles, and payment references after import.
- Run a rehearsal against staging and compare critical reports.
- Schedule a short write freeze for final cutover if real records exist.
- Keep the original MySQL source intact and read-only for the agreed rollback window.
- Never use `db:reset`, demo seed, or research setup scripts against production.

## 7. Required test matrix

- Schema migration from empty database.
- Foreign-key and unique-constraint tests.
- SQL parameterization and injection tests.
- Booking interval boundary and overlap tests.
- Concurrent booking race test on deployed D1 staging.
- Admin login/session expiry/permission-denial tests.
- Audit log creation and immutable event expectations.
- Payment signature, duplicate callback, and idempotency tests.
- Health endpoint readiness and failure responses.
- Production guard tests for reset, verify, and research modes.
- Full existing V4 research validation remains green and unchanged.

## 8. Risks and decisions to validate

- **Next.js compatibility:** validate the current Next.js 16.5.3 app with OpenNext Cloudflare before changing framework or adopting a beta adapter.
- **D1 transaction model:** booking serialization must be proven with integration tests; MySQL row-lock semantics cannot be assumed.
- **SQLite differences:** date functions, JSON functions, collations, auto-increment behaviour, and SQL syntax need explicit review.
- **Research validity:** keep MySQL V4 experiment code/data separate to preserve reproducibility.
- **Payments:** do not switch Midtrans from sandbox to production as part of database migration without a separate credential and webhook validation process.
- **D1 capacity and concurrency:** monitor database size, query duration, and write contention; define a growth threshold and reassess if workload exceeds D1's operational profile.

## 9. Definition of done

Migration is complete only when:
- Hosted app no longer uses mysql2/MySQL.
- All production app data is stored in the correct D1 database.
- Staging and production are isolated.
- Full CI passes from clean checkout.
- Staging smoke and concurrent booking tests pass.
- Production requires manual approval.
- No production destructive scripts are reachable.
- Backup, migration, cutover, and recovery procedures are documented.
- Existing research V4 validation remains unchanged and passes.
