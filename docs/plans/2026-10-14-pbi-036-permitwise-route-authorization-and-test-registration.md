<!--
FILE: docs/plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md
PURPOSE: TDD execution plan closing the two P0 PermitWise defects found by the repository-verified documentation audit — an unauthenticated statutory endpoint and two test suites that no wired command executes.
LAST-VERIFIED: 2026-10-15
AUTHORITY: High (Implementation Plan — APPROVED; PBI-036 scoped implementation verified in worktree)
CHANGE NOTES:
  - 2026-10-15 (SPEC-UPDATE-023): owner-approved synchronization and explicit implementation handover; PBI-036 resumed alone, inherited PBI-037 changes preserved; suite execution replaces fixed-count acceptance. Current evidence and blockers in §8.
  - 2026-10-15: Reconciled and approved for execution via Socratic interview. Resolved decisions: (D1) Authenticated principal only via requireAuth(); (D2) Keep suites in scripts/ and wire into package.json and ci.yml via tsx --test; (D3) Retain ADR-0017 as Proposed with requireAuth() middleware clarification; (D4) Promoted PBI-036 and PBI-037 to NOW READY in Document 15.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): authored from static evidence at HEAD 5eab8fc.
-->

# Implementation Plan — `PBI-036` + `PBI-037`: PermitWise Route Authorization & Test Registration

