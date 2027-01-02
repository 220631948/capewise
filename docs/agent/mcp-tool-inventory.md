<!--
FILE: docs/agent/mcp-tool-inventory.md
PURPOSE: Agent capability, contract, or tool-inventory reference.
LAST-VERIFIED: 2027-01-02
CHANGE NOTES:
  - 2027-01-02: Added six vertical planning tool adapters (inclusionary_incentive, adaptive_reuse_feasibility, micro_developer_yield, parcel_signage_screen, industrial_siting_scorecard, social_facility_siting) and documented PostGIS async provenance on flood_risk.
  - 2026-12-29: Added coct_municipal_rates Tier-0 planning tool (CoCT FY2026/27 post-SAPOA and FY2025 rates calculator).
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
| `spatial_corridor_buffer` | local (agent-core, zero egress) | — | `coordinates \| lineString, halfWidthMeters` | Corridor buffer polygon + geodesic trench length | Linear trench corridor & wayleave screening |
| `spatial_nearby` | `/api/places/nearby` | GET | `lat, lng, type, radiusM` | Google Places results | POI proximity |
| `parcels_in_buffer` | New (agent-core) | — | `center, radiusM` | Intersected parcels | Core spatial query |
| `osm_query` | Overpass (direct) | POST | `query (QL), timeoutSeconds?, maxElements?` | OSM elements (nodes/ways/relations) | "What amenities/facilities are here?" |
| `osm_geocoder` | Nominatim (direct) | GET | `query` OR `lat, lon`, `limit?` | Resolved address + coordinates | "Where is X?" |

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
| `bylaw_rag_search` | `lexicalRagService` (`rag.bylaw_clauses` + workspace notes) | `query, zoningCodes?, sectionRef?, erfNumber?, center?, radiusMeters?` | Grounded DMS 2015 / MPBL / SPLUMA clause and tenant note retrieval |
| `coct_municipal_rates` | `municipalRatesService` (Tier-0, zero egress) | `marketValueZar, category?, taxYear?, meterSizeMm?, includeFixedUtilities?` | Deterministic CoCT FY2026/27 post-SAPOA and FY2025 municipal property rates estimate |
| `development_pipeline` | `developmentPipelineService` (DATA-031 `ODP_SPLIT_11/1,2`) | `center, parcelSg26?, parcelKey?, radiusMeters?` | Live submitted BDM & LUM cases (parcel-exact + nearby context) |
| `grid_capacity` | `gridCapacityService` (DATA-032 `ODP_SPLIT_12/36,37`) | `center, parcelSg26?` | Live CoCT Tx (132kV/66kV) & Dx substation MVA capacity zones |
| `infrastructure_siting_screen` | `infrastructureSitingService` (DATA-032 + DMS 2015 Item 130 + ODP buffers) | `center, profile, zoningCode?, parcelSg26?, erfAreaSqm?` | Parcel-level 5G mast, EV fast-charging hub, and grid-scale BESS siting scorecard |
| `stac_sentinel_ndvi` | `sentinelCogSampler` (Element84 STAC + HTTP Range COG) | `bbox? \| center+bufferMeters?, daysLookback?, maxCloudCover?` | Real measured NDVI/NDWI/NBR with SCL cloud/shadow masking |
| `flood_risk` | `EnvironmentalHazardService.evaluateCoordinateAsync` (PostGIS `public.planning_environmental_hazard_zones` + local seed fallback) | `center, includeCoastalSetback?` | Server-aware PostGIS floodline & coastal setback pre-screen with fail-closed `UNKNOWN` handling |
| `inclusionary_incentive` | `InclusionaryIncentiveService` (Tier-0, zero egress) | `center, zoningCode?, erfAreaSqm?, parkingZone?, setAsideSharePct?, ...` | SHRZ eligibility, draft inclusionary housing density bonuses, PT1/PT2 parking relief, DC rebates, and UDZ tax incentives |
| `adaptive_reuse_feasibility` | `AdaptiveReuseFeasibilityService` (Tier-0, zero egress) | `zoningCode?, center?, baselineOfficeGlaM2?, proposedResidentialUnits?, floorPlateDepthMeters?, parkingZone?, ...` | Office-to-residential adaptive reuse feasibility (DMS 2015, daylighting, parking delta, DC credit, UDZ comparison) |
| `micro_developer_yield` | `microDeveloperYieldScreener` (Tier-0, zero egress) | `zoningCode?, erfAreaSqm?, center?, parkingZone?, averageUnitSizeSqm?, ...` | SR1/SR2/GR1-GR6 SSRU capacity, PT1/PT2 parking relief, MPBL Item 139 DC rebate, and rental yield payback |
| `parcel_signage_screen` | `ParcelSignageScreenerService` (Tier-1, `esapqa.capetown.gov.za`, `citymaps.capetown.gov.za`) | `center, zoningCode?, erfNumber?, parcelId?` | Outdoor Advertising and Signage By-law Area of Control, HPOZ/coastal/scenic overlays, and SANRAL road frontage |
| `industrial_siting_scorecard` | `IndustrialSitingScorecardService` (Tier-1, `esapqa.capetown.gov.za`, `citymaps.capetown.gov.za`, `services6.arcgis.com`; PII-scrubbed) | `center, zoningCode?, erfAreaSqm?, proposedGeneratorMw?, proposedFuelStorageM3?, proposedAmmoniaTonnes?` | Industrial & data-centre siting scorecard (GI1/GI2/RI DMS zoning, substation capacity, railway/road proximity, PM10, NEMA EIA / OHS MHI flags) |
| `social_facility_siting` | `nearestFireStationService` + `socialFacilityWardGapService` (Tier-1, `esapqa.capetown.gov.za`, `citymaps.capetown.gov.za`, `services6.arcgis.com`) | `center?, search?, facilityFocus?, includeIndustrial?, includeSuppressed?, limit?` | ECD centre and primary healthcare clinic siting (nearest CoCT Fire Station + underserved-ward catchment density) |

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

Agent-core tools MUST respect this allowlist: every host a tool reaches through the browser gateway via `tool.egress` must appear here. Adding a browser-gateway host requires adding it to BOTH `tool.egress` and `server.ts` `allowedDomains` (OSINT constraint #4). Direct server-side hosts (for example `solar.googleapis.com` and `places.googleapis.com`) are declared in `tool.egress` only and recorded in the direct-egress inventory in `docs/engineering/domains/agent-core.md` § Egress enforcement; they are deliberately absent from the proxy allowlist.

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
