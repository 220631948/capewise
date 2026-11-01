<!--
FILE: docs/plans/2026-10-31-pbi-031-consolidation-yield-delta-engine.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-031 (Consolidation Yield & Unutilized Bulk Delta Engine); defines mathematical GFA bulk lift, DMS 2015 erf-extent statutory caps, buildable footprint expansion, unutilized zoning headroom, 1,000m² rezoning threshold ladder (GR2/GR4/GB1), Development Charges (DC) statutory advisory, and REST endpoint POST /api/permitwise/assembly/consolidation-yield.
LAST-VERIFIED: 2026-10-31 (Authored via owner decisions QDR-120..125; strictly zero product code implemented)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-10-31: Authored authoritative PRAR-X Level A TDD Implementation Plan under QDR-120..125 and SPEC-UPDATE-080. Specifies multi-dimensional consolidation yield engine computing GFA bulk lift (+sqm, +%), buildable footprint expansion through internal setback dissolution, and dwelling unit yield under MPBL §35; dual-source built bulk headroom calculation (GIS footprint × storeys vs user override with PROVENANCE_ESTIMATED badge); context-aware rezoning ladder (GR2, GR4, MU1, GB1) unlocked at 1,000m² threshold; qualitative Development Charges advisory with unit basis; hybrid REST endpoint POST /api/permitwise/assembly/consolidation-yield; and comparative telemetry UI ConsolidationYieldCard.tsx. Implementation strictly BLOCKED pending intake authorization.
-->

# PBI-031 — Consolidation Yield & Unutilized Bulk Delta Engine: PRAR-X TDD Implementation Plan

