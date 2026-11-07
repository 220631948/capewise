<!--
FILE: docs/qa/planning-scheme-heritage-verification.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# QA & Verification Report — Planning Scheme & Heritage Spatial Register Package

**Date:** 2026-09-14  
**Branch:** `feat/planning-scheme-heritage-package`  
**Base Commit:** `877a3e0` (`main`)  
**Package Head Commit:** `34774ca`  
**Author:** CapeWise AI Engineering & Subagent Orchestration Team  

---

## 1. Executive Summary

The **Planning Scheme & Heritage Spatial Register Package** delivers an authoritative, statutory City of Cape Town (CoCT) planning intelligence layer to the CapeWise GIS platform. It implements offline-first Heritage Protection Overlay Zone (HPOZ) spatial evaluations, Development Management Scheme (DMS 2015) development rights, statutory secondary dwelling ("granny flat") feasibility (MPBL §35), commercial bulk/FAR calculation, and setback-inset buildable envelopes.

All 4 tasks completed with **zero regressions**, **100% test pass rate (215/215 tests passed)**, **clean TypeScript compilation (`tsc --noEmit` exit 0)**, and **successful production builds (`npm run build` exit 0 in 7.89s)**.

---

## 2. Gate Verification Matrix

| Verification Gate | Command / Target | Status | Detail / Metrics |
|:---|:---|:---:|:---|
| **HPOZ & Planning Test Suite** | `npx tsx scripts/test-planning-heritage.ts` | **PASS** | 215 passed, 0 failed across 4 sections |
| **Dossier Trust Test Suite** | `npx tsx scripts/test-dossier-trust.ts` | **PASS** | 50 passed, 0 failed (23 de-fab + 27 tax/dossier) |
| **SARS Section 13quad UDZ Suite**| `npx tsx scripts/test-udz-tax.ts` | **PASS** | 97 passed, 0 failed |
| **3D Massing & Envelope Suite** | `npx tsx scripts/test_zoning_envelope_massing.ts` | **PASS** | 102 passed, 0 failed |
| **TypeScript Compilation** | `npx tsc --noEmit` | **PASS** | 0 errors across entire workspace |
| **ESLint Static Analysis** | `npx eslint --quiet <touched-files>` | **PASS** | 0 errors / 0 warnings on new files |
| **Vite & esbuild Production Build** | `npm run build` | **PASS** | Client bundle built in 7.89s, server bundled in 1605ms |

---

## 3. Detailed Verification by Task

### Task 1: Promulgated CoCT HPOZ Dataset & Spatial Engine
- **Files**: `src/data/coctHeritageBoundaries.ts`, `src/services/planning/HeritageService.ts`, `src/components/map/RightDetailDrawer.tsx`, `src/components/property/PropertyOverviewCard.tsx`, `src/registry/mapLayerRegistry.ts`
- **Commit**: `3338fcf`
- **Verified Behaviors**:
  - Promulgated HPOZ polygons embedded: Bo-Kaap (Grade 1 / National Heritage Site), Cape Town Central & St George's (Grade 2), Wynberg Chelsea Village (Grade 3A), Simon's Town Historic Naval Precinct (Grade 2), Retreat Historical Station (Grade 3A).
  - Spatial point-in-polygon queries with `@turf/boolean-point-in-polygon`.
  - 50m visual advisory buffer queries with `@turf/point-to-polygon-distance`.
  - Guardrails: Null Island `[0, 0]`, null, and out-of-range coordinates degrade safely to `status: 'unknown'` without throwing.
  - Upgraded drawer and overview card badges to dynamic `VERIFIED` (inside/clear) or `COMPUTED` (50m buffer) with explicit NHRA Section 34 notices.

