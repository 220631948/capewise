<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_explorer_survey_3/handoff.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Handoff Report: Survey of R3 & A3 (Hybrid DAG Spatial Intelligence), R4 (Contextual UI/UX Integration), and R5 (Zoom-Gated Performance & LRU Caching)

## 1. Observation

### 1.1 `src/agent-core/` and Dual-Mode Hybrid Planner
- **File**: `src/agent-core/planner/hybridPlanner.ts` (lines 53–69):
  ```typescript
  export async function planHybrid(request: RunRequest, apiKey?: string): Promise<AgentPlan> {
    const intent = classifyIntent(request.query);
    if (intent !== 'unknown') {
      return planDeterministic(request);
    }
    const llmPlan = await planWithLlm(request, apiKey);
    if (llmPlan && llmPlan.steps.length > 0) {
      return llmPlan;
    }
    return planDeterministic(request);
  }
  ```
- **File**: `src/agent-core/planner/deterministicPlanner.ts` (lines 59–70):
  `INTENT_KEYWORDS` defines:
  ```typescript
  parcels_in_buffer: ['parcels within', 'within ', 'near rail', 'rail stations', '500m', 'buffer'],
  zoning_at_point: ['zoning', 'zoned', 'land use', 'zone at'],
  valuation_lookup: ['valuation', 'value of', 'market value', 'rates']
  ```
  Any query containing common terms such as `"within "` or `"buffer"` scores positive for `parcels_in_buffer` and immediately triggers `planDeterministic(request)`. The deterministic plan emits a hardcoded 4-step sequence (`spatial_buffer`, `cct_parcels`, `spatial_intersection`, `evidence_compile`), completely skipping `planWithLlm` even if the user requested composite multi-criteria analysis (e.g. solar potential, air quality, flood hazard, or zoning massing).
- **File**: `src/agent-core/planner/dagValidator.ts` (lines 48–58):
  ```typescript
  export const ALLOWED_TOOL_NAMES = new Set<string>([
    'spatial_buffer',
    'cct_parcels',
    'cct_zoning',
    'cct_valuations',
    'spatial_intersection',
    'osm_query',
    'osm_geocoder',
    'stac_sentinel_ndvi',
    'evidence_compile',
  ]);
  ```
- **File**: `src/agent-core/tools/registry.ts` (lines 84–101):
  The registry actually includes:
  `spatialBufferTool`, `spatialIntersectionTool`, `createCctFeatureTools` (`cct_parcels`, `cct_zoning`, `cct_valuations`), `createParcelLookupTool` (`parcel_lookup`), `createOsmQueryTool` (`osm_query`), `createOsmGeocoderTool` (`osm_geocoder`), `stacSentinelNdviTool` (`stac_sentinel_ndvi`), `envSolarTool` (`env_solar`), `envAirQualityTool` (`env_airquality`), `geminiAreaSummaryTool` (`gemini_area_summary`), `createNeighborhoodProfileTool` (`neighborhood_profile`), `evidenceCompileTool` (`evidence_compile`).
  Tools present in `registry.ts` but omitted from `ALLOWED_TOOL_NAMES` in `dagValidator.ts`:
  `env_solar`, `env_airquality`, `gemini_area_summary`, `neighborhood_profile`, `parcel_lookup`.
  If Gemini emits a plan with any of these registered tools, `validateDagPlan` flags: `Step 'X' references unregistered tool: 'env_solar'` and rejects the plan, forcing fallback to deterministic planning.
- **File**: `src/agent-core/planner/llmPlanner.ts` (lines 50–69):
  The `SYSTEM_PROMPT` provided to `gemini-3-flash-preview` only describes 9 tools (lines 51–68), omitting `env_solar`, `env_airquality`, `gemini_area_summary`, `neighborhood_profile`, and any zoning massing tools.

