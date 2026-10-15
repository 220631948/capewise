<!--
FILE: docs/plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md
PURPOSE: TDD execution plan closing the two P0 PermitWise defects found by the repository-verified documentation audit — an unauthenticated statutory endpoint and two test suites that no wired command executes.
LAST-VERIFIED: 2026-10-15
AUTHORITY: High (Implementation Plan — APPROVED, READY FOR EXECUTION)
CHANGE NOTES:
  - 2026-10-15: Reconciled and approved for execution via Socratic interview. Resolved decisions: (D1) Authenticated principal only via requireAuth(); (D2) Keep suites in scripts/ and wire into package.json and ci.yml via tsx --test; (D3) Retain ADR-0017 as Proposed with requireAuth() middleware clarification; (D4) Promoted PBI-036 and PBI-037 to NOW READY in Document 15.
  - 2026-10-14 (PERMITWISE-DOC-AUDIT): authored from static evidence at HEAD 5eab8fc.
-->

# Implementation Plan — `PBI-036` + `PBI-037`: PermitWise Route Authorization & Test Registration

> **For Autonomous Coding Agents:** this plan is **approved for execution** and sits in `docs/planning/15-NEXT-WORK-QUEUE.md` §1.A (`NOW READY`). Work one task at a time through Red → Green → Refactor, and never report a count from a command you did not run (`AGENTS.md` §18.6).

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-14-PBI-036-PERMITWISE-AUTH-AND-TEST-REGISTRATION` |
| **Queue Items** | `15-NEXT-WORK-QUEUE.md` §1.A `NOW READY` (`PBI-036`, `PBI-037`) |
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

CapeWise sells statutory land-use intelligence. Two defects make that surface unsellable and unauditable as it stands:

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
| D8 | Queue promotion to `NOW READY`. | With all design decisions settled, `PBI-036` and `PBI-037` are promoted to `NOW READY` in `15-NEXT-WORK-QUEUE.md`. |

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
| 0.9 | `npx tsx --test scripts/pbi026... scripts/pbi027... src/services/planning/capewise-quality.regression.test.ts` | **61 checks pass in 1056ms** |

## 6. Step-by-Step TDD Implementation Tasks

### Task 1: Require an authenticated principal on `departure-eval`
**Files:** `src/services/permitwise/DepartureDeltaService.ts` (handler), `server.ts:7021-7026`, `scripts/pbi027.departure_delta.test.ts`

- **Red —** Add tests that fail initially:
  (a) `handleDepartureEvaluationRequest(req, res, { adminApp })` with **no** `Authorization` header asserts `res.status(401)` and `code === 'UNAUTHENTICATED'`.
  (b) A token rejected by `verifyToken` asserts 401 (`UNAUTHENTICATED`).
  (c) With deps **omitted entirely** and **no** token asserts 401 (`UNAUTHENTICATED`) — credentials checked before auth provider initialization.
  (d) With token supplied but deps omitted/uninitialized asserts 500 (`AUTH_PROVIDER_UNAVAILABLE`).
- **Green —**
  (a) Mount `requireAuth()` on `app.post('/api/permitwise/parcels/:sg26/departure-eval', planningLimiter, requireAuth(), ...)` in `server.ts`.
  (b) In `DepartureDeltaService.ts`, implement fail-closed Bearer token verification using injected deps (`deps.verifyToken` or `deps.adminApp.auth().verifyIdToken`). Check for Authorization header presence first: if missing or malformed, return 401 `UNAUTHENTICATED`. If present but auth dependencies are absent, return 500 `AUTH_PROVIDER_UNAVAILABLE`.
- **Refactor —** Make `DepartureRouteDeps.verifyToken` non-optional if the handler depends on it; delete dead unauthenticated branches.
- **Verify —** `npx tsx scripts/pbi027.departure_delta.test.ts`, `npx tsc --noEmit`.

### Task 2: Make the GET route fail closed, keep guest tiering
**Files:** `src/services/permitwise/PermitFeasibilityService.ts`, `scripts/pbi026.permit_rights_matrix.test.ts`

- **Red —** Assert: no token ⇒ guest payload; valid verified token ⇒ full payload; `Bearer mock-anything` with **no deps injected** ⇒ guest payload, **not** the full payload.
- **Green —** Delete lines 195–200 in `PermitFeasibilityService.ts`. When neither `verifyToken` nor `adminApp` is present, treat the caller as unauthenticated (guest) rather than authenticated, logging a server-side warning.
- **Refactor —** Ensure the auth resolution and guest-filtering flow reads clearly as one policy; keep `filterForGuestView` intact.
- **Verify —** `npx tsx scripts/pbi026.permit_rights_matrix.test.ts`.

### Task 3: Register both suites in quality gate and CI
**Files:** `package.json`, `.github/workflows/ci.yml`

- **Red —** Assert that `npm run test:quality` executes both suites and reports 61 total passing checks.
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

- [ ] Task 0 census recorded and verified.
- [ ] Both `/api/permitwise/*` routes require a verified principal for full results; no code path sets `isAuthenticated` from a token prefix.
- [ ] Fail-closed proven by test when dependencies are omitted.
- [ ] `npm run test:quality` executes both suites; CI runs it; all pass.
- [ ] `grep -c readFileSync` is 0 in both suites.
- [ ] `npx tsc --noEmit` and `npx eslint "src/" --quiet` clean; `npm run security:gate` run; `npm run docs:links` clean.
- [ ] `15-NEXT-WORK-QUEUE.md` §1.E updated upon completion with real executed counts.
- [ ] `PBI-028` and `PBI-038` unblocked in `15-NEXT-WORK-QUEUE.md` §1.B only after implementation is verified.
- [ ] `.ai-memory/` session note written; `docs-writer` pass run.
