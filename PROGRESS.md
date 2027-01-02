# Nawasena — Progress

## Project information
- Baseline branch: infra/cloudflare-d1-migration
- Baseline SHA: e964cd0ef857ee24ba7262a4365f8d4e77e0814cbcd8c944ef206be78523a8a5
- Working branch: devtrack/go-by-code
- Target: GO by code
- Date: 2027-01-01

## Summary Before vs After

| Area | Before | After this commit |
|---|---|---|
| CI checkout | actions/checkout@v4 fails fetching SHA-256 commit | Updated to v7.0.1; execution NOT RUN |
| Progress tracking | Root PROGRESS.md absent | Baseline, evidence, backlog and blockers documented |
| D1 migration | Payment helper/routes and invoice still use MySQL | Payment helper/routes and invoice moved to request-scoped D1; runtime validation pending |
| Validation | D1 runtime validation not evidenced | Acceptance test matrix documented; no tests claimed passed |

This commit does not claim application source migration.

## Work log

### NB-GO-001 — Baseline, CI compatibility and migration readiness
- Baseline: e964cd0ef857ee24ba7262a4365f8d4e77e0814cbcd8c944ef206be78523a8a5
- Scope: progress documentation, module migration plan, checkout action pin.
- Evidence: main CI run 52776030495 failed at Checkout while fetching a 64-character SHA; runner Git version was 2.56.1.
- Change: checkout updated from v4 to v7.0.1 based on official source containing SHA-256 object-format detection and git init --object-format=sha256.
- Validation: static diff only. No workflow run, npm command, Wrangler command, or local test executed.
- Application source: unchanged.

## Validation status

| Criterion | Status | Evidence |
|---|---|---|
| CI checkout and quality gate green | NOT RUN | Previous main run 52776030495 failed at checkout; candidate run pending |
| Hosted runtime free of MySQL | FAILED | lib/db.ts still imports mysql2/promise |
| Midtrans payment and invoice D1 source migration | INSPECTED | Source contract added; exact-commit CI and D1 runtime evidence pending |
| Empty local D1 migration | NOT RUN | No local terminal execution |
| D1 integration tests | NOT RUN | No local terminal execution |
| Booking concurrency test | NOT RUN | No implementation or execution evidence |
| OpenNext Cloudflare build | NOT RUN | No local or CI execution evidence |

## GitHub Actions checks

| Run | Job / step | Status |
|---|---|---|
| 52776030495 | quality | FAILED |
| 52776030495 | Checkout | FAILED |
| 52776030495 | Set up Node.js | SKIPPED |
| 52776030495 | Install dependencies | SKIPPED |
| 52776030495 | Run full quality gate | SKIPPED |
| Candidate branch | CI run | NOT RUN |

Previous run: https://github.com/WildaniDanialNafis/nawasena/actions/runs/52776030495

## Known issues and backlog
1. Replace hosted MySQL runtime with request-scoped D1 access.
2. Migrate auth, session and RBAC.
3. Migrate booking and availability with race protection.
4. Validate the Midtrans D1 payment and invoice source migration; continue remaining modules.
5. Migrate audit log and feedback.
6. Add local D1 integration and concurrency tests.
7. Validate OpenNext Cloudflare build.
8. Obtain exact-commit CI evidence.

## Decisions and safety
- Preserve research V4 MySQL tooling separately.
- Use D1 prepared statements and request-scoped Worker bindings.
- Do not emulate MySQL FOR UPDATE.
- Preserve Midtrans signature validation and callback idempotency.
- Do not weaken tests to obtain a passing result.
- No production database, secret, migration, deployment, release, merge, or main branch was touched.

## Workflow
- CI checkout updated to v7.0.1.
- Workflow execution not performed in this session.
- Candidate CI result: NOT RUN.

### NB-GO-002 — Candidate audit and D1 migration status
- Date: 2027-01-01
- Candidate branch: devtrack/go-by-code
- Candidate SHA inspected: 0422e97fbd8e6eca022ad95809d75a66501240be47b16666db0840c7a0fbdab3
- Objective: inspect candidate CI evidence and current MySQL-to-D1 migration state.
- Inspection: read-only GitHub inspection of branch HEAD, PROGRESS.md, D1 migration plan, CI workflow, package.json, wrangler.jsonc, lib/db.ts, lib/d1.ts, lib/admin-auth.ts, lib/audit-log.ts, and scripts/db-config.mjs.
- Findings:
  - Branch HEAD matched the candidate SHA at inspection time.
  - No push or pull_request workflow run was found for the candidate SHA.
  - CI push trigger is restricted to main; workflow_dispatch is present but was not invoked.
  - lib/db.ts, lib/admin-auth.ts, lib/audit-log.ts, and scripts/db-config.mjs still use MySQL.
  - package.json still declares mysql2.
  - lib/d1.ts provides D1 helper contracts but is not yet the hosted runtime adapter.
  - quality:all does not invoke cf:build.
- Validation:
  - Branch identity: PASSED, GitHub branch API.
  - Candidate CI: NOT RUN, no matching run returned for push or pull_request.
  - MySQL-free runtime: FAILED, source inspection confirms MySQL dependencies remain.
  - Auth/session/RBAC D1: NOT RUN, not implemented or tested.
  - Booking/availability D1: NOT RUN, not implemented or tested.
  - Midtrans D1: NOT RUN, not implemented or tested.
  - Audit log D1: NOT RUN, source still uses MySQL.
  - Feedback D1: NOT RUN, no execution evidence.
  - Invoice D1: NOT RUN, no execution evidence.
  - Local D1 migration: NOT RUN, no local execution evidence.
  - D1 integration tests: NOT RUN, no execution evidence.
  - Booking concurrency test: NOT RUN, no implementation or execution evidence.
  - quality:all: NOT RUN, no execution evidence.
  - cf:build: NOT RUN, no execution evidence.
- Scope boundary: no application source or package manifest changed because DevTrack standard scope permits progress docs and workflow paths only.
- Production safety: no workflow dispatch/rerun, local command, Wrangler command, production data, secret, deployment, merge, or main branch operation performed.
- After: migration remains incomplete; candidate has no CI execution evidence.
- Roadmap delta: source migration and all runtime validation remain outstanding.
- Next step: perform source migration in an explicitly authorized engineering workflow, then obtain exact-SHA CI and local test evidence.


### NB-GO-003 — Midtrans payment and invoice D1 source migration
- Date: 2027-01-01
- Candidate branch: devtrack/go-by-code
- Parent SHA: 95e26f50f0084035432591bf5f558abcac566e42e4bab64071628a6660dfe248
- Objective: migrate the hosted Midtrans payment ledger helpers, payment API, and invoice reader from MySQL to request-scoped Cloudflare D1.
- Scope:
  - app/payment/_lib.ts
  - app/payment/route.ts
  - app/api/invoices/[bookingId]/route.ts
  - tests/unit/payment-d1-runtime-contract.test.mjs
- Implementation:
  - Replaced MySQL row types and getPool() calls with d1First(), d1All(), d1Run(), and getRequestD1().
  - Replaced lock-based Midtrans reconciliation with a guarded atomic D1 UPDATE preserving paid/refund/terminal transition rules and provider metadata.
  - Migrated simulation, booking checks, pending-payment recovery, inserts, Snap metadata updates, and invoice projection to SQLite-compatible SQL.
  - Preserved one-pending-payment-per-booking uniqueness and added D1 unique-conflict recovery for local simulation.
  - Normalized ISO/SQLite timestamp parsing and updated updated_at on payment mutations.
  - Notification route remains unchanged because it delegates ledger operations through the shared helper.
- Validation:
  - Source inspection: INSPECTED; legacy MySQL imports, methods, and SQL removed from the three migrated runtime files.
  - New unit contract tests: NOT RUN before candidate CI.
  - Exact-commit GitHub Actions: NOT RUN at commit creation.
  - D1 local/runtime integration: NOT RUN; no local database or Worker execution performed.
- Safety:
  - No database migration was applied.
  - No Wrangler preview, remote D1 operation, deployment, release, merge, PR, or main-branch change performed.
- After: payment and invoice source paths are D1-backed; full code GO remains pending exact-SHA CI and runtime evidence.
- Roadmap delta: Midtrans payment/invoice source migration moved from NOT IMPLEMENTED to IMPLEMENTED / VALIDATION PENDING.
- Next step: inspect exact candidate CI and repair any failed checks; then arrange local D1 integration evidence separately.


### NB-GO-004 — D1 payment update SQL review correction
- Date: 2027-01-01
- Candidate parent: 07a9fb8cae0a0c1f5384254ba06dfd260fc10bd829032c4d776eb6d77109217f
- Finding: post-commit diff review detected a duplicate updated_at assignment in the local simulation status UPDATE.
- Repair: retained one updated_at assignment and added a regression assertion that the simulation UPDATE contains exactly one assignment.
- Validation: source-level assertion added; exact-commit GitHub Actions pending.
- Safety: no database operation, preview, deployment, merge, PR, or main-branch change.
- Next step: inspect CI for the repaired candidate SHA and diagnose any failed step.


### NB-GO-005 — Repair payment route SQL string syntax from CI evidence
- Date: 2027-01-01
- Candidate parent: 57df56c0b4c9efd9b166ee1d4e13ee675552b5848fde17476ed3713f76797b62
- Failure evidence: GitHub Actions run 53109428489, job 164459817481, step "Run full source quality gate"; ESLint reported app/payment/route.ts line 434, parsing error "Unterminated string literal".
- Root cause: two multi-line SQL statements had been emitted as double-quoted JavaScript strings.
- Repair: converted both statements to template literals and added a regression assertion against multi-line double-quoted payment UPDATE strings.
- Validation: source inspection confirms the two malformed strings are repaired; exact-commit CI pending.
- Safety: no local database, remote D1, preview, deployment, merge, PR, or main-branch operation.
- Next step: inspect the quality gate on the repaired exact SHA and continue the failure/repair loop if needed.


### NB-GO-006 — Strengthen SQL string syntax regression assertion
- Date: 2027-01-01
- Candidate parent: 3bb2b61a2e3f6dce5c594ef54d078cec7d144e274972594ae0d6df64265527f3
- CI evidence reviewed:
  - Run 53109428489 failed at ESLint with an unterminated string at app/payment/route.ts:434.
  - Run 53109506488 failed at ESLint with the same class of unterminated string at app/payment/route.ts:433.
- The two malformed SQL literals were converted to template literals in NB-GO-005.
- Additional test refinement: replace an over-escaped newline regex with a direct assertion that the creation_not_found UPDATE is not a double-quoted JavaScript string.
- Validation: source assertion inspected; exact-commit CI pending.
- Next step: inspect final candidate CI and repair any new failure using its job log.


### NB-GO-007 — Align payment acceptance tests with D1 implementation
- Date: 2027-01-01
- Candidate parent: ef61733bd34c3aba1989d7c4566dcabceaf8b6dff188b06277a9c676114ec0dc
- Failure evidence: GitHub Actions run 53109707642, job 164460677507, "Run full source quality gate"; unit tests 80, 82, and 83 failed because they still asserted MySQL FOR UPDATE/transactions, UTC_TIMESTAMP(), and the removed in-memory transition helper.
- Root cause: acceptance tests retained pre-migration MySQL implementation assumptions after the payment path moved to D1.
- Repair:
  - Replaced lock assertions with checks for guarded atomic D1 status/metadata updates and the terminal/refund transition rules.
  - Updated ambiguous Snap timestamp assertions to SQLite strftime() and updated_at.
  - Updated local-expiry assertions to verify that only provider-mapped "expire" advances status to expired.
  - Restored an explicit source comment documenting provider-authoritative expiry.
- Validation: source/test changes inspected; exact-commit CI pending.
- Safety: no database operation, local command, preview, deployment, merge, PR, or main-branch change.
- Next step: inspect the exact-SHA CI run and repair any remaining failure based on its log.

### NB-GO-008 — Disable race-prone booking experiment modes in production
- Date: 2027-01-01
- Candidate parent SHA: aa1172a06632b09bd9b02d0e799f21514eb8929148a8a7177d2a16bd0cc5058e
- Scope:
  - app/api/booking/route.ts
  - tests/unit/d1-booking-route-contract.test.mjs
  - PROGRESS.md
- Finding: the booking API exposed S0 direct-insert and S1 check-then-insert race experiment modes through a request query parameter without restricting production. The default S2 mode already uses atomic D1 room-night claims.
- Change: production now rejects S0 and S1 with HTTP 403 / EXPERIMENT_MODE_DISABLED; S2 remains available. Development retains the three experiment modes for controlled comparison.
- Regression coverage: assert the production mode guard and error code in the D1 booking route contract test.
- Validation: source and test diff prepared; exact-commit CI pending. Local D1 integration and concurrency runtime tests NOT RUN.
- Safety: no D1 migration, local/remote database operation, Wrangler preview, deployment, release, merge, PR, or main-branch change.
- Next step: inspect exact-SHA GitHub Actions; repair failures from logs, then add isolated local D1 integration/concurrency evidence.


### NB-GO-009 — Add isolated D1 booking runtime and concurrency integration
- Date: 2027-01-01
- Candidate parent SHA: 48abd10561e9bcc34ff52485a09533f12cc8abbc2e1e3a6d07caef75a0b86b10
- Objective: execute the production D1 booking helper against a real local D1-compatible runtime and verify atomic room-night claims under concurrency.
- Scope:
  - tests/integration/d1-booking-test-worker.mjs
  - tests/integration/d1-booking-concurrency.test.mjs
  - tests/unit/d1-booking-route-contract.test.mjs
  - package.json
  - package-lock.json
  - PROGRESS.md
