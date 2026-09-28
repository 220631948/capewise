# CapeWise × God's Eye View: Strategic Evaluation, Capability Transfer & Architecture Roadmap

> **Author:** Antigravity (Principal Engineer, GIS Systems Architect & AI Systems Designer)  
> **Date:** September 2026  
> **Status:** APPROVED & ARCHITECTURALLY FROZEN  
> **Mission:** Evolve CapeWise from a property/parcel portal into an authoritative South African Urban Property Intelligence & Geospatial Decision Platform by selectively adapting God's Eye View capabilities.

---

## 1. CapeWise Current State

CapeWise is an enterprise-grade, multi-tenant Urban Property Intelligence and GIS platform tailored to the City of Cape Town and the Western Cape.

### Technical & Architectural Baseline
- **Frontend Core:** React 19, TypeScript, Vite 6, React Router 7, Tailwind CSS v4, Radix UI, Framer Motion/Motion, Zustand.
- **Mapping & GIS Engine:** MapLibre GL 5, React Map GL, deck.gl 9, `@vis.gl/react-google-maps` (Street View & Places integration), Turf.js 7 (client-side spatial operations), `supercluster` (clustering), `geojson-vt` (local vector tiling), `vt-pbf`.
- **Backend Services:** Node.js 22+, Express 5 (`server.ts`), Firebase Authentication, Cloud Firestore (tenant-isolated data store), Cloud Storage, Firebase Cloud Functions v2, Cloud SQL PostgreSQL via Drizzle ORM.
- **AI Systems:** Gemini Developer API (`@google/genai`), dual-AI client path (`src/lib/firebaseAi.ts` on-device/cloud fallback, `server.ts` proxy), `src/agent-core/planner/hybridPlanner.ts` (Decision D17: Dual-Mode Hybrid Planner using `gemini-3-flash-preview` for DAG formulation).

### Implemented Capability Inventory
- **EXISTS:**
  - MapLibre GL interactive 2D map with custom vector layers, ERF selection, and cadastre data table (`CadastreDataTableModal.tsx`).
  - Unified Geospatial Provider Registry (`src/services/geospatialProviders/GeospatialProviderRegistry.ts`) with adapters for CCT Open Data, Western Cape Government, Open-Meteo, FIRMS, USGS, STAC Sentinel, Earth Engine, and OpenGeoJSON.
  - Centralized `DataGovernor` (`src/services/DataGovernor.ts`) enforcing request coalescing, in-flight deduplication, spatial grid snapping (`roundCoordinateGrid`), fail-soft serving of stale data, and true LRU eviction.
  - Holistic Property Context Assembler (`src/services/PropertySpatialContextService.ts`) querying multi-layer attributes (rates rebate, fire hazard, seismic risk, municipal valuation) for selected parcels.
  - Agent Core with 14 spatial tools (`src/agent-core/tools/`) including `spatialBuffer`, `spatialIntersection`, `arcGisQuery`, `cctFeatureTools`, `envAirQuality`, and `stacSentinelNdvi`.
  - Express Server-Side Proxy (`server.ts` `/api/proxy`, `/api/spatial-analyze`, `/api/gemini`) with domain allowlist, rate limiting, and secret protection.
- **PARTIAL:**
  - Automated open data discovery is manual/catalog-seeded; lacks scheduled server-side polling for schema drift or upstream endpoint degradation.
  - Hybrid DAG Execution Engine is implemented in TypeScript but lacks dynamic runtime tool registration from external open data catalogs.
  - Spatial Dossier in `RightDetailDrawer.tsx` is fragmented across multiple tabs rather than a single unified "God's Eye Dossier".
- **MISSING / TO BE TRANSFERRED:**
  - Automated background discovery and catalog health monitor (`/api/spatial/catalog/health`).
  - Multi-layer spatial joins executed on server backend with full provenance badges.
  - Unified Spatial Command Bar combining geocoding, layer discovery, and natural-language spatial queries.

---

## 2. God's Eye View Capability Matrix

Cross-evaluation between CapeWise and God's Eye View (GEV):

