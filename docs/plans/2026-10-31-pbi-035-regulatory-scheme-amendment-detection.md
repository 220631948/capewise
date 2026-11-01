<!--
FILE: docs/plans/2026-10-31-pbi-035-regulatory-scheme-amendment-detection.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-035 (Regulatory Scheme Amendment Detection & Reassessment Trigger); defines statutory scheme temporal versioning, erf-zoning scoped change detection, immutable dossier supersession linking, and discounted reassessment checkout.
LAST-VERIFIED: 2026-11-01 (Implemented and verified locally; 17/17 tests PASS; SPEC-UPDATE-084)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-11-01: Implementation complete and verified locally under owner decisions QDR-108, QDR-110, and SPEC-UPDATE-084. Implemented canonical statutoryVersions.ts, StatutoryCurrencyService.ts, DossierReassessmentService.ts, ReportSealStore reverse supersession lookup, RegulatoryCurrencyAlertBanner.tsx, mounted routes GET /api/permitwise/parcels/:sg26/scheme-currency, GET /api/permitwise/schemes/versions, POST /api/permitwise/dossiers/:sealId/reassess, and test suites scripts/pbi035.scheme_amendment_detection.test.ts (13/13 PASS) and RegulatoryCurrencyAlertBanner.unit.test.ts (4/4 PASS) wired into package.json test:quality (224/224 PASS).
  - 2026-10-31: Authored comprehensive PRAR-X Level A TDD Implementation Plan under QDR-108, QDR-110, and ADR-0022.
-->

# PBI-035 — Regulatory Scheme Amendment Detection & Reassessment Trigger: PRAR-X TDD Implementation Plan

