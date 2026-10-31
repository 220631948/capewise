<!--
FILE: docs/plans/2026-10-30-pbi-016-flood-coastal-screener-tdd-plan.md
PURPOSE: Implementation-ready TDD plan for PBI-016 / FEAT-SPAT-002 (Environmental Flood & Coastal Setback Screener). Documents the architecture, tasks, dependencies, acceptance criteria, and quality gates for implementing flood line and coastal setback screening for any erf.
RESPONSIBILITIES:
  - Define scope, in-scope and out-of-scope boundaries
  - Define ordered TDD tasks with dependency relationships
  - Define quality gates and acceptance criteria
  - Map to user interview decisions (separate layers vs merged, return period default, partial coverage handling)
ARCHITECTURE ROLE:
  - Planning boundary for PBI-016 implementation; references FEAT-SPAT-002 spec, DATA-007 dependency
KEY ELEMENTS:
  - TDD task list (Tasks 1-6)
  - Component/data model changes
  - API contracts
  - Authorization and tenancy considerations
  - GIS and spatial-data implications
  - Acceptance criteria and Definition of Done
DEPENDENCIES:
  - FEAT-SPAT-002 spec (docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md)
  - DATA-007 (CoCT Flood & Coastal Lines — GeoJSON/PMTiles, parcel-accurate)
  - AGENTS.md §7 tokens, §8 headers, §9 baselines, §18 operating contract
DATA FLOW:
  Input: User queries a property/erf via /app/map
  Output: Flood zone membership, coastal setback status, return period intersection, percentage of erf affected, provenance and date
CHANGE NOTES:
  - 2026-10-30: Created from user interview decisions (separate layers with provenance; GeoJSON/PMTiles parcel-accurate; multiple return periods; percentage affected with thresholds)
AI AGENT NOTES:
  - This is PLANNING ONLY - no implementation authorization. Explicit user approval required before any product code changes.
  - All decisions from user interview are recorded; do not deviate without re-interview.
  - DATA-007 must be ingested and validated before implementation can proceed.
== END HEADER ==
-->

# Implementation Plan — PBI-016: Environmental Flood & Coastal Setback Screener

## Document Control

