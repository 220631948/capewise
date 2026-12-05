<!--
FILE: docs/architecture/data-source-inventory.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Data Source Inventory — CapeWise Codebase

> **Generated:** 2026-09-06 | **Repo baseline:** React 19 + Vite ^8.3.5 + Tailwind v4 + Express 5

## 1. Geospatial Providers (GeospatialProviderRegistry)

Four providers registered in `src/services/geospatialProviders/GeospatialProviderRegistry.ts`:

| Provider | Class | Upstream | Auth | Status |
|---|---|---|---|---|
| CoCT ArcGIS | `CityOfCapeTownProvider` | `services6.arcgis.com/nyYfO9SxHU2ChQd9` | Token-free (public) | ✅ Live |
| Western Cape Gov | `WesternCapeProvider` | `gis.westerncape.gov.za` | Token-free | ✅ Live |
| Earth Engine | `EarthEngineProvider` | Server-proxied `/api/earth-engine/*` | Requires GCP project + EE API enabled | ⛔ Not configured |
| Open GeoJSON | `OpenGeoJsonProvider` | Arbitrary GeoJSON/OGC endpoints | None | ✅ Available |

## 2. CURATED_OPEN_DATASETS (openDataCatalogService.ts)

16 datasets registered in `src/services/openDataCatalogService.ts`:

| ID | Category | Geometry | Source | Features |
|---|---|---|---|---|
| `cct-cadastre-parcels` | cadastre | polygon | CoCT ODP | ~680,000 parcels |
| `cct-zoning-map` | zoning | polygon | CoCT ODP | ~45,000 zones |
| `cct-property-valuations` | valuation | polygon | CoCT ODP | ~680,000 valuations |
| `cct-service-requests` | services | point | CoCT ODP | ~320,000 C3 notifications |
| `cct-suburb-water-billing` | services | polygon | CoCT ODP | ~750 suburbs |
| `cct-air-quality-pm10` | environmental | point | CoCT ODP | 18 stations |
| `cct-myciti-stations` | infrastructure | point | CoCT ODP | ~1,450 stops |
| `cct-parking-zones` | infrastructure | polygon | CoCT ODP | ~120 zones |
| `cct-health-facilities` | civic | point | CoCT ODP | 159 clinics |
| `cct-public-libraries` | civic | point | CoCT ODP | 102 libraries |
| `cct-public-parks` | civic | polygon | CoCT ODP | ~5,800 park zones |
| `wcg-provincial-cadastre` | cadastre | polygon | WCG Gov | ~1,200,000 features |
| `cct-property-disposals` | valuation | table | CoCT ODP | ~450 records |
| `cct-building-approvals` | zoning | table | CoCT ODP | ~180,000 records |
| `cct-stormwater-drainage` | infrastructure | line | CoCT ODP | ~25,000 features |
| `cct-electrical-network` | infrastructure | line | CoCT ODP | ~40,000 features |

### Key field reference (agent tools need these)

- **Parcels:** `ERF_NO`, `SUBURB`, `ZONING_CODE`, `OBJECTID`
- **Zoning:** `ZONE_CODE`, `ZONE_DESC`, `SCHEME_NAME`
- **Valuations:** `ERF_NO`, `MARKET_VALUE_ZAR`, `CATEGORY_VALUE`
- **Service Requests:** `NOTIFICATION_TYPE`, `SUBURB`, `CREATION_DATE`, `STATUS`
- **Water Billing:** `SUBURB`, `CONSUMPTION_KL`, `BILLING_ZAR`, `BILLING_MONTH`

## 3. Server-side API Routes (server.ts — 85 routes)

### Spatial / Geo APIs
- `POST /api/proxy` — egress allowlist proxy for ArcGIS/external services
- `POST /api/cct-cadastre` — CoCT parcels/zoning via live ODP FeatureServers
- `POST /api/spatial-analyze` — Turf.js spatial analysis
- `GET /api/tiles/:layerId/:z/:x/:y.pbf` — dynamic MVT generation
- `GET /api/maps/tiles/:session/:z/:x/:y` — session-scoped vector tiles
- `GET /api/places/nearby` — Google Places nearby search
- `GET /api/streetview/static` — Google Street View static imagery
- `POST /api/maps/solar` — solar panel analysis
- `POST /api/maps/routes` — Google Directions route computation

### AI / Agent APIs
- `POST /api/gemini` — Gemini AI spatial reasoning
- `POST /api/gisAgent` — GIS Agent report generation (pending/processing/complete)
- `POST /api/planning/agent/execute` — planning agent execution

### Planning Intelligence APIs
- `POST /api/planning/parcel/:id/pre-screen` — parcel pre-screening
- `GET /api/planning/parcel/:id/potential` — development potential
- `GET /api/planning/accessibility/:id` — walkability/accessibility scores
- `GET /api/planning/resilience/:id` — climate resilience
- `GET /api/planning/changes` — planning change tracking
- `GET /api/planning/hotspots` — hotspot detection
- `POST /api/planning/simulate-infrastructure` — infrastructure simulation
- `POST /api/planning/suitability/evaluate` — suitability evaluation
- `POST /api/planning/dossier/generate` — dossier PDF generation (SHA-256 attested)
- `GET /api/planning/dossier/verify/:sha256` — cryptographic verification

### Valuation APIs
- `POST /api/valuation/anomaly-scan` — valuation anomaly detection
- `POST /api/valuation/appeal/generate-packet` — appeal packet generation

### Analytics APIs
- `POST /api/analytics/area-summary` — area analytics (no GEE values)
- `POST /api/analytics/bigquery` — BigQuery analytics queries