> **Status:** `PLAN_COMPLETE` — Implementation strictly **BLOCKED** pending explicit owner implementation intake authorization.  
> **Planning authority:** QDR-120..125 (PRAR-X Socratic design interview, 2026-10-31); [`SPEC-UPDATE-080`](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-031`, `FEATURE`, `P2` (Development Opportunity Matrix), Score **40/60**, `WAVE-3`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) (Development Opportunity Matrix & Assembly Feasibility Engine).  
> **Prerequisite:** [`PBI-030`](2026-10-31-pbi-030-multi-parcel-cadastral-union.md) (Multi-Parcel Cadastral Union & Contiguity Evaluation).  
> **Related ADRs:** [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (Property Identity & Cadastral Subdivision Lineage), [`ADR-0020`](../decisions/ADR-0020-multi-tenant-intelligence-isolation.md) (Multi-Tenant Intelligence Isolation).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §4 `LATER` (gated on intake approval).  

---

## 1. Executive Summary & Problem Statement

When property developers assemble adjacent cadastral erven in Cape Town, their commercial feasibility rests on **statutory consolidation yield uplift**:
1. **Tiered Erf-Extent Floor Space Caps in DMS 2015:** In Single Residential (`SR1`), permissible floor space is capped by erf area bands (DMS 2015 Item 21). An individual 600m² erf is capped at $450\text{ m}^2$ (floor factor 0.75). Two 600m² erven held separately yield only $900\text{ m}^2$ in total. When formally consolidated into a single 1,200m² erf, the statutory cap lifts to $1,500\text{ m}^2$ (floor factor 1.0), yielding $1,200\text{ m}^2$ permissible GFA—an immediate statutory **bulk lift of $+300\text{ m}^2$ ($+33.3\%$)** without any rezoning application!
2. **Internal Setback Dissolution & Footprint Expansion:** On two separate 600m² erven, common boundary building setbacks of 1.5m on each side create a 3.0m wide sterile building corridor along the shared boundary line. Consolidation extinguishes this internal setback (DMS Item 22), transforming two fragmented building envelopes into a single contiguous footprint that increases buildable ground area by 30–50%.
3. **Threshold-Triggered Rezoning Uplift:** Crossing statutory plot size thresholds (notably $1,000\text{ m}^2$) unlocks eligibility for higher-density schemes under the Municipal Planning By-Law (MPBL), including General Residential (`GR2` for low-density flats/townhouses, `GR4` for high-density apartments) and Mixed Use (`MU1`/`GB1`).
4. **Zoning Headroom (Unutilized Bulk Delta):** Investors require automated calculation of unutilized bulk (`Statutory Permissible Bulk - Current Built Bulk`) across assembled erven to quantify site densification headroom.

`PBI-031` delivers a mathematical consolidation yield engine:
- Computes multi-dimensional consolidation lift: GFA bulk delta (+sqm, +%), buildable footprint expansion, and maximum dwelling unit yield under MPBL §35.
- Evaluates existing built bulk and zoning headroom using dual sources (GIS footprints $\times$ storeys with `PROVENANCE_ESTIMATED` badge vs user-supplied overrides).
- Generates a context-aware **Rezoning Opportunity Ladder** (`GR2`, `GR4`, `MU1`, `GB1`) when site extent crosses $1,000\text{ m}^2$.
- Flags statutory **Development Charges (DCs)** obligations with an advisory unit basis.
- Exposes authenticated endpoint `POST /api/permitwise/assembly/consolidation-yield` and client visualizer `ConsolidationYieldCard.tsx`.

---

## 2. Architecture & Decision Records (`QDR-120`..`125`)

```mermaid
flowchart TD
    A["Client UI / AssemblyStudio"] -->|"1. POST /api/permitwise/assembly/consolidation-yield"| B["Express Gateway (server.ts)"]
    B -->|"2. requireAuth() + planningLimiter"| C["ConsolidationYieldService.evaluateYield()"]
    
    subgraph "Consolidation Yield Pipeline"
        C --> S1["1. Resolve As-Is Baseline (Sum of Individual Parcels GFA, Footprints, Units)"]
        S1 --> S2["2. Compute Consolidated Site Envelope (DMS 2015 Tiered Area Rules)"]
        S2 --> S3["3. Compute Net Consolidation Lift (+GFA m², +GFA %, +Footprint m², +Units)"]
        S3 --> S4["4. Zoning Headroom Calculation (Permissible GFA - Current Built Bulk)"]
        S4 --> S5["5. 1,000m² Rezoning Opportunity Ladder (GR2, GR4, MU1, GB1 Scenarios)"]
        S5 --> S6["6. Statutory Development Charges Advisory (MPBL Item 139)"]
    end
    
    S6 -->|"3. 200 OK (ConsolidationYieldResult)"| A
```

### Codified Decisions
- **`QDR-120` (Multi-Dimensional Lift):** Consolidation yield calculation encompasses Gross Floor Area (GFA) bulk delta (+sqm, +%), buildable footprint expansion (eliminating internal common boundary setbacks), and maximum dwelling unit yield (primary dwelling + secondary dwellings under MPBL §35).
- **`QDR-121` (Dual-Source Built Bulk & Zoning Headroom):** Unutilized zoning headroom is calculated as `maxPermissibleGfa - currentBuiltGfa`. Baseline `currentBuiltGfa` is estimated from GIS building polygon footprints $\times$ estimated storeys, badged with `PROVENANCE_ESTIMATED`. User-provided actual floor space overrides are supported and prioritized.
- **`QDR-122` (Context-Aware Rezoning Ladder):** When consolidated site extent crosses $1,000\text{ m}^2$, the engine automatically benchmarks the site against higher-density zoning options: `GR2` (flats, floor factor 1.0, 15m), `GR4` (high-density, floor factor 1.5, 24m), `MU1` (mixed use, floor factor 1.5, 15m), and `GB1` (general business, floor factor 1.5, 15m), displaying required rezoning application types.
- **`QDR-123` (Flexible Input Contract):** `POST /api/permitwise/assembly/consolidation-yield` accepts either an inline array of parcel inputs, an `AssemblyEvaluationResult` from `PBI-030`, or a saved `assemblyId` from `ENAB-020`.
- **`QDR-124` (Development Charges Advisory):** Implements a qualitative statutory advisory (`DEVELOPMENT_CHARGES_APPLICABLE`) citing MPBL Item 139, categorizing required municipal engineering contributions (water, sewer, transport, stormwater, electricity) and quantifying the net additional GFA/units serving as the assessment basis.
- **`QDR-125` (Comparative Telemetry Card):** Visual telemetry card `ConsolidationYieldCard.tsx` rendering side-by-side comparative metrics (Individual Erven Baseline vs Consolidated Assembly), animated percentage lift badges, unutilized headroom progress gauges, and an expandable rezoning scenario ladder.

---

## 3. Data Contracts & Type Definitions

```typescript
// src/services/permitwise/types/consolidationYield.ts

import type { AssemblyEvaluationResult, CadastralParcelInput } from './cadastralAssembly';

export interface ConsolidationYieldRequest {
  assemblyId?: string;
  assemblyEvaluation?: AssemblyEvaluationResult;
  parcels?: CadastralParcelInput[];
  options?: {
    customBuiltFloorSpaceSqm?: number;
    parkingZone?: 'Standard' | 'PT1' | 'PT2';
  };
}

export interface BaselineParcelYield {
  sg26: string;
  erfNumber: string;
  areaSqm: number;
  zoningCode: string;
  permissibleGfaSqm: number;
  floorFactor: number;
  maxCoverageSqm: number;
  maxDwellingUnits: number;
  estimatedBuiltGfaSqm: number;
}

export interface ConsolidatedEnvelopeYield {
  consolidatedAreaSqm: number;
  primaryZoningCode: string;
  permissibleGfaSqm: number;
  effectiveFloorFactor: number;
  maxCoverageSqm: number;
  maxDwellingUnits: number;
  internalSetbacksEliminatedMeters: number;
  footprintExpansionSqm: number;
}

export interface ConsolidationDeltaMetrics {
  gfaLiftSqm: number;
  gfaLiftPercent: number;
  coverageLiftSqm: number;
  coverageLiftPercent: number;
  dwellingUnitsLift: number;
  totalUnutilizedHeadroomSqm: number;
  headroomUtilizationPercent: number;
}

export interface RezoningOpportunityOption {
  targetZoningCode: 'GR2' | 'GR4' | 'MU1' | 'GB1';
  targetZoningName: string;
  permissibleGfaSqm: number;
  gfaGainOverConsolidatedSqm: number;
  maxHeightMeters: number;
  maxCoveragePercent: number;
  applicationType: 'SECTION_42_REZONING' | 'CONSENT_USE';
  planningPolicyPrecedent: string;
}

export interface DevelopmentChargesAdvisory {
  applicable: boolean;
  code: 'DEVELOPMENT_CHARGES_APPLICABLE';
  title: string;
  message: string;
  policyCitation: string;
  netAdditionalGfaSqm: number;
  netAdditionalDwellingUnits: number;
  affectedInfrastructureCategories: Array<'WATER' | 'SEWER' | 'ROADS_AND_TRANSPORT' | 'STORMWATER' | 'SOLID_WASTE'>;
}

export interface ConsolidationYieldResult {
  asIsIndividualSummary: {
    parcelCount: number;
    totalAreaSqm: number;
    sumPermissibleGfaSqm: number;
    sumMaxCoverageSqm: number;
    sumDwellingUnits: number;
    totalEstimatedBuiltGfaSqm: number;
    parcels: BaselineParcelYield[];
  };
  consolidatedSummary: ConsolidatedEnvelopeYield;
  delta: ConsolidationDeltaMetrics;
  rezoningLadder: RezoningOpportunityOption[];
  thresholdsUnlocked: {
    crosses1000Sqm: boolean;
    crosses2000Sqm: boolean;
    unlockedOptionsSummary: string[];
  };
  developmentCharges: DevelopmentChargesAdvisory;
  evaluatedAt: string;
}
```

---

## 4. Four-Phase TDD Implementation Plan

### Phase 1: Consolidation Yield Calculation Engine
- **File:** `src/services/permitwise/ConsolidationYieldService.ts`
- **TDD Test Suite:** `scripts/pbi031.consolidation_yield.test.ts`
- **Tasks:**
  1. Implement `calculateIndividualBaseline(parcels: CadastralParcelInput[])`: Evaluate each parcel under DMS 2015 Item 21 tiered caps to compute baseline GFA, coverage, and unit capacity.
  2. Implement `calculateConsolidatedEnvelope(totalAreaSqm, primaryZoning, parcels)`: Apply DMS 2015 rules to the consolidated site extent (e.g. 1,200m² SR1 erf gets 1,200m² GFA, lifting the 450m² individual cap).
  3. Implement `computeYieldDelta(baseline, consolidated)`: Calculate GFA lift (+sqm, +%), footprint expansion, unit delta, and unutilized zoning headroom.
  4. Implement `evaluateRezoningLadder(consolidatedAreaSqm, baseZoning)`: When area $\ge 1,000\text{ m}^2$, evaluate `GR2`, `GR4`, `MU1`, and `GB1` uplift scenarios.
  5. Implement `evaluateDevelopmentCharges(delta)`: Generate qualitative DC statutory advisory with affected infrastructure categories and net additional GFA basis.

### Phase 2: Express Consolidation Route & Input Normalization
- **File:** `server.ts` & `src/services/permitwise/ConsolidationYieldService.ts`
- **Route:** `POST /api/permitwise/assembly/consolidation-yield`
- **Tasks:**
  1. Mount `POST /api/permitwise/assembly/consolidation-yield` in `server.ts`.
  2. Guard route with `planningLimiter` (30 req/min) and `requireAuth({ structuredErrors: true })`.
  3. Support hybrid invocation payloads (inline parcels array, `PBI-030` evaluation object, or `assemblyId`).
  4. Return `200 OK` with `ConsolidationYieldResult` envelope and structured error responses on invalid input.

### Phase 3: Comparative Client Telemetry Card (`ConsolidationYieldCard.tsx`)
- **File:** `src/components/planning/permitwise/ConsolidationYieldCard.tsx`
- **TDD Test Suite:** `src/components/planning/permitwise/__tests__/ConsolidationYieldCard.unit.test.ts`
- **Tasks:**
  1. Author React component receiving `ConsolidationYieldResult`.
  2. Style using semantic tokens (`surface-50..900`, `primary-teal`, `accent-amber`) and WCAG AA contrast.
  3. Render side-by-side comparative telemetry: "As-Is Baseline" vs "Consolidated Envelope".
  4. Display percentage lift pills (+33% GFA, +45% Footprint) and unutilized headroom progress bar.
  5. Provide expandable "Rezoning Opportunity Ladder" tabs showcasing `GR2`, `GR4`, and `GB1` potentials.
  6. Display Development Charges advisory callout with infrastructure categories.

### Phase 4: Full Quality Gates, Regression Testing & Wiring
- **Tasks:**
  1. Wire `scripts/pbi031.consolidation_yield.test.ts` and `ConsolidationYieldCard.unit.test.ts` into `package.json:test:quality`.
  2. Run full gate suite: `tsc --noEmit`, `eslint`, `npm run test:quality`, `security:gate`, `governance:gate`, `docs:links`, `docs:specs`.
  3. Verify zero regressions across existing test suites.

---

## 5. Negative Scenarios & Edge Cases

| Scenario | Input Condition | Expected System Behavior |
|---|---|---|
| **No Consolidation Bonus** | Two parcels whose combined extent stays within the same DMS cap bracket (e.g. two 150m² erven = 300m²). | `gfaLiftSqm: 0`, `gfaLiftPercent: 0%`, footprint expands through internal setback elimination only. |
| **Below 1,000m² Threshold** | Consolidated area is 850m² (< 1,000m²). | `crosses1000Sqm: false`, rezoning ladder flags that site extent does not meet standard 1,000m² threshold for GR2/GR4 without departures. |
| **Missing Built Area** | User does not supply custom built GFA. | System estimates built GFA from GIS footprint $\times$ storeys, badging value with `PROVENANCE_ESTIMATED`. |
| **Fully Utilized Bulk** | Existing building already consumes 100% of permissible GFA. | `totalUnutilizedHeadroomSqm: 0`, headroom utilization bar renders 100% full. |
| **Single Parcel Submitted** | Request contains only 1 parcel. | Rejection with `400 Bad Request` (`CONSOLIDATION_REQUIRES_MULTIPLE_PARCELS`). |
| **Unauthenticated Request** | Request submitted without valid Bearer token. | Rejection with `401 Unauthorized` (`UNAUTHENTICATED`). |

---

## 6. Acceptance Criteria (Definition of Done)

1. `GIVEN` an assembly of two `SR1` parcels (600m² each) consolidating into 1,200m²
   `WHEN` evaluated by `POST /api/permitwise/assembly/consolidation-yield`
   `THEN` outputs `asIsIndividualSummary.sumPermissibleGfaSqm: 900m²`, `consolidatedSummary.permissibleGfaSqm: 1200m²`, and `delta.gfaLiftSqm: 300m² (+33.3%)`.
2. `AND` displays buildable footprint expansion resulting from internal common boundary setback elimination.
3. `AND` computes maximum dwelling unit yield lift under MPBL §35.
4. `AND` when consolidated area $\ge 1,000\text{ m}^2$, outputs rezoning opportunities for `GR2`, `GR4`, `MU1`, and `GB1`.
5. `AND` attaches qualitative statutory Development Charges notice (`DEVELOPMENT_CHARGES_APPLICABLE`) citing MPBL Item 139 with net additional GFA basis.
6. `AND` calculates unutilized zoning headroom using dual-source estimation badged with `PROVENANCE_ESTIMATED`.
7. `AND` all quality gates pass: `tsc --noEmit`, `eslint`, `npm run test:quality`, `security:gate`, `governance:gate`.
