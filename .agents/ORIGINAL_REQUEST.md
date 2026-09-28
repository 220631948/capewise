# Original User Request

## Initial Request — 2026-09-02T14:21:36Z

# Teamwork Project Prompt — Launched

> Status: Launched — Delegated to teamwork_preview
> Goal: Execute full multi-agent teamwork workflow
> Requested team: Full multi-agent GIS engineering team (Workers + Critics + Challengers + Playwright/Chrome DevTools Auditors)

CapeWise Enterprise GIS is an urban property intelligence platform for the City of Cape Town and Western Cape, combining ArcGIS Pro-style spatial analytical power with Salesforce-grade multi-tenant property SaaS workflows.

Working directory: `/home/mr/Desktop/firebase-project`
Integrity mode: `development`

## Requirements

### R1. ArcGIS Pro-Style Spatial Selection & Geoprocessing
- Enhance `MapPage.tsx` and `src/components/map/` with ArcGIS Pro-style spatial tools:
  - **Lasso & Multi-Parcel Spatial Intersect**: Allow users to draw freehand lasso or polygon boxes to select multiple parcels simultaneously.
  - **Parametric Geodesic Buffer Engine**: Interactive distance sliders (50m, 100m, 250m, 500m, 1000m, 2000m) generating geodesic Turf.js polygons on the fly with live feature intersection counting.
  - **Spatial Join & Amenity Scoring Matrix**: Calculate walkability and proximity metrics for essential amenities (Schools, Hospitals, Police Stations, Train Stations, Open Spaces) across all selected parcels.

### R2. Salesforce-Grade Property Deal Pipeline & Asset Valuation Stages
- Enhance `/app/deals` and `src/pages/app/DealsPage.tsx`:
  - Interactive Kanban and tabular views with stages: *Discovery / Sourcing*, *Valuation & Rates Audit (GV2025)*, *Zoning Feasibility & Scheme Rights (DMS 2015)*, *Conveyancing & Due Diligence (SHA-256 Sealed)*, *Closed Won*.
  - Direct deal creation from any selected parcel on the map canvas.
  - Automatic yield, bulk potential, statutory municipal rate overhead, and return calculation.

### R3. Comprehensive Vector Layer Ingestion & MapLibre Canvas Styling
- Direct MapLibre GL rendering for all statutory Cape Town cadastral and zoning layers:
  - Single Residential (`SR1`/`SR2`), General Residential (`GR1`-`GR6`), Mixed Use (`MU1`-`MU3`), General Business (`GB1`-`GB7`), Industrial (`GI`/`LI`), Public Open Space (`POS`/`OS`), Utility/Transport (`UT`/`TR`), and Agricultural (`AG`/`RU`).
  - High-contrast cadastral erf boundaries and plot limit dimensions.
  - Interactive hover tooltip and right-side inspection drawer with real-time CoCT statutory rates breakdown.

### R4. Cadastre Spreadsheet Modal & Multi-Format Data Hub
- Full spreadsheet view (`CadastreDataTableModal.tsx`) with real-time filtering, column sorting, and instant camera zoom.
- One-click RFC 4180-compliant CSV, GeoJSON, and JSON dataset exports.

### R5. Multi-Browser Journey Automation & Deep Runtime Inspection
- **Playwright MCP**: Automate and record multi-step user workflows across `/app/map`, `/app/deals`, `/app/analytics`, and `/register-tenant`.
- **Chrome DevTools MCP**: Deep inspection ensuring zero source-mapped console errors, zero runtime exceptions, zero network failures, and 100% Lighthouse Accessibility & SEO scores.

---

## Acceptance Criteria

### GIS SaaS & Feature Quality
- [ ] ArcGIS Pro-style multi-parcel lasso selection, parametric buffer generator, and spatial intersect compute accurately.
- [ ] Deal Pipeline on `/app/deals` seamlessly integrates parcel valuation, zoning rights, and status progression.
- [ ] Vector layers render directly on MapLibre canvas with distinct zoning scheme colors without layer flickering.
- [ ] Cadastre spreadsheet modal exports clean CSV and GeoJSON datasets.

### Verification & Quality Gates
- [ ] Zero TypeScript errors (`npx tsc --noEmit`).
- [ ] Zero ESLint errors (`npx eslint "src/" --quiet`).
- [ ] 100% Lighthouse Accessibility and SEO scores.
- [ ] Clean runtime execution verified in live browser with Chrome DevTools MCP and Playwright MCP.

