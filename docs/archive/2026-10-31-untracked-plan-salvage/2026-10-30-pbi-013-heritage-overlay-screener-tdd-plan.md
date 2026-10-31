<!--
FILE: docs/plans/2026-10-30-pbi-013-heritage-overlay-screener-tdd-plan.md
PURPOSE: Implementation-ready TDD plan for PBI-013 / FEAT-PLAN-002 (Heritage Protection Overlay Zone & Section 34 Screener). Documents the architecture, tasks, dependencies, acceptance criteria, and quality gates for implementing the HPOZ screener and NHRA Section 34 age-based trigger.
RESPONSIBILITIES:
  - Define scope, in-scope and out-of-scope boundaries
  - Define ordered TDD tasks with dependency relationships
  - Define quality gates and acceptance criteria
  - Map to user interview decisions (Section 34 age threshold, HWC data format, zone vs site layers, refresh strategy)
ARCHITECTURE ROLE:
  - Planning boundary for PBI-013 implementation; references FEAT-PLAN-002 spec, RES-007 research spike, DATA-006 dependency
KEY ELEMENTS:
  - TDD task list (Tasks 1-6)
  - Component/data model changes
  - API contracts
  - Authorization and tenancy considerations
  - GIS and spatial-data implications
  - Acceptance criteria and Definition of Done
DEPENDENCIES:
  - FEAT-PLAN-002 spec (docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md)
  - RES-007 research spike (HWC Data Access - WFS/API format)
  - DATA-006 (CoCT HPOZ Layer & Provincial Heritage Register)
  - AGENTS.md §7 tokens, §8 headers, §9 baselines, §18 operating contract
DATA FLOW:
  Input: User queries a property/erf via /app/map
  Output: Heritage protection overlay status, Section 34 trigger alert, heritage grading (Grade I/II/IIIA/IIIB/IIIC/Not Conservation-Worthy), provenance and date
CHANGE NOTES:
  - 2026-10-30: Created from user interview decisions (Section 34: flag 55-59 as potentially protected; HWC: WFS/API structured grades; zone vs site: separate layers with inheritance; refresh: lazy on property view)
AI AGENT NOTES:
  - This is PLANNING ONLY - no implementation authorization. Explicit user approval required before any product code changes.
  - All decisions from user interview are recorded; do not deviate without re-interview.
  - ADR-0025 is Proposed - not relied upon per PBI-028 plan precedent.
== END HEADER ==
-->

# Implementation Plan — PBI-013: Heritage Protection Overlay (HPOZ) & Section 34 Screener

## Document Control

