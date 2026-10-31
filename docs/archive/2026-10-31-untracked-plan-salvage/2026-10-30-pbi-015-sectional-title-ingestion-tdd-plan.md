<!--
FILE: docs/plans/2026-10-30-pbi-015-sectional-title-ingestion-tdd-plan.md
PURPOSE: Implementation-ready TDD plan for PBI-015 / FEAT-PROP-001 (Sectional Title Schemes Ingestion & Unit Disambiguation). Documents the architecture, tasks, dependencies, acceptance criteria, and quality gates for implementing sectional title scheme and unit ingestion.
RESPONSIBILITIES:
  - Define scope, in-scope and out-of-scope boundaries
  - Define ordered TDD tasks with dependency relationships
  - Define quality gates and acceptance criteria
  - Map to user interview decisions (many-to-many scheme-erf with versioned boundaries; hybrid PQ with audit trail; EUA linked to parent unit; lazy refresh on user view)
ARCHITECTURE ROLE:
  - Planning boundary for PBI-015 implementation; references FEAT-PROP-001 spec, RES-004 research spike, DATA-004 dependency
KEY ELEMENTS:
  - TDD task list (Tasks 1-7)
  - Component/data model changes (SectionalSchemeRecord, SectionalUnitRecord)
  - API contracts (GET /api/schemes/:schemeId/units, GET /api/parcels/:parcelId/sectional-scheme)
  - Authorization and tenancy considerations
  - GIS and spatial-data implications (parent erf footprint only, not unit geometry)
  - Acceptance criteria and Definition of Done
DEPENDENCIES:
  - FEAT-PROP-001 spec (docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md)
  - RES-004 research spike (Sectional Title Data Licensing — BLOCKER, unresolved)
  - DATA-004 (Deeds Feed Licensing)
  - AGENTS.md §7 tokens, §8 headers, §9 baselines, §18 operating contract
DATA FLOW:
  Input: User searches for apartment building by name or address
  Output: Sectional scheme roster with units (section number, door number, floor area, PQ), unit-specific rates calculation
CHANGE NOTES:
  - 2026-10-30: Created from user interview decisions (many-to-many scheme-erf with versioned boundaries; hybrid PQ static+dynamic with audit trail; EUA linked to parent unit with EUA ID; lazy refresh on user view)
AI AGENT NOTES:
  - This is PLANNING ONLY - no implementation authorization. Explicit user approval required before any product code changes.
  - All decisions from user interview are recorded; do not deviate without re-interview.
  - RES-004 is unresolved (vendor licensing/pricing) — PBI-015 remains BLOCKED until RES-004 completes.
  - ADR-0025 is Proposed — not relied upon.
== END HEADER ==
-->

# Implementation Plan — PBI-015: Sectional Title Schemes Ingestion & Unit Disambiguation

## Document Control

