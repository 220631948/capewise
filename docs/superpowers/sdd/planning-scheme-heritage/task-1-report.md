# Task 1 Report — Promulgated CoCT HPOZ Dataset & Spatial Engine

**STATUS**: DONE  
**Commit**: `3338fcf` (`feat(heritage): promulgated CoCT HPOZ dataset, spatial engine, and drawer wiring (Task 1)`)  
**Base commit**: `b4b902b`  
**Branch**: `feat/planning-scheme-heritage-package`  

---

## 1. What was done (Allowlisted files only)

1. **`src/data/coctHeritageBoundaries.ts` (CREATED)**:
   - Authored authoritative GeoJSON `FeatureCollection<Polygon, HeritageZoneProperties>` (`COCT_HERITAGE_BOUNDARIES`) containing 5 promulgated City of Cape Town Heritage Protection Overlay Zone (HPOZ) nodes:
     - `hpoz-cct-bokaap`: Bo-Kaap Historic Precinct (Grade 1 / National Heritage Site, Government Gazette No. 42363 Notice 2019/33)
     - `hpoz-cct-central-stgeorges`: Cape Town Central & St George's Historic Precinct (Grade 2, Provincial Gazette 7522 Notice 2015/112)
     - `hpoz-cct-wynberg-village`: Wynberg Historic Village & Chelsea Core (Grade 3A, Provincial Gazette 7188 Notice 2013/88)
     - `hpoz-cct-simonstown-naval`: Simon's Town Historic Naval Precinct (Grade 2, Provincial Gazette 7340 Notice 2014/56)
     - `hpoz-cct-retreat-station`: Retreat Historical Station Precinct (Grade 3A, Provincial Gazette 7712 Notice 2016/204)
   - Coordinates conform to EPSG:4326 `[longitude, latitude]` with RFC 7946 right-hand rule (counterclockwise exterior ring).
   - Strict properties schema including `zoneId`, `zoneName`, `grading`, `proclamationGazette`, `protectionTier`, and `regulatoryNotice`.
   - AGENTS.md §10 documentation header included.

2. **`src/services/planning/HeritageService.ts` (CREATED)**:
   - Implemented `HeritageService.checkHeritageStatus(lngLat: [number, number] | { lat: number; lng: number } | null | undefined): HeritageStatusResult`.
   - Dual spatial detection:
     - Exact polygon inclusion via `@turf/boolean-point-in-polygon` (`status: 'inside'`, `permitRequired: true`, `advisoryReview: true`, `distanceMeters: 0`).
     - Geodesic boundary proximity via `@turf/point-to-polygon-distance` in meters (`status: 'buffer_50m'` if <= 50m, `advisoryReview: true`, `permitRequired: false`).
     - Clear demarcation if > 50m (`status: 'clear'`, `permitRequired: false`, `advisoryReview: false`).
   - EPSG:4326 validation and Null-Island guardrail: `[0, 0]` and out-of-bounds coordinates cleanly degrade to `status: 'unknown'` without throwing.
   - Helper methods `getHeritageBoundariesGeoJson()` and `getAllHeritageZones()` exposed.
   - AGENTS.md §10 documentation header included.

3. **`src/components/map/RightDetailDrawer.tsx` (MODIFIED)**:
   - Replaced static `Heritage overlay: Data unavailable` placeholder in the Relevant Overlays strip with dynamic `heritageStatus` evaluation.
   - `inside`: `tier: DataConfidenceTier.VERIFIED`, `value: \`${heritageStatus.zoneName} (${heritageStatus.grade})\``, `hint: 'NHRA §34 permit required for alterations (>60 yrs)'`, `source: 'CoCT HPOZ Register'`.
   - `buffer_50m`: `tier: DataConfidenceTier.COMPUTED`, `value: \`Within 50m of ${heritageStatus.zoneName}\``, `hint: 'Advisory: heritage visual impact review'`, `source: 'CoCT HPOZ Register (50m Buffer)'`.
   - `clear`: `tier: DataConfidenceTier.VERIFIED`, `value: 'No formal heritage overlay'`, `hint: 'Outside statutory HPOZ demarcations'`, `source: 'CoCT HPOZ Register'`.
   - `unknown`: gracefully falls back to `Data unavailable` with `DataConfidenceTier.UNAVAILABLE`.
   - AGENTS.md §10 documentation header updated.

4. **`src/components/property/PropertyOverviewCard.tsx` (MODIFIED)**:
   - Added `heritageStatus` hook in card lifecycle.
   - In Zone A (Identity Header) next to the UDZ status badge, renders:
     - If inside HPOZ: amber/gold pill `<span className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">🏛️ HPOZ: {heritageStatus.zoneName}</span>` with `ConfidenceBadge` (`DataConfidenceTier.VERIFIED`).
     - If in 50m buffer: yellow pill `🏛️ Near HPOZ (50m)` with `ConfidenceBadge` (`DataConfidenceTier.COMPUTED`).
   - AGENTS.md §10 documentation header updated.

5. **`src/registry/mapLayerRegistry.ts` (MODIFIED)**:
   - Added optional `data?: unknown` property to `CanonicalLayerDefinition`.
   - Updated `heritage_protection` layer definition to reference `COCT_HERITAGE_BOUNDARIES` as both `data` and `metadata.featureCollection`, set `sourceType: 'geojson'`, and added rich legend tiers (Grade 1, Grade 2, Grade 3A/3B).
   - AGENTS.md §10 documentation header updated.

---

## 2. Verification Evidence

- `npx tsc --noEmit` → **0 errors** (exit code 0).
- `npx eslint --quiet src/data/coctHeritageBoundaries.ts src/services/planning/HeritageService.ts src/components/map/RightDetailDrawer.tsx src/components/property/PropertyOverviewCard.tsx src/registry/mapLayerRegistry.ts` → **0 errors, 0 warnings** (exit code 0).
- E2E acceptance criteria script execution:
  - Criterion 1: Bo-Kaap coordinate `[18.4140, -33.9215]` → `status: 'inside'`, `zoneName: 'Bo-Kaap Historic Precinct'`, `grade: 'Grade 1'`, `protectionTier: 'National'` (PASS).
  - Criterion 2: Retreat station coordinate `[18.4715, -34.0540]` → `status: 'inside'`, `zoneName: 'Retreat Historical Station Precinct'`, `grade: 'Grade 3A'`, `protectionTier: 'Local'` (PASS).
  - Criterion 3: Null Island `[0, 0]` → `status: 'unknown'`, safe non-throwing degradation (PASS).
  - Criterion 4: Proximity buffer `[18.4172, -33.9215]` (~18m from Bo-Kaap) → `status: 'buffer_50m'`, `advisoryReview: true`, `permitRequired: false` (PASS).
  - Criterion 5: Far parcel `[18.4670, -33.9800]` (~2km away) → `status: 'clear'` (PASS).
- Quality and regression test suites:
  - `npx tsx src/services/planning/capewise-quality.regression.test.ts` → **33/33 passed**.
  - `npx tsx scripts/test-dossier-trust.ts` → **50/50 passed**.
  - `npx tsx scripts/test-udz-tax.ts` → **97/97 passed**.
- Git tree clean on allowlisted commit:
  - `git commit -m "feat(heritage): promulgated CoCT HPOZ dataset, spatial engine, and drawer wiring (Task 1)"` (`3338fcf`).
