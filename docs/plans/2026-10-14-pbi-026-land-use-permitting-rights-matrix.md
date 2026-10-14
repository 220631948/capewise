<!--
FILE: docs/plans/2026-10-14-pbi-026-land-use-permitting-rights-matrix.md
PURPOSE: Implementation-ready TDD plan for PBI-026 / FEAT-PERM-001 (Land Use Permitting Rights Matrix under DMS 2015, tiered public/private endpoint, and RightDetailDrawer sub-views).
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Approved Implementation Plan — Execution Requires Separate Authorization)
-->

# Implementation Plan — `PBI-026`: Land Use Permitting Rights Matrix (`FEAT-PERM-001`)

> **For Autonomous Coding Agents:** REQUIRED SUB-SKILL: Use `executing-plans` or `test-driven-development` **only when implementation is explicitly authorized by the user**. Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-14-PBI-026-PERMIT-RIGHTS-MATRIX` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `#3 PBI-026` (`P1`, score `46/60`, `WAVE-3`) |
| **Parent Specification** | [`docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) |
| **Technical Enablers & Backlog IDs** | `ENAB-019`, `CAP-004`, `ADR-0017`, `ADR-0022`, `ADR-0025`, `RES-022` |
| **Governing ADRs** | [`docs/decisions/ADR-0017-permitwise-modular-architecture.md`](../decisions/ADR-0017-permitwise-modular-architecture.md), [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict` — **NEVER** `vitest`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12 — **NEVER** split into standalone route files) |
| **Service Layer Mandate** | Modular domain services in `src/services/permitwise/` reusing `src/services/planning/DevelopmentRightsService.ts` |

---

## 1. Goal & Business Problem

Cape Town property developers, town planners, and architects currently spend days manually referencing the 450-page City of Cape Town Development Management Scheme (DMS 2015) by-law gazette to verify primary permitted rights, additional use rights, and consent use requirements for target erven.

`PBI-026` establishes the core statutory permitting rights engine of PermitWise:
1. **DMS 2015 Land Use Rules Schedule:** A fully typed, hermetic statutory rules matrix mapping base zones (`SR1`, `SR2`, `GR1`–`GR6`, `GB1`–`GB7`, `MU1`–`MU3`, `GI1`–`GI2`) to Primary Permitted Uses, Additional Uses (with statutory conditions), Consent Uses (with application type), and Prohibited Uses.
2. **Tiered Express API Endpoint:** `GET /api/permitwise/parcels/:sg26/zoning-feasibility` exposing base zoning and top 3 primary uses to unauthenticated guests with a sign-up CTA, and full rights schedules with intent search to authenticated users.
3. **Frontend Drawer Integration:** Segmented sub-navigation in `src/components/planning/ParcelPlanningTab.tsx` providing an instant-search interface with filter chips (`All`, `Primary Rights`, `Additional Uses`, `Consent Uses`) and a frosted-glass blur paywall for unauthenticated guests.

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Question | Approved Resolution |
|---|---|---|
| **DEC-PERM026-01** | Rules Data Store Architecture | **Hybrid Model:** Hardcoded in-memory TypeScript schedule (`src/services/permitwise/dms2015RulesMatrix.ts`) as the immutable baseline (0ms latency, hermetic unit testing), with optional PostgreSQL override records (`dms_zoning_overrides`) when municipal by-law amendments are detected (`ADR-0022`). |
| **DEC-PERM026-02** | Express Route Authorization | **Tiered Public/Private Endpoint:** `GET /api/permitwise/parcels/:sg26/zoning-feasibility` allows unauthenticated callers to read base zoning and top 3 primary permitted uses with `requiresAuthForFullMatrix: true`; authenticated callers receive complete additional uses, consent uses, and full search functionality. |
| **DEC-PERM026-03** | Frontend Drawer Tab Integration | **Segmented Sub-Views in Planning Tab:** In `src/components/map/RightDetailDrawer.tsx`, upgrade the existing `Planning` tab (`ParcelPlanningTab.tsx`) with segmented sub-views (`Rights Matrix (DMS 2015)`, `Departure Deltas`, `Feasibility Dossier`), preventing drawer tab bar bloat while consolidating land-use intelligence. |
| **DEC-PERM026-04** | Land Use Search & Filter UX | **Instant-Search with Filter Chips:** Search input matching natural-language terms (`"daycare"`, `"office"`, `"guesthouse"`), filter chips (`All`, `Primary`, `Additional`, `Consent`), and color-coded status badges with exact by-law section citations (e.g. `DMS 2015 §21(a)`). |
| **DEC-PERM026-05** | Guest Paywall UX Pattern | **Frosted Glass Blur Overlay:** Display base zone and top 3 primary uses clearly; downstream consent uses and search filters are blurred behind a frosted overlay with an inline `"Sign in to unlock full matrix"` action. |
| **DEC-PERM026-06** | Legal Disclaimer & Liability | **Mandatory Advisory Notice:** Prominent notice styled with WCAG AA compliance stating: `"CapeWise Feasibility Dossiers provide indicative statutory intelligence based on CoCT DMS 2015 and do not constitute formal municipal zoning certificates or town planning consulting advice."` (`RES-022`). |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
- `src/services/permitwise/dms2015RulesMatrix.ts`:
  - Typed statutory rules matrix covering standard base zones (`SR1`, `SR2`, `GR1`, `GR2`, `GR4`, `GB1`, `GB4`, `GB7`, `MU1`, `MU2`, `GI1`, `GI2`).
  - Land use intent keyword mapper translating natural terms to statutory definitions.
