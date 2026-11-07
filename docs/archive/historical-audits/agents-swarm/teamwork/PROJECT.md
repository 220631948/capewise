<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/PROJECT.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Project: CapeWise Urban Property Intelligence & Geospatial Decision Platform

## Architecture
Decoupled 5-layer spatial intelligence fabric:
1. **Viewport Layer**: MapLibre GL JS / Deck.gl interactive map canvas (`src/components/map/UnifiedMapContainer.tsx`, `MapPage.tsx`), `RightDetailDrawer.tsx`, and floating `SpatialCommandBar.tsx`.
2. **Gateway Layer**: Node.js / Express 5 API (`server.ts`) exposing `/api/proxy` (domain allowlisting, SSRF guards), `/api/spatial/catalog` & `/api/spatial/catalog/health`, `/api/context/*` endpoints, and `/api/gemini`.
3. **Agent Core Layer**: Hybrid DAG spatial intelligence engine (`src/agent-core/`) with dual-mode planning (`gemini-3-flash-preview` DAG formulation with deterministic fallback), comprehensive tool registry, DAG validation, and anti-hallucination grounding assertions.
4. **Multi-Engine Compute Layer**: Partitioned spatial computation:
   - Client-side: Fast geodesic buffers and geometry intersections via `@turf/turf`.
   - Backend-side: Heavy statutory Development Management Scheme (DMS 2015) zoning envelope massing (`ZoningEnvelopeMassingService.ts`), valuation rolls, and cadastre joins.
5. **Data Fabric & Governance Layer**: `DataGovernor.ts` enforcing 0.01° grid snapping, request coalescing, true LRU caching, fail-soft stale serving, and Null-Island defenses across upstream feeds (City of Cape Town ArcGIS, Western Cape, Open-Meteo, NASA FIRMS, USGS, OSM, Sentinel-2 STAC).

