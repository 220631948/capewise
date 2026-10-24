<!--
 * ============================================================
 * FILE: docs/architecture/spatial-intelligence-architecture.md
 * PURPOSE:
 *   Master architectural blueprint for the CapeWise Spatial Intelligence
 *   Platform. Defines the 5-layer system hierarchy, orchestrator, multi-engine
 *   spatial compute, data fabric, and evidence-grounded reasoning engine.
 *
 * RESPONSIBILITIES:
 *   - Document high-level system boundaries between client, gateway, and engines
 *   - Specify coordinate invariants (EPSG:4326 API, EPSG:3857 render)
 *   - Detail the Dual-Mode Hybrid Planner (Deterministic + Gemini 3 Flash Preview)
 *   - Detail the Unified Intelligence Rail interaction model on MapLibre GL
 *
 * ARCHITECTURE ROLE:
 *   Authoritative system architecture guide for developers, subagents,
 *   and platform maintainers.
 *
 * KEY ELEMENTS:
 *   - 5-layer decoupled fabric (Viewport, Gateway, Agent Core, Compute, Data)
 *   - EPSG:4326 / EPSG:3857 spatial invariant guarantees
 *   - Azure App Service Express host topology (server.ts -> dist/server.cjs)
 *   - Server-Sent Events (SSE) streaming execution protocol
 *
 * DEPENDENCIES:
 *   - AGENTS.md, GEMINI.md, src/agent-core/types.ts, server.ts
 *
 * DATA FLOW:
 *   Input: Natural-language spatial prompts from Map Viewport
 *   Output: Verified EvidenceItems, MapLibre vector overlays, attested dossiers
 *
 * CHANGE NOTES:
 * LAST-VERIFIED: 2026-10-16 (current-state and source-boundary review)
 *   - 2026-09-07: Initial master blueprint incorporating D1-D19 decisions.
 *
 * AI AGENT NOTES:
 *   - Never hardcode statutory municipal tax rates (use coctFY2025()).
 *   - Never mock satellite NDVI or terrain elevations (Zero-Mock policy).
 * ============================================================
-->

# CapeWise Spatial Intelligence Architecture

> **Current-state boundary (2026-10-16):** This page combines design intent with reported components; it is not a deployment inventory. Current source does not verify CARTO/H3/published workflows, Firestore as the system of record, or durable attested-dossier storage. The audit records an unresolved Firestore/PostgreSQL authority split and an optional database-backed dossier store with an in-process fallback. See [CURRENT_STATE_AUDIT.md](../audits/CURRENT_STATE_AUDIT.md) and [IMPLEMENTATION_VERIFICATION_MATRIX.md](../audits/IMPLEMENTATION_VERIFICATION_MATRIX.md).

## 1. System Vision & Purpose
CapeWise is an enterprise Urban Property Intelligence and Geospatial AI workbench focused on the City of Cape Town (CoCT), South Africa. It integrates statutory municipal valuation rolls, real-time spatial buffer computation, statutory zoning registries, open-data feeds (OSM, Overpass, ODC), satellite Earth Observation (STAC/COG, GEE), and composable MCP tools.

## 2. The 5-Layer Decoupled Spatial Fabric
1. **Client Interaction Layer (React 19 + MapLibre GL)**:
   - Unified Intelligence Rail (`UnifiedIntelligenceRail.tsx`): conversational interface, step trace, evidence badges, one-click promotion to Analysis Objects.
   - Map Viewport: dynamic layers, 44px dark/light theme toggle, EPSG:3857 render.
2. **Security & Egress Gateway (Azure App Service / Express 5)**:
   - Live host: `https://capewise-fd-dev-api.azurewebsites.net/`.
   - Security: Firebase Auth ID tokens, custom claims (`super_admin`, `tenant_admin`, `standard_user`), SSRF-hardened `/api/proxy` allowlist.
   - Endpoints: `POST /api/agent/run`, `POST /api/agent/stream` (SSE), `/api/mcp/sse`.
3. **Agent Intelligence Core (`src/agent-core`)**:
   - Dual-Mode Planner: Sub-5ms deterministic slot parser + `gemini-3-flash-preview` JSON DAG fallback.
   - Bounded Execution Loop (`loop.ts`): MAX_STEPS = 8 (Plan -> Execute -> Observe -> Reflect).
   - Tool Registry (`registry.ts`): standardized `CapeWiseTool` definitions.
   - Budget Governor: Pre-execution cost estimator in integer ZAR cents.
4. **Governed Multi-Engine Spatial Compute**:
   - Turf.js: In-memory client/server vector geometry (buffers, intersections, points-in-polygons).
   - PostgreSQL / PostGIS: Relational cadastre, spatial joins, GiST indexes (`postgres-planning-schema.sql`).
   - CARTO Cloud: Delegated spatial SQL, H3 hex indexing, quadbin clustering, published workflows via MCP.
   - STAC / COG Engine: Range-request raster sampling of Sentinel-2 10m bands for NDVI and false-color composites.
5. **Data Fabric & Durable Ledger**:
   - Upstream Open Data: CoCT ArcGIS REST FeatureServers, OSM Overpass, Nominatim, STAC.
   - Storage of Record: Google Cloud Firestore (`capewise-fd-dev`) for tenancy, preferences, and Analysis Objects.
   - Binary & Cadastre Storage: Azure Blob Storage (`capewisefddev`) for static master cadastre PMTiles and attested dossiers.

## 3. Spatial Reference Invariants
- **Primary Interchange & Storage (EPSG:4326)**: Standard WGS84 `[longitude, latitude]`. Null-Island `[0,0]` guardrails enforced.
- **Visual Viewport Render (EPSG:3857)**: Spherical Mercator for MapLibre GL JS canvas.
- **Metric Distance Calculations**: Geodesic Turf calculations or local UTM Zone 34S (`EPSG:32734`).
