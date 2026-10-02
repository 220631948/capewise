# Task 3 Report — Statutory Setback & Buildable Footprint Generator

**STATUS**: DONE  
**Commit**: `f970fba` (`feat(zoning): statutory setback and buildable footprint generator (Task 3)`)  
**Base commit**: `ee061f4`  
**Branch**: `feat/planning-scheme-heritage-package`  

---

## 1. What was done (Allowlisted files only)

1. **`src/services/ZoningEnvelopeMassingService.ts` (MODIFIED)**:
   - Exported `BuildableFootprintResult` interface:
     ```typescript
     export interface BuildableFootprintResult {
       buildablePolygon: GeoJSON.Polygon | null;
       buildableAreaSqm: number;
       setbackMeters: { street: number; common: number };
       coveragePermittedSqm: number;
       isConstrained: boolean;
       sterilizedAreaSqm: number;
       sterilizedPct: number;
     }
     ```
   - Added class `ZoningEnvelopeMassingService` with static methods maintaining full backward compatibility:
     - `calculateStatutoryBulk`
     - `getDmsZoningParams`
     - `createZoningEnvelopeFeature`
     - `get3DMassingCameraConfig`
     - `get2DOverviewCameraConfig`
     - `calculateBuildableFootprint(parcelGeometry, zoningCode, erfAreaSqm)`
   - Added standalone functional export `calculateBuildableFootprint`.
   - Core implementation details:
     - Resolves statutory street and common setbacks using `DevelopmentRightsService.evaluateDevelopmentRights` (with fallback to `getDmsZoningParams`).
     - Calculates effective setback average: `(streetSetbackM + commonSetbackM) / 2`.
     - Insets the boundary polygon using `@turf/buffer` with a negative kilometer radius: `-(effectiveSetback / 1000)` km.
     - Handles zero-setback zones (e.g. GB5 zero-line commercial) by returning the full parcel polygon footprint.
     - Calculates geodesic buildable area via `@turf/area` in square meters.
     - Evaluates sterilized area (`Math.max(0, erfAreaSqm - buildableAreaSqm)`) and sterilized percentage (`(sterilizedAreaSqm / erfAreaSqm) * 100`).
     - Constrained erf detection: sets `isConstrained: true` when `buildablePolygon === null`, `buildableAreaSqm < 30`, or `sterilizedPct >= 75`.
     - Collapse handling: If the negative buffer collapses the polygon (e.g. very narrow erf or parcel dimensions smaller than setback distance), safely handles the condition by returning:
       `buildablePolygon: null`, `buildableAreaSqm: 0`, `isConstrained: true`, `sterilizedAreaSqm: erfAreaSqm`, `sterilizedPct: 100`.
     - Invalid coordinates and Null-Island `[0, 0]` rejection: validates topology and coordinates via `assertValidGeometry`. Upon `SpatialThresholdFailure`, `SpatialBoundaryFailure`, or invalid geometry, catches the exception and returns safe degradation without throwing unhandled exceptions.
     - Always adheres to WGS84 EPSG:4326 `[longitude, latitude]`.
   - AGENTS.md §10 documentation header updated.

2. **`src/registry/mapLayerRegistry.ts` (MODIFIED)**:
   - Registered canonical layer `buildable_envelope` in `MAP_LAYER_REGISTRY`:
     - `id: 'buildable_envelope'`
     - `aliases: ['buildable_footprint', 'setback_envelope']`
     - `name: 'Buildable Setback Envelope'`
     - `category: 'zoning'`
     - `sourceType: 'vector'`
     - `geometryType: 'Polygon'`
     - `capabilities: caps('buildable_envelope', 'Polygon', 'vector', { supportsEditing: false })`
     - `defaultOpacity: 0.35`
     - `opacity: 0.35`
     - `defaultVisible: false`
     - `visible: false`
     - `style: { color: '#06b6d4', fillOpacity: 0.15, lineWidth: 2, outlineColor: '#0891b2' }`
     - `description: 'Permissible building footprint envelope after statutory street and common boundary setbacks (DMS 2015)'`
     - `attribution: 'CapeWise DMS 2015 Engine'`
     - `legend: { type: 'color', items: [{ label: 'Buildable Footprint', color: '#06b6d4' }] }`
   - Automatically indexed in static lookup maps (`MAP_LAYER_BY_ID`, `MAP_LAYERS_BY_CATEGORY`).
   - AGENTS.md §10 documentation header updated.

3. **`scripts/test-planning-heritage.ts` (MODIFIED)**:
   - Added Section 3: "Statutory Setback & Buildable Footprint Generator":
     - **3.1 Normal 750m² parcel polygon (SR1)**:
       - Validates non-null `buildablePolygon` of type `Polygon` with closed 5-vertex ring.
       - Validates `buildableAreaSqm` (502.16m²) is strictly between 0 and 750m².
       - Validates `sterilizedAreaSqm` (247.84m²) is >0m².
       - Validates `sterilizedPct` (33.0%) is between 0 and 100%.
       - Validates `isConstrained === false`.
       - Validates resolved setbacks (`street: 3.5m`, `common: 1.5m`) and coverage (`375m²`).
     - **3.2 Small constrained 80m² parcel polygon (SR1)**:
       - Validates that a narrow 0.8m x 100m strip erf where statutory setbacks collapse boundary handles collapse gracefully without throwing.
       - Validates `isConstrained === true`.
       - Validates `buildablePolygon === null` and `buildableAreaSqm === 0`.
       - Validates `sterilizedAreaSqm === 80` and `sterilizedPct === 100`.
     - **3.3 Null Island [0,0] & Invalid Coordinates Safe Rejection**:
       - Validates `[0, 0]` coordinates safely degrade to `buildablePolygon: null, isConstrained: true, buildableAreaSqm: 0` without throwing.
       - Validates `null` geometry input safely degrades without throwing.
       - Validates `undefined` geometry input safely degrades without throwing.
     - **3.4 Map Layer Registry Registration (`buildable_envelope`)**:
       - Validates layer is found via `getLayer('buildable_envelope')`.
       - Validates `id`, `name`, `category: 'zoning'`, `sourceType: 'vector'`, `geometryType: 'Polygon'`.
       - Validates opacity (0.35), styling (cyan `#06b6d4`, fillOpacity 0.15, lineWidth 2, outlineColor `#0891b2`).
       - Validates attribution ('CapeWise DMS 2015 Engine') and `supportsEditing: false`.
   - AGENTS.md §10 documentation header updated.

---

## 2. Verification Evidence

- `npx tsx scripts/test-planning-heritage.ts` → **176 Passed, 0 Failed** (exit code 0).
- `npx tsc --noEmit` → **0 errors** (exit code 0).
- `npx eslint --quiet src/services/ZoningEnvelopeMassingService.ts src/registry/mapLayerRegistry.ts scripts/test-planning-heritage.ts` → **0 errors, 0 warnings** (exit code 0).
- Regression check:
  - `npx tsx src/services/planning/capewise-quality.regression.test.ts` → **33 Passed, 0 Failed** (exit code 0).
  - `npx tsx scripts/test-dossier-trust.ts` → **50 Passed, 0 Failed** (exit code 0).
  - `npx tsx scripts/test-udz-tax.ts` → **97 Passed, 0 Failed** (exit code 0).
- Committed allowlisted files:
  - `git commit -m "feat(zoning): statutory setback and buildable footprint generator (Task 3)"` (`f970fba`).