## Code Layout
- `src/services/PropertySpatialContextService.ts` — Property-centric dossier compilation and provenance management (M1).
- `src/services/geospatialProviders/` — External spatial telemetry and open data providers (M1, M2).
- `src/services/DataGovernor.ts` — Central data governance, request coalescing, grid snapping, and LRU cache (M1, M2).
- `src/services/ZoningEnvelopeMassingService.ts` — Statutory DMS zoning envelope massing engine (M1, M3).
- `server.ts` — Express gateway routes, spatial catalog endpoints, and auth guards (M2, M5).
- `src/services/openDataCatalogService.ts` — Curated open data catalog and ArcGIS Hub discovery (M2).
- `src/agent-core/planner/` — Dual-mode hybrid planner, LLM DAG planner, DAG validator, and deterministic planner (M3).
- `src/agent-core/tools/` — Agent tool registry, Turf.js tools, and zoning massing tool (M3).
- `src/components/map/RightDetailDrawer.tsx` & `PropertySpatialContextCard.tsx` — Unified property intelligence drawer (M4).
- `src/components/ai/SpatialCommandBar.tsx` — Floating geocoding, layer discovery, and DAG query command bar (M4).
- `src/registry/mapLayerRegistry.ts` & `src/hooks/useVectorLayer.ts` — Vector layer configurations and zoom gating (M5).
- `src/services/tileCacheService.ts` & `src/hooks/useOfflineTileFallback.ts` — IndexedDB LRU tile caching (M5).
- `firestore.rules` & `scripts/security-guardrails.test.ts` — Tenant isolation and security guardrails (M5).
- `scripts/` — Verification test suites (`test_spatial_context_providers.ts`, `security-guardrails.test.ts`, `auth-guard.test.ts`) (E2E Track).

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Property Context Assembler | Concurrently compile zoning, valuations, transport, risks, and weather around selected ERF | M1 | R1, A1 |
| 2 | Statutory DMS Constraints | Integrate height, floor factor, GFA cap, coverage, setbacks from ZoningEnvelopeMassingService | M1 | R1, A1 |
| 3 | Valuation Roll History | Integrate GV2018, GV2022, GV2025 roll comparisons and suburban median trends | M1 | R1, A1 |
| 4 | Transport Corridors Specificity | Separate MyCiTi IRT stops (cct-myciti-stations) from Metrorail commuter rail stations | M1 | R1, A1 |
| 5 | Environmental & Flood Overlays | Incorporate canonical low-lying catchment risk from riskService and topography elevations | M1 | R1, A1 |
| 6 | Provenance Badges & Disclaimers | Include publisher, retrieval timestamp, license, numeric confidence score, and statutory disclaimers | M1 | R1, A1 |
| 7 | Fail-Soft Stale Serving | Gracefully serve stale cache entries on upstream network timeouts without crashing drawer | M1 | R1, A1 |
| 8 | Open Data Catalog Endpoint | Server-side `/api/spatial/catalog` indexing Western Cape and CoCT open data layers | M2 | R2, A2 |
| 9 | Upstream Health Monitoring | Server-side `/api/spatial/catalog/health` probing ArcGIS / CKAN / Open-Meteo uptime & latency | M2 | R2, A2 |
| 10 | Backend Data Governance | Harmonize DataGovernor request coalescing, EPSG:4326 normalization, and Null-Island defenses | M2 | R2, A2 |
| 11 | Hybrid DAG Spatial Planner | Dual-mode planner routing multi-criteria queries to Gemini-3-flash-preview with fallback | M3 | R3, A3 |
| 12 | Complete DAG Tool Registry | Register env_solar, env_airquality, neighborhood_profile, etc., in dagValidator and llmPlanner | M3 | R3, A3 |
| 13 | Backend Zoning Massing Tool | Add zoning_envelope_massing tool to agent-core wrapping ZoningEnvelopeMassingService | M3 | R3, A3 |
| 14 | Grounded Anti-Hallucination | Verify final answer assertions against verified geometry IDs and provenance records | M3 | R3, A3 |
| 15 | Unified Drawer Intelligence View | Multi-layer intelligence dossier panel on primary Overview tab in RightDetailDrawer | M4 | R4 |
| 16 | Floating Spatial Command Bar | Top-center floating bar for geocoding, layer discovery, and DAG query dispatch | M4 | R4 |
| 17 | Zoom-Gated Rendering (Zoom 14+) | Strictly enforce minzoom: 14 for dense erf_boundaries and zoning_dms vector layers | M5 | R5, A4 |
| 18 | Client LRU Tile Caching Wiring | Wire useOfflineTileFallback into UnifiedMapContainer to activate 500MB IndexedDB tile cache | M5 | R5, A4 |
| 19 | Secret Leakage Prevention | Strip VITE_ prefix from service account keys in .env.example; zero bundle secrets | M5 | R5, A4 |
| 20 | Tenant Isolation & Guardrails | Maintain Firestore rules tenant isolation and resolve security-guardrails test assertion | M5 | R5, A4 |
| 21 | Comprehensive E2E Verification | Ensure 100% pass rate across spatial context tests, security tests, and lint checks | E2E Track | A1-A4 |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Property-Centric Spatial Context Assembler | Dossier assembly, statutory DMS parameters, valuation roll history, transport separation, canonical flood risk, provenance badges | none | IN_PROGRESS |
| M2 | Hybrid Data Intelligence & Federation Pipeline | Express `/api/spatial/catalog` & `/api/spatial/catalog/health`, health check auditor, backend DataGovernor integration | none | IN_PROGRESS |
| M3 | Hybrid DAG Spatial Intelligence & Execution Engine | Dual-mode planner refinement, DAG validator tool registration, zoning massing tool, grounded assertion verification | none | IN_PROGRESS |
| M4 | Contextual UI/UX Integration | Unified dossier panel in RightDetailDrawer Overview, floating Spatial Command Bar with geocoding and DAG dispatch | M1, M3 | PLANNED |
| M5 | Zoom-Gated Performance, Tile Caching & Security | Zoom 14+ enforcement, IndexedDB tile cache wiring in UnifiedMapContainer, .env.example cleanup, security test pass | none | IN_PROGRESS |
| E2E | E2E Testing Track | Requirement-driven test suite (Tiers 1-4), validation harness, TEST_INFRA.md, TEST_READY.md | none | IN_PROGRESS |

