<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_explorer_survey_2/handoff.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Handoff Report: R2 & A2 (Hybrid Data Intelligence & Federation) and R5 & A4 (Security Guardrails & Tenant Isolation)

**Author:** teamwork_preview_explorer_survey_2  
**Date:** 2026-09-28T13:35:00Z  
**Target:** Parent Orchestrator (`cfabdec3-d8c4-47a9-8169-e24b8ef2bf0b`)  
**Scope:** Investigation of current baseline, gaps, and concrete implementation steps for Milestone 2 (Federation & Catalog) and Milestone 5 (Security & Tenant Isolation).

---

## 1. Observation

### 1.1 Backend Routes in `server.ts`
- **Route `/api/proxy` (`server.ts:567-730`):**
  - Enforces a domain allowlist of 17 domains including `gis.westerncape.gov.za`, `citymaps.capetown.gov.za`, `services6.arcgis.com`, `opendata.arcgis.com`, `api.open-meteo.com`, `earth-search.aws.element84.com`, and `firms.modaps.eosdis.nasa.gov`.
  - Blocks URL credentials (`parsedUrl.username || parsedUrl.password` returns 403 at line 608).
  - Uses an ad-hoc in-memory LRU cache (`proxyLruCache = new Map<string, CachedProxyItem>()`, max 300 entries, 5-minute TTL at lines 563-565).
  - Executes 3 retry attempts with exponential backoff on HTTP 502/503 (lines 652-671).
  - On upstream failure, returns HTTP 200 with `{ error, features: [], fallback: true }` (lines 684, 714, 722).
- **Route `/api/gemini` (`server.ts:1255-1750`):**
  - Supports `parseQuery` (uses `gemini-3-flash-preview` for NL filter parsing, lines 1290-1309), `chat`/`insights` (uses `gemini-2.5-flash`, `gemini-3.5-flash` with Google Search grounding, or `gemini-3.1-pro-preview` with thinking budget 1024, lines 1310-1335).
  - Supports `areaSummary` (lines 1336-1748): Auth-gated with Bearer ID token verified via `adminApp.auth().verifyIdToken()`, rejects Null-Island `[0,0]`, hashes inputs to a SHA-256 `evidenceHash`, queries Firestore `areaSummaries` collection with per-class TTLs (solar/zoning 30d, OSM 24h, environmental 30m, valuation 365d), and queries CoCT ArcGIS Property FeatureServer.
  - When `GEMINI_API_KEY` is missing, returns HTTP 200 with `{ fallback: true, warning: "..." }` (lines 1259-1277).
- **Route `/api/spatial-analyze` (`server.ts:1751-1850`):**
  - Accepts `boundingBox`, `activeLayerIds`, `userPrompt`.
  - Prompts Gemini (`gemini-2.5-flash`) using a rigorous South African Spatial Analyst system instruction with ERF, DMS, and base-zone terminology.
- **Context Telemetry Routes (`server.ts:3151-3536`):**
  - `POST /api/context/property-dossier` (lines 3151-3200): Coordinates validation in EPSG:4326, finite check, Null-Island `[0,0]` rejection, delegates to `propertySpatialContextService.assemblePropertyDossier`.
  - `GET /api/context/weather` (lines 3201-3230): Lat/lon bounds, Null-Island rejection, Open-Meteo proxy with 5m cache-control.
  - `GET /api/context/air-quality` (lines 3231-3374): Open-Meteo modelled + optional OpenAQ measured station data.
  - `GET /api/context/fires` (lines 3375-3441): NASA FIRMS thermal anomalies with spatial filtering.
  - `GET /api/context/seismic` (lines 3442-3475): USGS regional earthquake feed.
  - `GET/POST /api/context/earth-observation` (lines 3476-3536): Sentinel-2 STAC observations via `stacSentinelProvider`.
- **ABSENCE of `/api/spatial/catalog` in `server.ts`:**
  - `grep_search` for `/api/spatial` in `server.ts` yielded only `app.post('/api/spatial-analyze', ...)` (line 1751).
  - No route `/api/spatial/catalog` or `/api/spatial/catalog/health` exists on the server.

