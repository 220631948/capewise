# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] — CapeWise Urban Intelligence Expansion & Hardening (2026-10-01)
### Added
- **Feature 1: Integrated Planning & Spatial Copilot in `agent-core`**:
  - Implemented 4 stateless planning tools registered in `src/agent-core/tools/registry.ts`:
    - `planning_prescreen`: Evaluates statutory zoning, FAR, height, and setback compliance under CoCT Development Management Scheme (DMS).
    - `parcel_potential`: Evaluates parcel development potential score (0-100), densification yield, and statutory opportunities.
    - `accessibility_isochrones`: Computes multi-band pedestrian accessibility isochrones (5, 10, 15 min) with amenity counts.
    - `climate_resilience`: Evaluates environmental and multi-hazard risk profiles (Keysers River, flood, coastal erosion, fire).
  - Wired into `src/agent-core/planner/dagValidator.ts` and `src/agent-core/planner/llmPlanner.ts` dual-mode hybrid planner.
- **Feature 2: True Multimodal Pedestrian & Transit Isochrone Walkshed Engine (`FifteenMinuteCityService.ts`)**:
  - Replaced synthetic sine-wave rings with a 32-radial ray topological walkshed model.
  - Implemented Tobler's Hiking Function ($W = 6 \cdot e^{-3.5 \cdot |\tan(\theta) + 0.05|}$) for slope-adjusted walking velocity.
  - Modeled 7 Cape Peninsula elevation massifs (Table Mountain, Lion's Head, Signal Hill, Devil's Peak, Constantiaberg, Vlakkenberg, Muizenberg Peak).
  - Integrated barrier clipping for coastlines (Atlantic, False Bay, Table Bay) and transport corridors (N1, N2, M5).
- **Feature 3: Statutory Departure & Bylaw Motivation Copilot (`StatutoryDepartureService.ts` & `StatutoryDepartureCard.tsx`)**:
  - Formulates structured, statutorily grounded motivation dossiers for Section 42 departure applications under the CoCT Municipal Planning By-Law (MPBL 2015, as amended).
  - Evaluates motivations against Section 99(2) decision criteria: socio-economic impact, built form compatibility, engineering infrastructure capacity, resident health/wellbeing, environmental/heritage conservation, and traffic/parking impacts.
  - Dual-engine generation: AI-powered synthesis via `POST /api/planning/departure/draft` in `server.ts` with guaranteed deterministic statutory planning fallback.
  - Mounted in `RightDetailDrawer` under `intelligence` tab and in `ParcelPlanningTab.tsx`.
  - Professional Markdown exporter with copy-to-clipboard and disclaimer citing Section 42 advisory status.
- **Feature 4: Viewport-Grounded Infill Housing Suitability Screener (`InfillSuitabilityScreenerPanel.tsx`)**:
  - Viewport and buffer-grounded 8-criteria Multi-Criteria Decision Analysis (MCDA) screening across candidate erven.
  - Ranks candidate parcels by composite suitability score and estimated housing unit yield.
  - Synchronizes color-coded candidate vector features directly into `useAgentScratchpadStore` for rendering on MapLibre canvas via `AgentScratchpadLayers`.
  - Mounted floating HUD in `MapPage.tsx` with 1-click parcel fly-to and selection, triggered from RightDetailDrawer catchment intelligence.
- **Hardening & Security Package**:
  - Hardened `firestore.rules` helper `isRequestTenantMatch()`: removed `isRequestOwnerMatch() ||` to strictly prevent cross-tenant writes by regular authenticated users. Delegated and verified via `firestore-rules-author` subagent.
  - Created centralized `getAuthHeaders()` in `src/utils/authHeaders.ts`.
  - Added `Authorization: Bearer <token>` to all frontend `POST /api/gemini` callers (`geminiService.ts`, `firebaseAi.ts`, `AIZoningPanel.tsx`, `siteAssemblyService.ts`, `FeatureVerificationPage.tsx`).
  - Removed duplicate 500m buffer controls and duplicate stormwater banner from `src/components/map/RightDetailDrawer.tsx`.
  - Fixed Enter-key layer activation and added WAI-ARIA `role="option"`, `aria-selected`, and keyboard toggling to layer cards in `src/components/search/OmniSearchPalette.tsx`.
  - Made `appStore.ts`, `adminEmails.ts`, `firebase.ts`, and `DatasetAdapterService.ts` completely Node/SSR and test-runner safe with inMemoryPersistence and environment guards.
