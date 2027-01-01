# Nawasena Runtime Completion Audit

**Audit date:** 2027-01-01  
**Audited branch:** `devtrack/go-by-code`  
**Baseline commit:** `5a03ed68d8b2300c6393ecdd6b8954984273c300ab00435e07adfa77966758f5`  
**Scope:** source-level runtime/database boundary audit only. No Cloudflare account access, live database inspection, deployment, or production operation.

## Executive result

The hosted application is substantially migrated to Cloudflare D1. The admin research route is D1-backed. The remaining MySQL verifier is guarded as a local-only Research V4 endpoint; the route defers loading the MySQL adapter until explicit local opt-in and loopback host checks pass. This is source-level evidence and still requires inspecting the built Worker artifact before claiming the hosted bundle is MySQL-free. The current runtime boundary is:

| Route | Current database path | Intended role | Finding |
|---|---|---|---|
| `app/api/admin/research/route.ts` | Request-scoped D1 | Admin research dashboard | D1-backed; actual route tested against ephemeral D1. |
| `app/api/verify/route.ts` | Deferred `lib/db.ts:getPool()` after guard | Local Research V4 verifier | Requires explicit `NAWASENA_RESEARCH_MODE=true`, remote mode disabled, and loopback request hostname; actual route test proves denied requests do not request a connection. |

Shared hosted runtime helpers inspected in this audit are D1-backed:
- `lib/admin-auth.ts` obtains sessions and RBAC through `getRequestD1()`.
- `lib/audit-log.ts` writes audit records through D1.
- `app/api/health/route.ts` checks the D1 binding and returns 503 when it is unavailable.
- `app/api/reset/route.ts` uses the D1 seed/reset implementation and requires `ENABLE_TEST_RESET=true`.

The existence of D1 implementations in primary booking/payment/admin flows does not by itself prove the deployed Worker artifact is MySQL-free. The `/api/verify` route still contains a deferred local-only MySQL adapter path, so artifact-level inspection remains required.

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

### F-02 — Research verification route is guarded for local-only use

`app/api/verify/route.ts` uses a type-only MySQL row type and dynamically imports `lib/db.ts` only after requiring `NAWASENA_RESEARCH_MODE=true`, rejecting `NAWASENA_ALLOW_REMOTE_RESEARCH=true`, and verifying the request hostname is loopback. The V4 suite starts Next bound to `127.0.0.1` and sets the explicit local mode. The verifier query/response semantics remain unchanged.

**Impact:** a hosted request cannot reach the MySQL adapter through this handler unless the local opt-in flag and loopback host checks both pass. This does not yet prove the adapter code is absent from the generated Worker bundle.

**Implemented:** explicit fail-closed local-only guard plus deferred MySQL adapter import. Integration tests bundle and execute the actual route, proving hosted, missing-opt-in, and remote-enabled requests return 404 without requesting a connection; loopback mode preserves response fields, denominator, integrity metrics, sample pairs, and connection release.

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
- [x] `app/api/verify/route.ts` is explicitly local-only; hosted execution fails closed before requesting a MySQL connection.
- [x] Local V4 launch command retains the dedicated MySQL database and explicitly sets `NAWASENA_RESEARCH_MODE=true` while binding Next to `127.0.0.1`; full experiment run remains unexecuted.
- [ ] Generated OpenNext Worker artifact is inspected to prove no unintended MySQL adapter loading path is reachable/required in hosted execution.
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
