<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_10/plan.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Orchestrator 10 Implementation Plan — CapeWise Outbound MCP Server

## Architecture & Work Breakdown

### Phase 1: Environment & Dependency Baseline
- Inspect existing codebase services: `Sentinel2StacProvider.ts`, `ZoningEnvelopeMassingService.ts`, `SpatialComputationService.ts`, `arcGisQuery.ts`, `overpassQuery.ts` (or OSM agent tools), `DataGovernor.ts`, `server.ts`.
- Install `@modelcontextprotocol/sdk` and `zod` via `npm install`.
- Verify TypeScript types, ESM/CJS compatibility, and server build requirements.

### Phase 2: Core MCP Server Engine (`src/mcp/capewiseMcpServer.ts`)
- Implement `createCapewiseMcpServer()` factory function that initializes `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`.
- Codify error handling, JSON serialization, and spatial invariant validation helpers (`assertValidCoordinates`, `assertFiniteNumber`, `createMcpErrorResponse`).
- Provide clean tool registration architecture.

### Phase 3: Spatial Intelligence 6-Tool Suite
Implement and test the 6 MCP tools:
1. `search_parcels`: Fast cadastre search by Erf / address / suburb. Includes Erf 1029 (5 Retreat Rd, Cafda Village) indexing.
2. `get_property_dossier`: Full spatial context dossier aggregating weather, NASA FIRMS fire WUI, USGS seismic, OSM transit, Sentinel-2 NDVI, and CoCT municipal rates.
3. `compute_zoning_envelope`: DMS 2015 bulk rights, height, floor factor, GFA, coverage, setbacks via `ZoningEnvelopeMassingService`.
4. `calculate_municipal_rates`: Statutory City of Cape Town property tax & utility calculations using `coctFY2025()` canonical bands.
5. `query_overpass_transit`: Overpass transit stops around coordinates with 6000ms timeout guardrail and fail-soft handling.
6. `get_satellite_ndvi`: Sentinel-2 STAC NDVI and canopy health calculation with 90-day fallback via `Sentinel2StacProvider`.

### Phase 4: Dual-Transport Integration
- **CLI Stdio (`bin/capewise-mcp.ts`):**
  - Executable script with shebang (`#!/usr/bin/env node`).
  - Instantiates `createCapewiseMcpServer()` and connects via `StdioServerTransport`.
  - Redirects console logging to stderr to prevent stdout JSON-RPC frame corruption.
- **Express SSE Endpoints (`server.ts`):**
  - Mount `GET /api/mcp/sse` and `POST /api/mcp/messages`.
  - Maintain active `SSEServerTransport` instances indexed by sessionId.
  - Implement clean connection lifecycle and session cleanup on disconnect.

### Phase 5: Automated Test Suite (`scripts/test_capewise_mcp_server.ts`)
- Create end-to-end integration tests using in-memory or stdio/SSE client transports.
- Test all 6 tools with valid inputs and verify JSON-RPC content structure.
- Validate specific Erf 1029 (5 Retreat Rd, Cafda Village) lookup.
- Test spatial safety invariants: Null-Island `[0,0]`, `NaN`, infinite coordinates, out-of-bounds latitude/longitude.
- Test transport lifecycle (Stdio transport connection and SSE transport connection/message exchange).

### Phase 6: Code Quality, Build & File Documentation Headers
- Check `npx tsc --noEmit` (0 errors).
- Check `npx eslint --quiet "src/" server.ts bin/` (0 errors).
- Check `npm run build` (client bundle and Express server build cleanly).
- Ensure mandatory `AGENTS.md §10` documentation headers on all created/modified files.

### Phase 7: Verification & Victory Handover
- Execute complete automated test suite and capture 100% passing results.
- Update `progress.md`.
- Send victory report to sentinel via `send_message`.
