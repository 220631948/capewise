<!--
FILE: docs/plans/2026-10-16-feat-dev-001-outbound-mcp-server.md
PURPOSE: Implementation-ready TDD plan for FEAT-DEV-001 / PBI-012 (Outbound Model Context Protocol (MCP) Server with dual-transport, 6 spatial intelligence tools, API key authentication, and rate limiting).
LAST-VERIFIED: 2026-10-16 (Batch 3 TDD Planning)
AUTHORITY: High (Approved Implementation Plan — Execution Requires Separate Authorization)
-->

# Implementation Plan — `PBI-012`: Outbound Model Context Protocol (MCP) Server (`FEAT-DEV-001`)

> **For Autonomous Coding Agents:** REQUIRED SUB-SKILL: Use `executing-plans` or `test-driven-development` **only when implementation is explicitly authorized by the user**. Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-16-FEAT-DEV-001-OUTBOUND-MCP-SERVER` |
| **Backlog Item** | `PBI-012` (Outbound MCP Server, `CAP-022`) |
| **Parent Specification** | [`docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md`](../features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md) |
| **Architectural Decision** | [`docs/decisions/ADR-002-spatial-coordinate-contract.md`](../decisions/ADR-002-spatial-coordinate-contract.md), [`docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) |
| **Test Runner Mandate** | `npx tsx scripts/test_capewise_mcp_server.ts` & `npx tsx --test scripts/mcp-auth-guard.test.ts` |
| **Spatial Invariant** | Strict WGS84 EPSG:4326 `[longitude, latitude]` coordinate ordering; Null-Island `[0,0]` throws `SpatialThresholdFailure` |
| **Security Invariant** | Dual transport guarded by `mcpLimiter` (60 req/min) and `authenticateMcp` Bearer/API key validation |

---

## 1. Goal & Architecture Overview

`FEAT-DEV-001` provides CapeWise's outbound Model Context Protocol (MCP) server (`capewise-mcp`), exposing spatial intelligence, cadastre search, zoning bulk calculators, statutory municipal rates, transit connectivity, and Sentinel-2 Earth Observation NDVI indices to external AI assistants (e.g. Claude Desktop, Cursor, and custom agent runtimes).

The engine implements Decision D19 / ADR-0013 Dual-Transport Architecture:
1. **StdioServerTransport:** Local CLI tool (`bin/capewise-mcp.ts`) for developer desktops and local agent processes.
2. **SSEServerTransport:** Remote Express streaming transport mounted at `GET /api/mcp/sse` and `POST /api/mcp/messages` in `server.ts`.

---

## 2. Pinned Technical Invariants & Tool Contract

The server instantiates `createCapewiseMcpServer()` from `src/mcp/capewiseMcpServer.ts` and registers exactly 6 spatial intelligence tools:

1. **`search_parcels`:**
   - Input: `{ query: string, limit?: number }`
   - SLA: Sub-20ms in-memory cadastre search via `CADASTRE_PARCELS_STORE` and `searchCCTParcels()`.
   - Returns: Structured parcel records with `erfNumber`, `address`, `suburb`, `zoningCode`, and `coordinates` (`[lng, lat]`).
   - Provenance Discipline & Technical Debt (Audit 2026-10-16): Current implementation in `src/mcp/capewiseMcpServer.ts:200-204` defaults missing upstream properties to hardcoded fallbacks (`SR1`, `R1,450,000`, `540m²`). Target TDD requirement: Must preserve nulls for missing values and badge with `provenance: 'cct-remote-unverified'` per `FEAT-DEV-001` portfolio disposition, eliminating synthetic facts.
2. **`get_property_dossier`:**
   - Input: `{ erfNumber: string, coordinates: [number, number], address?: string, suburb?: string, zoningCode?: string, marketValuationZar?: number }`
   - Integrates multi-provider context: cadastral identity, statutory zoning, municipal rates, transit score, and Earth Observation NDVI with full provenance trail.
3. **`compute_zoning_envelope`:**
   - Input: `{ zoningCode: string, parcelAreaM2: number, coordinates?: [number, number], erfNumber?: string }`
   - Evaluates DMS 2015 3D bulk rights, floor factors, building lines/setbacks, max permissible height, coverage, and the mandatory 1500m² statutory GFA cap for SR1 plots.
4. **`calculate_municipal_rates`:**
   - Input: `{ marketValueZar: number, zoningCode: string, pensionerRebate?: boolean, fiscalYear?: string }`
   - Evaluates CoCT statutory rates via `SpatialComputationService.coctFY2025()`, applying statutory residential exemptions (R300,000), sliding scale rebates (15% Band B), and utility base charges (water R120, electricity R190, refuse R155).
5. **`query_overpass_transit`:**
   - Input: `{ longitude: number, latitude: number, radiusMeters?: number }`
   - Overpass QL transit stop search with a 6000ms timeout abort guard and ODbL attribution.
6. **`get_satellite_ndvi`:**
   - Input: `{ longitude: number, latitude: number, maxCloudCoverPercent?: number, maxLookbackDays?: number }`
   - Sentinel-2 STAC Earth Observation query returning clamped NDVI values `[-1.0, 1.0]`, canopy health classification, and Copernicus attribution.

---

## 3. Security & Transport Guardrails

1. **Rate Limiting:** `mcpLimiter` enforces a strict ceiling of 60 requests per minute with a structured `RATE_LIMIT_EXCEEDED` error code.
2. **Authentication Guard:** `authenticateMcp` validates inbound calls against `process.env.CAPEWISE_MCP_API_KEY` or verified Firebase Auth Bearer tokens (`verifyIdToken`). Unauthenticated requests receive `UNAUTHORIZED_MCP`.
3. **Spatial Validation:** `assertValidCoordinates(lon, lat)` rejects Null-Island `[0,0]`, `NaN`, and out-of-bounds coordinates (`lon < -180 || lon > 180`, `lat < -90 || lat > 90`) throwing `SpatialThresholdFailure`.

---

## 4. Test Verification Plan (TDD)

```bash
# 1. Run full 8-suite automated MCP server regression harness (33+ assertions)
npx tsx scripts/test_capewise_mcp_server.ts

# 2. Run MCP auth and rate limiting contract tests
npx tsx --test scripts/mcp-auth-guard.test.ts

# 3. Verify TypeScript build and quality suite integration
npx tsc --noEmit
npm run test:quality
```

### Verification Criteria:
- Suite 1: Tool list length is exactly 6 and contains all registered names.
- Suite 2: Erf 1029 lookup executes in `<20ms` and returns Cafda Village / Retreat coordinates `[18.472, -34.058]`.
- Suite 3: Multi-provider dossier contains valid `propertyIdentity`, `statutoryPlanning`, and `provenanceTrail`.
- Suite 4: SR1 envelope on 2000m² plot clamps GFA to 1500m² statutory cap (`isFloorSpaceCapped: true`).
- Suite 5: Rates for R1,450,000 SR1 valuation calculate taxable value R1,150,000 and total monthly utility estimate R978.
- Suite 6: Null-Island `[0,0]` coordinates throw `SpatialThresholdFailure`.
- Suite 7: `authenticateMcp` and `mcpLimiter` (60 req/min) pass contract assertions.