| Field | Value |
|-------|-------|
| **Plan ID** | `PLAN-2026-10-30-PBI-013-HERITAGE-OVERLAY-SCREENER` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `RESEARCH FIRST` — PBI-013 |
| **Parent Specification** | `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md` (LEVEL B, PROPOSED) |
| **Blocking Research Spike** | `RES-007` (HWC Data Access — WFS/API format) |
| **Dependency** | `DATA-006` (CoCT HPOZ Layer & Provincial Heritage Register) |
| **Governing ADRs** | ADR-0025 (Proposed — not relied upon per PBI-028 precedent) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (node:test + node:assert/strict) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (AGENTS.md §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/planning/` |
| **Current Status** | PLAN_DRAFT — no implementation authorization |

---

## 1. Goal & Business Problem

Properties in historic Cape Town suburbs (City Bowl, Bo-Kaap, Wynberg, Simon's Town) face strict heritage restrictions:
- Structures 60+ years old require formal permits from Heritage Western Cape (HWC) under NHRA Section 34 for alterations/demolition
- Properties in Heritage Protection Overlay Zones (HPOZ) face aesthetic guidelines and tribunal hearings
- Discovering these restrictions late halts development projects 6–12 months

PBI-013 builds a screener that identifies HPOZ membership and Section 34 trigger status for any erf, giving buyers and architects early heritage risk visibility.

---

## 2. User Interview Decisions (Recorded 2026-10-30)

| Decision | Question | User Decision |
|----------|----------|---------------|
| Section 34 age threshold | Flag 55–59 year structures as "potentially protected", or only confirmed 60+? | **Flag 55–59 as "potentially protected"** with warning + estimated protection date |
| Unknown construction dates | How to handle structures with unknown construction dates? | **Flag for investigation** (not auto-protected) |
| HWC data format | WFS API, shapefile dumps, PDF maps, or other? | **WFS/API with structured grades** |
| Zone vs site layers | Separate layers with inheritance, or unified layer? | **Separate layers with inheritance** (zone restrictions apply to all properties; site grades add additional restrictions) |
| Refresh strategy | Scheduled poll or lazy on property view? | **Lazy refresh on property view** |

---

## 3. In Scope & Out of Scope

### In Scope
- Spatial intersection of erf boundary with CoCT HPOZ zones (`DATA-006`)
- Heritage grading lookup (Grade I, II, IIIA, IIIB, IIIC, Not Conservation-Worthy) from HWC WFS/API
- Section 34 trigger: structure age >= 60 years OR structure age 55–59 flagged as "potentially protected"
- Structure age derived from dated source (NOT cadastre registration date)
- API endpoint: `GET /api/permitwise/parcels/:sg26/heritage-screen`
- Authentication: `requireAuth()` on route
- Tenant scoping via `tenantId`
- Loading, error, empty, unavailable states per AGENTS.md §9.M

### Out of Scope
- Body Corporate financial audit statements or AGM minutes (private body corporate records — per FEAT-PLAN-002 §10)
- Detailed 3D interior floor plans (per FEAT-PROP-001 §10, same principle)
- Multi-parcel batch screening (deferred to later phase)
- Automated permit application generation
- Legal compliance certification (output is advisory only, not "Approved/Compliant")

---

## 4. Component & Data Model Changes

### 4.1 New Files

| File | Purpose |
|------|---------|
| `src/services/planning/HeritageScreeningService.ts` | Core screening logic: HPOZ intersection, Section 34 age check, heritage grading lookup |
| `src/services/planning/HeritageScreeningService.test.ts` | TDD tests for all service functions |
| `src/server/routes/heritage-screening.ts` (or mount in `server.ts`) | Express route handler `GET /api/permitwise/parcels/:sg26/heritage-screen` |
| `src/components/map/HeritageScreeningPanel.tsx` (optional UI) | Optional UI panel for heritage results (defer to PBI-013 UI phase) |

### 4.2 Modified Files

| File | Change |
|------|--------|
| `server.ts` | Mount `GET /api/permitwise/parcels/:sg26/heritage-screen` route with `requireAuth()`, rate limiting |
| `src/services/planning/` | Add `HeritageScreeningService.ts` |

### 4.3 Data Model

```typescript
interface HeritageScreeningResult {
  erfNumber: string;
  sg26: string;
  hpozMember: boolean;           // In Heritage Protection Overlay Zone?
  hpozZoneName?: string;         // Zone name if member
  heritageGrade?: 'I' | 'II' | 'IIIA' | 'IIIB' | 'IIIC' | 'Not Conservation-Worthy';
  section34Trigger: boolean;     // Structure >= 60 years old?
  potentiallyProtected: boolean; // Structure 55-59 years old?
  structureAgeYears?: number | null; // Null if unknown
  structureAgeSource?: string;   // Dated source used
  cadastreRegistrationDate?: string; // Explicitly NOT used for construction year
  evidenceTier: number;          // 0 computed locally, 1 open data, 2 ana-intelligence
  provenance: {
    hpozSource: string;          // DATA-006 source record ID
    heritageSource: string;      // HWC WFS/API source record ID
    retrievedAt: string;         // ISO timestamp
  };
  advisory: string;              // "AI-generated insight (Advisory only)" if AI summary used
}
```

---

## 5. TDD Task List (Ordered)

| Task | Description | Dependencies | Status |
|------|-------------|--------------|--------|
| **T1** | Write failing tests for `HeritageScreeningService` (HPOZ intersection, Section 34 age, heritage grading, unknown age) | None | Not started |
| **T2** | Implement `HeritageScreeningService.ts` with HPOZ spatial intersection, Section 34 age check, heritage grading | T1 | Not started |
| **T3** | Write failing tests for Express route handler (`GET /api/permitwise/parcels/:sg26/heritage-screen`) | T2 | Not started |
| **T4** | Implement route handler with `requireAuth()`, rate limiting, fail-closed token validation | T3 | Not started |
| **T5** | Mount route in `server.ts` with `parcelsStore: CADASTRE_PARCELS_STORE` | T4 | Not started |
| **T6** | Run quality gates: `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` | T5 | Not started |

---

## 6. API Contract

### `GET /api/permitwise/parcels/:sg26/heritage-screen`

**Authentication:** `requireAuth()` — fail-closed if no valid token

**Query Parameters:** None (all data from erf + HWC/HPOZ sources)

**Response (200):**
```json
{
  "erfNumber": "123456",
  "sg26": "C00000000000123456789",
  "hpozMember": true,
  "hpozZoneName": "City Bowl HPOZ",
  "heritageGrade": "IIIA",
  "section34Trigger": true,
  "potentiallyProtected": false,
  "structureAgeYears": 62,
  "structureAgeSource": "municipal_building_plans_1964",
  "evidenceTier": 1,
  "provenance": {
    "hpozSource": "coct-hpoz-2026-03",
    "heritageSource": "hwc-wfs-2026-10",
    "retrievedAt": "2026-10-30T13:00:00+02:00"
  },
  "advisory": "AI-generated insight (Advisory only)"
}
```

**Error Responses:**
- `401` — Missing or invalid bearer token
- `404` — Erf not found in CADASTRE_PARCELS_STORE
- `503` — HWC/HPOZ service unavailable (fail-closed, advisory-only)

---

## 7. Authorization & Tenancy

- **Authentication:** `requireAuth()` middleware — bearer token required
- **Authorization:** All authenticated users can query heritage screening (no role restriction per FEAT-PLAN-002 §19)
- **Tenancy:** Route scoped to `tenantId` from resolved identity; erf lookup confined to tenant's accessible parcels
- **PII:** No owner names or personal data returned; only erf number, zone, grade, age
- **PII Scrub:** `scrubParcelData` applied before any LLM payload (if AI summary generated)

---

## 8. GIS & Spatial-Data Implications

- **Coordinate System:** EPSG:4326 `[longitude, latitude]` at interchange boundary (AGENTS.md §3)
- **HPOZ Zones:** Polygon geometries from `DATA-006` (CoCT HPOZ Layer)
- **Spatial Intersection:** Turf.js `booleanIntersects` or `inside` for erf boundary vs HPOZ zone
- **Structure Age:** NOT derived from cadastre registration date (explicitly prohibited per FEAT-PLAN-002 §4)
- **Missing/Unavailable:** Outside layer extent → `UNAVAILABLE`; no intersection → `No mapped intersection`; unknown accuracy → review required
- **No "Heritage-Clear" Badge:** Outside HPOZ is not "heritage-clear" — only "no mapped intersection in named dataset"

---

## 9. Acceptance Criteria (Definition of Done)

1. **HPOZ intersection:** Given an erf in an HPOZ zone, returns `hpozMember: true` with zone name
2. **Section 34 trigger:** Given a structure >= 60 years old, returns `section34Trigger: true` with HWC permit warning
3. **Potentially protected:** Given a structure 55–59 years old, returns `potentiallyProtected: true` with estimated protection date
4. **Unknown age:** Given a structure with unknown construction date, returns `structureAgeYears: null` and flags for investigation
5. **Cadastre date exclusion:** Never derives structure age from cadastre registration date
6. **Outside HPOZ:** Returns `hpozMember: false`, does NOT claim "heritage-clear"
7. **Missing coverage:** Returns `evidenceTier` appropriately, does not fabricate intersection
8. **Advisory labeling:** Any AI-generated content badged as `AI-generated insight (Advisory only)`
9. **Tests:** All TDD tests pass (0 failures)
10. **Quality gates:** `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` all pass

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| HWC WFS API format unknown (RES-007 unresolved) | High | High | Plan is PLAN_DRAFT; implementation blocked until RES-007 complete |
| Structure age data incomplete | Medium | High | Flag unknown ages for investigation; never auto-protect |
| False negative on heritage status | Medium | High | Advisory-only labeling; never issue "heritage-clear" badge |
| ADR-0025 remains Proposed | Medium | Medium | Do not rely on ADR-0025; document as assumption |

---

## 11. Rollback & Recovery

- Route is additive (new endpoint) — no existing functionality affected
- If HWC API fails, return 503 with advisory message (fail-closed)
- No database schema changes
- No existing routes modified

---

## 12. Definition of Done Checklist

- [ ] RES-007 research spike completed (HWC WFS/API format confirmed)
- [ ] `HeritageScreeningService.ts` implemented with all TDD tests passing
- - [ ] `GET /api/permitwise/parcels/:sg26/heritage-screen` route mounted in `server.ts`
- - [ ] `tsc --noEmit` = 0 errors
- - [ ] `eslint src/` = clean
- - [ ] `npm run test:quality` = 100% pass
- - [ ] `security:gate` = clean
- - [ ] `compliance:check` = reviewed (MANUAL_REQUIRED items documented)
- - [ ] `docs:links` = 0 failures
- - [ ] `governance:gate` = PASS
- [ ] `FILE:` header maintained on all new files (AGENTS.md §8)
- [ ] Implementation authorization explicitly obtained from user

---

## 13. Explicit Implementation Authorization Required

This plan is **PLAN_DRAFT**. Per `AGENTS.md` §19.10 and `AGENT_TASK_PROTOCOL.md` §2:

- Queue listing is NOT implementation authorization
- This document is NOT implementation authorization
- Explicit user approval is required before any product code changes
- Approval must name the exact Plan ID: `PLAN-2026-10-30-PBI-013-HERITAGE-OVERLAY-SCREENER`
- Approval must confirm RES-007 is resolved (HWC data access available)

---

**End of Plan**