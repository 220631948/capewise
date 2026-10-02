# Task 2 Report — DMS 2015 Development Rights Service & Comprehensive Unit Test Suite

**STATUS**: DONE  
**Commit**: `ee061f4` (`feat(planning): DMS 2015 development rights service and test suite (Task 2)`)  
**Base commit**: `3338fcf`  
**Branch**: `feat/planning-scheme-heritage-package`  

---

## 1. What was done (Allowlisted files only)

1. **`src/services/planning/DevelopmentRightsService.ts` (CREATED)**:
   - Exported statutory interfaces:
     - `SecondaryDwellingFeasibility`: `permitted`, `status`, `maxFootprintSqm`, `maxHeightWallPlateM`, `maxHeightRoofM`, `parkingBaysRequired`, `siteCoverageCeilingPct`, `policyReference`, `conditions`.
     - `CommercialBulkRights`: `floorFactor`, `maxPermissibleGfaSqm`, `maxHeightM`, `primaryUses`, `coverageCeilingPct`.
     - `DevelopmentRightsResult`: `zoningCode`, `zoningCategory`, `erfAreaSqm`, `maxCoverageSqm`, `coveragePct`, `maxGfaSqm`, `secondaryDwelling`, `commercialBulk`, `setbacks`, `parkingStandard`.
     - `EvaluateDevelopmentRightsOptions`: `zoningCode`, `erfAreaSqm`, `existingGfaSqm?`, `parkingZone?`.
   - Core static method implemented:
     `DevelopmentRightsService.evaluateDevelopmentRights(options: EvaluateDevelopmentRightsOptions): DevelopmentRightsResult`
   - Rules Engine details:
     - **Zoning Normalization**: Normalizes arbitrary inputs (e.g. `Single Residential 1`, `General Business 5`, `Mixed Use 2`, whitespace, lowercase) into authoritative DMS 2015 codes (`SR1`, `SR2`, `GB1`-`GB7`, `MU1`-`MU3`, `GR1`-`GR6`).
     - **Single Residential 1 & 2 (SR1 / SR2)**:
       - `secondaryDwelling.permitted = true` (primary right under CoCT MPBL §35).
       - `secondaryDwelling.status = 'primary_right'`.
       - Footprint cap: `Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)` (capped at 120m² statutory limit).
       - Max height: 6.0m to wall plate, 8.0m to top of roof pitch.
       - Site coverage ceiling & building line setbacks partitioned by erf extent:
         - `< 200m²`: 80% coverage, street setback 1.0m, common 0.0m, rear 0.0m
         - `200m² - 350m²`: 65% coverage, street setback 2.0m, common 0.0m, rear 0.0m
         - `350m² - 500m²`: 60% coverage, street setback 3.5m, common 1.5m, rear 1.5m
         - `500m² - 1000m²`: 50% coverage, street setback 3.5m, common 1.5m, rear 1.5m
         - `> 1000m²`: 40% coverage, street setback 4.5m, common 3.0m, rear 3.0m
       - Standard statutory conditions attached (setback maintenance, parking provision, 120m² floor space ceiling, CoCT plan submission).
     - **Commercial & Mixed-Use (GB1-GB7, MU1-MU3)**:
       - GB1: floor factor 1.5, height 15m, coverage 100%
       - GB5: floor factor 4.0, height 25m, coverage 100%
       - GB7: floor factor 12.0, height 60m, coverage 100%
       - MU2: floor factor 4.0, height 25m, coverage 100%
       - Primary uses: `['Business premises', 'Offices', 'Flats (upper floors)', 'Retail', 'Restaurant']`
       - Zero-line street setback edge (0.0m) and zero-line common boundary clearance.
     - **General Residential (GR1-GR6)**:
       - GR2: floor factor 1.0, 60% coverage, height 15m, setbacks street 4.5m / common 3.0m
       - GR4: floor factor 1.5, 50% coverage, height 24m, setbacks street 4.5m / common 4.5m
       - GR5: floor factor 2.5, 40% coverage, height 35m, setbacks street 4.5m / common 4.5m
     - **Parking Regulations**:
       - Standard zone: 1 bay main dwelling, 1 bay second dwelling (2 total).
       - PT1 zone: 1 bay main dwelling, 1 bay second dwelling (0.5 bay rounded to 1; 2 total).
       - PT2 zone (CBD / high-transit corridors): 0 bays required.
     - **Input Robustness**:
       - 0, negative, and NaN erf areas are clamped to 0 without throwing; returns structural result with 0 coverage and 0 GFA.
   - AGENTS.md §10 documentation header included.