| Field | Value |
|-------|-------|
| **Plan ID** | `PLAN-2026-10-30-PBI-016-FLOOD-COASTAL-SCREENER` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `BLOCKED` — PBI-016 |
| **Parent Specification** | `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md` (LEVEL B, PROPOSED) |
| **Blocking Data Dependency** | `DATA-007` (CoCT Flood & Coastal Lines — not yet ingested/validated) |
| **Technical Enabler** | Turf.js spatial intersection pipeline (`@turf/intersect`) |
| **Parent Dossier** | `FEAT-REP-001` (Due Diligence Dossier) |
| **Governing ADRs** | None specific (ADR-0025 Proposed — not relied upon) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (node:test + node:assert/strict) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (AGENTS.md §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/planning/` |
| **Current Status** | PLAN_DRAFT — no implementation authorization |

---

## 1. Goal & Business Problem

Properties across metropolitan Cape Town face climate vulnerabilities:
- 1:50 and 1:100 year riverine floodlines
- Coastal management setback lines (ICMA/NEMA)
- Sea-level rise erosion zones
- Mountain wildfire buffer zones

Commercial banks and property underwriters increasingly require climate risk screening during mortgage due diligence. PBI-016 builds a screener that identifies flood and coastal setback exposure for any erf, giving underwriters and buyers early climate risk visibility.

---

## 2. User Interview Decisions (Recorded 2026-10-30)

| Decision | Question | User Decision |
|----------|----------|---------------|
| Layer separation | Flood lines vs coastal setbacks: separate layers or merged? | **Separate layers with separate provenance** |
| DATA-007 format | GeoJSON, PMTiles, ArcGIS FeatureServer, or other? | **GeoJSON/PMTiles, parcel-accurate** |
| Return period | 1:50, 1:100 default, or user-selectable? | **Multiple return periods shown** |
| Partial coverage | Any overlap = restricted, or percentage affected? | **Percentage affected with thresholds** |

---

## 3. In Scope & Out of Scope

### In Scope
- Ingestion of provincial 1:50 and 1:100 year flood risk vector layers (`DATA-007`)
- Ingestion of City of Cape Town Coastal Management Setback lines (`DATA-007`)
- Automated spatial intersection: erf boundary vs flood/coastal layers
- Return period support: 1:50, 1:100, and other available periods
- Risk summary badge: "Mapped intersection / No mapped intersection / Unknown coverage — source and date"
- Percentage of erf affected by each hazard type
- API endpoint: `GET /api/permitwise/parcels/:sg26/flood-coastal-screen`
- Authentication: `requireAuth()` on route
- Tenant scoping via `tenantId`
- Loading, error, empty, unavailable states per AGENTS.md §9.M

### Out of Scope
- Certified flood-clear badge (explicitly not issued — per FEAT-SPAT-002 §5)
- Wildfire buffer screening (deferred to later phase)
- Multi-parcel batch screening
- Automated insurance underwriting
- Legal compliance certification (output is advisory only)

---

## 4. Component & Data Model Changes

### 4.1 New Files

| File | Purpose |
|------|---------|
| `src/services/planning/FloodCoastalScreeningService.ts` | Core screening logic: flood intersection, coastal setback intersection, percentage calculation |
| `src/services/planning/FloodCoastalScreeningService.test.ts` | TDD tests for all service functions |
| `src/server/routes/flood-coastal-screen.ts` (or mount in `server.ts`) | Express route handler `GET /api/permitwise/parcels/:sg26/flood-coastal-screen` |

### 4.2 Modified Files

| File | Change |
|------|--------|
| `server.ts` | Mount `GET /api/permitwise/parcels/:sg26/flood-coastal-screen` route with `requireAuth()`, rate limiting |
| `src/services/planning/` | Add `FloodCoastalScreeningService.ts` |

### 4.3 Data Model

```typescript
interface FloodCoastalScreeningResult {
  erfNumber: string;
  sg26: string;
  floodIntersection: {
    intersects: boolean;
    returnPeriods: Array<{
      returnPeriod: number; // 50, 100, etc.
      affected: boolean;
      affectedAreaM2?: number; // null if not affected
      affectedPercentage?: number; // null if not affected
    }>;
    totalAffectedAreaM2?: number;
    totalAffectedPercentage?: number;
  };
  coastalSetback: {
    intersects: boolean;
    setbackType?: string; // e.g., "coastal_management_line", "coastal_protection_zone"
    affectedAreaM2?: number;
    affectedPercentage?: number;
  };
  overallRisk: 'restricted' | 'partial' | 'clear' | 'unavailable';
  evidenceTier: number;
  provenance: {
    floodSource: string;        // DATA-007 source record ID
    coastalSource: string;      // DATA-007 source record ID
    retrievedAt: string;        // ISO timestamp
    dataDate?: string;          // Data vintage if known
  };
  advisory: string;             // "AI-generated insight (Advisory only)" if AI summary used
}
```

---

## 5. TDD Task List (Ordered)

| Task | Description | Dependencies | Status |
|------|-------------|--------------|--------|
| **T1** | Write failing tests for `FloodCoastalScreeningService` (flood intersection, coastal setback, return periods, percentage calculation) | None | Not started |
| **T2** | Implement `FloodCoastalScreeningService.ts` with Turf.js spatial intersection, return period support, percentage calculation | T1 | Not started |
| **T3** | Write failing tests for Express route handler (`GET /api/permitwise/parcels/:sg26/flood-coastal-screen`) | T2 | Not started |
| **T4** | Implement route handler with `requireAuth()`, rate limiting, fail-closed token validation | T3 | Not started |
| **T5** | Mount route in `server.ts` with `parcelsStore: CADASTRE_PARCELS_STORE` | T4 | Not started |
| **T6** | Run quality gates: `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` | T5 | Not started |

---

## 6. API Contract

### `GET /api/permitwise/parcels/:sg26/flood-coastal-screen`

**Authentication:** `requireAuth()` — fail-closed if no valid token

**Query Parameters:**
- `returnPeriod` (optional): Filter to specific return period (e.g., `50`, `100`). Default: all available.

**Response (200):**
```json
{
  "erfNumber": "123456",
  "sg26": "C00000000000123456789",
  "floodIntersection": {
    "intersects": true,
    "returnPeriods": [
      {
        "returnPeriod": 50,
        "affected": true,
        "affectedAreaM2": 150.5,
        "affectedPercentage": 15.05
      },
      {
        "returnPeriod": 100,
        "affected": true,
        "affectedAreaM2": 280.3,
        "affectedPercentage": 28.03
      }
    ],
    "totalAffectedAreaM2": 280.3,
    "totalAffectedPercentage": 28.03
  },
  "coastalSetback": {
    "intersects": false,
    "setbackType": null,
    "affectedAreaM2": null,
    "affectedPercentage": null
  },
  "overallRisk": "partial",
  "evidenceTier": 1,
  "provenance": {
    "floodSource": "coct-floodlines-2026-03",
    "coastalSource": "coct-coastal-setback-2026-03",
    "retrievedAt": "2026-10-30T13:00:00+02:00",
    "dataDate": "2026-03-15"
  },
  "advisory": "AI-generated insight (Advisory only)"
}
```

**Error Responses:**
- `401` — Missing or invalid bearer token
- `404` — Erf not found in CADASTRE_PARCELS_STORE
- `503` — DATA-007 service unavailable (fail-closed, advisory-only)

---

## 7. Authorization & Tenancy

- **Authentication:** `requireAuth()` middleware — bearer token required
- **Authorization:** All authenticated users can query flood/coastal screening (no role restriction per FEAT-SPAT-002)
- **Tenancy:** Route scoped to `tenantId` from resolved identity; erf lookup confined to tenant's accessible parcels
- **PII:** No owner names or personal data returned; only erf number, hazard status, area affected
- **PII Scrub:** `scrubParcelData` applied before any LLM payload (if AI summary generated)

---

## 8. GIS & Spatial-Data Implications

- **Coordinate System:** EPSG:4326 `[longitude, latitude]` at interchange boundary (AGENTS.md §3)
- **Flood/Coastal Layers:** Polygon geometries from `DATA-007` (GeoJSON/PMTiles, parcel-accurate)
- **Spatial Intersection:** Turf.js `booleanIntersects` for erf boundary vs hazard zones; `area` for percentage calculation
- **Null-Island Guard:** Reject any analysis centering on `[0,0]` (AGENTS.md §3)
- **Range Validation:** Verify longitude `[-180, 180]`, latitude `[-90, 90]` (AGENTS.md §3)
- **Missing/Unavailable:** Outside layer extent → `UNAVAILABLE`; no intersection → `No mapped intersection`; unknown accuracy → review required
- **No "Flood-Clear" Badge:** Explicitly not issued — per FEAT-SPAT-002 §5

---

## 9. Acceptance Criteria (Definition of Done)

1. **Flood intersection:** Given an erf intersecting a flood zone, returns `floodIntersection.intersects: true` with affected area and percentage
2. **Return periods:** Given `?returnPeriod=100`, returns only the 1:100 year intersection data
3. **Coastal setback:** Given an erf intersecting coastal setback, returns `coastalSetback.intersects: true` with affected area
4. **No intersection:** Given an erf outside all hazard zones, returns `intersects: false` for both flood and coastal
5. **Outside extent:** Returns `overallRisk: 'unavailable'` with appropriate provenance
6. **Partial coverage:** Returns `affectedPercentage` calculated from Turf.js area intersection
7. **Multiple return periods:** Returns data for all available return periods when no filter specified
8. **Advisory labeling:** Any AI-generated content badged as `AI-generated insight (Advisory only)`
9. **Tests:** All TDD tests pass (0 failures)
10. **Quality gates:** `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` all pass

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| DATA-007 not yet ingested/validated | High | High | Plan is PLAN_DRAFT; implementation blocked until DATA-007 complete |
| Flood line accuracy uncertain | Medium | High | Advisory-only labeling; never issue "flood-clear" badge |
| Coastal setback vs flood line conflict | Low | Medium | Separate layers with separate provenance; report both independently |
| ADR-0025 remains Proposed | Medium | Medium | Do not rely on ADR-0025; document as assumption |

---

## 11. Rollback & Recovery

- Route is additive (new endpoint) — no existing functionality affected
- If DATA-007 service fails, return 503 with advisory message (fail-closed)
- No database schema changes
- No existing routes modified

---

## 12. Definition of Done Checklist

- [ ] DATA-007 ingested and validated (GeoJSON/PMTiles, parcel-accurate)
- [ ] `FloodCoastalScreeningService.ts` implemented with all TDD tests passing
- - [ ] `GET /api/permitwise/parcels/:sg26/flood-coastal-screen` route mounted in `server.ts`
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
- Approval must name the exact Plan ID: `PLAN-2026-10-30-PBI-016-FLOOD-COASTAL-SCREENER`
- Approval must confirm DATA-007 is resolved (flood & coastal lines ingested and validated)

---

**End of Plan**