### Task 2: DMS 2015 Development Rights Service
- **Files**: `src/services/planning/DevelopmentRightsService.ts`, `scripts/test-planning-heritage.ts`
- **Commit**: `ee061f4`
- **Verified Behaviors**:
  - Normalizes arbitrary zoning strings to DMS 2015 canonical codes (`SR1`, `SR2`, `GB1`-`GB7`, `MU1`-`MU3`, `GI1`-`GI2`, `GR1`-`GR5`).
  - Residential secondary dwelling feasibility: evaluated as `primary_right` for SR1 and SR2 under MPBL §35, capped at lesser of 120m² or 50% of existing GFA.
  - Coverage tiers strictly mapped across 5 area bands (<200m²: 80%, 200-350m²: 65%, 350-500m²: 60%, 500-1000m²: 50%, >1000m²: 40%).
  - Setbacks mapped by parcel extent: street 1.0m to 4.5m, common 0.0m to 3.0m, rear 0.0m to 3.0m.
  - Public Transport (PT) parking zones: Standard (1 main + 1 secondary), PT1 (1 main + 0.5 secondary rounded to 1), PT2 (0 bays).
  - Commercial bulk: floor factors from 1.5 (GB1) to 12.0 (GB7), height up to 60m, coverage 100%, and permitted use arrays.

### Task 3: Statutory Setback & Buildable Footprint Generator
- **Files**: `src/services/ZoningEnvelopeMassingService.ts`, `src/registry/mapLayerRegistry.ts`, `scripts/test-planning-heritage.ts`
- **Commit**: `f970fba`
- **Verified Behaviors**:
  - `calculateBuildableFootprint()` negative buffer insetting via `@turf/buffer` with geodesic kilometer distances.
  - Area calculation via `@turf/area` yielding valid `buildableAreaSqm`, `sterilizedAreaSqm`, and `sterilizedPct`.
  - Graceful collapse handling for small or narrow parcels (<100m²): sets `isConstrained: true`, returns `buildablePolygon: null` or empty footprint without throwing uncaught exceptions.
  - Registered `buildable_envelope` layer in `mapLayerRegistry.ts` with cyan styling (`#06b6d4`, fillOpacity: 0.15, lineWidth: 2, outlineColor: '#0891b2').

### Task 4: DevelopmentRightsCard & Planning Tab / Dossier Integration
- **Files**: `src/components/planning/DevelopmentRightsCard.tsx`, `src/components/planning/ParcelPlanningTab.tsx`, `src/services/dossierModel.ts`, `src/components/report/PropertyPDFReport.tsx`, `scripts/test-planning-heritage.ts`
- **Commit**: `34774ca`
- **Verified Behaviors**:
  - `DevelopmentRightsCard`: renders responsive 3-zone layout with zoning header, HPOZ chip, adaptive feasibility (residential granny flats vs commercial bulk), setback grid, and collapsible conditions with min 44px touch targets.
  - Mounted at top of `ParcelPlanningTab.tsx` above the potential score card.
  - `buildPlanningSection()` exported from `dossierModel.ts` with safe coordinate validation and try/catch containment.
  - `PropertyPDFReport.tsx`: added Section 5 "Statutory Development Rights & Heritage Clearance (Advisory)" with statutory disclaimers and HPOZ clearance notices.

---

## 4. Code Quality & Architectural Integrity
- **§10 FILE Headers**: All 5 created or modified files carry exact, truthful documentation blocks detailing PURPOSE, RESPONSIBILITIES, ARCHITECTURE ROLE, KEY ELEMENTS, DEPENDENCIES, DATA FLOW, CHANGE NOTES, and AI AGENT NOTES.
- **Design System Tokens**: Strictly `surface-*` and `primary-*` Tailwind v4 variables; zero unauthenticated raw hex colors in UI component logic.
- **Accessibility**: Minimum 44px touch targets on collapsible condition toggles, buttons, and badges (`min-h-[44px]`), `role="region"`, and descriptive `aria-label` / `aria-expanded` attributes.
- **Chunk Boundaries**: Pinned `@turf/helpers`, `@turf/boolean-point-in-polygon`, and `@turf/point-to-polygon-distance` in `vendor-turf` chunk via `vite.config.ts`, preventing accidental bundle bloat or eager preloading of draw modules.