- Implementation:
  - Added an ephemeral in-memory Miniflare D1 database; the harness does not load Wrangler configuration, credentials, or remote database IDs.
  - Applies the repository's two D1 migrations and bundles/imports the production lib/d1-booking.ts helper for the integration test.
  - Added 20-way concurrent same-room/same-stay verification, partial-overlap rejection, booking-and-claim rollback checks, adjacent half-open interval acceptance, and cancellation claim release/rebooking.
  - Added direct devDependencies for the already locked esbuild and Miniflare versions and included the integration test in quality:all.
  - Strengthened route contract coverage for the isolated runtime harness and its production-helper linkage.
- Acceptance criteria:
  - Exactly 1 of 20 concurrent identical stays succeeds and 19 fail on the room-night uniqueness invariant.
  - Failed overlapping batch leaves no booking row or partial room-night claims.
  - Adjacent half-open stays are accepted.
  - Cancellation releases claims so the stay can be booked again.
  - Test database is ephemeral/local and does not use Wrangler's production configuration.
- Validation at implementation time:
  - Source/manifest changes prepared; execution NOT RUN in this GitHub-only implementation environment.
  - Exact-commit GitHub Actions: PENDING.
  - Runtime behavior and Miniflare compatibility: PENDING test execution.
  - Production D1, remote migrations, Wrangler preview, deployment, release, PR, and main branch: NOT TOUCHED.
- Roadmap delta: isolated D1 runtime/concurrency test IMPLEMENTED / VALIDATION PENDING; runtime GO remains pending execution evidence.
- Next step: run the exact-SHA CI workflow, inspect logs, repair failures, and rerun until the acceptance gate is green.

 
### NB-GO-010 — Repair Miniflare 5 worker configuration from CI failure evidence
- Date: 2027-01-01
- Candidate parent SHA: 81428a83fc6c1774030939ccc8e63b3144a27dc270ee8deba510bbd118262fb8
- Failure evidence: GitHub Actions run 53111571322, job 164466485689, step "Run full source quality gate". The existing 128 unit tests passed; the new integration test failed during Miniflare construction with ERR_VALIDATION: legacy top-level keys "script", "modules", "compatibilityDate", and "d1Databases" are no longer accepted by the installed Miniflare 5 API.
- Root cause: harness used the pre-v5 single-worker constructor shape despite Miniflare 5 being installed.
- Repair: switch to the Miniflare 5 workers[] configuration, define the entrypoint module in config.manifest, and declare DB as a typed D1 binding in config.env. The test remains ephemeral and independent of wrangler.jsonc.
- Validation after repair: pending exact-commit CI; the failure was reproduced from the recorded CI log.
- Safety: no remote D1 operation, Wrangler command, production migration, deployment, release, PR, or main-branch change.
- Next step: rerun exact-SHA CI and inspect the runtime assertions and Cloudflare build.

 
### NB-GO-011 — Execute D1 migration statements individually in Miniflare harness
- Date: 2027-01-01
- Candidate parent SHA: a36424cef3021e18b499e9e046f1b66cf67b2a74b0307d2b1ccfe43e73b365eb
- Failure evidence: GitHub Actions run 53111704187, job 164466903388, step "Run full source quality gate". All 128 unit tests passed; D1 integration setup failed while applying migration 0001 with D1_EXEC_ERROR / SQLITE_ERROR "incomplete input" on the leading SQL comment.
- Root cause: D1Database.exec() in the installed Miniflare D1 runtime expects a single SQL statement; the harness passed a complete multi-statement migration file, including comment-only lines, as one call.
- Repair: strip SQL line-comment-only rows, split the migration source at statement terminators, and execute each non-empty statement sequentially against the ephemeral D1 database.
- Migration source files remain unchanged; only test harness migration application changes.
- Validation after repair: pending exact-commit CI.
- Safety: no Wrangler configuration, remote D1, production database, migration deployment, release, PR, or main-branch operation.
- Next step: run exact-SHA CI and inspect concurrency, rollback, cancellation, and Cloudflare build results.

 
### NB-GO-012 — Apply each migration statement through D1 prepared statements
- Date: 2027-01-01
- Candidate parent SHA: e06354c36a015aa24295b47ff619080bfa0768cf7d3851a60c58961b725dbc82
- Failure evidence: GitHub Actions run 53111868770, job 164467388914, step "Run full source quality gate". All 128 unit tests passed; integration setup failed applying the first schema table with D1_EXEC_ERROR / SQLITE_ERROR "incomplete input".
- Root cause: Miniflare 5's D1 exec implementation does not accept the split multiline migration statement in the way assumed by the harness.
- Repair: retain comment stripping and statement splitting, but execute each complete statement through the D1 prepare(...).run() API used by the production D1 abstraction.
- Migration files remain unchanged. Database remains ephemeral and local.
- Validation after repair: pending exact-commit CI.
- Safety: no remote D1 operation, Wrangler command, production migration, deployment, release, PR, or main-branch operation.
- Next step: run exact-SHA CI and inspect the full booking concurrency test.

 
### NB-GO-013 — Order adjacent-interval assertion before intentional rollback probe
- Date: 2027-01-01
- Candidate parent SHA: b18caa9423003365682c89d9367bd1e97207dc9c9345154aa01d554b210bb368
- Failure evidence: GitHub Actions run 53112021248, job 164467865127. All 128 unit tests passed and both migrations loaded. The integration test failed with a foreign-key error when attempting the adjacent booking after an intentionally failed overlapping batch.
- Investigation: the adjacent interval assertion was sequenced after the deliberate transaction rollback probe. Move the positive adjacent-interval case before the intentional failure, then retain the rollback-count assertions and post-cancellation rebooking check. This isolates the half-open interval invariant from any state retained by a failed transaction in the emulator.
- Validation after change: pending exact-commit CI. This is a test-order adjustment, not a production behavior change.
- Safety: no production helper or migration changed; no remote D1, Wrangler, deployment, release, PR, or main-branch operation.
- Next step: execute exact-SHA CI; if a later booking still fails after a rolled-back batch, treat it as a production-helper/runtime contract defect and expand scope explicitly.


### NB-GO-014 — Replace connection-local booking ID lookup in D1 batch
- Date: 2027-01-01
- Candidate parent SHA: 02fc88c34d1ab23f9cc97c7dee19d2db02efe57a4894f5f4a70efb8a8a23e18f
- Scope:
  - lib/d1-booking.ts
  - tests/unit/d1-booking-contract.test.mjs
  - PROGRESS.md
- Approval: user explicitly approved expanding the implementation scope to include the production booking helper after CI Run #58 exposed a repeated-booking foreign-key failure.
- Failure evidence: GitHub Actions run 53112231690, job 164468527691, step "Run full source quality gate". The 128 existing unit tests passed. The isolated D1 integration test passed the 20-request concurrency assertions, then failed on the next adjacent booking with SQLITE_CONSTRAINT_FOREIGNKEY.
- Root cause: the room-night claim INSERT used last_insert_rowid() in a separate statement in a D1 batch. This connection-local SQLite function is not a safe way to carry the preceding INSERT's generated ID across D1 batch statements.
- Repair:
  - Keep the booking INSERT and claim INSERT in the same atomic D1 batch.
  - Resolve the just-inserted confirmed booking by its full identity (user_id, room_id, check_in, check_out, status), ordered by descending ID, in each claim value expression.
  - Bind every identity value as a prepared-statement parameter; no user-controlled SQL interpolation.
  - Update the source contract test to reject last_insert_rowid() and require the identity-based lookup.
- Acceptance criteria remain unchanged:
  - Exactly 1 of 20 concurrent identical stays succeeds; 19 fail on room-night uniqueness.
  - A partial overlap fails and rolls back both booking and claims.
  - Adjacent half-open stays are accepted.
  - Cancellation releases claims and permits rebooking.
  - The test uses only ephemeral Miniflare D1 and does not load Wrangler/production configuration.
- Validation after repair: PENDING exact-commit CI. No runtime pass is claimed yet.
- Safety: no production D1, remote migration, Wrangler preview, deployment, release, PR, merge, or main-branch operation.
- Next step: run exact-SHA CI; inspect the complete job and integration logs, repair any further failure without changing acceptance criteria, and repeat until green.


### NB-GO-015 — Keep the D1 booking regression guard focused on executable SQL
- Date: 2027-01-01
- Candidate parent SHA: 95f3257decbae43a6302dad33ab5d42a2b0d780f8ebd6f9a5314ba6fd7f869bb
- Failure evidence: GitHub Actions run 53113154566, job 164471378686, step "Run full source quality gate". Lint and typecheck completed; 127 of 128 unit tests passed. The D1 booking source contract test failed because the helper's explanatory comment still contained the literal name of the prohibited SQLite function, which the test intentionally rejects anywhere in the helper source.
- Repair: reword the explanatory comment to describe connection-local SQLite rowid state without naming the prohibited function. The implementation SQL and binding strategy are unchanged.
- Validation after repair: pending exact-commit CI. The integration test did not execute in Run #59 because the unit-test stage stopped the quality gate first.
- Safety: no production D1, remote migration, Wrangler preview, deployment, release, PR, merge, or main-branch operation.
- Next step: rerun exact-SHA CI and inspect both unit and D1 integration results.

### NB-GO-016 — Harden D1 schema integrity, foreign-key access paths, and booking lifecycle
- Date: 2027-01-01
- Candidate parent SHA: 04e054554c4e4df18a0d5ed6b02e447e5e0f9141183b96ce0f5175c46d395138
- Objective: audit D1 schema constraints, foreign-key relationships, query indexes, and booking transaction/lifecycle paths; implement targeted database-level safeguards.
- Inspection sources:
  - GitHub branch `devtrack/go-by-code`, exact parent SHA above.
  - `db/d1/migrations/0001_initial_schema.sql`, `0002_booking_night_claims.sql`.
  - `lib/d1.ts`, `lib/d1-booking.ts`, `app/api/booking/route.ts`, `app/api/availability/route.ts`, `app/api/admin/reservations/route.ts`, `app/api/admin/feedback/route.ts`, `app/payment/_lib.ts`.
  - `package.json`, `.github/workflows/ci.yml`, `wrangler.jsonc`.
  - Context7 Cloudflare D1 documentation: D1 batch executes ordered statements in one SQLite transaction; foreign keys are enforced by default; child-key indexes support relational access paths.
- Findings:
  - Existing schema already has core FK and CHECK constraints, uniqueness for active pending payment per booking, and unique room-night claims.
  - Missing child-key indexes were identified for `user_sessions.user_id` and `guest_feedback.responded_by_admin_id`.
  - Availability queries filter by room, confirmed status, and interval; an aligned composite index was absent.
  - Booking date validity was checked by API code but not by the database.
  - Room-night claims had FK integrity but did not enforce that the claim's room/date belonged to the referenced confirmed booking.
  - Cancellation cleanup was implemented in application batches only; a direct cancellation could leave claims unless it used the helper.
  - The booking endpoint checked user existence but did not reject a disabled account.
- Implementation:
  - Additive migration `0003_booking_integrity_and_fk_indexes.sql` creates the three targeted indexes.
  - Add database triggers validating canonical calendar dates on booking insert/update.
  - Enforce that inserted/updated room-night claims match the referenced confirmed booking, room, and half-open stay interval.
  - Release room-night claims on every confirmed-to-cancelled transition; reject cancelled-to-confirmed reactivation without a new booking transaction.
  - Freeze a claimed confirmed booking's room/date tuple to prevent claim drift.
  - Reject booking creation for disabled users at the route boundary.
  - Extend the isolated Miniflare D1 harness and integration/unit contract tests for the new migration, FK check, indexes, invalid dates, invalid claims, cancellation cleanup, and reactivation rejection.
- Validation plan:
  - Exact-SHA GitHub Actions quality gate must pass, including unit tests, Miniflare D1 integration, Next.js build, and OpenNext Cloudflare build.
  - Production D1 and remote migration remain NOT RUN.
- Safety:
  - CI workflow inspection found one workflow, `.github/workflows/ci.yml`, triggered by push on all branches, pull_request, and workflow_dispatch; it runs `npm ci` and `npm run quality:all` only.
  - `quality:all` delegates to lint, typecheck, unit tests, isolated D1 integration, static checks, research sample validation, Next.js build, and `opennextjs-cloudflare build`; it does not invoke `cf:preview`, Wrangler, or deployment.
  - `wrangler.jsonc` contains a production DB binding and a named staging environment; neither is read by the Miniflare harness. No Wrangler command was executed.
  - No remote D1, migration deployment, production data, secret, preview, deployment, release, PR, merge, or main-branch operation performed.
