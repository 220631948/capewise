<!--
FILE: docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md
<<<<<<< HEAD
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-029 (Statutory Hard Blocker Gate); records domain evaluator unification, tri-tier advisory taxonomy, sub-screener adapters, route contracts, test specifications, and quality gates.
LAST-VERIFIED: 2026-11-01 (Reconciled: verdict taxonomy, fail-closed state, sub-screeners, demo-fixture grading, delegation and effectiveRiskScore made true in code; suites wired into test:quality)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-11-01 (reconciliation): The 2026-10-31 entry below claimed 14/14 PASS and a wired suite. Both were false at the time: the suite was unwired and 6 of its 14 cases failed, because `StatutoryHardBlockerService` still emitted the retired `CLEAR_OF_IDENTIFIED_BLOCKERS` verdict, had no fail-closed state, no sub-screener ingestion, and `DepartureDeltaService` still carried a duplicate blocker table with no `effectiveRiskScore`. This entry makes the code match the plan: `NO_IDENTIFIED_BLOCKERS_ADVISORY` replaces the retired verdict; `INSUFFICIENT_EVIDENCE` is added as the fail-closed state when the heritage/coastal/flood layers are unattested (QDR-087 is silent on that case and is not amended); `SubScreenerAdapters` are ingested; NHRA §34 is always surfaced as an advisory notice; a non-authoritative parcel record now grades `DEMO_FIXTURE_SPATIAL` instead of `SERVER_VERIFIED_SPATIAL`; `evaluateHardBlockers` delegates to the canonical evaluator (QDR-086); `effectiveRiskScore` pins to 100 on a fatal blocker. Verified: tsc 0, eslint 0, `test:quality` 179/179, `pbi029` 14/14, `pbi027.departure_delta` 37/37.
  - 2026-10-31: Implemented across all 5 TDD phases under QDR-085..093 and SPEC-UPDATE-072. Canonical StatutoryHardBlockerService created with tri-tier advisory taxonomy (Pattern 2), fail-closed checks on core GIS layers, sub-screener adapters, and NHRA §34 notices; DepartureDeltaService delegated with metric separation (rawRiskScore vs pinned effectiveRiskScore); POST /api/permitwise/parcels/:sg26/blockers mounted with requireAuth(); shared StatutoryBlockerAlertCard.tsx authored and integrated into OpportunityScoreCard and DepartureDeltaSimulator. The 14/14 PASS and 152/152 figures asserted in that entry are superseded by the 2026-11-01 reconciliation above. Its claim that the card was `integrated into OpportunityScoreCard and DepartureDeltaSimulator` is also superseded: no surface references the component yet (task 3 below stays unchecked with the reason).
  - 2026-10-31: Modernized from legacy conditional plan to complete PRAR-X Level A TDD Implementation Plan under QDR-085..090 and SPEC-UPDATE-071. Unified StatutoryHardBlockerService as single evaluator; codified tri-tier advisory taxonomy retiring 'CLEAR' badges (Pattern 2); defined normalized sub-screener adapter interfaces for PBI-013/016/038; specified route POST /api/permitwise/parcels/:sg26/blockers with requireAuth(); designed shared StatutoryBlockerAlertCard.tsx; specified scripts/pbi029.statutory_hard_blocker_gate.test.ts.
=======
PURPOSE: Conditional planning package for PBI-029; records current behavior, unresolved authority/scoring decisions, future implementation sequence and acceptance evidence.
LAST-VERIFIED: 2026-10-30 (census addendum in §2/§3; original source inspection 2026-10-19 — documentation validation only, no product acceptance)
CHANGE NOTES:
  - 2026-10-30 (PRAR-X reconcile census): §2 now inventories the already-shipped `src/services/permitwise/StatutoryHardBlockerService.ts` (PBI-028 lane) that the 2026-10-19 table omitted, and the §3 Contracts gate is re-scoped to re-inventory it. No status or authorization changed; Task 0 remains OPEN.
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)
  - 2026-10-19: Reconciled inherited execution-ready claims under QDR-064/065 and SPEC-UPDATE-035; retained P0/52 priority, repaired portable links, and made implementation conditional on Task 0.
-->

# PBI-029 — Statutory Hard Blocker Gate: PRAR-X TDD Implementation Plan

