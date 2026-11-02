<!--
FILE: docs/planning/2026-10-31-pbi-038-consent-engine-spec.md
PURPOSE: Comprehensive architectural and technical specification for PBI-038 / FEAT-PERM-001 (Automated Consent Use & Rezoning Prerequisite Engine with dual citations, fail-closed coverage, scale condition evaluation, and authenticated route).
LAST-VERIFIED: 2026-10-31 (PLAN_DRAFT mode authoring; zero product code modifications; PBI-038 remains BLOCKED).
AUTHORITY: High (Planning & Architecture Specification). Parent Feature: FEAT-PERM-001. Governed by Decision QDR-087 and DEC-PERM038-01..19.
CHANGE NOTES:
  - 2026-10-31: Authored complete architectural and technical specification resolving Task 0 gates G-0.1..G-0.5, precedence and verdict model, structured dual-citation schema, fail-closed coverage, route contract (/api/permitwise/parcels/:sg26/prerequisite-eval), and 10-scenario TDD test suite. PBI-038 remains BLOCKED.
-->

# Architectural & Technical Specification — `PBI-038`: Automated Consent Use & Rezoning Prerequisite Engine (`FEAT-PERM-001`)

> **Document Status: PLAN_DRAFT & IMPLEMENTATION-READY (NON-DISPATCHABLE)**  
> This specification defines the complete architectural contracts, mathematical verdict models, gate resolutions, and test plans for PBI-038. In accordance with CapeWise governance (`AGENTS.md` §18 and §21), authoring this specification **does not authorize code execution or promote queue status**. `PBI-038` remains strictly in `§1.D BLOCKED` in `docs/planning/15-NEXT-WORK-QUEUE.md` until explicit human owner authorization naming this specification is issued.

---

## 1. Document Control & Governance Summary

| Field | Value |
|---|---|
| **Specification ID** | `SPEC-2026-10-31-PBI-038-CONSENT-PREREQUISITE-ENGINE` |
| **Parent Feature** | [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) (Level B; Status: `PARTIAL`) |
| **Backlog Work Item** | `PBI-038` — `P1`, Score `44/60`, `WAVE-3`, `FEAT-PERM-001` (Queue `§1.D BLOCKED`) |
| **Governing Decisions** | `QDR-087`, `DEC-PERM038-01` through `DEC-PERM038-19`, `DEC-016` (re-minted identity) |
| **Related ADRs** | [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) (**Proposed, NOT approved**); [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) |
| **Governing Risks & Research** | `RISK-019` (2026 MPBL Amendment By-law), `RISK-012` (divergent DMS schedules), `RES-022` (Statutory Disclaimer Framework; `RESEARCH_REQUIRED`) |
| **Test Runner Mandate** | `tsx --test` (`node:test` + `node:assert/strict`), registered in `package.json` `test:quality` |
| **Target Route** | `POST /api/permitwise/parcels/:sg26/prerequisite-eval` |
| **Feature Flag** | `PERMITWISE_PREREQUISITE_ENGINE_ENABLED` (Default: `false`) |
| **Implementation Authority** | `PLAN_DRAFT` / `NOT_AUTHORIZED` (Production code untouched; queue position unchanged) |

---

## 2. Context, Problem Statement & Scope Boundaries

### 2.1 The Operational Problem

CapeWise users (property developers, town planners, and conveyancers) require deterministic, auditable answers to a core regulatory question:
> *"Given an erf with base zoning $Z$, if I intend to establish land use concept $U$ at scale $S$, what municipal land use application must be lodged under the City of Cape Town Municipal Planning By-Law (MPBL), and what statutory submission checklist is required?"*

Existing capabilities in the repository suffer from four architectural deficiencies:
1. **Client-Side Fragility:** The existing `matchLandUseIntent` ([`dms2015RulesMatrix.ts:842`](../../src/services/permitwise/dms2015RulesMatrix.ts)) executes in the browser (`PermitRightsMatrixView.tsx:95`). Its findings are advisory only, not machine-auditable, and cannot be incorporated into formal feasibility dossiers.
2. **Scale Blindness:** Conditions are stored as unparsed free text (`string[]`). A "guest house (6 rooms)" cannot be distinguished from a "guest house (12 rooms)" or a "bed and breakfast (3 rooms)", creating misleading compliance conclusions.
3. **Dangerous Fail-Open Defaults:** In `matchLandUseIntent`, any unmapped query or unsupported zone falls through to `REZONING_REQUIRED` with `Section 42(a)` as an assumed default. Unknown concepts (such as "helipad") or unlisted zones are reported as requiring rezoning rather than being flagged as unassessed or insufficient evidence.
4. **Lack of Procedural Evidence:** Existing matching returns no structured submission checklist and fails to distinguish between the procedural application type (MPBL s42) and the scheme rights reference (DMS Item clause).

### 2.2 Scope Boundaries

#### In Scope (When Implementation is Formally Authorized)
- **Schedule Repository Seam (`DmsScheduleRepository.ts`):** Interface abstraction and in-memory implementation wrapping `DMS_2015_RULES_MATRIX` without requiring a new database table.
- **Scale Condition Modeling (`dms2015RulesMatrix.ts`):** Addition of `DmsScaleCondition` and `scaleConditions` array to `DmsUseEntry`; extraction of `resolveStatutoryUseName()`.
- **Verdict & Precedence Engine (`ConsentPrerequisiteService.ts`):** Implementation of deterministic precedence rules, scale condition evaluation, and fail-closed coverage checks.
- **Curated Submission Checklist (`consentPrerequisiteChecklist.ts`):** Versioned, citation-backed checklist items tagged with explicit provenance (`CHECKLIST_PROVENANCE.status = 'CURATED_UNVERIFIED'`).
- **Authenticated Endpoint (`server.ts`):** Dedicated route `POST /api/permitwise/parcels/:sg26/prerequisite-eval` protected by `requireAuth()`, `planningLimiter`, and server feature flag.
- **Client UI Integration (`PermitRightsMatrixView.tsx`):** Debounced authenticated API invocation, 10 UI state transitions, and expandable dual-citation cards.
- **Deterministic Automated Tests (`scripts/pbi038.consent_prerequisite.test.ts`):** 10 exhaustive TDD scenarios asserting exact status discriminations, citations, and security boundaries.