- **Landing Page Overhaul**:
  - Removed `PricingSection` from landing page (component preserved for future `/pricing` route).
  - Created `SpatialMetricsStrip` — animated spatial intelligence telemetry section with scroll-triggered count-up counters (340K+ properties, 22 GIS layers, <2s query time, 6 districts) and infinite-scroll tech badge marquee (MapLibre GL, Turf.js, EPSG:4326, GeoJSON, PMTiles, ArcGIS REST, CoCT Open Data, Sentinel-2 NDVI). Respects `prefers-reduced-motion`.
  - Updated `HeroCopy.tsx` subtitle to reflect climate resilience and 15-minute walkability features.
- **Planning Component Enhancements & MapPage Event Integration**:
  - Enhanced `ParcelPlanningTab.tsx` with interactive FifteenMinuteCity isochrone mini-visualization showing 3 concentric walking bands (5/10/15 min) with area coverage and "View Full Walkshed" map dispatch.
  - Created `PlanningQuickActions.tsx` — compact command palette with 4 quick-action buttons (Pre-Screen Development, Climate Risk Audit, Walkability Assessment, Section 42 Departure) dispatching domain CustomEvents.
  - Enhanced `InfillSuitabilityScreenerPanel.tsx` with aggregate statistics summary (candidate count, total developable area, average score) and markdown screening report generator with download.
  - Wired `capewise:show-isochrone` on `MapPage.tsx` to automatically render 15-minute pedestrian catchment isochrones directly on the MapLibre `AgentScratchpadLayers` with fitBounds camera zoom.
  - Wired `capewise:open-departure-copilot` on `MapPage.tsx` to mount the `StatutoryDepartureCard` in a floating spatial drawer with priority-3 Escape key handling.

## [Unreleased] — Production Deployment Pipeline (Firebase & Azure) (2026-09-13)
### Added
- **Production CI/CD Workflow (`.github/workflows/deploy-production.yml`)**:
  - Unified multi-cloud deployment pipeline triggering on push to `main`/`master` or manual `workflow_dispatch`.
  - Comprehensive pre-flight gate: TypeScript typechecking, ESLint static analysis, and automated test execution.
  - Azure App Service deployment (`azure/webapps-deploy@v3`) for Express API bundle (`dist/server.cjs`).
  - Firebase Hosting deployment (`FirebaseExtended/action-hosting-deploy@v0`) for Vite SPA bundle (`dist/`).
  - Post-deploy smoke test gate probing live endpoints with automatic retry and exponential backoff.
- **Local Deployment Tooling (`scripts/`)**:
  - `scripts/deploy-azure.sh`: Assembles lean Node 22 runtime package and deploys to `capewise-fd-dev-api` via Azure CLI.
  - `scripts/deploy-firebase.sh`: Builds and deploys SPA static assets to `capewise-fd-dev.web.app` via Firebase CLI.
  - `scripts/deploy-all.sh`: Dual-cloud orchestrator building once and deploying both targets sequentially.
  - `scripts/smoke-test-deployment.ts`: Automated 16-point smoke test validating Azure health probe, Firebase SPA delivery, Places proxy fixture resolution, Null-Island guardrails, and radius allowlists.
- **Operations & Runbook Documentation**:
  - Created `docs/deployment/production-deployment-guide.md` covering architecture topology, GitHub secrets, Azure app settings, manual releases, and instant rollback runbooks.
- **Convenience npm Scripts**: Added `deploy:hosting`, `deploy:azure`, `deploy:all`, and `smoke` to `package.json`.

## [Unreleased] — Neighborhood Profile & Accessibility Intelligence (2026-09-13)
### Added
- **Neighborhood Profile & Accessibility Capability**: End-to-end amenity intelligence and proximity workflow for Cape Town properties.
- **Backend Proxy & Security**:
  - Mounted `POST /api/places/nearbySearch` and `GET /api/places/details/:placeId` on Express (`server.ts`).
  - Strict Google Places (New) field masks: `places.` prefixed for Nearby Search; non-prefixed for Place Details.
  - Strict radius allowlist `{800, 1500, 3000}` meters; budget capped at 1 search per category (<= 9 total).
  - Multi-tenant Firestore caching (`placeCache` collection) with `tenant_${tenantId}_parcel_${parcelId}_r${radius}_cat_${catHash}` keying and 30-day TTL per Google Maps Platform ToS.
  - Recorded Cape Town CBD POI fixture mode (`x-places-fixture: true` or `PLACES_FIXTURE_MODE=true`) for billing-safe dev and automated testing.
  - Purged legacy mock retreat places from `/api/maps/placesNearby`.