| GEV Capability | GEV Implementation | CapeWise Equivalent | Strategic Decision | Technical Justification |
| :--- | :--- | :--- | :--- | :--- |
| **Server-Side API Proxy** | Vite dev-server proxy / Express with SSRF block & DNS pin | Express `/api/proxy` in `server.ts` | **REUSE** | Essential zero-credential client invariant. |
| **Data & Render Governor** | `renderGovernor.js` holding Cesium frames ad-hoc | `src/services/DataGovernor.ts` | **REIMPLEMENT** | Standardized request coalescing, grid snapping, fail-soft stale cache. |
| **Unified Provider Interface** | Ad-hoc ES modules in `src/data/*` | `GeospatialProviderRegistry.ts` | **REIMPLEMENT** | Formal TypeScript contract: fetch, normalize, validate, health, attribution. |
| **Open-Meteo Weather** | CC BY 4.0 REST, 0.1° grid cells | `OpenMeteoWeatherProvider.ts` | **ADAPT** | Live wind, rain, and temperature for Cape Town storm/fire risk. |
| **NASA FIRMS Fire Hotspots** | MODIS/VIIRS thermal anomalies | `FirmsFireProvider.ts` | **ADAPT** | Crucial for Table Mountain / fynbos wildfire tracking. |
| **Overpass OSM Transport** | Multi-mirror transit queries | `OsmTransportProvider.ts` | **ADAPT** | Transit stop coverage and road geometry context. |
| **USGS / CGS Seismic Events** | Global earthquake feed | `UsgsSeismicProvider.ts` | **ADAPT** | Ground stability context for Milnerton fault line. |
| **Keyless Satellite Basemap** | Esri World Imagery fallback | MapLibre raster source | **INSPIRE / ADAPT** | Free high-res aerial imagery with mandatory Esri attribution. |
| **Cesium 3D Globe Core** | Full Cesium ion 3D globe | MapLibre 2D + selective 3D | **REJECT** | Clashes with MapLibre vector tile performance & mobile speed. |
| **Visual Shader Modes** | NVG, FLIR, CRT, Noir, Anime | None | **REJECT** | Video-game aesthetics; counterproductive for statutory planning. |
| **Military HUD Overlay** | Cockpit tactical frame | None | **REJECT** | Distracting and off-mission for commercial property analysts. |
| **Voice / OpenAI Realtime** | Realtime WebRTC audio | Gemini 3 Flash text/DAG | **REJECT** | Excessive cost and ungrounded spatial hallucination risk. |

---

## 3. Capability Transfer Analysis

### Why CapeWise Remains CapeWise
CapeWise is fundamentally an Urban Property Intelligence tool whose core decision chain is:
$$\text{PROPERTY} \longrightarrow \text{PARCEL} \longrightarrow \text{ZONING} \longrightarrow \text{PLANNING} \longrightarrow \text{ENVIRONMENT} \longrightarrow \text{EVIDENCE} \longrightarrow \text{DECISION}$$

Transferring GEV features is strictly governed by whether a capability strengthens this chain:
1. **Automated Data Discovery:** Ingesting new City of Cape Town and Western Cape datasets automatically ensures valuations and planning bylaws never become obsolete.
2. **Provenance & Attributable Evidence:** Analysts cannot use unverified AI claims in municipal appeals or investment feasibility studies. Every transferred layer must answer WHAT, WHERE FROM, WHEN, and UNDER WHAT LICENSE.
3. **Fail-Soft Reliability:** An upstream outage in Open-Meteo or CCT Open Data must never crash the CapeWise map. `DataGovernor` ensures degraded states are gracefully messaged to the user.

---

## 4. South African Data Opportunity Map

