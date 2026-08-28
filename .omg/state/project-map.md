Project Map — CapeWise Urban Property Intelligence
=================================================

Repository: /home/mr/Desktop/firebase-project
Date: 2026-08-19

1. ENTRY POINTS
---------------
  - npm run dev           → tsx server.ts (starts Express + Vite dev middleware on port 3000)
  - npm run build         → vite build + esbuild server.ts → dist/server.cjs
  - npm run start         → NODE_ENV=production node dist/server.cjs
  - npm run preview       → vite preview
  - npm run lint          → eslint src/ && tsc --noEmit
  - npm run clean         → rm -rf dist
  - npm run seed          → tsx scripts/seed.ts (seed Firebase Auth + Firestore)

2. LAYER STRUCTURE
-------------------

2.1 Frontend (src/)
  - App.tsx                → Root component with routing (React Router 7) and global providers
  - main.tsx               → React entry point; service worker registration; EnvWarningBanner for missing VITE_GOOGLE_MAPS_PLATFORM_KEY
  - contexts/              → AuthContext, WorkspaceContext, ThemeContext, CompareContext, ConnectionHealthContext, ImpersonationContext, ThemeContext, useProfile/useLayerPreferences
  - hooks/                 → ~50 custom hooks (useAddressValidation, useGooglePlaces, useSpatialValidation, useGeminiQuery, useMapSessionPersistence, etc.)
  - components/ui/         → shadcn/ui Radix UI components (Button, Card, Dialog, Tooltip, etc.) + useToast
  - components/ui-new/       → empty/new UI layer
  - components/map/        → Map lib layers (ActiveVectorLayer, CoreMapViewer, DrawControl, DrawToolbar, analysis/BufferAnalysisTool), controls (DrawingToolbar, SpatialQueryOverlay), place panels (GooglePlacePanel, GooglePlacesAutocomplete, GoogleNearbyPlaces, StreetViewCard/Panel)
  - components/property/   → Rates/Services/Scorecards (RatesServicesScorecard, NeighborhoodProfileCard, AmenitiesSummary, AIZoningPanel, ComparableSalesPanel, FutureValuationMLPanel, StreetViewCard, AccessibilityScoreCard, DynamicStreetView, EstimatedValuePanel, ConfidenceScoreBadge)
  - components/places/     → GlobalSearchBar, PlacesAutocompleteInput
  - components/layout/     → CollapsibleSidebar, WorkspaceLayout, OnboardingModal, TenantSwitcher, FloatingLayerRegistry
  - components/ai/         → GisAgentPanel, InsightPanel, MarketChatPanel, AiProviderBadge
  - components/algolia/    → AlgoliaSearchPanel
  - components/drawings/   → DrawingCard, EditDrawingDialog, SortableDrawingCard
  - components/report/     → PropertyPDFReport
  - components/risk/       → PropertyRiskPanel
  - components/segments/   → MarketSegmentsPanel
  - components/forecast/  → PriceForecastChart, ValuationTrendChart
  - components/valuation/ → EstimatedValuePanel, ConfidenceScoreBadge
  - components/env/        → ElevationPanel, SolarPotentialPanel
  - layouts/               → AppLayout.tsx, PublicLayout.tsx
  - lib/                   → adminEmails, agentSkills, algolia, arcgis, firebase, firebaseAi, firestoreRetry, firestoreUtils, onboarding, robustFetch, safeFirestore, tenancy, utils
  - services/ (client)     → geminiService, spatialAnalysisBus, SpatialComputationService, valuationService, forecastService, riskService, rentalService, segmentService, anomalyService, ownershipService, geocodingService, historyService, AuditService, appCacheService, tileCacheService
  - db/                    → drizzle.config.ts, index.ts, operations.ts, schema.ts (users, propertyNotes, fieldObservations, propertyLeads)
  - types/                 → LayerCapabilities, agent, anomaly, forecast, history, property, rental, risk, segment, spatial (single source of truth — §6 AGENTS.md)
  - utils/                 → FirestoreListenerManager, authDiagnostics, authRetry, capeTownMunicipalSearch, dataSeeding, detectOGCService, firestoreDiagnostics, geoExport, getViewportBBox, mapsDiagnostics, pdfGenerator, preferencesIndexedDB, seedTenancy, spatialFilter, validateVectorTileSchema, webgl, zoningLookup
  - registry/              → layerCapabilityRegistry.ts