- **Spatial & Proximity Computation Service (`src/services/neighborhoodProfile.ts`)**:
  - Representative coordinate extraction using Turf.js `pointOnFeature` ensuring point lies within parcel boundary.
  - Radial search buffer circle generation via Turf.js `circle` with 64 steps in EPSG:4326.
  - Geodesic straight-line distance calculation via Turf.js `distance`.
  - Non-composite proximity indicators: raw distances only; zero weighted composite index or fake "Walk Score" in v1.
  - Strict route semantics: `routeDistanceMeters: null` with `routeUnavailableReason: 'routes_api_unconfigured'`.
  - Dual-tier evidence engine: Tier 0 for computed straight-line distances; 'provider' tier for Google Places POIs.
- **Drawer Panel UI (`src/components/neighborhood/`)**:
  - `NeighborhoodProfile.tsx`: Mounted in `RightDetailDrawer` under `amenities` tab with explicit user trigger button, radius selector `{800m, 1500m, 3000m}`, fixture toggle, category chips, and text search.
  - `AccessibilitySummary.tsx`: Proximity indicators, explicit route unconfigured disclosure, and transit reality caveat (minibus taxi dominance).
  - `AmenityCategory.tsx`: Collapsible category cards with counts, ratings, and map focus actions.
- **Map Canvas Layers (`src/components/neighborhood/NeighborhoodMapLayers.tsx`)**:
  - MapLibre GL overlay rendering `neighborhood-buffer-src` (dashed boundary) and `neighborhood-amenities-src` (color-coded circles by canonical category with high-zoom labels).
  - Auto-clearing when parcel is deselected.
- **Autonomous Agent Integration (`src/agent-core/tools/neighborhoodProfile.ts`)**:
  - Registered `neighborhood_profile` tool in `src/agent-core/tools/registry.ts` with zero-cent cost.
- **Documentation & ADR**:
  - Created `docs/decisions/ADR/0010-neighborhood-profile-accessibility.md` and `docs/decisions/neighborhood-profile-audit.md`.

## [Unreleased] — Phase 3 Environmental + AI Intelligence (2026-09-12)
### Added
- `GET /api/context/air-quality` dual-source route (Open-Meteo current full gases plus CoCT PM10 historical note) with Null-Island guards and 503 unavailable semantics.
- `POST /api/gemini` `areaSummary` action: closed evidence packet, Facts vs Interpretation split, evidence table, SHA-256 hash, deterministic template fallback.
- Agent-core tools `env_solar`, `env_airquality` (Tier-1), `gemini_area_summary` (Tier-2), all zero-cent, registered in `tools/registry`.
- UI: `AirQualityPanel`, `AreaSummaryPanel` in Environment tab; `SolarPotentialPanel` 503 honesty plus Tier-0 badge.
- Contracts: `src/types/environmental.ts` (EvidenceTier, Solar/Air/Summary schemas, WGS84 asserts).
- Docs: ADR-0009 Phase 3.
### Fixed
- `/api/maps/solar` no longer invents 24-panel payloads on missing key or provider error; returns structured 503 with EPSG:4326 and Null-Island validation.
### Security
- No `GEMINI_API_KEY` in client bundle (verified); proxy allowlist adds `air-quality-api.open-meteo.com`; public env plus Firebase-gated AI.

## [Unreleased] — Phase 3 Reconciliation (2026-09-13)
### Added
- Summary trust converged to server-derive: client sends `{ center, erfNumber?, parcelRef?, include? }`; the server assembles the evidence pack (no client-side packet assembly).
- Citation validator: evidenceId cross-check with one retry, else 422 quarantined.
- Firestore cache `areaSummaries` (tenant-scoped, content-hash key, per-class TTL: solar/zoning 30d, osm 24h, environmental 30m, valuation/demographics 1y) plus `tenantQuotas` daily counter.
- Air quality: OpenAQ measured stations merged into the Open-Meteo (CAMS) base when within ~10km (badge `measured`); Google AQ skipped for billing.
- Solar raster PILOT bake scaffolding to Azure Blob `app-uploads/tiles/solar/` PMTiles (CBD + 2 suburbs, 25-day refresh per Google ToS).
- StatsSA ward demographics loader as summary-fuel only (no dedicated UI).
- Click-fencing UX on area-summary actions.