## Follow-up — 2026-09-03T10:26:54Z

# Teamwork Project Prompt — Final

> Status: Launched
> Goal: Multi-agent execution of CapeWise platform evolution
> Requested team: Full Autonomous Team (GIS Architect, Property CRM Engineer, Fullstack Architect, UX Specialist, QA Playwright)

CapeWise Urban Property Intelligence is a multi-tenant enterprise GIS, planning, and property analytics platform for the City of Cape Town and Western Cape. This project upgrades and unifies the platform into a production-grade ArcGIS Pro + Salesforce-style property intelligence engine with 10 strategic urban planning capabilities, deterministic spatial processing, and automated browser verification.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. GIS Mapping & Professional Spatial Canvas
- MapLibre GL canvas with keyless raster basemaps (CARTO/Esri) and vector parcel overlays in EPSG:3857 visual rendering and EPSG:4326 API/database boundaries.
- Interactive multi-select, box/lasso selection, and Turf.js 64-step geodesic parametric buffer generator with real spatial intersection calculation and parcel filtering.
- Enforcement of strict spatial invariants: WGS84 EPSG:4326 for storage, no Null Island [0,0], valid longitude [-180, 180] and latitude [-90, 90].

### R2. Excel-Grade Attribute Explorer & Property Intelligence Seam
- High-performance cadastre attribute table synchronized bidirectionally with map selection, supporting column filtering, sorting, and CSV/GeoJSON export.
- Rich Property Detail Drawer with statutory municipal valuation rolls (GV2025 sliding tariffs, rebates, utility slabs), zoning overlays, and cryptographic SHA-256 audit sealing.

### R3. Property Deal Pipeline & Opportunity Management
- 10-stage property opportunity pipeline (Lead to Closed) with valuation scores, key dates, risk factors, and spatial parcel linkage.
- Seamless creation of deals directly from selected map parcels or attribute table rows.

### R4. Consolidated Search & Unified Architecture
- Single unified OmniSearch palette in AppLayout header supporting address lookup, Erf numbers, AI queries, and layer toggles.
- Strict multi-tenant isolation (tenantId), custom claims (super_admin, tenant_admin, standard_user), and zero exposed secrets.

### R5. Ten Strategic Urban Planning Capabilities
- AI-assisted development application pre-screening.
- Automated urban-growth and settlement-change detection.
- 15-minute city accessibility analysis.
- Affordable-housing land suitability and site identification.
- Predictive infrastructure-demand digital twin.
- Flood, fire, and climate-resilience planning.
- Intelligent service-request and maintenance hotspot analysis.
- Parcel-level urban-development potential API.
- Participatory planning and community mapping.
- Cape Town urban data observatory and automated planning reports.

## Acceptance Criteria

### GIS & Spatial Invariants
- [ ] All coordinates adhere to EPSG:4326 [longitude, latitude] with Null-Island [0,0] guardrails enforced.
- [ ] Parametric buffer produces real Turf geodesic polygon and filters intersecting parcels deterministically in < 15ms.
- [ ] Spatial selection updates active feature counts and highlights map geometries without canvas flickering.

### Attribute Table & Property CRM
- [ ] Selecting parcels on the map highlights corresponding rows in the cadastre attribute table and vice-versa.
- [ ] Property detail drawer renders verified CoCT statutory valuation and enables 1-click deal creation.
- [ ] Deal cards transition across stages with persistent state and valuation score visibility.

### Strategic Planning Capabilities
- [ ] Urban planning modules link directly with map viewport and spatial cadastre data.
- [ ] AI summaries differentiate verified municipal statutory facts from predictive model estimates.

### Quality & Performance Gates
- [ ] Production build (npm run build) and lint (npm run lint) pass with 0 errors.
- [ ] Zero unhandled promise rejections and zero broken network 4xx/5xx requests in browser console.
- [ ] Playwright verification validates end-to-end critical paths across desktop and mobile viewports.

## Follow-up — 2026-09-04T05:00:53Z

<USER_REQUEST>
CapeWise Urban Property Intelligence & GIS Platform — Autonomous product engineering team operating under the ARIS v4.1 & Graduated HITL Escalation Contract to audit, harden, expand, and continuously verify the Cape Town municipal GIS MVP.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. Autonomous Browser QA & Runtime Verification
Perform automated multi-viewport browser audits (desktop, tablet, mobile 390px) using Chrome DevTools MCP across primary routes (/app/map, /app/analytics, /app/compare, /app/deals, /admin-dashboard). Capture console logs, network payloads, performance metrics, and visual screenshots to detect regressions or unhandled errors.

