<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_explorer_survey_1/handoff.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Handoff Report: R1 & A1 Property-Centric Spatial Context Assembler & Unified Evidence Dossier Survey

**Agent**: `teamwork_preview_explorer_survey_1`  
**Date**: 2026-09-28T15:30:00Z  
**Target Milestone**: Milestone 1 (R1 & A1: Property-Centric Spatial Context Assembler & Unified Evidence Dossier)  
**Task Working Directory**: `/home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_explorer_survey_1`

---

## 1. Observation

### 1.1 Existing Test Suite Execution (`scripts/test_spatial_context_providers.ts`)
- Command: `npx tsx scripts/test_spatial_context_providers.ts`
- Result: **46 Passed, 0 Failed** (exited code 0).
- Key tested capabilities:
  - `DataGovernor` spatial grid snapping: `18.42411, -33.92489` and `18.42419, -33.92481` snap to `18.4200,-33.9200` at precision 0.01° (~1.1 km).
  - In-flight request coalescing: two concurrent calls trigger upstream fetcher exactly once.
  - Fail-soft stale serving: expired cache entries return `state: 'STALE'` when upstream throws `Upstream network timeout 504`.
  - In-flight failure coalescing: concurrent failing requests execute failing fetcher once, both receive `state: 'UNAVAILABLE'`.
  - True LRU cache eviction and MRU promotion: accessing `k1` preserves it while `k2` is evicted on `k3` insertion; overwriting `k_beta` preserves capacity.
  - Negative zero normalization: `-0.00001, 0.00001` normalizes to `0.0000,0.0000`.
  - Null-Island rejection (`[0,0]`) and non-finite rejection (`NaN`, `>180` lon) across `OpenMeteoWeatherProvider`, `FirmsFireProvider`, `UsgsSeismicProvider`, and `OsmTransportProvider`.
  - Provider discovery and statutory metadata: Open-Meteo (`CC BY 4.0`), FIRMS (`NASA EOSDIS`), USGS (`U.S. Geological Survey`), OSM (`ODbL 1.0`).
  - Holistic property dossier assembly for 5 Retreat Rd, Cafda Village (`[18.4985, -34.0582]`, ERF 82142): CoCT FY2025 R300,000 rebate applied, fire and seismic risk summaries generated, Cafda low-lying catchment baseline incorporated (`MODERATE` flood index), 6 provenance trail items attached.

### 1.2 TypeScript Compiler and ESLint Failures (`npm run lint`, `npx tsc --noEmit`)
- Command: `npx tsc --noEmit` and `npx eslint src/ --quiet`
- Verbatim errors:
  ```
  src/hooks/useMapSessionPersistence.ts:189:1 - error TS1128: Declaration or statement expected.
  189 }
  ```
  ```
  /home/mr/Desktop/firebase-project/src/hooks/useMapSessionPersistence.ts
    189:0  error  Parsing error: Declaration or statement expected
  ```
- File content inspection at `src/hooks/useMapSessionPersistence.ts:137-156`:
  Line 152 closes `clearAllMapLocalState()`. Lines 154-189 then execute hook logic outside of any function scope:
  ```typescript
  152: }
  153: 
  154:   const [debouncedState] = useDebounce(currentState, 1000);
  155:   const isFirstRender = useRef(true);
  ```
  The function signature `export function useMapSessionPersistence(currentState?: MapSessionState | null) {` is missing between lines 153 and 154.

### 1.3 Security Guardrails Test Suite (`scripts/security-guardrails.test.ts`)
- Command: `npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts`
- Result: **26 Passed, 1 Failed**.
- Failure location: `scripts/security-guardrails.test.ts:417`
  - Test: `privileged routes authorize through the shared resolver`
  - Error: `AssertionError [ERR_ASSERTION]: /api/admin/create-user must verify the caller ID token`
  - Cause: Test checks route body regex for `verifyIdToken`, whereas `server.ts` uses `adminRequireRole` middleware before handler execution.