#### Out of Scope
- Numeric departure deltas, building height, boundary setbacks, coverage percentages, and FAR variance math (strictly owned by `PBI-027`).
- Environmental, heritage, and infrastructure hard blockers (strictly owned by `PBI-029`).
- Opportunity and development scoring algorithms (strictly owned by `PBI-028`).
- Direct database migrations (Drizzle/PostgreSQL) or creating a physical `dms_zoning_schedules` table.
- Automated statutory monitoring of future municipal gazette notices (strictly owned by `PBI-035`).
- Unauthenticated guest exposure of consent schedules or commercial checklists.

---

## 3. Resolution of Task 0 Gates (G-0.1 through G-0.5)

Before engineering intake, five prerequisite governance gates defined in `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE` were analyzed. Their technical resolutions are codified below:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                           Task 0 Governance Gates                               │
├─────────┬───────────────────────────────┬───────────────────────────────────────┤
│ Gate ID │ Core Governance Focus         │ Technical & Statutory Resolution      │
├─────────┼───────────────────────────────┼───────────────────────────────────────┤
│ G-0.1   │ 2026 MPBL Amendment Diff      │ Confirmed zero use-row modifications;  │
│         │ (RISK-019)                    │ Version: DMS-2015+2026-amendment      │
│ G-0.2   │ 12-Zone Review & Vocab Align  │ Aliased R1/R2 <-> SR1/SR2;            │
│         │ (SR1..GI2)                    │ Bounded guest-house condition ceiling │
│ G-0.3   │ Checklist Legal Review        │ Provenance: CURATED_UNVERIFIED        │
│         │ (RES-022)                     │ Flagged pending SACPLAN review        │
│ G-0.4   │ ADR-0017 / RES-022 Non-Rel    │ In-memory DmsScheduleRepository seam; │
│         │ (Proposed Architecture)       │ No database migration reliance        │
│ G-0.5   │ Vocabulary Reconciliation     │ Machine: CONSENT_REQUIRED             │
│         │ (CONSENT_USE_REQUIRED syn)    │ Display: "Consent Use Required"       │
└─────────┴───────────────────────────────┴───────────────────────────────────────┘
```

### 3.1 Gate G-0.1: 2026 MPBL Amendment Diff Analysis (`RISK-019`)
- **Statutory Context:** The City of Cape Town Municipal Planning Amendment By-law, 2026 came into operation in part on 2026-09-11, with further commencement scheduled for 2026-12-01 (`Provincial Gazette 2026/116`, `SRC-058`).
- **Forensic Verification:** Analysis of `SRC-062` (Departmental consolidation of Schedule 3 DMS 2015) identified 19 annotations referencing the 2026 Amendment By-law. None of these amendments modifies the primary, additional, or consent use lists in Items 21, 26, 34, 39, 46, 48, 50, 55, 59, 63, 67, or 74 for the 12 covered base zones.
- **Operational Resolution:** The statutory schedule baseline is registered as:
  ```ts
  export const DMS_SCHEDULE_VERSION = 'DMS-2015+2026-amendment@2026-10-26-provisional';
  ```
  A mandatory re-verification checkpoint is scheduled for **2026-12-01**. Any post-commencement change to statutory use rows will be executed as a dedicated, reviewed matrix patch, never as an unreviewed side effect.

### 3.2 Gate G-0.2: 12-Zone Use-Table Review & Vocabulary Alignment
The 12 canonical zones governed by the engine are:
`SR1`, `SR2`, `GR1`, `GR2`, `GR4`, `GB1`, `GB4`, `GB7`, `MU1`, `MU2`, `GI1`, `GI2`.

- **Live Zoning Vocabulary Alignment (`SRC-063`):**
  The production CoCT GIS cadastral and zoning layer emits zone codes `R1` and `R2`. Under the 2025 MPBL amendments, the scheme headings were formally amended to "Residential Zoning 1: Conventional Housing" (`R1`) and "Residential Zoning 2: Incremental Housing" (`R2`). In-memory matrix keys historically used `SR1` and `SR2`.
  *Resolution:* The schedule repository adapter implements a bidirectional normalization mapping:
  $$\text{Input: } 'R1' \longleftrightarrow 'SR1', \quad \text{Input: } 'R2' \longleftrightarrow 'SR2'$$
  Both `R1` and `SR1` resolve to the identical statutory ruleset. An unmapped zoning code never silently defaults to residential; it fails closed to `coverage.zoneCovered: false`.

- **Correction of Mis-Tiered Residential Uses:**
  In the historical matrix, "Home occupation" and "Open space" were incorrectly coded as primary rights in `SR1`. Under gazetted Item 21(a)–(c):
  - *Home occupation* is an **Additional Use Right** (Item 21(b)).
  - *Open space* is a **Consent Use** (Item 21(c)).
  - *Shelter* in `SR2` is an **Additional Use Right** (Item 26(b)).
  The engine uses the corrected statutory tier mappings, preventing false claims of primary entitlement.

- **Guest-House Scale Condition Ceiling:**
  Gazetted DMS Item 24(a) defines a Bed and Breakfast establishment as maximum 3 guest bedrooms and maximum 6 paying guests. Item 21(c) lists "Guest house" as a consent use. In gazetted planning law, a guest house is defined as lodging that *exceeds* the B&B limit; no statutory 6-room upper ceiling exists in Schedule 3. However, municipal planning guidelines treat guest houses with >6 guest rooms as commercial hotel/boarding house operations requiring rezoning.
  *Resolution:* The engine models `guest_rooms` with a condition threshold (`max: 6`). When a concept exceeds 6 rooms, the engine flags a `DEPARTURE_REQUIRED` pathway under `basis: 'USE_SCALE_CEILING'`. When scale is omitted, the engine returns `status: 'AMBIGUOUS'`.

### 3.3 Gate G-0.3: Curated Checklist Legal Review Protocol (`RES-022`)
- Under research item `RES-022`, submission checklists must not be represented to commercial users as definitive legal requirements without SACPLAN legal review.
- All checklist payloads emitted by the engine include a machine-readable provenance block:
  ```ts
  export const CHECKLIST_PROVENANCE = {
    status: 'CURATED_UNVERIFIED' as const,
    version: '1.0.0',
    statutoryBasis: 'CoCT MPBL 2015 s42 & City Standard Application Protocols',
    legalReviewStatus: 'PENDING_SACPLAN_COUNSEL_REVIEW',
    reviewedAt: null,
    reviewer: null,
    advisoryNotice: 'Indicative checklist for screening purposes only. Does not replace formal pre-application consultation under MPBL s39.'
  };
  ```
  Checklists are served only to authenticated users and remain excluded from cryptographic dossier sealing until G-0.3 is formally signed off.

### 3.4 Gate G-0.4: Non-Reliance on Proposed ADR-0017 / RES-022
- `ADR-0017` (PermitWise Modular Architecture) proposes dynamic plugin microservices and an external database table (`dms_zoning_schedules`). `ADR-0017` is **Proposed, not approved**.
- *Resolution:* PBI-038 introduces **zero database migrations** and **no new tables**. It introduces a local TypeScript interface `DmsScheduleRepository` implemented in-memory via `InMemoryDmsScheduleRepository`. This decouples the service from `dms2015RulesMatrix.ts` without violating architectural boundaries. `RES-022` remains open and tracked.

### 3.5 Gate G-0.5: Reconciliation of `CONSENT_USE_REQUIRED` vs `CONSENT_REQUIRED`
- **Architectural Ruling:** The canonical machine enum across all types, interfaces, schemas, and API responses is strictly:
  $$\mathbf{RegulatoryStatus} \ni \texttt{'CONSENT\_REQUIRED'}$$
  This preserves compatibility with `dms2015RulesMatrix.ts:85`, `FEAT-PERM-001` FR-PERM-001.6, and existing test assertions.
- The term `CONSENT_USE_REQUIRED` is designated as a **display/marketing synonym only**. It must never appear as a raw enum value in the API or database layer.

---

## 4. Architectural Design & Component Decomposition

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                Architectural Data Flow                                  │
└─────────────────────────────────────────────────────────────────────────────────────────┘

   Client Browser (PermitRightsMatrixView)
             │
             │ [Bearer Token + POST JSON]
             ▼
   server.ts (/api/permitwise/parcels/:sg26/prerequisite-eval)
      ├── [requireAuth({ structuredErrors: true })]
      ├── [planningLimiter (60 req/min)]
      └── [Feature Flag Check: PERMITWISE_PREREQUISITE_ENGINE_ENABLED]
             │
             │ (Valid Request + SG26 Resolution)
             ▼
   ConsentPrerequisiteService.evaluatePrerequisites()
      ├── DmsScheduleRepository.getZone(zoneCode)
      │     ├── Coverage Verification (12 Canonical Zones)
      │     └── Alias Normalization (R1 <-> SR1, R2 <-> SR2)
      │
      ├── resolveStatutoryUseName(concept)
      │     ├── Canonical Use Match
      │     └── Keyword / Alias Disambiguation
      │
      ├── Pathway & Precedence Evaluator
      │     ├── Primary Permitted Right Check
      │     ├── Additional Use Right Check
      │     ├── Consent Use Right Check
      │     ├── Scale Condition Evaluation (guest_rooms, children, etc.)
      │     └── Precedence Ranker: REZONING > CONSENT > DEPARTURE > ADDITIONAL > PRIMARY
      │
      └── Checklist Generator (consentPrerequisiteChecklist)
            └── Attach Curated Items + CHECKLIST_PROVENANCE
             │
             ▼
   Structured JSON Response (ConsentPrerequisiteResult)
```