### R2. GIS Invariants & Spatial Computation Hardening
Ensure strict compliance with EPSG spatial invariants (storage in EPSG:4326 WGS84 [lng, lat], viewport rendering in EPSG:3857, zero [0,0] null-island leaks). Verify statutory City of Cape Town property tax & utility rate calculations, zoning classifications, and cadastre vector tile caching.

### R3. Graduated HITL Governance & Anti-Permission Spam
Enforce the L0–L3 escalation model: L0 (autonomous execution for bug fixes, performance, UI/a11y improvements, test additions), L1 (inform/log for non-breaking architectural adjustments), L2 (confirm for major product direction or reversible scope expansions), and L3 (block for destructive operations or raw secret exposure). Never interrupt the user for routine engineering decisions.

### R4. MVP Gap Discovery & Proactive Continuous Improvement
Continuously assess the product beyond static checklists. Identify and implement missing MVP capabilities (e.g., advanced spatial parcel filtering, export/reporting workflows, offline resilience, and deep property dossier comparisons) supported by runtime evidence and architectural documentation.

## Acceptance Criteria

### Verification & Quality Gates
- [ ] Clean typecheck and linting (eslint & tsc --noEmit) with 0 errors
- [ ] 0 uncaught console errors and 0 unhandled promise rejections on all audited routes
- [ ] WCAG 2.2 AA accessibility compliance (≥95 Lighthouse accessibility score and 44x44px mobile touch targets)
- [ ] EPSG:4326 mathematical consistency across all Turf.js spatial queries and Firestore payloads
- [ ] Visual verification with screenshots captured and documented in artifacts/screenshots/
- [ ] Continuous decision logging in decision_log.md, qa_execution_log.md, and tasks.md
</USER_REQUEST>

## Follow-up — 2026-09-10T06:33:37Z

<USER_REQUEST>
Integrate a Sentinel-2 Earth Observation and environmental intelligence capability into CapeWise to provide parcel-level vegetation health (NDVI), urban heat resilience, and burn scar risk for properties across the Western Cape.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. Sentinel-2 STAC Earth Observation Provider
Implement a geospatial data provider querying public Cloud STAC APIs (Earth Search / AWS Sentinel-2 L2A) that discovers and retrieves recent multispectral scene metadata and reflectance assets for any queried bounding box or parcel buffer in the City of Cape Town and Western Cape.

### R2. Parcel Environmental Indices & Cloud-Cover Fallback
Compute parcel-level NDVI (Normalized Difference Vegetation Index) and canopy health ratings from Red and NIR band reflectance. When recent satellite scenes exceed 15% cloud cover, automatically fall back to the most recent clear acquisition within the past 90 days and tag the result with its acquisition date and appropriate data lifecycle status (RECENT / STALE / LIVE).

### R3. Property Dossier & Right Detail Drawer Integration
Expose the Earth Observation analysis through the backend context endpoints (/api/context/earth-observation or within the property dossier assembly) and render an interactive Earth Observation summary card inside RightDetailDrawer with statutory Copernicus/ESA/STAC attribution in DataAttributionModal.

### R4. Performance & Spatial Safety Invariants
Route all STAC queries through the centralized DataGovernor to enforce in-flight request coalescing, LRU caching, spatial grid snapping (0.01°), EPSG:4326 coordinate invariants, and Null-Island [0,0] rejection.

## Acceptance Criteria

### Automated Invariant & Provider Testing
- [ ] Automated test suite in scripts/test_earth_observation_provider.ts passes 100% with zero failures.
- [ ] Validates NDVI calculation mathematical accuracy across test scenarios (dense green canopy > 0.5, sparse urban 0.1–0.3, bare soil/water < 0).
- [ ] Strictly rejects Null-Island [0,0], NaN, and out-of-bounds coordinates with structured exceptions.
- [ ] Demonstrates in-flight request coalescing (multiple concurrent queries for the same spatial grid bucket trigger exactly one upstream STAC fetch).
- [ ] Demonstrates cloud cover fail-soft fallback to the nearest clear scene within 90 days.

### Code Quality & Build Verification
- [ ] npx tsc --noEmit exits with 0 errors.
- [ ] npx eslint --quiet "src/" exits with 0 errors.
- [ ] npm run build compiles both the Vite client bundle and the Express server cleanly.
- [ ] All source files contain the required FILE: documentation header per AGENTS.md §10.
</USER_REQUEST>

