<!--
 * ============================================================
 * FILE: docs/architecture/mcp-spatial-tools.md
 * PURPOSE:
 *   Defines the Model Context Protocol (MCP) tool integration and server
 *   exposure strategy for CapeWise. Covers inbound tool registry, schema
 *   definitions, egress security, and outbound capewise-mcp server.
 *
 * RESPONSIBILITIES:
 *   - Define CapeWiseTool interface and JSON Schema validation
 *   - Document active tools (cct_parcels, spatial_buffer, osm_query, etc.)
 *   - Detail outbound capewise-mcp dual-transport architecture (SSE + stdio)
 *   - Specify domain egress allowlist in server.ts
 *
 * ARCHITECTURE ROLE:
 *   Boundary specification between CapeWise internal tools and external AI agents.
 *
 * KEY ELEMENTS:
 *   - CapeWiseTool, ToolResult, ToolContext
 *   - Dual-transport: /api/mcp/sse (remote) & bin/capewise-mcp.ts (local stdio)
 *   - Strict egress host allowlist
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk, src/agent-core/types.ts, server.ts
 *
 * DATA FLOW:
 *   Input: Tool execution requests via MCP JSON-RPC
 *   Output: Structured ToolResult with text, json, and EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added Dual-Transport specification under Decision D19.
 *
 * AI AGENT NOTES:
 *   - Egress hosts must match server.ts allowedDomains array.
 * ============================================================
 -->

# CapeWise MCP Spatial Tools Specification

## 1. Inbound Tool Registry
All tools implement `CapeWiseTool<TInput>` in `src/agent-core/types.ts`:
```typescript
export interface CapeWiseTool<TSchema = Record<string, unknown>> {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  tier: "spatial" | "planning" | "evidence" | "analytics";
  costEstimateCent: number;
  requiresAuth: boolean;
  egress: string[];
  handler: (input: TSchema, ctx: AgentToolContext) => Promise<ToolResult> | ToolResult;
}
```

## 2. Active Tool Inventory
1. `spatial_buffer`: Turf.js Euclidean/geodesic buffer around coordinates (Tier 0).
2. `cct_parcels`: CoCT ArcGIS REST parcel polygon query (Tier 1).
3. `cct_zoning`: CoCT ArcGIS REST zoning classification query (Tier 1).
4. `cct_valuations`: CoCT valuation roll attribute lookup (Tier 1).
5. `spatial_intersection`: Turf.js geometric intersection between polygons (Tier 0).
6. `parcel_lookup`: 3-tier cadastre resolver (local memory -> ArcGIS -> spatial) (Tier 1).
7. `osm_query`: Overpass QL urban amenity query (Tier 1).
8. `osm_geocoder`: OpenStreetMap Nominatim forward/reverse geocoding (Tier 1).
9. `evidence_compile`: Provenance-tracked EvidenceItem packaging (Tier 0).
10. `stac_sentinel_ndvi` (Phase 2): Sentinel-2 10m NDVI COG raster sampling (Tier 1).
11. `carto_sql_query` (Phase 2): CARTO cloud spatial SQL pushdown (Tier 1).

## 3. Outbound MCP Server (capewise-mcp)
Exposed via **Dual-Transport** (D19):
- **Remote SSE/HTTP Transport**: Hosted at `/api/mcp/sse` on Express, authenticated with tenant API keys.
- **Local stdio CLI Transport**: Script `bin/capewise-mcp.ts` for Claude Desktop and Cursor pair-programming.