| Source Provider | Upstream Technology | Available Datasets | CapeWise Operational Value |
| :--- | :--- | :--- | :--- |
| **City of Cape Town Open Data Portal** | ArcGIS REST FeatureServer & CKAN | Cadastre (ERFs), Zoning (DMS), Valuation Roll (GV2018/2022/2025), MyCiTi routes/stops, Sub-councils, Wards | Primary statutory baseline for parcels, zoning envelopes, and municipal rates. |
| **Western Cape Government (WCG)** | ArcGIS Hub / GeoNode | Provincial health facilities, schools, public works, municipal boundaries, rural land use | Regional accessibility and socio-economic catchment analysis outside CoCT metro. |
| **SANBI (Biodiversity Institute)** | OGC WMS / WFS / REST | Critical Biodiversity Areas (CBA), wetlands, protected coastal conservation corridors | Environmental zoning constraints; environmental impact trigger detection. |
| **South African Weather Service (SAWS)** | REST API / GeoJSON | Severe weather warnings, lightning density | Real-time weather hazard awareness. |
| **Open-Meteo** | Keyless REST (CC BY 4.0) | Hourly precipitation, temperature, wind gusts, soil moisture | Localized microclimate and flood risk modeling. |
| **NASA FIRMS** | REST API (Keyed) | Active fire hotspots (VIIRS/MODIS 375m) | Urban-wildland interface fire tracking around Table Mountain and Cape Peninsula. |
| **Council for Geoscience (CGS)** | Open Data / USGS mirror | Seismic faults (Milnerton fault), historical tremors | Structural risk and ground stability analysis. |

---

## 5. Architecture Impact Analysis

```mermaid
flowchart TD
    subgraph Upstream["South African & Global Data Sources"]
        CCT[City of Cape Town ArcGIS Hub]
        WCG[Western Cape Gov Portal]
        SANBI[SANBI Biodiversity OGC]
        OM[Open-Meteo Weather API]
        FIRMS[NASA FIRMS Thermal API]
    end

    subgraph Backend["Express Server (server.ts)"]
        Discovery["Data Discovery & Catalog Worker"]
        Proxy["/api/proxy (SSRF & Cache Guard)"]
        SpatialAPI["/api/spatial/* (Heavy Joins & Joins)"]
        GeminiProxy["/api/gemini (DAG Planner)"]
    end

    subgraph Persistence["Storage & Database"]
        FirestoreCatalog[("Firestore: open_data_catalog")]
        TenantData[("Firestore: /tenants/{tenantId}/*")]
    end

    subgraph Client["CapeWise Frontend (MapLibre + React 19)"]
        DG["DataGovernor (Coalesce & Snap)"]
        Registry["GeospatialProviderRegistry"]
        AgentCore["Agent Core (Hybrid DAG Loop)"]
        Map["MapLibre GL / Deck.gl Canvas"]
        Dossier["RightDetailDrawer (Property Dossier)"]
        CommandBar["Spatial Command Bar"]
    end

    CCT & WCG & SANBI & OM & FIRMS --> Discovery & Proxy
    Discovery --> FirestoreCatalog
    Proxy --> DG
    DG --> Registry
    Registry --> Map & Dossier
    CommandBar --> AgentCore
    AgentCore --> GeminiProxy
    AgentCore --> SpatialAPI
    SpatialAPI --> DG
    TenantData -.->|Strict RBAC| Dossier
```

### Invariants Maintained
1. **Zero Secret Exposure:** All upstream tokens (NASA FIRMS, Gemini, Cloud SQL) remain strictly on the backend.
2. **EPSG:4326 Coordinate Invariant:** All geometries normalized to WGS84 before reaching the client; Null-Island `[0,0]` and `NaN` coordinates rejected with typed errors.
3. **Dual-Scope Tenancy:** Public open data is shared and globally cached; user projects, bookmarks, deals, and annotations remain strictly isolated behind Firestore rules.

---

## 6. Feature Opportunity Catalogue

### Feature 1: The God's Eye Property Dossier
- **Problem:** Currently, zoning, rates, flood risk, and transport context are scattered across multiple UI tabs.
- **Solution:** A unified, comprehensive property intelligence card inside `RightDetailDrawer` that loads concurrently when an ERF is selected.
- **Value:** Reduces evaluation time from 15 minutes across disparate portals to 3 seconds.

### Feature 2: Automated Open Data Discovery Hub
- **Problem:** When the City of Cape Town updates municipal valuation layers or bus routes, developers must manually find and update API endpoints.
- **Solution:** A backend catalog crawler that discovers, verifies, and indexes official ArcGIS FeatureServer layers with schema validation and health checks.