## [Unreleased] — Panel Layout Refactor (`react-resizable-panels`) (2026-09-13)
### Added
- Workspace panel orchestration system (`src/components/layout/WorkspacePanelLayout.tsx`) powered by `react-resizable-panels` with `autoSaveId="map-workspace-layout"`.
- Four deterministic child panels:
  - `sidebar` (`minSize={15}`, `maxSize={30}`, `defaultSize={20}`, `collapsible={true}`)
  - `layer-panel` (`minSize={15}`, `maxSize={25}`, `defaultSize={18}`, `collapsible={true}`)
  - `map-viewport` (`minSize={30}`)
  - `detail-drawer` (`minSize={20}`, `maxSize={45}`, `defaultSize={30}`, `collapsible={true}`)
- Hybrid cookie & `localStorage` storage adapter (`workspaceLayoutStorage`) for zero-CLS server-side rendering and persistent layout recovery across sessions.
- Accessible `WorkspaceResizeHandle` with pill affordance, enlarged hit area (`w-2.5`), focus-visible ring tokens (`focus-visible:ring-primary-500`), and separator ARIA roles.
- Pointer-events drag shield over MapLibre GL WebGL canvas during active handle dragging to prevent event listener capture and jerky resizing.
- Responsive mobile & tablet breakpoint (<1024px) isolating mobile slide-over sheets with backdrop overlays from desktop `autoSaveId` persistence.
- Edge affordance re-expand buttons on the map canvas for collapsed navigation sidebar and property intelligence layer panel.

### Changed
- `AppLayout.tsx`: Delegated sidebar rendering on `/app/map` to `WorkspacePanelLayout` so all 4 workspace panels share a single `PanelGroup` with synchronized auto-save.
- `MapPage.tsx`: Integrated `WorkspacePanelLayout` replacing manual pointer event drag resize handlers and ad-hoc flex layouts.
- `CollapsibleSidebar.tsx`: Added `fluid` prop to allow flex expansion inside `<Panel id="sidebar">` without spring fighting.
- `LayerPanel.tsx`: Added sticky top search bar and `overscroll-contain` to scroll container.
- `RightDetailDrawer.tsx`: Replaced fixed `md:w-[400px]` with fluid `w-full h-full overflow-hidden` and added `overscroll-contain`.

## [Unreleased] — Phase 3 Hardening + Env Tab Overhaul (2026-09-13)
### Added
- `SolarPotentialPanel` now renders in the Environment tab as the primary solar data card (server-proxied, Tier-1 evidence, explicit unavailable when key absent).
- Air quality wired into `areaSummary` evidence pack: `environmental.airQuality` now populated from Open-Meteo CAMS data (was hardcoded `null` — bug).
- `AreaSummaryPanel` now includes `airQuality` evidence entry in the server evidence table.
### Changed
- `AreaSummaryPanel` migrated to server-derive references model: client sends `{center, erfNumber?, parcelRef?, include?}`; server assembles the canonical evidence pack server-side (was client-assembled evidencePacket — evidence laundering risk).
- `AreaSummaryPanel` now resolves Firebase ID token via `useAuth().user.getIdToken()` and sends `Authorization: Bearer` header (was missing — all calls returned HTTP 401).
- Solar evidence in `areaSummary` now calls Google Solar API directly (was using Gemini LLM to fabricate a JSON stub — replaced with real `fetch()` to `solar.googleapis.com`).
- Environment tab redesigned: `PropertySpatialContextCard → EnvironmentalSummaryCard → SolarPotentialPanel → AirQualityPanel → AreaSummaryPanel` (sequential intelligence flow).
### Removed
- **Solar payback calculator widget** from env tab (violated AGENTS.md: hardcoded tariff R3.20/kWh, design token violations `amber-*`/`emerald-*`/`from-amber-50`/`to-orange-50`).
- `systemSize`/`setSystemSize` state from `RightDetailDrawer` (only used by the removed widget).
### Fixed
- `server.ts` TS2769: `Object.entries(freshness)` cast to `[string, string][]` so `new Date(tsStr)` compiles without type error.
- `server.ts` TS2307: Removed broken `await import('./services/SpatialComputationService')` — file is client-only Vite module, cannot be `require()`'d in Express runtime.
- `RightDetailDrawer` TS2352: `GeoPoint & any[]` → `[number, number]` type casts use `unknown` as intermediate.