> **For Autonomous Coding Agents:** this plan is **approved for execution**. Its original NOW READY approval is retained below; the current queue and §8 resume ledger own present status. Work one PBI at a time through Red → Green → Refactor, and never report a count from a command you did not run (`AGENTS.md` §18.6).

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION` |
| **Queue Items** | `15-NEXT-WORK-QUEUE.md` §1.E: PBI-036 completed after explicit handover and final gates; PBI-037 inherited completion record |
| **Backlog Items** | `05-PRODUCT-BACKLOG.md` `PBI-036` (Security, `P0`), `PBI-037` (Enabler, `P0`) |
| **Parent Specifications** | [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) |
| **Technical Enablers** | [`ENAB-023`](../planning/06-TECHNICAL-ENABLER-BACKLOG.md) (route authorization parity), [`ENAB-024`](../planning/06-TECHNICAL-ENABLER-BACKLOG.md) (test executability); extends `ENAB-001`, `ENAB-008` |
| **Governing ADRs** | [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) — Status: Proposed (Gate 2 pending, errata: backend uses `requireAuth()`); [`ADR-0020`](../decisions/ADR-0020-multi-tenant-intelligence-isolation.md) — Proposed |
| **Risk Rows** | `RISK-011` (CRITICAL), `RISK-012` (HIGH); platform-side canonical: `R-SEC-09`, `R-SEC-10`, `SEC-010`, `SEC-011` in `docs/audits/ARCHITECTURE_RISKS.md` |
| **Evidence Dossier** | [`docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md`](../audits/PERMITWISE_EVIDENCE_DOSSIER.md) `PW-01`, `PW-02`, `PW-09` |
| **Test Runner** | `node:test` + `node:assert/strict`, executed through `npx tsx --test`. |
| **Route Layer Mandate** | Routes stay in `server.ts`; handlers stay in `src/services/permitwise/*`. Dev runs `tsx server.ts`, prod bundles `dist/server.cjs` (`AGENTS.md` §12). |
| **Authorization Status** | `APPROVED` — Explicitly authorized by repository owner on 2026-10-15. |

## 1. Goal & Business Problem

The original audit at `5eab8fc` recorded the following defects. They are historical problem statements; §8 distinguishes inherited remediation, current regression evidence and remaining release gates:

1. **Anyone can obtain a statutory verdict without a credential.** `POST /api/permitwise/parcels/:sg26/departure-eval` is registered with `planningLimiter` only, and its handler declares identity dependencies without referencing them. A paying customer's differentiation — server-computed departure risk, feasibility score, hard-blocker report — is public to any HTTP client for any of ~890,000 parcels.
2. **Nobody can show that any of it works.** The two PermitWise suites run under no command that CI or a developer actually executes, and four of their assertions check that source files contain certain text rather than that behaviour holds.

Closing both is the precondition for `PBI-028` (opportunity scoring) and `PBI-038` (consent/rezoning engine), and for any paywall on this domain.

## 2. Resolved Design Decisions

Taken and ratified in the 2026-10-14 audit and 2026-10-15 planning interview:

| # | Decision | Consequence for implementation |
|---|---|---|
| D1 | Delivered commits arbitrate the `PBI` numbering drift (`DEC-016`). | `PBI-027` stays the shipped calculator; this plan's items are `PBI-036`/`037`; nothing already delivered is renumbered. |
| D2 | The two defects are **P0 blockers on new PermitWise work**. | `PBI-028`/`PBI-038` stay blocked in `15` §1.B until both close. No new feature code in this domain before then. |
| D3 | Protected governance is read-only; ADRs remain Proposed. | `ADR-0017` remains `Proposed`. The implementation clarifies that backend protection uses `server.ts` `requireAuth()` (resolving the frontend `TenantAuthGuard` confusion). |
| D4 | Guest tiering on the GET route is intentional product behaviour. | Task 2 must preserve the three-use guest payload; it is not a bug to "fix" into a blanket 401. |
| D5 | Baseline census verified empirically. | Task 0 baseline numbers are measured and recorded in-repo. |
| D6 | Authenticated principal only (`requireAuth()`). | `POST .../departure-eval` requires a verified Firebase bearer token; no commercial quota or `requireEntitlement()` paywall is added until `CDG-01`/`RES-023` resolve. |
| D7 | Test placement in `scripts/`. | Test files remain in `scripts/` to avoid breaking existing doc citations, and are executed via `tsx --test` in `package.json` (`test:quality`) and `ci.yml`. |
| D8 | Queue promotion to `NOW READY` (original approval). | Original promotion authorized starting the plan. Current statuses remain in `15-NEXT-WORK-QUEUE.md`; a later gate failure does not revoke historical approval. PBI-038 is represented in §1.D and cannot be dispatched automatically. |

## 3. Explicit In-Scope & Out-of-Scope Boundaries

**In scope**
- `server.ts` route guards for both `/api/permitwise/*` endpoints (`requireAuth()` mounted on POST).
- `handleDepartureEvaluationRequest` and `handleZoningFeasibilityRequest` identity handling, including removal of the prefix-based fail-open branch.
- Test registration: both `scripts/pbi026.*` and `scripts/pbi027.*` executed by `npm run test:quality` and by CI.
- Converting the four `fs.readFileSync` text assertions into behavioural runtime assertions.

**Out of scope — explicitly, to stop this fix becoming a rewrite**
- Commercial entitlement paywalls (`requireEntitlement`): deferred to `CDG-01`/`RES-023`.
- Persistence (`PW-08`): no new Firestore collection or Drizzle table. That is `ENAB-019`/`ENAB-020` and a migration decision.
- Zone completeness (`PW-05`): filling in setback/parking rules for the 11 zones that fall through to SR1 defaults is `PBI-026` completion work, and needs `RES-025` gazette verification first.
- Hard-blocker derivation (`PW-06`): deriving heritage/coastal/slope constraints from real geometry is `PBI-029`/`ENAB-021`.
- The duplicate DMS 2015 schedule (`CONFLICT-019`) and the `DevelopmentRightsService` reconciliation.
- Moving test files: files remain in `scripts/` per Decision D7.

## 4. Regression Risks & Proof Strategy

| Risk | Why it could break | Proof |
|---|---|---|
| Existing drawer UI loses data | `ParcelPlanningTab.tsx` renders both permitwise components with local module calls (`PW-04`); a stricter route cannot break the UI, but a changed response shape would break any future client. | Keep both response contracts byte-identical except for the new 401 path. Assert the 200 shape in the same suite. |
| Guest tiering regressions | Task 2 touches the same identity chain that produces the guest payload. | Positive control: an unauthenticated GET still returns the capped 3-use payload (D4). Negative control: a `mock-` token no longer returns the full payload. |
| Quality suite becomes flaky/slow | Adding two suites to `test:quality` changes CI runtime. | Running `tsx --test` on all suites completes in ~1050ms (measured 2026-10-15); no noticeable overhead. |
| A guard that denies in dev but admits in prod | The fail-open branch exists precisely because a dependency may be absent. | Assert denial when deps are **absent** — the fail-closed property, not just the happy path. |

## 5. Task 0: Measured Baseline Census (Verified 2026-10-15)

| # | Command | Measured Output (2026-10-15) |
|---|---|---|
| 0.1 | `git rev-parse HEAD; git status --porcelain` | `5eab8fc…`, uncommitted audit docs and untracked plan |
| 0.2 | `grep -n "app.get\|app.post" server.ts \| grep permitwise` | Exactly 2 routes (`:7010` GET, `:7021` POST) |
| 0.3 | `grep -c "verifyToken\|adminApp" src/services/permitwise/DepartureDeltaService.ts` | 2 occurrences confined to `DepartureRouteDeps` interface |
| 0.4 | `grep -n "mock-\|test-" src/services/permitwise/PermitFeasibilityService.ts` | Prefix branch present at lines 196–198 |
| 0.5 | `grep -c "^test(" scripts/pbi026.permit_rights_matrix.test.ts scripts/pbi027.departure_delta.test.ts` | **13** and **8** declared (21 total) |
| 0.6 | `grep -c "readFileSync" scripts/pbi026.permit_rights_matrix.test.ts scripts/pbi027.departure_delta.test.ts` | **3** and **1** (4 total) |
| 0.7 | `npm run test:quality` | Baseline 40 checks pass; neither permitwise suite runs |
| 0.8 | `npx tsx scripts/pbi026... && npx tsx scripts/pbi027...` | **13/13 pass (18ms)** and **8/8 pass (14ms)** when run directly |
| 0.9 | `npx tsx --test scripts/pbi026... scripts/pbi027... src/services/planning/capewise-quality.regression.test.ts` | Historical report: **61 aggregate checks in 1056ms** (21 PermitWise declarations + 40 internal regression checks). This is not a Node runner total: the runner counts the original regression file once. The historical count is not the acceptance target for new tests. |

## 6. Step-by-Step TDD Implementation Tasks

### Task 1: Require an authenticated principal on `departure-eval`
**Files:** `src/services/permitwise/DepartureDeltaService.ts` (handler), `server.ts` (existing route and auth factory), `src/server/authGuard.ts` (opt-in structured rejection contract), `scripts/pbi027.departure_delta.test.ts`

- **Red —** Add tests that fail initially:
  (a) `handleDepartureEvaluationRequest(req, res, { adminApp })` with **no** `Authorization` header asserts `res.status(401)` and `code === 'UNAUTHENTICATED'`.
  (b) A token rejected by `verifyToken` asserts 401 (`UNAUTHENTICATED`).
  (c) With deps **omitted entirely** and **no** token asserts 401 (`UNAUTHENTICATED`) — credentials checked before auth provider initialization.
  (d) With token supplied but deps omitted/uninitialized asserts 500 (`AUTH_PROVIDER_UNAVAILABLE`).
- **Green —**
  (a) Mount `requireAuth()` on `app.post('/api/permitwise/parcels/:sg26/departure-eval', planningLimiter, requireAuth({ structuredErrors: true }), ...)` in `server.ts`.
  (b) In `DepartureDeltaService.ts`, implement fail-closed Bearer token verification using injected deps (`deps.verifyToken` or `deps.adminApp.auth().verifyIdToken`). Check for Authorization header presence first: if missing or malformed, return 401 `UNAUTHENTICATED`. If present but auth dependencies are absent, return 500 `AUTH_PROVIDER_UNAVAILABLE`.
- **Refactor —** Make `DepartureRouteDeps.verifyToken` non-optional if the handler depends on it; delete dead unauthenticated branches.
- **Verify —** `npx tsx scripts/pbi027.departure_delta.test.ts`, `npx tsc --noEmit`.
- **Handover refinement:** Firebase middleware attaches the uid to `req.auth.decodedToken`, not `req.auth.identity`. Reuse the decoded principal without a second verification; reject empty/non-string uids rather than synthesizing an identity. Parse Bearer credentials case-insensitively and reject arrays/multi-token headers. The departure route opts into structured 401 codes in the existing auth factory; other routes retain their default denial bodies. Check missing credentials before provider readiness so no-token requests remain 401 even when Admin is unavailable. Exercise the real shared middleware and handler together over ephemeral loopback HTTP; use synthetic token verification and no live Firebase access.

### Task 2: Make the GET route fail closed, keep guest tiering
**Files:** `src/services/permitwise/PermitFeasibilityService.ts`, `scripts/pbi026.permit_rights_matrix.test.ts`

- **Red —** Assert: no token ⇒ guest payload; valid verified token ⇒ full payload; `Bearer mock-anything` with **no deps injected** ⇒ guest payload, **not** the full payload.
- **Green —** Delete lines 195–200 in `PermitFeasibilityService.ts`. When neither `verifyToken` nor `adminApp` is present, treat the caller as unauthenticated (guest) rather than authenticated, logging a server-side warning.
- **Refactor —** Ensure the auth resolution and guest-filtering flow reads clearly as one policy; keep `filterForGuestView` intact.
- **Verify —** `npx tsx scripts/pbi026.permit_rights_matrix.test.ts`.

### Task 3: Register both suites in quality gate and CI
**Files:** `package.json`, `.github/workflows/ci.yml`

- **Red —** Assert that `npm run test:quality` executes both named PermitWise suites and the original regression, with zero failures/cancellations/skips. Record actual emitted totals and distinguish nested cases and the regression's internal checks; no fixed historical total is an acceptance criterion.
- **Green —**
  - Update `package.json:15`:
    ```json
    "test:quality": "tsx --test scripts/pbi026.permit_rights_matrix.test.ts scripts/pbi027.departure_delta.test.ts src/services/planning/capewise-quality.regression.test.ts"
    ```
  - Update `.github/workflows/ci.yml:96`:
    ```yaml
    - name: Run Quality Regression Tests
      run: npm run test:quality
    ```
- **Refactor —** Ensure no redundant runner flags or broken paths.
- **Verify —** Run `npm run test:quality` and verify output prints both PermitWise suites and regression suite.

### Task 4: Convert the four text assertions to behaviour
**Files:** `scripts/pbi026.permit_rights_matrix.test.ts`, `scripts/pbi027.departure_delta.test.ts`

- **Red —** Replace each string-check test with a behavioral call, verifying failure under bad input.
- **Green —**
  - In `pbi026`: Test `handleZoningFeasibilityRequest` via mock request/response asserting contract status and headers; assert guest cap of 3 uses directly via `filterForGuestView`; assert component exports and intent mapping via `matchLandUseIntent` and `getDmsZoningRules`.
  - In `pbi027`: Assert 401/200 runtime behavior from `handleDepartureEvaluationRequest` rather than grepping `server.ts`.
- **Refactor —** Delete all `fs.readFileSync` helper calls in both test files.
- **Verify —** `grep -c readFileSync scripts/pbi026.permit_rights_matrix.test.ts scripts/pbi027.departure_delta.test.ts` returns **0**.

## 7. Definition of Done

- [x] Task 0 historical census retained; resumed baseline command rerun.
- [x] Credential resolution requires a verified nonempty uid; no token-prefix admission. This does not certify guest payload minimization (nested baseZone schedules remain visible).
- [x] Fail-closed proven by test when dependencies are omitted.
- [x] `npm run test:quality` executes both suites and the original regression; local run passes; CI configuration calls that command. Hosted CI execution was not performed here.
- [x] `readFileSync` occurrences are 0 in both suites.
- [x] `npx tsc --noEmit` and `npx eslint "src/" --quiet` clean; `npm run security:gate` run; `npm run docs:links` clean (see actual scope/results below).
- [x] `15-NEXT-WORK-QUEUE.md` §1.E updated upon completion with real executed counts.
- [x] `PBI-028` and `PBI-038` remain nondispatchable pending remediation acceptance, their own requirements/plans and authority. PBI-038 is represented in §1.D; its earlier omission is corrected.
- [x] `.ai-memory/` session note written; docs-writer checklist applied inline (host custom-agent runner unavailable).

## 8. Resume ledger — 2026-10-15

**Task and authority:** the owner explicitly approved the documentation amendment table for planning 05/09/11/13/14/15 and this plan, then handed implementation over: “Implementation is handed over to you; resume the existing changes within the approved plan.” Codex claimed **PBI-036 only**. PBI-037 registration/conversion changes are inherited and preserved, not newly implemented or independently dispatched by this session. `ACTIVE_TASK.md` and `TASK_LEDGER.md` are absent; this existing plan and the canonical queue hold the checkpoint rather than introducing competing registries.

**Baseline and concurrent work:** entry HEAD `5eab8fc5dc1b7d2d5aa3cfe12ef46bcb750a7afe`, branch `feat/permitwise-pbi027`; baseline registered suite passed with 27 runner tests (14 rights-matrix + 12 departure + one regression file with 40 internal checks). An external writer staged and committed inherited changes during this session as `9056e5c05dc69633ae86cc5c42a1f41daebfa3f1`. Codex did not stage, commit, reset or rebase. Pre-write fingerprints and the actual diff preserve other audit, planning and landing work. Upstream fetch succeeded; no branch/worktree was switched because this was an explicit handover of the existing dirty checkout.

**Red → green:** new behavioural tests failed on truthy empty principals, malformed array headers, case-sensitive Bearer parsing, middleware uid reuse and missing structured middleware errors. A second mounted test reproduced HTTP 500 rather than 401 for an empty decoded principal. Handler checks and the route's opt-in shared-guard contract now reject those inputs; admitted middleware principals are reused. No parcel/principal association is logged by the departure handler.

**Current disposition: PBI-036 SCOPED IMPLEMENTATION VERIFIED IN WORKTREE.** During verification the repository type gate initially failed in inherited, out-of-scope `CinematicMapCanvas.tsx` (`TS1361`, runtime use after type-only MapLibre import). A later external working-tree change restored the runtime import; Codex did not edit that file. The final `npx tsc --noEmit` returned exit 0. No gate was waived. PBI-028/038 remain nondispatchable until their own plans, requirements and authority are ready; remediation acceptance alone cannot dispatch them. Neither the PBI-026/027 feature scopes nor RISK-011/012 are closed by this remediation.

| Check actually executed | Result / scope |
|---|---|
| `npm run test:quality` | PASS on final run: 51 runner tests, zero failures/skips/cancellations; 16 rights-matrix and 17 departure top-level tests, 17 nested cases and one regression file; regression internal SUMMARY passed=40 failed=0. |
| `npx tsx --test scripts/auth-guard.test.ts scripts/test_validate_access.ts` | PASS: 11 runner tests, including the access script file; that script also prints ALL TESTS PASSED SUCCESSFULLY. |
| `npx eslint src/ --quiet` and final `npx eslint src/ server.ts --quiet` | PASS, exit 0 for both. |
| `npx tsc --noEmit` | Initial FAIL: TS1361 in inherited landing source. Final PASS, exit 0 after the external runtime-import correction described above. |
| `npm run build` | PASS on initial and final runs, Vite build and Express bundle emitted; existing bundle-size and CommonJS/import.meta warnings remain. Build does not perform the failing TypeScript check. |
| `npm run security:gate` and `npm run security:gate -- --worktree` | PASS for their separate staged and current-worktree scopes. |
| `npm run security:scan` | PASS: 864 commits scanned, no leaks found (redacted scanner). |
| `npm run docs:links` | PASS: 909 Markdown files, 1,720 relative links, zero gating failures; seven vendored links and three same-file anchor advisories remain non-gating. |
| `npm run compliance:check` | Initial sandbox run failed its docs-link subprocess; outside-sandbox retry PASS: zero mechanical failures, one skipped coordinate-review item, six MANUAL_REQUIRED assessments. Not legal/compliance certification. |
| `npm run governance:gate -- --dir .` | PASS: 638 source files scanned. |

Live Firebase/emulator verification, production-host HTTP, cloud/database operations, hosted CI and browser checks were NOT RUN. The local mounted test composes the real shared middleware and handler with synthetic verification; it is not a claim that the complete application or deployed provider was exercised. Node runtime is v24.15.0 here; CI declares Node 22. No commercial entitlement, persistence, migration, statutory schedule or Proposed ADR decision changed.

**Final documentation/preservation review:** docs-writer checklist applied inline: source headers, API contract, planning owners, amendment/queue status and root freshness synchronized. Structural/header/fence checks passed for 16 owned files; scoped diff whitespace passed; 33 documented script references exist. Of 47 pre-write fingerprints, the only non-owned byte drift was the separately observed cinematic MapLibre import correction. No non-owned Markdown bytes changed. PBI-028 is the next planning candidate, with no dedicated plan and unresolved scoring-weight/specification and data-policy inputs (Document 05 §4). No downstream task was implemented. A gitignored timestamped session record and redacted command logs preserve the checkpoint.