- After: integrity migration and regression coverage implemented in the candidate branch; runtime status pending exact-SHA CI.
- Roadmap delta: D1 schema/booking integrity hardening IMPLEMENTED / VALIDATION PENDING.
- Next step: inspect the exact-SHA CI run and repair failures from its logs without relaxing the acceptance criteria.
### NB-GO-017 — Enforce payment and reservation lifecycle consistency
- Date: 2027-01-01
- Candidate parent SHA: 27af5c2116c85405c408291bc19d3d921969d881d0f98542ef63e7998ffd1890
- Objective: harden the booking/payment cancellation boundary, including provider callbacks, local simulation, and administrative reservation cancellation.
- Inspected: `app/payment/_lib.ts`, `app/payment/notification/route.ts`, `app/payment/route.ts`, `app/api/admin/reservations/route.ts`, D1 migrations 0001–0003, payment/admin contract tests, and isolated Miniflare integration.
- Findings: provider cancellation/expiry is a payment-attempt terminal state and must not implicitly cancel a reservation; admin cancellation previously could cancel paid/partially-refunded bookings; pending attempts were not automatically closed; late provider updates needed a database-level guard.
- Implementation: add migration 0004; require confirmed booking for new payment rows; reject transition to paid for cancelled bookings; block booking cancellation while paid or partially-refunded funds remain unresolved; atomically close pending attempts on booking cancellation; retain separate provider expiry/cancellation semantics; admin API preflights financial holds and returns HTTP 409 `REFUND_RESOLUTION_REQUIRED`; database triggers own claim/payment cleanup.
- Acceptance: expired provider attempt leaves booking confirmed; cancellation closes pending attempts and prevents late paid updates/new attempts; paid and partial-refund bookings cannot be cancelled; fully refunded bookings can be cancelled; foreign-key check remains clean.
- Validation: exact-SHA CI pending. No local test execution or production D1 execution is claimed.
- Production safety: inspected sole workflow `.github/workflows/ci.yml` (push all branches, pull_request, workflow_dispatch; npm ci + npm run quality:all); inspected package scripts and `wrangler.jsonc` production/staging D1 bindings. No Wrangler, remote D1, migration deployment, preview, production data, secrets, deploy, release, PR, merge, or main-branch operation.
- After: migration, admin route guard, and isolated integration/contract tests implemented; validation pending.
- Roadmap delta: payment/reservation lifecycle integrity IMPLEMENTED / VALIDATION PENDING.
- Next: inspect exact-SHA CI and repair failures without changing acceptance criteria.
### NB-GO-018 — Align admin reservation contract with database-owned claim cleanup
- Date: 2027-01-01
- Parent SHA: ab8d3e621c3dae38ebf8d8f6160eab12787dfffcc21b81d295695972ded7478e
- Trigger: CI Run #63 failed in unit test `reservation bulk cancellation uses an atomic D1 batch with conditional status update and audit records`.
- Root cause: `tests/unit/admin-table-contract.test.mjs` still required an explicit `DELETE FROM booking_night_claims` in the admin route. This expectation became obsolete when migration 0003 introduced `trg_bookings_release_claims_on_cancel`, making claim cleanup database-owned for every confirmed-to-cancelled transition.
- Log evidence: Run #63 job 164477492988; 129/130 tests passed, 1 failed at `tests/unit/admin-table-contract.test.mjs:19` on the stale DELETE assertion. Lint, install, and other tests before this failure completed; later quality-gate stages were not reached.
- Fix: update the contract test to assert that the route does not duplicate claim deletion and that migration 0003 contains the release trigger. Preserve the atomic D1 batch, conditional booking update, and audit assertions.
- Acceptance criteria unchanged: database trigger releases claims; admin cancellation remains atomic and audited; payment/refund lifecycle guards remain enforced.
- Validation: corrected test committed; exact-SHA CI rerun pending. No production D1, Wrangler, preview, or deployment executed.
- Roadmap delta: contract test aligned with schema ownership; lifecycle validation pending.
- Next: inspect the new exact-SHA CI run and repair any further failures without relaxing acceptance criteria.


### NB-GO-019 — Add provider refund ledger and reconciliation totals
- Date: 2027-01-01
- Parent SHA: 0ff9984266999882f1c8769dc397e5ab5f132467c9f92766ccf2a30e1f28d4b6
- Objective: persist provider-authoritative refund totals and idempotent refund-attempt evidence, and expose gross/refunded/net values in the admin payment dashboard.
- Evidence: GitHub inspection of payment helper, notification, admin payment API/dashboard, migrations 0001–0004, D1 harness, tests, package scripts, CI workflow and Wrangler config; Context7 Midtrans Get Status API documentation confirms `refund_amount` and `refunds` fields.
- Findings: existing reconciliation mapped refund states but did not persist refund totals or individual provider refund attempts; admin projection exposed gross amount only. Existing partial-refund rows cannot be assigned a trustworthy historical amount without provider reconciliation.
- Implementation: migration 0005 adds refund totals, reconciliation timestamp, idempotent refund event ledger keyed by SHA-256 of canonical provider event JSON, uniqueness, bounded refund amounts, and monotonic refund-total enforcement. Reconciliation validates provider totals and atomically persists event evidence and payment projection through D1 batch. Existing partially-refunded rows are marked amount-unknown until provider sync; existing full-refund rows are backfilled to gross. Admin API/dashboard expose gross, refunded and net amounts.
- Acceptance: full refund equals gross; partial refund is positive and below gross; replay is idempotent; totals cannot decrease or exceed gross; event amount cannot exceed gross; admin projection exposes gross/refunded/net; isolated D1 integration and exact-SHA CI pass.
- Validation: pending exact-SHA CI; runtime behavior not yet claimed.
- Production safety: only candidate branch source, additive migration, tests and progress documentation. CI push workflow runs quality gate only; no Wrangler, preview or deployment step. No production D1, remote migration, payment/refund mutation, Midtrans refund request, preview, deploy, release, PR, merge or main operation.
- After: implementation committed on candidate branch; validation pending.
- Roadmap delta: refund ledger and provider reconciliation IMPLEMENTED / VALIDATION PENDING.
- Next: inspect exact-SHA CI and repair failures without changing acceptance criteria.


### NB-GO-020 — Bind refund reconciliation update through D1 prepared statement
- Date: 2027-01-01
- Parent SHA: 76aafaaade0d43fac40946ff158af613a0aeca50a9206171a55028d19337d672
- Trigger: exact-SHA CI Run #66 (53116917552), job 164483182556, failed during TypeScript typecheck at `app/payment/_lib.ts:332` because the D1 `prepare()` API accepts SQL only; the update's bind array was mistakenly passed as a second argument.
- Repair: bind the complete ordered parameter list through the prepared statement's `.bind(...values)` method before including it in the atomic D1 batch. Also keep unpaid booking estimates from appearing as collected net revenue in the admin projection.
- Acceptance unchanged: refund event inserts and payment projection update remain one atomic D1 batch; provider totals remain monotonic and bounded; admin gross/refunded/net reporting remains explicit.
- Validation: correction committed; exact-SHA CI pending.
- Production safety: no remote D1, Midtrans refund request, Wrangler, preview, deployment, release, PR, merge, or main-branch operation.
- Next: inspect exact-SHA CI and repair further failures without changing acceptance criteria.

### NB-GO-021 — Match Midtrans refund payload schema and stable event identity
- Date: 2027-01-01
- Parent SHA: d9225d114e4ca1fa09cf2030753f870afb877a882ce22118bc04674370df88c7
- Objective: verify and implement compatibility with actual Legacy Core API Get Status refund payloads, including cumulative totals, per-refund fields, stable IDs, and later bank-confirmation enrichment.
- Evidence: Context7 `/websites/midtrans`, topic Get Status API refund details; official docs at https://docs.midtrans.com/docs/get-status-api-requests and https://docs.midtrans.com/reference/get-transaction-status. Midtrans documents transaction-level cumulative `refund_amount`; `refunds[]` items use `refund_amount` plus `refund_key` and/or provider refund IDs.
- Finding: prior code incorrectly read per-event `amount` and hashed the entire JSON object. Midtrans may later enrich the same refund object with `bank_confirmed_at` and `refund_method`, which changes the payload but not the refund identity.
- Acceptance: parse per-event `refund_amount`; stable key preference `refund_key`, `refund_chargeback_uuid`, `refund_chargeback_id`; enrichment does not change identity; reject duplicate/missing IDs, invalid amounts, cumulative/event sum mismatch and status/total mismatch; stale lower totals do not reduce local totals or advance reconciliation timestamp; focused tests cover documented and malformed payloads.
- Implementation: extracted parser to `app/payment/refunds.ts`; reconciliation uses provider identity for SHA-256 deduplication, verifies per-event sum against cumulative total, and does not mark stale lower snapshots as newly reconciled. Added Node unit tests bundling the actual TypeScript parser through esbuild.
- Validation: implementation committed; exact-SHA CI pending. No live Midtrans sandbox request was sent.
- Production safety: candidate branch only. Inspected `.github/workflows/ci.yml` (push all branches, pull_request, workflow_dispatch; `npm ci` and `npm run quality:all`; no deployment job), package scripts and `wrangler.jsonc` (production and staging D1 bindings). No Wrangler, preview, D1 migration, production access, Midtrans refund call, deployment, release, PR, merge, or main operation.
- After: payload compatibility implementation complete; CI validation pending.
- Roadmap delta: NB-GO-021 IMPLEMENTED / VALIDATION PENDING.
- Next: inspect exact-SHA CI and repair failures without changing acceptance criteria.

### NB-GO-022 — Align refund parser regression assertions with provider error contract
- Date: 2027-01-01
- Parent SHA: 714c366c8a282ef5a4f702f24a217a61e86cf10a1ba4f786de3923d2cd944f90
- Failure evidence: GitHub Actions Run #68 (53117470917), job 164484916379, step Run full source quality gate. Unit suite reported 138 tests, 136 passed and 2 failed.
- Root cause: both failures were test expectations, not implementation defects: one expected the wrong substring from the missing-provider-identity error; the contract test looked for refund-status validation messages in `_lib.ts` after the parser had intentionally been extracted to `app/payment/refunds.ts`.
- Repair: match the actual stable-identity error wording and assert full/partial refund status validation in the extracted parser module.
- Acceptance unchanged: documented Midtrans payload parsing, stable provider identity, idempotent enrichment, cumulative/event amount consistency and monotonic reconciliation.
- Validation: corrected test assertions committed; exact-SHA CI pending.
- Production safety: no production D1, Midtrans request, Wrangler, preview, deployment, release, PR, merge or main operation.
- Next: inspect exact-SHA CI and continue repair only if a new evidence-backed failure appears.


### NB-GO-023 — Audit refund reconciliation ordering and ledger evidence
- Date: 2027-01-01
- Parent SHA: d1f02fe1307f2b9f9de638c5c98932e10df902bec0dabbed8ff00d595f8393c2
- Objective: audit callback trust boundaries, provider status reconciliation, refund event idempotency, monotonic projection updates, and the quality of D1 refund-ledger evidence before sandbox verification.
- Acceptance criteria (unchanged):
  1. Notification callbacks must be signature- and merchant-validated, then reconcile from the provider status endpoint rather than trusting callback status fields.
  2. Refund event identity must remain stable across metadata enrichment; duplicate provider events must not create duplicate ledger rows.
  3. Refund totals must remain bounded by gross amount and must never decrease; stale lower snapshots must not advance the reconciliation timestamp.
  4. Refund events and payment projection must be persisted atomically.
  5. D1 tests must cover database constraints and idempotency; exact-SHA CI must remain the execution evidence for code changes.
- Inspection evidence:
  - `app/payment/notification/route.ts`: verifies the Midtrans signature and merchant ID, checks order existence and gross amount, then calls `syncPaymentWithMidtrans()`; callback status is not used as the payment projection.
  - `app/payment/_lib.ts`: fetches status from the hard-coded Sandbox status host; validates order, merchant (when returned), and gross amount; prepares event inserts and the guarded payment projection in one `d1Batch()`; stale lower refund totals are excluded from both total replacement and `refund_checked_at` advancement.
  - `app/payment/refunds.ts`: uses provider refund identity (`refund_key`, UUID, then chargeback ID), stores a canonical payload snapshot, validates per-event `refund_amount`, cumulative total, duplicate identities, and full/partial status consistency.
  - `db/d1/migrations/0005_payment_refund_ledger.sql`: enforces event-key uniqueness, event amount bounds, and monotonic refund totals.
  - `tests/integration/d1-booking-concurrency.test.mjs`: executes D1 constraints, duplicate insert idempotency, monotonic total, gross bounds, net projection, and foreign-key checks against the isolated D1 harness.
  - `tests/unit/midtrans-refund-payload.test.mjs`: exercises provider payload parsing, stable identity under metadata enrichment, missing/duplicate IDs, invalid amounts, event/cumulative mismatch, and full/partial status consistency.
  - `tests/unit/payment-refund-reconciliation-contract.test.mjs`: source-contract checks for atomic batching, projection fields, migration, and admin presentation.
  - Context7 `/websites/midtrans`, Get Status API refund details: each unique refund attempt is represented as an object in `refunds[]`; cumulative total is `refund_amount`; a refund attempt appearing in Get Status indicates Midtrans/payment provider acknowledgement.
  - GitHub: candidate branch HEAD and inspected files resolve to this parent SHA; `main` remains `a3980e33a0e7ae513c3c0c2d3e404f7ee01808660673a2cf96416b735a15f358`.
- Audit findings:
  - No callback trust-boundary defect was found in the inspected path.
  - No direct defect was established in the monotonic/stale-total SQL guard or atomic D1 batch.
  - Remaining evidence gap: the D1 integration test validates the ledger schema and constraints with direct SQL, but does not execute the production `syncPaymentWithMidtrans()` reconciliation function against controlled provider responses. Therefore provider response ordering, concurrent sync calls, and the interaction between event inserts and guarded projection are not yet demonstrated end-to-end.
  - The parser unit tests and source-contract tests do not close that runtime integration gap.
- Implementation in this step: completed the read-only audit and recorded the findings in this append-only progress entry. No application source, migration, test, workflow, or package file changed.
- Validation:
  - Source and schema review: INSPECTED; not a runtime pass.
  - Context7 provider contract: INSPECTED; official Get Status API semantics reviewed.
  - Exact-SHA CI for this documentation-only commit: NOT RUN at commit creation.
  - Live Midtrans Sandbox reconciliation: NOT RUN; no provider request was sent.
- Production safety: no production D1 access, remote migration, refund request, live payment mutation, Wrangler command, preview, deployment, release, PR, merge, or main-branch operation.
- After: callback/provider trust path and core ledger guards audited; end-to-end reconciliation concurrency/order behavior remains unverified.
- Roadmap delta: refund ledger schema and parser validation remain IMPLEMENTED; production reconciliation integration coverage moves to NEXT / NOT YET IMPLEMENTED.
- Next: add an isolated D1 test harness that invokes the actual production reconciliation function with mocked Midtrans status responses, covering duplicate callbacks, metadata enrichment, concurrent/out-of-order snapshots, partial-to-full progression, and stale lower totals; then validate the exact candidate SHA in GitHub Actions.