## Interface Contracts

### M1 (PropertySpatialContextService) ↔ M4 (RightDetailDrawer)
```typescript
export interface PropertySpatialDossier {
  propertyIdentity: {
    erfNumber: string;
    suburb: string;
    address: string;
    coordinates: [number, number];
    extentM2?: number;
    assembledAt: string;
  };
  statutoryPlanning: {
    zoningCode: string;
    zoningDescription: string;
    maxPermissibleHeightMeters: number;
    floorFactor: number;
    maxFloorSpaceCapM2: number;
    maxCoveragePercent: number;
    setbacks: { streetMeters: number; commonMeters: number; rearMeters: number };
    municipalValuationZar?: number;
    estimatedMonthlyRatesZar?: number;
    applicableRebateZar?: number;
    statutoryRatesBand?: string;
  };
  valuationHistory?: {
    lastRollValuationZar: number;
    previousRollValuationZar?: number;
    suburbMedianValuation2022Zar?: number;
    suburbMedianValuation2025Zar?: number;
    rollCycle: string;
  };
  environmentalContext: {
    weather?: WeatherContext;
    fireRisk?: FireRiskContext;
    seismicRisk?: SeismicRiskContext;
    earthObservation?: EarthObservationContext;
    floodVulnerabilityIndex?: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
    elevationAmslMeters?: number;
  };
  transportAccessibility: {
    transitScore: number;
    nearestMyCiTiStop?: { name: string; distanceMeters: number; routeCode?: string } | null;
    nearestMetrorailStation?: { name: string; distanceMeters: number; line?: string } | null;
    nearestTransitStop?: { name: string; distanceMeters: number; type: string } | null;
    busStopsCount500m: number;
    railStationsCount1000m: number;
    walkabilityAssessment: string;
  };
  compositeIntelligence: {
    compositeScore: number;
    primaryOpportunities: string[];
    primaryRiskFlags: string[];
  };
  provenanceTrail: DossierProvenanceItem[];
  advisoryDisclaimer: string;
}

export interface DossierProvenanceItem {
  layer: string;
  source: string;
  publisher: string;
  license: string;
  attribution: string;
  lifecycleState: 'LIVE' | 'STALE' | 'CACHED' | 'DEGRADED' | 'FALLBACK';
  retrievedAt: string;
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED';
  confidenceScore: number; // 0 - 100
  advisoryDisclaimer: string;
}
```

### M2 (Server Catalog Endpoint) ↔ M4 (Layer Discovery)
```typescript
// GET /api/spatial/catalog
export interface SpatialCatalogResponse {
  totalDatasets: number;
  lastAudited: string;
  datasets: SpatialCatalogItem[];
}

export interface SpatialCatalogItem {
  id: string;
  name: string;
  category: 'cadastre' | 'zoning' | 'valuation' | 'environmental' | 'transport' | 'infrastructure';
  provider: 'cct' | 'wcg' | 'open-meteo' | 'nasa' | 'usgs' | 'osm' | 'copernicus';
  serviceUrl: string;
  geometryKind: 'polygon' | 'point' | 'linestring' | 'raster' | 'table';
  license: string;
  attribution: string;
  status: 'ready' | 'degraded' | 'offline';
  lastChecked: string;
  latencyMs?: number;
}
```

### M3 (Agent Core Tools) ↔ Zoning Massing
```typescript
// Tool: zoning_envelope_massing
export interface ZoningEnvelopeInput {
  zoningCode: string;
  parcelAreaM2: number;
  streetBoundaryMeters?: number;
}

export interface ZoningEnvelopeOutput {
  permissibleHeightMeters: number;
  permissibleStoreys: number;
  floorFactor: number;
  maxFloorSpaceCapM2: number;
  maxFootprintM2: number;
  setbacks: { street: number; common: number; rear: number };
  evidence: EvidenceItem;
}
```