### 4.1 Component Responsibilities

1. **`DmsScheduleRepository` (`src/services/permitwise/DmsScheduleRepository.ts`):**
   - Encapsulates access to the statutory rules matrix.
   - Implements fail-closed zoning resolution: returns `null` for any zone outside the 12 verified zones (no synthetic fallback rules).
   - Normalizes zone codes (e.g. `R1` to `SR1`).

2. **`ConsentPrerequisiteService` (`src/services/permitwise/ConsentPrerequisiteService.ts`):**
   - Core domain orchestrator.
   - Performs input validation (SG26 formatting, concept presence, finite scale validation).
   - Resolves statutory land uses against zoning entitlement tiers.
   - Evaluates numeric scale conditions against incoming concept parameters.
   - Calculates the `primaryVerdict` using strict mathematical precedence.
   - Generates dual statutory citations for every generated pathway.

3. **`consentPrerequisiteChecklist` (`src/services/permitwise/consentPrerequisiteChecklist.ts`):**
   - Keyed library of standard municipal submission requirements for Consent Use, Rezoning, and Use-Level Departure applications.
   - Emits structured checklist items with statutory clause citations and procedural notes.

4. **Express Route Mount (`server.ts`):**
   - Exposes `POST /api/permitwise/parcels/:sg26/prerequisite-eval`.
   - Protects endpoint with `requireAuth()` and `planningLimiter`.
   - Enforces runtime feature flag `PERMITWISE_PREREQUISITE_ENGINE_ENABLED`.