### 1.4 Architecture Document Mandates
- `docs/architecture/capewise-gev-integration.md`:
  - Uniform provider interface: `fetch / normalize / validate / health / attribution / rateLimit / cache / fallback` (lines 14-16).
  - Central data update governor: `DataGovernor` coalescing and fail-soft stale serving (line 15).
  - Central layer registry: `GeospatialProviderRegistry` / `LayerRegistry` (line 16).
  - Failure behavior: `LOADING -> LIVE -> DEGRADED -> STALE -> RATE_LIMITED -> FAILED -> DISABLED` (line 45).
  - Provenance requirement: Every layer answers `provider, dataset, sourceUrl, retrievedAt, updatedAt, license, attribution, coverage, limitations, confidence` (line 58).
- `docs/architecture/spatial-intelligence-architecture.md`:
  - 5-layer decoupled fabric: Viewport (MapLibre), Gateway (Express 5), Agent Core, Multi-Engine Compute, Data Fabric.
  - Spatial invariants: EPSG:4326 interchange, EPSG:3857 render.
  - Statutory municipal rates: strictly use `coctFY2025()` (line 36).
- `docs/architecture/provenance-model.md`:
  - Anti-hallucination law: AI agents strictly forbidden from asserting valuations, zoning codes, areas, coordinates unless backed by verifiable evidence.
  - `EvidenceItem` contract: `id`, `source`, `sourceUrl`, `toolName`, `capturedAt`, `geometryType`, `confidence` ("high"|"medium"|"low"), `tier` (0|1|2), `assertions` (lines 59-70).

### 1.5 Parcel / ERF Selection Trace in Codebase
- Map Click Handler: `src/pages/app/MapPage.tsx:4348-4408`
  - Invokes `getLiveErfRecord(lng, lat, clickedMapFeature)` (`src/source_connectors/cctOpenDataClient.ts:785`).
  - Calls `queryCCTParcelsByCoords(queryLng, queryLat)` and `queryCCTZoningByCoords(queryLng, queryLat)` concurrently.
  - Assembles `ErfRecord` with `id: wcgp-${props.OBJECTID}`, `erfNumber`, `allotmentArea`, `suburb`, `zoning`, `zoningScheme: 'DMS 2015'`, and `marketValuation: null` (public cadastre carries no valuation fields).
  - Calls `setSelectedErf(liveFeature)` and opens drawer: `setDrawerOpen(true)`.
- Drawer Component: `src/components/map/RightDetailDrawer.tsx`
  - Renders `<PropertySpatialContextCard feature={feature} />` at line 1041 (overview tab) and line 1676 (env tab).
- Card Execution: `src/components/map/PropertySpatialContextCard.tsx:164-219`
  - Triggers HTTP `POST /api/context/property-dossier` with `{ erfNumber, coordinates: [centerLon, centerLat], address, suburb, zoningCode, marketValuationZar }`.
  - Fallback: On server error or network failure, executes `propertySpatialContextService.assemblePropertyDossier()` client-side directly.
  - Renders 4-sector grid (Open-Meteo weather, NASA FIRMS fire, USGS seismic, OSM transit) + Sentinel-2 STAC Earth Observation + Composite Intelligence banner + `DataAttributionModal` trigger.

### 1.6 Existing Dossier Assembly Implementation (`src/services/PropertySpatialContextService.ts`)
- Interface `PropertySpatialDossier` (lines 78-108) currently contains:
  - `propertyIdentity`: `erfNumber`, `suburb`, `address`, `coordinates: [lon, lat]`, `assembledAt`.
  - `statutoryPlanning`: `zoningCode`, `zoningDescription`, `municipalValuationZar`, `estimatedMonthlyRatesZar`, `applicableRebateZar`, `statutoryRatesBand`.
  - `environmentalContext`: `weather`, `fireRisk`, `seismicRisk`, `earthObservation`, `floodVulnerabilityIndex`.
  - `transportAccessibility`: `transitScore`, `nearestTransitStop`, `busStopsCount500m`, `railStationsCount1000m`, `taxiRanksCount1000m`, `walkabilityAssessment`, `amenities`.
  - `compositeIntelligence`: `compositeScore`, `primaryOpportunities`, `primaryRiskFlags`.
  - `provenanceTrail`: array of `DossierProvenanceItem`.