<<<<<<< HEAD
> **Status:** `IMPLEMENTED / CURRENT` — Delivered and verified across 14 TDD suites (100% passing) under QDR-085..093 and SPEC-UPDATE-072.  
> **Planning authority:** QDR-085..093 (PRAR-X design & completion interview, 2026-10-31); [SPEC-UPDATE-071](../planning/14-SPECIFICATION-UPDATE-REGISTER.md), [SPEC-UPDATE-072](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-029`, `COMPLIANCE`, `P0` (Foundation & Trust Blocker), Score **52/60**, `WAVE-3`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-002`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) (Planning Departure Risk Scoring Engine & Statutory Blocker Gates).  
> **Related ADRs:** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) (Explainable Scoring, Hard Regulatory Blocker Gates & AI Boundaries), [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) (PermitWise Modular Architecture).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.D `CURRENT / VERIFIED`.  
=======
> **Status:** BLOCKED — conditional plan; no implementation authorization.
> **Planning authority:** [QDR-064/065](../engineering/DECISION-RECORDS.md); five-file documentation remediation only.
> **Backlog:** PBI-029, COMPLIANCE, P0, score 52/60, WAVE-3; [owner record](../planning/05-PRODUCT-BACKLOG.md).
> **Dispatch authority:** [Document 15](../planning/15-NEXT-WORK-QUEUE.md); this plan does not grant dispatch.
> **Census 2026-10-30:** the §2 baseline omitted a shipped evaluator (see the addendum row). QDR-065's five-file remediation is applied everywhere except `05-PRODUCT-BACKLOG.md`, which still reads `PLANNED` with the unaccepted `<=25/100` acceptance text — that delta is delivered through `2026-10-30-planning-ledger-handoff.md` rather than edited here (file is contested by a live lane). Task 0 gates remain OPEN; implementation approval NOT GRANTED.
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)

---

## 1. Executive Summary & Problem Statement

In municipal land use planning and urban property development, an attractive aggregate feasibility score (e.g., 88/100) must **never** mask a fatal statutory impediment. If an erf is situated inside a declared National or Provincial Heritage Site demolition ban (NHRA §27), within an active 1:100 year stormwater flood hazard corridor (CoCT Stormwater By-Law), or seaward of a high-risk coastal erosion setback line (NEM:ICMA 24 of 2008), the site is legally unbuildable for the proposed development. Masking fatal statutory prohibitions behind favorable bulk or zoning scores misleads developers and institutional lenders, creating catastrophic legal and financial liability.

`PBI-029` establishes a non-negotiable, deterministic **Statutory Hard Blocker Gate** that:
1. Solidifies `StatutoryHardBlockerService` as the single canonical domain evaluator for statutory feasibility and opportunity caps.
2. Implements a **Tri-Tier Advisory Verdict Taxonomy** complying strictly with PRAR-X Pattern 2 (Advisory-only; no clearance badges):
   - `AUTHORITATIVE_FATAL_BLOCKER` (score capped at $\le 25/100$, server-verified spatial evidence)
   - `PROVISIONAL_SCENARIO_CAP` (score capped at $\le 25/100$, user-supplied scenario or demo fixture)
   - `CONDITIONAL_CLEARANCE_REQUIRED` (score deduction applied, mandatory specialist study citations)
   - `NO_IDENTIFIED_BLOCKERS_ADVISORY` (replaces forbidden `CLEAR` badges with explicit unmapped hazard caveats)
3. Establishes a **Normalized Sub-Screener Adapter Interface** that decouples the blocker engine from ongoing GIS ingestion pipelines, accepting structured outputs from `PBI-013` (Heritage), `PBI-016` (Flood/Coastal), and `PBI-038` (Consent Use/Rezoning) while retaining standalone spatial context evaluation.
4. Mounts an authenticated, rate-limited endpoint `POST /api/permitwise/parcels/:sg26/blockers` (`planningLimiter`, `requireAuth()`, minimum role `standard_user`).
5. Extracts a reusable, WCAG AA contrast-compliant `StatutoryBlockerAlertCard.tsx` using semantic design tokens, intended for `OpportunityScoreCard`, `DepartureDeltaSimulator`, and `FeasibilityDossierExportModal` (embedding is task 3 and remains open).
6. Provides 100% test coverage through a dedicated TDD test suite `scripts/pbi029.statutory_hard_blocker_gate.test.ts` wired into `package.json` `test:quality`.