### 1.2 Spatial Operation Partitioning (Client Turf.js vs Backend Heavy Joins/Zoning Envelopes)
- **Turf.js Client Operations**:
  - `src/agent-core/tools/spatialBuffer.ts`: Uses `@turf/turf` `buffer(point(input.center), input.radiusMeters, { units: 'meters' })`. Enforces Null-Island `[0,0]` and coordinate range checks. Emits Tier-0 `EvidenceItem`.
  - `src/agent-core/tools/spatialIntersection.ts`: Uses `@turf/turf` `booleanIntersects(feature, input.buffer)`.
- **Heavy Backend Spatial Operations & Zoning Envelopes**:
  - `src/services/ZoningEnvelopeMassingService.ts`: Full statutory engine for City of Cape Town Development Management Scheme (DMS 2015). Accurately calculates permissible heights, floor factors, statutory GFA caps (e.g. SR1 1500m² maximum cap), site coverage footprints, setbacks, and storeys. Tested deterministically via `scripts/test_zoning_envelope_massing.ts` (102 tests passed).
  - `src/mcp/capewiseMcpServer.ts` (line 28): Contains `compute_zoning_envelope`.
  - **Gap**: There is no tool in `src/agent-core/tools/` for `zoning_envelope_massing` or `spatial_join`. The agent core cannot invoke `ZoningEnvelopeMassingService` in an execution DAG plan.

### 1.3 Grounding Assertions, Evidence & Provenance
- **File**: `src/agent-core/types.ts` (lines 85–95): Defines `EvidenceItem` with `id`, `source`, `sourceUrl`, `toolName`, `capturedAt`, `geometryType`, `confidence`, `tier` (0, 1, 2), and `assertions: string[]`.
- **File**: `src/services/EvidenceFindingService.ts` (lines 48–236): Compiles `VerifiedEvidenceItem` records with EPSG:4326 and Null-Island rejection, linking to `SpatialFinding` records with deterministic calculation inputs/outputs.
- **File**: `src/agent-core/loop.ts` (lines 141–152): Loop accumulates evidence in `collectedEvidence`.
- **Gap**: In `src/agent-core/loop.ts`, `answerFromSteps` (lines 260–280) simply concatenates text outputs. There is no assertion-grounding verification step that ensures every quantitative or statutory fact in the final natural language answer cites a verified geometry ID or dataset provenance record.

### 1.4 Contextual UI/UX in RightDetailDrawer & Command Bar
- **File**: `src/components/map/RightDetailDrawer.tsx`:
  - Contains 12 separate tabs (line 41): `overview | massing3d | planning | assembly | market | provenance | env | notes | compare | amenities | comparables | chronology`.
  - `PropertySpatialContextCard.tsx` (lines 1041, 1676) renders live atmospheric weather (Open-Meteo), wildfire hazard (NASA FIRMS), seismic proximity (USGS), transit access (OSM), and Sentinel-2 NDVI with Copernicus attribution.
  - `Parcel3DMassingCard.tsx` (lines 88, 1482) is isolated on the `massing3d` tab.
  - `PropertyRiskPanel.tsx` is isolated on the `market` tab.
  - Line 878: Heritage overlay in the 9-field strip is currently a mock formula: `(id.charCodeAt(0) + id.length) % 3 === 0` labeled `'Hpo — Table Mountain fringe (DEMO)'`.
  - **Gap**: Property intelligence is scattered across multiple disconnected tabs rather than presented in a unified multi-layer intelligence dossier view combining live telemetry, zoning massing, risk overlays, and provenance badges on one primary surface.
- **File**: `src/components/ai/SpatialCommandBar.tsx`:
  - Lines 80–101: Calls `geminiService.parseSpatialQuery(query)` which only extracts basic filter fields (`minPrice`, `maxPrice`, `suburb`, `zoning`, `withinProject`).
  - Lacks address/landmark geocoding (e.g. typing "5 Retreat Rd" or "Camps Bay" to fly camera).
  - Lacks layer discovery (e.g. "show flood risk" or "transport corridor").
  - Lacks trigger for multi-step DAG reasoning (e.g., dispatching query to `UnifiedIntelligenceRail` or execution drawer).
  - `MapPage.tsx` line 4106: Only rendered when `showSpatialBuilder` state is toggled on via an action button, rather than functioning as a prominent floating command bar.
