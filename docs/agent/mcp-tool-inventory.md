<!--
FILE: docs/agent/mcp-tool-inventory.md
PURPOSE: Agent capability, contract, or tool-inventory reference.
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-12-28: Added zoning_envelope_massing (Tier-0), routed_isochrone (Tier-1), and stac_temporal_change (Tier-1) plus egress host notes.
  - 2026-12-06: Added development_precedent and heritage_lookup Tier-2 planning tools (Beyond Limits Cycle 2).
  - Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# MCP Tool Inventory — CapeWise Codebase

> **Generated:** 2026-09-06 | **Baseline:** No MCP integration exists yet

## 1. Current State: Zero MCP Tooling

There is **no MCP (Model Context Protocol) integration** anywhere in the codebase. All 85 server routes are raw Express HTTP endpoints. No `Tool` type definitions exist. No `@modelcontextprotocol/sdk` dependency is installed. No MCP server is exported. No agent consumes MCP tools.

**This is the foundational gap the Phase 1 scaffold must close.**

## 2. Candidate Tools — Express Routes to Wrap

### Tier 1: Spatial Intelligence (agent core use cases)

| Tool Name (proposed) | Route | Method | Parameters | Output | Agent Use Case |
|---|---|---|---|---|---|
| `cct_parcels` | `/api/proxy` | POST | `lat, lng, radiusM` | GeoJSON features (parcels) | "What parcels are near X?" |
| `cct_zoning` | `/api/proxy` | POST | `lat, lng, radiusM` | GeoJSON features (zones) | "What's the zoning here?" |
| `cct_valuations` | `/api/proxy` | POST | `erfNo` | Market value + category | "What's this property worth?" |
| `cct_service_requests` | `/api/proxy` | POST | `suburb, type?` | C3 notification records | "What complaints in this area?" |
| `cct_water_billing` | `/api/proxy` | POST | `suburb` | Consumption + billing data | "Water usage for this suburb?" |
| `spatial_buffer` | `/api/spatial-analyze` | POST | `geometry, radiusM, units` | Turf.js buffer polygon | Buffer analysis |
| `spatial_nearby` | `/api/places/nearby` | GET | `lat, lng, type, radiusM` | Google Places results | POI proximity |
| `parcels_in_buffer` | New (agent-core) | — | `center, radiusM` | Intersected parcels | Core spatial query |
| `osm_query` | Overpass (direct) | POST | `query (QL), timeoutSeconds?, maxElements?` | OSM elements (nodes/ways/relations) | "What amenities/facilities are here?" |
| `osm_geocoder` | Nominatim (direct) | GET | `query` OR `lat, lon`, `limit?` | Resolved address + coordinates | "Where is X?" |
| `routed_isochrone` | Configured routing engine (Valhalla / OSRM / OpenRouteService) | POST/GET | `origin, minutes?, mode?, timeoutMs?` | Validated 5, 10, 15-min walking GeoJSON polygons (`status: 'unavailable'` when unconfigured) | "What is within a 15-minute walk?" |
| `stac_temporal_change` | Element84 STAC (`earth-search.aws.element84.com`) + optional `TITILER_URL` | POST/GET | `bbox, baselineDateRange, targetDateRange, index?, maxCloudCover?` | Paired Sentinel-2 L2A scenes + real NDVI/NDBI deltas when TiTiler configured (`indexComputed: false` otherwise) | "Did vegetation or built-up cover change between two dates?" |

### Tier 2: Planning Intelligence

| Tool Name | Route | Parameters | Use Case |
|---|---|---|---|
| `parcel_pre_screen` | `/api/planning/parcel/:id/pre-screen` | `parcelId` | Quick viability check |
| `development_potential` | `/api/planning/parcel/:id/potential` | `parcelId` | Buildable potential |
| `accessibility_score` | `/api/planning/accessibility/:id` | `parcelId` | Walkability/transit access |
| `resilience_score` | `/api/planning/resilience/:id` | `parcelId` | Climate resilience |
| `suitability_evaluate` | `/api/planning/suitability/evaluate` | `parcelId, criteria` | Multi-criteria scoring |
| `hotspot_scan` | `/api/planning/hotspots` | `bounds` | Spatial hotspot detection |
| `development_precedent` | `developmentPrecedentService` (DATA-021) | `erfNo, suburb, parcelSg26?` | Official CoCT building-plan approval history |
| `heritage_lookup` | `hpozLiveAdapter` (DATA-022 `ODP_SPLIT_3`) | `center, yearBuilt?, structureAgeYears?` | Live HPOZ overlay + NHRA Section 34 review |
| `zoning_envelope_massing` | Local (`ZoningEnvelopeMassingService`, zero egress) | `zoningCode, parcelAreaSqm?, geometry?, center?, erfNumber?, heightOption?, applySetbacks?` | Offline City of Cape Town DMS statutory bulk, setbacks, buildable footprint, and 3D MapLibre extrusion GeoJSON |