---

## 5. Data Models, Types & Schema Definitions

All types are strictly exported from `src/services/permitwise/ConsentPrerequisiteService.ts` or `src/services/permitwise/dms2015RulesMatrix.ts`.

### 5.1 Core Domain Types

```typescript
import { DmsZoneCategory, RegulatoryStatus } from './dms2015RulesMatrix';

/**
 * Recognized numeric metrics for zoning scale condition evaluation.
 */
export type DmsScaleMetric = 
  | 'guest_rooms' 
  | 'bedrooms' 
  | 'floor_area_sqm' 
  | 'children'
  | 'occupants';

/**
 * Numeric scale boundaries defined under statutory scheme conditions.
 */
export interface DmsScaleCondition {
  metric: DmsScaleMetric;
  max?: number;
  min?: number;
  policyNote?: string;
  citation?: string;
}

/**
 * Machine verdict enumeration representing required municipal action.
 */
export type PrerequisiteVerdict =
  | RegulatoryStatus            // 'PRIMARY_RIGHT' | 'ADDITIONAL_USE' | 'CONSENT_REQUIRED' | 'REZONING_REQUIRED'
  | 'DEPARTURE_REQUIRED'
  | 'INSUFFICIENT_EVIDENCE';

/**
 * Structured statutory citation holding both procedural and scheme references.
 */
export interface StatutoryCitation {
  citation: string;             // e.g. "Section 42(i) Consent Use Application"
  sourceRef: string;            // e.g. "City of Cape Town MPBL s42(i)"
  statutoryVersion: string;     // e.g. "DMS-2015+2026-amendment@2026-10-26-provisional"
  retrievedAt: string;          // ISO 8601 Timestamp
}

/**
 * An individual entitlement pathway triggered by a development concept.
 */
export interface PrerequisitePathway {
  verdict: PrerequisiteVerdict;
  basis: 'USE_CLASSIFICATION' | 'USE_SCALE_CEILING';
  applicationType?: StatutoryCitation;
  schemeReference: StatutoryCitation;
  conditions?: string[];
  notes?: string;
}

/**
 * Procedural checklist item required for municipal land use submission.
 */
export interface ChecklistItem {
  id: string;
  label: string;
  description: string;
  required: boolean;
  citation: StatutoryCitation | null;
  guidanceNote?: string;
}

/**
 * Provenance envelope guarding curated submission checklists.
 */
export interface ChecklistProvenance {
  status: 'CURATED_UNVERIFIED' | 'LEGAL_VERIFIED';
  version: string;
  statutoryBasis: string;
  legalReviewStatus: string;
  reviewedAt: string | null;
  reviewer: string | null;
  advisoryNotice: string;
}

/**
 * Discriminated API response payload returned by the prerequisite engine.
 */
export interface ConsentPrerequisiteResult {
  status: 'CLASSIFIED' | 'AMBIGUOUS' | 'INSUFFICIENT_EVIDENCE';
  correlationId: string;
  sg26: string;
  zoning: {
    code: string;
    name: string;
    category: DmsZoneCategory;
  };
  concept: {
    inputQuery?: string;
    resolvedStatutoryUse?: string;
    matchedVia: 'CANONICAL' | 'ALIAS' | 'NONE';
  };
  primaryVerdict: PrerequisiteVerdict | 'AMBIGUOUS';
  pathways: PrerequisitePathway[];
  conditionAssessment?: 'SATISFIED' | 'EXCEEDED' | 'NOT_ASSESSABLE';
  checklist?: ChecklistItem[];
  checklistProvenance?: ChecklistProvenance;
  ambiguity?: {
    reason: 'UNKNOWN_INTENT' | 'MULTIPLE_USE_MATCHES' | 'CONDITION_ASSESSMENT_REQUIRED';
    details: string;
    candidates?: string[];
  };
  coverage: {
    zoneCovered: boolean;
    matrixZones: number;
    matrixVersion: string;
  };
  statutoryNotice: string;
  evaluatedAt: string;
}
```

---

## 6. Precedence & Verdict Resolution Engine Logic

### 6.1 Mathematical Precedence Hierarchy (`DEC-PERM038-03`)

When a proposed land use concept triggers multiple regulatory classifications or scale conditions, the overall `primaryVerdict` must represent the **most onerous regulatory requirement**.

The engine computes the primary verdict by applying the strict order relation:

$$\text{REZONING\_REQUIRED} \succ \text{CONSENT\_REQUIRED} \succ \text{DEPARTURE\_REQUIRED} \succ \text{ADDITIONAL\_USE} \succ \text{PRIMARY\_RIGHT}$$

```typescript
const VERDICT_SEVERITY_WEIGHT: Record<PrerequisiteVerdict, number> = {
  'REZONING_REQUIRED': 500,
  'CONSENT_REQUIRED': 400,
  'DEPARTURE_REQUIRED': 300,
  'ADDITIONAL_USE': 200,
  'PRIMARY_RIGHT': 100,
  'INSUFFICIENT_EVIDENCE': 0,
};

export function selectPrimaryVerdict(pathways: PrerequisitePathway[]): PrerequisiteVerdict {
  if (!pathways || pathways.length === 0) {
    return 'INSUFFICIENT_EVIDENCE';
  }
  return pathways.reduce((prev, curr) => 
    VERDICT_SEVERITY_WEIGHT[curr.verdict] > VERDICT_SEVERITY_WEIGHT[prev] 
      ? curr.verdict 
      : prev, 
    pathways[0].verdict
  );
}
```