### Feature 3: Natural Language Spatial Query Engine (Hybrid DAG)
- **Problem:** Analysts cannot easily ask complex multi-layer questions without writing custom GIS queries.
- **Solution:** Gemini 3 Flash emits a validated JSON DAG that runs client-side buffers (Turf.js) and server-side spatial joins, returning verified GeoJSON features directly to the map scratchpad.

---

## 7. Data Ingestion & Governance Strategy

1. **Protocol Normalization:** Connectors support ArcGIS REST FeatureServer, CKAN datastore, OGC API Features, and standard GeoJSON endpoints.
2. **Request Coalescing:** Identical requests within 500ms are coalesced into a single outbound fetch.
3. **Fail-Soft Degradation:** If an upstream API returns 503 or 429, `DataGovernor` serves the cached stale payload with a visible "STALE" indicator rather than failing.
4. **Spatial Snapping:** All point queries snap to a 0.01° grid (~1km) for weather and regional telemetry, maximizing cache hit ratios across adjacent parcels.

---

## 8. AI & Spatial Intelligence Strategy

- **Dual-Mode Hybrid Planner (Decision D17):**
  - Prompt parsed by `gemini-3-flash-preview` into a strict JSON execution DAG.
  - Deterministic validator (`dagValidator.ts`) checks for cyclic dependencies and unknown tool signatures.
  - Fallback engine engages automatically if the LLM produces malformed JSON or rate limits occur.
- **Strict Evidence Chain:**
  - AI responses MUST NOT state unverified spatial facts.
  - Every claim in the generated commentary must reference an exact property attribute, geometry ID, or calculated metric from the execution scratchpad.

---

## 9. UX Evolution & Interface Architecture

- **Unified RightDetailDrawer:** Hosts the Property Dossier with sections for:
  - Property & Cadastre Attributes (ERF, Suburb, Extent)
  - Municipal Rates & Valuations (GV2018/2022/2025 comparison, statutory rebate calculation)
  - Zoning & Statutory Scheme (DMS zoning code, allowable FAR, setbacks, building height)
  - Environmental & Hazard Overlays (Flood catchment, seismic fault proximity, active fires)
  - Live Atmospheric Telemetry (Open-Meteo temperature, wind, rain)
  - Source Provenance Badges (Publisher, License, Freshness, Advisory Disclaimer)
- **Floating Spatial Command Bar:** Positioned at the top of the map viewport, allowing seamless transition between text search, natural-language spatial queries, and layer discovery.

---

## 10. Performance Considerations & Budgets

- **Zoom Thresholds:**
  - Zoom < 10: Suburb/ward boundaries and regional aggregates only.
  - Zoom 10–13: Clustered amenities and transport corridors via `supercluster`.
  - Zoom 14+: Full parcel boundaries and detailed building footprints rendered via `geojson-vt`.
- **Bounding Box Capping:** Outbound spatial queries enforce a hard limit of 2,000 features per viewport query.
- **Frame Budget:** 60fps rendering maintained on MapLibre canvas; expensive operations offloaded to Web Workers or backend Express routes.

---

## 11. Security, Privacy & RBAC Impact

- **Tenant Isolation:** Tenant documents in Firestore under `/tenants/{tenantId}` are protected by existing `firestore.rules`.
- **API Guardrails:** All backend endpoints enforce session authentication via `authGuard.ts`, blocking unauthorized cross-tenant requests.
- **PII Scrubbing:** Parcel owner names, identity numbers, and private phone records are scrubbed via `geminiService.scrubParcelData` before payloads touch any AI model or public view.

---

## 12. Test & Verification Strategy

- **Automated Test Matrix:**
  1. `tsx scripts/test_spatial_context_providers.ts`: Verifies all 9 geospatial providers, grid snapping, stale fail-soft, and dossier assembly.
  2. `tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts`: Verifies authentication guards and tenant isolation.
  3. `npm run lint` (`eslint src/ && tsc --noEmit`): Guarantees zero TypeScript type errors or lint warnings.
  4. Real geometry edge-case testing: Verify null geometries, multi-polygons, self-intersecting boundaries, and out-of-bounds coordinates.