## Follow-up — 2026-09-10T08:15:30Z

<USER_REQUEST>
Implement an outbound Model Context Protocol (MCP) server for CapeWise (capewise-mcp) providing dual-transport (local stdio CLI and remote Express SSE) access to the platform's spatial intelligence, cadastre search, zoning bulk calculators, and environmental dossiers for external AI assistants.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. MCP Server Core Engine & Dependencies
Add `@modelcontextprotocol/sdk` to `package.json` and implement `src/mcp/capewiseMcpServer.ts` configuring a standard `McpServer` with structured tool definitions, input validation schemas (Zod), and error handling.

### R2. Comprehensive 6-Tool Spatial Intelligence Suite
Implement and register 6 MCP tools:
1. `search_parcels`: Search Erf number, street address, or suburb across Cape Town cadastre with <5ms indexing.
2. `get_property_dossier`: Full spatial context dossier (weather, NASA FIRMS fire WUI, USGS seismic, OSM transit, Sentinel-2 NDVI, CoCT municipal rates).
3. `compute_zoning_envelope`: 3D building envelope, permissible height, floor factor, GFA caps, coverage %, and setbacks.
4. `calculate_municipal_rates`: City of Cape Town statutory property rates, water, electricity, refuse, and statutory rebates.
5. `query_overpass_transit`: Standalone Overpass QL transit stop search near coordinates with 6000ms abort timeout.
6. `get_satellite_ndvi`: Standalone Sentinel-2 STAC NDVI and canopy health calculation with 90-day low-cloud fallback.

### R3. Dual-Transport Support (CLI Stdio & Express SSE)
- CLI Stdio Entry Point: Implement executable `bin/capewise-mcp.ts` connecting `capewiseMcpServer` to `StdioServerTransport` for direct desktop integration (Cursor, Claude Desktop, Antigravity).
- Remote SSE Transport: Mount `GET /api/mcp/sse` and `POST /api/mcp/messages` endpoints in `server.ts` using `SSEServerTransport` for remote agent access.

### R4. Performance & Spatial Safety Invariants
Strictly enforce EPSG:4326 coordinates, Null-Island `[0,0]` rejection, finite number verification, and DataGovernor caching/coalescing across all tool executions.

## Acceptance Criteria

### Automated MCP Invariant Testing
- [ ] Automated test suite in `scripts/test_capewise_mcp_server.ts` passes 100% with zero failures.
- [ ] Validates all 6 tools execute with valid inputs and return structured JSON-RPC text/content responses.
- [ ] Validates Erf 1029 (5 Retreat Rd, Cafda Village) lookup across `search_parcels`, `get_property_dossier`, and `compute_zoning_envelope`.
- [ ] Validates strict rejection of Null-Island `[0,0]`, `NaN`, and out-of-bounds coordinates with structured MCP errors.
- [ ] Validates StdioServerTransport and SSEServerTransport lifecycle.

### Code Quality & Build Verification
- [ ] `npx tsc --noEmit` exits with 0 errors.
- [ ] `npx eslint --quiet "src/" server.ts bin/` exits with 0 errors.
- [ ] `npm run build` compiles both the Vite client bundle and the Express server cleanly.
- [ ] All source files contain the required `FILE:` documentation header per `AGENTS.md §10`.
</USER_REQUEST>
## Follow-up — 2026-09-28T12:45:04Z

<USER_REQUEST>
Evolve CapeWise from a property/parcel portal into an authoritative South African Urban Property Intelligence & Geospatial Decision Platform by selectively adapting God's Eye View capabilities (automated open data discovery, unified geospatial provider abstraction, centralized data governor, spatial multi-layer reasoning, and temporal/environmental analysis) anchored on Cape Town / Western Cape municipal registries and MapLibre/Deck.gl.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. Property-Centric Spatial Context Assembler & Unified Evidence Dossier
Make any selected property (ERF/parcel) the central intelligence anchor. Concurrently query and compile surrounding land use, Development Management Scheme (DMS) zoning constraints, municipal valuation roll history, transport corridors (MyCiTi, Metrorail), environmental and flood risk overlays, and live Open-Meteo atmospheric telemetry into an auditable spatial context dossier with explicit provenance and confidence metrics.

