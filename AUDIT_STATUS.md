# Nawasena — Code-Level Audit Status

Date: 2027-01-02 (Asia/Jakarta). Repository: `WildaniDanialNafis/nawasena`; branch: `devtrack/go-by-code`.

## Status and audited identity

**Technical gates: 7/7 Passed on the audited source SHA. Overall decision: NO-GO pending F-007 acceptance and exact-SHA validation of the documentation candidate.** This record is a bounded white-box/code-level assessment, not a security certification, deployment decision, or evidence about main.

- Audited source SHA: `a3e477a138e1507207733e13fa53b8a3a7d33d087f67d57031fb0455c06f7b0a` (Batch 06).
- Parent: `88503fbdffa0e2a99ce084b0a0f8590f4c86b857ed9c315d21c35b62857ed235`.
- Approved Batch 06 patch SHA-256: `cc4fa1fa21e3187ddb52e7dde46cbea6bdd682c3bcea942bad0a647c4595ca5c`; 9 files, +155/-18, 365-night boundary approved.
- [Actions run #166](https://github.com/WildaniDanialNafis/nawasena/actions/runs/53202834281), push event, `.github/workflows/ci.yml`, job [164753672719](https://github.com/WildaniDanialNafis/nawasena/actions/runs/53202834281/job/164753672719): all steps SUCCESS.
- The prospective docs-only F-007 commit has no execution evidence at the time of this record. Do not carry forward a parent run as proof on a new SHA. Verify HEAD, exact diff, CI run/job and artifact on that SHA, then assess all seven gates together. Do not create a further commit merely to record CI results.

## Acceptance gates (unchanged)

| Gate | Status on audited source SHA | Evidence |
|---|---|---|
| 1. All CI jobs green, including `quality:all` | Passed | Run #166 job 164753672719; all steps succeeded, 149/149 unit and 25/25 integration tests, 0 failed/skipped |
| 2. Hosted runtime no MySQL dependency | Passed | CI Worker boundary scanner; independent artifact inspection below |
| 3. Hosted auth, session, RBAC, booking, availability, Midtrans, audit, feedback and invoice on D1 | Passed | Request-scoped `lib/d1-context.ts:10–12`; D1 source-contract suites, actual route/helper isolated tests and Worker artifact; this is not live coverage of every route |
| 4. Empty local D1 migration | Passed | Integration #16, migrations 0001–0007, migration ledger, FK/constraint checks and reapplication of 0006/0007 |
| 5. Local D1 integration | Passed | 25/25 integration including actual booking, admin, and payment code with isolated DB/framework/provider adapters |
| 6. Concurrent same-room/date booking exactly one winner | Passed | Integration #6; `tests/integration/d1-booking-concurrency.test.mjs:6–25` asserts 1 fulfilled, 19 rejected |
| 7. OpenNext Cloudflare build | Passed | CI full quality step, OpenNext build complete, verified post-build artifact |

Lint: Passed with 0 errors and 4 warnings; tooling deprecations remain. Typecheck, Next.js build and research sample validation passed. Real provider requests, remote migration and full research experiment are not part of this evidence.

## Finding reconciliation

The IDs below are the current seven-item remediation backlog; older F-01/F-06 labels in the historical runtime report are separate. CLOSED means the agreed finding is addressed and the relevant regression evidence passed on the audited SHA; it does not imply all possible defects are excluded.

| ID | Status | Source/test evidence (on audited SHA) | Resolution |
|---|---|---|---|
| F-001 | CLOSED / VERIFIED | `db/d1/migrations/0006_reconcile_booking_claims_ledger.sql:1–5`, `tests/integration/d1-migrations-clean-install.test.mjs:7–32`; integration #16 | Reconciled ledger and verified clean installation/reapplication. |
| F-002 | CLOSED / VERIFIED | `tests/integration/d1-admin-dashboard.test.mjs:5`; integration #2 | Overview/users D1 migration preserves authorization and dashboard contract. |
| F-003 | CLOSED / VERIFIED | `app/api/verify/route.ts:1–7`, `scripts/check-worker-no-mysql.mjs:11–73`; scanner + artifact below | Hosted verifier fails closed; local MySQL adapter and package are not emitted into Worker runtime. |
| F-004 | CLOSED / VERIFIED | `research/v4/local-server.mjs:7–27`, `tests/integration/mysql-verify-local-boundary.test.mjs:56,110,155,181`, `tests/integration/research-local-api.test.mjs:141–160`; research tests in CI | Isolated database identity, request boundary, strategy ordering and response contract; synthetic sample validator passed. |
| F-005 | CLOSED / VERIFIED | `tests/integration/d1-admin-access-atomic.test.mjs:6`, `tests/integration/d1-admin-roles-atomic.test.mjs:5`, `tests/integration/d1-admin-last-super-admin.test.mjs:50–125`; integrations #1, #3, #5 | Atomic account/role/audit mutations and last-active-super-admin guard preserved under races. |
| F-006 (P1) | CLOSED / VERIFIED | `lib/booking-validation.ts:1–7,67–69`, `lib/d1-booking.ts:18–58`, `db/d1/migrations/0007_limit_booking_duration.sql:1–19`, `tests/integration/d1-booking-duration.test.mjs:5–77`; integrations #15, #16, #25 | Maximum 365 nights; 17/365 accepted, 366 rejected before DB; six fixed SQL binds via JSON, rollback on overlap, D1 insert/update guard and research parity. |
| F-007 | OPEN — documentation candidate | Historical drift: previous `README.md:3,7–16`; `docs/D1-RUNTIME-ACCESS-CONTRACT.md:3,30–41`; `docs/progress/D1-MODULE-MIGRATION-PLAN.md:3–6`; `docs/RUNTIME-COMPLETION-AUDIT.md:58–60` (all before documentation candidate) | Reconcile hosted vs research/legacy paths, distinguish current and historical status, retain append-only evidence and verify candidate SHA before closure. |

## Artifact provenance and independent inspection

- Artifact ID `18427246759` in run `53202834281`, name `nawasena-opennext-runtime-a3e477a138e1507207733e13fa53b8a3a7d33d087f67d57031fb0455c06f7b0a`.
- ZIP size 5,608,123 bytes; SHA-256 `bf634b9132bab450d09275f0f76948bc1d77a05f27e413c80f42f9c859133838` matches GitHub metadata; ZIP CRC checks passed.
- 1,474 files, including 1,310 JavaScript executable files, 68 package manifests, 2 dependency traces.
- Independent scan: no unexpected MySQL markers or marked runtime paths, no local research server/verifier/identity modules. Five exact Next.js optimization metadata spans match the existing scanner fingerprints. Two additional JSON markers are in `middleware/.next/required-server-files.json` and `server-functions/default/.next/required-server-files.json` (configuration metadata, not executable MySQL).
- Keep the fail-closed scanner and exact byte-level metadata exceptions unchanged. Any changed marker/metadata on a future SHA requires re-audit. Archive retention is seven days; digest and identity record are not a substitute for a missing future artifact.

## Scope and remaining checks

| Area | Status |
|---|---|
| Source architecture, D1 constraints, regression and build evidence for agreed backlog | Verified on audited source SHA |
| Full deployment config/resource identity, remote DB migration/data reconciliation, staging Worker smoke and concurrency | Not Run |
| Real Midtrans sandbox/production webhook flows, availability and backup/restore | Not Run |
| Actual MySQL research experiment trials and empirical analysis | Not Run; synthetic sample and isolated fixture tests only |
| Exhaustive security assessment and live exploitation | Not Run |
| Final code-level decision on post-documentation HEAD | Not Run |

Do not use CI success as deployment authorization. No main/PR merge, deploy, staging/production database access, secrets, live provider calls, Linear or Slack were used for this verification. Existing warnings and legacy launchers are documented limitations; the launchers are not the D1 setup path. Any newly verified blocking finding must be addressed before GO. Release remains NO-GO until separately authorized and independently verified.

## Next step

Review exact F-007 documentation diff; after approval verify its parent and full file set, commit only on the working branch, inspect CI on that exact new SHA, download and validate the new artifact, reconcile F-007 and all seven gates. Report the final evidence without an extra CI-only documentation commit.
