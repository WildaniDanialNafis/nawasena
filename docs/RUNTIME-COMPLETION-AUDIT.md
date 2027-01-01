# Nawasena Runtime Completion Audit

**Audit date:** 2027-01-01  
**Audited branch:** `devtrack/go-by-code`  
**Baseline commit:** `5a03ed68d8b2300c6393ecdd6b8954984273c300ab00435e07adfa77966758f5`  
**Scope:** source-level runtime/database boundary audit only. No Cloudflare account access, live database inspection, deployment, or production operation.

## Executive result

The hosted application is substantially migrated to Cloudflare D1, but the Worker runtime is **not yet MySQL-free**. Two API routes still import the MySQL pool:

| Route | Current database path | Intended role | Finding |
|---|---|---|---|
| `app/api/admin/research/route.ts` | `mysql2/promise` + `lib/db.ts:getPool()` | Admin research dashboard | Mixed runtime: admin identity/permission is D1-backed, but research data reads are MySQL-backed. |
| `app/api/verify/route.ts` | `mysql2/promise` + `lib/db.ts:getPool()` | Research experiment verification endpoint | Legacy research path; must remain local-only or be explicitly redesigned before Worker exposure. |

Shared hosted runtime helpers inspected in this audit are D1-backed:
- `lib/admin-auth.ts` obtains sessions and RBAC through `getRequestD1()`.
- `lib/audit-log.ts` writes audit records through D1.
- `app/api/health/route.ts` checks the D1 binding and returns 503 when it is unavailable.
- `app/api/reset/route.ts` uses the D1 seed/reset implementation and requires `ENABLE_TEST_RESET=true`.

The existence of a D1 implementation in the primary booking/payment/admin flows does not establish that every route is D1-only. In particular, the two routes above retain the `mysql2` dependency through `lib/db.ts`.

## Runtime boundary decision

1. **Admin research dashboard:** migrate its read queries to D1, retaining existing `research.view` authorization and response contract. Its current mixed D1-auth/MySQL-data design is not an acceptable final hosted runtime boundary.
2. **Research verification endpoint:** keep the MySQL-backed V4 verification path isolated to the local research harness. Do not expose it as a hosted Worker endpoint. Before any route restructuring, preserve the research runner's expected API contract and local-only safeguards.
3. **Research V4 execution:** preserve the separate MySQL database `hotel_booking_research_v4`; do not convert its experiment engine or alter its protocol as part of hosted runtime migration.
4. **Dependency removal:** do not remove `mysql2` from dependencies until all hosted Worker imports are eliminated and local research scripts have a deliberate dependency/install strategy.

## Findings and evidence

### F-01 — Admin research route crosses database boundaries

`app/api/admin/research/route.ts` imports `RowDataPacket` from `mysql2/promise` and `getPool` from `@/lib/db`. After authenticating the admin and checking `research.view`, it queries bookings, users, rooms, overlap pairs, and booking consistency through the MySQL pool.

**Impact:** the route cannot be considered D1-backed and may rely on a TCP MySQL pool unavailable in the Cloudflare Worker runtime.

**Required change:** translate the read-only queries to parameterless D1 queries through `getRequestD1()` and `d1All()`, preserve response field names and ordering, and add isolated D1 integration coverage for empty data, overlapping confirmed bookings, invalid references/date intervals, and the 200-row reservation cap.

### F-02 — Research verification route is still MySQL-backed

`app/api/verify/route.ts` imports `RowDataPacket` and `getPool()`, obtains a MySQL connection, and runs the overlap and relational integrity queries. The V4 runner is intentionally MySQL-based and uses the dedicated research database.

**Impact:** this endpoint is a second MySQL runtime import under `app/api/**`. It must not silently ship as an enabled hosted endpoint.

**Required change:** determine and enforce a local-only route boundary (or move the endpoint into a local research-only server). Verify that hosted requests fail closed without loading/querying MySQL, while the local V4 runner continues to receive the same response contract. Add tests for both modes.

### F-03 — Shared auth, audit, and health paths are D1-backed

Source inspection confirms `lib/admin-auth.ts`, `lib/audit-log.ts`, and `app/api/health/route.ts` use the request-scoped D1 adapter. The admin research route's MySQL dependency is therefore in its research data queries, not in the shared authentication helper.

### F-04 — Reset route uses D1 but is environment-gated

`app/api/reset/route.ts` calls `rebuildD1SeedData()` and rejects requests unless `ENABLE_TEST_RESET=true`. This source-level guard is not equivalent to a verified deployment configuration; staging/production must keep this flag absent/false.

### F-05 — Documentation drift

The migration plan and runtime access contract still describe broad runtime migration as pending, while the current source has migrated booking, payment, admin auth, audit, feedback, and health paths to D1. The README still introduces the application as MySQL-based, without explaining that MySQL is retained for the isolated research harness. Documentation should be synchronized after the remaining route boundary is implemented.

## Acceptance criteria for the next implementation batch

- [x] `app/api/admin/research/route.ts` has no `mysql2` or `getPool()` import and uses request-scoped D1.
- [x] Existing authentication and `research.view` permission checks are unchanged.
- [x] Research dashboard response contract, overlap calculation, consistency calculation, sorting, and sample truncation are covered by route-level D1 integration tests.
- [x] Integration tests bundle and exercise the actual route/query code against ephemeral D1.
- [ ] `app/api/verify/route.ts` is explicitly local-only or moved out of the hosted Worker route tree; hosted execution fails closed.
- [ ] Local V4 research execution and its MySQL database remain unchanged and reproducible.
- [ ] No hosted route imports `mysql2` or `lib/db.ts` (the remaining `/api/verify` research route is still MySQL-backed).
- [ ] `mysql2` remains installed until research-only scripts and route dependencies are cleanly separated.
- [ ] Exact-SHA GitHub Actions quality gate passes.
- [ ] No production D1, remote migration, Wrangler preview/deploy, PR, merge, release, or `main` change is performed in this batch.

## Implementation update — admin research route migrated\n\nThe admin research dashboard now resolves the request-scoped D1 binding and executes its overlap, count, room, and reservation queries through the D1 helpers. The route preserves the existing authentication and `research.view` permission checks, response keys, date formatting, sorting, 200-row reservation cap, and 100-pair sample cap. The new integration suite bundles the actual route and runs it against ephemeral Miniflare D1, including 401/403 authorization checks, empty data, overlapping confirmed bookings, and response-shape assertions.\n\nThe D1 integration quality-gate script now discovers every `tests/integration/*.test.mjs` suite, so the new route test is included in CI. Exact-SHA CI validation is pending.\n\n## D1 migration readiness checks still outstanding

These cannot be established by source inspection or ordinary CI alone:

1. Execute migrations 0001–0005 from an empty disposable D1-compatible database and verify the migration ledger and foreign keys.
2. Validate every runtime query against D1, including the converted admin research route.
3. Inspect source MySQL data for orphan references, invalid booking intervals, and duplicate pending payment rows before any data import.
4. Create/verify separate staging Worker and D1 resources.
5. Apply migrations to staging only after resource identity is verified.
6. Run staging HTTP smoke tests and concurrent booking tests against the deployed Worker.
7. Run Midtrans sandbox end-to-end tests and backup/rollback rehearsal.
8. Keep production deployment NO-GO until the staging evidence and protected production approval exist.

## Safety boundary

This audit is documentation/source-review work only. No secrets were read, no database was queried, no Cloudflare resource was created, no Wrangler command was run, and no migration, preview, deployment, release, pull request, merge, or `main` operation was performed.
