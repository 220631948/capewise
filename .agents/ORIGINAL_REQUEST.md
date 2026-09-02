# Original User Request

## 2026-08-29T11:24:32Z

# CAPEWISE — WEBGIS UI/UX REMEDIATION, VIEWPORT DECLUTTERING & OMNI-SEARCH CONSOLIDATION

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Overview
Perform an intensive UI/UX, viewport decluttering, accessibility, and consistency remediation pass on `/app/map` and connected pages:
1. **Viewport Decluttering & Panel Coordination**: Implement an Exclusive Active Panel Manager (`activeFloatingTool`) to eliminate uncoordinated modal/HUD collisions (GIS Agent Studio vs. Draw Toolbar, Time-Series HUD, Legend).
2. **Search Consolidation & Command Palette**: Consolidate multiple fragmented search/AI inputs into a unified top search bar + `Cmd/Ctrl + K` Omni-Search palette with mode chips (Address/Erf, AI Spatial Query, Layer Filters).
3. **Copy, Typography & Text Truncation Audit**: Fix misspellings ("UNIVERSAL CIS LOCKUP", "ALCOLIA PARCEL SEARCH", "STUDTO SAVE", "EP56:4726", "Verified parcal", "High contcncbased", "Pro 12+ serial", "(+ Sign Out Season") and expand truncated layer labels with tooltips.
4. **Developer Telemetry Gating**: Gate the raw developer telemetry HUD and console logs behind SuperAdmin permissions / shortcut (`Ctrl+Shift+D`), keeping standard user viewports clean.
5. **Redundant Controls Removal**: Eliminate duplicate sign-out buttons and competing floating triggers.

## Requirements

### R1. Exclusive Active Panel & Overlay Manager
- Manage floating panels (`activeFloatingTool: 'none' | 'draw' | 'agent' | 'timeseries' | 'analytics' | 'measure'`).
- Ensure opening `GisAgentPanel` minimizes/docks `DrawToolbar` and `TimeSeriesSliderHUD`.
- Maintain clean z-index hierarchy and non-overlapping coordinate bounds across viewports (1920x1080, 1024x768, 375x667).

### R2. Unified Omni-Search & Command Palette (Cmd/Ctrl + K)
- Consolidate competing search bars into a single primary search interface in the header with full keyboard shortcut (`Cmd+K` / `Ctrl+K`) support.
- Provide quick filter chips:
  - 📍 `Address / Erf Number`
  - 🤖 `AI Spatial Query`
  - 🗂️ `Layer & Styler Filter`

### R3. Typography, Layer Names & Copy Audit
- Correct all header, card, and sidebar text strings:
  - `UNIVERSAL CIS LOCKUP` ➔ `Universal GIS Lookup`
  - `ALCOLIA PARCEL SEARCH` ➔ `Algolia Parcel Search`
  - `STUDTO SAVE` / `STUTAVE` ➔ `Studio & Save`
  - `EP56:4726` / `EPS6:4326` ➔ `EPSG:4326`
  - `Verified parcal...` ➔ `Verified parcel and zoning overlays`
  - `High contcncbased...` ➔ `High confidence based on recent local transactions`
  - `Pro 12+ serial urban services` ➔ `Proximate to 12+ essential urban services`
  - `(+ Sign Out Season` ➔ `Sign Out Session`
- Fix layer label truncation in `LayerPanel` by displaying full name on hover and flexible width containers.

### R4. Developer Telemetry Gating & Redundancy Removal
- Gate `SpatialDiagnosticsOverlay` and internal Google Maps loading logs so they only render when `isSuperAdmin` or dev-flag is active.
- Remove duplicate floating "Sign Out" button from the top-right header, preserving the authenticated profile dropdown and sidebar sign-out action.

## Acceptance Criteria

### Verification Matrix
- [ ] Only one floating tool/drawer can be active at a time; zero widget collisions.
- [ ] Omni-search activates via search bar and `Cmd/Ctrl+K` with mode filtering.
- [ ] All 8 copy/typography errors corrected across all components.
- [ ] Developer telemetry hidden for standard user roles.
- [ ] Duplicate sign-out button removed.
- [ ] `npm run build` and `npm run lint` exit with Code 0.

## 2026-08-29T12:27:11Z

Execute a continuous, multi-agent autonomous QA, UI/UX, mobile responsiveness, accessibility, performance, and WebGIS remediation campaign across ALL application pages and components in CapeWise GIS.