### NB-GO-024 — Execute production refund reconciliation against isolated D1
- Date: 2027-01-01
- Parent SHA: fa7dece226ff087629416ff18896dd91b405449adb2519e0707d768966de004b
- Objective: close the NB-GO-023 evidence gap by executing the production reconciliation persistence function against ephemeral Miniflare D1 and controlled Midtrans Get Status payloads.
- Acceptance criteria (fixed before validation):
  1. Production reconciliation code must be the function under test; provider network access must be absent from the test path and responses must be deterministic fixtures.
  2. Duplicate callback/snapshot processing and metadata enrichment must produce one ledger row per stable provider refund identity.
  3. Concurrent partial/full and out-of-order stale snapshots must never decrease cumulative refund amount or regress a full-refund payment state.
  4. A stale lower snapshot must not advance `refund_checked_at`.
  5. Invalid provider event identity must fail before persistence; D1 event rows and payment projection must be updated atomically.
  6. All validation must use ephemeral local D1 and exact-SHA GitHub Actions; no live provider or production database operation.
- Implementation:
  - Extracted the production D1 projection and ledger transaction into `app/payment/reconciliation.ts`; `syncPaymentWithMidtrans()` retains the Sandbox status request and delegates validated response persistence to this shared production function.
  - Extended the Miniflare harness to bundle and load the actual production reconciliation module.
  - Added integration coverage for duplicate and metadata-enriched events, concurrent partial/full snapshots, stale lower snapshots, monotonic totals/status/timestamp, net amount, foreign keys, invalid identity, and rollback when the projection update fails after event insertion.
- Validation:
  - Source changes committed; local execution unavailable in this GitHub connector workflow.
  - Exact-SHA CI: PENDING.
  - Live Midtrans Sandbox: NOT RUN; fixtures only.
  - Production D1 / Wrangler / deploy: NOT TOUCHED.
- Safety: no remote D1, production data, secret, real refund, Wrangler preview/deployment, release, PR, merge, or main-branch operation.
- After: actual production reconciliation function is directly exercised by the isolated D1 integration test; CI execution evidence remains pending.
- Roadmap delta: production reconciliation integration coverage moves from NOT IMPLEMENTED to IMPLEMENTED / CI VALIDATION PENDING.
- Next: inspect exact-SHA Actions, diagnose failures from job logs, and repair without relaxing acceptance criteria.


### NB-GO-025 — Repair reconciliation D1 binding regression from exact-SHA CI
- Date: 2027-01-01
- Candidate parent SHA: 4ab4e79d0c84c9a6437f1f9806afa8526acba1f51984805e3c5339494c10e733
- Failure evidence: GitHub Actions run 53119784804, job 164492248074, step "Run full source quality gate"; ESLint passed (0 errors, 4 existing warnings), Next.js conventions passed (54 source files), then TypeScript failed at `app/payment/_lib.ts(254,35)` with TS2304: Cannot find name 'db'.
- Root cause: extraction moved D1 persistence into `reconciliation.ts`, but the production adapter no longer acquired its request-scoped D1 binding before delegating.
- Repair: restore `const db = await getRequestD1()` immediately before calling the extracted production reconciliation function. No acceptance criterion or test assertion was changed.
- Validation after repair: pending exact-SHA GitHub Actions.
- Safety: no production D1, remote migration, Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Next: inspect exact-SHA CI, including the new Miniflare integration scenarios, and repair only evidence-backed failures.


### NB-GO-026 — Align reconciliation source contract with extracted production module
- Date: 2027-01-01
- Parent SHA: f1fd1a0460ed893d273af8e7882e11bfd190f6a024a37760b5903c97d351329c
- Finding: the reconciliation extraction moved the atomic refund event insert and guarded payment projection from `app/payment/_lib.ts` into `app/payment/reconciliation.ts`, while the existing source-contract test still searched only the old file.
- Change: update the source-contract test to assert the D1 batch, event insert, monotonic refund projection, and stale timestamp guard in the new production module. Acceptance behavior and assertions are unchanged; only the authoritative source path is updated.
- Validation: exact-SHA CI for the previous candidate is still running; this compatibility correction will be validated on its own exact SHA.
- Safety: no production D1, Midtrans request, Wrangler, preview, deployment, release, PR, merge, or main-branch operation.


### NB-GO-027 — Repair unused reconciliation binding in refund contract test
- Date: 2027-01-01
- Parent SHA: 799bf820c8527ae120f6f0f0a9fd8ddefb606df79bd4ea1c0ca7a4912bdd682b
- Failure evidence: GitHub Actions run 53119946175, job 164492737617, exact SHA 799bf820c8527ae120f6f0f0a9fd8ddefb606df79bd4ea1c0ca7a4912bdd682b; step "Run full source quality gate" failed in ESLint with `tests/unit/payment-refund-reconciliation-contract.test.mjs:21:9` — `reconciliation` assigned but never used.
- Root cause: prior source-contract path update added a read of `app/payment/reconciliation.ts` but left four D1 assertions pointing at the former `_lib.ts` location.
- Repair: redirect the four existing atomic-batch, event insert, monotonic amount, and stale timestamp assertions to the already-loaded `reconciliation` source. Assertion coverage and acceptance criteria are preserved.
- Validation: exact-SHA CI for this repair pending.
- Safety: no production D1, remote migration, Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Next: inspect all checks and logs for the exact repair SHA; continue repairing only evidence-backed failures.


### NB-GO-028 — Align payment runtime contract tests with production reconciliation module
- Date: 2027-01-01
- Parent SHA: d2c36fa0efc2ee59c20c93933f3e27342ce4ccb260f72261def4829fb6df268e
- Failure evidence: GitHub Actions run 53120127979, job 164493272189, exact SHA d2c36fa0efc2ee59c20c93933f3e27342ce4ccb260f72261def4829fb6df268e; unit tests reported 138 total with 3 failures (tests 76, 88, and 91).
- Root cause: reconciliation persistence and status-transition guards were extracted from `app/payment/_lib.ts` into `app/payment/reconciliation.ts`, but three legacy source-contract tests continued asserting that SQL and transition logic remained in `_lib.ts`.
- Repair: update the two unit contract files to inspect the extracted production module for SQL update and transition invariants, while retaining request-scoped D1/delegation checks on `_lib.ts`. Runtime behavior and acceptance criteria are unchanged.
- Validation: exact-SHA CI pending.
- Safety: no production D1, remote migration, Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Next: inspect exact-SHA Actions and repair any additional evidence-backed failures.



### NB-GO-029 — Fix reconciliation source scope in payment contract test
- Date: 2027-01-01
- Parent SHA: 3ed941d3cdf162827f297702cff88c8f2444d0182c892fb95fcffa99a9f550f5
- Failure evidence: GitHub Actions run 53120591992, job 164494725993, exact SHA 3ed941d3cdf162827f297702cff88c8f2444d0182c892fb95fcffa99a9f550f5; lint failed in `tests/unit/payment-method-selection.test.mjs` with one unused `reconciliation` binding and seven undefined references (8 ESLint errors total).
- Root cause: the `reconciliation` variable was declared inside a different test callback, so it was out of scope in the payment status synchronization test that asserted the extracted module's transition and SQL guards.
- Repair: declare `reconciliation` from `app/payment/reconciliation.ts` within the test callback that uses it. No assertion, acceptance criterion, or runtime behavior was changed.
- Validation: repair committed as fe2961d9629807ae1dc86d7ce60ce0960dc36bb43e0ce3eedf9d00728152744c; exact-SHA GitHub Actions pending.
- Production safety: no production D1, remote migration, Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Next: inspect the new exact-SHA CI run and logs; continue only for additional evidence-backed failures.


### NB-GO-030 — Place reconciliation fixture in the consuming test scope
- Date: 2027-01-01
- Parent SHA: 7188880bf3fed5eb4a2d337d5281b632223b101d72973bf5025287f4560fd155
- Failure evidence: GitHub Actions Run 53121305956, job 164496983120, exact SHA 7188880bf3fed5eb4a2d337d5281b632223b101d72973bf5025287f4560fd155; ESLint reported `tests/unit/payment-method-selection.test.mjs:26:9` — `reconciliation` assigned but never used.
- Root cause: the previous repair inserted a second declaration into the payment preference test rather than relocating the declaration from that test to the payment status synchronization test. The latter already had a valid declaration; the former had an unused duplicate.
- Repair: remove the unused declaration from the preference test and retain the declaration in the status-sync test that consumes it. No assertions, acceptance criteria, or runtime behavior changed.
- Validation: code repair committed as d8f0fcb8a9492d288aabe31e3a224d89cd3008fc68ecbd6c0a80b450d330e5c5; exact-SHA CI pending.
- Safety: no production D1, remote migration, Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Next: validate exact SHA in GitHub Actions and inspect every failure before further repair.


### NB-GO-031 — Correct escaped reconciliation contract regexes
- Date: 2027-01-01
- Parent SHA: fc12c62a8c0f133c274037ee6b1650b0e18787fc35fde15afefe11adcfa409d3
- Failure evidence: GitHub Actions Run 53121959153, job 164499035318, exact SHA fc12c62a8c0f133c274037ee6b1650b0e18787fc35fde15afefe11adcfa409d3; 136/138 unit tests passed and tests 88 and 91 failed because source-contract regular expressions over-escaped literal SQL placeholders/parentheses and character classes after the reconciliation module extraction.
- Root cause: the test regexes matched literal backslashes rather than SQL '?' placeholders, grouping parentheses, and the intended whitespace character class in app/payment/reconciliation.ts.
- Repair: correct the regex escaping in tests/unit/payment-method-selection.test.mjs while preserving the assertions and their behavioral intent. No application runtime code or acceptance criteria changed.
- CI log summary: ESLint passed with 0 errors and 4 existing warnings; Next.js conventions passed for 54 source files; TypeScript passed; unit tests had 2 assertion failures; D1 integration/build stages did not run because the quality command stopped at the unit-test failure.
- Validation: exact-SHA GitHub Actions for the repair commit pending.
- Production safety: CI workflow inspected; it runs on push to any branch and performs lint/typecheck/tests/research validation/Next build/OpenNext build only. cf:preview is not invoked. No Wrangler command, remote D1, production database, migration, Midtrans request, preview, deployment, release, PR, merge, or main-branch operation.
- Next: inspect the new exact-SHA Actions run and all job steps/logs; continue repairing only evidence-backed failures without relaxing the NB-GO-024 acceptance criteria.