2. **`scripts/test-planning-heritage.ts` (CREATED)**:
   - Authored comprehensive deterministic test suite with 139 passing assertions across 2 major sections:
     - **Section 1: HPOZ Spatial Engine (`HeritageService.ts`)**:
       - Bo-Kaap coordinate `[18.4135, -33.9210]` → `status: 'inside'`, `grade: 'Grade 1'`, `protectionTier: 'National'`, `permitRequired: true`, `distanceMeters: 0`.
       - Wynberg Village `[18.4640, -34.0010]` → `status: 'inside'`, `grade: 'Grade 3A'`, `protectionTier: 'Local'`, `permitRequired: true`.
       - Retreat Station `[18.4720, -34.0540]` → `status: 'inside'`, `grade: 'Grade 3A'`, `protectionTier: 'Local'`, `permitRequired: true`.
       - 18m from Bo-Kaap boundary `[18.4172, -33.9210]` → `status: 'buffer_50m'`, `advisoryReview: true`, `permitRequired: false`, distance within 50m.
       - Far coordinate (Durbanville `[18.6480, -33.8340]`) → `status: 'clear'`, `permitRequired: false`, `advisoryReview: false`, `distanceMeters > 10km`.
       - Null Island `[0, 0]`, null input, and object coords `{lat, lng}` handled safely without throwing (`status: 'unknown'`).
       - GeoJSON FeatureCollection verification (5 promulgated zones).
     - **Section 2: DMS 2015 Development Rights Service (`DevelopmentRightsService.ts`)**:
       - SR1 with 750m² erf: `secondaryDwelling.permitted = true`, `status = 'primary_right'`, 120m² cap, 50% coverage (375m²), 1 parking bay in Standard zone (2 total).
       - SR1 with 300m² erf: 65% coverage (195m²), street setback 2.0m, common boundary 0.0m.
       - SR1 in PT2 zone: 0 parking bays required (both main and second dwelling).
       - SR1 in PT1 zone: 1 parking bay for second dwelling.
       - Extent tiers: 150m² (80% coverage, 1m street setback), 450m² (60% coverage, 3.5m street setback), 1200m² (40% coverage, 4.5m street setback).
       - Existing GFA 50% proportional cap: 100m² existing GFA yields 50m² second dwelling; 350m² existing GFA capped at 120m².
       - GB5 with 1000m² erf: floor factor 4.0 → 4000m² max GFA, 100% coverage (1000m²), 25m height limit, 0m setback, secondary dwelling null.
       - MU2 with 500m² erf: floor factor 4.0 → 2000m² max GFA, 100% coverage (500m²).
       - GB1 and GB7 commercial limits (floor factors 1.5 and 12.0).
       - GR2, GR4, GR5 general residential bulk and coverage.
       - Normalization of descriptive strings (`Single Residential 1`, `General Business 5`, `Mixed Use 2`, whitespace, lowercase).
       - Safe degradation on 0, negative, and NaN areas without throwing.
   - Outputs: `TEST RESULTS: 139 Passed, 0 Failed`.

---

## 2. Verification Evidence

- `npx tsx scripts/test-planning-heritage.ts` → **139 Passed, 0 Failed** (exit code 0).
- `npx tsc --noEmit` → **0 errors** (exit code 0).
- `npx eslint --quiet src/services/planning/DevelopmentRightsService.ts scripts/test-planning-heritage.ts` → **0 errors, 0 warnings** (exit code 0).
- Regression check:
  - `npx tsx scripts/test-planning-services.ts` → **31 Passed, 0 Failed** (exit code 0).
- Committed allowlisted files:
  - `git commit -m "feat(planning): DMS 2015 development rights service and test suite (Task 2)"` (`ee061f4`).