### R2. Hybrid Data Intelligence & Federation Pipeline
Establish a server-side automated data discovery, registry, and provenance subsystem in Express/Firestore that connects to official Western Cape / City of Cape Town open data APIs (ArcGIS Hub, CKAN, FeatureServer). Normalize metadata, monitor upstream endpoint health and schema changes, and stream validated spatial layers to the MapLibre frontend via DataGovernor and secure proxy endpoints.

### R3. Hybrid DAG Spatial Intelligence & Execution Engine
Extend the existing CapeWise agent core (`src/agent-core`) with a dual-mode hybrid planner (`gemini-3-flash-preview` DAG formulation with deterministic fallback). Partition spatial operations: lightweight spatial buffers and geometry filters execute client-side via Turf.js, while heavy cadastre spatial joins, zoning envelope massing, and multi-criteria land-use intersections run on the Express backend. Every assertion must be strictly grounded with an evidence chain linking directly to validated geometry IDs and dataset provenance records without generative hallucinations.

### R4. Contextual UI/UX Integration in RightDetailDrawer & Command Bar
Integrate the multi-layer intelligence dossier directly into the existing `RightDetailDrawer` as a unified property intelligence view showing live telemetry, zoning massing, risk overlays, and provenance badges. Complement this with a floating Spatial Command Bar that supports geocoding, natural-language spatial queries, and layer discovery, triggering the AI execution drawer during multi-step DAG reasoning.

### R5. Zoom-Gated Performance, LRU Tile Caching & Security Guardrails
Enforce strict zoom-gated rendering for dense vector layers (restricting full parcel and zoning geometries to zoom 14+), bounding-box query caps, and client-side LRU tile caching via `DataGovernor` and `tileCacheService`. Maintain strict dual-scope tenant isolation: public open data layers are globally cached and accessible across tenants, while custom user connectors, site assemblies, annotations, and deal notes remain isolated in Firestore. Zero secrets or API keys are exposed to the browser bundle.

## Verification Resources

- Automated Test Suites:
  - `tsx scripts/test_spatial_context_providers.ts` (verifies provider registry, grid snapping, fail-soft stale serving, null-island defense, and property dossier assembly)
  - `tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts` (verifies server auth guards, tenant isolation, and secret leakage prevention)
  - `npm run lint` (`eslint src/ && tsc --noEmit`)
- Reference Architectures & Invariant Specifications:
  - `docs/architecture/capewise-gev-integration.md`
  - `docs/architecture/gods-eye-view-capability-matrix.md`
  - `docs/architecture/spatial-intelligence-architecture.md`
  - `docs/architecture/provenance-model.md`
  - `docs/architecture/capewise-gods-eye-view-evolution.md`

## Acceptance Criteria

### A1. Property-Centric Dossier Assembly & Provenance
- [ ] Selecting any Cape Town parcel (ERF) queries zoning (DMS), valuation roll history, transport proximity (MyCiTi/rail), environmental risk, and Open-Meteo weather concurrently.
- [ ] Dossier includes complete provenance badges (publisher, retrieval timestamp, license, confidence score, advisory disclaimer).
- [ ] Stale or offline provider states fail-soft gracefully without breaking the map viewport or crashing the dossier.

### A2. Automated Open Data Discovery & Federation
- [ ] Server endpoint `/api/spatial/catalog` indexes active Western Cape and City of Cape Town open data sources.
- [ ] Automated health checks detect offline or degraded upstream endpoints and flag them in the catalog.
- [ ] DataGovernor coalesces concurrent identical requests and normalizes spatial coordinates into standard EPSG:4326 grids, rejecting Null-Island [0,0] and NaN inputs.

### A3. Hybrid DAG Spatial Intelligence
- [ ] Natural language spatial queries are parsed by Gemini into a validated execution DAG with typed tools.
- [ ] Client executes fast spatial buffering and geometry filters via Turf.js; heavy spatial joins and zoning envelopes execute on the Express backend.
- [ ] Every assertion links directly to verified geometry IDs and dataset provenance records without generative hallucinations.

### A4. Performance & Tenant Guardrails
- [ ] Full parcel and zoning geometries render only at zoom 14+, with bounding-box caps preventing client-side memory exhaustion.
- [ ] Tenant-specific bookmarks, deals, and annotations remain strictly isolated in Firestore and are inaccessible across tenants.
- [ ] Zero API keys or secrets are exposed to the client bundle.
- [ ] All verification test suites and TypeScript checks pass with 0 errors.
</USER_REQUEST>