### NB-GO-032 — Separate Midtrans API Server Key from webhook Signature Secret Key
- Date: 2027-01-01
- Parent SHA: fe6fa56581e6ca493fa0edf1bd7deb0f4f061a04b5dc79b650cf796f908836b9
- Audit evidence: Midtrans official Access Keys documentation (https://docs.midtrans.com/docs/access-keys), current as of this audit, states that before 28 October 2026 the notification signature used Server Key; legacy accounts retain the same value for Signature Secret Key until key rotation. After generating a new Server Key or regenerating Signature Secret Key, the values differ: Server Key authenticates API requests and Signature Secret Key verifies webhook signatures. Official webhook formula remains SHA512(order_id + status_code + gross_amount + SignatureSecretKey).
- Repository finding: `app/payment/_lib.ts` exposed only `MIDTRANS_SERVER_KEY`; `app/payment/notification/route.ts` passed that same value to `verifyNotificationSignature()`. There was no independent environment variable for the newly separated signature secret. This would reject valid webhook signatures after a key rotation if the old server key remained in the verifier.
- Acceptance criteria fixed before CI validation:
  1. Midtrans API authentication must continue to use `MIDTRANS_SERVER_KEY`.
  2. Webhook verification must use a dedicated `MIDTRANS_SIGNATURE_SECRET_KEY` when configured.
  3. For legacy configurations where the dedicated value is absent or blank, fallback must preserve the existing shared-key behavior.
  4. Signature validation must retain strict 128-character SHA-512 hex validation and constant-time comparison.
  5. Unit tests must execute the production signature verifier and key resolver with distinct rotated keys, legacy fallback, malformed digests, and invalid field types.
  6. Exact-SHA GitHub Actions is the accepted repository validation evidence; no live Midtrans request, production credential, or production database operation is permitted.
- Implementation: extracted the pure verifier to `app/payment/signature.ts`; added `resolveSignatureSecretKey()`; extended `MidtransConfig`; changed the notification route to verify with `config.signatureSecretKey`; kept Get Status/Snap API authentication on `config.serverKey`; documented the optional environment variable in `.env.example`, README, and Midtrans payment setup guide; added functional tests that bundle and execute the production verifier.
- Validation: exact-SHA CI pending. No live Midtrans request was sent. No credentials were read or added.
- Safety: no production D1, remote migration, live provider request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Summary before/after: before, API and webhook used the same configured key and could not follow key separation; after, API and webhook keys are independently configurable with a backward-compatible fallback.
- Roadmap: Midtrans webhook key-rotation compatibility moves from NOT SUPPORTED to IMPLEMENTED / CI VALIDATION PENDING. Further payment lifecycle audit remains open.
- Next: validate this exact branch SHA in GitHub Actions, inspect every step and full logs, repair only evidence-backed failures, then continue the remaining payment/refund lifecycle audit.


### NB-GO-032 — Validation addendum
- Candidate implementation SHA: 65e7e34463850148386b0e6aed573948c46fb1e8bd8ff125d48fff1a17ff7db5
- Exact-SHA GitHub Actions run 53123068718: SUCCESS; job 164502507360 (`Source quality and Cloudflare build`) completed all steps successfully.
- Validation evidence: ESLint 0 errors / 4 existing warnings; Next.js conventions 55 source files passed; TypeScript passed; 142/142 unit tests passed; 5/5 D1 integration tests passed; static syntax checks passed; research sample validation passed; Next.js build passed; OpenNext Cloudflare build completed and generated `.open-next/worker.js`.
- CI warnings only: 4 existing ESLint warnings (React Context provider modernization, `useContext`, and two unused disable directives), Node deprecations, and GitHub Actions `setup-node@v4` Node.js 20 deprecation warning. No CI errors.
- Exact-SHA validation result: PASS. No live Midtrans, production D1, remote migration, Wrangler preview/deploy, PR, merge, release, or main-branch operation.


### NB-GO-033 — Fail closed on unsupported Midtrans transaction statuses
- Date: 2027-01-01
- Parent SHA: 93111a1816e0cde5e8e5b3e69fe82dac2720ad40a4c55cd47be02b904260f58e
- Objective: prevent unknown or unsupported Midtrans transaction/fraud statuses from being silently interpreted as a normal pending payment.
- Audit finding: app/payment/reconciliation.ts and the exported mapper in app/payment/_lib.ts defaulted every unrecognized transaction status to pending. The capture mapper also treated every fraud status other than accept as pending. This silently normalized chargeback/partial-chargeback and future provider states instead of identifying them as unsupported.
- Acceptance criteria fixed before validation:
  1. Documented statuses settlement, capture, pending, authorize, cancel, expire, deny, failure, refund, and partial_refund retain explicit mappings.
  2. For capture, only fraud accept maps to paid, challenge remains pending, and deny maps to failed; missing or unrecognized fraud values fail closed.
  3. Unsupported transaction statuses, including chargeback states not represented in the local payment-state model, must throw before any D1 persistence.
  4. Integration tests execute the production reconciliation function against ephemeral Miniflare D1 and prove unsupported statuses leave payment state, provider status, timestamps, and refund totals unchanged.
  5. Exact-SHA GitHub Actions is the accepted repository validation evidence; no live Midtrans call or production D1 operation.
- Implementation: aligned both provider-status mappers with explicit transaction/fraud status handling; removed the unsafe fallback-to-pending behavior; added a production-function D1 integration test for chargeback, future status, and unknown capture fraud status.
- Validation: exact-SHA GitHub Actions pending. No local command was executed from ChatGPT.
- Production safety: CI configuration and delegated quality:all scripts inspected. CI runs lint, typecheck, unit tests, isolated Miniflare D1 integration, static/research checks, Next.js build, and OpenNext build. It does not invoke cf:preview; wrangler.jsonc contains a production D1 binding, so no Wrangler command is run. No live provider, production D1, remote migration, preview, deploy, release, PR, merge, or main-branch operation.
- Roadmap delta: provider-status fail-closed behavior IMPLEMENTED / exact-SHA CI VALIDATION PENDING; explicit business handling for chargebacks remains an open follow-up because the current payment-state model has no chargeback state.
- Next: inspect exact-SHA CI and every job step; then decide a separate chargeback lifecycle model without conflating chargeback with refund.


### NB-GO-034 — Midtrans webhook retry recovery and chargeback boundary
- Date: 2027-01-01
- Parent SHA: 2fc4e99ba235794d87314b14b89ec3da2fc208ecd4949ff7f99a5e4fdf4c8173
- Objective: make webhook delivery recoverable when the authoritative Midtrans Get Status lookup is temporarily unavailable, while keeping unsupported chargeback states fail-closed.
- Audit evidence:
  - Midtrans official HTTP Notification documentation says 2xx stops retries, 500 is retried once, and 503 is retried four times; it also directs merchants to use Get Status for authoritative state and delayed/out-of-order notifications.
  - Midtrans Transaction Status Cycle documents chargeback and partial_chargeback as states after settlement; partial_chargeback can progress to chargeback.
  - Current local payment_transactions.status CHECK constraint allows only pending, paid, cancelled, expired, failed, refunded, and partially_refunded. The existing refund event ledger records refund evidence only, so chargebacks cannot safely be coerced into refund amounts or refund states.
- Acceptance criteria fixed before validation:
  1. Network errors/timeouts while calling Get Status, provider HTTP 408/425/429/5xx, and invalid provider JSON are classified as retryable upstream failures.
  2. The webhook route returns HTTP 503 for retryable upstream failures so Midtrans performs its documented retry schedule; non-transient provider errors remain HTTP 500 rather than being falsely acknowledged.
  3. The webhook continues verifying signature, merchant, order, and gross amount, then fetches authoritative Get Status; callback transaction_status is never used as the payment projection source.
  4. Repeated notifications remain safe through authoritative re-fetch plus the existing idempotent D1 refund event key and atomic reconciliation batch.
  5. Both chargeback and partial_chargeback remain rejected before D1 writes; do not introduce a financial state/ledger migration until chargeback amount, event identity, reversal, booking/refund and admin reconciliation semantics are specified.
  6. Unit tests execute the production retry classification helper; D1 integration tests exercise the production reconciliation function for both chargeback statuses; exact-SHA GitHub Actions is the accepted validation evidence.
  7. No live Midtrans request, production D1, remote migration, Wrangler preview/deploy, or deployment.
- Implementation:
  - Added app/payment/notification/retry-policy.ts for explicit transient HTTP classification.
  - MidtransStatusApiError now carries a retryable flag. Network/timeouts and malformed Get Status JSON are surfaced as retryable 503-class failures; provider 408/425/429/5xx are also retryable.
  - Webhook route now responds 503 for retryable Get Status failures, allowing Midtrans retries; other processing failures remain 500 and invalid signature/merchant/amount remain rejected.
  - Extended the isolated D1 integration test to reject partial_chargeback as well as chargeback without ledger mutation; added executable unit tests for retry classification and route contract.
- Validation: exact-SHA GitHub Actions pending. No local execution or live provider request.
- Production safety: no credentials read, live Midtrans request, production D1, remote migration, Wrangler command, preview, deploy, release, PR, merge, or main-branch operation.
- Roadmap delta: transient webhook recovery IMPLEMENTED / CI VALIDATION PENDING; chargeback financial lifecycle remains NOT IMPLEMENTED by design pending explicit ledger and business semantics.
- Next: validate exact SHA and inspect all job steps; then design chargeback event ledger separately from refunds, including amount, idempotency identity, settlement reversal and admin/reservation consequences.


### NB-GO-034 — CI failure repair addendum
- Date: 2027-01-01
- Failure evidence: GitHub Actions Run 53124422137, job 164506753024, exact SHA 9bac89bd4078213b7b358869d2150844ddb8e36aebb3df81de6c47d6cfa8c2aa; `npm run quality:all` stopped in ESLint at `app/payment/_lib.ts:221:9` because `apiHost` was assigned but never used.
- Root cause: the webhook retry change introduced an `apiHost` constant but retained a hard-coded Sandbox URL in the fetch call.
- Repair: changed the Get Status URL to interpolate the existing `apiHost` constant. This removes the lint error and ensures the endpoint host has one source of truth; no provider environment or deployment target was changed.
- Validation: repair commit e89845a60a5df241d86a56ecd2e98a2a1bd1d4b543d82c77d5567621eeb4047f. Exact-SHA GitHub Actions validation is pending; the previous run's remaining test/build stages did not execute because lint failed first.
- Existing warnings: two React modernization warnings and two unused eslint-disable warnings remain non-fatal; Node.js 20 deprecation warning for setup-node@v4 and Node deprecation warnings remain outside this source fix.
- Production safety: CI workflow inspected; its only job runs npm ci and quality:all (lint, typecheck, unit tests, isolated D1 integration, static/research checks, Next build, OpenNext build). It does not invoke cf:preview. Wrangler config names the production D1 as the default binding; no Wrangler command, remote D1, migration, live Midtrans request, preview, deploy, release, PR, merge, or main operation was performed.
- Next: inspect the exact-SHA Actions run and all logs/steps; repair any additional evidence-backed failures without changing acceptance criteria.


### NB-GO-035 — Chargeback lifecycle design decision
- Date: 2027-01-01
- Parent SHA: db0382e835e1cce25f75d7664014ac7323a85503b9a36ff19c0013bfa6516578
- Acceptance criteria fixed before implementation: (1) chargeback is never conflated with refund or pending; (2) unsupported chargeback states cause no payment/refund/booking D1 mutation; (3) no invented amount or event identity; (4) any future ledger is separate, idempotent, monotonic, atomic and tested through production reconciliation code on ephemeral D1; (5) exact-SHA Actions is required for code changes; no live Midtrans or production D1 activity.
- Provider documentation audit: official Transaction Status Cycle documents partial_chargeback progressing to chargeback. Official Get Status docs describe refund_amount and refunds[] details, but the reviewed docs do not specify equivalent chargeback event IDs, chargeback amount fields, event history, reversals, or authoritative retrieval semantics.
- Decision: preserve the existing fail-closed behavior and document the explicit contract required before a chargeback ledger can safely be implemented. Do not reuse payment_refund_events or infer event identity from mutable payloads. No runtime code or database schema changed.
- Design artifact: docs/CHARGEBACK-LIFECYCLE.md (separate chargeback ledger requirements, lifecycle constraints, provider contract gaps, acceptance criteria).
- Validation: design/documentation-only change; exact-SHA CI not required for runtime claims because no runtime or schema code changed. This is not a chargeback ledger implementation and does not establish production chargeback readiness.
- Safety: no production D1, migration, live Midtrans request, Wrangler preview/deploy, release, PR, merge, or main-branch operation.
- Blocking dependency for ledger implementation: obtain the documented or account-confirmed Midtrans chargeback event contract listed in docs/CHARGEBACK-LIFECYCLE.md.


### NB-GO-035 — Chargeback operational preparation addendum
- Date: 2027-01-01
- Parent: ed2ee4e93323c212b64c3d6ce873ad80c27969eed63d71cb9ac7abfbdd05bf20
- Additional official provider evidence: Midtrans Get Transaction Status documents refund fields (including `refund_amount`, `refunds[]`, and refund identifiers within refund objects), but no separate chargeback event history or amount contract in the reviewed response schema. The transaction status reference says `partial_chargeback` may progress to `chargeback` and chargeback applies to card payments. Midtrans describes chargeback as a cardholder dispute and gives a general evidence response window usually within 7 calendar days; the case-specific dashboard/acquirer deadline must take precedence.
- Documentation updates: refined `docs/CHARGEBACK-LIFECYCLE.md` with this API evidence and created `docs/CHARGEBACK-OPERATIONS.md` with manual verification, evidence preservation/submission, deadline tracking, privacy handling, notification-delivery notes, and explicit no-auto-refund/no-auto-cancellation rules.
- Acceptance criteria unchanged: no invented chargeback event identity/amount; no reuse of refund ledger; no financial projection or booking mutation from unsupported chargeback status; future ledger must have provider-confirmed schema and production-code ephemeral-D1 tests.
- Validation: documentation-only changes; no runtime code/schema change and no local command executed. Exact-SHA Actions is inspected separately; documentation review is not runtime validation.
- Safety: no merchant credentials, live Midtrans transaction, production D1, remote migration, Wrangler preview/deploy, PR, merge, release, or main-branch operation.
- Remaining dependency: merchant-specific Midtrans chargeback payload/case contract and an approved internal case-management destination/retention policy.


### NB-GO-035 — Chargeback booking-integrity regression coverage
- Date: 2027-01-01
- Parent implementation commit: ed9bf84f7c3f99d5ccaad6364f49814bc222d2b801badc7b634594ad4c3e88f1
- Change: extended the isolated D1 integration test for actual production `reconcileMidtransPayment()` so both `chargeback` and `partial_chargeback` rejection cases additionally assert the booking remains `confirmed` and all two reserved night claims remain present. Existing assertions already verify payment status, provider status, refund amount, and last_checked_at remain unchanged.
- Acceptance criteria: unsupported chargeback states must not mutate payment/refund projection or reservation/room inventory claims. No chargeback amount or event ID is inferred.
- Validation: exact-SHA GitHub Actions required; pending for the final progress commit. No local test execution.
- Safety: test-only code change; no migration, production D1, live Midtrans call, Wrangler preview/deploy, PR, merge, release, or main-branch operation.


### NB-GO-036 — End-to-end webhook fail-closed regression for chargeback
- Date: 2027-01-01
- Baseline branch: `devtrack/go-by-code`; parent SHA: `c7990ba06085ea578857617aba2a221eaff5345e107f620af8236637289bd1bf`.
- Objective: prove the real Midtrans notification route does not acknowledge an unsupported chargeback state as processed and does not mutate payment, refund, booking, or room-night inventory records.
- Acceptance criteria fixed before implementation: (1) execute the production notification `POST` handler and production `syncPaymentWithMidtrans()` / `reconcileMidtransPayment()` path; (2) use a deterministic signed notification and controlled Get Status fixture, with no provider network call; (3) unsupported `chargeback` returns HTTP 500 (not 2xx) so provider retry semantics remain available; (4) payment status/provider status/refund amount/check timestamp, refund event count, booking status, and room-night claims remain unchanged; (5) all persistence assertions use ephemeral Miniflare D1; (6) exact-SHA GitHub Actions validates the final branch head; (7) no production database, live provider, Wrangler preview/deploy, PR, merge, release, or main-branch operation.
- Implementation scope: extend the isolated D1 harness to bundle the real notification route while stubbing only Next.js response and OpenNext request-context adapters; add one integration regression test; append this Work Log entry.
- Before: the production reconciliation function was tested directly, but notification route response/retry behavior for unsupported chargeback was only source-inspected.
- Validation plan: CI `quality:all` on the exact final SHA; require lint, typecheck, all unit tests, all D1 integration tests, static/research checks, Next.js build, and OpenNext Cloudflare build to pass.
- Validation: pending exact-SHA GitHub Actions; no local command executed.
- After: pending validation.
- Roadmap delta: chargeback webhook boundary moves from source-inspected to integration-tested only after exact-SHA CI passes; chargeback ledger remains blocked on provider-confirmed event contract and approved internal case-storage/retention policy.
- Next: inspect exact-SHA CI steps/logs; repair evidence-backed failures without relaxing criteria.
- Production safety: test-only harness and integration-test changes; no production D1, migration, live Midtrans request, Wrangler command, deployment, PR, merge, release, or main-branch operation.


### NB-GO-037 — End-to-end transient provider retry response
- Date: 2027-01-01
- Baseline: `devtrack/go-by-code`; parent SHA: `53c61ec67ae28813452afe88c2b9a2d943417006e809347275754d97cbea6076`.
- Objective: verify the production notification route maps a transient Midtrans Get Status HTTP 429 response to HTTP 503 and leaves all financial/reservation records unchanged.
- Acceptance criteria fixed before implementation: (1) run actual notification `POST` handler and production status-fetch/error-classification path; (2) signed notification and deterministic mocked HTTP 429 response; (3) response is HTTP 503 with the retry response contract; (4) payment status/provider status/refund amount/check timestamp, refund events, booking status, and room-night claims remain unchanged; (5) ephemeral Miniflare D1 only; (6) exact-SHA GitHub Actions validates final head; (7) no live provider, production database, Wrangler preview/deploy, PR, merge, release, or main operation.
- Implementation: add one production-route integration test using the route bundle introduced in NB-GO-036; no runtime code or schema changes.
- Before: retry classification was covered by unit tests and the route's transient-error branch was inspected, but the production route's HTTP 503 behavior was not exercised end-to-end.
- Validation plan: full CI quality gate including lint, typecheck, unit tests, D1 integration tests, static/research checks, Next.js build, and OpenNext build.
- Validation: pending exact-SHA Actions; no local execution.
- After: pending.
- Roadmap: transient Midtrans rate-limit response moves from source/unit-level coverage to production-route integration coverage only after CI passes.
- Safety: no production D1, live Midtrans request, migration, Wrangler command, deployment, PR, merge, release, or main operation.


### NB-GO-038 — Webhook duplicate delivery idempotency and logging redaction
- Date: 2027-01-01
- Baseline: `devtrack/go-by-code`; parent SHA: `b7b41c91336a2c5baa2d7207f99290d360dc75d8593863f1ff2293eda9758e98`.
- Objective: verify repeated signed Midtrans notifications are financially idempotent and ensure webhook/provider exception details cannot leak through application logs.
- Audit findings:
  - The notification route re-fetches authoritative Get Status for every delivery; existing refund event inserts use a stable provider refund identity and `INSERT OR IGNORE` within the same D1 batch as the payment projection.
  - Duplicate delivery did not yet have a production-route integration test.
  - The webhook route logged raw Error objects. Midtrans Get Status exceptions included raw transport messages and up to 240 characters of provider response body, which could contain identifiers or personal data.
- Acceptance criteria fixed before validation:
  1. Two deliveries of the same valid signed notification must each return the established successful response when the authoritative provider state is valid.
  2. Both deliveries must re-fetch authoritative provider status; repeated processing of the same stable refund event must leave exactly one refund ledger row and the same cumulative refund amount.
  3. Duplicate delivery must not cancel the booking or release reserved night claims.
  4. Retryable provider failures must retain HTTP 503 semantics while logs contain only safe structured metadata (status code and retryable flag), never raw response body, exception message/stack, order ID, signature, or customer PII.
  5. Generic webhook failures must log only a safe error class/name, not the raw exception message or stack.
  6. Production notification route and D1 reconciliation code are exercised with deterministic fixtures and ephemeral Miniflare D1; no live Midtrans call.
  7. Exact-SHA GitHub Actions must pass the complete quality gate; no production D1, migration, Wrangler preview/deploy, PR, merge, release, or main-branch operation.
- Implementation:
  - Removed transport exception detail and provider response body from `MidtransStatusApiError` messages.
  - Replaced raw webhook Error-object logging with structured safe metadata.
  - Added a production-route duplicate-delivery integration test that verifies two provider lookups, two successful responses, one refund ledger event, unchanged refund total, confirmed booking, and retained room-night claims.
  - Strengthened the transient 429 integration test with sentinel PII/provider-body/signature/order-ID log-redaction assertions.
- Validation: pending exact-SHA GitHub Actions. No local commands executed.
- After: pending exact-SHA validation.
- Roadmap delta: webhook duplicate-delivery behavior and sensitive logging move from audit findings to executable regression coverage; completion depends on exact-SHA CI.
- Production safety: no live Midtrans request, credentials read, production D1, remote migration, Wrangler command, preview, deploy, release, PR, merge, or main-branch operation.
- Next: inspect the exact final SHA Actions run, all jobs and steps, and repair any evidence-backed failures without relaxing these criteria.


### NB-GO-038 — Test harness cleanup addendum
- Date: 2027-01-01
- Change: scoped the console-error restoration reference to the transient-webhook logging test that captures it; removed an accidental unused binding from the adjacent chargeback test. This is test-harness hygiene only and does not alter runtime behavior or acceptance criteria.
- Validation: exact final-SHA GitHub Actions remains required; no local test command was executed.
- Safety: no production resource, provider, deployment, or main-branch operation.


### NB-GO-038 — CI contract assertion repair addendum
- Date: 2027-01-01
- Failure evidence: GitHub Actions Run 53133572984, job 164535323631, exact SHA 37511f0cf60bb15f2d10b90769d3689a27ce2569bfd8567289624da573fe1594. The source quality gate stopped in unit tests: 143/144 passed; `notification route returns 503 only for retryable provider failures` still expected the old `catch (error)` source shape after transport details were removed and the handler changed to a parameterless catch.
- Root cause: stale source-contract assertion, not a runtime behavior failure. The new behavior intentionally avoids propagating transport exception messages.
- Repair: updated the assertion to match the parameterless catch and retained the check that a retryable `MidtransStatusApiError(503,...)` is created.
- Acceptance criteria unchanged. Full exact-SHA CI must pass before NB-GO-038 is complete.
- Safety: no live provider, production D1, migration, Wrangler preview/deploy, PR, merge, release, or main-branch operation.


### NB-GO-038 — Exact-SHA validation addendum
- Date: 2027-01-01
- Candidate SHA validated: `fc652723295327db001aa20e14508a09073ab9bbcf70a3dd40f972750189194f`.
- GitHub Actions Run #124: `53133744454`; job `164535887662`; conclusion: SUCCESS; exact commit matched candidate SHA.
- All job steps passed: setup, checkout, Node setup, dependency installation, full source quality gate, post steps, and complete job.
- Evidence:
  - ESLint: 0 errors, 4 warnings.
  - Next.js conventions: 56 source files passed.
  - TypeScript typecheck passed.
  - Unit tests: 144/144 passed.
  - D1 integration tests: 9/9 passed, including duplicate production webhook delivery idempotency and transient 429 logging redaction.
  - Static syntax checks and research sample validation passed.
  - Next.js production build passed; 41 static pages generated.
  - OpenNext Cloudflare build passed; build completed successfully.
- Remaining warnings: 4 existing ESLint warnings (React provider/useContext modernization and two unused eslint-disable directives); Node `punycode` and `url.parse()` deprecations; GitHub Actions setup-node@v4 Node.js 20 runtime deprecation; OpenNext Cloudflare Node.js middleware and Cache Components support warnings. No errors.
- Validation boundary: this is exact-SHA CI and isolated local D1 integration evidence only. It does not establish production runtime behavior or live Midtrans compatibility.
- Acceptance criteria remain unchanged. Final NB-GO-038 completion remains pending a second exact-SHA CI run after this append-only validation record.
- Safety: no live Midtrans request, credentials access, production D1, remote migration, Wrangler preview/deploy, PR, merge, release, or main-branch operation.


### NB-GO-038 — Completion record
- Date: 2027-01-01
- Final verification commit: `85f955ae469fe389fb6cd37547df5c551bbbb92584cb0092fe099ed426d20222`.
- GitHub Actions Run #125: `53134303376`; job `164537601966`; exact-SHA conclusion: SUCCESS.
- All workflow steps passed: setup, checkout, Node setup, dependency installation, full source quality gate, post steps, and complete job.
- Final test evidence:
  - Unit tests: 144/144 passed.
  - Isolated D1 integration: 9/9 passed.
  - ESLint: 0 errors, 4 warnings.
  - Next.js conventions: 56 source files passed.
  - TypeScript passed.
  - Static syntax and research sample validation passed.
  - Next.js production build passed; 41 static pages generated.
  - OpenNext Cloudflare build passed; `OpenNext build complete.`
- Warnings retained for follow-up: two React modernization warnings, two unused eslint-disable directives, Node `punycode` and `url.parse()` deprecations, setup-node@v4 Node.js 20 runtime deprecation, and OpenNext Cloudflare middleware/Cache Components support warnings. No validation errors.
- Acceptance criteria: all NB-GO-038 criteria satisfied by production-route integration tests, deterministic provider fixtures, ephemeral D1, log redaction assertions, and exact-SHA CI.
- Status: **NB-GO-038 COMPLETE**. This confirms CI and isolated integration behavior only; it does not claim production deployment or live Midtrans verification.
- Safety: main branch unchanged; no live Midtrans request, credentials access, production D1, remote migration, Wrangler preview/deploy, PR, merge, or release.
- Next planned work: NB-GO-039 — audit payment notification signature/replay boundaries, payload validation and request-size handling, retaining the same isolated-test and exact-SHA evidence standard.


### Nawasena Runtime Completion Audit — source boundary findings
- Date: 2027-01-01
- Baseline: `5a03ed68d8b2300c6393ecdd6b8954984273c300ab00435e07adfa77966758f5`; audit performed on `devtrack/go-by-code`.
- Scope: source-level review of runtime database boundaries and migration documentation. No production/staging database, Cloudflare account, secrets, or provider credentials were accessed.
- Confirmed D1-backed shared paths: `lib/admin-auth.ts` (session/RBAC), `lib/audit-log.ts`, and `app/api/health/route.ts`. `app/api/reset/route.ts` uses D1 seed reset behind `ENABLE_TEST_RESET=true`.
- Confirmed remaining MySQL-backed API routes:
  1. `app/api/admin/research/route.ts`: admin identity/permission checks use D1, but research dashboard queries use `mysql2/promise` and `lib/db.ts:getPool()`.
  2. `app/api/verify/route.ts`: research verification queries use MySQL pool; this is part of the local V4 research execution boundary and must not be exposed as an enabled hosted Worker route.
- Decision: migrate admin research dashboard reads to request-scoped D1; preserve the V4 research database/engine and enforce a fail-closed local-only boundary for `/api/verify`. Do not remove `mysql2` until all hosted imports are gone and research scripts have a deliberate dependency strategy.
- Artifacts: created `docs/RUNTIME-COMPLETION-AUDIT.md`; updated `docs/D1-RUNTIME-ACCESS-CONTRACT.md` to describe the actual remaining routes and next acceptance criteria.
- Audit criteria: exact route/import identification; classify each route as hosted runtime or local research; preserve admin authorization and research protocol; define D1 parity tests and local-only verification safeguards; no live/production operations.
- Validation: source inspection only. No code behavior change, no local test, no D1 migration execution, no Wrangler command, no deployment. The audit does not establish runtime or staging readiness.
- Commits: audit document `2c379526074c268c92a086d763c772a2370794cba93d9c1e073a7534357795e1`; runtime contract update `c560de58c86fca8d00a65b412a9f3292db1a7bc7f4287287b37fae5ae824e2a7`.
- Roadmap delta: runtime audit moved from proposed to documented; hosted MySQL removal and staging validation remain incomplete.
- Next implementation batch: convert `app/api/admin/research/route.ts` to D1, then isolate `app/api/verify/route.ts` from Worker execution with local V4 compatibility tests.
- Safety: `main` unchanged; no PR, merge, release, production D1, remote migration, live Midtrans request, Wrangler preview/deploy, or Cloudflare resource operation.


### Admin Research API — migrate dashboard queries from MySQL to request-scoped D1
- Date: 2027-01-01
- Baseline before implementation: `528059374ad738386dc01f948b81913d4b30ed601a806db73c3c732bc4a59755`.
- Implementation: `app/api/admin/research/route.ts` now uses `getRequestD1()`, `d1All()`, and `d1First()`; removed `mysql2/promise` and `getPool()` from this route.
- Preserved: login response (401), `research.view` authorization (403), verification response keys, overlap pair semantics, confirmed-booking denominator, consistency calculation, room ordering, reservation ordering, ISO-like timestamp formatting, 200-reservation cap, 100-pair sample cap, and `Cache-Control: no-store`.
- Integration coverage: actual production route is bundled into the Miniflare D1 harness with only Next.js/auth/request-context adapters stubbed. Tests cover unauthenticated and unauthorized access, empty dataset, 3 pairwise overlaps among 3 bookings, non-overlap in another room, cancelled booking exclusion from conflict metrics, response shape, and absence of MySQL imports.
- Quality gate: changed `test:d1:integration` to run every `tests/integration/*.test.mjs` suite so this new test is included in CI.
- Documentation: updated `docs/RUNTIME-COMPLETION-AUDIT.md` and `docs/D1-RUNTIME-ACCESS-CONTRACT.md`.
- Criteria: preserve existing API/auth contract; use request-scoped D1; execute actual route against ephemeral D1; include test in exact-SHA CI; no staging/production operations.
- Validation status at record time: implementation and test source committed; GitHub Actions run #133 for code SHA `aa65c1262413614324bad3dee69de5d4f546f97a55f1b5a0363d5ee320738aca` was queued. Do not mark behavior verified until CI passes on the final exact SHA.
- Remaining: isolate MySQL-backed `app/api/verify/route.ts` from hosted Worker execution while retaining local Research V4 compatibility; verify empty-database D1 migrations; staging validation.
- Safety: no production D1, remote migration, Wrangler preview/deploy, live Midtrans request, PR, merge, release, or `main` change.


### NB-GO-039 — White-box isolation of the MySQL research verifier
- Date: 2027-01-01
- Candidate branch: `devtrack/go-by-code`.
- Parent baseline for this batch: Admin Research D1 migration completed; prior source-quality run #133 succeeded for code SHA `aa65c1262413614324bad3dee69de5d4f546f97a55f1b5a0363d5ee320738aca`.
- White-box audit scope: inspect the actual `app/api/verify/route.ts` handler, V4 launch script, experiment runner callsites, Wrangler environment declarations, and route test harness. The runner starts Next with `--hostname 127.0.0.1`, `NAWASENA_RESEARCH_MODE=true`, and `NAWASENA_ALLOW_REMOTE_RESEARCH=false`; the experiment client itself targets loopback only. The verifier endpoint is not called by the current trial loop, but the local endpoint contract is retained.
- Acceptance criteria fixed before validation:
  1. Requests must fail closed unless `NAWASENA_RESEARCH_MODE=true`.
  2. Requests must fail closed when `NAWASENA_ALLOW_REMOTE_RESEARCH=true`.
  3. Request URL hostname must be exactly `localhost`, `127.0.0.1`, or `[::1]`.
  4. All guard checks must execute before dynamic import of `@/lib/db` and before `getPool()/getConnection()`.
  5. Denied hosted, missing-opt-in, and remote-enabled cases must return 404 and prove zero connection requests.
  6. Explicit loopback mode must preserve the existing accepted denominator, overlap pair count, problem booking count, confirmed count, consistency metrics, sample-pair contract, and release the acquired connection.
  7. Invalid `accepted` parameter must return 400 before requesting a connection.
  8. Tests must bundle and execute the actual production route with only framework/database adapters stubbed; no production or staging database is used.
  9. Exact-SHA GitHub Actions must pass; no criteria may be weakened after test results.
- Implementation:
  - Added explicit local Research V4 opt-in and loopback host checks at the top of `GET`.
  - Deferred `@/lib/db` dynamic import until after the local-only guard and input validation.
  - Kept MySQL database/query logic and response semantics unchanged.
  - Added `tests/integration/mysql-verify-local-boundary.test.mjs` to bundle and exercise the actual route. It asserts no connection access on all denied cases and response parity / connection release on allowed local mode.
  - Confirmed the existing V4 suite launch already binds to loopback and sets the required environment flags; no research protocol or dataset changes were made.
  - Updated `docs/D1-RUNTIME-ACCESS-CONTRACT.md`, `docs/RUNTIME-COMPLETION-AUDIT.md`, and `docs/MYSQL-QUERY-INVENTORY.md`.
- Implementation commits:
  - Route guard and dynamic import: `f47f69ee00dbe2075b08b9c601508dea4f41b5e159d38817668462ba712d6bae`.
  - Actual-route integration tests: `3c24d6a88f12300ec8444a36cd4fa99913d27464f36e2b4e81684b624ecc3c31`.
  - Runtime contract/audit documentation: `b1f3a8a06253095472101ddde4d989d7cd869f5e5e702699ac1d0b3b9d1f29ad`.
  - MySQL inventory correction: `a18d3e34fb3fd57fdd314651bfb7d44b1090450035340134f7df117cddb750cc`.
- Validation status before CI: source inspection confirms guard order and runner flags; actual-route test source is committed but execution remains pending exact-SHA CI. No full V4 experiment was run.
- Validation boundary: this is white-box source and isolated route-test coverage. It does not prove the generated OpenNext Worker artifact omits or cannot load the MySQL adapter; artifact inspection remains a separate acceptance item before claiming the Worker bundle is MySQL-free.
- Safety: no secrets, Cloudflare account, production/staging D1, MySQL live database, Wrangler command, remote migration, preview, deployment, PR, merge, release, or `main` operation.
- Next: verify the exact final branch SHA through GitHub Actions, inspect the resulting build artifacts/source map for any reachable MySQL verifier dependency, then begin clean-database D1 migration validation.


### NB-GO-039 — White-box test lint repair addendum
- Failure evidence: GitHub Actions Run #143 `53136731136`, job `164545184728`, exact candidate SHA `7c2caf40a097aa9ecc15d6b68f0edf1d14d9d8a67766405d2a9209e242445686`. Checkout and dependency installation passed; `npm run quality:all` stopped in ESLint before typecheck/tests/build.
- Root cause: two unused local counters in the newly added integration test; the test already tracks these values through its isolated global adapter instrumentation.
- Repair: removed the unused local declarations only. No acceptance criterion or runtime behavior changed.
- Repair commit: `add8fad282558790e8d9706814049eaf70f948f840b2f9edeb3c9461c6be8970`.
- Next validation: run the complete quality gate on the final post-repair SHA. The failed run is retained as evidence; it is not counted as a test pass.


### NB-GO-040 — Instrumentasi artefak untuk audit white-box OpenNext
- Date: 2027-01-01
- Branch: `devtrack/go-by-code`.
- Verified source build evidence: CI Run #145 (`53136828676`) passed all quality steps for source SHA `1249855d97fca499165ec9da525aa3d0383b6b2b3de71aedcd2de497c3f82f91`. Its logs explicitly report `.open-next/worker.js` saved and OpenNext build complete.
- Evidence gap discovered: Run #145 produced no GitHub Actions artifacts. Therefore the generated Worker bundle could not be retrieved for direct white-box inspection. The build-success log alone is not evidence that the Worker bundle excludes or isolates MySQL code.
- Fixed audit criteria:
  1. Retain the complete generated `.open-next/` output as a short-lived CI artifact after the full quality gate succeeds.
  2. Inspect the Worker entry, server-function bundles, middleware bundles, manifests, and generated chunks from that exact commit.
  3. Search for MySQL package/runtime symbols and the verifier's `lib/db.ts` path, then trace static/dynamic import reachability rather than treating string presence alone as proof of executable reachability.
  4. Confirm the route's guard and dynamic-import boundary in emitted code, including whether the MySQL module is separately emitted or bundled into a reachable chunk.
  5. Preserve the artifact's source SHA and workflow run identity in the audit report.
  6. Do not run Wrangler preview, deploy, or remote operations for this inspection.
- Implementation: CI now uploads the complete `.open-next/` directory as artifact `nawasena-opennext-runtime-${github.sha}`, only after `quality:all` succeeds, with a 7-day retention period and an error if the build output is missing.
- Workflow instrumentation commit: `1ad83692230b5c83151b14a437c80f9d5e3aee15331ce0ddab4be3c2f27121c0`.
- Validation: pending a fresh exact-SHA CI run and artifact retrieval. This is instrumentation only; no runtime application code changed.
- Next: download the artifact from the new CI run and perform source/bundle-level dependency and import-reachability analysis. Then proceed to clean D1 migration validation.

### NB-GO-040 — Addendum: koreksi pengunggahan direktori tersembunyi
- Run #147 (53137190342) pada SHA 4552ca42b6e7a7124617707cdf434139667d2eec10090e77c3aa36a5f5c86347 berhasil melewati quality:all, termasuk Next.js dan OpenNext build. Log OpenNext menyatakan Worker tersimpan di .open-next/worker.js.
- Langkah upload gagal karena .open-next/ adalah direktori tersembunyi dan actions/upload-artifact secara default tidak menyertakan hidden files. Log menyatakan tidak ada file ditemukan. Karena itu tidak ada artifact yang dihasilkan dan audit bundle belum dapat dimulai.
- Perbaikan: set include-hidden-files: true pada langkah upload. Tidak mengubah source aplikasi, acceptance criteria, atau hasil build.
- Perbaikan workflow commit: d32cf5344b096894a269440de1413b78d4ba4247e147a48b29be0450816315cc.
- Validasi perbaikan: menunggu CI baru; artifact harus benar-benar muncul pada API artifacts sebelum dianggap berhasil.
- Catatan white-box: output Next.js mencantumkan /api/verify sebagai static route (○), sementara source handler tetap memuat dynamic import @/lib/db. Klasifikasi route pada build log tidak cukup untuk menyimpulkan handler tidak ada di Worker; harus diverifikasi pada output OpenNext.
- Tidak ada preview, deploy, operasi D1 remote, PR, merge, atau perubahan main.

### NB-GO-040 — Hasil audit white-box artifact OpenNext
- Date: 2027-01-01
- Source SHA yang diaudit: `2f702b50f74032aed12e9b5ccd1763fc247c775761cd329785f65721272c9de4`.
- GitHub Actions Run #149: `53137417346`, conclusion SUCCESS; seluruh quality gate dan OpenNext build selesai pada SHA yang sama.
- Artifact: ID `18401110844`, nama `nawasena-opennext-runtime-2f702b50f74032aed12e9b5ccd1763fc247c775761cd329785f65721272c9de4`, ukuran 6.366.191 byte, SHA-256 `9421e0bdcc499689bc26963fb80c4f88ba9cc37a6592b8f1d00817d5fa73b2b3`. Hasil ekstraksi berisi 1.476 file (sekitar 29 MiB).
- Bukti white-box: manifest server mendaftarkan `/api/verify`; emitted route loader memuat chunk `lib_db`; chunk tersebut memuat dynamic import ke root server chunk; root server chunk memuat implementasi MySQL2 dan factory `createPool` dari `lib/db.ts`. Handler hasil kompilasi tetap mempertahankan pemeriksaan `NAWASENA_RESEARCH_MODE`, penolakan `NAWASENA_ALLOW_REMOTE_RESEARCH=true`, hostname loopback, validasi parameter, baru kemudian dynamic import dan permintaan koneksi. Middleware/proxy juga memiliki kebijakan fail-closed tambahan untuk endpoint tersebut.
- Finding F-06: **MySQL2 masih dibundel di server function Worker dan jalur dynamic import ke adapter tetap ada.** Guard saat ini mencegah request hosted normal mencapai jalur tersebut, tetapi tidak memenuhi target artifact yang bebas dari adapter MySQL. Ini adalah utang batas deployment/kompatibilitas, bukan bukti exploit aktif atau bukti bahwa koneksi MySQL berhasil di Cloudflare.
- Keputusan: jangan klaim Worker bundle MySQL-free; jangan hapus `mysql2` karena masih dipakai harness Research V4 lokal. Langkah berikutnya adalah memisahkan verifier lokal Research V4 dari kompilasi Worker hosted, menjaga kontrak respons dan query lokal, lalu membangun ulang serta mengaudit artifact exact-SHA.
- Batas validasi: inspeksi offline artifact CI; tidak menjalankan Wrangler preview, Worker, Cloudflare account, D1 remote, MySQL live, secret, atau provider.
- Dokumen diperbarui: `docs/RUNTIME-COMPLETION-AUDIT.md` dan `docs/D1-RUNTIME-ACCESS-CONTRACT.md`.
- Tidak ada perubahan acceptance criteria, PR, merge, deploy, remote migration, atau perubahan `main`.


### NB-GO-041 — Reconcile code-level audit documentation (F-007)
- Date: 2027-01-02 (Asia/Jakarta). Branch: `devtrack/go-by-code`. Audited source SHA: `a3e477a138e1507207733e13fa53b8a3a7d33d087f67d57031fb0455c06f7b0a`.
- Before: earlier sections record baseline TODOs, guarded-but-bundled MySQL, and incomplete D1 migration. These are historical evidence, not current status. No historical entry is edited or removed.
- Source evidence: Batch 06 exact patch (+155/-18, nine files) enforced a 365-night maximum at parser/helper/D1 layers and a fixed-size bound JSON parameter list while retaining atomic room-night claims.
- CI: [run #166](https://github.com/WildaniDanialNafis/nawasena/actions/runs/53202834281), job 164753672719, SUCCESS on audited SHA; 149/149 unit and 25/25 integration, no failed/skipped. ESLint 0 errors and 4 warnings. OpenNext build and hosted MySQL boundary passed; artifact 18427246759 digest `bf634b9132bab450d09275f0f76948bc1d77a05f27e413c80f42f9c859133838` independently matched.
- After: [AUDIT_STATUS.md](AUDIT_STATUS.md) is the current bounded audit summary with the seven unchanged acceptance gates, F-001–F-006 verified, and F-007 pending exact documentation candidate approval/CI. README, runtime contract, migration plans and legacy setup now distinguish D1 hosted runtime from isolated MySQL research and historical plans.
- Roadmap: 7/7 technical gates passed on the audited source SHA; overall Code-Level GO remains NO-GO pending F-007 and verification of all gates on its final SHA. Release remains NO-GO; live/staging/production, full research trials and provider evidence are outside the code-only audit.
- Next: exact diff approval, candidate CI/artifact verification and final gate review. Do not create an additional commit merely to record CI. No deployment, production/staging operation, remote database, credentials, Linear, Slack, merge or main change.

### T02A — Thesis research standard proposal
- Date: 2027-01-02 (Asia/Jakarta). Branch: `devtrack/go-by-code`. Parent/baseline: `267142f7d7f0ae97420df22b8bd8f0756b08e404aeba2fe7a7c0298a4d58e827`.
- Before: T01 alignment audit identified 8 P1 and 3 P2 research findings; historic Code-Level GO is distinct from Thesis GO.
- Standard: [T02-THESIS-RESEARCH-STANDARD.md](docs/progress/T02-THESIS-RESEARCH-STANDARD.md) sets 2023--2026/2027 journal selection, literature evidence, method model, data calibration rules, oracle, experiment controls, additional gates and narrow implementation backlog. T02B/T02C remain pending supervisor review; no experimental result is asserted.
- Validation: documentation only; candidate CI Not Run at preparation, no new tests or experiment executed. Existing seven Code-Level GO criteria and regression tests unchanged; no results from prior SHA counted for candidate.
- Next: literature full-text synthesis, research gap and method approval, then exact diff of versioned protocol, references and source changes by batch. No remote DB, production, secrets, merge main, deploy, Linear or Slack.

### T02B — Literature-to-method alignment proposal
- Date: 2027-01-02 (Asia/Jakarta). Branch: `devtrack/go-by-code`. Parent: `3fbe0b2b57ef37aac137dee3f49331fcf555c875739ca9a3806321e31e61af3b`.
- [T02B-LITERATURE-METHOD-ALIGNMENT.md](docs/progress/T02B-LITERATURE-METHOD-ALIGNMENT.md) supplements T02A with recent journal evidence, scope limits, RQ/hypotheses, experimental-unit design and independent oracle; no claim of empirical results or universal novelty.
- T02C: review model and method with supervisor; then version protocol, bibliography and fingerprints consistently. Existing Code-Level GO and V4 execution/tests remain unchanged. Thesis gates not raised to PASS by documentation. No remote DB, production, secrets, merge main, deploy, Linear or Slack.

### T02C — Online interval admission and locking contract proposal
- Date: 2027-01-02 (Asia/Jakarta). Branch: `devtrack/go-by-code`. Parent: `594da7590e392ccf251fbe962c0cee0003301e5ad033ff9c8661a7601eb78f22`.
- Before: T02B literature alignment; overlap predicate/fixture sequence and D1 atomics are not proof of native MySQL locking or all-writer claim completeness.
- [T02C-INTERVAL-LOCKING-CONTRACT.md](docs/progress/T02C-INTERVAL-LOCKING-CONTRACT.md) proposes online non-preemptive admission (not optimum offline), conditional invariant proofs for MySQL/D1, source-line findings, current-read and writer assumptions, and independent admission/rollback/concurrency test matrix.
- Validation: proposed documentation only, no executed new tests or experimental results; existing V4 and seven Code-Level GO criteria unchanged. TG-01 remains Open pending supervisor review and tests. T03A/T03B exact diffs and local execution require appropriate approval. No remote DB, production, secrets, deploy, merge main, Linear or Slack.

### T03A — Native MySQL booking locking and current-read regression proposal
- Date: 2027-01-02 (Asia/Jakarta). Branch: `devtrack/go-by-code`. Parent: `725abaf4460cf991ffa2875302a2884e4df6e4c7e3a1c72b96196e55eb72d596`.
- Before: research/v4/local-api.mjs:46--67 locked a room but read conflicts using a nonlocking SELECT; fixture adapter verified sequence, not native wait. Research V4 runner recorded its own pool isolation, not the booking API session.
- Proposal: set and verify READ COMMITTED and autocommit for all S0/S1/S2 booking sessions; S2 uses current locking read after the room lock; preserve S0 direct insert and S1 separated check plus 50ms default delay. Capture booking session isolation separately from runner pool via health/manifest. Reject an incompatible session without writes and abort ambiguous transaction failures.
- Native regression: existing source quality gate remains unchanged; CI adds mandatory disposable MySQL 8.4 container step, using real core schema with only isolated DB-name substitution. Local daemon socket, loopback random port, generated disposable accounts, server UUID/empty InnoDB table verification, no .env or shared DB, cleanup by created container ID. Record actual image digest and server version; mutable 8.4 tag is not a frozen final research environment. Test dispatch is in-process with real mysql2/InnoDB, not an HTTP load benchmark.
- Validation plan: 1/10/50/100/200 hotspot exactly one committed matching row, occupied rejection, adjacent/different room, cancellation and durations, independent pairwise oracle, observed performance_schema.data_lock_waits edge on rooms PRIMARY until holder commit/rollback, S0/S1 positive controls (10 requests; deterministic S1 test barrier, not a change to actual 50ms treatment). Preserve all existing regressions and add failure paths. No native results at patch preparation.
- Source: T02C proof; MySQL 8.4 Reference Manual transaction isolation, locking reads and Performance Schema lock-wait tables (technical not journal): https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html ; https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html ; https://dev.mysql.com/doc/refman/8.4/en/performance-schema-data-lock-waits-table.html. Recent journal alignment remains T02B; observed InnoDB waits and independent oracle are the evidence, not inferred from journal.
- Next: exact approval and CI on new SHA. TG-02 remains open pending native evidence and wider writer audit; no full experiment. T03B D1 completeness and T05 versioned protocol/validator remain separate, historical snapshots immutable. No production, secrets, remote DB, remote migration, deployment, main merge, Linear or Slack.

### T03B1 — Complete room-night claims for deterministic D1 reset writer (proposal)
- Parent: `a6d75377cb89c64a66303240d03bd0ba373476b18e80c7680808cd78403187d0`; branch devtrack/go-by-code. Scope: lib/d1-seed.ts and new local D1 integration regression, plus this append-only proposal.
- Before: lib/d1-seed.ts:23--24 deletes claims and bookings, then lines 37--43 insert every fixture without rebuilding claims. A direct helper call can therefore admit an overlap with a seeded confirmed booking despite the API's precheck. Static finding, not a newly executed reproduction.
- Proposed: build full room-night claims using canonical half-open bookingStayDates for confirmed fixtures only; explicit fixture booking IDs, one JSON bind, all reset writes in the existing atomic D1 batch. Preserve 50 bookings (35 confirmed, 15 cancelled), deterministic IDs, existing reset gate and all regressions. Cancelled fixture intervals remain unclaimed.
- Passing evidence: actual ephemeral Miniflare D1 seed helper, exact independent ordinal-date oracle for every confirmed row, unique room/day keys, zero cancelled claims, direct helper conflict + unchanged state, reset reproducibility, injected final claim failure rolls back earlier deletes and inserts including payment, zero FK violations. No remote testing or migration. Proposed tests not executed yet.
- T03B1 is only the reset-writer fix. TG-03 remains open: T03B2 must isolate S0/S1 in MySQL Research V4 without silently changing the legacy functional/UX contracts; T03B3 must enforce all confirmed-row claim completeness at schema level with additive migration and historical local reconciliation. No claim of full D1 invariant from this sub-batch. Code-level CI and native MySQL regressions remain mandatory; no deploy, production, secrets, remote DB, main merge, Linear or Slack.

### Thesis Batch T03B2 — isolate experimental controls from hosted D1 booking

- Candidate scope: refuse S0/S1 in the application booking endpoint in every NODE_ENV before database acquisition; retain S2/default, validation, half-open interval and atomic room-night claims. The UI no longer offers unsafe controls or describes D1 claims as InnoDB locking.
- Preserve S0/S1 as intentional positive controls only in the isolated MySQL Research V4 API. Move existing functional interval assertions to the D1 integration harness and verification/overlap controls to the native InnoDB suite, including 20 concurrent requests and the overlap-versus-integrity distinction. The historical mixed-database load runner fails closed before output or database operations; use the Research V4 pilot/thesis runner instead. Historic results/fingerprints are not rewritten.
- Acceptance: existing seven Code-Level GO gates and native MySQL checks must pass on the candidate SHA. New D1 route tests prove rejected modes cannot write, exact claims and zero overlap for admitted bookings, and one winner among 20 concurrent distinct users. No live/remote database, deployment or additional thesis-performance claim is authorized. Native tests are method verification, not the final experimental dataset.

### Thesis Batch T03B3 — schema-enforced D1 room-night completeness (proposal)
- Parent: dfe89ecebdb2ad6460cd859140cee9d3287f33d4451475b478cc996cc12dd84a. Existing 0003 validates individual claims but does not ensure every confirmed booking has all occupied nights; direct writes can bypass the helper.
- Additive 0008 preflights historical overlap, dates and claim association, fills missing nights only, verifies counts, and adds trigger-backed atomic creation plus protections against direct claim removal or booking replacement. Existing 0001–0007 and cancelled/paid lifecycle semantics remain unchanged. The helper/reset retain exact-match claim insertion for compatibility with the earlier schema; do not ignore conflicts belonging to another booking. Database migration and application deployment must be separately approved and coordinated; the old application may reject inserts after 0008 until the compatible code is deployed. The workflow input description now requires schema through 0008.
- Evidence plan: existing same-SHA seven GO gates plus native MySQL and all prior regressions. New local D1 direct-writer N=20, OR IGNORE/REPLACE rejection, complete independent ordinal oracle, mutation protection, cancellation/cascade, partial historical backfill + reapplication, atomic failure on legacy overlap. The dashboard corruption test still runs its deliberately corrupt fixture explicitly against schema 0007; ordinary integration harness uses 0008. No remote data is inspected or repaired. No deployment, production, secrets, Linear, Slack or main merge.
- SQLite official CREATE TRIGGER and foreign key documentation consulted via Context7: outer conflict policy can override trigger DML conflict clauses, explicit RAISE(ABORT) terminates statement, recursive CTE may be inside subselect, cascade follows parent mutation. Technical documentation, not a recent journal or final experimental result.

### Thesis Batch T04A — synthetic dataset evidence contract (proposal)
- Parent: fdc81cfc6b32357dcb3b164683c31639c6f6d5bd0a42ad31f5cf4f422c14d1fb. T03B3 verified separately through CI #183. T04A addresses validator false-pass risk: missing checksum keys, manifest metadata drift, CSV content differing from JSON, and forged consistent data/hash sets.
- Retain prior structural and overlap checks; require the five exact names, SHA-256 format and values, metadata equality, CSV field equality, deterministic generator replay, and a positive 32-bit seed/integer factor contract. Add negative fixture tests in temporary local directories, never rewrite checked-in or historical datasets. Document synthetic assumptions and supervisor calibration decision; no empirical calibration performed.
- Passing evidence: sample validation unchanged, generated fixture passes, missing/extra checksum keys, metadata drift, rehashed CSV manipulation, rehashed JSON/CSV fabrication and seed aliasing reject; exact seven Code-Level GO gates and native tests on candidate SHA. TG-04 remains open pending supervisor approval of synthetic-only scope or aggregate calibration; T05 independent experiment engine/validator and evidence provenance remain separate. No deployment, production, secrets, remote database or migrations, main merge, Linear or Slack.

### T05A — request-level evidence reconciliation

Parent: 231bfbc4d435e1bbcf42bc02b5d2d062b74abf0f39c277c195f8cb218269a7ed. The V4 validator previously reconciled row counts and accepted flags, but did not replay each request, link all factor metadata, or recompute latency summaries. Add deterministic request evidence validation without changing S0/S1/S2 acceptance rules. New synthetic unit fixtures test tampering only; they are not experiment observations. Independent persisted-state evidence and elapsed burst duration remain separate follow-up work. TG-04 calibration decision remains open. No remote database or deployment.

### T05B — persisted-state evidence and burst duration

Parent: cc68d340aa88101c116e008b5126eae42a40bcd9c0e46ac0d85efedf361d9171. Record a compressed per-trial before/after booking snapshot from the isolated native MySQL experiment and exact measured burst duration. Reconcile baseline, accepted bookings, unexpected persisted rows, interval overlap pairs, conflicted IDs, consistency and throughput independently; retain existing S0/S1/S2 and raw-request checks. Bind the archive into run/analysis manifests. Correct repeated CSV headers in per-trial appends; the parser stays strict. New evidence format 1 requires a fresh run; historical artifacts remain immutable. No pilot or thesis measurements claimed, no remote D1 changes or deployment.

### T06A — controlled pilot execution in isolated CI

Parent: 2b32ee84250a24ac420acdf9828c225a764e0d953e0ce30097594b2ce4b148f2. Add a push-only research pilot job after the existing source-quality gate, using a disposable loopback MySQL 8.4 container, out-of-band pinned public key, UUID guard, least-privilege DML, fixed synthetic seed/date, existing local server and V4 pipeline. Pilot acceptance is 24 trials, 720 requests, all previous validation and evidence checks (including S0/S1/S2 controls and separate analysis manifest). Preserve evidence even if the pilot fails; no observations claimed before execution. Exclude app logs from artifact. No remote database, staging workflow dispatch or deployment; retain the seven code-level criteria. Final thesis dataset calibration and measurements remain open.

### T06A1 — deterministic disposable pilot account bootstrap

Parent: 16f00dfbdee5634a8aa3f429188d63275546030ace78f97a8b3a54fd9995e833. CI #187 (run 53307520433) source quality passed 211/211; controlled research pilot failed before data generation at the REVOKE statement with MySQL error 1141, no such grant. Artifact 18470365060 contains image-digest metadata only. The exact cause of the missing grant cannot be determined from the log alone. Replace implicit Docker account initialization and revocation with explicit local account creation, exact base-table DML grants and fail-closed privilege readback. No changes to pilot factors, evidence acceptance, CI gates or deployment boundaries; new CI evidence pending approval.

### Thesis Batch T06B1 — isolated desktop thesis launcher (proposal)

Parent: 7e0e7e511c52c3ed6364de2c1628ff31ab5fd309aa8fc694589b124cdf9eeadb. CI #188 pilot succeeded (24 trial/720 request); this is not a final thesis result. Owner chose deterministic synthetic dataset; supervisor method/data approval and separate exact final-run approval remain prerequisites. Existing desktop suite uses .env and a host MySQL account; restrict it to historical pilot and route research:thesis to a separate local-only disposable runner. CI pilot launcher, workflow, all existing tests, hosted D1 runtime, and seven technical gates unchanged. New launcher requires explicit invocation, expected SHA, pinned official MySQL 8.4 digest already available locally, non-secret approval reference (not proof of approval), fresh checkout without dotenv, non-root local user, Docker server >=28 local socket, fresh loopback container, out-of-band public key/UUID, 19 InnoDB tables and exact 76 DML grants. Freeze the pilot seed 20261019, base date 2026-10-19, pool 20, S1 delay 50ms and request timeout 30s as proposed final parameters; actual image digest, hardware, methodology and launch approval not yet known. Runner and validator require checksum-bound thesis-launch.json, database identity, source and config consistency for final thesis only; unchanged 1,350 trial/97,470 request strict profile, oracle and analysis pipeline. Add fail-closed regression fixtures and syntax gates. Do not run the final experiment automatically; new candidate CI and pilot must pass first. T06B2 versioned protocol/literature review and supervisor sign-off remain necessary. No remote database, deployment, secrets, production, main merge, Linear or Slack.