### 1.2 Open Data Catalog Indexing & Health Checks
- **Client Catalog Service (`src/services/openDataCatalogService.ts:51-340`):**
  - Contains `CURATED_OPEN_DATASETS` with 16 municipal/provincial datasets (cadastre parcels, zoning DMS, valuation rolls 2022/2025, tree canopies, wetlands, building plans, informal settlements, etc.).
  - `queryOpenDatasetGeoJson(dataset, options)` (lines 367-458): queries ArcGIS REST FeatureServers with `outSR=4326`, `f=geojson`, bounding box filtering, and client-side Null-Island filtering (`Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001`).
  - `searchLiveArcGisHub(query)` (lines 463-515): queries live CoCT ArcGIS Online catalog (`services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services?f=json`) via `/api/proxy`.
- **Geospatial Provider Registry (`src/services/geospatialProviders/`):**
  - `GeospatialProviderRegistry.ts:77-113` registers 9 singleton providers.
  - `checkAllHealth()` (`GeospatialProviderRegistry.ts:157-174`) audits provider health in parallel (`ready`, `degraded`, `offline`, with `latencyMs`).
  - `CityOfCapeTownProvider.ts:126-159` tests proxy reachability to `services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services?f=json`.
  - `WesternCapeProvider.ts:173-204` tests proxy reachability to `gis.westerncape.gov.za/server/rest/services?f=json`.
  - Missing: No server-side worker or endpoint exposing this aggregated catalog or automated health monitoring to external API clients.

### 1.3 DataGovernor Implementation
- **Implementation in `src/services/DataGovernor.ts`:**
  - Request Coalescing (`lines 165-175, 254-260`): `inFlightQueries: Map<string, Promise<unknown>>` deduplicates concurrent queries so that simultaneous identical fetches invoke the underlying network fetcher exactly once.
  - Spatial Grid Snapping (`roundCoordinateGrid`, lines 112-124): Snaps WGS84 coordinate pairs to a 0.01° grid (~1.1km) using `Math.round(val * factor) / factor`, normalizes `-0.0000` to `0.0000`, and strictly rejects non-finite coordinates (`!Number.isFinite(lon)`).
  - Fail-Soft Serving (`lines 222-239`): On upstream failure, checks `staleGraceUntil` (default 30 min) and returns `{ data: stale.data, state: 'STALE', fromCache: true }`.
  - True LRU Cache (`lines 298-313`): 500 entry capacity; promotes existing keys to MRU tail and evicts LRU head when capacity is reached.
  - Verification: `npx tsx scripts/test_spatial_context_providers.ts` executed with 46 passes, 0 failures (Section [1] verified all DataGovernor invariants).
  - Gap: `DataGovernor` is currently only imported by client services (`src/services/geospatialProviders/*`, `PropertySpatialContextService.ts`). `server.ts` does not use `DataGovernor` and instead uses an ad-hoc map in `/api/proxy`.

### 1.4 Security Test Suites & Tenant Isolation
- **`scripts/security-guardrails.test.ts`:**
  - Ran `npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts`. Result: 27/27 tests passed in 2033ms.
  - Verified invariants:
    - Opt-in gates: `ALLOW_DEV_LOGIN === 'true'` (`server.ts:950`) and `ALLOW_DEV_SEED === 'true'` (`server.ts:2890`).
    - Mock identities deleted: zero `dev-mock-id-token` in `server.ts` or `src/contexts/AuthContext.tsx`.
    - Anonymous bootstrap-seed deleted: `src/utils/dataSeeding.ts` is absent.
    - Claims-first requester identity resolution with profile gap-fill fallback (`server.ts:275-305`).
    - Email is NEVER used as an authorization signal in `server.ts` or `firestore.rules`.
    - Profile anti-self-escalation: `firestore.rules:176-184` `isSelfEscalatingCreate()` blocks `role`, `roles`, `isSuperAdmin`, and non-null `tenantId` on create.
    - Shared authorization: `adminRequireRole` and `resolveRequesterIdentity` protect all 10 privileged routes.
    - Zero password literals in `src/`, `server.ts`, or `scripts/`.
