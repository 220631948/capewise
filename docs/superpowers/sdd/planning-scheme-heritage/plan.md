# Implementation Plan — Planning Scheme & Heritage Spatial Register Package

Branch: `feat/planning-scheme-heritage-package`
Base commit: `58d543c`
Campaign: 4-feature statutory development rights, secondary dwelling feasibility, and HPOZ spatial engine.

## Why this package
1. **Heritage integrity**: The parcel drawer currently displays `Heritage overlay: Data unavailable` because no spatial layer was wired. This campaign brings official promulgated City of Cape Town HPOZ polygons (Bo-Kaap, Cape Town Central, Wynberg, Simon's Town, Retreat) with grading and Section 34 NHRA permit triggers.
2. **Investor feasibility**: Residential property buyers constantly evaluate whether they can construct a second dwelling (granny flat / rental cottage) on Single Residential (SR1/SR2) land under the City of Cape Town Municipal Planning By-Law (MPBL).
3. **Statutory setbacks**: Setback lines (street and common boundaries) dictate the actual buildable footprint within a cadastral parcel.

## Features
- **F1**: Promulgated CoCT HPOZ Dataset & Spatial Query Engine (`HeritageService.ts`) + Drawer & Overview Card Wiring (shifting heritage to `VERIFIED`).
- **F2**: DMS 2015 Development Rights & Secondary Dwelling Feasibility Calculator (`DevelopmentRightsService.ts`) + Unit Test Suite.
- **F3**: Statutory Setback & Buildable Footprint Geometry Generator (`ZoningEnvelopeMassingService.ts`) + MapLibre vector canvas layer.
- **F4**: `DevelopmentRightsCard.tsx` UI component + `ParcelPlanningTab.tsx` integration + PDF dossier due diligence section.

## Task Breakdown & Dependency Graph

```
Task 1 (HPOZ GeoJSON + HeritageService + Drawer Wiring)
   │
   ├───► Task 2 (DMS 2015 Development Rights Service + Tests)
   │        │
   │        └───► Task 4 (DevelopmentRightsCard + Planning Tab + Dossier)
   │
   └───► Task 3 (Statutory Setback Envelope Generator + Map Layer)
```

Execution order:
- Task 1: Foundation HPOZ spatial dataset & service (unblocks drawer VERIFIED state).
- Task 2: Pure TypeScript DMS 2015 development rights & secondary dwelling engine with test suite.
- Task 3: Setback inset geometry generator in `ZoningEnvelopeMassingService.ts` and MapLibre layer.
- Task 4: UI integration (`DevelopmentRightsCard.tsx`), `ParcelPlanningTab.tsx`, and dossier export.

## Shared-Surface Scan
- Task 1 touches `coctHeritageBoundaries.ts`, `HeritageService.ts`, `RightDetailDrawer.tsx`, `PropertyOverviewCard.tsx`, `mapLayerRegistry.ts`.
- Task 2 touches `DevelopmentRightsService.ts`, `scripts/test-planning-heritage.ts`. INDEPENDENT of Task 1.
- Task 3 touches `ZoningEnvelopeMassingService.ts`, `mapLayerRegistry.ts`.
- Task 4 touches `DevelopmentRightsCard.tsx`, `ParcelPlanningTab.tsx`, `dossierModel.ts`, `PropertyPDFReport.tsx`. Consumes Task 1 & 2 outputs.

## Global Constraints
- EPSG:4326 `[lng, lat]` coordinates everywhere; reject `[0,0]` (Null Island).
- `coctFY2025()` is the sole FY2025 rates entry.
- Design tokens: `surface-*` + `primary-*` only; no raw hex outside theme constants.
- §10 FILE headers on every created or edited file.
- `npx tsc --noEmit` and `npx eslint --quiet "src/"` must pass before every commit.
- Strict sequential execution with fresh implementers per task.