### Tier 3: AI / Evidence

| Tool Name | Route | Parameters | Use Case |
|---|---|---|---|
| `gemini_generate` | `/api/gemini` | `prompt, context` | Free-form spatial reasoning |
| `evidence_compile` | New (agent-core) | `source, geometry` | Provenance-tracked evidence |
| `dossier_generate` | `/api/planning/dossier/generate` | `parcelId, evidence` | Attested PDF synthesis |
| `dossier_verify` | `/api/planning/dossier/verify/:sha256` | `sha256` | Cryptographic verification |

### Tier 4: Analytics (deferred)

| Tool Name | Route | Parameters | Use Case |
|---|---|---|---|
| `bigquery_analytics` | `/api/analytics/bigquery` | `query` | Batch analytics |
| `area_summary` | `/api/analytics/area-summary` | `geometry, metrics` | Aggregated stats |

## 3. MCP Tool Definition Shape (proposed)

```typescript
interface CapeWiseTool {
  name: string;                    // snake_case unique ID
  description: string;             // 1-2 sentence, NL for LLM routing
  inputSchema: JSONSchema;         // JSON Schema for parameters
  handler: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
  tier: 'spatial' | 'planning' | 'evidence' | 'analytics';
  costEstimate: number;            // estimated API cost in ZAR cents
  requiresAuth: boolean;           // Firebase ID token required?
  egress: string[];                // upstream hosts this tool touches
}

interface ToolResult {
  content: Array<{ type: 'text' | 'json'; text: string; data?: unknown }>;
  evidence?: EvidenceItem[];       // provenance items
  annotations?: Record<string, unknown>;
}

interface ToolContext {
  userId: string;
  tenantId: string;
  sessionId: string;
  budgetRemaining: number;         // ZAR cents remaining for this run
  traceId: string;                 // for observability
}
```

## 4. Egress Allowlist (per existing server.ts)

Hardcoded in the `/api/proxy` handler (server.ts, `allowedDomains`). Current set:

```
gis.westerncape.gov.za        ← WC provincial hosted layers
citymaps.capetown.gov.za      ← CoCT city maps
services6.arcgis.com          ← CoCT ODP (parcels, zoning, valuations, etc.)
esapqa.capetown.gov.za        ← CoCT hosted layers
opendata.arcgis.com           ← ArcGIS open data
arcgis.com                    ← ArcGIS umbrella
nominatim.openstreetmap.org   ← OSM geocoder (osm_geocoder)
overpass-api.de               ← OSM Overpass primary (osm_query)
overpass.kumi.systems         ← OSM Overpass fallback mirror (osm_query)
api.opencagedata.com          ← OpenCage geocoder
```

`earthengine.googleapis.com` is documented as a future GEE host but is **NOT** in the allowlist.

Agent-core tools MUST respect this allowlist: every host a tool reaches through the browser gateway via `tool.egress` must appear here. Adding a browser-gateway host requires adding it to BOTH `tool.egress` and `server.ts` `allowedDomains` (OSINT constraint #4). Direct server-side hosts (for example `solar.googleapis.com`, `places.googleapis.com`, configured Valhalla/OSRM/OpenRouteService routing engine hosts via `ROUTING_ENGINE_URL` / `VALHALLA_URL` / `OSRM_URL` / `OPENROUTESERVICE_URL`, and `TITILER_URL` for `stac_temporal_change`) are declared in `tool.egress` only and recorded in the direct-egress inventory in `docs/engineering/domains/agent-core.md` § Egress enforcement; they are deliberately absent from the proxy allowlist. `zoning_envelope_massing` runs locally with `egress: []`.

## 5. Priority for Phase 1 Scaffold

**Must-have (POC 6 demo):**
1. `cct_parcels` — parcel lookup by lat/lng
2. `cct_zoning` — zoning classification lookup
3. `spatial_buffer` — Turf.js buffer computation
4. `parcels_in_buffer` — combined spatial query (buffer + parcel intersect)
5. `evidence_compile` — provenance-tracked evidence item creation

**Phase 2 (roadmap items 4–6):**
6. `parcel_pre_screen` / `development_potential`
7. `cct_service_requests` — service request history
8. `cct_water_billing` — consumption data

**Phase 3+ (deferred):**
9. `bigquery_analytics`
10. `dossier_generate` / `dossier_verify`