Working directory: `/home/mr/Desktop/firebase-project`
Integrity mode: development

## Requirements

### R1. Spatial Canvas Uncluttering & Active Overlay Docking Coordinator
Implement an active overlay docking coordinator (`ActiveOverlayRegistry`) that guarantees ≥ 75% visible map canvas in the default desktop view. Opening major modals or intelligence drawers (`SimilarParcelsModal`, `GisAgentPanel`) must automatically minimize secondary floating HUDs (`GIS & Security HUD`, `Spatial Time-Series Filter`, `MapLegend`, `DrawToolbar`) into compact edge indicator pills and restore them upon drawer closure, eliminating Z-index collisions and preventing floating tools from colliding with the bottom `ViewportStatusBar`.

### R2. Unified Omni-Search Command Palette (`Cmd/Ctrl + K`)
Consolidate competing search inputs across the interface into a single, keyboard-accessible Omni-Search Command Palette (`Cmd/Ctrl + K`) with instant mode tabs:
- **Address Geocoding:** Powered by Google Maps Places API / OpenCage proxy.
- **Erf & Cadastre Lookup:** Algolia / City of Cape Town cadastre index.
- **AI Spatial Agent:** Natural language zoning & valuation reasoning powered by `@google/genai` / Firebase AI Logic.
- **Layers & Navigation:** Quick jump to GIS layers, saved views, and application routes.
Retain a streamlined header trigger while unifying keyboard shortcuts globally.

### R3. 3-Tier Spatial Cadastre Fallback & Upstream Proxying
Eliminate the cadastre offline warning and map tile CORS rejections by establishing a 3-tier cadastre architecture:
- **Tier 1 (Memory Cache):** LRU cache for hot bounding boxes and Erf queries (<10ms).
- **Tier 2 (Firestore Parcel Store):** Indexed offline collection `cadastre_parcels` keyed by `suburb`, `erfNumber`, `zoningCode`, and `geohash`.
- **Tier 3 (Upstream Municipal Proxy):** Server-side and Vite dev-server proxy (`/api/cct-cadastre`) to City of Cape Town / WCG ArcGIS endpoints.
- **Reprojection & Normalization:** Utilize `@terraformer/arcgis` and Proj4 to normalize Esri PJSON and transform South African Lo19/Lo27 (`EPSG:2048`, `EPSG:2052`) coordinates to standard WGS84 (`EPSG:4326`) GeoJSON, enforcing zero (0,0) null-island coordinates.

### R4. Data Layer Sanitization, Spatial Centroid Joins & Chart Stability
- Sanitize SAPS crime incident feeds to filter null / (0,0) coordinates and execute relational spatial joins to SAPS Police Station Precinct polygon centroids with categorical risk scoring (High/Mod/Low badges).
- Resolve Recharts negative dimension errors (`width(-1)`, `height(-1)`) in `ValuationTrendChart.tsx` and detail drawers by enforcing container sizing (`min-h-[220px] w-full`) and `minWidth={1}` / `minHeight={1}` defaults.

### R5. Complete Typography, Copywriting & Developer Telemetry Isolation
- Correct all UI misspellings and OCR artifacts across all pages (e.g., `"UNIVERSAL CIS LOCKUP"` ➔ `"Universal GIS Lookup"`, `"ALCOLIA PARCEL SEARCH"` ➔ `"Algolia Parcel Search"`, `"EP56:4726"` ➔ `"EPSG:4326"`, `"Verified parcal..."` ➔ `"Verified parcel..."`, `"High contcncbased..."` ➔ `"High confidence based..."`, `"Pro 12+ serial urban services"` ➔ `"Proximate to 12+ essential urban services"`).
- Expand truncated layer labels (`zonation_o`, `heritage_p`, `Spatial Den`, `municipal-`) with full semantic titles and tooltips.
- Remove raw debug logs, FPS counters, and developer telemetry from standard user views and relocate them to the Developer / Admin Diagnostics panel.

### R6. Recursive Route Traversal, Zero Console Errors & 100% Lighthouse Standard
Traverse and verify all application routes (`/app/map`, `/app/map3d`, `/app/areas`, `/app/projects`, `/app/parcel/:id`, `/app/deals`, `/app/tasks`, `/app/analytics`, `/app/compare`, `/app/drawings`, admin routes, auth routes) across all responsive viewports (390px, 667px, 768px, 1024px, 1280px, 1920px) ensuring:
- Zero uncaught JavaScript/React exceptions and zero unhandled network rejections.
- Full WCAG 2.2 AA accessibility with visible focus indicators and semantic hierarchy.
- 100 / 100 / 100 / 100 Lighthouse audit standard across Performance, Accessibility, Best Practices, and SEO.

