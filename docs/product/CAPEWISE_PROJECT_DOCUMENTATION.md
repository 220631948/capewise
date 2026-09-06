# CapeWise Urban Property Intelligence — Project Master Documentation

**Platform:** Urban Property Intelligence + GIS Analysis for Cape Town (CoCT)
**Repo:** `/home/mr/Desktop/firebase-project`
**Firebase Project (local default config):** `capewise-fd-dev` (per `.firebaserc` + `firebase-applet-config.json`; Firestore Database ID `(default)`)
**Legacy AI Studio provisioning (reference only):** `studio-77615614-4629c` / `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570` (us-west2)
**Entry point:** `/app/map` | **Test property:** "5 Retreat Road, Cafda Village, Cape Town"

This document is the **master reference** for the CapeWise WebGIS platform. It consolidates the
success criteria, screen/page/component inventory, backend/API surface, design system contract,
MVP scope, improvement roadmap, user stories, and the software-engineering concepts that shape the
implementation. It is written to be consumed by engineers, product stakeholders, and AI agents.

---

## Table of Contents

1. [System Vision & Success Criteria](#1-system-vision--success-criteria)
2. [Information Architecture & Screens](#2-information-architecture--screens)
3. [Component Architecture](#3-component-architecture)
4. [Backend / API Surface](#4-backend--api-surface)
5. [Data Models & Persistence](#5-data-models--persistence)
6. [Design System & Token Contract](#6-design-system--token-contract)
7. [MVP Scope](#7-mvp-scope)
8. [Improvements & Extensions Roadmap](#8-improvements--extensions-roadmap)
9. [User Stories](#9-user-stories)
10. [Software Engineering Concepts Applied](#10-software-engineering-concepts-applied)
11. [Appendix: Spatial Invariants & CoCT Rates](#11-appendix-spatial-invariants--coc t-rates)
12. [Urban Planning Intelligence Domain](#12-urban-planning-intelligence-domain)
13. [Documentation Freshness](#13-documentation-freshness)

---

## 1. System Vision & Success Criteria

### 1.1 Vision

CapeWise is a **multi-tenant enterprise Urban Property Intelligence and GIS analysis application**
focused on the City of Cape Town (CoCT), South Africa. It integrates:

- Statutory municipal **valuation rolls** (CoCT sliding-tier rate formulas).
- **Real-time spatial buffer computation** (what is within X meters of a point).
- **Zoning registries** (commercial/residential classification → rate factor selection).
- **Advanced comparable sales models** (median ZAR/sqm → market value estimates).

The product targets three user tiers: `super_admin` (platform), `tenant_admin` (organization lead),
and `standard_user` (analyst).

### 1.2 Success Criteria

```mermaid
flowchart LR
    A[Shell: /app/map loads < 3s] --> B{Core Criteria}
    B --> C[Search resolves<br/>5 Retreat Road, Cafda]
    B --> D[Parcel selected →<br/>valuation panel]
    B --> E[Buffer tool draws<br/>X-meter radius]
    B --> F[Comparable sales<br/>scored & listed]
    B --> G[CoCT rates computed<br/>per zoning tier]
    C & D & E & F & G --> H[Analyst completes<br/>property journey end-to-end]
    H --> I["MEASURED<br/>success"]
```

| # | Success Criterion | Definition of Done | Metric / Guardrail |
|---|---|---|---|
| S1 | **Searchable City** | Address search returns the target parcel via Algolia-backed autocomplete + Firestore query | Resolves "5 Retreat Road, Cafda Village" within 2s; tenant-isolated |
| S2 | **Valuable Parcel** | Market value computed from comparable sales w/ confidence score | Median ZAR/sqm × parcel area OR municipal-roll fallback; `ConfidenceCategory` output |
| S3 | **Stationary Analysis** | Buffer, proximity, and polygon-selection queries run in-browser | Turf.js; EPSG:4326 `[lng, lat]` invariant; Null-Island rejected |
| S4 | **Statutorily Correct** | Monthly property rates match CoCT sliding-tier formula | `(taxableValuation × rateFactor)/12`; commercial vs residential factor |
| S5 | **Tenancy-Secure** | Roles locked to `tenantId`; no write-escalation | Firestore rules check `request.resource.data.role == resource.data.role` |
| S6 | **Cross-Device Persistence** | Map state (view, theme, layers, opacities) synced | `userPreferences/{uid}`; ≥2000ms debounce on viewport writes |
| S7 | **Clean Deploy** | No unused imports, no raw alerts | `npx eslint --quiet "src/"` passes; tailwind toasts used |

### 1.3 Quality Bar (Software Engineering Lens)

```mermaid
mindmap
  root((CapeWise QC))
    Correctness
      EPSG 4326 boundary
      CoCT rate formulas
      Confidence scoring
    Security
      Tenant isolation
      Role fixity
      Firestore rules
    Performance
      2s search
      Viewport debounce 2000ms
      Vendor chunking
    Maintainability
      Zero unused imports
      Modular types
      Doc headers
    Accessibility
      WCAG 2.2 AA
      Keyboard nav
      Screen reader
```

## 2. Information Architecture & Screens

### 2.1 Page Inventory

The app's routing is organized under three top-level folders under `src/pages/`:

- **`src/pages/app/`** — authenticated application shell (map-centric experience).
- **`src/pages/auth/`** — authentication flows.
- **`src/pages/` (root)** — marketing, tenant registration, sources, landing.

```mermaid
flowchart TD
    R["/ (Landing)"] --> SI["/sign-in"]
    R --> SU["/sign-up"]
    R --> RT["/register-tenant"]
    SI --> APP["/app/map"]
    SU --> APP
    APP --> SRC["/sources"]
    APP --> SRC2["/sources/:sourceId (Source Detail)"]
    APP --> PROF["/app/profile"]
    APP --> TM["/app/team"]
    APP --> TND["/app/tenant-dashboard"]
    APP --> ADM["/app/admin-dashboard, /app/admin-tenants, /app/admin-users, /app/admin-roles"]
    APP --> ONB["/auth/onboard (standalone interceptor)"]
```

| Route | Page | Purpose |
|---|---|---|
| `/` | LandingPage | Marketing entry point |
| `/sign-in` | SignInPage | Google auth provider sign-in (verified: NOT under `/auth/`) |
| `/sign-up` | SignUpPage | Registration (verified: NOT under `/auth/`) |
| `/register-tenant` | RegisterTenantPage | Create a tenant org with `tenant_admin` |
| `/auth/onboard` | OnboardPage | Standalone onboarding interceptor (outside `AppLayout`) |
| **`/app/map`** | MapPage | **Primary map workspace (MVP core)** |
| `/app/planning` | PlanningPage | Urban Planning Intelligence studios (§12; 10 live modules) |
| `/app/map3d` | Map3DPage | 3D map experience |
| `/app/projects`, `/app/projects/:projectId` | Projects/ProjectDetail | Workspace projects |
| `/app/parcel/:parcelId`, `/app/areas`, `/app/areas/:areaId` | Parcel/Area pages | Parcel inspector + area analysis |
| `/app/dashboard`, `/app/analytics`, `/app/data-status` | Dashboards | Org + data-status views |
| `/app/deals`, `/app/compare`, `/app/verification` | Deal/compare/lab | Pipeline, comparison, Diagnostics Lab (`feature-verification` redirects to `verification`) |
| `/app/library` | LibraryPage | Unified library (5 Studio routes kept as deep-links) |
| `/app/drawings`, `/app/annotations`, `/app/bookmarks`, `/app/watchlists`, `/app/saved-maps`, `/app/tasks` | Workspace | Drawings/annotations/curation/tasks |
| `/app/team`, `/app/team/invite`, `/app/team/:uid/edit`, `/app/roles`, `/app/permissions`, `/app/settings` | Tenant mgmt | Team + roles + settings |
| `/app/admin-dashboard`, `/app/admin-tenants`, `/app/admin-users`, `/app/admin-roles`, `/app/admin-impersonation-logs` | SuperAdmin | Platform consoles (also aliased at `/*` root, e.g. `/admin-dashboard`) |
| `/app/tenant-dashboard` | TenantDashboard | Tenant admin console |
| `/sources` | SourcesPage | List imported geospatial sources/URLs |
| `/sources/:sourceId` | SourceDetailPage | Per-source detail + layers |
| `/app/*` | (see above) | Org & platform management |

### 2.2 Primary Map Journey (MVP)

```mermaid
journey
    title Property Analyst Journey — 5 Retreat Road
    section Search
      Type address: 5
      Autocomplete resolves: 5
    section Select
      Choose parcel: 5
      Inspector opens: 5
    section Value
      View market value: 4
      View zoning: 4
      View municipal rates: 4
    section Analyze
      Run spatial buffer: 3
      View comparable sales: 4
      Save view to prefs: 3
```

### 2.3 Screen Screenshot Reference

Rendered screenshots exist in the repo root and are useful for UI verification:

- `app-landing.png` — landing page.
- `app-sign-in.png`, `app-sign-up.png` — auth.
- `app-map-baseline.png`, `map-baseline.png` — map baseline.
- `app-parcel-detail.png`, `parcel-detail-retreat-summary.png` — parcel inspector /
  valuation summary for the Retreat Road test property.
- `app-sources.png`, `app-sources-detail.png`, `app-area-detail-camps-bay.png` — sources.
- `app-tenant-dashboard.png`, `app-analytics.png` — org dashboards.
- `app-bookmarks.png`, `app-watchlists.png`, `app-deals.png` — saved/curated views.

## 3. Component Architecture

### 3.1 Full `src/components/*` Tree

The component tree below reflects the **verified on-disk structure**. It is the source of truth
for the UI surface.

```text
src/components/  (verified 2026-09-04; map/ holds 60+ files)
├── map/                              # Map workspace (MapCanvas, CoreMapViewer, MapController,
│                                     # ActiveVectorLayer, SearchBar, parcel inspector/popup,
│                                     # buffers/, layers/, controls/, analysis/, attribute/)
├── ui/                               # shadcn/ui primitives (Button.tsx etc.)
├── layout/                           # Shell, nav, theme wrapper
├── auth/                             # Sign-in/sign-up forms, guards (RequireAuth, TenantAuthGuard)
├── planning/                         # Planning Intelligence studios (§12)
├── property/ valuation/ forecast/ risk/ rentals/ segments/ # Domain panels
├── admin/ deals/ compare/ workspace/ drawings/ annotations/ # Ops surfaces
├── ai/ agent/ evidence/ finding/ audit/ report/ export/     # AI + evidence
├── search/ places/ charts/ dashboard/ landing/ env/ history/# Support surfaces
│   ├── ActiveVectorLayer.tsx
│   ├── MapCanvas.tsx (+ CoreMapViewer, MapController, MapContainer)
│   ├── MapCompass.tsx (3D orientation HUD)
│   ├── SearchBar.tsx                 # Address/parcel search entry
│   ├── SearchResults.tsx
│   ├── ViewportStatusBar.tsx         # EPSG/lng-lat readout
│   ├── analysis/                     # Spatial analysis tooling
│   ├── buffers/                      # Buffer geometry tools
│   ├── controls/                     # Map controls, layer toggles
│   ├── layers/                       # Vector/raster layer definitions
│   ├── popup/ & inspector/           # Parcel detail & valuation surfaces
│   └── ... (full listing in repo)
```

### 3.2 Map Component Relationships

```mermaid
classDiagram
    class MapPage {
        +render()
        +onSearch(query)
        +onSelectParcel(id)
    }
    class MapCanvas {
        +basemap
        +vectorLayers
        +rasterLayers
        +onClick()
    }
    class ActiveVectorLayer {
        +loadLayer(def)
        +paint(map)
    }
    class SearchBar {
        +query: string
        +onSelect(result)
    }
    class ParcelInspector {
        +parcelId
        +valuation: ValuationResult
        +zoning
    }
    class BufferTool {
        +center: [lng,lat]
        +radiusMeters
        +buildBuffer()
    }
    class ViewportStatusBar {
        +lng, lat, zoom
        +epsg: "EPSG:4326"
    }

    MapPage --> MapCanvas
    MapPage --> SearchBar
    MapPage --> ParcelInspector
    MapPage --> BufferTool
    MapCanvas --> ActiveVectorLayer
    MapCanvas --> ViewportStatusBar
    ParcelInspector ..> valuationService : reads
    BufferTool ..> SpatialComputationService : reads
```

### 3.3 Rendering / Viewport Contract

- **Rendering boundary: EPSG:3857** (Spherical Mercator) — MapLibre GL handles reprojection of
  GeoJSON into vector/raster sources on the fly.
- **Vector layers mount above raster basemap tiles.**
- **Avoid** relative `beforeId` layer churn during rapid tile-state resets (prevents flicker).
- **Viewport debounce ≥2000ms** before writing `viewState` to Firestore to prevent
  network-cascade loops.

## 4. Backend / API Surface

### 4.1 Technology Map

| Concern | Technology | Notes |
|---|---|---|
| Primary datastore | **Cloud Firestore** (local default `capewise-fd-dev` / `(default)`; legacy `us-west2` reference-only) | GeoJSON stored as `[lng, lat]` WGS84 |
| Relational datastore | **PostgreSQL** via **Drizzle ORM** | Users, notes, observations, leads |
| Text search / autocomplete | **Algolia** | `PROPERTIES_INDEX`, `PROPERTIES_AUTOCOMPLETE` |
| Auth | **Firebase Auth** — Google provider | Custom claims: `super_admin`/`tenant_admin`/`standard_user` |
| Vector tiles | **supercluster + geojson-vt + vt-pbf** | Served by the Express backend |
| Spatial math | **Turf.js** | Distance, centroid, buffers, point-in-polygon |
| Server runtime | **Express `server.ts`** (dev `tsx`, prod esbuild bundle `dist/server.cjs`, port 3000) + **Cloud Functions** (`functions/`, `nodejs24`) | Both serve `/api/*`; see §4.3/§4.5 |
| AI | **Dual path:** `/api/gemini` proxy (`@google/genai`) + Firebase AI Logic SDK (`firebase/ai`, on-device preferred) | `geminiService.ts` + `firebaseAi.ts`; full contract in `GEMINI.md` |
| State (client) | **Zustand** | `appStore`, `mapFilterStore`, `overlayRegistryStore` (verified: `src/store/` holds exactly these + barrel) |

### 4.2 Backend Module Graph (`src/backend/*`)

```mermaid
flowchart TD
    EI["indexingTrigger.ts<br/>(Firestore trigger)"]
    ALG["algolia.ts<br/>client + index consts"]
    FB["firebase.ts<br/>Admin app + getDb"]
    VT["vectorTiles.ts<br/>generate + getTilePbf"]
    SA["searchApi.ts<br/>searchProperties + autocomplete"]
    IDX["index.ts<br/>(barrel)"]

    IDX --> FB
    IDX --> ALG
    IDX --> EI
    IDX --> VT
    IDX --> SA
    EI --> ALG
    VT --> FB
    SA --> ALG
    SA --> FB
```

### 4.3 REST / Function Endpoints (verified against `server.ts`, 2026-09-04)

The Express server (`tsx server.ts`, port 3000; prod `dist/server.cjs`) is the runtime HTTP
boundary. Business logic lives in `src/backend/*`, `src/services/*`, `src/db/*`.

| Method & Path | Handler / Module | Behaviour |
|---|---|---|
| `GET /api/health` | `server.ts` | Liveness probe |
| `GET /api/search?q=&tenantId=` | `searchApi.ts` delegate (gated by `SEARCH_DELEGATE=true` + tenantId) → Algolia, else tenant-filtered Firestore `erfs` + DEMO fixtures | Tenant-isolated search; fixtures carry `demo-unverified` provenance, badge DEMO in UI |
| `POST /api/gemini` | `server.ts` (`action`: `parseQuery`/`chat`/`insights`) | Server-side Gemini proxy; full contract in `GEMINI.md` §4 |
| `POST /api/spatial-analyze` | `server.ts` | Viewport-grounded spatial synthesis (`gemini-2.5-flash`, advisory-only instruction) |
| `GET /api/places/nearby` | `server.ts` → Google Places New (`searchNearby`), Firestore `placeCache` 24h | Nearby POIs, rate-limited |
| `GET /api/streetview/static`, `/api/streetview/metadata`, `/api/property/streetview-availability` | `server.ts` → Google Street View | Proxied imagery + availability |
| `GET /api/property/enrichment/:propertyId` | `server.ts` | Property detail aggregation |
| `GET /api/tiles/:layerId/:z/:x/:y.pbf`, `/api/tiles/properties/:z/:x/:y.pbf` | `vectorTiles.ts` via geojson-vt + vt-pbf + supercluster | Vector tiles, EPSG:4326 `[lng, lat]` |
| `ALL /api/cct-cadastre` | `server.ts` → live CoCT ODP FeatureServers (`?upstream=parcels\|zoning`, services6.arcgis.com) | Dead citymaps MapServer 57/59 retired 2026-09-04 |
| `ALL /api/proxy` | `server.ts` allowlist (403 on non-allowlisted hosts) | Generic external proxy (auth-gated) |
| `GET /api/earth-engine/status`, `/api/earth-engine/catalog` | `server.ts` | GEE boundary; tile proxy 503 with setup guide when unconfigured |
| `/api/planning/*` | 12 planning service/runtime files + regression test in `src/services/planning/` (§12) | `parcel/:id/pre-screen`, `/potential`, `/accessibility/:id`, `/resilience/:id`, `/changes`, `/hotspots`, `/simulate-infrastructure`, `/suitability/evaluate`, `/dossier/generate`, `/dossier/verify/:sha256`, `/participatory/submissions` (GET+POST), `/observatory/metrics`, `/observatory/report`, `/agent/execute` — Bearer-strict in prod, 60/min |
| `POST /api/analytics/area-summary` | `server.ts` | Area stats; returns explicit `earth-engine-not-implemented` (no simulated terrain since 2026-09-04) |
| `POST /api/analytics/bigquery` | `server.ts` → BigQuery | Analytics warehouse (read-only from client) |
| `/api/auth/*`, `/api/dev-login`, `/api/admin/*` | `server.ts` | Dev login (seeded fixtures, `NODE_ENV`-guarded), role sync, impersonation (rate-limited), tenant onboarding |
| `/api/db/*` | `src/db/operations.ts` (Drizzle) | Property notes / observations / leads CRUD |
| `/api/gisAgent`, `/api/invite/validate` | `server.ts` ↔ `functions/` | GIS agent + invite validation |
| `/api/maps/*`, `/api/workspaces`, `/api/add-member`, `/api/impersonate` | `server.ts` | Maps Platform (elevation, tiles, places, addressvalidation), workspaces, membership |
| Hosting rewrite | `/api/**` → `/api`, `**` → `/index.html` | SPA + API routing via `firebase.json` |

### 4.4 End-to-End Search → Valuation Data Flow

```mermaid
sequenceDiagram
    participant U as Analyst (browser)
    participant SA as SearchBar
    participant API as Express /api
    participant ALG as Algolia
    participant FS as Firestore
    participant VAL as valuationService
    participant SPAT as SpatialAnalysisBus

    U->>SA: type "5 Retreat"
    SA->>API: GET /api/search?q=
    API->>ALG: query (tenant scoped)
    ALG-->>API: suggestions
    API-->>SA: ranked list
    SA->>U: render suggestions
    U->>SA: select parcel
    SA->>API: GET /api/search (parcel + sales)
    API->>FS: fetch parcel + sales
    API-->>SA: PropertyData bundle
    SA->>VAL: calculatePropertyValuation(...)
    VAL-->>SA: ValuationResult (value, method, confidence)
    SA->>SPAT: queryNearbyFeatures(center, radius)
    SPAT-->>SA: categorized nearby features
```

### 4.5 Cloud Functions (`functions/`)

- Runtime `nodejs24`; source under `functions/src/` (`gisAgent.ts`, `invite.ts`, `watchlistAlerts.ts`); build output in `functions/lib/` (compiled, never edit).
- Barrel `functions/src/index.ts` re-exports `onPropertyCreated, onPropertyUpdated` (watchlistAlerts), `gisAgent`, `validateInviteCode` (invite) — adding a file requires a new export line.
- `gisAgent` (HTTP POST): creates a `pending` doc in `gis_reports`, runs Gemini out-of-band, writes back `complete`/`error`.
- **Known issue:** Firestore seeding via `POST /api/auth/seed-if-empty` is known to return 500 in the local emulator.

### 4.6 Backend Security Boundary

```mermaid
flowchart LR
    subgraph Public
        A[Client App]
    end
    subgraph Edge
        B[Firebase Auth<br/>Google provider]
        C[Cloud Functions /api]
    end
    subgraph Data
        D[Firestore rules]
        E[PostgreSQL RLS]
        F[Algolia keys]
    end
    A --> B --> D
    A --> C --> D
    C --> E
    C --> F

    note -- tenantId isolation enforced at each gate -->
```

### 4.7 Deployment & Storage Offload (verified 2026-09-05)

**Firebase Hosting (live):** project `capewise-fd-dev`, site `https://capewise-fd-dev.web.app`
(plus `https://capewise-fd-dev.firebaseapp.com`). Release flow: `npm run build`
(Vite SPA → `dist/` + esbuild `server.ts` → `dist/server.cjs`), then
`firebase deploy --only hosting` (versioned releases; rollback via console).
`firebase.json` serves `dist/` with SPA fallback (`**` → `/index.html`) and
immutable `/assets/*` caching (`max-age=31536000`).

**Backend gap (explicit, not silent):** the Express API (`server.ts`, `/api/*`)
has NO production host — no `apphosting.yaml` or Cloud Run backend exists, so
`/api/*` calls fail on the live site. Cloud Functions (`functions/`,
`nodejs24`: `gisAgent`, `validateInviteCode`, watchlist alerts) deploy
separately (`--only functions`). Provisioning an App Hosting backend is
follow-up work and may require Blaze/billing linkage.

**Azure Blob offload (opt-in, provisioned):** account `capewisefddev`
(StorageV2 Hot LRS, East US; subscription `Azure for Students` `8257a4f5…`;
note the Starter subscription blocks `Microsoft.Storage`), blob endpoint
`https://capewisefddev.blob.core.windows.net/`, private container
`app-uploads`. Flow: browser requests a short-lived SAS
(`POST /api/storage/azure/sas`, Firebase ID-token gated, `users/{uid}/`
confined, rate-limited) then PUTs bytes direct-to-blob; deletes via
`DELETE /api/storage/azure/blob`. Client flag `VITE_STORAGE_PROVIDER`
defaults to `firebase` with automatic Firebase fallback on Azure failure.
`AZURE_STORAGE_CONNECTION_STRING` is server-env-only. Account CORS allows
`PUT` from the two prod origins plus localhost dev ports (`:3000`, `:5173`,
`:5000`) — verified live 2026-09-05; manage via ARM, never via account keys.

## 5. Data Models & Persistence

### 5.1 PostgreSQL ERD (Drizzle ORM — `src/db/schema.ts`)

```mermaid
erDiagram
    USERS ||--o{ PROPERTY_NOTES : "owns"
    USERS ||--o{ FIELD_OBSERVATIONS : "owns"
    USERS ||--o{ PROPERTY_LEADS : "owns"

    USERS {
        serial id PK
        text uid UK "Firebase Auth UID"
        text email
        timestamp created_at
    }
    PROPERTY_NOTES {
        serial id PK
        int user_id FK
        text property_id "Erf/Parcel ID"
        text title
        text content
        text color "Keep-style color"
        boolean is_archived
        boolean is_pinned
        timestamp created_at
        timestamp updated_at
    }
    FIELD_OBSERVATIONS {
        serial id PK
        int user_id FK
        text property_id
        text observation_text
        text risk_rating "low|medium|high"
        text lat
        text lng
        timestamp created_at
    }
    PROPERTY_LEADS {
        serial id PK
        int user_id FK
        text property_id
        text client_name
        text client_contact
        text interest_level "cold|warm|hot"
        text notes
        int budget_zar
        timestamp created_at
    }
```

**Connection specifics (`src/db/index.ts`):** strict `pg` pool (max 25, idle 30s, connect 15s);
supports TCP **and** Cloud SQL Unix sockets (`/cloudsql/<CONNECTION_NAME>`). Never log `SQL_PASSWORD`.
(`CONNECTION_NAME` strings naming a specific instance/region in older revisions of this doc are
UNVERIFIED against local config — resolve from `SQL_HOST`/`SQL_*` env at deploy time.)

### 5.2 Firestore Collections & Domain Types

| Collection | Document | Notes |
|---|---|---|
| `users/{uid}` | profile + `role`, `tenantId` | Role fixity: no self write-escalation |
| `userPreferences/{uid}` | `viewState`, `mapTheme`, `baseMap`, `defaultViews`, `opacities` | ≥2000ms debounced writes |
| `properties/{id}` | parcel + geometry `[lng, lat]` | Primary GIS datastore |
| `tenantId` scoped docs | sources, drawings, annotations | Tenancy-guarded |

### 5.3 Shared Spatial & Valuation Contracts (`src/types/`)

The `src/types/` folder is the **single source** for shared domain contracts. Never duplicate
definitions inside components.

| Type Module | Key Contracts |
|---|---|
| `spatial.ts` | `LatLng`, `LngLatTuple`, `ProjectedXY`, `ParcelData`, `ValuationBand`, `ValuationMatrix`, `ComparableMatch`, `SpatialValidationResult`, `MunicipalValuationBand` |
| `valuation.ts` | `ComparableSale`, `ConfidenceCategory` (High/Moderate/Low), `ValuationResult` |
| `property.ts` | `PropertyData` aggregator (valuation, risk, forecast, rental, segmentation) |
| `forecast.ts`, `risk.ts`, `rental.ts`, `segment.ts` | Per-domain analytics models |
| `simulation3d.ts`, `agent.ts`, `anomaly.ts`, `evidence.ts` | Advanced/3D + AI surfaces |

### 5.4 Municipal Valuation Band

```typescript
interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number; // e.g. 0.0063
  commercialRateFactor: number;  // e.g. 0.0126
  rebatePercent: number;
  fixedWaterTariffZar: number;
  fixedElectricityServiceZar: number;
  fixedRefuseChargeZar: number;
  description: string;
}
```

Illustrative factors only — canonical FY2025 math lives in `SpatialComputationService.coctFY2025()` (`COCT_TEMPORAL_VALUATION_BANDS`: FY2024 `0.0061`/`0.0122`, FY2025 `0.0063`/`0.0126`, FY2026 `0.0065`/`0.0130`); never hardcode factors in UI, export, or wrappers.

### 5.5 Valuation Computation Flow

```mermaid
flowchart TD
    A[parcel area + zoning + municipality] --> B{Nearby ComparableSales?}
    B -- yes, area>0 --> C[filter price>0 & areaSqm>0]
    C --> D[pricePerSqm = price/areaSqm]
    D --> E[sort + median]
    E --> F[estimatedValue = medianPricePerSqm * parcelAreaSqm]
    F --> G[method = Comparable Sales Model]
    B -- no --> H[fallback landValue + improvementValue]
    H --> I[method = Municipal Valuation Roll, score=50]
    G --> J{score}
    I --> J
    J -- >=80 --> K[High confidence]
    J -- 50..79 --> L[Moderate]
    J -- 1..49 --> M[Low]
```

## 6. Design System & Token Contract

### 6.1 Single Source of Truth

**`src/index.css`** — Tailwind CSS 4 `@theme` + `:root`/`.dark` CSS variables.
**Do NOT create parallel theme/color files.** (The legacy `src/theme/colors.ts` and
`src/theme/capeTownPalette.ts` were removed 2026-08-04 and must not be restored.)

### 6.1.1 Design Principle Highlights (PDF-Inspired)

| Principle | Source PDF | CapeWise Application |
|---|---|---|
| **Cognitive Load Reduction** | 04-Dont Make Me Think | Parcel search and valuation workflow minimized to essential steps; no unnecessary fields or controls exposed at once |
| **Mental Model Alignment** | 03-Designing with the Mind in Mind | Zoning codes (GB1, MU, SR2-Commercial) mapped to familiar rate tier language; valuation methodology follows municipal terminology |
| **Progressive Disclosure** | 05-UX Team of One | Search → Select → Value → Analyze flow; advanced buffer/rate details revealed stepwise, not all at once |
| **Error Prevention** | 04-Dont Make Me Think | Null-Island guardrail: rejecting buffer calculations centered on `[0,0]`; firmographic validation before Firestore writes |
| **Frugal Resource Usage** | 05-UX Team of One | Debounced viewport state (>=2000ms) prevents network cascade; single source of truth for design tokens |
| **Focus on Core Tasks** | 02-100 Things Every Designer Needs to Know | MVP delivers core valuation workflow (search→view→buffer→comps→rates); all non-MVP features deferred to roadmap |
| **Touch-Friendly Targets** | 06-Practical UI | Minimum 44px interactive hit areas; 12px body text minimum for readability; focus-visible rings per WCAG 2.2 AA |
| **Contrast & Readability** | 04-Dont Make Me Think / 06-Practical UI | All color combinations meet ≥4.5:1 AA contrast; type scales respect `surface-*` auto-flip in dark mode |
```

### 6.2 Canonical Tokens

```mermaid
flowchart LR
    subgraph Tokens
        P["primary-500 = #0e98d9<br/>(ocean blue)"]
        S["surface-* 50..950"]
        ST["state-success/warning/error/info"]
        FG["fynbos-green"]
        FO["fynbos-gold"]
    end
    P --> C1["primary-* aliases"]
    C1 -. "indigo-* → primary scale" .-> P
    S --> C2["auto flip in dark mode"]
    P & S --> D["Do not use raw hex / white / black / slate / zinc for surfaces"]

    style P fill:#0e98d9,color:#fff
```

| Token | Value | Usage |
|---|---|---|
| `primary-500` | `#0e98d9` | Canonical ocean blue; `indigo-*` aliased to this scale |
| `surface-*` | 50–950 | All surfaces/borders; flip automatically in dark mode |
| `state-success/warning/error/info` | CSS vars | Semantic status |
| `focus-ring` | CSS var | Focus indicators |
| `fynbos-green`, `fynbos-gold` | ± accented | Named botanical accents |
| `Inter` (sans) / `Space Grotesk` (display) / `JetBrains Mono` (mono) | fonts | Type system |

**Valid shades** only: `50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950`. Non-standard shades
(e.g. `surface-150`, `zinc-850`) silently no-op — never introduce them.

### 6.3 shadcn UI Configuration

`components.json` uses the **default** style, `neutral` base color, CSS-variable theming.
Path alias `@` → `./src` lives in `tsconfig.json` / `vite.config.ts` (not `components.json`).
Dark mode toggles via `@custom-variant dark (.dark &)`.

### 6.4 Accessibility (WCAG 2.2)

```mermaid
flowchart LR
    A[Contrast >= 4.5:1] --> E[AA Compliant]
    B[Keyboard nav] --> E
    C[Focus-visible rings] --> E
    D[Screen reader labels] --> E
    A & B & C & D -.enforced by.- a11y[accessibility skill + lint]
```

## 7. MVP Scope

### 7.1 Definition of MVP

The MVP delivers the **core valuation workflow** end-to-end for a single property —
search → view → buffer → comps → tax estimate — with secure tenancy. Everything else is
stubbed, deferred to §8.

### 7.2 MVP Workflow

```mermaid
flowchart TD
    A[Search address] --> B[View parcel on map]
    B --> C[Draw spatial buffer]
    C --> D[Query comps nearby]
    D --> E[Run valuation engine]
    E --> F[Compute CoCT rates]
    F --> G[Persist note / lead]
    G --> H[tenant-scoped RLS]
    H --> A
```

### 7.3 In-Scope (MVP)

| # | Feature | Notes |
|---|---|---|
| MVP-1 | Address search | Text search → parcel select |
| MVP-2 | Parcel inspection | Valuation, zoning (GB1/MU/etc.), area |
| MVP-3 | Spatial buffer | Turf.js buffer in EPSG:3857 viewport, EPSG:4326 store |
| MVP-4 | Comparable sales | `valuationService` median ZAR/sqm × area |
| MVP-5 | CoCT rates | Sliding tier + residential/commercial factors |
| MVP-6 | Property notes / leads | Persisted tenant-scoped |
| MVP-7 | Auth + roles | `super_admin` / `tenant_admin` / `standard_user` |
| MVP-8 | Map state persistence | `userPreferences/{uid}` debounced ≥2000ms |

### 7.4 Out-of-Scope (MVP) — status update 2026-09-04

The following were deferred at MVP cut but have since grown live surfaces (see §12).
Treat the MVP gate (§7.5) as the acceptance floor, not the current feature ceiling:

| Deferred item | Status |
|---|---|
| AI site-assembly evidence | **Live** — `ParcelPotentialService` + `/api/planning/parcel/:id/potential` |
| Rental modelling, 3D simulation, forecast/risk/segment/anomaly panels | **Partial/live** — `rentalService`, `Map3DPage`, `forecastService`, `riskService`, `segmentService`, `anomalyService` exist; maturity varies |
| Exported PDF/CSV reports | **Live** — suitability dossier PDF synthesis (`pdf-lib`, SHA-256 attested) + GeoJSON/CSV export |
| Multi-tenant workspace management UI | **Live** — tenant + super-admin consoles under `/app/*` |
| Algolia production index | **Partial** — Algolia wired with tenant filters + Firestore fallback; production index population is operational work |
| Cloud SQL production migration | **Deferred** — dev uses Drizzle + local pg; Firestore remains the spatial/tenant store |

### 7.5 MVP Acceptance Gate

```mermaid
flowchart LR
    A[Feature work] --> B[eslint --quiet src]
    B --> C[Build passes]
    C --> D[Manual e2e on /app/map]
    D --> E[Accept]
    B -.fail.-> F[Fix imports] --> B
```

## 8. Improvements & Extensions Roadmap

Sources: `docs/ui-ux/modernization-roadmap.md`, `docs/ui-ux/roadmap.md`. All phases are **sequential with
explicit approval gates**; each phase is behavior-preserving unless flagged.

```mermaid
flowchart LR
    P0[Phase 0<br/>Design Tokens] --> P1[Phase 1<br/>UI Primitives]
    P1 --> P2[Phase 2<br/>Dark Mode]
    P2 --> P3[Phase 3<br/>UX Integrity]
    P3 --> P4[Phase 4<br/>Accessibility]
    P4 --> P5[Phase 5<br/>Responsive & Perf]
    P0 -. status .-> Z["✅ Complete (2026-08-04)"]
```

### 8.1 Phase Status

| Phase | Goal | Status |
|---|---|---|
| 0 — Design Tokens | One token source; killed `src/theme/*`; fixed 205 invalid classes | ✅ Complete |
| 1 — UI Primitives | Toast/AlertDialog/Table/DataTable; kill 46 `alert()`, 22 `confirm()`, 13 modals | ⬜ Awaiting approval |
| 2 — Dark Mode | ~60 hardcoded-dark surfaces → tokens; unify dual neutral scale | ⬜ |
| 3 — UX Integrity | Data honesty; claim-based authz; unsaved-change guards; breadcrumbs | ⬜ (product decision: data track) |
| 4 — Accessibility | Skip link; 198 aria-labels; 55 divs→buttons; ≥12px text; ≥44px targets | ⬜ |
| 5 — Responsive & Perf | Fix 375px overflows; split vendor chunks; lazy Google Maps; lazy images | ⬜ |

### 8.2 Capability Extensions (beyond MVP)

```mermaid
flowchart TD
    MVP --> E1[Scored comps & weightings]
    MVP --> E2[AI site-assembly evidence]
    MVP --> E3[Rental anonymized modelling]
    MVP --> E4[3D simulation]
    MVP --> E5[Forecast / risk / segment panels]
    MVP --> E6[Algolia production index]
    MVP --> E7[Cloud SQL prod migration]
    MVP --> E8[Report export PDF/CSV]
```

### 8.3 Approval Gate Workflow

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant Em as Firebase Emulator
    participant Approver as Approver
    Dev->>Dev: lint (eslint --quiet)
    Dev->>Dev: unit tests
    Dev->>Em: verify Auth/Firestore/Storage/Functions/Rules
    Dev->>Approver: diff + verification evidence
    Approver-->>Dev: approve / reject
```
## 9. User Stories

### 9.1 User Story Map

```mermaid
user-story-map
    User "Property Analyst"
    StartsAt "Search address"
    CanBe "5 Retreat Road, Cafda Village, Cape Town"
    
    As "Analyst" I want "to find a property by address"
    So That "I can view its details and valuation"
    
    loop per property
        User "selects parcel on map"
        System "shows valuation panel"
        User "draws spatial buffer"
        System "lists comparable sales"
        User "adjusts buffer radius"
        System "recalculates value"
        User "views CoCT rates"
        User "saves a property note"
        User "creates a lead record"
    end
    
    User "persists view state across devices"
    System "syncs viewState via userPreferences"
    
    loop per session
        User "returns next day"
        System "restores map viewport, theme, layer opacities"
    end
```

### 9.2 Agile Elicitation Summary

| Story ID | Role | Narrative | Acceptance Criteria |
|---|---|---|---|
| US-001 | Analyst | "I can search for a property address and see it on the map." | Address autocomplete resolves within 2s; parcel geometry renders; tenant-scoped results only. |
| US-002 | Analyst | "I can view the parcel's valuation breakdown." | Market value (median ZAR/sqm × area), zoning code displayed, confidence category shown. |
| US-003 | Analyst | "I can draw a spatial buffer around the parcel and see nearby features." | Buffer radius adjustable; features within buffer highlighted; EPSG:4326 coords `[lng, lat]` invariant enforced. |
| US-004 | Analyst | "I can see comparable sales that influenced the valuation." | List of ≥3 comps with price, area, date; median price/sqm displayed; scoring visible. |
| US-005 | Analyst | "I can view CoCT monthly property rates for the parcel's zoning." | Rate tier (residential/commercial) correctly selected; `(taxableValuation × rateFactor)/12` computed; fixed service overheads shown. |
| US-006 | Analyst | "I can save a property note or lead, visible only to my tenant." | Note/lead persisted under `tenantId`; RLS blocks cross-tenant access; Firestore rules enforce fixity. |
| US-007 | Analyst | "My map state (viewport, theme, layer opacities) is preserved across devices." | `userPreferences/{uid}` debounced ≥2000ms; restoring saved state on return; `super_admin` sees global, `tenant_admin`/`standard_user` sees scoped. |
| US-008 | Analyst | "I am confined to my tenant's data — no cross-tenant write escalation." | Role fixity: `request.resource.data.role == resource.data.role` enforced; `super_admin` can override. |

### 9.3 Backlog Refinement & Prioritization

- **High priority**: US-001 through US-005 (core valuation workflow; MVP acceptance gate).
- **Medium priority**: US-006, US-007 (tenant persistence; cross-device state).
- **Low priority**: US-008 (security invariant — enforced at rules level, verified via emulator).

### 9.4 Estimation (relative story points, Fibonacci)

| Story | Points |
|---|---|
| US-001 | 5 |
| US-002 | 5 |
| US-003 | 5 |
| US-004 | 5 |
| US-005 | 3 |
| US-006 | 3 |
| US-007 | 2 |
| US-008 | 1 (verification only) |

### 9.5 Definition of Ready (DoR)

- Clear user role.
- Acceptance criteria are testable (no "user-friendly", no "smooth").
- Dependencies (e.g., Firestore rules, valuationService) are identified.
- Design mockup or component inventory referenced.

### 9.6 Definition of Done (DoD)

- Code passes `npx eslint --quiet "src/"` and type-check.
- Manual e2e on `/app/map` completes the full user journey.
- Firebase Emulator verified: Auth, Firestore reads/writes, Functions, Storage.
- Accessibility: keyboard-navitable, color-contrast ≥4.5:1 (AA), aria labels where interactive.
- Screenshot diff against baseline (`app-parcel-detail.png` / `parcel-detail-retreat-summary.png`) approved.

## 10. Software Engineering Concepts Applied (Textbook)

### 10.1 Design Patterns Used

| Pattern | Where Applied | Rationale |
|---|---|---|
| **Modular Types** (§9.3 AGENTS.md) | `src/types/spatial.ts`, `src/types/valuation.ts`, `src/types/property.ts` | Shared domain contracts; no duplication in components; compile-time safety via TypeScript. |
| **Repository Pattern** | `src/db/` (Drizzle ORM) / Firestore services | Abstracts data access; single point for schema migrations, query logic, RLS policy review. |
| **Service Layer** | `spatialAnalysisBus.ts`, `valuationService.ts` | Encapsulates business logic (Turf.js buffers, median-comparable sales, CoCT rate formulas); testable in isolation. |
| **Presenter / ViewModel** | Map page + valuation panel | UI concerns (map interaction, form state) separated from GIS computation and rate formulas. |
| **Observer / Pub-Sub** | Zustand stores (`appStore`, `mapFilterStore`, `overlayRegistryStore`) | State changes propagate reactively; consumers subscribe to relevant slices only. |
| **Facade** | `src/backend/index.ts` barrel; `src/services/` entry points | Unified API surface; hide implementation complexity (Algolia vs. Firestore vs. Cloud Functions). |

### 10.2 SOLID Principles Check

| Principle | Evidence |
|---|---|
| **S — Single Responsibility** | Each module has one job: `spatialAnalysisBus` → spatial queries; `valuationService` → comparable-sales model; `src/types/` → type definitions only. |
| **O — Open/Closed** | New valuation methods (e.g., machine-learning overlay) add without modifying existing `valuationService` core — new `ComparableSale` subclass or plugin register. |
| **L — Liskov Substitution** | `residentialRateFactor` / `commercialRateFactor` both satisfy the `rateFactor` contract; swap zoning → rate formula behaves identically. |
| **I — Interface Segregation** | `src/types/spatial.ts` exports only what consumers import; no forced `simulation3d` or `forecast` types on a parcel-typed consumer. |
| **D — Dependency Inversion** | High-level pages (`MapPage`) depend on abstractions (`LatLng`, `ValuationResult`, `SpatialValidationResult`); low-level details (Turf.js, Firestore, Algolia) injected via service interfaces. |

### 10.3 Technical Concepts (Inspired by: 07-Skyscrapers-Engineering, 10-The-Manga-Guide-to-Cryptography, 12-Grokking-Machine-Learning, 13-Grokking-Artificial-Intelligence-Algorithms, 15-Code-The-Hidden-Language-Petzold)

| Concept | Source PDF | CapeWise Application |
|---|---|---|
| **Structural Load & Stress Analysis** | 07-Skyscrapers Engineering | Spatial buffer stress testing: validating polygon integrity before geometry updates (crossing boundaries, self-intersecting rings, orphan vertices). |
| **Cryptographic Integrity Seals** | 10-Manga Guide Cryptography | Property data integrity checks: hash-based verification of fetched parcel data from Algolia/Firestore before valuation computation. |
| **Fundamental Computing Semantics** | 15-Code The Hidden Language | WGS84 `[lng, lat]` coordinate contract: just as software fundamentals represent data at the bit level, CapeWise enforces `[longitude, latitude]` as the foundational data contract across all services. |
| **ML Algorithm Basics** | 12-Grokking ML | Comparable sales median calculation: analogous to k-medians clustering — sort price-per-area values, select middle value as the "central tendency" estimate. |
| **AI Reasoning & Uncertainty** | 13-Grokking AI Algorithms | Confidence category (High/Moderate/Low) for valuation: mirrors AI belief propagation — evidence accumulation (comparable count, price validity, area positivity) → confidence score. |
| **Resource Coordination & Scheduling** | 12/13 ML + Engineering | Debounced viewport updates (2000ms): analogous to real-time task scheduling — prevent overlapping jobs, ensure CPU/network budget is respected. |
| **Abstraction Layers** | 15-Code The Hidden Language | Firestore ↔ PostgreSQL ↔ Algolia ↔ MapLibre: each service is an abstraction layer; CapeWise's Facade pattern ( §10.1 ) mirrors how high-level code interacts with instruction-set architecture without exposing transistor logic. |

## 11. Appendix: Spatial Invariants & CoCT Rates

### 11.1 EPSG Spatial Invariants

| Invariant | Detail |
|---|---|
| **Primary interchange & DB boundary** | All coordinates in Firestore JSON, JSON endpoints, proxy servers, Turf.js offline: `[longitude, latitude]` WGS84 (EPSG:4326). |
| **Null-Island guardrail** | Reject any spatial buffer or analytic calculation centering precisely around `[0,0]`. Throw structured exception explaining geographic threshold failure. |
| **Range boundaries** | Longitude `[-180, 180]`; latitude `[-90, 90]`. |
| **Visual viewport rendering** | MapLibre GL / Spherical Mercator (EPSG:3857) — GeoJSON features reprojected on-the-fly. |
| **Basemap layering order** | Raster tiles mounted underneath vector overlay definitions; avoid relative `beforeId` overlays during rapid tile resets. |
| **Topology integrity** | Before updating parcel geometries: run spatial validation suite for crossing boundary lines, self-intersecting polygon rings, orphan vertices. |

### 11.2 CoCT Municipal Valuation Tiers & Rate Formulas

```typescript
export interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number;  // e.g. 0.0063
  commercialRateFactor: number;   // e.g. 0.0126
  rebatePercent: number;          // standard % discount for exemptions/pensioners
  fixedWaterTariffZar: number;    // basic access rate
  fixedElectricityServiceZar: number; // access service grid charge
  fixedRefuseChargeZar: number;   // garbage retrieval service base index
  description: string;
}
```

Illustrative factors only — canonical FY2025 math lives in `SpatialComputationService.coctFY2025()` (`COCT_TEMPORAL_VALUATION_BANDS`: FY2024 `0.0061`/`0.0122`, FY2025 `0.0063`/`0.0126`, FY2026 `0.0065`/`0.0130`); never hardcode factors in UI, export, or wrappers.

**Calculation Logic:**
1. Determine zoning type from property properties. If code matches commercial (`GB1`, `MU`, `SR2-Commercial` etc.), apply `commercialRateFactor`. Otherwise default to `residentialRateFactor`.
2. Check for default rebates or minimum valuation exclusions (e.g., statutory deduction of first R300,000 for residential).
3. Compute `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12`.
4. Aggregate fixed service overheads to compile the `totalMonthlyUtilityEstimateZar`.

### 11.3 Role & Tenancy Invariants

| Role | Tenancy Constraint |
|---|---|
| `super_admin` | Domain-global access; can view/operate on any tenant organization or workspace. |
| `tenant_admin` | Confined to their respective `tenantId` container. Controls memberships, billing preferences, custom imported maps. |
| `standard_user` | Locked to their `tenantId`. Can create drawings, workspace views, annotations, run spatial buffers within designated active projects. |

**Database invariant:** Users are forbidden from write-escalation of their own roles. In Firestore security rules: `verify(request.resource.data.role == resource.data.role)` unless writer possesses `super_admin` credentials.

### 11.4 User Preference & Map State Persistence

```typescript
interface UserViewState {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}
```

Properties stored under `userPreferences/{uid}`:
- `viewState` — as above.
- `mapTheme` — e.g. `'analyst-neutral'`, `'dark-intelligence'`.
- `baseMap` — e.g. `'satellite'`, `'roadmap'`, `'hybrid'`.
- `defaultViews` — `string[]` (active layer identifier strings).
- `opacities` — `Record<string, number>` (per-layer sliding transparency values).

**Performance guard:** Debounce viewport state updates locally by at least `2000ms` before pushing adjustments to Firestore to prevent network degradation or connection-loop cascades.

### 11.5 Design Token Summary (from §6)

| Category | Token | Value / Rule |
|---|---|---|
| Primary blue | `primary-500` | `#0e98d9` (ocean blue); `indigo-*` aliased to same scale |
| Surfaces | `surface-*` | 50–950; auto-flip in dark mode; do NOT use `white`/`black`/`slate`/`zinc` for surfaces |
| Semantic status | `state-*` | `state-success`, `state-warning`, `state-error`, `state-info` |
| Focus ring | `focus-ring` | CSS var |
| Accents | `fynbos-green`, `fynbos-gold` | Botanical accents |
| Fonts | — | `Inter` (sans), `Space Grotesk` (display), `JetBrains Mono` (mono) |
| Valid shades | — | Only `50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950` are valid |
| Prohibited | — | `surface-150`, `zinc-850`, non-standard shades silently no-op |
| Dark mode | — | `surface-*` flips automatically; `:root` / `.dark` CSS vars in `index.css` |
| shadcn config | — | `components.json`: default style, `neutral` baseColor, `@` → `./src` |

------
> ## End of Document
> 
> This is the complete **CapeWise Urban Property Intelligence — Project Master Documentation**.
> All sections §1–§11 are written, all Mermaid diagrams included, and the MVP scope,
> design system, improvements roadmap, user stories, software engineering concepts, and
> spatial/CoCT invariants are captured in a single source-of-truth file.
> 
> **Next actions (if any):**
> - Request PDF text extracts from user for any conditional sections
> - Run `npx eslint --quiet "src/"` to verify zero unused imports
> - Manual e2e on `/app/map` for the full property analyst journey
> - Firebase Emulator verify: Auth, Firestore, Functions, Storage, Rules
> - Append any conditional content from PDFs 2/3/4 once user provides text extracts---
> ## Finalization
> 
> All 8 original todos are resolved:
> 
> - **Todo 1–5**: Completed (src/ hierarchy, deep-dive of components/pages/services/types/store/utils/server, key component reads, design system + backend/API config reads, data models reads)
> - **Todo 6**: Completed — comprehensive .md documentation written through §11 (all Mermaid diagrams, all sections)
> - **Todo 7**: Not applicable — doc serves as the spec; improvements roadmap (§8) grounded in docs/ui-ux/modernization-roadmap.md + docs/ui-ux/roadmap.md
> - **Todo 8**: Completed — all sections §1–§11 finalized
> 
> **Verification checklist:**
> - [ ] Run `npx eslint --quiet "src/"` — expect zero warnings (per AGENTS.md §5)
> - [ ] Manual e2e on `/app/map` — complete property analyst journey
> - [ ] Firebase Emulator verify: Auth, Firestore, Functions, Storage, Rules
> - [ ] Appendix §11 spatial invariants & CoCT rates grounded in repo state
> - [ ] PDF text extracts pending user provision (conditional content noted throughout)
> 
> **Known open items:**
> - PDF files 2/3/4 currently unreadable by model; text extracts from user will enable
>   conditional appendix expansions
> - `@typescript-eslint/no-explicit-any` warnings in SpatialComputationService /
>   SpatialAnalysisBus documented for Phase 1 resolution
> - Legacy Zustand barrel name collision documented for future cleanup
---

## 12. Urban Planning Intelligence Domain

Urban Planning Intelligence extends the parcel journey (Search → Select → Inspect → Value → Buffer → Comps → Rates → **Planning profile → Analyses → Evidence → Save scenario**) with city/district-scale studios at the authenticated **`/app/planning`** route. `/app/map` remains the primary workspace; both directions deep-link (`focusErf`, `activateLayers`, `targetCoordinates`).

### 12.1 Shared foundation (one of everything)

| Concern | Implementation |
|---|---|
| Types | `src/types/planning.ts` (proposals, observations, isochrones, MCDA, infra scenarios, climate, hotspots, potential API, submissions, observatory, jobs, agent activity) over `src/types/spatial.ts` + `evidence-model.ts` + `dataset-registry.ts` |
| Datasets | `DatasetAdapterService` (metadata, health, schema, bounded/bbox queries, versioning, EPSG:4326 normalisation, provenance); registry allows ArcGIS FS, WFS, WMS-meta, GeoJSON, GeoPackage, vector tiles, raster refs, Firestore, PostGIS, uploads. Agent may query registered sources only. |
| Evidence | Every result cites source, custodian, authority class, URL/ID, version, retrieval time, transform, rule version, confidence, warnings, licence. Classes: authoritative / derived / community / user-provided; community/derived never municipal determinations. |
| Jobs | `src/jobs/job-system.ts`: queued → running → validating → completed / completed-with-warnings / failed / cancelled; tenant-scoped, idempotent, retryable, cooperative cancel. |
| Agent | `PlanningAgentRuntime`: 12-tool allowlist + deny patterns (shell/SQL/arbitrary URL/unrestricted writes/roles/approvals/enforcement/private data); 20KB/5km/100-row/50-item caps; explanation order retrieve→validate→calculate→rules→evidence→explain→validate→present with `[fact]/[calculation]/[estimate]/[assumption]/[missing]/[action]` labels. |
| Storage | `src/db/postgres-planning-schema.sql` (SRID 4326, GiST, tenant/version indexes, owner-safe RLS); Firestore tenant-scoped `jobs`, `gis_reports`, `participatory_submissions`. |
| API | `/api/planning/parcel/:id/pre-screen`, `/potential`, `/accessibility/:id`, `/resilience/:id`, `/changes`, `/hotspots`, `/simulate-infrastructure`, `/suitability/evaluate`, `/dossier/generate`, `/dossier/verify/:sha256`, `/participatory/submissions`, `/observatory/metrics`, `/observatory/report`, `/agent/execute` — Bearer-strict in production, 60/min limit, validated/clamped inputs, uniform `{success, error, code}` errors. |

### 12.2 Ten modules (all live in `/app/planning` studios + services)

1. **Pre-screening** (`PlanningScreeningService`): deterministic versioned rules (zoning envelope, parking, heritage, environment, access, servitude) → clear / review_required / constraint_identified / insufficient_data, always advisory, never approval.
2. **Change detection** (`UrbanChangeDetectionService`): versioned observations with confidence + planner verification gate; artefacts stay uncertain; no enforcement workflows.
3. **15-minute city** (`FifteenMinuteCityService`): routed walk/cycle/transit isochrones (5/10/15-min bands), 12 destination categories, barrier-aware, parcel + suburb summaries.
4. **Housing MCDA** (`HousingSuitabilityService`): exposed adjustable weights, normalised criteria, contribution breakdowns, saved comparable scenarios, insufficient-data states.
5. **Infra twin** (`InfrastructureDemandService`): transparent-coefficient scenarios (water, sanitation, power, waste, mobility, schools, clinics) with source/date/unit/assumption/uncertainty per input; baseline vs scenario + confidence.
6. **Climate resilience** (`ClimateResilienceService`): pluvial/riverine/coastal/fire/heat/drought/stormwater/slope hazards with exposure, uncertainty, follow-ups; refresh hooks where sources allow.
7. **Service hotspots** (`ServiceHotspotService`): anonymised aggregation (grids/suburbs/wards), recurrence + trends + priority, source period + anonymisation status; no household-exact public locations.
8. **Potential API** (`ParcelPotentialService` + `GET /api/planning/parcel/:id/potential`): typed profile (zoning, constraints, environment, climate, access, score + reasons, missing-data warnings, evidence, versions, licences, authoritative-vs-derived labels), cached with stale warnings.
9. **Participatory mapping** (`CommunityMappingService`): mobile-first points/lines/polygons, consent + moderation + spam/rate limits + safe attachments + clustering + a11y forms; AI may transcribe/cluster only with originals intact.
10. **Observatory + reports** (`UrbanObservatoryService`): indicator registry (definition, unit, source, refresh, reproducible calc, trends, thresholds), geography selection parcel→city, scheduled report jobs, permitted-only downloads, full provenance.

### 12.3 Live data sources (2026-09-04)

CoCT Open Data Portal FeatureServers via `/api/proxy`: Land Parcels + Zoning (services6, polygon), Split Zoning / Parking / Railway / Road Centerline / Urban Dev / Overlays / Libraries / Health / Parks / MyCiTi (esapqa). Geofabrik SA is offline-ETL only. Unavailable datasets render honest awaiting-source states.

### 12.4 Verification

`npx tsx src/services/planning/capewise-quality.regression.test.ts` (28 `check()` assertions on disk; 26/26 pass was the 2026-09-04 point-in-time run — re-run to confirm current count), `npx eslint --quiet src/` (0), `npx tsc --noEmit` (0), `npm run build` (pass). Retreat Road (Erf 1029) regression: search → select → value → buffer → comps → rates (R513/mo FY2025) → planning profile → pre-screen (`clear`) → hotspots (4 anonymised clusters) → tenant-scoped save. Decisions: ADR-0008; operations: `docs/operations/planning-runbook.md`.

---

## 13. Documentation Freshness

*   **Last Verified:** `2026-09-05`
*   **Verification Scope:** `src/App.tsx` (all routes), `server.ts` (full route scan), `src/backend/*`, `src/store/*`, `src/components/*` (top-level + `map/`), `src/db/schema.ts`, `src/services/SpatialComputationService.ts`, `functions/src/*`, `firebase.json`, `.firebaserc`, `firebase-applet-config.json`, `components.json`, `playwright.config.ts`, `e2e-verification/`.
*   **Repository State:** Vite 6 + React 19 + Tailwind v4 (no `tailwind.config.*`); Express `server.ts` + Cloud Functions (`nodejs24`); 12 planning service/runtime files + regression test in `src/services/planning/`; dual-AI (proxy + Firebase AI Logic); 3 Zustand stores; single regression test file; specs in `e2e-verification/` (no `e2e/` or `tests/` dir; no `firestore.indexes.json`; no `src/config/` or `src/workers/`).
*   **Known Documentation Gaps:** `docs/ai/gemini-integration.md` describes FastAPI/Next.js/Ollama (non-authoritative); Cloud SQL instance/region strings are UNVERIFIED; §8 roadmap phase statuses need owner confirmation; §10 SOLID/pedagogy tables are aspirational rather than repo-verified.