2.2 Backend (server.ts — single Express file)
  - Express app initialization with cors, JSON body parsing, rate limiters
  - Gemini AI proxies: /api/gemini, /api/spatial-analyze, /api/gisAgent
  - Google Maps proxies: /api/maps/*, /api/places/nearby, /api/streetview/*
  - Algolia search: /api/search
  - Vector tiles: /api/tiles/*, /api/tiles/properties/...
  - Admin endpoints: /api/admin/bootstrap, /api/admin/auth-diagnostics, /api/auth/status
  - Auth: /api/auth/seed-if-empty, /api/auth/status
  - Health: /api/health
  - Proxy: /api/proxy (SSRF-protected upstream fetch)
  - Property endpoints: /api/process-geojson, /api/recompute-tiles
  - Rate limiters: mapsLimiter (100 req/min), impersonateLimiter (200 req/15min)

2.3 Database
  - Firestore collections (via firebase-admin):
    users, userPreferences, user_profiles, tenants, roles, tasks, projects (saved_projects), saved_views, drawings, annotations, bookmarks, watchlists, deals, erfs, features, imported_geojson, layer_preferences, project_evidence, property_attachments, source_catalog, verified_locations, config, diagnostics, match_logs, system, system_internal
  - PostgreSQL / Cloud SQL (via Drizzle ORM — src/db/schema.ts):
    tables: users, propertyNotes, fieldObservations, propertyLeads
  - Algolia search index (via VITE_ALGOLIA_INDEX_NAME / ALGOLIA_INDEX_NAME)

3. SPATIAL & PROJECTION BOUNDARIES
-----------------------------------

3.1 EPSG:4326 (WGS84 — [lng, lat])
  - Primary interchange & database boundary
  - All Firestore coordinates, JSON endpoints, Turf.js calculations MUST use [lng, lat]
  - Longitude: [-180, 180], Latitude: [-90, 90]
  - Null-island guardrail: reject calculations centering on [0, 0]
  - Violation = structured exception / guardrail failure

3.2 EPSG:3857 (Spherical Mercator — viewport only)
  - MapLibre GL natively reprojects EPSG:4326 → EPSG:3857
  - All GeoJSON features fed into vector/raster sources reprojected on-the-fly
  - Avoid relative layer index positioning during rapid tile state resets

3.3 Topology integrity
  - Validate parcel geometries before update: crossing boundary lines, self-intersecting rings, orphan vertices
  - useSpatialValidation hook intercepts parcel clicks to prevent malformed geometries

4. SECURITY & TENANCY
---------------------

4.1 Three-tier access model (Firestore /users/):
  - super_admin → domain-global access (any tenant/org/workspace)
  - tenant_admin → confined to their tenantId; controls memberships, billing, custom imported maps
  - standard_user → locked to their tenantId; can create drawings, workspace views, annotations, run spatial buffers within active projects

4.2 Database invariant: forbidden write-escalation of own role
  - Firestore security rules verify: request.resource.data.role == resource.data.role
  - Unless writer possesses super_admin credentials

4.3 Express proxy security:
  - SSRF protection: block localhost, 127.0.0.1, 0.0.0.0, 169.254.169.254, metadata.google.internal
  - Allowed upstream domains: gis.westerncape.gov.za, citymaps.capetown.gov.za, opendata.arcgis.com, arcgis.com
  - Google Maps key (GOOGLE_MAPS_PLATFORM_KEY) stays server-side in process.env
  - Rate limiters: mapsLimiter (100 req/min), impersonateLimiter (200 req/15min)
  - JWT verification on proxy endpoints (Firebase Auth)

5. AI INTEGRATIONS
------------------

5.1 Gemini API (via server proxy @google/genai):
  - Default: gemini-2.5-flash for geocoding and simple commentary
  - Audits: gemini-2.5-pro
  - Feasibility: gemini-3.1-pro-preview with high thinking level
  - Endpoints: /api/gemini (action: chat/insights/parseQuery), /api/spatial-analyze

5.2 Model aliasing (from recent context):
  - Anthropic model names → NVIDIA Nemotron IDs routed through local LiteLLM proxy on port 4141

6. DEPENDENCY HOTSPOTS
-----------------------

6.1 High-coupling modules:
  - server.ts → express, firebase-admin, @google/genai, @google-cloud/bigquery, algoliasearch, geojson-vt, vt-pbf, supercluster
  - src/services/SpatialComputationService.ts → τurf.js, src/types/spatial.ts, MunicipalValuationBand bands
  - src/hooks/useSpatialValidation → EPSG invariant checks, topology validation
  - src/lib/firebase.ts → Firestore safe client wrapper
  - src/types/spatial.ts → single source of truth; NO duplication in components

6.2 Build pipeline:
  - Vite + React 19 + TS 5.8 → static assets (dist/assets)
  - esbuild → server.ts bundled as dist/server.cjs
  - Tailwind CSS v4 → design tokens from src/index.css (no raw hex/slate/zinc/white/black for surfaces)

7. VALIDATION COMMANDS (from package.json scripts)
--------------------------------------------------
  - npm run dev             → tsx server.ts (dev server)
  - npm run build           → vite build && esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs
  - npm run start           → NODE_ENV=production node dist/server.cjs
  - npm run lint            → eslint src/ && tsc --noEmit (zero unused imports enforced)
  - npm run clean           → rm -rf dist
  - npm run seed            → tsx scripts/seed.ts (requires FIREBASE_SERVICE_ACCOUNT_KEY)
  - npx tsx <path-to-test>  → run individual test files (test-express.js, test_endpoints.js, etc.)
  - npx tsc --noEmit        → type-check only

8. KEY CONFIG FILES
-------------------
  - package.json            → scripts, dependencies (30+ deps), devDependencies
  - tsconfig.json           → module ESNext, paths @/* → src/*, noEmit, allowJs, jsx react-jsx
  - src/types/spatial.ts    → EPSG invariants, LatLng, ParcelProperties, ValuationBand, MunicipalValuationBand, SpatialValidationResult, LngLatTuple
  - server.ts               → Express entry point (~3800 lines), rate limiters, Gemini/Maps proxies, auth/impersonation
  - src/db/schema.ts        → Drizzle ORM schema (users, propertyNotes, fieldObservations, propertyLeads)
  - src/main.tsx            → React entry, EnvWarningBanner for VITE_GOOGLE_MAPS_PLATFORM_KEY
  - .env.example           → GEMINI_API_KEY, APP_URL, VITE_FIREBASE_*, VITE_ALGOLIA_*, VITE_GOOGLE_MAPS_PLATFORM_KEY, FIREBASE_SERVICE_ACCOUNT_KEY
  - AGENTS.md               → structural contract, spatial invariants, tenancy roles, CoCT rate formulas
  - CLAUDE.md               → guidance for Claude Code (commands, architecture, mandatory FILE headers §10)