- `DossierProvenanceItem` interface (lines 68-76):
  ```typescript
  export interface DossierProvenanceItem {
    layer: string;
    source: string;
    license: string;
    attribution: string;
    lifecycleState: DataLifecycleState;
    retrievedAt: string;
    confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED';
  }
  ```

---

## 2. Logic Chain

### 2.1 Gap Analysis between Current Implementation and Requirement R1 & Acceptance Criterion A1
1. **DMS Zoning Constraints**:
   - *Requirement*: R1 states: "Concurrently query and compile surrounding land use, Development Management Scheme (DMS) zoning constraints...".
   - *Current Code*: `PropertySpatialContextService.assemblePropertyDossier` only passes `params.zoningCode` to `coctFY2025(valuation, zoning)`.
   - *Missing*: CapeWise already has a full statutory DMS engine in `src/services/ZoningEnvelopeMassingService.ts` (`DMS_ZONING_DATABASE`, `getDmsZoningParams()`, `calculateStatutoryBulk()`) and `src/services/planning/PlanningScreeningService.ts` (`STATUTORY_ZONING_LIMITS`). However, `assemblePropertyDossier` does not invoke these functions to attach statutory maximum height (meters / storeys), floor factor (FAR), statutory GFA cap (e.g. 1500m² for SR1), maximum site coverage %, setbacks (street, common, rear), or permissible/consent uses to `statutoryPlanning`.
2. **Municipal Valuation Roll History**:
   - *Requirement*: R1 & A1 mandate: "municipal valuation roll history" / "queries zoning (DMS), valuation roll history...".
   - *Current Code*: The dossier only reflects the single input `marketValuationZar` (or default 2.5M).
   - *Missing*: Upstream layer `cct-valuations-2022-2025` in `src/services/openDataCatalogService.ts:89` contains official roll comparisons (`GV2022_VAL`, `GV2025_VAL`, `MED_LAND_EXTENT_m2`, `MED_TOT_BLD_AREA_m2`). `src/services/historyService.ts:65` also provides `getValuationTrends()`. The dossier needs a structured `valuationHistory` section reflecting statutory roll comparisons (GV2018, GV2022, GV2025) and median suburban metrics.
3. **Transport Corridors Specificity (MyCiTi vs Rail)**:
   - *Requirement*: R1 & A1 mandate: "transport corridors (MyCiTi, Metrorail)" / "transport proximity (MyCiTi/rail)".
   - *Current Code*: `OsmTransportProvider.ts` queries OSM Overpass for generic transit nodes (`highway=bus_stop`, `railway=station`, `amenity=taxi`). In `PropertyTransitSummary`, there are counts and a nearest stop, but it does not differentiate MyCiTi IRT trunk/feeder stops from generic buses, nor does it isolate Metrorail commuter rail corridors with dedicated distances and line/station names.
   - *Missing*: City of Cape Town Open Data provides a dedicated MyCiTi station layer `cct-myciti-stations` (`openDataCatalogService.ts:215`, 1,450 stops). The dossier transport model should explicitly separate `myCiTiProximity` and `metrorailProximity`.
4. **Environmental and Flood Risk Overlays**:
   - *Requirement*: R1 & A1 mandate: "environmental and flood risk overlays".
   - *Current Code*: `PropertySpatialContextService:193-210` computes `floodVulnerabilityIndex` using a hardcoded suburb substring match against 6 names (`cafda`, `retreat`, `lotus river`, `grassy park`, `wetton`, `philippi`) plus weather rainfall.
   - *Missing*: `src/services/riskService.ts:196-227` already defines canonical `CAPE_FLATS_LOW_LYING_SUBURBS` (13 suburbs) and `isCapeFlatsLowLyingCatchment()`, while `src/services/topographyElevationService.ts` models terrain elevations AMSL. Furthermore, `openDataCatalogService.ts:125` defines `cct-wetlands`. The dossier should integrate these existing services.