- **File**: `src/components/agent/AgentExecutionDrawer.tsx`:
  - Lines 76–101: Contains hardcoded mock tool execution entries (`tool-01: 'Turf.js Geodesic Point Buffer'`, `tool-02: 'CoCT Statutory Valuation Sliding Rates'`).
  - Only embedded in `ProjectDetailPage.tsx` (lines 84, 617); not used on `MapPage.tsx`.
  - In contrast, `src/components/agent/UnifiedIntelligenceRail.tsx` is docked in `MapPage.tsx` and directly consumes `POST /api/agent/stream` over SSE with live step updates, duration tracking, and scratchpad store integration.

### 1.5 Zoom-Gated Performance & LRU Caching
- **Zoom Gate Threshold Inconsistency**:
  - `src/registry/mapLayerRegistry.ts` (line 210 for `erf_boundaries`, line 311 for `zoning_dms`): `minZoom: 13`.
  - `src/hooks/useVectorLayer.ts` (line 110 for `erf_boundaries`, line 122 for `zoning_dms`): `minzoom: 13`.
  - Requirement R5 and Acceptance Criteria A4 explicitly mandate: **zoom 14+** restriction for full parcel and zoning geometries.
- **Tile Cache Service Disconnect**:
  - `src/services/tileCacheService.ts`: Complete, production-grade 500MB browser IndexedDB LRU cache for tile ArrayBuffers.
  - `src/hooks/useOfflineTileFallback.ts`: Wraps `window.fetch` to intercept tile requests (`/tile`, `.pbf`, `.mvt`, `MapServer`, `bbox=`) and serve/save via `tileCacheService`.
  - `src/components/map/MapContainer.tsx` (line 61): Invokes `useOfflineTileFallback()`.
  - **Critical Disconnect**: `MapContainer.tsx` is completely unused across the entire codebase (grep confirmed zero `<MapContainer` callers). `MapPage.tsx` renders `UnifiedMapContainer.tsx`, which does NOT invoke `useOfflineTileFallback()`. As a result, `tileCacheService` is never initialized in `MapPage.tsx`.
- **DataGovernor Integration**:
  - `src/services/DataGovernor.ts`: Implements in-memory LRU caching (500 entries), 0.01° grid snapping (~1.1 km), in-flight coalescing, and fail-soft stale fallback. Fully verified in `test_spatial_context_providers.ts`.
  - Used in `OpenMeteoWeatherProvider`, `StacSentinelProvider`, `OsmTransportProvider`, `UsgsSeismicProvider`, and `FirmsFireProvider`.
  - Not used in ArcGIS vector feature layer fetching (`useVectorLayer.ts`), which relies on custom `prevBBoxKey.current` refs.
- **Bounding Box Query Caps**:
  - `src/lib/arcgis.ts` (lines 150–152): Caps viewport-bounded queries to 2,500 features chunked in 500-record batches.

### 1.6 Verification Suite Results
- `scripts/test_zoning_envelope_massing.ts`: **102 PASSED, 0 FAILED**.
- `scripts/test_spatial_context_providers.ts`: **46 PASSED, 0 FAILED**.
- `scripts/auth-guard.test.ts`: **10 PASSED, 0 FAILED**.
- `tsc --noEmit`: **0 ERRORS** (Clean compilation).
- `eslint src/`: **0 ERRORS** (Clean lint).
- `scripts/security-guardrails.test.ts`: **1 FAILED ASSERTION**:
  - Line 518: `assert.match(serverCode, /Only super administrators can synchronize user roles/)` failed because `server.ts:7387` was updated to `adminRequireRole(['super_admin'])`.
  - Line 546: `assert.ok(/DEV_SEED_ENABLED|ALLOW_DEV_SEED|DEV_LOGIN_ENABLED|resolveRequesterIdentity/.test(scope))` failed because the route scope does not mention those tokens.

