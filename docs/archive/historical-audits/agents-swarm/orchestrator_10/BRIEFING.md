<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_10/BRIEFING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Orchestrator 10 Briefing — CapeWise Outbound Model Context Protocol (MCP) Server

## Project Overview
Implement an outbound Model Context Protocol (MCP) server for CapeWise (`capewise-mcp`) providing dual-transport (local stdio CLI and remote Express SSE) access to the platform's spatial intelligence, cadastre search, zoning bulk calculators, and environmental dossiers for external AI assistants (Cursor, Claude Desktop, Antigravity, custom agents).

Working Directory: `/home/mr/Desktop/firebase-project`
Integrity Mode: `development`

---

## Architectural Context & Decisions
- **Decision D19 (AGENTS.md §13):** Outbound MCP Server (`capewise-mcp`) exposed via Dual-Transport: remote SSE/HTTP on Express (`GET /api/mcp/sse`, `POST /api/mcp/messages`) and local stdio CLI (`bin/capewise-mcp.ts`) for desktop AI tools.
- **EPSG Spatial Invariants (AGENTS.md §2):** WGS84 EPSG:4326 (`[longitude, latitude]`) input/output standard. Mandatory Null-Island `[0,0]` guardrails, finite number checks, latitude `[-90, 90]` and longitude `[-180, 180]` boundary verification.
- **CoCT Statutory Rate Calculations (AGENTS.md §5):** City of Cape Town sliding-tier valuation bands via `coctFY2025()` canonical entry point.
- **DMS 2015 Zoning Calculations:** 3D building envelope, permissible height, floor factor, GFA caps, coverage %, setbacks via `ZoningEnvelopeMassingService.ts`.
- **Environmental Intelligence (Sentinel-2 STAC):** Parcel NDVI, canopy health rating, 90-day cloud cover fallback via `Sentinel2StacProvider.ts` and `DataGovernor.ts`.
- **Mandatory File Documentation Headers (AGENTS.md §10):** Every created and edited source file MUST carry the full `FILE:` documentation header block.

---

## Detailed Requirements Breakdown

### R1. MCP Server Core Engine & Dependencies
- Add `@modelcontextprotocol/sdk` (and `zod`) to `package.json`.
- Implement `src/mcp/capewiseMcpServer.ts`:
  - Instantiates `McpServer` with server metadata (`name: "capewise-mcp"`, `version: "1.0.0"`).
  - Registers tools with explicit Zod parameter schemas and descriptions.
  - Formats responses into structured MCP content blocks (`type: 'text'`, JSON text content).
  - Implements robust error handling returning structured error text responses or throwing McpError when appropriate.

### R2. Comprehensive 6-Tool Spatial Intelligence Suite
Implement and register the following 6 MCP tools:
1. `search_parcels`:
   - Search Erf number, street address, or suburb across Cape Town cadastre with <5ms indexing.
   - Leverages cadastre search index / cached parcel store (e.g. `SpatialComputationService` / `arcGisQuery` / parcel stores).
   - Parameters: `query: string`, `limit?: number`.
2. `get_property_dossier`:
   - Full spatial context dossier (weather, NASA FIRMS fire WUI, USGS seismic, OSM transit, Sentinel-2 NDVI, CoCT municipal rates).
   - Parameters: `erfNumber?: string`, `address?: string`, `coordinates?: [number, number]` (EPSG:4326 `[lon, lat]`).
3. `compute_zoning_envelope`:
   - 3D building envelope, permissible height, floor factor, GFA caps, coverage %, and setbacks.
   - Parameters: `zoningCode: string`, `parcelAreaM2: number`, `coordinates?: [number, number]`.
4. `calculate_municipal_rates`:
   - City of Cape Town statutory property rates, water, electricity, refuse, and statutory rebates.
   - Parameters: `marketValueZar: number`, `zoningCode?: string`, `propertyType?: 'residential' | 'commercial'`, `pensionerRebate?: boolean`.
5. `query_overpass_transit`:
   - Standalone Overpass QL transit stop search near coordinates with 6000ms abort timeout.
   - Parameters: `longitude: number`, `latitude: number`, `radiusMeters?: number` (default 500m, max 2000m).
6. `get_satellite_ndvi`:
   - Standalone Sentinel-2 STAC NDVI and canopy health calculation with 90-day low-cloud fallback.
   - Parameters: `longitude: number`, `latitude: number`, `maxCloudCover?: number`.

### R3. Dual-Transport Support (CLI Stdio & Express SSE)
- **CLI Stdio Entry Point:**
  - Implement executable `bin/capewise-mcp.ts` (with shebang `#!/usr/bin/env node`).
  - Connects `capewiseMcpServer` to `StdioServerTransport`.
  - Ensures clean stdout/stderr separation (no stray logs on stdout that corrupt JSON-RPC framing).
- **Remote SSE Transport:**
  - Mount `GET /api/mcp/sse` and `POST /api/mcp/messages` endpoints in `server.ts` using `SSEServerTransport`.
  - Supports multiple concurrent SSE sessions, proper session routing, and connection teardown.

### R4. Performance & Spatial Safety Invariants
- Strictly enforce EPSG:4326 `[longitude, latitude]`.
- Null-Island `[0,0]` rejection with structured errors.
- Finite number verification (`!isNaN()`, `isFinite()`).
- DataGovernor caching and coalescing across tool executions.

---

## Acceptance Criteria
- Automated test suite in `scripts/test_capewise_mcp_server.ts` passes 100% with zero failures.
- Validates all 6 tools execute with valid inputs and return structured JSON-RPC text/content responses.
- Validates Erf 1029 (5 Retreat Rd, Cafda Village) lookup across `search_parcels`, `get_property_dossier`, and `compute_zoning_envelope`.
- Validates strict rejection of Null-Island `[0,0]`, `NaN`, and out-of-bounds coordinates with structured MCP errors.
- Validates StdioServerTransport and SSEServerTransport lifecycle.
- `npx tsc --noEmit` exits with 0 errors.
- `npx eslint --quiet "src/" server.ts bin/` exits with 0 errors.
- `npm run build` compiles both the Vite client bundle and the Express server cleanly.
- All source files contain the required `FILE:` documentation header per `AGENTS.md §10`.
