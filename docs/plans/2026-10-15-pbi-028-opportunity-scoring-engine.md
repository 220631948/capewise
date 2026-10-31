<!--
FILE: docs/plans/2026-10-15-pbi-028-opportunity-scoring-engine.md
PURPOSE: Historical TDD plan and current acceptance-gap record for PBI-028 / FEAT-PERM-003. Distinguishes implemented scenario calculations from verified parcel evidence, statutory acceptance and architectural approval.
LAST-VERIFIED: 2026-10-31 (current qualification and recovered interview intent only; historical execution ledger preserved)
AUTHORITY: Historical implementation plan; current readiness and evidence gates are owned by the queue and feature brief.
CHANGE NOTES:
  - 2026-10-31: Corrected the synthetic-store wiring qualification at 1894b18; recorded recovered interview intent and remaining acceptance deltas. No implementation or ADR approval.
  - 2026-10-28: Qualified the historical readiness claim; retained the earlier plan as evidence.
-->

# Implementation Plan — `PBI-028`: Development Potential & Opportunity Scoring Engine (`FEAT-PERM-003`)

> **For Autonomous Coding Agents:** Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`. Never use `vitest` or `fs.readFileSync` text assertions.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-25-PBI-028-OPPORTUNITY-SCORING-RECONCILIATION` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` §1.D `BLOCKED` — `PBI-028` (`P1`, score `45/60`, `WAVE-3`) |
| **Parent Specification** | [`docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) |
| **Governing ADRs** | [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md), [`docs/decisions/ADR-0017-permitwise-modular-architecture.md`](../decisions/ADR-0017-permitwise-modular-architecture.md) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/permitwise/OpportunityScoringService.ts` |

**Current qualification (2026-10-31): PARTIAL/BLOCKED.** FACT at `1894b18`: the mounted
route injects `CADASTRE_PARCELS_STORE` and its provenance (`server.ts:7318–7323`). The store
is explicitly synthetic (`src/source_connectors/cctOpenDataClient.ts:215–225`), not verified
municipal evidence. Legal applicability and verified PT-area/parking evidence remain open;
[`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) remains Proposed.
The 2026-10-25 readiness, ratification and full-acceptance claims below are historical,
not current authorization. See the [recovery checklist](2026-10-27-implementation-and-validation-plan.md#G-merge-train-recovery-checklist-2026-10-28).

### Recovered interview intent and acceptance delta — 2026-10-31

The interrupted 2026-10-30 interview selected the following desired behavior. These choices
do not validate sources, approve the Proposed ADR, or authorize product edits. The current
planning-only batch and edit boundary are recorded in [QDR-077/078](../engineering/DECISION-RECORDS.md#qdr-077--bounded-planning-batch-2026-10-31).

| Intended behavior | Source-inspected gap at `1894b18`; proof still required |
|---|---|
| Document 05 priority **45/60** governs | This is portfolio priority, not the 0–100 property score or approval of MCDA weights. Retain the unresolved architectural/source gates. |
| Caller-supplied inputs with provenance only | Keep scenario inputs labeled as caller-reported; demo-store resolution must not become authoritative evidence. Verify mixed-input provenance and limitations rather than infer source validation from route wiring. |
| Score per proposed land-use class | The use class affects parking quantities (`OpportunityScoringService.ts:422–437`), while the weighted score uses the five shared dimensions (`:622–652`). Define the per-use rubric and acceptance cases before implementation; do not invent one in this reconciliation. |
| Missing inputs produce low-confidence scores | Missing GFA/slope currently default their dimensions to 100 (`:478–484`, `:509–512`); provenance disclosures are not an explicit confidence result. Define confidence semantics and tests without inventing numeric thresholds. |

**Remaining acceptance work:** the proposed-use parking branch still returns numeric quotas
without verified PT-area evidence (`src/services/permitwise/OpportunityScoringService.ts:422–437`),
contrary to the [feature brief's evidence gate](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md#51-scenario-envelope-and-parking).
Its existing tests expect numeric quotas, so a green arithmetic suite is not feature acceptance.
No statutory verdict, source licence, deployed behavior or full-feature completion is established.

**Bounded documentation checklist (PLAN mode, QDR-078):** correct this qualification; record
the selected batch and map criterion in their existing owners; repair related RES-004 links;
validate links, scope and secrets; checkpoint remaining work. PBI-015/PBI-013 owner-plan
recovery from `19cd853` remains a subsequent planning unit, not a reason to create new plans.

**Historical disposition (2026-10-25, SPEC-UPDATE-041): NOW READY was claimed.** Socratic interview resolved all outstanding readiness gaps: dual-mode cadastre resolution (`CADASTRE_PARCELS_STORE` vs caller scenario simulation), integration with `StatutoryHardBlockerService`'s two-tier blocker taxonomy (`STATUTORILY_BLOCKED` vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW`), DMS Table 13 land use parking bay math with strict null fallback, ratification of ADR-0025 MCDA weights (30/25/20/15/10), reconciliation of 45/60 backlog score, and explicit `dimensionProvenance` audit mapping. Ready for execution.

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
| **DEC-PERM028-09** | Dual-Mode Input Resolution | If `siteAreaSqm` or `baseZoningCode` are omitted, resolve authoritatively from `CADASTRE_PARCELS_STORE` via `:sg26` / erf number matching (`evidenceStatus: 'AUTHORITATIVE_CADASTRE'`). If caller supplies them, treat as a what-if scenario simulation (`evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`). Fail with HTTP 400 `MISSING_PARCEL_FACTS` if not found in store and omitted by caller. |
| **DEC-PERM028-10** | Tiered Evidence Verdict | Under `AUTHORITATIVE_CADASTRE`, a `FATAL_BLOCKER` evaluated by `StatutoryHardBlockerService` sets `verdict: 'STATUTORILY_BLOCKED'` (score capped at $\le 25$). Under `USER_SUPPLIED_UNVERIFIED`, it sets `verdict: 'POTENTIAL_BLOCKER_REQUIRES_REVIEW'` (score capped at $\le 25$). `CONDITIONAL_GATE` items apply exact point deductions (-10 to -20 pts) without the fatal score cap in both modes. |
| **DEC-PERM028-11** | DMS 2015 Table 13 Land Use Parking Quotas | Accept optional `proposedLandUseClass` (`dwelling_house`, `second_dwelling`, `flats`, `office`, `retail`, `restaurant`, `industry`). When provided, calculate exact Table 13 baseline and PT1/PT2 relief bays. When omitted, retain `standardBayRequirement: null` with statutory citation while scoring transit accessibility via the approved rubric. |
| **DEC-PERM028-12** | Ratification of ADR-0025 Weights & Backlog Score | Formally ratify ADR-0025 weights (30/25/20/15/10) across `FEAT-PERM-003 §5.3` and reconcile backlog priority score to the verified 12-factor sum of 45/60. |
| **DEC-PERM028-13** | Explicit Dimension Provenance Audit Map | Add `dimensionProvenance` map to `OpportunityEvaluationResult` tagging each of the 5 MCDA factors as `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'` per FEAT-PERM-003 §5.3. |
| **DEC-PERM028-14** | Dynamic Re-normalization & Confidence (QDR-082) | When MCDA dimensions lack verified data, rescale weights across verified dimensions only, emit an overall numeric `confidenceScore` (e.g., 0.60 when 2 factors missing), tag missing dimensions as `DATA_UNAVAILABLE`, and output an advisory preliminary score banner per Pattern 2. |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
- `src/services/permitwise/OpportunityScoringService.ts`:
  - Extend interfaces: `ProposedLandUseClass`, `DimensionSource`, `DimensionProvenance`, `OpportunityEvaluationInput`, `OpportunityEvaluationResult`.
  - Implement DMS Table 13 parking bay calculations when `proposedLandUseClass` is provided.
  - Wire `parcelsStore: CADASTRE_PARCELS_STORE` in `handleOpportunityEvaluationRequest` to resolve parcel facts authoritatively when omitted by caller.
  - Enforce tiered blocker verdicts (`STATUTORILY_BLOCKED` vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW`) via `StatutoryHardBlockerService`.
  - Emit `dimensionProvenance` map.
- `server.ts`:
  - Pass `parcelsStore: CADASTRE_PARCELS_STORE` to `/api/permitwise/parcels/:sg26/opportunity-eval` mount.
- `scripts/pbi028.opportunity_scoring.test.ts`:
  - Add comprehensive unit & integration tests for dual-mode resolution, Table 13 parking calculations, tiered verdicts, and dimension provenance.
- Documentation & Registers:
  - `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` §5.3.
  - `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` (`SPEC-UPDATE-041`).
  - `docs/planning/15-NEXT-WORK-QUEUE.md` (promote to `§1.A NOW READY #1`).

### Out of Scope
- Multi-parcel spatial union (`ST_Union`) and boundary setback elimination (`PBI-030`).
- PDF Due Diligence Dossier document generation (`PBI-032`).
- Interactive MapLibre 3D Massing Extrusion rendering (`FEAT-PLAN-001`).

---

## 4. Step-by-Step TDD Tasks (Reconciliation Phase)

### Task 1: Extend Test Suite with Reconciliation Cases (Red Phase)
- Update `scripts/pbi028.opportunity_scoring.test.ts` to add test assertions for:
  1. Authoritative parcel lookup with `{}` empty body resolves `wcgp-1029` facts from `CADASTRE_PARCELS_STORE` (SR1, 495 m²).
  2. Authoritative evaluation flags `evidenceStatus: 'AUTHORITATIVE_CADASTRE'`.
  3. Caller-supplied overrides yield `evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`.
  4. Missing parcel in cadastre without supplied facts returns HTTP 400 `MISSING_PARCEL_FACTS`.
  5. `proposedLandUseClass: 'office'` under PT1 computes 2 bays / 100 m² (50% reduction).
  6. `proposedLandUseClass: 'dwelling_house'` under PT2 computes 0 bays.
  7. Omitted `proposedLandUseClass` leaves bay counts `null` while scoring transit accessibility heuristic cleanly.
  8. `FATAL_BLOCKER` under authoritative parcel returns `verdict: 'STATUTORILY_BLOCKED'` and caps score $\le 25$.
  9. `dimensionProvenance` map contains all 5 keys with exact `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'` tags.

### Task 2: Implement Table 13 Parking Bay Calculations & Types in OpportunityScoringService (Green Phase)
- In `src/services/permitwise/OpportunityScoringService.ts`:
  - Add `ProposedLandUseClass`, `DimensionSource`, and `DimensionProvenance` interfaces.
  - Implement `calculateDmsParkingRequirement` according to DMS 2015 Chapter 15 Table 13 rules.
  - Update `calculateParkingRelief` to accept optional `proposedLandUseClass`.
  - Update `evaluateOpportunity` to evaluate blockers via `StatutoryHardBlockerService` and compute `dimensionProvenance`.

### Task 3: Wire `parcelsStore` in Express Route Handler & Mount
- In `OpportunityScoringService.ts`:
  - Update `handleOpportunityEvaluationRequest` dependencies to accept `parcelsStore?: any[]`.
  - Resolve parcel area, zoning, and spatial context from `deps.parcelsStore` if omitted in `req.body`.
- In `server.ts`:
  - Pass `parcelsStore: CADASTRE_PARCELS_STORE` to the `/api/permitwise/parcels/:sg26/opportunity-eval` mount.

### Task 4: Verify Quality Gates & Test Suites
- Run:
  - `npx tsx --test scripts/pbi028.opportunity_scoring.test.ts`
  - `npm run test:quality`
  - `npx tsc --noEmit`
  - `npx eslint "src/" --quiet`
  - `bash scripts/quality/security-gate.sh --worktree`
  - `npm run docs:links`
  - `npm run governance:gate -- --dir .`

### Task 5: Document Harmonization & Queue Promotion
- Update `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` §5.3.
- Update `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` (`SPEC-UPDATE-041`).
- Promote `PBI-028` in `docs/planning/15-NEXT-WORK-QUEUE.md` to `§1.A NOW READY (#1)` with score 45/60.

---

## 5. Definition of Done
1. All unit and route handler tests in `scripts/pbi028.opportunity_scoring.test.ts` pass cleanly (0 failures).
2. `npm run test:quality` executes all three PermitWise test suites (`pbi026`, `pbi027`, `pbi028`) and passes 100%.
3. Full TypeScript check (`npx tsc --noEmit`) and ESLint pass with 0 errors.
4. Express route is secured with rate limiting and fail-closed authentication.
5. All file headers comply with `AGENTS.md` §8.

## 6. Execution and verification record — 2026-10-25 (Reconciliation & Completion)

Completed and reconciled under SPEC-UPDATE-041 (Plan ID: `PLAN-2026-10-25-PBI-028-OPPORTUNITY-SCORING-RECONCILIATION`):
- Dual-Mode Input Resolution (`DEC-PERM028-09`): Wired `CADASTRE_PARCELS_STORE` into `OpportunityScoringService.handleOpportunityEvaluationRequest` and `server.ts` line 7184. If `siteAreaSqm` or `baseZoningCode` are omitted, facts resolve authoritatively from cadastre matching `:sg26`/erf number (`evidenceStatus: 'AUTHORITATIVE_CADASTRE'`). Caller overrides evaluate as scenario simulation (`evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`). Missing in store returns HTTP 400 `MISSING_PARCEL_FACTS`.
- Tiered Blocker Verdicts (`DEC-PERM028-10`): Integrated `StatutoryHardBlockerService.evaluate()`. Fatal blockers set `STATUTORILY_BLOCKED` under authoritative cadastre vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW` under caller scenarios (both score capped $\le 25$). Conditional gates apply exact score deductions without fatal score cap.
- DMS Table 13 Parking Bay Calculations (`DEC-PERM028-11`): Implemented `calculateDmsParkingRequirement` calculating exact statutory parking bay quotas across 7 land use classes (`dwelling_house`, `second_dwelling`, `flats`, `office`, `retail`, `restaurant`, `industry`) and PT1/PT2 relief factors. Omitted land use class cleanly retains `null` bay quotas with statutory citation while scoring transit accessibility heuristic.
- Ratification of ADR-0025 Weights & Backlog Priority (`DEC-PERM028-12`): Ratified MCDA weights (30/25/20/15/10) and reconciled backlog score to verified 12-factor sum of 45/60.
- Dimension Provenance Map (`DEC-PERM028-13`): Emitted explicit `dimensionProvenance` audit map tagging each of the 5 MCDA factors as `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'`.

**Verification actually run:**
- `npx tsx --test scripts/pbi028.opportunity_scoring.test.ts` PASS (19 tests, 0 failures, duration 710ms).
- `npm run test:quality` PASS (133 runner tests across all 10 suites including pbi014, pbi026, pbi027, pbi028, pbi029, pbi032, pbi039, regression).
- `npx tsc --noEmit` PASS (0 errors).
- `npx eslint "src/" --quiet` & `npx eslint server.ts --quiet` PASS (0 errors).
- `bash scripts/quality/security-gate.sh --worktree` PASS (0 secrets).
- `npm run docs:links` PASS (942 Markdown files scanned, 2,071 relative links checked, 0 gating failures).
- `npm run governance:gate -- --dir .` PASS (660 candidate paths, 646 source files scanned, 0 leaks).

**Not run:** Live deployed cloud services or third-party webhooks. All tests run strictly offline against verified fixtures. PBI-028 is complete and verified.