> **Status:** `IMPLEMENTED / CURRENT` — Implementation complete and verified locally across 17 TDD cases.  
> **Planning authority:** QDR-108, QDR-110 (PRAR-X design interview, 2026-10-31); [ADR-0022](../decisions/ADR-0022-regulatory-change-and-report-validity.md); [SPEC-UPDATE-078](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-035`, `FEATURE`, `P2` (Regulatory Trust & Retention), Score **39/60**, `WAVE-4`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) (PermitWise Feasibility Dossier & Archival Engine).  
> **Related ADRs:** [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md) (Regulatory Change & Report Validity), [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md) (Assessment Orchestration), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md) (Commercial Report Lifecycle).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B `NEXT` / §1.D `BLOCKED`.  

---

## 1. Executive Summary & Problem Statement

Municipal planning by-laws and development management schemes are dynamic. The City of Cape Town Development Management Scheme (DMS 2015) undergoes periodic statutory amendments (e.g. 2016, 2019, and 2024 revisions altering building height definitions, floor factor allowances, PT1/PT2 parking requirements, and second dwelling provisions). 

When a property owner, architect, or financial institution purchases a CapeWise Feasibility Dossier, that report represents legal truth as of its issuance date. If the City Council subsequently enacts a by-law amendment:
1. **The In-Place Mutation Trap (Rejected):** Mutating the original dossier in-place breaks cryptographic SHA-256 seals, corrupts historical auditability, and destroys the investor's legal paper trail for bank and tribunal disputes.
2. **The Stale Representation Liability (Rejected):** Presenting historical dossiers as currently valid without disclosing subsequent amendments exposes CapeWise and users to severe statutory non-compliance and SACPLAN liability.
3. **The Global Invalidation Noise (Rejected):** Flagging *all* historical dossiers when *any* by-law changes causes customer panic on erven whose specific zoning (e.g. Single Residential SR1) was completely untouched by an amendment to General Business (GB1).

`PBI-035` solves this by delivering an **Erf-Zoning Scoped Change Detection and Immutable Dossier Supersession Engine** under `ADR-0022`:
- Tracks temporal statutory versions and cryptographic rule-table hashes per zoning classification (`hash(zoneCode + parameters)`).
- Automatically evaluates statutory currency for any saved dossier: if the erf's zoning rules changed after the seal date, an advisory badge is attached: `"By-Law Updated Since Assessment (DMS 2015 Amendment v2.4)"`.
- Provides an automated, discounted reassessment action (e.g. R99 vs full R450) that executes the updated feasibility screener and generates a **superseding dossier** with fresh cryptographic seal, embedding a bidirectional audit trail (`supersedesSealId` and `supersededBySealId`).

---

## 2. Interactive Socratic Interview Decisions (QDR-108, QDR-110)

- **QDR-108 (Erf-Zoning Scoped Hashing):** When an amendment to the Cape Town Municipal Planning By-Law or Development Management Scheme is ingested, track rule-table version hashes per zoning category (e.g. `hash(SR1_rules)`, `hash(GB1_rules)`). An amendment to General Business does **not** falsely flag residential dossiers.
- **QDR-110 (Superseding Dossier with Archival Link):** When an owner triggers reassessment after a by-law update, generate an entirely new dossier with a fresh cryptographic seal, embedding a bidirectional immutable link (`supersedesSealId` / `supersededBySealId`) and offering a discounted reassessment price (e.g. R99 vs R450). Original dossiers remain 100% immutable and downloadable with their original statutory date.

---

## 3. System Architecture & Component Interactions

```mermaid
sequenceDiagram
    autonumber
    actor User as Owner / Architect
    participant UI as Dossier View / Dashboard
    participant API as Express Server (/api/permitwise)
    participant CurrencySvc as StatutoryCurrencyService
    participant ReassessSvc as DossierReassessmentService
    participant Queue as PermitwiseJobService
    participant Store as ReportSealStore

    User->>UI: View Historical Dossier (Seal CW-A1B2C3D4)
    UI->>API: GET /api/permitwise/parcels/:sg26/scheme-currency?sealId=CW-A1B2C3D4
    API->>CurrencySvc: evaluateCurrency(sg26, zoningCode, sealedAt)
    CurrencySvc->>CurrencySvc: Compare ruleHash(zoning, sealedAt) vs currentRuleHash(zoning)
    alt Zoning Rules Unchanged
        CurrencySvc-->>API: { isCurrent: true, amendmentNotice: null }
        API-->>UI: Display "Statutorily Current" badge
    else Zoning Rules Amended (e.g. DMS 2015 v2.4)
        CurrencySvc-->>API: { isCurrent: false, amendmentNotice: "DMS 2015 Amendment v2.4 enacted 2026-03", deltaFields: ["maxHeight", "parkingRatio"], discountedPriceZar: 99 }
        API-->>UI: Render RegulatoryCurrencyAlertBanner with "Reassess for R99" CTA
    end

    User->>UI: Click "Reassess Dossier (R99)"
    UI->>API: POST /api/permitwise/dossiers/CW-A1B2C3D4/reassess
    API->>ReassessSvc: handleDossierReassessment(CW-A1B2C3D4, user)
    ReassessSvc->>Queue: enqueueJob({ sg26, proposal, supersedesSealId: "CW-A1B2C3D4" })
    Queue-->>ReassessSvc: { jobId, pollUrl }
    ReassessSvc-->>API: 202 Accepted { jobId, supersedesSealId: "CW-A1B2C3D4" }
    API-->>UI: Display AssessmentJobProgressCard

    Note over Queue,Store: Job Completes, Signs New Seal CW-E5F6G7H8
    Store->>Store: Update CW-A1B2C3D4 with supersededBySealId="CW-E5F6G7H8"
    Store->>Store: Save CW-E5F6G7H8 with supersedesSealId="CW-A1B2C3D4"
    UI->>UI: Render Superseding Dossier with Link to Historical Baseline
```

### A. Data Schemas

#### 1. `StatutorySchemeVersion`
```typescript
export interface StatutorySchemeVersion {
  versionId: string;                        // e.g. "DMS-2015-v2.4"
  byLawName: string;                        // "City of Cape Town Municipal Planning By-Law (DMS 2015)"
  gazetteNotice: string;                    // "Provincial Gazette Extraordinary 8920"
  promulgationDate: string;                 // ISO 8601 date
  effectiveFrom: string;                    // ISO 8601 date
  effectiveTo: string | null;               // null if current
  zoningRuleHashes: Record<string, string>; // { "SR1": "a1b2...", "GB1": "c3d4..." }
  summaryOfChanges: Record<string, string>; // { "SR1": "Second dwelling parking exemption; height rule clarification" }
}
```

#### 2. `RegulatoryCurrencyReport`
```typescript
export interface RegulatoryCurrencyReport {
  sg26: string;
  zoningCode: string;
  isCurrent: boolean;
  sealedAt: string;
  currentSchemeVersion: string;
  assessedSchemeVersion: string;
  amendmentDetected: boolean;
  amendmentTitle?: string;
  amendmentDate?: string;
  summaryOfChanges?: string;
  affectedFields: string[];
  discountedReassessmentAvailable: boolean;
  discountedPriceZar: number;
  supersededBySealId?: string;
}
```

#### 3. Seal Supersession Metadata Extension (`ReportSealRecord`)
```typescript
export interface ReportSealRecordExtension {
  supersedesSealId?: string;     // Link to historical baseline that this report replaces
  supersededBySealId?: string;   // Link to newer report that superseded this report
  statutorySchemeVersion: string;// Version string at sealing
  zoningRuleHash: string;        // Hash of zoning rule table applied
}
```

### B. HTTP API Endpoints

1. **Check Scheme Currency:** `GET /api/permitwise/parcels/:sg26/scheme-currency`
   - **Query Parameters:** `?sealId=CW-XXXXXXXX` or `?reportDate=2026-10-01&zoning=SR1`
   - **Response 200 OK:** Returns `RegulatoryCurrencyReport`.
2. **Trigger Discounted Reassessment:** `POST /api/permitwise/dossiers/:sealId/reassess`
   - **Headers:** `Authorization: Bearer <token>`
   - **Response 202 Accepted:** Enqueues assessment job through `PermitwiseJobService` pinned with `supersedesSealId`.
3. **List Scheme Versions:** `GET /api/permitwise/schemes/versions`
   - **Response 200 OK:** Returns list of promulgated scheme versions and effective dates.

---

## 4. Step-by-Step TDD Implementation Sequence

### Phase 1: Test Suite & Scheme Versioning Engine
- **Target Files:** `scripts/pbi035.scheme_amendment_detection.test.ts`.
- **Tasks:**
  1. Author comprehensive Red test suite covering:
     - Zoning-scoped rule table hashing (`computeZoningRuleHash`).
     - Evaluation of currency: older report on modified zone returns `amendmentDetected: true`.
     - Evaluation of currency: older report on unmodified zone returns `amendmentDetected: false`.
     - Bidirectional supersession linking: `supersedesSealId` and `supersededBySealId`.
     - Price discount calculation for existing seal holders (R99 vs R450).
     - Cross-tenant access protection on reassessment.

### Phase 2: Core Currency Evaluator Service
- **Target Files:** `src/services/permitwise/StatutoryCurrencyService.ts`.
- **Tasks:**
  1. Author `StatutoryCurrencyService` managing statutory scheme versions and rule hashes.
  2. Implement `evaluateCurrency(sg26, zoningCode, sealedAt, sealId)` logic.
  3. Implement `computeZoningRuleHash(zoningCode, rules)` utility.
  4. Integrate with `ReportSealStore` to read and update `supersedesSealId` / `supersededBySealId`.

### Phase 3: Express Server Routes & Reassessment Dispatch
- **Target Files:** `server.ts`.
- **Tasks:**
  1. Mount `GET /api/permitwise/parcels/:sg26/scheme-currency` under `planningLimiter`.
  2. Mount `POST /api/permitwise/dossiers/:sealId/reassess` with `requireAuth()` and tenant check.
  3. Wire reassessment execution to `PermitwiseJobService.enqueueJob` passing `supersedesSealId`.

### Phase 4: Frontend Advisory Banner & Reassessment Modal
- **Target Files:** `src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx`, `src/components/planning/permitwise/__tests__/RegulatoryCurrencyAlertBanner.unit.test.ts`.
- **Tasks:**
  1. Author `RegulatoryCurrencyAlertBanner.tsx` using `surface-50..900` tokens and WCAG AA contrast.
  2. Render warning alert when by-law update is detected, listing affected parameters.
  3. Render one-click "Reassess Dossier" action with discounted R99 pricing.
  4. Wire unit tests into `package.json:test:quality`.

---

## 5. Mandatory Quality Gates & Verification Standards

```bash
# Gate 1: Type Checking
npx tsc --noEmit

# Gate 2: Code Styling & Linting
npx eslint src/services/permitwise/StatutoryCurrencyService.ts src/components/planning/permitwise/RegulatoryCurrencyAlertBanner.tsx --quiet

# Gate 3: Test Quality (100% pass)
npm run test:quality

# Gate 4: Security & Secrets Scan
npm run security:gate -- --worktree

# Gate 5: Governance Leak Verification
npm run governance:gate -- --dir .

# Gate 6: Documentation Link Integrity
npm run docs:links
```

---

## 6. Non-Goals & Scope Boundaries

- **NO In-Place Mutation of Historical Dossiers:** Sealed PDFs and historical ledger records are immutable; amendments never overwrite past records.
- **NO Global Invalidation:** Residential erven whose specific rules were unchanged must not be burdened with false alarm notices.
- **NO Free External API Re-Scrapes:** Reassessment re-runs our internal statutory engine; third-party paid vendor lookups are cached where permissible.
- **NO Unauthenticated Reassessment:** Reassessment requires authenticated ownership or valid receipt token.

---

## 7. Handoff & Rollback Strategy

- **Handoff State:** `PLAN_COMPLETE`. Ready for implementation upon explicit owner authorization.
- **Rollback Strategy:** Additive currency endpoints. If amendment detection throws, frontend falls back to standard seal verification without blocking dossier download.