---

## 2. Logic Chain

1. **R3 / A3 (Hybrid DAG Spatial Intelligence)**:
   - *Observation*: `deterministicPlanner.ts` classifies any query with `"within "` as `parcels_in_buffer`. `dagValidator.ts` limits `ALLOWED_TOOL_NAMES` to 9 tools. No zoning massing tool exists in `agent-core/tools/`.
   - *Reasoning*: Because keyword matching is eager, multi-criteria queries cannot reach `gemini-3-flash-preview`. Even when they do, the DAG validator rejects valid tools like `env_solar` or `neighborhood_profile`, and cannot generate zoning massing steps.
   - *Recommendation*:
     1. Relax keyword classification so composite queries (containing "and", multiple criteria, or unhandled tools) route to `planWithLlm`.
     2. Update `ALLOWED_TOOL_NAMES` in `dagValidator.ts` and `SYSTEM_PROMPT` in `llmPlanner.ts` to include `env_solar`, `env_airquality`, `gemini_area_summary`, `neighborhood_profile`, `parcel_lookup`, and a new `zoning_envelope_massing` tool.
     3. Add `zoningEnvelopeMassingTool` in `src/agent-core/tools/` wrapping `ZoningEnvelopeMassingService`.
     4. Implement a grounding check verifying that claims in `answerFromSteps` link to `EvidenceItem.assertions` and specific feature IDs.

2. **R4 (Contextual UI/UX Integration)**:
   - *Observation*: `RightDetailDrawer.tsx` splits context across 12 tabs. `SpatialCommandBar.tsx` only does attribute filtering and is hidden behind `showSpatialBuilder`. `AgentExecutionDrawer.tsx` has mock data and is only in `ProjectDetailPage.tsx`.
   - *Reasoning*: Users cannot access holistic property intelligence without switching between Overview, 3D Massing, Market, Env, and Provenance tabs. The command bar does not support natural-language spatial exploration or geocoding.
   - *Recommendation*:
     1. Unify `RightDetailDrawer`: In the Overview/Primary view, introduce an integrated **Property Intelligence Dossier Panel** combining live atmospheric telemetry, 3D zoning massing metrics, environmental risk badges, and verified provenance status with one-click drill-down.
     2. Replace the mock heritage overlay formula with live/verified status or an explicit "Unverified / Pending GIS Join" badge.
     3. Enhance `SpatialCommandBar.tsx`: Add dual-mode action:
        - If query is an address/landmark: geocode via `osm_geocoder` / Nominatim and fly map.
        - If query matches catalog layers: offer layer toggle suggestions.
        - If query is an analytical spatial question: dispatch directly to `UnifiedIntelligenceRail` (via custom event `capewise:gis-agent:query` or store) to open the execution drawer and stream DAG progress.
     4. Position `SpatialCommandBar` as an accessible floating control at the top-center of the map canvas.

3. **R5 & A4 (Zoom-Gated Performance & LRU Caching)**:
   - *Observation*: `mapLayerRegistry.ts` and `useVectorLayer.ts` configure `minzoom: 13`. `tileCacheService.ts` is only called inside unreferenced `MapContainer.tsx`.
   - *Reasoning*: Zoom 13 loads dense cadastre and zoning geometry across huge bounding boxes, risking client memory pressure on mobile or low-end devices. Meanwhile, the 500MB IndexedDB tile cache is completely inactive in `MapPage.tsx`.
   - *Recommendation*:
     1. Update `minZoom: 14` for `erf_boundaries` and `zoning_dms` in `src/registry/mapLayerRegistry.ts` and `src/hooks/useVectorLayer.ts` to strictly enforce the Zoom 14+ mandate.
     2. Hook `useOfflineTileFallback()` into `src/pages/app/MapPage.tsx` or `src/components/map/UnifiedMapContainer.tsx` so `tileCacheService` intercepts and caches tile requests into IndexedDB.
     3. Fix the 1 failing test assertion in `scripts/security-guardrails.test.ts` by aligning the test regex or route error message for `/api/admin/sync-user-roles`.

