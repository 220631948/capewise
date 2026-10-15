<!--
FILE: docs/plans/2026-10-15-pbi-028-opportunity-scoring-engine.md
PURPOSE: Implementation-ready TDD plan for PBI-028 / FEAT-PERM-003 (Development Potential & Opportunity Scoring Engine under DMS 2015, PT1/PT2 parking relief, and ADR-0025 explainable MCDA scoring).
LAST-VERIFIED: 2026-10-15
AUTHORITY: High (Approved Implementation Plan — Execution Authorized)
-->

# Implementation Plan — `PBI-028`: Development Potential & Opportunity Scoring Engine (`FEAT-PERM-003`)

> **For Autonomous Coding Agents:** Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`. Never use `vitest` or `fs.readFileSync` text assertions.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-15-PBI-028-OPPORTUNITY-SCORING-ENGINE` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `#1 PBI-028` (`P1`, score `48/60`, `WAVE-3`) |
| **Parent Specification** | [`docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) |
| **Governing ADRs** | [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md), [`docs/decisions/ADR-0017-permitwise-modular-architecture.md`](../decisions/ADR-0017-permitwise-modular-architecture.md) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/permitwise/OpportunityScoringService.ts` |

**Implementation disposition (2026-10-15): PARTIAL.** The authenticated scenario API, deterministic scoring service and registered behavioral tests are implemented locally. Full feature acceptance remains blocked on authoritative parcel and overlay inputs, use-specific parking evidence, licensing/provenance, and reconciliation of the scoring weights and portfolio score recorded in the feature/backlog documents.

---

## 1. Goal & Business Problem

Property developers, investors, and land syndicators in Cape Town evaluate acquisition targets by estimating unutilized development headroom, statutory building envelopes under the City of Cape Town Development Management Scheme (DMS 2015), and location-specific infrastructure/transit advantages.

Currently, this process requires tedious manual cross-referencing of zoning parameters, parking overlay zones (PT1/PT2 under DMS 2015 Chapter 15), and infrastructure servicing capacity.

`PBI-028` establishes the **Development Potential & Opportunity Scoring Engine**:
1. **Statutory Envelope & Headroom Calculation:** Computes permissible ground coverage, maximum floor factor (FAR), permissible Gross Floor Area (GFA), maximum height, and unutilized zoning headroom ($\max(0, \text{GFA}_{\text{permissible}} - \text{GFA}_{\text{existing}})$).
2. **PT1/PT2 Transit Parking Relief:** Determines off-street parking bay requirements based on DMS 2015 Chapter 15 overlay zones (PT2 = 0 minimum bays, PT1 = 50% bay reduction, Standard = 100% baseline).
3. **Explainable MCDA Opportunity Scoring (ADR-0025):** Evaluates a transparent 5-factor Multi-Criteria Decision Analysis composite score (0–100):
   - Zoning Bulk & Headroom (30%)
   - Infrastructure Servicing Capacity (25%)
   - Transit-Oriented Development & PT Parking Relief (20%)
   - Topography & Slope Buildability (15%)
   - Surrounding Land Use Compatibility / Synergies (10%)
4. **Deterministic Hard Blocker Capping (ADR-0025):** Pre-flight fatal flaw filter (Heritage demolition prohibition, Coastal setback line, 1:50-year floodline velocity corridor, title deed restriction, or municipal wastewater connection moratorium). If triggered, caps composite score at $\le 25/100$, flags `STATUTORILY_BLOCKED`, and preserves transparent raw sub-scores for auditability.
5. **Secure Express API Endpoint:** `POST /api/permitwise/parcels/:sg26/opportunity-eval` mounted in `server.ts` protected by `planningLimiter`, `requireAuth()`, and fail-closed token validation.

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Area | Confirmed Resolution |
|---|---|---|
| **DEC-PERM028-01** | API Route & Parcel Scope | Scope PBI-028 strictly to single-parcel statutory headroom & scoring via `POST /api/permitwise/parcels/:sg26/opportunity-eval`. Defer multi-parcel `ST_Union` assembly to `PBI-030`. |
| **DEC-PERM028-02** | Authoritative MCDA Weights | Adopt `ADR-0025`: Zoning 30%, Infrastructure 25%, Transit/PT 20%, Slope 15%, Synergy 10% (municipal water/sewer servicing constraints are critical statutory gates in Cape Town). |
| **DEC-PERM028-03** | Existing Built GFA Baseline | If `existingBuiltGfaSqm` is omitted, treat as greenfield/vacant (100% headroom); if supplied, compute $\text{headroom} = \max(0, \text{GFA}_{\text{max}} - \text{GFA}_{\text{existing}})$ and score as $(\text{headroom} / \text{GFA}_{\text{max}}) \times 100$. |
| **DEC-PERM028-04** | Transit & PT Parking Relief | Multi-factor scale: `PT2` = 100 (0 parking bays); `PT1` = 75 (50% parking reduction); `STANDARD` with transit proximity $\le 500$m = 50; `STANDARD` remote ($> 500$m or unknown) = 25 (100% parking requirement). |
| **DEC-PERM028-05** | Infrastructure & Moratoriums | Discrete tiers: `OPTIMAL` = 100, `ADEQUATE` = 75, `CONSTRAINED` = 40. A `CRITICAL_MORATORIUM` flag (e.g. Potsdam sewer capacity freeze) acts as a Tier 1 hard blocker (capping score $\le 25$). |
| **DEC-PERM028-06** | Topography & Slope Buildability | Discrete slope decay curve: $<5\%$ = 100, $5\%-10\%$ = 85, $10\%-15\%$ = 60, $15\%-25\%$ = 30, $>25\%$ = 10. Missing slope defaults to flat ($<5\% \implies 100$). |
| **DEC-PERM028-07** | Land Use Compatibility / Synergy | Discrete tiers: `HIGH` (mixed-use/retail node) = 100, `MODERATE` (standard residential/amenity within 1km) = 70, `LOW` (isolated/monocultural) = 40. Default = `MODERATE` (70). |
| **DEC-PERM028-08** | Blocker Sub-Score Transparency | When a Tier 1 statutory hard blocker is present, preserve raw sub-scores in `subScores` for complete explainability, cap `opportunityScore` at $\le 25$, and set `verdict: "STATUTORILY_BLOCKED"` with explicit blocker citations. |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### Data and scope qualifications applied during implementation
- The rules matrix is the only zoning-envelope source. Use exact supported matrix keys with complete envelope fields; reject unsupported codes instead of applying SR1 fallback values. The matrix currently covers 12 zones, not every code named in the initial plan scope.
- `siteAreaSqm` and `baseZoningCode` are required request inputs. Do not synthesize a parcel area or zoning default from the SG26 code; the route does not yet resolve cadastral facts server-side.
- Score outputs are scenario estimates from caller-supplied inputs. Responses must label evidence `USER_SUPPLIED_UNVERIFIED` and state that the result is not a zoning certificate or planning advice.
- Estimated storeys are derived from matrix height and must be described as estimates. Do not assert use-specific parking quotas as verified where the rules matrix has no parking ratio for that zone.
- The initial interview table's generic PT1 50% / PT2 0-bay quota is not implemented as a statutory calculation. The current City MPBL/DMS parking table is use-specific and also depends on verified PT-area designation; without those inputs, the service leaves bay counts and relief factors unavailable while retaining the approved opportunity-score rubric as a scenario heuristic.
- Since overlays and blocker flags remain caller supplied, a flagged condition is returned as `POTENTIAL_BLOCKER_REQUIRES_REVIEW` with a scenario-only score cap. The API does not issue the plan's definitive `STATUTORILY_BLOCKED` verdict until a trusted parcel-evidence source and legal applicability rules are integrated.
- Scoring defaults remain explicit assumptions: omitted existing GFA means vacant land; omitted slope means flat; infrastructure defaults to `ADEQUATE`; synergy defaults to `MODERATE`; parking defaults to `STANDARD`; and missing transit distance gets the lowest transit heuristic score. The response lists these assumptions in its limitations.
- These safeguards constrain the accepted plan without changing its MCDA weights or single-parcel route.

### In Scope
- `src/services/permitwise/OpportunityScoringService.ts`:
  - Complete data interfaces (`OpportunityEvaluationInput`, `OpportunityEvaluationResult`, `OpportunitySubScores`).
  - Envelope calculation across standard base zones (`SR1`, `SR2`, `GR1`–`GR6`, `GB1`–`GB7`, `MU1`–`MU3`, `GI1`–`GI2`).
  - DMS 2015 Chapter 15 PT1/PT2 parking relief math.
  - 5-factor MCDA weighting calculation.
  - Tier 1 fatal blocker gate and score capping ($\le 25$).
  - Express route handler `handleOpportunityEvaluationRequest` with fail-closed token validation.
- `server.ts`:
  - Mounting `POST /api/permitwise/parcels/:sg26/opportunity-eval` with `planningLimiter` and `requireAuth()`.
- `scripts/pbi028.opportunity_scoring.test.ts`:
  - Behavioral unit and integration tests using `node:test` + `node:assert/strict`.
- Registration in `package.json` (`test:quality`) and CI workflow.

### Out of Scope (Sequenced for Subsequent PBIs)
- Multi-parcel spatial union (`ST_Union`) and boundary setback elimination (`PBI-030` / `PBI-033`).
- PDF Due Diligence Dossier document generation (`PBI-032`).
- Interactive MapLibre 3D Massing Extrusion rendering (`FEAT-PLAN-001`).

---

## 4. Step-by-Step TDD Tasks

### Task 1: Create Test Suite & Service Contract (Red Phase)
- Create `scripts/pbi028.opportunity_scoring.test.ts` with comprehensive behavioral test cases:
  1. Statutory envelope calculation for standard zones (`SR1`, `GB1`, `GI1`).
  2. PT1 and PT2 parking bay reduction math under DMS 2015 Chapter 15.
  3. Zoning headroom math (greenfield, partial built, overbuilt non-conforming).
  4. Topography & slope decay curve calculations.
  5. Infrastructure capacity tiering and moratorium handling.
  6. ADR-0025 composite MCDA weighted score calculation.
  7. Hard regulatory blocker pre-flight gate capping score at $\le 25/100$ and returning `STATUTORILY_BLOCKED`.
  8. Express route handler authentication, syntax validation, and response contract.

### Task 2: Implement OpportunityScoringService (Green Phase)
- Create `src/services/permitwise/OpportunityScoringService.ts` containing:
  - `calculateEnvelope`
  - `calculateParkingRelief`
  - `evaluateOpportunity`
  - `handleOpportunityEvaluationRequest`
- Run `npx tsx --test scripts/pbi028.opportunity_scoring.test.ts` to verify all domain logic passes.

### Task 3: Mount Express Route in `server.ts` & Wire Auth Guard
- Mount `app.post('/api/permitwise/parcels/:sg26/opportunity-eval', planningLimiter, requireAuth(), ...)` in `server.ts`.
- Ensure fail-closed Bearer token authentication parity matching PBI-036.

### Task 4: Wire Test Quality Gate & CI
- Update `package.json:test:quality` to include `scripts/pbi028.opportunity_scoring.test.ts`.
- Verify `.github/workflows/ci.yml` inherits the updated suite.

### Task 5: Run Full Repository Verification & Documentation Update
- Run:
  - `npx tsc --noEmit`
  - `npx eslint "src/" --quiet`
  - `npm run test:quality`
  - `node scripts/qa/verify-doc-links.mjs`
  - `npm run build`
- Update `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` and `docs/planning/15-NEXT-WORK-QUEUE.md`.

---

## 5. Definition of Done
1. All unit and route handler tests in `scripts/pbi028.opportunity_scoring.test.ts` pass cleanly (0 failures).
2. `npm run test:quality` executes all three PermitWise test suites (`pbi026`, `pbi027`, `pbi028`) and passes 100%.
3. Full TypeScript check (`npx tsc --noEmit`) and ESLint pass with 0 errors.
4. Express route is secured with rate limiting and fail-closed authentication.
5. All file headers comply with `AGENTS.md` §8.

## 6. Execution and verification record — 2026-10-15

Implemented within the approved single-parcel endpoint scope:
- Added the authenticated, rate-limited `POST /api/permitwise/parcels/:sg26/opportunity-eval` route and deterministic MCDA service; registered the behavioral suite in `test:quality` (CI already calls that script).
- Required a finite positive area and an exact zoning code with a complete rules-matrix envelope. Missing and unsupported inputs now return 400 rather than fabricated SR1 defaults.
- Marked caller-supplied facts `USER_SUPPLIED_UNVERIFIED`; caller-reported constraints return `POTENTIAL_BLOCKER_REQUIRES_REVIEW` with a scenario-only score cap. No legal or parcel-data verification is implied.
- Removed generic statutory parking bay counts. MPBL item 137 / DMS Table 13 is use-specific, and the endpoint lacks verified use class and PT designation; counts and relief factors remain null.

**Verification actually run:** `npm run test:quality` PASS (65 runner tests, 0 failures/skips/cancellations; includes 14 PBI-028 tests); `npx tsc --noEmit` PASS; `npx eslint src/ --quiet` and `npx eslint server.ts --quiet` PASS; `npm run build` PASS; `npm run security:gate -- --worktree` PASS; `npm run docs:links` PASS (910 Markdown files, 1,724 relative links, zero gating failures; seven vendored link notices and three anchor advisories); `npm run governance:gate -- --dir .` PASS (639 source files scanned); `git diff --check` PASS. The npm quality run required loopback permission for an existing mounted-auth test. Build emitted existing bundle-size, dynamic-import, and CJS `import.meta` warnings.

**Not run:** production/deployed HTTP, Firebase/emulator, browser acceptance, CI on the hosted runner, or live data-provider queries. Worktree runtime is Node 24.15.0; CI declares Node 22. These checks do not certify statutory correctness or actual parcel evidence. PBI-028 remains PARTIAL/BLOCKED in the queue; ADR-0025 remains Proposed. The master backlog scores PBI-028 at 45 while this plan and the queue say 48; this discrepancy remains unresolved.