### 6.2 Scale Condition Assessment Algorithm (`DEC-PERM038-15`)

When a statutory use entry defines numeric scale conditions (e.g. `guest_rooms`, `children`), the engine evaluates incoming parameters using the following state machine:

```
                  ┌──────────────────────────────┐
                  │ Does use define scaleConditions? │
                  └──────────────┬───────────────┘
                                 │
                 YES             │             NO
        ┌────────────────────────┴────────────────────────┐
        ▼                                                 ▼
┌──────────────────────────────┐               ┌───────────────────────┐
│ Is scale metric provided?     │               │ Direct Classification │
└───────┬──────────────────────┘               │ (Single Pathway)      │
        │                                      └───────────────────────┘
   YES  │  NO
   ┌────┴─────────────────────────────┐
   ▼                                  ▼
┌───────────────────────────┐   ┌───────────────────────────┐
│ Value <= max?             │   │ Emit status: 'AMBIGUOUS'  │
└───┬───────────────────────┘   │ reason:                   │
    │                           │ 'CONDITION_ASSESSMENT_    │
YES │ NO                        │  REQUIRED'                │
┌───┴───────────────┐           └───────────────────────────┘
▼                   ▼
SATISFIED:          EXCEEDED:
Emit base pathway   Emit base pathway (e.g. CONSENT)
(condition:         AND emit DEPARTURE_REQUIRED pathway
 'SATISFIED')       (basis: 'USE_SCALE_CEILING')
```

1. **Scale Not Provided:** If the statutory use defines a numeric boundary and the request contains no scale parameters, the engine **refuses to guess**. It returns:
   - `status: 'AMBIGUOUS'`
   - `primaryVerdict: 'AMBIGUOUS'`
   - `ambiguity.reason: 'CONDITION_ASSESSMENT_REQUIRED'`
   - `checklist: undefined` (no checklist emitted until ambiguity is resolved).
2. **Scale Within Bounds:** The primary pathway is emitted with `conditionAssessment: 'SATISFIED'`.
3. **Scale Exceeded:**
   - The primary use pathway (e.g. `CONSENT_REQUIRED`) is retained.
   - An additional pathway is generated with:
     - `verdict: 'DEPARTURE_REQUIRED'`
     - `basis: 'USE_SCALE_CEILING'`
     - `notes: 'Scale parameter exceeds statutory ceiling for this use category. Requires regulation departure under MPBL s42(b). Numeric variance calculations deferred to PBI-027.'`
   - By precedence, `primaryVerdict` becomes `CONSENT_REQUIRED` (severity 400 > 300) while explicitly surfacing the departure prerequisite.

### 6.3 Fail-Closed Zoning & Concept Coverage (`DEC-PERM038-09`)

To eliminate historical fail-open vulnerabilities:
- **Unsupported Base Zones:** If erf base zoning is outside the 12 covered zones (e.g. `TR1`, `OS2`, `AG`, `RISK_ZONE`):
  - Returns `status: 'INSUFFICIENT_EVIDENCE'`.
  - Sets `coverage.zoneCovered: false`.
  - Sets `primaryVerdict: 'INSUFFICIENT_EVIDENCE'`.
  - Leaves `pathways: []` and emits **no** `applicationType`.
  - **Invariable invariant:** Under no circumstance does an unsupported zone default to `REZONING_REQUIRED`.
- **Unknown Use Intent:** If a free-text query cannot be mapped to any statutory use in the matrix:
  - Returns `status: 'INSUFFICIENT_EVIDENCE'`.
  - Sets `concept.matchedVia: 'NONE'`.
  - Sets `ambiguity.reason: 'UNKNOWN_INTENT'`.
  - Does **not** classify as rezoning.

---

## 7. Dual-Citation Framework & Statutory Mapping (`DEC-PERM038-13`)