5. **Provenance Badges and Metadata Invariants (A1 Contract)**:
   - *Requirement*: A1 mandates: "Dossier includes complete provenance badges (publisher, retrieval timestamp, license, confidence score, advisory disclaimer)."
   - *Current Code*: `DossierProvenanceItem` has `layer`, `source`, `license`, `attribution`, `lifecycleState`, `retrievedAt`, `confidence`.
   - *Missing*:
     - `publisher: string` is missing (e.g. "City of Cape Town", "OpenStreetMap Contributors", "Open-Meteo", "NASA EOSDIS", "USGS / Council for Geoscience", "Copernicus / ESA").
     - `confidenceScore: number` (0-100 or 0-1) is missing (currently only has qualitative enum).
     - `advisoryDisclaimer: string` is missing from `DossierProvenanceItem` and top-level `PropertySpatialDossier`.
6. **Codebase Lint and Compilation Prerequisite**:
   - `src/hooks/useMapSessionPersistence.ts:154` has an unclosed / missing function declaration causing `tsc` and `eslint` to fail. Any CI verification step (`npm run lint`) for Milestone 1 requires fixing this syntax defect.

---

## 3. Caveats

1. **Upstream Network Latency & External Outages**:
   - Open-Meteo, NASA FIRMS, USGS, and OSM Overpass are live remote endpoints. While `DataGovernor` handles caching and fail-soft stale serving, Overpass mirrors can take 2-5 seconds on uncached misses. Automated tests in CI rely on fast cached or synthetic fallback mocks where networks are constrained.
2. **Sentinel-2 STAC Element84 DNS**:
   - During local test execution, `earth-search.aws.element84.com` threw `getaddrinfo EAI_AGAIN` (offline or sandboxed DNS). `PropertySpatialContextService` failed soft gracefully with `UNAVAILABLE` state, which proved fail-soft functionality, but live NDVI was not populated.
3. **CCT ArcGIS FeatureServer Valuation Absence**:
   - Per AGENTS.md §12, the City of Cape Town `Property` FeatureServer does NOT publish owner names or individual property valuations. Roll comparisons are suburban medians from `Valuations_Suburbs_for_2022_and_2025`. The dossier must remain strictly advisory and must never fabricate individual valuation certificates.

---

## 4. Conclusion & Recommended Implementation Steps for Milestone 1

The foundation for R1 & A1 is robust: `DataGovernor`, `GeospatialProviderRegistry`, and `PropertySpatialContextService` are implemented, fully tested (46/46 passing in `test_spatial_context_providers.ts`), and integrated into `RightDetailDrawer.tsx` and `server.ts`. 

To achieve 100% compliance with R1 & A1 acceptance criteria, the following targeted enhancements are recommended for Milestone 1:

### Step 1: Fix Syntax Blocker in `src/hooks/useMapSessionPersistence.ts`
- Insert the missing function signature:
  ```typescript
  export function useMapSessionPersistence(currentState?: MapSessionState | null) {
  ```
  at line 154 before `const [debouncedState] = useDebounce(currentState, 1000);`.
- Verify with `npx tsc --noEmit` and `npx eslint src/ --quiet`.

### Step 2: Expand Provenance Schema (`DossierProvenanceItem` & `PropertySpatialDossier`)
- In `src/services/PropertySpatialContextService.ts`:
  - Add to `DossierProvenanceItem`:
    ```typescript
    publisher: string;
    confidenceScore: number; // 0-100
    advisoryDisclaimer: string;
    ```
  - Add to `PropertySpatialDossier`:
    ```typescript
    advisoryDisclaimer: string;
    ```
  - Populate explicit statutory disclaimers on each provenance record (e.g. CoCT MPBL rates disclaimer: "Municipal rates and zoning estimates are advisory under CoCT FY2025 budget tariff and do not constitute Section 78 or DMS formal certificates").