---

## 13. Implementation Roadmap

```mermaid
gantt
    title CapeWise × God's Eye View Implementation Roadmap
    dateFormat  YYYY-MM-DD
    section Phase 1: Foundation & Governance
    DataGovernor & Registry Hardening       :done, p1_1, 2026-09-20, 2026-09-24
    Spatial Context Tests & Null-Island     :done, p1_2, 2026-09-25, 2026-09-27
    section Phase 2: Open Data & Discovery
    Server-side Catalog API & Healthchecks  :active, p2_1, 2026-09-28, 2026-10-02
    CCT / WCG Automated Connectors          :p2_2, 2026-10-03, 2026-10-07
    section Phase 3: Spatial Intelligence
    Hybrid DAG Execution Partitioning       :p3_1, 2026-10-08, 2026-10-12
    Property Dossier UI in RightDrawer      :p3_2, 2026-10-13, 2026-10-17
    section Phase 4: Verification & Release
    End-to-End Regression & A11y Suite      :p4_1, 2026-10-18, 2026-10-21
    Security Scan & Production Deployment   :p4_2, 2026-10-22, 2026-10-25
```

---

## 14. Experiment Backlog

1. **Exp-1: MapLibre Client-Side Terrain Shading:** Test AWS Terrain-RGB raster DEM tiles for 3D slope and viewshed analysis around Devil's Peak and Camps Bay.
2. **Exp-2: FlatGeobuf / PMTiles Streaming:** Benchmark streaming high-density parcel layers as PMTiles compared to GeoJSON-VT.
3. **Exp-3: Local Gemini Nano Spatial Synthesis:** Test on-device Chrome built-in AI for zero-latency walkability commentary on supported devices.

---

## 15. Open Questions & Assumptions

- *Upstream CCT Portal Uptime:* CCT ArcGIS REST servers occasionally rate-limit or experience maintenance during weekend batch jobs. *Assumption:* Stale cache fallback provides 100% user-facing continuity.
- *Section 33 Planning Departures:* Municipal bylaws require formal application fees; AI estimates must explicitly retain their "Advisory Only" status.

---

## 16. Risks & Mitigation Matrix

| Risk | Severity | Mitigation Strategy |
| :--- | :--- | :--- |
| **Upstream API Rate Limiting (CCT/Open-Meteo)** | Medium | `DataGovernor` request coalescing, spatial grid snapping, and LRU memory caching. |
| **Browser Out-of-Memory on Mobile** | High | Zoom-gated rendering (zoom 14+ for cadastre) and 2,000-feature bounding box query limits. |
| **Generative Hallucination of Zoning Rules** | Critical | Strict DAG execution loop with deterministic validators and evidence badges linking to verified scheme bylaws. |
| **Tenant Data Leakage** | Critical | Dual-scope architecture keeping tenant projects strictly inside Firestore security rules. |

---

## 17. Recommended First Implementation Wave (Wave 1)

**Target Scope:** The Property-Centric Spatial Context Assembler & Data Discovery Hub.

**Core Deliverables:**
1. **Server-Side Open Data Catalog & Healthcheck (`/api/spatial/catalog`):** Expose active Western Cape and City of Cape Town open data endpoints with automated uptime tracking.
2. **Unified Property Dossier Component in `RightDetailDrawer.tsx`:** Integrate zoning DMS, municipal valuation history, transport proximity, and Open-Meteo weather into a cohesive, evidence-backed dossier.
3. **Hybrid DAG Spatial Tool Integration:** Connect `gemini-3-flash-preview` DAG planner to real spatial tools (`spatialBuffer`, `cctFeatureTools`, `envAirQuality`, `envSolar`) with strict evidence grounding.
4. **Verification Assurance:** Execute and ensure 100% pass rate on `scripts/test_spatial_context_providers.ts`, `scripts/auth-guard.test.ts`, and `npm run lint`.