Every emitted pathway contains a structured dual citation separating municipal procedural authority from scheme rights authority:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Structured Dual Citation                        │
├──────────────────────────────────┬─────────────────────────────────────┤
│ 1. Application Type Citation     │ 2. Scheme Reference Citation        │
│    (MPBL Procedural Authority)   │    (DMS Substantive Rights Clause)  │
├──────────────────────────────────┼─────────────────────────────────────┤
│ Law: CoCT MPBL 2015 s42(i)       │ Scheme: CoCT MPBL Schedule 3 (DMS)  │
│ Type: Consent Use Application    │ Clause: Item 21(c) Consent Uses     │
│ Version: 2026-amendment-prov     │ Version: DMS-2015+2026-amendment    │
└──────────────────────────────────┴─────────────────────────────────────┘
```

### 7.1 Statutory Citation Matrix for Covered Zones

| Base Zone | Entitlement Tier | Applicable MPBL Section | DMS Scheme Item Reference |
|---|---|---|---|
| `SR1` / `R1` | Primary Permitted Right | MPBL s42 not triggered (As of Right) | CoCT MPBL Schedule 3 Item 21(a) |
| `SR1` / `R1` | Additional Use Right | MPBL s42 not triggered (Compliance Right)| CoCT MPBL Schedule 3 Item 21(b) |
| `SR1` / `R1` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 21(c) |
| `SR2` / `R2` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 26(c) |
| `GR1` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 34(c) |
| `GR2` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 39(c) |
| `GR4` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 46(c) |
| `GB1` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 55(c) |
| `GB4` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 59(c) |
| `GB7` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 63(c) |
| `MU1` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 48(c) |
| `MU2` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 50(c) |
| `GI1` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 67(c) |
| `GI2` | Consent Use | CoCT MPBL 2015 Section 42(i) | CoCT MPBL Schedule 3 Item 74(c) |
| *Any Zone* | Scale Ceiling Exceeded | CoCT MPBL 2015 Section 42(b) | CoCT MPBL Schedule 3 Condition Clause |
| *Any Zone* | Prohibited / Unlisted | CoCT MPBL 2015 Section 42(a) | CoCT MPBL Schedule 3 General Prohibition |

---

## 8. Curated Submission Checklist Specification & Provenance

Checklists are curated in `src/services/permitwise/consentPrerequisiteChecklist.ts`. They are indexed by verdict and emitted only when `status === 'CLASSIFIED'`.

### 8.1 Checklist Items by Verdict

#### 1. Consent Use Application (`CONSENT_REQUIRED`)
- `CHK-CONS-01`: **Formal Land Use Application Form (LUM01)** — Completed and signed by owner or registered agent (`MPBL s42(i)`).
- `CHK-CONS-02`: **Town Planning Motivation Report** — Contextual motivation addressing MPBL Section 99 adjudication criteria (desirability, traffic, infrastructure, heritage).
- `CHK-CONS-03`: **Site Development Plan (SDP)** — Architectural layout showing parking bays, access driveways, building envelopes, landscaping, and refuse areas.
- `CHK-CONS-04`: **Title Deed & Conveyancer Certificate** — Copy of current Deed of Transfer and conveyancer certificate confirming no restrictive title deed conditions conflict with the proposed consent.
- `CHK-CONS-05`: **Services Capacity Confirmation** — Preliminary confirmation of water, sewer, and electrical supply capacity.
- `CHK-CONS-06`: **Registered Power of Attorney** — Signed owner authorisation if applicant is not the registered owner (`Procedural`).

#### 2. Rezoning Application (`REZONING_REQUIRED`)
- `CHK-REZ-01`: **Rezoning Application Form (LUM01)** — Formal petition under MPBL Section 42(a).
- `CHK-REZ-02`: **Comprehensive Planning Motivation Memorandum** — Detailed policy alignment with Municipal Spatial Development Framework (MSDF) and District SDF.
- `CHK-REZ-03`: **Traffic Impact Assessment (TIA) / Statement (TIS)** — Professional transport engineering study.
- `CHK-REZ-04`: **Engineering Services Report** — Civil engineering capacity calculations for bulk municipal reticulation.
- `CHK-REZ-05`: **Public Participation Plan** — Registered mail notification list, on-site notice board specifications, and provincial gazette advert draft.

#### 3. Use-Level Departure Application (`DEPARTURE_REQUIRED`)
- `CHK-DEP-01`: **Regulation Departure Form (LUM01)** — Specific application under MPBL Section 42(b).
- `CHK-DEP-02`: **Focused Condition Motivation** — Concise motivation addressing why the statutory use-condition ceiling cannot be met and demonstrating lack of adverse neighbor impact.
- `CHK-DEP-03`: **Mitigation Plan** — Operational management plan (e.g. guest noise management protocol, parking marshaling).

---

## 9. API Route Contract

### 9.1 Endpoint Specification

```
POST /api/permitwise/parcels/:sg26/prerequisite-eval
```

- **Authentication:** Mandatory via `requireAuth({ structuredErrors: true })`. Missing or invalid Bearer tokens yield `401 UNAUTHENTICATED`.
- **Rate Limiting:** Managed via `planningLimiter` (60 requests per minute per authenticated tenant). Exceeding limits yields `429 RATE_LIMITED`.
- **Feature Flag Protection:** Checked dynamically at request time via `process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED === 'true'`. If `false` or unset, immediately returns `503 FEATURE_DISABLED` without database or matrix lookups.
- **Traceability:** Echoes `x-trace-id` header as `correlationId` in response, or mints `prereq_<timestamp>_<randomHex>`.

### 9.2 Request Payload Schema

```jsonc
{
  // Optional if intentQuery provided; exact statutory name
  "canonicalUse": "Guest house",
  
  // Optional if canonicalUse provided; user-entered search string
  "intentQuery": "guest house 6 rooms",
  
  // Optional scale parameters for condition evaluation
  "scale": {
    "guest_rooms": 6
  }
}
```

### 9.3 HTTP Response Status Table

| Scenario | HTTP Status | Response `code` or `status` | Body Summary |
|---|---|---|---|
| Server feature flag disabled | `503` | `FEATURE_DISABLED` | `{ error: "PermitWise prerequisite engine is disabled", code: "FEATURE_DISABLED" }` |
| Missing / invalid Bearer token | `401` | `UNAUTHENTICATED` | `{ error: "Authentication required", code: "UNAUTHENTICATED" }` |
| Tenant rate limit exceeded | `429` | `RATE_LIMITED` | `{ error: "Rate limit exceeded for planning services", code: "RATE_LIMITED" }` |
| Malformed SG26 parameter | `400` | `INVALID_SG26_CODE` | `{ error: "SG26 code must be 26 alphanumeric characters", code: "INVALID_SG26_CODE" }` |
| Neither `canonicalUse` nor `intentQuery` | `400` | `MISSING_CONCEPT` | `{ error: "Either canonicalUse or intentQuery must be specified", code: "MISSING_CONCEPT" }` |
| `scale` value invalid (<0 or non-numeric) | `400` | `INVALID_SCALE` | `{ error: "Scale values must be finite positive numbers", code: "INVALID_SCALE" }` |
| Base zone outside 12 covered zones | `200` | `status: "INSUFFICIENT_EVIDENCE"` | `primaryVerdict: "INSUFFICIENT_EVIDENCE"`, `coverage.zoneCovered: false` |
| Unknown / unresolvable intent query | `200` | `status: "INSUFFICIENT_EVIDENCE"` | `ambiguity.reason: "UNKNOWN_INTENT"`, `concept.matchedVia: "NONE"` |
| Concept matches multiple statutory uses | `200` | `status: "AMBIGUOUS"` | `ambiguity.reason: "MULTIPLE_USE_MATCHES"`, candidate list |
| Required scale condition absent | `200` | `status: "AMBIGUOUS"` | `ambiguity.reason: "CONDITION_ASSESSMENT_REQUIRED"`, checklist omitted |
| Successfully resolved & classified | `200` | `status: "CLASSIFIED"` | `primaryVerdict`, `pathways[]`, dual citations, `checklist[]`, provenance |

---

## 10. Detailed TDD Test Plan (10 Comprehensive Scenarios)

The test suite must be implemented in `scripts/pbi038.consent_prerequisite.test.ts` using Node.js native test runner (`node:test` + `node:assert/strict`) and executed via `npx tsx --test`.

```typescript
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
```

### Test Case 1: Standard Consent Use with Satisfied Scale
- **Input:** Base Zone: `SR1`, Concept: `Guest house`, Scale: `{ guest_rooms: 6 }`.
- **Expected Assertions:**
  - `status === 'CLASSIFIED'`
  - `primaryVerdict === 'CONSENT_REQUIRED'`
  - `conditionAssessment === 'SATISFIED'`
  - `pathways.length === 1`
  - `pathways[0].applicationType.citation === 'Section 42(i) Consent Use Application'`
  - `pathways[0].schemeReference.sourceRef === 'CoCT MPBL Schedule 3 (DMS) Item 21(c)'`
  - `checklist` is defined and contains `CHK-CONS-01`
  - `checklistProvenance.status === 'CURATED_UNVERIFIED'`.

### Test Case 2: Additional Statutory Use Right (Secondary Dwelling)
- **Input:** Base Zone: `SR1`, Concept: `Second dwelling`.
- **Expected Assertions:**
  - `status === 'CLASSIFIED'`
  - `primaryVerdict === 'ADDITIONAL_USE'`
  - `pathways[0].verdict === 'ADDITIONAL_USE'`
  - `pathways[0].schemeReference.citation.includes('Item 21(b)')`
  - `pathways[0].applicationType === undefined` (no formal municipal planning application required)
  - `pathways[0].conditions.length > 0`.

### Test Case 3: Primary Permitted Right (As-of-Right)
- **Input:** Base Zone: `SR1`, Concept: `Dwelling house`.
- **Expected Assertions:**
  - `status === 'CLASSIFIED'`
  - `primaryVerdict === 'PRIMARY_RIGHT'`
  - `pathways[0].verdict === 'PRIMARY_RIGHT'`
  - `pathways[0].schemeReference.citation.includes('Item 21(a)')`
  - `pathways[0].applicationType === undefined`
  - `checklist === undefined` (no land use application required).

### Test Case 4: Genuine Rezoning Requirement (Negative Classification)
- **Input:** Base Zone: `SR1`, Concept: `Warehouse`.
- **Expected Assertions:**
  - `status === 'CLASSIFIED'`
  - `primaryVerdict === 'REZONING_REQUIRED'`
  - `pathways[0].verdict === 'REZONING_REQUIRED'`
  - `pathways[0].applicationType.citation === 'Section 42(a) Rezoning Application'`
  - `checklist` contains `CHK-REZ-01`.

### Test Case 5: Scale Ambiguity (Missing Parameters for Scaled Use)
- **Input:** Base Zone: `SR1`, Concept: `Guest house`, Scale: `undefined`.
- **Expected Assertions:**
  - `status === 'AMBIGUOUS'`
  - `primaryVerdict === 'AMBIGUOUS'`
  - `ambiguity.reason === 'CONDITION_ASSESSMENT_REQUIRED'`
  - `checklist === undefined` (must not emit checklist for ambiguous scale)
  - `statutoryNotice` is populated.

### Test Case 6: Scale Ceiling Exceeded Triggering Departure Pathway
- **Input:** Base Zone: `SR1`, Concept: `Guest house`, Scale: `{ guest_rooms: 8 }`.
- **Expected Assertions:**
  - `status === 'CLASSIFIED'`
  - `primaryVerdict === 'CONSENT_REQUIRED'` (highest severity: 400 > 300)
  - `conditionAssessment === 'EXCEEDED'`
  - `pathways.length === 2`
  - Pathway 1: `verdict === 'CONSENT_REQUIRED'`, `basis === 'USE_CLASSIFICATION'`
  - Pathway 2: `verdict === 'DEPARTURE_REQUIRED'`, `basis === 'USE_SCALE_CEILING'`
  - Pathway 2 `notes` explicitly states that numeric variance math is deferred to PBI-027
  - Response contains **no** numeric delta fields (`variancePct`, `exceededByMeters`).

### Test Case 7: Fail-Closed Coverage on Unsupported Zone
- **Input:** Base Zone: `TR1` (Transport Zone 1) or `XX9` (Fictitious Zone), Concept: `Dwelling house`.
- **Expected Assertions:**
  - `status === 'INSUFFICIENT_EVIDENCE'`
  - `primaryVerdict === 'INSUFFICIENT_EVIDENCE'`
  - `coverage.zoneCovered === false`
  - `pathways.length === 0`
  - Response does **not** contain `applicationType`
  - Crucial: must **not** default to `REZONING_REQUIRED`.

### Test Case 8: Fail-Closed Coverage on Unknown Use Intent
- **Input:** Base Zone: `SR1`, Query: `"helipad and supersonic runway"`.
- **Expected Assertions:**
  - `status === 'INSUFFICIENT_EVIDENCE'`
  - `concept.matchedVia === 'NONE'`
  - `ambiguity.reason === 'UNKNOWN_INTENT'`
  - Crucial: must **not** return `REZONING_REQUIRED` / `Section 42(a)`.

### Test Case 9: Route Gating, Authentication & Parameter Validation
- **Sub-Tests:**
  1. `FLAG_OFF`: When `PERMITWISE_PREREQUISITE_ENGINE_ENABLED="false"`, request returns HTTP `503` with `FEATURE_DISABLED`.
  2. `NO_AUTH`: Missing `Authorization` header returns HTTP `401` with `UNAUTHENTICATED`.
  3. `INVALID_SG26`: Invalid cadastral code returns HTTP `400` with `INVALID_SG26_CODE`.
  4. `MISSING_CONCEPT`: Empty body returns HTTP `400` with `MISSING_CONCEPT`.
  5. `INVALID_SCALE`: Negative scale (`{ guest_rooms: -3 }`) returns HTTP `400` with `INVALID_SCALE`.
  6. `CORRELATION_ID`: `x-trace-id: test-trace-99` is preserved and echoed in `res.body.correlationId`.

### Test Case 10: Matrix Drift Guard & Governance Cleanliness
- **Assertions:**
  1. For all 12 zones in `DmsScheduleRepository.zoneCodes`, every primary, additional, and consent use has a non-empty `sectionReference` matching the pattern `CoCT MPBL Item \d+\([a-c]\)`.
  2. Zone code normalizer correctly maps `R1` to `SR1` and `R2` to `SR2`.
  3. Response serialization test verifies zero governance leakages: string search confirms no internal markdown markers (`§`, `AGENTS.md`) and no styling tokens (`surface-950`).

---

## 11. Security, Tenancy, Performance & Observability

### 11.1 Tenancy & Server-Side Security
- **Multi-Tenant Confinement:** Route executes inside `server.ts` using `requireAuth({ structuredErrors: true })`. Unauthenticated external traffic cannot query base zoning schedules or generate application checklists.
- **Stateless Design (`DEC-PERM038-12`):** The endpoint is read-only and idempotent. No tenant data or query strings are written to database tables during prerequisite checks.
- **Advisory Liability Boundaries:** Every payload contains a mandatory statutory notice:
  > *"Indicative statutory intelligence based on CoCT DMS 2015 as amended. Does not constitute a formal municipal zoning certificate, planning authorization, or legal advice. Applications must be verified via municipal pre-consultation under MPBL s39."*

### 11.2 Performance & Memory Footprint
- **Target Latency:** Service response time $\le 25\text{ ms}$ (p95) under in-memory repository resolution.
- **Zero Query Overhead:** By utilizing `InMemoryDmsScheduleRepository`, zoning schedule lookups avoid database network roundtrips.
- **Client Debounce:** Client components (`PermitRightsMatrixView.tsx`) must enforce a minimum $350\text{ ms}$ debounce on free-text intent input before dispatching network requests.

### 11.3 Observability & Audit
- Structured error logging includes `correlationId`, `sg26`, and `zoneCode`.
- When users export feasibility dossiers containing these results (under `PBI-032`), the audit stream records an immutable event using `AuditLogService.logEvent` with action `PERMITWISE_PREREQUISITE_EVALUATED`.

---

## 12. Rollout, Feature Flagging & Rollback Strategy

### 12.1 Operational Flag Configuration
The feature is deployed in a dormant state governed by a single environment variable:

```bash
# Production .env / Cloud Run Environment
PERMITWISE_PREREQUISITE_ENGINE_ENABLED=false
```

- When set to `false` or absent:
  - Route returns `503 FEATURE_DISABLED` instantly.
  - Client component `PermitRightsMatrixView.tsx` detects 503 and falls back gracefully to the existing local matrix view.
- When enabled in staging:
  - Integration suite `scripts/pbi038.consent_prerequisite.test.ts` validates live contract parity.

### 12.2 Rollback Plan
If statutory drift, regression in zoning lookups, or runtime exceptions occur post-enablement:
1. Revert `PERMITWISE_PREREQUISITE_ENGINE_ENABLED=false` in environment variables.
2. Restart service instance (zero database migrations to rollback).
3. System reverts instantly to legacy drawer behavior.

---

## 13. Risk Register & Unresolved Dependencies

| Risk ID | Severity | Description | Mitigation Strategy |
|---|---|---|---|
| `RISK-019` | High | Further commencement of 2026 Amendment By-law on 2026-12-01 alters statutory use clauses. | Schedule version tagged as `provisional`. Automated re-verification gate scheduled for 2026-12-01. |
| `RISK-012` | Medium | Divergence between in-memory `DMS_2015_RULES_MATRIX` and municipal GIS property attributes. | `DmsScheduleRepository` normalizes `R1`/`R2` spatial codes to canonical scheme rules. |
| `RES-022` | Medium | Legal risk of commercial users relying on uncertified submission checklists. | Checklists explicitly labeled `CURATED_UNVERIFIED` in payload; excluded from sealed dossiers until legal sign-off. |
| `CONFLICT-014`| Low | Client badge wording diverges from backend machine enum (`CONSENT_USE_REQUIRED` vs `CONSENT_REQUIRED`). | Canonical enum strictly enforced as `CONSENT_REQUIRED`; UI badge dictionary handles display formatting. |

---

*End of Architectural & Technical Specification — `SPEC-2026-10-31-PBI-038-CONSENT-PREREQUISITE-ENGINE`*