- `src/services/permitwise/PermitFeasibilityService.ts`:
  - Domain service evaluating parcel feasibility, integrating with `DevelopmentRightsService.ts` and `dms2015RulesMatrix.ts`.
- `server.ts`:
  - Express route `GET /api/permitwise/parcels/:sg26/zoning-feasibility` with rate limiting and optional authentication detection.
- `src/components/planning/ParcelPlanningTab.tsx`:
  - Sub-navigation segment control (`Rights Matrix`, `Departure Deltas`, `Dossier`).
  - Search input with filter chips, rights accordion cards, and guest frosted glass blur state.
- Automated tests:
  - `scripts/pbi026.permit_rights_matrix.test.ts`: Service and API contract tests using `node:test` + `node:assert/strict`.

### Out of Scope (Sequenced for Subsequent PBIs)
- Quantitative Section 42 Departure Delta calculations (`PBI-028` / `FEAT-PERM-002`).
- Hard Blocker Gate and spatial overlay clipping (`PBI-029` / `PBI-030`).
- Multi-parcel consolidation bulk yield optimizer (`PBI-031` / `FEAT-PERM-003`).
- Cryptographic SHA-256 PDF Feasibility Dossier generation (`PBI-032` / `PBI-033` / `FEAT-PERM-004`).
- Batch MPT decision PDF scraping (`RES-021` / `PBI-029`).

---

## 4. Regression Risks & Proof Strategy

| Risk ID | Risk Description | Affected Surface | Mitigation & Proof Strategy |
|---|---|---|---|
| **RISK-01** | Sub-navigation refactoring breaks existing `ParcelPlanningTab` potential scores or 3D envelope controls. | `src/components/planning/ParcelPlanningTab.tsx` | Preserve existing `DevelopmentRightsCard` and `PlanningScreeningService` components in sub-view 2 (`Departure Deltas`); verify existing quality test `zoning/dms2015-statutory-development-envelope` passes with 0 regressions. |
| **RISK-02** | Unauthenticated callers access complete commercial consent use schedules without logging in. | `server.ts` (`GET /api/permitwise/parcels/:sg26/zoning-feasibility`) | Test unauthenticated request returns strictly `primaryUses.slice(0, 3)` and `requiresAuthForFullMatrix: true`; test authenticated request with valid Firebase ID token returns complete schedule. |
| **RISK-03** | Unknown or legacy zoning codes (e.g. `UNKNOWN`, `UNDETERMINED`) cause unhandled exceptions. | `src/services/permitwise/dms2015RulesMatrix.ts` | Provide safe fallback category `General / Unspecified` with warning notice rather than throwing unhandled errors. |
| **RISK-04** | Broken relative markdown links or documentation drift. | `docs/` | Run `node scripts/qa/verify-doc-links.mjs` verifying 0 broken links. |

---

## 5. Task 0: Measured Baseline Census (Read-Only Pre-Flight)

Before writing any code during implementation:
1. Verify `src/services/planning/DevelopmentRightsService.ts` exists and exports `DevelopmentRightsService`.
2. Inspect `server.ts` route structure around line 4000 to identify the registration site for `/api/permitwise/*`.
3. Inspect `src/components/planning/ParcelPlanningTab.tsx` to understand existing sub-component hierarchy.
4. Run baseline quality tests:
   ```bash
   npm run test:quality
   node scripts/qa/verify-doc-links.mjs
   ```

