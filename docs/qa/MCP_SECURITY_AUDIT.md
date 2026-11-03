<!--
FILE: docs/qa/MCP_SECURITY_AUDIT.md
PURPOSE: Source-only review of MCP transports, authentication, tool schemas, egress, data exposure, and provenance.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Read-only MCP security audit covering src/mcp/**, /api/mcp/* in server.ts, agent-core tool
  egress declarations, and the /api/proxy allowlist. Complements docs/qa/AGENT_RUNTIME_AUDIT.md.
-->

# MCP Transport and Tool Safety Audit

**Date:** 2026-11-02  
**Scope:** `src/mcp/capewiseMcpServer.ts`, `/api/mcp/*` in `server.ts`, agent-core tool egress declarations (`src/agent-core/tools/*`), `/api/proxy` allowlist (`server.ts`), `bin/capewise-mcp.ts` (referenced).  
**Mode:** Source-only read-only audit. No external MCP client, provider, LLM, API, or data operation was invoked.

---

## 1. Surface inventory

| Surface | Transport | Auth / validation in source | Data class and limits |
|---|---|---|---|
| Local stdio | `bin/capewise-mcp.ts` → `StdioServerTransport` | No caller auth in-process (local trust boundary) | Cadastral, zoning, simulated rate, transit, NDVI outputs; six tools |
| Remote SSE | `GET /api/mcp/sse` (`server.ts:5809-5830`) | `authenticateMcp` + `mcpLimiter` (60 req/min) | API key or verified Firebase bearer token |
| Remote MCP messages | `POST /api/mcp/messages` + legacy `/api/mcp/message` (`server.ts:5832-5854`) | `authenticateMcp` + `mcpLimiter`; session resolved by caller-supplied `sessionId` query | Same auth; session lookup not bound to principal |
| MCP tools | Six Zod-schema tools in `createCapewiseMcpServer()` (`capewiseMcpServer.ts:107-591`) | Zod input validation; structured `McpError` on failure | Public/open-data or caller-input based; no tenant context threaded to tools |

The six MCP tools are:
1. `search_parcels` — cadastre search by erf/address/suburb (`capewiseMcpServer.ts:116-246`)
2. `get_property_dossier` — multi-provider property dossier (`:251-323`)
3. `compute_zoning_envelope` — 3D massing envelope & DMS 2015 bulk (`:328-395`)
4. `calculate_municipal_rates` — CoCT statutory rates & utilities (`:400-480`)
5. `query_overpass_transit` — Overpass transit stop search (`:485-531`)
6. `get_satellite_ndvi` — Sentinel-2 STAC NDVI (`:536-591`)

These MCP tools are **separate implementations** from `src/agent-core/tools/registry.ts` (15 agent-core tools). The MCP server does not use `AgentEngine`, `BudgetGovernor`, tenant context, or the agent-core registry egress enforcement.

---

## 2. MCP transport analysis

### 2.1 Authentication

`authenticateMcp` (`server.ts:5776-5807`) accepts:
- `x-capewise-api-key` header or `req.query.apiKey`;
- `CAPEWISE_MCP_API_KEY` env comparison;
- Firebase ID token via `Authorization: Bearer` verified with `adminApp.auth().verifyIdToken`;
- In non-production, a hard-coded developer test key (`cw-dev-mcp-key-2026`) is accepted (`:5781-5783`).

**Assessment.** Remote MCP is authenticated in production code paths. The dev test key is acceptable only if strictly gated to non-production (it is).

### 2.2 Session ownership — P1

Each connect and message request authenticates independently, but `mcpSseTransports` stores only `sessionId → transport` (`server.ts:5763-5765`). The POST lookup (`:5836-5844`) resolves the transport by caller-supplied `sessionId` and does **not** compare the bearer UID or API-key identity to the session creator.

**Assessment.** A valid API key or any valid Firebase ID token can address a known session ID. Current tools expose public/open or simulated data, so cross-tenant leakage is not established from this source alone, but session message injection and cross-client session control are possible. No live session probe was performed.

### 2.3 API key in query parameter — P2

`authenticateMcp` reads `req.query.apiKey` (`:5777`). Query-string credentials may be retained in access/proxy logs or copied in URLs. Whether production logging captures query strings was not checked.

### 2.4 Bearer auth drops role/tenant context — P2

The bearer branch verifies the token and returns `true` without resolving identity, role, or tenant (`:5789-5799`). `createCapewiseMcpServer()` receives no authenticated context (`capewiseMcpServer.ts:107-111`). No per-tool tenant authorization exists in the MCP module.

**Assessment.** Treat this as an explicit "public-data tools only" boundary unless role and tenant context are threaded to tools and checked server-side.

### 2.5 Local stdio transport — P2

`bin/capewise-mcp.ts` starts the server over stdin/stdout with no application-level auth (referenced in `src/mcp/AGENTS.md:20`). Any local MCP client granted the binary receives all six tools. Tool responses return complete dossier/address/zoning/valuation/environmental output; no general PII scrubber is called in `capewiseMcpServer.ts`.

---

## 3. Tool exposure and argument validation

### 3.1 Input validation — positive control

All six MCP tools use Zod schemas with constraints:
- `search_parcels`: `query` min 1, `limit` int positive max 50 default 10 (`capewiseMcpServer.ts:120-131`);
- `query_overpass_transit`: `radiusMeters` max 5000 default 800 (`:489-497`);
- `get_satellite_ndvi`: `maxCloudCoverPercent` [0,100], `maxLookbackDays` positive max 365 (`:539-555`);
- `compute_zoning_envelope`: `parcelAreaM2` positive, `heightOption` enum (`:332-349`);
- `calculate_municipal_rates`: `marketValueZar` nonnegative, `fiscalYear` default '2025' (`:404-423`);
- `get_property_dossier`: `coordinates` tuple of 2 numbers, optional erf/address/suburb/zoning/valuation (`:255-264`).

Failures return structured `McpError` (`ErrorCode.InvalidParams` / `InternalError`), never crashing the stdio process or SSE connection.

### 3.2 Coordinate and spatial guards

`assertValidCoordinates(lon, lat)` (`capewiseMcpServer.ts:81-101`) rejects non-finite values, Null-Island `[0,0]`, and out-of-range EPSG:4326 coordinates. Coordinate-taking tools (`get_property_dossier`, `compute_zoning_envelope`, `query_overpass_transit`, `get_satellite_ndvi`) call it.

### 3.3 Tool authorization

No role/tenant gating exists within MCP tool handlers. `requiresAuth`-style metadata is not part of the MCP tool surface; the MCP server accepts any authenticated principal for all six tools.

---

## 4. Egress boundaries

### 4.1 Two boundaries (per `src/agent-core/AGENTS.md` and `docs/engineering/domains/agent-core.md`)

1. **Browser gateway `/api/proxy`** — `allowedDomains` allowlist in `server.ts:804-822`. A host reachable through the browser proxy must be in this list.
2. **Direct server-side egress** — declared in each tool's `tool.egress` field; deliberately **absent** from `allowedDomains` to avoid widening the browser-reachable proxy surface.

### 4.2 `/api/proxy` allowlist (`server.ts:804-822`)

```
gis.westerncape.gov.za, citymaps.capetown.gov.za, services6.arcgis.com,
esapqa.capetown.gov.za, opendata.arcgis.com, arcgis.com,
nominatim.openstreetmap.org, overpass-api.de, overpass.kumi.systems,
api.opencagedata.com, earth-search.aws.element84.com, planetarycomputer.microsoft.com,
api.open-meteo.com, air-quality-api.open-meteo.com, api.openaq.org,
earthquake.usgs.gov, firms.modaps.eosdis.nasa.gov
```

The proxy rejects URLs with embedded credentials (`:828-830`). The `services6.arcgis.com` CoCT ArcGIS host is allowlisted both in `allowedDomains` and in agent-core tool `egress` fields (`cctFeatureTools.ts:145`, `parcelLookup.ts:76`), satisfying the two-boundary contract.

### 4.3 Direct egress inventory (`docs/engineering/domains/agent-core.md:146-155`)

| Host | Consumer | Access path |
|---|---|---|
| `solar.googleapis.com` | `POST /api/maps/solar`; `env_solar` tool declaration | Server-side fetch with server-held Maps key; `env_solar` makes no direct call |
| `places.googleapis.com` | `/api/places/*`, `/api/maps/places`, `/api/maps/autocomplete`; `neighborhood_profile` tool declaration | Server-side fetch; agent tool calls `/api/places/nearbySearch` via injected `deps.fetch` |

MCP tools call providers directly (Overpass, STAC/Element84, Nominatim) rather than through `/api/proxy`. Their hosts are fixed in code (`osmQuery.ts:93-96`, `osmGeocoder.ts:85`, `stacSentinelNdvi.ts:117`), not client-controlled, but no network egress firewall was verified.

### 4.4 CoCT ArcGIS proxy configuration

`services6.arcgis.com` is in both `tool.egress` (agent-core) and `allowedDomains` (proxy). `arcGisQuery.ts` builds FeatureServer queries with `outSR=4326`, `f=geojson`, `inSR=4326`, `where=1=1`, and capped `resultRecordCount` (`arcGisQuery.ts:103-137`). Null-Island and range guards are applied (`assertValidCenter`, `:64-79`). This is consistent with the CoCT spatial interchange mandate (EPSG:4326 `[lng, lat]`).

---

## 5. Data exposure and provenance

### 5.1 PII scrubbing — not applied in MCP

`geminiService.scrubParcelData()` (`src/services/geminiService.ts:122-129`) strips `ownerName`, `ownerType`, `ownershipCategory`, `idNumber`, but it is **not** called anywhere in `capewiseMcpServer.ts`. MCP tool results return full parcel records (address, zoning, valuation, coordinates) without a general PII scrubber. No raw owner-PII output was established from the inspected local dataset, but tool output classification was not tested.

### 5.2 Demonstrator defaults and hard-coded facts — P1

- `search_parcels` remote fallback assigns fixed `[18.472, -34.058]` coordinates when a remote result lacks geometry (`capewiseMcpServer.ts:190-193`). This looks like a real parcel centroid and must not be used as verified geometry.
- `get_property_dossier` defaults erf to `1029`, suburb to `Cafda Village, Retreat`, zoning to `SR1`, valuation to `R1,450,000` when no parcel match is found (`:291-295`), then returns `success: true`.
- CCT remote exceptions are swallowed; the outer response still reports `success: true` with zero matches (`:183-238`), conflating provider failure with a genuine empty result.

### 5.3 Rate disclaimer — P2

`calculate_municipal_rates` applies a fixed FY2025/2026 disclaimer regardless of the caller-supplied `fiscalYear` string (`:469-470`), which is not validated against supported years.

### 5.4 Attribution — positive control

OSM and provider result wrappers preserve attribution where available (`capewiseMcpServer.ts:197-201, 502-520, 560-588`). Completeness against live sources was not verified.

---

## 6. Failure recovery

| Failure mode | Behavior |
|---|---|
| Tool handler error | Structured `McpError` returned; process/stream not crashed |
| Upstream provider failure (search_parcels remote) | Swallowed; returns `success: true` with zero matches |
| Missing MCP auth | `401 UNAUTHORIZED_MCP` |
| Rate limit | `429` via `mcpLimiter` (60 req/min) |

No circuit breaker or per-tool failure disablement exists at the MCP boundary. Remote MCP has only the 60-request/minute limiter (`server.ts:5766-5773`); no tenant budget or egress policy is attached (`capewiseMcpServer.ts:107-111`).

---

## 7. Prioritized remediation plan

| Priority | Finding | Recommended remediation | Effort |
|---|---|---|---|
| **P0** | MCP session messages not bound to the principal that opened SSE (`server.ts:5763-5765,5836-5844`) | Store authenticated principal (UID or key id) with each transport; enforce same owner on every message; reject cross-principal attach/replay | Medium |
| **P0** | `search_parcels` fixed `[18.472,-34.058]` remote coordinate fallback presented as geometry | Return coordinates as unavailable when source geometry is absent; distinguish provider failure from empty result | Small |
| **P0** | `get_property_dossier` hard-coded defaults (erf 1029, SR1, R1,450,000) returned as `success: true` | Require a resolved parcel or label every default as an explicit synthetic/input assumption; add machine-readable provenance/status | Medium |
| **P1** | API key accepted in query parameter (`server.ts:5777`) | Prefer header-only key transport; audit request logging before relying on query path | Small |
| **P1** | Bearer auth drops role/tenant context (`server.ts:5789-5799`) | Thread identity/tenant into MCP tool context and enforce per-tool authorization for any private data | Medium |
| **P1** | No PII scrubber on MCP tool output (`capewiseMcpServer.ts`) | Apply parcel PII scrubbing before returning records to external MCP callers | Medium |
| **P2** | `calculate_municipal_rates` fixed FY disclaimer ignores `fiscalYear` input | Validate fiscal year; make disclaimer match the selected calculation source and period | Small |
| **P2** | Local stdio transport has no application auth / output filtering | Confirm stdio clients are trusted local users; apply least-privilege process/network access | Small |
| **P2** | MCP has no tenant budget / egress policy / circuit breaker | Attach tenant budget and egress policy to MCP execution; add failing-tool disablement | Medium |
| **P3** | MCP tools are separate from agent-core registry (no shared BudgetGovernor/egress enforcement) | Document the separation explicitly; consider sharing egress inventory and cost metadata | Small |

---

## 8. Positive controls observed

- Remote MCP requires a configured API key or verified Firebase token in production; non-production additionally accepts a hard-coded dev key (gated to `NODE_ENV !== 'production'`).
- Remote SSE and POST routes use a 60-requests/minute limiter.
- Tool inputs use Zod constraints (limits, enums, tuple shapes).
- `assertValidCoordinates()` rejects non-finite, Null-Island, and out-of-range values; coordinate-taking tools call it.
- OSM/provider wrappers preserve attribution where available.
- CoCT ArcGIS host `services6.arcgis.com` is declared in both `tool.egress` and `allowedDomains`.

---

## 9. Verification limits

- No external MCP client, provider, LLM, API, or data operation was invoked.
- `scripts/test_capewise_mcp_server.ts` and `scripts/test-stream-and-mcp.ts` were inspected but not run (they call external Overpass/Sentinel services).
- `scripts/mcp-auth-guard.test.ts` is a static shape test; it does not exercise cross-principal session probes.
- Deployed authentication, transport session ownership, provider behavior, data classification, egress firewall, and rate-limit behavior remain unverified.

This document is a source-only finding record. It does not modify any source code.