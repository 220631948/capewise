# Task 3 Brief — Statutory Setback & Buildable Footprint Generator

## TASK
Add statutory setback boundary calculation and buildable footprint polygon generation to `ZoningEnvelopeMassingService.ts`. Register and configure the `buildable_envelope` map layer in `mapLayerRegistry.ts`.

## PURPOSE
Transform setback line rules (e.g. 3.5m street building lines and 1.5m to 3.0m common boundary lines) into an actual geometric polygon on the map canvas, showing the exact physical envelope within which buildings may be constructed.

## USER VALUE
Architects and investors can see the exact buildable area of a parcel, revealing how much of the property is sterilized by statutory setbacks and where a second dwelling can fit.

## SCOPE
1. In `src/services/ZoningEnvelopeMassingService.ts`:
   - Add method `calculateBuildableFootprint`:
     ```typescript
     export interface BuildableFootprintResult {
       buildablePolygon: GeoJSON.Polygon | null;
       buildableAreaSqm: number;
       setbackMeters: { street: number; common: number };
       coveragePermittedSqm: number;
       isConstrained: boolean;
     }
     ```
   - Insets the parcel boundary polygon by an average statutory setback buffer (using `@turf/buffer` with a negative distance, e.g. `-2.5 / 1000` km) or geometry edge offsetting.
   - If negative buffer collapses the polygon (small erf), cleanly handles the condition with `isConstrained: true` and a fallback scaled polygon or null, never throws.
   - Validates coordinates: EPSG:4326 `[lng, lat]`, rejects `[0,0]`.
2. In `src/registry/mapLayerRegistry.ts`:
   - Register layer `buildable_envelope`:
     - Category: `zoning`
     - Geometry: `Polygon`
     - Styling: cyan dashed outline (`#06b6d4`, line-dasharray `[3, 2]`), fill opacity `0.15`.
     - Description: "Statutory buildable envelope after DMS 2015 building line setbacks".
3. Update `scripts/test-planning-heritage.ts`:
   - Add tests verifying buildable footprint polygon generation for normal erf, small erf, and Null Island rejection.

## FILES / MODULES (Allowlist)
- `src/services/ZoningEnvelopeMassingService.ts` (MODIFY)
- `src/registry/mapLayerRegistry.ts` (MODIFY)
- `scripts/test-planning-heritage.ts` (MODIFY)

## ACCEPTANCE CRITERIA
1. `calculateBuildableFootprint` produces a valid EPSG:4326 Polygon smaller than the parcel boundary.
2. Buildable area (m²) is less than parcel extent (m²).
3. Null Island `[0,0]` throws `SpatialThresholdFailure` or safely degrades.
4. Layer `buildable_envelope` is registered in `mapLayerRegistry.ts`.
5. `npx tsc --noEmit` passes with 0 errors.