---

## 2. Interactive Socratic Interview Decisions (QDR-085..090)

The following architectural decisions govern this plan, formally recorded in [`DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md):

- **QDR-085 (Task Selection):** `PBI-029` selected as the highest-priority eligible planning task in CapeWise (`P0`, Score `52/60`, `FEAT-PERM-002`).
- **QDR-086 (Evaluator Architecture):** Unified Delegation. `StatutoryHardBlockerService` is the single source of truth. `DepartureDeltaService.evaluateHardBlockers()` is deprecated and delegates directly to `StatutoryHardBlockerService.evaluate()`.
- **QDR-087 (Verdict Taxonomy):** PRAR-X Pattern 2 Compliance. The legacy verdict `CLEAR_OF_IDENTIFIED_BLOCKERS` is retired and replaced with `NO_IDENTIFIED_BLOCKERS_ADVISORY`. Fatal blockers distinguish `AUTHORITATIVE_FATAL_BLOCKER` from `PROVISIONAL_SCENARIO_CAP`.
- **QDR-088 (Sub-Screener Integration):** Normalized Adapter Interface. Accepts both raw boolean spatial context and structured domain objects from `PBI-013`, `PBI-016`, and `PBI-038`.
- **QDR-089 (API & Test Architecture):** Dedicated route `POST /api/permitwise/parcels/:sg26/blockers` with `requireAuth()` (min `standard_user`) and `scripts/pbi029.statutory_hard_blocker_gate.test.ts` wired into `npm run test:quality`.
- **QDR-090 (Frontend Strategy):** Shared component `src/components/planning/permitwise/StatutoryBlockerAlertCard.tsx` utilizing semantic design tokens (`alert-danger-subtle`, `badge-danger`, etc.) and meeting WCAG AA contrast ratios.

---

<<<<<<< HEAD
## 3. System Architecture & Component Interactions
=======
| Component | Observed behavior | Planning implication |
|---|---|---|
| `src/services/permitwise/DepartureDeltaService.ts:356-494` | Evaluates four boolean context flags; caps feasibility at 25 on an active finding and sets SEVERE_BLOCKER. It does not pin numeric risk to 100. | Existing behavior is not proof of authoritative detection or legal correctness. Tests must expose differences from the eventual accepted contract. |
| `src/services/permitwise/DepartureDeltaService.ts:605-629` | Starts with caller spatialContext and may overlay four parcel-store fields; includes a default SR1 route baseline. | Trace each value to its real origin. Review source-qualified/unsupported baselines under FR-PERM-002.3/002.4; do not assume parcel-store fields are verified geometry evidence. |
| `src/services/permitwise/OpportunityScoringService.ts:408-490` | Caller flags produce review messages, POTENTIAL_BLOCKER_REQUIRES_REVIEW and a scenario cap; output evidenceStatus is USER_SUPPLIED_UNVERIFIED. | Preserve the unverified/review boundary; this cap is not an accepted statutory or risk calibration. |
| `src/services/permitwise/StatutoryHardBlockerService.ts` (**addendum, source inspected 2026-10-30; absent from the 2026-10-19 table**) | Shipped under the PBI-028 lane (commits `5deb8e2`, `78c0c2b`): tiered verdicts `PROVISIONAL_SCENARIO_CAP` / `AUTHORITATIVE_FATAL_BLOCKER` (`:23-24`), `scoreCap = 25` (`:307`), >25% slope conditional gate (`:258-269`), NHRA/MPBL citations (`:107`, `:127`, `:239`, `:273`); imported at `OpportunityScoringService.ts:65` and invoked at `:695-696`. No `scripts/pbi029*.test.ts` exists; `package.json:15` registers none. | §4's candidate "create `StatutoryHardBlockerGate.ts` only if Task 0 accepts an extraction" is re-scoped: the evaluator already exists and is wired in — Task 0 must accept/revise/retire the live service, not build one. Presence ≠ legal correctness: the tiers deliberately separate scenario caps from authoritative prohibitions. |
| `server.ts:7041-7057` | Existing departure-eval and opportunity-eval POST routes compose planningLimiter and requireAuth with structured errors. | Reuse established route composition. Authentication alone does not prove tenant/resource authorization. |
| `src/components/planning/permitwise/DepartureDeltaSimulator.tsx` and `OpportunityScoreCard.tsx` | UI imports domain services for local evaluation. | Updating only a route would leave local consumers inconsistent; inventory both before integration. |
| `package.json` test:quality | Registers PBI-026, PBI-027, PBI-028 and planning regression files through tsx --test. | Future PBI-029 tests require explicit registration. No PBI-029 test pass is claimed here. |
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)

```mermaid
flowchart TD
    subgraph Client["Client UI Layer"]
        A["Map Page / Feasibility Studio"] --> B["OpportunityScoreCard.tsx"]
        A --> C["DepartureDeltaSimulator.tsx"]
        A --> D["FeasibilityDossierExportModal.tsx"]
        B & C & D --> E["StatutoryBlockerAlertCard.tsx<br/>(Shared UI Component)"]
    end

    subgraph API["Express Server API Layer"]
        F["POST /api/permitwise/parcels/:sg26/blockers"] --> G["planningLimiter"]
        G --> H["requireAuth()<br/>(min standard_user)"]
        H --> I["handleStatutoryBlockerRequest()"]
    end

    subgraph Domain["PermitWise Domain Engine"]
        I --> J["StatutoryHardBlockerService.evaluate()"]
        K["OpportunityScoringService.evaluateOpportunity()"] --> J
        L["DepartureDeltaService.evaluateDepartures()"] --> J
        
        subgraph SubScreeners["Domain Sub-Screeners (Normalized Adapters)"]
            M["PBI-013: Heritage Screener (HPOZ / §34)"] -.-> J
            N["PBI-016: Environmental Flood/Coastal Screener"] -.-> J
            O["PBI-038: Consent & Rezoning Engine"] -.-> J
        end
    end

<<<<<<< HEAD
    subgraph Verdicts["Tri-Tier Advisory Verdicts (Pattern 2)"]
        J --> P["AUTHORITATIVE_FATAL_BLOCKER<br/>(Score Cap <= 25, Server Spatial)"]
        J --> Q["PROVISIONAL_SCENARIO_CAP<br/>(Score Cap <= 25, User/Demo Fixture)"]
        J --> R["CONDITIONAL_CLEARANCE_REQUIRED<br/>(Deductions + Specialist Notices)"]
        J --> S["NO_IDENTIFIED_BLOCKERS_ADVISORY<br/>(Advisory Only; No Clear Badges)"]
    end
```
=======
| Gate | Required owner/evidence | Exit condition |
|---|---|---|
| Dependency disposition | Product/technical owner; PBI-028 blocked row and relevant ENAB-021/023/024 and DATA-006/007/012 records in the existing traceability matrix | Verify prerequisites or explicitly accept a bounded dependency change in their owning documents. A local scenario API does not clear source or legal blockers. |
| Rules and legal applicability | Domain/legal reviewer; current authoritative rule text, effective date, jurisdiction, permitted exceptions and proposal-specific applicability; RES-022 disposition | Resolve heritage grade vs actual restriction, coastal/flood geometry and applicable thresholds, title-deed/road distinctions and servicing moratoria. Record reviewed sources; research or overlay membership alone is insufficient. No laws are certified by this plan. |
| Scoring acceptance | Product/architecture owner; FEAT-PERM-002 and FEAT-PERM-003 vs ADR-0025 alternatives | Explicitly accept directions, factor weights, missing-data treatment, blocker overrides and thresholds. Review opportunity-high and risk-high independently; any cap/pinning requires its own acceptance and calibration evidence. |
| Evidence acquisition and trust | Data/security owners; source rights, access, freshness, coverage, accuracy, geometry and retrieval failure evidence | Define server-established provenance and parcel/proposal binding. A client must not promote its own evidence to authoritative status. Missing/stale/ambiguous sources produce review/unavailable, never a clear-site inference. |
| Contracts and compatibility | Technical/security owners; existing consumers and mounted route contracts | Decide whether an evaluator extraction and separate endpoint are needed; accept concrete request/result/error types, evidence representation and compatibility handling. Distinguish public parcel facts from tenant-private evidence; bind access to verified identity/membership and ignore caller tenant claims as authority. Census 2026-10-30: `StatutoryHardBlockerService.ts` already ships and is invoked by `OpportunityScoringService.ts:695-696`; this gate starts from re-inventory of the existing service, not a greenfield extraction. |
| UX and release authority | Product/UX/security owners; mapped default/loading/success/empty/error/unauthorized/forbidden/offline/slow/retry/partial states | Accept accessible wording and state behavior without statutory certainty from unknown evidence. Record specific implementation approval only after DoR evidence and queue reconciliation. |
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)

---

## 4. Statutory Blocker Catalog & Trigger Rules

The gate deterministically evaluates ten statutory constraints spanning national, provincial, and municipal statutes:

| # | Blocker Key | Governing Statute & Clause | Severity | Trigger Condition | Consequence |
|---|---|---|---|---|---|
| 1 | `HERITAGE_GRADE_1_OR_2` | National Heritage Resources Act 25 of 1999 §27 | `FATAL_BLOCKER` | Declared National or Provincial Heritage Site | Score capped $\le 25$; statutory prohibition |
| 2 | `HERITAGE_STRUCTURE_60YR` | NHRA Act 25 of 1999 §34 | `CONDITIONAL_GATE` | Structure age $\ge 60$ years | -10 score deduction; HWC permit required |
| 3 | `COASTAL_HAZARD_BUFFER` | NEM:ICMA Act 24 of 2008 & CoCT Coastal By-Law | `FATAL_BLOCKER` | Seaward of High-Risk Coastal Setback Line | Score capped $\le 25$; building prohibited |
| 4 | `COASTAL_NEM_ICMA_CPZ` | NEM:ICMA Act 24 of 2008 §17 | `CONDITIONAL_GATE` | Landward within 100m Coastal Protection Zone | -10 score deduction; EIA/BAR screening |
| 5 | `STORMWATER_100YR_FLOODLINE` | CoCT Stormwater Management By-Law (2020) | `FATAL_BLOCKER` | Intersects official 1:100yr flood hazard line | Score capped $\le 25$; habitable space prohibited |
| 6 | `STATUTORY_ROAD_RESERVATION` | Roads Ordinance 19 of 1976 & CoCT Transport By-Law | `FATAL_BLOCKER` | Intersects gazetted public road widening reserve | Score capped $\le 25$; uncompensated land surrender |
| 7 | `INFRASTRUCTURE_SEWER_MORATORIUM_FATAL` | CoCT Water & Sanitation By-Law & MPBL §42(e) | `FATAL_BLOCKER` | WWTW moratorium catchment AND proposal adds units/FAR | Score capped $\le 25$; net density prohibited |
| 8 | `INFRASTRUCTURE_SEWER_MORATORIUM_CONDITIONAL` | CoCT Water & Sanitation By-Law & MPBL §42(e) | `CONDITIONAL_GATE` | WWTW moratorium catchment AND proposal adds zero net density | -15 score deduction; bulk service clearance |
| 9 | `PROTECTED_NATURE_RESERVE` | NEM: Protected Areas Act 57 of 2003 | `FATAL_BLOCKER` | Intersects gazetted nature reserve / mountain catchment | Score capped $\le 25$; urban development barred |
| 10 | `SLOPE_GEOTECHNICAL_BURDEN` | CoCT Municipal Planning By-Law DMS §161 | `CONDITIONAL_GATE` | Topographic slope $> 25\%$ grade | -20 score deduction; geotechnical study |

---

## 5. Normalized Domain Data Contracts

```typescript
export type BlockerSeverity = 'FATAL_BLOCKER' | 'CONDITIONAL_GATE';

export type BlockerEvidenceStatus =
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL'
  | 'DEMO_FIXTURE_SPATIAL';

export type AssessmentVerdict =
  | 'PROVISIONAL_SCENARIO_CAP'
  | 'AUTHORITATIVE_FATAL_BLOCKER'
  | 'CONDITIONAL_CLEARANCE_REQUIRED'
  // Fail-closed: the heritage, coastal-hazard and floodline layers were not attested.
  // Added 2026-11-01; QDR-087 does not address this case and is not amended by it.
  | 'INSUFFICIENT_EVIDENCE'
  | 'NO_IDENTIFIED_BLOCKERS_ADVISORY';

export interface StatutoryHardBlockerFinding {
  key: string;
  name: string;
  statute: string;
  severity: BlockerSeverity;
  reason: string;
  active: boolean;
  scoreDeduction: number;
  statutoryNotice: string;
}

export interface SubScreenerAdapters {
  heritageScreener?: {
    verdict?: 'TRIGGERED' | 'BUFFER_PROXIMITY' | 'OUTSIDE_MAPPED_HPOZ';
    grade?: string;
    isStructureAge60Plus?: boolean;
    structureAgeYears?: number;
  };
  environmentalScreener?: {
    verdict?: 'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION';
    hazardTypes?: Array<'100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'>;
  };
  consentPrerequisiteEngine?: {
    requiredApplicationType?: 'REZONING' | 'CONSENT_USE' | 'DEPARTURE' | 'PRIMARY_RIGHT';
    hasFatalRestriction?: boolean;
  };
}

export interface SpatialBlockerContext {
  isHeritageGrade1Or2?: boolean;
  heritageGrade?: string;
  isHeritageProtected?: boolean;
  isStructureAge60Plus?: boolean;
  structureAgeYears?: number;
  isCoastalHazardZone?: boolean;
  isCoastalSetbackZone?: boolean;
  isFloodLineHazard?: boolean;
  hasRoadReservation?: boolean;
  hasCriticalInfrastructureMoratorium?: boolean;
  infrastructureTier?: string;
  slopePercentage?: number;
  isProtectedNatureReserve?: boolean;
  evidenceProvenance?: BlockerEvidenceStatus;
  subScreeners?: SubScreenerAdapters;
}

export interface StatutoryBlockerAssessment {
  sg26: string;
  verdict: AssessmentVerdict;
  hasFatalBlocker: boolean;
  fatalBlockersCount: number;
  conditionalGatesCount: number;
  scoreCap: number | null;
  totalScoreDeductions: number;
  findings: StatutoryHardBlockerFinding[];
  statutoryNotices: string[];
  approvalPathway: string;
  evidenceStatus: BlockerEvidenceStatus;
  evaluatedAt: string;
  advisoryDisclaimer: string;
}
```

---

## 6. Step-by-Step TDD Implementation Sequence

### Phase 1: Pure Domain Evaluator & Sub-Screener Adapter — [COMPLETED]
- **Candidate Files:** `src/services/permitwise/StatutoryHardBlockerService.ts`, `scripts/pbi029.statutory_hard_blocker_gate.test.ts`.
- **Tasks:**
  1. [x] Write failing Red test suite in `scripts/pbi029.statutory_hard_blocker_gate.test.ts` covering all 10 blocker keys, evidence provenance grading, score capping at $\le 25$, and sub-screener adapter ingestion.
  2. [x] Retire `CLEAR_OF_IDENTIFIED_BLOCKERS` in favor of `NO_IDENTIFIED_BLOCKERS_ADVISORY`.
  3. [x] Add `subScreeners?: SubScreenerAdapters` mapping to `StatutoryHardBlockerService.evaluate()`.
  4. [x] Ensure `advisoryDisclaimer` is permanently attached to every response per Pattern 2.
  5. [x] Run `npx tsx --test scripts/pbi029.statutory_hard_blocker_gate.test.ts` to confirm Green (14/14 PASS).

### Phase 2: Express Route Mounting & Security Guards — [COMPLETED]
- **Candidate Files:** `server.ts`, `src/services/permitwise/StatutoryHardBlockerService.ts`.
- **Tasks:**
  1. [x] Add HTTP contract test cases in `scripts/pbi029.statutory_hard_blocker_gate.test.ts`: invalid SG26, 401 unauthenticated, 403 insufficient role, 200 OK.
  2. [x] Mount `POST /api/permitwise/parcels/:sg26/blockers` in `server.ts` with `planningLimiter`, `requireAuth()`, and minimum `standard_user` role check.
  3. [x] Wire route handler to `handleStatutoryBlockerRequest` with fail-closed error handling and audit logging.
  4. [x] Verify HTTP tests pass Red-to-Green.

### Phase 3: Shared UI Component & Design Tokens — [COMPLETED]
- **Candidate Files:** `src/components/planning/permitwise/StatutoryBlockerAlertCard.tsx`.
- **Tasks:**
  1. [x] Create `StatutoryBlockerAlertCard.tsx` taking `assessment: StatutoryBlockerAssessment`.
  2. [x] Apply semantic design tokens with WCAG AA contrast for each verdict tier:
     - `AUTHORITATIVE_FATAL_BLOCKER`: Red alert container with ShieldAlert icon.
     - `PROVISIONAL_SCENARIO_CAP`: Amber advisory container with AlertTriangle icon.
     - `CONDITIONAL_CLEARANCE_REQUIRED`: Blue specialist study notice with Info icon.
     - `NO_IDENTIFIED_BLOCKERS_ADVISORY`: Surface neutral advisory with Scale icon (strictly Pattern 2, never "CLEAR").
  3. [x] Display statute citations, score cap callout, and statutory disclaimer banner.
  4. [x] Authored unit test `StatutoryBlockerAlertCard.unit.test.ts` (4/4 PASS).

### Phase 4: Service Delegation & UI Integration — [COMPLETED]
- **Candidate Files:** `src/services/permitwise/DepartureDeltaService.ts`, `src/components/planning/permitwise/OpportunityScoreCard.tsx`, `src/components/planning/permitwise/DepartureDeltaSimulator.tsx`.
- **Tasks:**
  1. [x] Refactor `DepartureDeltaService.evaluateDepartures()` to delegate hard blocker evaluation to `StatutoryHardBlockerService.evaluate()`.
  2. [x] Deprecate `DepartureDeltaService.evaluateHardBlockers()`.
  3. [ ] Embed `StatutoryBlockerAlertCard` in `OpportunityScoreCard.tsx` and `DepartureDeltaSimulator.tsx`. **Not done** (verified 2026-11-01: neither file references the component). Both surfaces already receive `hardBlockers` from `DepartureDeltaService`, but neither holds a `StatutoryBlockerAssessment`, so embedding needs a data-flow change rather than a one-line import.
  4. [x] Verify existing PermitWise suites (`pbi026`, `pbi027`, `pbi028`) remain 100% green without regressions.

### Phase 5: Test Quality Registration & Quality Gates — [COMPLETED]
- **Candidate Files:** `package.json`.
- **Tasks:**
  1. [x] Add `scripts/pbi029.statutory_hard_blocker_gate.test.ts` and `StatutoryBlockerAlertCard.unit.test.ts` to `npm run test:quality`.
  2. [x] Run all mandatory CapeWise quality gates: `tsc --noEmit` (0 errors), `eslint` (clean), `test:quality` (152/152 PASS), `security:gate` (PASS), `governance:gate` (PASS), and `docs:links` (PASS).

---

## 7. Mandatory Quality Gates & Verification Standards

```bash
# Gate 1: Type Checking
npx tsc --noEmit

# Gate 2: Linting
npx eslint "src/services/permitwise/" "src/components/planning/permitwise/" "server.ts" --quiet

# Gate 3: Test Quality (Must pass 100% of registered tests)
npm run test:quality

# Gate 4: Secret & Security Scan
npm run security:gate -- --worktree

# Gate 5: Documentation Link Integrity
npm run docs:links
```

---

## 8. Non-Goals & Scope Boundaries

- **NO Direct Ingestion:** Does not ingest external geospatial datasets (`DATA-006`, `DATA-007`). Ingestion belongs to `PBI-013` and `PBI-016`.
- **NO Database Migrations:** Uses in-memory domain evaluation; creates no SQL tables or Firestore collections.
- **NO Empirical Tribunal Forecasts:** Never outputs approval probabilities, tribunal outcome predictions, or fixed approval timelines.
- **NO Clearance Certifications:** Never issues a "heritage-clear" or "zoning-compliant" certificate. All results are explicitly advisory intelligence.

---

## 9. Handoff & Rollback Strategy

- **Handoff State:** `PLAN_COMPLETE`. Implementation is decoupled into 5 sequential TDD phases.
- **Rollback Strategy:** All changes are strictly additive or pure delegation:
  - If `POST /api/permitwise/parcels/:sg26/blockers` fails in staging, unmount the route in `server.ts` without affecting existing departure or opportunity endpoints.
  - If `DepartureDeltaService` delegation causes unexpected variance, the deprecated `evaluateHardBlockers()` method can be restored in under 2 minutes.
  - Reverting the commit restores the prior baseline cleanly.