---

## 6. Step-by-Step TDD Implementation Tasks

### Task 1: DMS 2015 Rules Matrix & Land Use Intent Mapper (Domain Service)
- **Files to create/modify:**
  - Create `src/services/permitwise/dms2015RulesMatrix.ts`
  - Create `src/services/permitwise/PermitFeasibilityService.ts`
  - Create `scripts/pbi026.permit_rights_matrix.test.ts`
- **Red Step:** Write unit tests in `scripts/pbi026.permit_rights_matrix.test.ts` asserting:
  - Exact primary uses for `SR1` (`Dwelling house`, `Private road`, `Open space`, `Home occupation`).
  - Additional uses for `SR1` with statutory conditions (`Second dwelling` under MPBL §35, `Bed & breakfast`).
  - Consent uses for `SR1` with application types (`Place of instruction`, `Place of worship`, `House shop`).
  - Intent search mapper matches `"daycare"` -> `Place of instruction` (`CONSENT_REQUIRED`, `DMS 2015 §21`).
  - Fallback handling for unknown zoning strings.
- **Green Step:** Implement `dms2015RulesMatrix.ts` and `PermitFeasibilityService.ts`.
- **Refactor Step:** Verify zero external runtime dependencies and sub-millisecond execution.
- **Verification Command:** `npx tsx --test scripts/pbi026.permit_rights_matrix.test.ts`

### Task 2: Tiered Express Route `GET /api/permitwise/parcels/:sg26/zoning-feasibility`
- **Files to create/modify:**
  - Modify `server.ts`
  - Modify `scripts/pbi026.permit_rights_matrix.test.ts`
- **Red Step:** Add contract tests asserting:
  - Unauthenticated request returns HTTP 200 with `baseZone`, `primaryUses` (capped at 3), `requiresAuthForFullMatrix: true`, and `statutoryNotice`.
  - Authenticated request (`Authorization: Bearer <token>`) returns HTTP 200 with full `primaryUses`, `additionalUses`, `consentUses`, and `requiresAuthForFullMatrix: false`.
  - Invalid SG26 code returns HTTP 400 with standardized error JSON.
- **Green Step:** Wire route in `server.ts` using `limiter` and optional token verification.
- **Refactor Step:** Ensure zero lint or type errors and audit log emission on authenticated queries.
- **Verification Command:** `npx tsx --test scripts/pbi026.permit_rights_matrix.test.ts`

### Task 3: Sub-Navigation & Rights Matrix UI in `ParcelPlanningTab.tsx`
- **Files to create/modify:**
  - Modify `src/components/planning/ParcelPlanningTab.tsx`
  - Create `src/components/planning/permitwise/PermitRightsMatrixView.tsx`
- **Red Step:** Add component test / smoke check asserting:
  - Segmented control renders sub-views: `Rights Matrix (DMS 2015)`, `Departure Deltas`, `Feasibility Dossier`.
  - Instant search input filters uses dynamically.
  - Filter chips toggle active use categories.
  - Unauthenticated guest view renders frosted glass blur with `"Sign in to unlock"` call to action.
- **Green Step:** Implement `PermitRightsMatrixView.tsx` and mount inside `ParcelPlanningTab.tsx`.
- **Refactor Step:** Verify WCAG 2.2 AA contrast compliance and design token adherence (`surface-*`, `primary-*`).
- **Verification Command:** `npx tsc --noEmit && npm run test:quality`

### Task 4: End-to-End Regression & Documentation Sync
- **Files to create/modify:**
  - Modify `docs/planning/15-NEXT-WORK-QUEUE.md` (Move `PBI-026` to `NOW READY` or completed ledger).
  - Verify link integrity.
- **Verification Command:**
  ```bash
  npm run test:quality
  node scripts/qa/verify-doc-links.mjs
  npx eslint "src/components/planning/" "server.ts" --quiet
  ```

---

## 7. Definition of Done (DoD)
1. `scripts/pbi026.permit_rights_matrix.test.ts` passes 100% green via `npx tsx --test`.
2. `npm run test:quality` passes with 40/40 tests green.
3. `node scripts/qa/verify-doc-links.mjs` reports 0 broken active links.
4. `npx tsc --noEmit` reports 0 TypeScript errors.
5. All 47 pre-existing working-tree files on `feat/landing-round2` preserved intact.
6. Timestamped AI session record updated in `.ai-memory/`.