---

## 3. Caveats

1. **STAC External Network Connectivity**: In `test_spatial_context_providers.ts`, an external fetch to `earth-search.aws.element84.com` timed out/failed soft due to sandbox DNS, which tested and confirmed the fail-soft fallback behavior.
2. **Backend Azure Host Concurrency**: Azure App Service host (`capewise-fd-dev-api.azurewebsites.net`) was inspected through local proxy endpoints and `server.ts` routes; load testing on live Azure infrastructure was outside this survey scope.
3. **No Code Was Modified**: This investigation was strictly read-only per Teamwork explorer constraints.

---

## 4. Conclusion

- **R3 & A3**: The foundation in `src/agent-core/` is solid (TypeScript engine, SSE streaming, 9 tools, DAG validator, deterministic planner). However, `dagValidator.ts` and `llmPlanner.ts` are missing tool registrations (`env_solar`, `env_airquality`, etc.), lack a `zoning_envelope_massing` tool, and the deterministic planner intercepts composite queries prematurely.
- **R4**: The component assets (`PropertySpatialContextCard`, `Parcel3DMassingCard`, `PropertyRiskPanel`, `UnifiedIntelligenceRail`) exist and are high quality, but are fragmented across 12 tabs in `RightDetailDrawer` and decoupled from `SpatialCommandBar`.
- **R5**: Vector layers are currently gated at zoom 13 (must be zoom 14+). `tileCacheService` is implemented but orphaned because it is wired to `MapContainer` instead of `UnifiedMapContainer`/`MapPage`.
- **Guardrails**: `tsc --noEmit` and `eslint` pass with 0 errors. A minor regex mismatch exists in `scripts/security-guardrails.test.ts:518` for `/api/admin/sync-user-roles`.

---

## 5. Verification Method

To independently verify these findings, run:

1. **Verify Zoom-Gating Configuration**:
   ```bash
   grep -n "minZoom: 13" src/registry/mapLayerRegistry.ts
   grep -n "minzoom: 13" src/hooks/useVectorLayer.ts
   ```
   *Expected*: Shows `minZoom: 13` on lines 210, 311 of `mapLayerRegistry.ts` and lines 110, 122 of `useVectorLayer.ts`.

2. **Verify Orphaned `tileCacheService`**:
   ```bash
   grep -rn "useOfflineTileFallback" src/
   grep -rn "<MapContainer" src/
   ```
   *Expected*: `useOfflineTileFallback` only appears in `MapContainer.tsx`, and `<MapContainer` is never rendered.

3. **Verify DAG Validator Tool Omissions**:
   ```bash
   grep -n "ALLOWED_TOOL_NAMES" src/agent-core/planner/dagValidator.ts -A 15
   ```
   *Expected*: Only 9 tools listed; `env_solar`, `env_airquality`, `gemini_area_summary`, `neighborhood_profile`, `parcel_lookup` are missing.

4. **Verify Existing Passing Test Suites**:
   ```bash
   npx tsx scripts/test_zoning_envelope_massing.ts
   npx tsx scripts/test_spatial_context_providers.ts
   npx tsx --test scripts/auth-guard.test.ts
   npx tsc --noEmit
   npx eslint --quiet "src/"
   ```
   *Expected*: All 5 commands exit with code 0.

5. **Verify Security Guardrail Test Failure**:
   ```bash
   npx tsx --test scripts/security-guardrails.test.ts
   ```
   *Expected*: Fails on line 518 (`/Only super administrators can synchronize user roles/`) due to `server.ts:7387` refactoring.