### Earth Engine APIs
- `GET /api/earth-engine/status` — EE availability check
- `GET /api/earth-engine/catalog` — EE catalog listing

### Auth / Tenant APIs
- `POST /api/auth/dev-login`, `/api/auth/status` (public, returns status ok without user oracle, VQ-004), `/api/auth/seed-if-empty`
- `POST /api/admin/create-user`, `/api/admin/invite`, `/api/admin/force-password-reset`
- `POST /api/impersonate`, `/api/stop-impersonation`
- `POST /api/register-tenant`, `/api/onboard`, `/api/add-member`

### Storage APIs
- `POST /api/storage/azure/sas` — Azure Blob SAS mint (Firebase-auth gated)
- `DELETE /api/storage/azure/blob` — Azure Blob delete

### Database APIs
- `POST /api/db/sync-user` — Firestore ↔ SQL user sync
- `GET/POST/DELETE /api/db/property-notes/:propertyId`
- `GET/POST /api/db/field-observations/:propertyId`
- `GET/POST /api/db/property-leads/:propertyId`

## 4. Cloud Functions (Firebase)

- `functions/src/gisAgent.ts` — `gis_reports` pending→processing→complete pattern
- Deployed as Cloud Function (nodejs24); polls Firestore `gis_reports` collection

## 5. Client-side Data Services

| Service | File | Data |
|---|---|---|
| `SpatialComputationService` | `src/services/SpatialComputationService.ts` | CoCT valuation bands, `coctFY2025()` |
| `EvidenceFindingService` | `src/services/EvidenceFindingService.ts` | Evidence items, spatial findings, research briefs |
| `SpatialCommandBar` (NL) | `src/components/ai/SpatialCommandBar.tsx` | NL→`parseSpatialQuery` via Gemini |
| `GisAgentPanel` | `src/components/ai/GisAgentPanel.tsx` | NL→`/api/gisAgent`→Firestore polling |
| `EvidenceWorkbench` | `src/components/evidence/EvidenceWorkbench.tsx` | Evidence review surface |
| `AgentExecutionDrawer` | `src/components/agent/AgentExecutionDrawer.tsx` | Agent execution UI |

## 6. Client-side Data Stores (Zustand)

| Store | State |
|---|---|
| Map state | Viewport, layers, filters |
| Workspace state | Active project, workspaces |
| UI state | Panels, modals, selections |

## 7. External Services (configured / available)

| Service | Config | Status |
|---|---|---|
| Google Gemini AI | `GEMINI_API_KEY` (server env) | ✅ Live |
| BigQuery | `@google-cloud/bigquery` | ✅ Configured |
| Firebase Auth + Firestore | `firebase-admin` | ✅ Live |
| Azure Blob Storage | `capewisefddev` account, SAS mint | ✅ Live |
| Google Maps/Places | Server-side APIs | ✅ Configured |
| Algolia Search | `algoliasearch` client | ✅ Configured |
| PostGIS | `src/db/postgres-planning-schema.sql` | ⛔ Status unknown |

## 8. Data Source Access Patterns

```
┌─────────────────────────────────────────────────────────────┐
│                    CLIENT (React SPA)                        │
│  SpatialCommandBar → parseSpatialQuery → map filters         │
│  GisAgentPanel → POST /api/gisAgent → Firestore polling     │
│  OpenDataPortal → queryOpenDatasetGeoJson → map layers      │
└──────────────────────┬──────────────────────────────────────┘
                       │ HTTP (Vite proxy)
┌──────────────────────▼──────────────────────────────────────┐
│                    SERVER (Express 5)                        │
│  /api/proxy → egress allowlist → upstream services          │
│  /api/cct-cadastre → CoCT ODP FeatureServers                │
│  /api/gemini → @google/genai → Gemini API                   │
│  /api/gisAgent → Firestore gis_reports (pending→complete)   │
│  /api/tiles/* → geojson-vt → MVT PBF                        │
│  /api/earth-engine/* → @earthengine/api (NOT CONFIGURED)    │
│  /api/analytics/bigquery → @google-cloud/bigquery           │
└──────────────────────┬──────────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────────┐
│                    UPSTREAM SERVICES                         │
│  services6.arcgis.com (CoCT ODP) — parcels/zoning/values    │
│  esapqa.capetown.gov.za (CoCT hosted layers)                │
│  gis.westerncape.gov.za (WCG provincial cadastre)           │
│  earthengine.googleapis.com (NOT ENABLED)                   │
│  bigquery.googleapis.com (batch analytics)                   │
│  firestore.googleapis.com (gis_reports, user prefs)         │
└─────────────────────────────────────────────────────────────┘
```

## 9. Gaps & Open Questions for Agent Integration

1. **No MCP tool registry exists** — all 85 routes are raw Express; agent-core needs `Tool[]` wrapper definitions
2. **No evidence-backed NL pipeline** — SpatialCommandBar uses Gemini directly; no provenance tracking
3. **Earth Engine blocked** — STAC/COG approach needed for remote sensing (NDVI, land cover)
4. **PostGIS status unknown** — schema exists in `src/db/postgres-planning-schema.sql`; owner says provisioned
5. **No agent execution loop** — GisAgentPanel does simple polling; no iterative plan→execute→observe→reflect cycle
6. **No analysis object persistence** — Tier 1 (Analysis Objects) and Tier 2 (Sealed Findings) not implemented in Firestore
7. **No per-tenant budget tracking** — agent runs have no cost estimation or quota enforcement
8. **GIS Agent route (`/api/gisAgent`) is async via Cloud Function** — agent-core needs synchronous or streaming execution model
