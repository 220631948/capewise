<!--
FILE: docs/architecture/project-map.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Project Map — CapeWise Urban Property Intelligence

Last verified: `2026-09-04` (Vite ^8.3.5, Express `server.ts` route scan, `src/` listing).

## Module Tree (Top-Level, verified on disk)

```
/
├── server.ts                          # Express API proxy (port 3000) + prod SPA server
├── package.json                       # Scripts: dev (tsx), build (vite+esbuild), start, lint
├── vite.config.ts                     # Vite ^8.3.5 SPA config (React + Tailwind v4, vendor chunking)
├── eslint.config.js / eslint.config.ts  # Duplicate lint configs (reconcile to one)
├── tsconfig.json                      # TS 5.8 (`@/*` → `src/*`)
├── index.html                         # Vite root HTML
├── firebase.json / .firebaserc / firebase-applet-config.json  # Hosting+emulators; local project capewise-fd-dev
├── firestore.rules / storage.rules    # Security boundaries
├── functions/                         # Firebase Cloud Functions (separate package, nodejs24)
│   ├── package.json
│   └── src/
│       ├── index.ts                   # Barrel: onPropertyCreated/onPropertyUpdated, gisAgent, validateInviteCode
│       ├── gisAgent.ts / invite.ts / watchlistAlerts.ts
│       └── ... (lib/ = compiled output, never edit)
├── public/                            # Static assets served by Vite
├── e2e-verification/                  # Playwright specs (3 files; NOT e2e/)
├── src/
│   ├── main.tsx                       # React 19 root mount (+ ErrorBoundary, SW, env banner)
│   ├── App.tsx                        # Routing shell + tenant guards (see routes below)
│   ├── index.css                      # **DESIGN TOKENS** (Tailwind v4 @theme + :root/.dark)
│   ├── components/                    # admin, ai, agent, map (60+), planning, property, valuation, ui, ...
│   ├── contexts/                      # Auth, Workspace, Theme, Compare, ConnectionHealth, Impersonation, OverlayRegistry, Environmental (+ useLayerPreferences, useProfile)
│   ├── store/                         # Zustand: appStore, mapFilterStore, overlayRegistryStore (+ index)
│   ├── hooks/                         # 53 custom hooks (data, debounce, map, auth)
│   ├── pages/                         # Root (Landing, SignIn/Up, RegisterTenant, Sources) + app/ (35 files) + auth/ (OnboardPage)
│   ├── lib/                           # firebase.ts bootstrap, safeFirestore.ts write facade, firebaseAi.ts (dual-AI), tenancy.ts, algolia.ts, arcgis.ts
│   ├── services/                      # SpatialComputationService, valuationService, geminiService, planning/ (13 files), ...
│   ├── source_connectors/             # CoCT ArcGIS + external feed clients (cctOpenDataClient.ts)
│   ├── backend/                       # algolia.ts, firebase.ts, indexingTrigger.ts, searchApi.ts, vectorTiles.ts (+ index.ts barrel)
│   ├── db/                            # Drizzle ORM (schema, index, operations, drizzle.config)
│   ├── types/                         # 22 type modules (spatial.ts canonical for spatial/valuation)
│   ├── contracts/ fixtures/ jobs/ layouts/ registry/ server/ sources/ utils/  # Support areas
│   └── (NO src/config/, NO src/workers/ — prior claims STALE)
└── .github/workflows/                 # ci.yml (lint→tsc→build, Node 22), codeql.yml
```

## Key Modules

| Module | Responsibility | Entry Point | Key Dependencies | Risk/Hotspot |
|---|---|---|---|---|
| `server.ts` | Express API proxy for `/api/*` + prod SPA server; CoCT cadastre, Gemini, Algolia, Places, Earth Engine, planning, admin, db endpoints | `npm run dev` (`tsx`), `dist/server.cjs` (prod) | express, `@google/genai`, firebase-admin, BigQuery, geojson-vt, vt-pbf, drizzle-orm, express-rate-limit | HIGH — ~60 routes; dev/prod bundle drift |
| `src/App.tsx` | Tenant-aware routing shell; lazy pages; `RequireAuth`/`TenantAuthGuard`; `/app/planning`, map3d, parcel/area, deals, compare, verification, library, team/roles, admin suites | `src/main.tsx` | react-router, providers, `@vis.gl/react-google-maps` | HIGH — route dedup rule (redirects, never delete) |
| `src/main.tsx` | React 19 root mount + global providers | `index.html` `#root` | react-dom, `App`, `index.css` | LOW |
| `src/index.css` | **Sole source of design tokens** — Tailwind v4 `@theme` + `:root`/`.dark` CSS variables | build-time import | tailwindcss v4 | HIGH — parallel theme files forbidden |
| `src/lib/firebase.ts` | Firebase client SDK bootstrap (Auth, Firestore, Storage, emulator-aware; reads `firebase-applet-config.json`) | imported by features | firebase/*, `safeFirestore`, `adminEmails` | HIGH — single bootstrap |
| `src/lib/safeFirestore.ts` | **Mandated write facade** — auth-ready writes, sanitise, retry, error normalisation | imported by all writers | firebase/firestore, AuthContext, firestoreUtils/Retry | HIGH — all writes funnel here |
| `src/lib/firebaseAi.ts` | Dual-AI: Firebase AI Logic SDK (PATH A, on-device preferred) + `/api/gemini` proxy (PATH B) | `geminiService.ts` | `firebase/ai`, `safeFirestore` | MEDIUM — do not remove proxy path |
| `src/db/index.ts` + `schema.ts` + `operations.ts` | `pg` pool + Drizzle client; users/propertyNotes/fieldObservations/propertyLeads; CRUD ops | `server.ts` `/api/db/*` | drizzle-orm, `pg` | MEDIUM — never log SQL_PASSWORD |
| `src/services/SpatialComputationService.ts` | CoCT FY2024-26 bands + `coctFY2025()` canonical; EPSG:4326↔3857 math; Turf validity; comparables ranking; guarded buffers | imported by panels/hooks | `@turf/turf`, `types/spatial` | HIGHEST — statutory math + any-debt |
| `src/services/planning/*` | 13-file planning suite (screening, change, 15-min city, MCDA, infra, climate, hotspots, potential, participatory, observatory, agent runtime, dataset adapter + regression test) | `/app/planning`, `/api/planning/*` | spatial types, evidence-model, dataset-registry | HIGH — advisory-only boundaries |
| `src/types/*` | 22 type modules — single source for shared domain contracts (`spatial.ts` canonical) | imported everywhere | none (pure types) | HIGH — type drift breaks call sites |
| `src/components/map/*` | MapLibre + Deck.gl map view (MapCanvas, CoreMapViewer, MapController), layers, buffers, inspector | `MapPage` | maplibre-gl, deck.gl, turf | HIGH — `beforeId` churn forbidden |
| `src/components/planning/*` | Planning studios UI | `PlanningPage` | planning services | MEDIUM |
| `src/components/admin/*` | super_admin / tenant_admin consoles | admin routes | tenancy, Firestore | MEDIUM — role gates |
| `src/contexts/*` | React provider tree (Auth, Workspace, Theme, Compare, ConnectionHealth, Impersonation, OverlayRegistry, Environmental) | `App.tsx` | firebase, Firestore | MEDIUM |
| `src/store/*` | Zustand stores (`appStore` largest, cross-cutting UI state) | subscribed slices | zustand | HIGH — `appStore` cascade |
| `src/hooks/*` | 53 custom hooks (data, debounce, map, auth) | components | services, store | LOW (individually) |
| `src/pages/*` | Route components (lazy; 35 app files + root + auth/OnboardPage) | `App.tsx` routes | services, contexts | LOW |
| `src/source_connectors/cctOpenDataClient.ts` | CoCT ArcGIS Open Data Portal connector (parcels, zoning, valuation roll) | `/api/cct-cadastre`, planning | fetch, EPSG:4326 | MEDIUM — upstream liveness |
| `functions/src/index.ts` | Cloud Functions barrel (see tree) | Functions runtime (`lib/index.js`) | firebase-functions | MEDIUM — keep barrel pure |
| `src/backend/*` | Server-side helpers: `searchApi.ts` (filtered geo search), `algolia.ts`, `vectorTiles.ts` (PBF), `indexingTrigger.ts`, `firebase.ts` (Admin) | `server.ts` | algoliasearch, firebase-admin | MEDIUM — single-implementation seam |

## Dependency Hotspots

1. **`src/store/appStore.ts`** — Zustand hub referenced by virtually every screen; mutations cascade widely.
2. **`src/lib/firebase.ts`** — Single bootstrap for all Firebase SDKs; changes ripple to auth/firestore/functions/storage.
3. **`src/lib/safeFirestore.ts`** — All writes funnel here; tightly coupled to tenancy rules.
4. **`src/types/spatial.ts`** — Imported by every map, buffer, and projection module; type drift breaks many call sites.
5. **`src/services/SpatialComputationService.ts`** — Couples CoCT valuation tiers + Turf + projection. Hot path for any property analysis.

## External Dependencies

- **Firebase** — Auth, Firestore (local default `capewise-fd-dev`/`(default)`; legacy `ai-studio-...`/`us-west2` reference only), Functions (`nodejs24`), Storage.
- **Google Maps Platform** — Places API, Maps JS API (key via `VITE_GOOGLE_MAPS_PLATFORM_KEY` / `GOOGLE_MAPS_PLATFORM_KEY`).
- **Gemini AI (dual path)** — `/api/gemini` + `/api/spatial-analyze` proxy (`@google/genai`, `GEMINI_API_KEY` server-only) and Firebase AI Logic SDK (`firebase/ai`, `VITE_FIREBASE_AI_*`); `functions/gisAgent` writes `gis_reports`.
- **Google Earth Engine** — `/api/earth-engine/status|catalog`; tile proxy 503 when unconfigured (no simulated terrain values).
- **CoCT ArcGIS Open Data Portal** — Live parcels/zoning FeatureServers (services6.arcgis.com) via `/api/cct-cadastre?upstream=parcels|zoning` + `/api/proxy` allowlist; `cctOpenDataClient`.
- **Algolia** — Property search via `/api/search` and `src/backend/algolia` + `searchApi.ts` (tenant filters; Firestore fallback with DEMO fixtures).
- **BigQuery** — Analytics warehouse (`POST /api/analytics/bigquery`; read-only from client).

## API Surface (Express `server.ts` — verified route scan 2026-09-04)

| Route | Purpose |
|---|---|
| `GET /api/health` | Liveness probe. |
| `ALL /api/proxy` | Allowlisted external proxy (403 on off-list hosts; SSRF-hardened 2026-09-04). |
| `ALL /api/cct-cadastre[?upstream=parcels\|zoning]` | Live CoCT ODP FeatureServers (dead citymaps MapServer retired). |
| `GET /api/search` | Tenant-isolated search (Algolia delegate when `SEARCH_DELEGATE=true`, else Firestore `erfs` + DEMO fixtures). |
| `POST /api/gemini` | Server-side Gemini proxy (`parseQuery` → `gemini-3-flash-preview`; chat/insights; thinking → `gemini-3.1-pro-preview`). |
| `POST /api/spatial-analyze` | Viewport-grounded synthesis (`gemini-2.5-flash`, advisory-only). |
| `GET /api/places/nearby`, `/api/streetview/*`, `/api/property/*` | Google Places + Street View + enrichment. |
| `GET /api/tiles/:layerId/:z/:x/:y.pbf`, `/api/tiles/properties|traffic/...` | Vector tiles (EPSG:4326 `[lng, lat]`), supercluster + geojson-vt + vt-pbf. |
| `GET /api/map/style-config`, `/api/maps/*` | Map style + Maps Platform (elevation, tiles, places, addressvalidation). |
| `/api/auth/*`, `/api/dev-login`, `/api/impersonate`, `/api/admin/*` | Dev login (seeded, NODE_ENV-guarded), role sync, impersonation (rate-limited), onboarding. |
| `/api/db/*` | Drizzle-backed notes/observations/leads CRUD. |
| `/api/planning/*` (14) | `parcel/:id/pre-screen`, `/potential`, `/accessibility/:id`, `/resilience/:id`, `/changes`, `/hotspots`, `/simulate-infrastructure`, `/suitability/evaluate`, `/dossier/generate`, `/dossier/verify/:sha256`, `/participatory/submissions`, `/observatory/metrics`, `/observatory/report`, `/agent/execute` (Bearer-strict prod, 60/min). |
| `POST /api/analytics/area-summary|bigquery` | Area stats (explicit EE-unimplemented, no fake terrain) + BigQuery. |
| `GET /api/earth-engine/status|catalog` | GEE boundary endpoints. |
| `POST /api/gisAgent`, `/api/invite/validate`, `/api/workspaces`, `/api/add-member` | Agent/invite/workspace/membership. |
| Hosting rewrite | `/api/**` → `/api`, `**` → `/index.html` (`firebase.json`). |

## Notes on Boundaries

- Client SPA never calls Gemini/Algolia/CoCT directly in prod — always via `/api/*` proxy (key hiding + auth + caching).
- Firestore writes always go through `safeFirestore.ts`; raw `setDoc`/`updateDoc` from components is forbidden by convention.
- Cloud Functions package is separately deployable; treat its `functions/src/` as its own boundary (do not import from `src/`).