### Step 3: Integrate Statutory DMS Zoning Bulk into Dossier
- In `PropertySpatialContextService.ts`:
  - Import `getDmsZoningParams` and `calculateStatutoryBulk` from `@/services/ZoningEnvelopeMassingService`.
  - Calculate statutory bulk:
    ```typescript
    const bulk = calculateStatutoryBulk({
      zoningCode: zoning,
      parcelAreaM2: params.extentM2 || 500
    });
    ```
  - Enrich `statutoryPlanning` with permissible height (`maxPermissibleHeightMeters`), floor factor (`floorFactor`), statutory GFA cap (`maxFloorSpaceCapM2`), site coverage (`maxCoveragePercent`), and setbacks (`setbacks`).

### Step 4: Integrate Valuation Roll History (GV2018 / GV2022 / GV2025)
- In `PropertySpatialContextService.ts`:
  - Add `valuationHistory` to `PropertySpatialDossier`:
    ```typescript
    valuationHistory?: {
      lastRollValuationZar: number;
      previousRollValuationZar?: number;
      suburbMedianValuation2022Zar?: number;
      suburbMedianValuation2025Zar?: number;
      rollCycle: string;
    };
    ```
  - Pull suburban medians from `openDataCatalogService.ts` / `cct-valuations-2022-2025` or `historyService.ts`.

### Step 5: Differentiate Transport Corridors (MyCiTi & Metrorail)
- In `OsmTransportProvider.ts` / `PropertySpatialContextService.ts`:
  - Enhance `PropertyTransitSummary` to include:
    - `nearestMyCiTiStop`: `{ name: string, distanceMeters: number, routeCode?: string } | null`
    - `nearestMetrorailStation`: `{ name: string, distanceMeters: number, line?: string } | null`
  - Tag transit stops identifying "MyCiTi" from name/operator tags or cross-reference with `cct-myciti-stations`.

### Step 6: Refine Flood Vulnerability with Canonical Risk Service
- In `PropertySpatialContextService.ts`:
  - Replace the 6-item substring list with `isCapeFlatsLowLyingCatchment(suburb, elevation, floodHazardArea)` from `@/services/riskService.ts`.
  - Incorporate `sampleCapeTownElevation(lat, lon)` from `@/services/topographyElevationService.ts`.

---

## 5. Verification Method

### 5.1 Verification Commands
1. **Spatial Providers & Dossier Test**:
   ```bash
   npx tsx scripts/test_spatial_context_providers.ts
   ```
   *Expected outcome*: All tests pass (0 failures). Checks grid snapping, coalescing, fail-soft stale serving, Null-Island defenses, statutory rates, and dossier compilation.
2. **TypeScript & Linter Checks**:
   ```bash
   npx tsc --noEmit
   npx eslint src/ --quiet
   ```
   *Expected outcome*: 0 errors. Validates that `useMapSessionPersistence.ts` and dossier type extensions compile cleanly.
3. **Security Guardrails Test**:
   ```bash
   npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts
   ```
   *Expected outcome*: Guardrail tests pass.

### 5.2 Files to Inspect
- `src/services/PropertySpatialContextService.ts`
- `src/services/DataGovernor.ts`
- `src/services/geospatialProviders/GeospatialProviderRegistry.ts`
- `src/services/geospatialProviders/OsmTransportProvider.ts`
- `src/services/ZoningEnvelopeMassingService.ts`
- `src/components/map/PropertySpatialContextCard.tsx`
- `scripts/test_spatial_context_providers.ts`
- `src/hooks/useMapSessionPersistence.ts`

### 5.3 Invalidation Conditions
- A change that breaks EPSG:4326 `[longitude, latitude]` parameter ordering.
- A change that permits Null-Island `[0,0]` or `NaN` coordinate inputs without throwing structured spatial exceptions.
- Any hardcoding of statutory property rates tariffs without calling `coctFY2025()`.
- Removal of fail-soft error handling (`Promise.allSettled`) that causes drawer crashes on provider timeouts.
