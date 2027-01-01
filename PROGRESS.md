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
| D1 migration | Runtime still uses mysql2 | Module migration plan documented; source unchanged |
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
| Auth, booking, Midtrans, audit, feedback and invoice migrated | NOT RUN | No source migration in this commit |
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
4. Migrate Midtrans payment and invoice.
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