| Field | Value |
|-------|-------|
| **Plan ID** | `PLAN-2026-10-30-PBI-015-SECTIONAL-TITLE-INGESTION` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `NEXT` #1 — PBI-015 |
| **Parent Specification** | `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md` (LEVEL A, PROPOSED) |
| **Blocking Research Spike** | `RES-004` (Sectional Title Data Licensing & Feed Pricing — unresolved) |
| **Dependency** | `DATA-004` (Deeds Sectional Title Deeds Feed), `DATA-005` (Surveyor-General Sectional Title Plans) |
| **Governing ADRs** | None specific |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (node:test + node:assert/strict) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (AGENTS.md §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/planning/` |
| **Current Status** | PLAN_DRAFT — BLOCKED on RES-004 |

---

## 1. Goal & Business Problem

An apartment marketing address may resolve only to its parent erf. Agents need to distinguish scheme, registered section and door number before describing unit-specific extent, value or transfer history. Public parent geometry cannot establish unit data. PBI-015 builds the ingestion pipeline and disambiguation UI for sectional title schemes and units.

---

## 2. User Interview Decisions (Recorded 2026-10-30)

| Decision | Question | User Decision |
|----------|----------|---------------|
| Scheme-erf boundary model | Many-to-many mapping? Versioned boundaries? | **Many-to-many with versioned boundaries** |
| Participation Quota (PQ) | Static from founding docs or dynamic from floor areas? | **Hybrid: static registered PQ + dynamic recalculation, with audit trail** |
| Exclusive Use Areas (EUAs) | How to model EUAs without erf numbers? | **Link EUA to parent unit with EUA ID** |
| Refresh policy | Scheduled refresh or lazy on user view? | **Lazy refresh on user view** |

---

## 3. In Scope & Out of Scope

### In Scope
- Sectional scheme names linked to parent cadastral erf numbers
- Unit roster ingestion: Section Number, Unit Door Number, Floor Area (m²), Participation Quota (PQ)
- Scheme-erf many-to-many mapping with versioned boundaries (for scheme amendments)
- EUA linkage: EUAs linked to parent unit with EUA ID (no separate erf)
- Disambiguation UI: When parent erf contains multiple sectional units, show interactive unit selection
- Unit-specific municipal rates derivation: Erf Valuation × PQ
- Manual unit entry fallback for unindexed sectional schemes
- API endpoints: `GET /api/schemes/:schemeId/units`, `GET /api/parcels/:parcelId/sectional-scheme`
- Authentication: `requireAuth()` on routes
- Tenant scoping via `tenantId`

### Out of Scope
- Detailed 3D interior floor plans or architectural section drawings
- Body Corporate financial audit statements or AGM minutes (private records)
- Automated deeds office ingestion (requires licensed feed — RES-004)
- Multi-scheme batch ingestion
- Owner PII display (explicitly excluded per FEAT-PROP-001 §26)

---

## 4. Component & Data Model Changes

### 4.1 New Files

| File | Purpose |
|------|---------|
| `src/services/planning/SectionalTitleService.ts` | Core service: scheme lookup, unit roster, PQ calculation, EUA linkage |
| `src/services/planning/SectionalTitleService.test.ts` | TDD tests |
| `src/server/routes/sectional-title.ts` (or mount in `server.ts`) | Express route handlers |
| `src/components/map/SectionalUnitsTab.tsx` | UI tab for scheme unit roster (defer to UI phase) |

### 4.2 Modified Files

| File | Change |
|------|--------|
| `server.ts` | Mount sectional title routes with `requireAuth()`, rate limiting |
| `src/components/map/ParcelDetailDrawer.tsx` | Add "Scheme Units" tab when parcel is sectional title parent erf |

### 4.3 Data Model

```typescript
interface SectionalSchemeRecord {
  id: string;               // Scheme Key, e.g. "SS_124_2018"
  parentErfId: string;
  schemeName: string;
  schemeNumber: string;     // e.g. "124/2018"
  allotmentArea: string;
  totalUnitsCount: number;
  versionedBoundaries: Array<{
    effectiveFrom: string;
    effectiveTo: string | null;
    erfIds: string[];       // Parent erves in scheme at this version
  }>;
  units: Array<SectionalUnitRecord>;
}

interface SectionalUnitRecord {
  sectionNumber: number;
  doorNumber?: string;
  floorAreaM2: number;
  participationQuota: number;      // Registered PQ from founding docs
  participationQuotaCalculated?: number; // Dynamic recalculation from floor areas
  participationQuotaAuditTrail: Array<{
    value: number;
    source: 'registered' | 'calculated';
    effectiveFrom: string;
    reason: string;
  }>;
  exclusiveUseAreas?: Array<{
    euaId: string;
    type: 'parking' | 'storage' | 'garden' | 'other';
    description: string;
  }>;
  lastTransferDate?: string;
  lastTransferPriceZar?: number;
}
```

---

## 5. TDD Task List (Ordered)

| Task | Description | Dependencies | Status |
|------|-------------|--------------|--------|
| **T1** | Write failing tests for `SectionalTitleService` (scheme lookup, unit roster, PQ calculation, EUA linkage) | None | Not started |
| **T2** | Implement `SectionalTitleService.ts` | T1 | Not started |
| **T3** | Write failing tests for Express routes | T2 | Not started |
| **T4** | Implement route handlers with `requireAuth()`, rate limiting | T3 | Not started |
| **T5** | Mount routes in `server.ts` | T4 | Not started |
| **T6** | Implement `SectionalUnitsTab.tsx` UI component | T4 | Not started |
| **T7** | Add "Scheme Units" tab to parcel detail drawer when parent erf is sectional | T6 | Not started |
| **T8** | Run quality gates | T7 | Not started |

---

## 6. API Contract

### `GET /api/schemes/:schemeId/units`

**Authentication:** `requireAuth()`

**Response (200):**
```json
{
  "schemeId": "SS_124_2018",
  "schemeName": "SS The Verge 124/2018",
  "parentErfId": "C00000000000123456789",
  "schemeNumber": "124/2018",
  "totalUnitsCount": 42,
  "totalPQ": 1.0,
  "units": [
    {
      "sectionNumber": 101,
      "doorNumber": "204",
      "floorAreaM2": 85,
      "participationQuota": 0.0245,
      "exclusiveUseAreas": ["Parking Bay P12", "Storeroom S4"]
    }
  ]
}
```

### `GET /api/parcels/:parcelId/sectional-scheme`

**Response (200):**
```json
{
  "parcelId": "C00000000000123456789",
  "erfNumber": "123456",
  "isSectionalTitleParent": true,
  "schemes": [
    {
      "schemeId": "SS_124_2018",
      "schemeName": "SS The Verge 124/2018",
      "schemeNumber": "124/2018",
      "totalUnits": 42
    }
  ]
}
```

---

## 7. Authorization & Tenancy

- **Authentication:** `requireAuth()` — bearer token required
- **Authorization:** Guest can see scheme overview; individual unit details require Pro tier (`standard_user`)
- **Tenancy:** Route scoped to `tenantId` from resolved identity
- **PII:** Zero owner names; only unit number, extent, PQ (per FEAT-PROP-001 §26)

---

## 8. GIS & Spatial-Data Implications

- **Coordinate System:** EPSG:4326 `[longitude, latitude]` (AGENTS.md §3)
- **Scheme Footprint:** Parent erf polygon only — unit detail card clearly states spatial geometry reflects scheme parent land parcel, not individual unit (per FEAT-PROP-001 §22)
- **No Unit Geometry:** Unit-level geometries are NOT stored or displayed (sectional title units don't have separate registered geometries in most cases)
- **Null-Island Guard:** Reject any analysis centering on `[0,0]` (AGENTS.md §3)

---

## 9. Acceptance Criteria (Definition of Done)

1. **Scheme lookup:** Given a scheme ID, returns scheme details with unit roster
2. **Parcel-to-scheme:** Given a parent erf parcel ID, returns linked sectional schemes
3. **Door number search:** Search "The Verge Unit 204" navigates to unit detail card
4. **PQ calculation:** Unit-specific municipal rates = Erf Valuation × PQ
5. **Multiple schemes:** Same door number in two schemes prompts selection (not auto-resolve)
6. **Missing data:** Missing licensed unit data declines unit-specific output (no fabricated data)
7. **No owner PII:** No owner names in response
8. **Manual fallback:** User can input Door Number, Extent (m²), estimated PQ for unindexed units
9. **Loading/Empty/Error states:** All handled per AGENTS.md §9.M
10. **Tests:** All TDD tests pass (0 failures)
11. **Quality gates:** `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate` all pass

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| RES-004 unresolved (vendor licensing) | High | High | Plan is PLAN_DRAFT; BLOCKED until RES-004 completes |
| Vendor pricing prohibitive | Medium | High | Explore hybrid/caching model; partial coverage first |
| No caching rights | Medium | High | Negotiate caching terms; consider API-only model |
| POPIA compliance issues | Low | High | Legal review before signing any data license |
| Deeds Office direct access not feasible | High | Medium | Focus on commercial aggregators (WinDeed, Lightstone, SearchWorks) |

---

## 11. Rollback & Recovery

- Routes are additive — no existing functionality affected
- No database schema changes (data comes from licensed external feed)
- No existing routes modified
- Manual fallback preserves existing parcel detail behavior

---

## 12. Definition of Done Checklist

- [ ] RES-004 research spike completed (vendor licensing agreement or clear path)
- [ ] `SectionalTitleService.ts` implemented with all TDD tests passing
- - [ ] `GET /api/schemes/:schemeId/units` route mounted
- - [ ] `GET /api/parcels/:parcelId/sectional-scheme` route mounted
- [ ] `SectionalUnitsTab.tsx` UI component implemented
- [ ] "Scheme Units" tab appears on parent erf parcel detail drawer
- [ ] `tsc --noEmit` = 0 errors
- - [ ] `eslint src/` = clean
- - [ ] `npm run test:quality` = 100% pass
- - [ ] `security:gate` = clean
- - [ ] `compliance:check` = reviewed
- - [ ] `docs:links` = 0 failures
- - [ ] `governance:gate` = PASS
- [ ] `FILE:` header maintained on all new files
- [ ] Implementation authorization explicitly obtained from user

---

## 13. Explicit Implementation Authorization Required

This plan is **PLAN_DRAFT**. Per `AGENTS.md` §19.10 and `AGENT_TASK_PROTOCOL.md` §2:

- Queue listing is NOT implementation authorization
- This document is NOT implementation authorization
- Explicit user approval is required before any product code changes
- Approval must name the exact Plan ID: `PLAN-2026-10-30-PBI-015-SECTIONAL-TITLE-INGESTION`
- Approval must confirm RES-004 is resolved (vendor licensing agreement obtained)

---

**End of Plan**