## Acceptance Criteria

### Spatial Overlay & UI Ergonomics
- [ ] Active overlay coordinator guarantees ≥ 75% visible map canvas in default desktop view.
- [ ] Z-index layering is strictly structured with zero colliding floating action buttons or overlapped status bars.
- [ ] Omni-Search palette triggers on `Cmd/Ctrl + K` and executes geocoding, cadastre, and AI spatial queries with keyboard navigation.

### Cadastre & Spatial Reliability
- [ ] Primary test fixture (`5 Retreat Road, Cafda Village, Cape Town, South Africa`) resolves valid cadastre polygon, zoning classification (DMS 2015), and valuation data without offline warnings.
- [ ] Upstream municipal queries pass through dev/production proxies without CORS rejections.
- [ ] SAPS crime category selector renders valid non-zero stats joined to precinct centroids without red alert icons or empty data states.
- [ ] Valuation trend charts and market analytics render without container sizing console errors.

### Code Quality & Production Readiness
- [ ] Zero unhandled console errors, network rejections, or TypeScript errors across the test matrix.
- [ ] Zero typographical errors or OCR artifacts in user-facing UI copy.
- [ ] All tested routes pass Lighthouse audits targeting 100 Performance, 100 Accessibility, 100 Best Practices, and 100 SEO.

## Verification Resources
- `scripts/verify-all-flows.ts`: Automated end-to-end HTTP verification of Auth, SuperAdmin RBAC, tenant impersonation, and spatial tax calculations.
- Chrome DevTools MCP & Playwright Browser Automation for real-user interaction and console/network audits.
- Codebase linting and typechecking: `npx eslint --quiet "src/"` and `npx tsc --noEmit`.

## 2026-09-02T10:54:13Z

CapeWise is an enterprise multi-tenant Urban Property Intelligence and WebGIS platform for the City of Cape Town, integrating statutory valuation rolls, zoning registries, real-time spatial buffer computation, and comparable sales models.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. Autonomous Property Journey & WebGIS Verification
Verify the complete analyst workflow on `/app/map` using fixture `5 Retreat Road, Cafda Village, Cape Town` (Erf 1029, SR1 Single Residential). Ensure OmniSearch (`⌘K`), parcel polygon rendering in EPSG:3857, property inspector dossier, statutory valuation (R1.45M baseline / R1.15M taxable after R300k rebate), zoning rules, spatial 500m catchment buffer, and comparable sales execute without errors.

### R2. App-Wide 29-Route Zero-Error Baseline
Maintain zero uncaught exceptions, zero unhandled promise rejections, zero React runtime errors, and 100% WCAG 2.2 AA accessibility across all 29 public, authenticated, tenant admin, and superadmin routes in Chromium.

### R3. Spatial & Statutory Invariants Integrity
Enforce EPSG:4326 data storage contract, reject [0,0] Null-Island calculations, apply statutory CoCT rate factors and residential rebates, and ensure SHA-256 preflight cryptographic sealing on evidence reports.

### R4. Performance & Memory Resilience
Ensure sub-second FCP on primary public/analyst routes, keep JavaScript heap footprint steady under 40MB without memory leaks, and prevent WebGL canvas context loss during rapid vector layer toggling.

## Acceptance Criteria

### GIS & Valuation Fidelity
- [ ] 5 Retreat Road search resolves and highlights centroid `[-34.0583, 18.4985]` in EPSG:4326
- [ ] Statutory municipal rates calculated with R300,000 residential exemption
- [ ] 12/12 spatial invariant unit tests pass cleanly
- [ ] 12/12 evidence preflight and SHA-256 sealing tests pass cleanly

### Multi-Route Quality & Accessibility
- [ ] All 29 routes return HTTP 200 with 0 uncaught console errors
- [ ] 100/100 Accessibility score across all routes in Chromium
- [ ] Visible interactive map canvas remains >80% unobstructed by overlay HUD panels

### Build & Code Craftsmanship
- [ ] `npx tsc --noEmit` exits 0 with 0 errors
- [ ] `npx eslint src/ --quiet` exits 0 with 0 errors
- [ ] Mandatory `FILE:` documentation headers preserved on all edited files