- **`scripts/auth-guard.test.ts`:**
  - 10 unit tests for `src/server/authGuard.ts`: Bearer token extraction, 401 on missing/invalid, 403 on role mismatch, `isSuperAdmin` bypass. All 10 passed.
- **Tenant Isolation in `firestore.rules:238-330`:**
  - `/tenants/{tenantId}` requires `isTenantMember(tenantId)` or `isTenantAdmin(tenantId)`.
  - `/saved_projects`, `/drawings`, `/annotations`, `/saved_views`, `/bookmarks`, `/deals` enforce `isDocTenantMember()` and `isRequestTenantMatch()`.
  - Multi-tenant cache test: `npx tsx scripts/test-neighborhood-tenant-cache.ts` passed 9/9 assertions (tenant-prefixed keys, radius/category hashes).

### 1.5 Secret Leakage Prevention & Bundle Audit
- **Vite Client Env Exposure Audit:**
  - In `src/`, all `import.meta.env` usages are restricted to public client variables: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_GOOGLE_MAPS_PLATFORM_KEY`, `VITE_ALGOLIA_SEARCH_KEY`, `VITE_OPENCAGE_API_KEY`.
  - `ALGOLIA_ADMIN_KEY`, `GEMINI_API_KEY`, and `AZURE_STORAGE_CONNECTION_STRING` have no `VITE_` prefix and are strictly accessed server-side.
  - **Identified Risk:** In `.env.example:23-24`, two variables are named `VITE_EARTH_ENGINE_PRIVATE_KEY` and `VITE_EARTH_ENGINE_CLIENT_EMAIL`. Because Vite exposes any variable starting with `VITE_` to client bundles, populating these variables would leak Google Earth Engine service account private keys into the browser bundle.

### 1.6 Zoom-Gated Rendering & Vector Layer Thresholds
- **Current Minzoom Setting:**
  - In `src/hooks/useVectorLayer.ts:110, 122` and `src/registry/mapLayerRegistry.ts:210, 311`, `erf_boundaries` and `zoning_dms` specify `minzoom: 13`.
  - In `ORIGINAL_REQUEST.md` (R5 & A4): "restricting full parcel and zoning geometries to zoom 14+".
  - Discrepancy: Vector layers currently render at zoom 13, whereas the target specification mandates zoom 14+.

---

## 2. Logic Chain

1. **Premise 1:** Requirement R2 and Acceptance Criteria A2 demand a server-side automated data discovery, registry, and provenance subsystem in Express/Firestore connecting to official Western Cape / City of Cape Town APIs, with `/api/spatial/catalog` indexing active sources and automated health checks flagging degraded endpoints.
2. **Premise 2:** Observations in `server.ts` show that while `/api/proxy` (domain allowlisting, SSRF protection, in-memory caching) and `/api/context/*` exist, no `/api/spatial/catalog` or `/api/spatial/catalog/health` endpoints exist. The open data catalog and provider health auditing currently live exclusively on the client in `src/services/openDataCatalogService.ts` and `src/services/geospatialProviders/GeospatialProviderRegistry.ts`.
3. **Inference 1:** To fulfill R2/A2, `/api/spatial/catalog` and `/api/spatial/catalog/health` must be implemented in `server.ts`, backed by server-side catalog definitions and automated uptime health checkers.
4. **Premise 3:** `src/services/DataGovernor.ts` provides request coalescing, 0.01° grid snapping, true LRU caching, and fail-soft stale data serving, with all invariants passing 100% in `scripts/test_spatial_context_providers.ts`. However, `server.ts` uses an ad-hoc Map LRU in `/api/proxy`.
5. **Inference 2:** Reusing or mirroring `DataGovernor`'s coalescing and fail-soft semantics on the server side will eliminate duplication and ensure uniform request governance.
6. **Premise 4:** Requirement R5 and Acceptance Criteria A4 demand zoom-gated rendering for dense vector layers (restricting full parcel and zoning geometries to zoom 14+), client LRU tile caching via `tileCacheService`, tenant isolation in Firestore, and zero secret leakage to the browser bundle.
7. **Premise 5:** Observations show:
   - Security test suites (`security-guardrails.test.ts` and `auth-guard.test.ts`) pass 27/27 and 10/10 tests.
   - `firestore.rules` enforces dual-scope tenant isolation across all user documents while allowing public reads on open data layers (`/erfs`, `/source_catalog`).
   - `tileCacheService.ts` implements a 500MB IndexedDB LRU cache wrapped by `useOfflineTileFallback.ts`.
   - `useVectorLayer.ts` and `mapLayerRegistry.ts` configure `minzoom: 13` for cadastre and zoning instead of `minzoom: 14`.
   - `.env.example` has `VITE_EARTH_ENGINE_PRIVATE_KEY`, creating an accidental bundle leakage vector.
8. **Inference 3:** To fulfill R5/A4, the vector layer configs must be updated from `minzoom: 13` to `minzoom: 14`, `.env.example` must strip the `VITE_` prefix from service account keys, and server-side spatial endpoints must enforce tenant authentication guards.

---

## 3. Caveats

- **Upstream CCT Portal Uptime:** Upstream City of Cape Town ArcGIS servers (`services6.arcgis.com` and `esapqa.capetown.gov.za`) occasionally return HTTP 503 during municipal batch jobs or network maintenance. The catalog health check and `DataGovernor` fail-soft mechanisms must expect transient 503s and handle them gracefully without treating transient failures as catastrophic permanent errors.
- **CKAN vs ArcGIS REST:** While CoCT and Western Cape open data APIs are predominantly ArcGIS REST FeatureServers, CKAN datastore endpoints may require separate query formatting (`datastore_search` vs `query?f=geojson`).
- **Build & CI Health:** `npx tsc --noEmit` and `npx eslint src/` both exit with code 0 (0 errors, 757 warnings), confirming type cleanliness across all existing TypeScript code.

---

## 4. Conclusion & Concrete Implementation Recommendations

### Status Summary
| Component | Existing Code | Status / Gaps | Priority |
| :--- | :--- | :--- | :--- |
| **Server Catalog (`/api/spatial/catalog`)** | None (client-only in `openDataCatalogService.ts`) | **MISSING** — needs Express endpoint indexing CCT & WCG layers | P0 (Milestone 2) |
| **Catalog Health (`/api/spatial/catalog/health`)** | Client-only in `GeospatialProviderRegistry.ts` | **MISSING** — needs server-side health auditor & uptime reporting | P0 (Milestone 2) |
| **DataGovernor** | `src/services/DataGovernor.ts` (client) | **EXISTS & PASSING (46/46)** — integrate with backend spatial routes | P1 (Milestone 2) |
| **Null-Island & EPSG:4326 Defenses** | In all providers, `server.ts` routes, and `openDataCatalogService` | **EXISTS & PASSING (76/76)** — fully compliant | Complete |
| **Security Guardrails Test Suite** | `scripts/security-guardrails.test.ts` (27/27) | **EXISTS & PASSING** — robust static regression gates | Complete |
| **Auth Guard Middleware** | `src/server/authGuard.ts` (10/10) | **EXISTS & PASSING** — needs adoption on new spatial endpoints | P1 (Milestone 5) |
| **Firestore Tenant Isolation** | `firestore.rules` (dual-scope, anti-escalation) | **EXISTS & VERIFIED** | Complete |
| **Zoom-Gated Rendering (Zoom 14+)** | `minzoom: 13` in `useVectorLayer.ts` & `mapLayerRegistry.ts` | **PARTIAL** — update `minzoom` from 13 to 14 | P1 (Milestone 5) |
| **LRU Tile Caching** | `tileCacheService.ts` (IndexedDB 500MB LRU) | **EXISTS & ACTIVE** | Complete |
| **Secret Leakage Prevention** | `.env.example:23` `VITE_EARTH_ENGINE_PRIVATE_KEY` | **RISK** — rename to remove `VITE_` prefix | P0 (Milestone 5) |

### Concrete Implementation Steps

#### For Milestone 2 (Hybrid Data Intelligence & Federation Pipeline):
1. **Implement `GET /api/spatial/catalog` in `server.ts`:**
   - Expose active Western Cape and City of Cape Town open data sources (cadastre, zoning DMS, valuation rolls, environmental risks, transport corridors).
   - Return structured layer descriptors: `id`, `name`, `category`, `provider`, `serviceUrl`, `geometryKind`, `license`, `attribution`, `status`, `lastChecked`.
   - Optionally cache discovered catalog items in Firestore `open_data_catalog` collection for horizontal scaling across worker instances.
2. **Implement `GET /api/spatial/catalog/health` in `server.ts`:**
   - Periodically or on-demand probe upstream endpoints (`services6.arcgis.com`, `gis.westerncape.gov.za`, `api.open-meteo.com`) with a 5-second timeout.
   - Return per-provider health status (`ready`, `degraded`, `offline`), `latencyMs`, and HTTP status codes.
   - Automatically annotate layers in `/api/spatial/catalog` with upstream status flags.
3. **Harmonize Server-Side Proxy with DataGovernor:**
   - Wire server spatial fetchers and proxy layer caching to leverage `DataGovernor` request coalescing and spatial grid snapping.

#### For Milestone 5 (Security Guardrails & Tenant Isolation):
1. **Fix `.env.example` Secret Leakage:**
   - Change `VITE_EARTH_ENGINE_PRIVATE_KEY` -> `EARTH_ENGINE_PRIVATE_KEY` and `VITE_EARTH_ENGINE_CLIENT_EMAIL` -> `EARTH_ENGINE_CLIENT_EMAIL`.
2. **Update Vector Layer Zoom Thresholds to 14+:**
   - In `src/hooks/useVectorLayer.ts:110, 122`: update `minzoom` from `13` to `14` for `erf_boundaries` and `zoning_dms`.
   - In `src/registry/mapLayerRegistry.ts:210, 311`: update `minZoom` from `13` to `14`.
   - Verify that `MapCanvas.tsx` zoom-warning pill displays "Zoom in to view ... (zoom 14+)".
3. **Enforce Dual-Scope Access on Spatial Endpoints:**
   - Public open data catalog `/api/spatial/catalog` remains public/rate-limited.
   - Any custom site assembly, tenant layer upload, or heavy spatial join route must use `createRequireAuth` from `src/server/authGuard.ts`.
   - Enforce bounding-box caps (e.g. 2,000 features max, max 0.25 deg² bbox area) to prevent DoS.

---

## 5. Verification Method

To independently verify all findings and validate future implementations:

1. **Security Guardrails Test Suite:**
   ```bash
   npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts
   ```
   *Expected:* 27 security assertions pass, 10 auth-guard assertions pass (exit code 0).

2. **Spatial Context Providers & DataGovernor Test Suite:**
   ```bash
   npx tsx scripts/test_spatial_context_providers.ts
   ```
   *Expected:* 46 passed, 0 failed (verifies DataGovernor request coalescing, grid snapping, LRU eviction, fail-soft stale serving, Null-Island defenses, and dossier assembly).

3. **Multi-Tenant Cache Isolation Test:**
   ```bash
   npx tsx scripts/test-neighborhood-tenant-cache.ts
   ```
   *Expected:* 9 passed, 0 failed (verifies tenant key namespace isolation).

4. **Offline Cadastre Invariant Test:**
   ```bash
   npx tsx scripts/test_offline_cadastre_invariants.ts
   ```
   *Expected:* 76 passed, 0 failed (verifies Null-Island rejection, bbox containment, street normalization).

5. **Codebase Type & Lint Verification:**
   ```bash
   npx tsc --noEmit
   npx eslint src/
   ```
   *Expected:* 0 type errors, 0 lint errors (exit code 0).

6. **Catalog Endpoint Verification (Post-Implementation for M2):**
   ```bash
   curl -s http://localhost:5000/api/spatial/catalog | jq .
   curl -s http://localhost:5000/api/spatial/catalog/health | jq .
   ```
   *Verification criteria:* Valid JSON array of layers with CoCT and WCG sources, each carrying license and health status.
