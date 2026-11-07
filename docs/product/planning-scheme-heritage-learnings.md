<!--
FILE: docs/product/planning-scheme-heritage-learnings.md
PURPOSE: Product planning or feature document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Engineering Learnings — Planning Scheme & Heritage Spatial Register Package

**Date:** 2026-09-14  
**Project:** CapeWise Urban Property Intelligence  
**Component:** Spatial Engine & Planning Scheme Register  

---

## 1. Key Architectural Learnings

### 1.1 Offline-First Promulgated GeoJSON vs. Flaky Remote GIS
- **Context**: Relying on live ArcGIS FeatureServer queries for statutory overlay checks (such as HPOZ or UDZ) introduces intermittent network failures, CORS challenges, latency spikes (>1.2s), and sudden token expirations.
- **Decision**: Embedding promulgated provincial gazette boundaries as clean, topology-validated GeoJSON polygons in `src/data/coctHeritageBoundaries.ts` yields deterministic, instantaneous (<1ms) point-in-polygon queries using `@turf/boolean-point-in-polygon`.
- **Takeaway**: For statutory boundary registries that only change via official gazette notices (infrequently), client/server local GeoJSON caching provides 100% reliability, enables offline-first operation, and eliminates third-party endpoint fragility.

### 1.2 Dual Spatial Inclusion: `inside` vs `buffer_50m` vs `clear`
- **Context**: In South African planning law (specifically NHRA §34 and MPBL §136), properties immediately abutting or within 50m of a heritage area are subject to visual impact and contextual height scrutiny, even if not technically inside the overlay.
- **Pattern**: `HeritageService.checkHeritageStatus()` computes both exact polygon containment and geodesic distance via `@turf/point-to-polygon-distance`. It tags properties inside as `status: 'inside'` (`VERIFIED`), properties within 50m as `status: 'buffer_50m'` (`COMPUTED`), and distant properties as `status: 'clear'` (`VERIFIED`).
- **Benefit**: Analysts and conveyancers are warned of adjacent statutory visual constraints before plan submission, preventing costly delays.

### 1.3 Adaptive Feasibility Rules Engine
- **Context**: Different base zoning categories have radically different development metrics: residential lots care about secondary dwellings, site coverage, and parking bays; commercial lots care about FAR, maximum GFA, and permitted use matrices.
- **Implementation**: `DevelopmentRightsService.evaluateDevelopmentRights` dynamically produces structured outputs for both profiles without forcing unnatural shapes onto mismatched zones. Residential zones receive a rich `SecondaryDwellingFeasibility` contract (120m² cap, 50% GFA ratio, MPBL §35 conditions); commercial zones receive a `CommercialBulkRights` contract (floor factor, height limit, permitted uses).
- **Benefit**: The UI (`DevelopmentRightsCard.tsx`) and PDF report adaptively render only the pertinent metrics, keeping the interface uncluttered and professional.

### 1.4 Polygon Setback Insetting & Graceful Collapse Handling
- **Context**: Insetting parcel boundaries by negative buffer distance (`@turf/buffer(poly, -dist, { units: 'kilometers' })`) can cause narrow or irregularly shaped lots to collapse into null geometries or multi-polygons with zero area.
- **Pattern**: `ZoningEnvelopeMassingService.calculateBuildableFootprint` explicitly tests for polygon degradation. If the inset collapses, it safely catches the condition, flags `isConstrained: true`, marks `sterilizedPct: 100`, and returns `buildablePolygon: null` without throwing runtime exceptions.
- **Benefit**: Zero unhandled exceptions on odd cadastre slivers or narrow right-of-way parcels.

---

## 2. Best Practices for Future Feature Packages
- **Chunk Pinning in `vite.config.ts`**: Keep transitive turf modules pinned in `vendor-turf` to prevent heavy GIS dependencies from leaking into the eager application entry chunk.
- **Hermetic Unit Test Runners**: Standalone test runners (`npx tsx scripts/test-planning-heritage.ts`) provide sub-second verification loops (215 tests in 2.1s) without requiring heavy test runner harnesses or browser instantiation.