## [2.2.0] - August 2026
### Added
- Integrated **Property Media & Photos Carousel** component into `FeaturePopup` featuring multi-angle Street View POVs (Front, East, South, West) and metadata architectural previews with expand/fullscreen controls.
- Implemented **Smart Map Bounds Collision Avoidance** in `FeaturePopup` using auto-calculated dynamic anchor positioning so parcel summary popovers remain seamlessly within map canvas boundaries near edges.
- Added **Automated PDF Property Report Generator** (`generatePropertyPDFReport`) enabling one-click download of formatted valuation, zoning, and municipal data directly from property popovers.
- Integrated full interactive **Google Street View Modal** inside `FeaturePopup` and property inspection views with direction controls (0° N, 90° E, 180° S, 270° W) and pitch angle controls (-10°, 0°, +20°).
- Introduced 3D Spatial Orientation **MapCompass HUD** overlay displaying real-time map bearing/pitch with single-click Reset-North capability.
- Added direct **Reset North** button on `MapController` spatial toolbar.
- Deployed hardened **Firestore Security Rules** (`firestore.rules`) enabling permission-scoped read/write access for `userPreferences`, `saved_projects`, `watchlist`, and `custom_imported_layers`.

### Changed
- Standardized `safeFirestore` error boundary handling for Firestore permissions exceptions to present non-disruptive feedback.
- Cleaned up obsolete documentation files and consolidated system specifications into `README.md`, `ARCHITECTURE.md`, `AGENTS.md`, and `GEMINI.md`.

## [2.3.0] - September 2026
### Added
- **Agent Core (POC 6)** — deterministic rule-based spatial NL-query engine under `src/agent-core/` (no framework, injected deps), driving `POST /api/agent/run` and `scripts/poc6-demo.ts` with evidence-tiered answers, step traces, and budget enforcement.
- **Phase 2 OSM tools** — `osm_query` (Overpass QL) and `osm_geocoder` (Nominatim) registered in the agent-core tool registry; OSM egress hosts added to the `/api/proxy` allowlist.

### Changed
- Consolidated session/agent docs: `.omg/state/*.md` and 11 root markdown files merged into `docs/` (agent, architecture, decisions, gis, qa, operations, product, research, ui-ux, azure-storage); 5 stale root docs removed; moved-doc cross-references updated.

## [2.1.0] - June 2026
### Added
- Integrated **Centralized API Error Interceptor** logging network failures asynchronously into Firestore `/diagnostics`.
- Developed **Startup Environment Validation Banner** in `main.tsx` checking for critical Google Maps API configurations on boot.
- Added **Dynamic Service Health Status Indicator badge** in `AppLayout` tracking and polling Firebase, ArcGIS portals, and EGIS.
- Overrode **Service Worker API Cache** under `proxy-search-cache-v1` supporting offline search retrievals and exponential retry loops.

### Changed
- Migrated legacy `enableIndexedDbPersistence()` call inside `firebase.ts` to modern, multi-tab `persistentLocalCache` configuration.
- Configured dynamic fallback state inside `firebase.ts` to swap to `memoryLocalCache()` when embedded inside constrained iframe nodes.
- Refactored server proxy routing `/api/proxy` in `server.ts` to execute automated exponential retries for City of Cape Town 503 Service Unavailable occurrences.
- Upgraded the documentation files (`README.md`, `ARCHITECTURE.md`, and `HANDOFF_REPORT.md`) adding system architecture diagrams, Mermaid charts, and credential rotation runbooks.

## [1.0.0] - 2026-06-09
### Added
- Firebase Firestore Offline Persistence support in `src/lib/firebase.ts`.
- Exponential backoff retry logic for critical Firestore document fetches.
- Framer Motion for premium UI transitions.
- Automatic auth failure handling on the sign-in page.

### Changed
- Refactored `FeaturePopup` and various charts to include explicit dimensions (`width`, `height`) for Recharts containers to prevent layout warnings.
- Updated Google Maps API deprecations (`defaultUIHidden` instead of `defaultUIDisabled`).
- Standardized React keys in list renderings across the application to fix duplicate key warnings.
- Optimized and modernized `README.md`, `ARCHITECTURE.md`, and `HANDOFF_REPORT.md` for better developer onboarding.

### Fixed
- Fixed unhandled exceptions in `mapsDiagnostics.ts`.
- Resolved unused import warnings in `AnalyticsPage.tsx` and `OnboardingModal.tsx`.
- Improved image source authenticity in `[OnboardingModal.tsx](src/components/layout/OnboardingModal.tsx)`.
