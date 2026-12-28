<!--
FILE: docs/product/overview.md
PURPOSE: High-level project overview, technical stack, and architecture summary for CapeWise.
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-12-28: Removed deleted `useSiteReport` from Analysis hooks inventory.
  - 2026-11-06: Added FILE header; corrected Vite version (Vite 6 → ^8.3.5 per package.json); added route extraction notes.
-->
# CapeWise Project Overview: Urban Property Intelligence

CapeWise is an enterprise-grade, multi-tenant Urban Property Intelligence and GIS platform designed for the City of Cape Town and Western Cape region. It provides professionals with an AI-assisted environment for urban analysis, property monitoring, and spatial insights. The application integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models.

## 1. System Vision & Purpose

To empower urban analysts, developers, and government agencies with comprehensive, real-time property intelligence and geospatial insights for the City of Cape Town. CapeWise streamlines property valuation, risk assessment, environmental analysis, and urban planning through a unified, interactive platform, leveraging AI for predictive analytics and data synthesis.

## 2. Technical Stack

-   **Frontend**: React 19, TypeScript, Vite ^8.3.5, React Router 7, Tailwind CSS v4, Radix UI, Framer Motion/Motion, Lucide icons.
-   **Mapping & GIS**: MapLibre GL 5, react-map-gl, deck.gl 9, @vis.gl/react-google-maps (for Google Maps Platform integration), Turf.js 7 (client-side geoprocessing), supercluster (point aggregation), geojson-vt (local vector tiling), vt-pbf.
-   **Backend**: Node.js 22+, Express 5, Firebase (Authentication, Firestore, Storage, Cloud Functions v2), Firebase Admin, Drizzle ORM (for PostgreSQL), Algolia.
-   **AI**: Google Gemini API (@google/genai), Algolia.
-   **Data Visualization**: recharts, d3.
-   **State Management**: Zustand.
-   **Utilities**: pdf-lib, dotenv, uuid, cobe, suncalc, react-to-print, vaul, use-debounce.

## 3. Architecture

CapeWise employs a full-stack architecture with a React-based frontend, an Express.js backend for API proxying and data enrichment, and Firebase for authentication, database services (Firestore), serverless functions (Cloud Functions), and file storage. PostgreSQL (Cloud SQL) is used for relational data via Drizzle ORM.

```mermaid
flowchart TD
    Client[React SPA Frontend] -->|Browser Router| AppRouter[App.tsx]
    AppRouter -->|Data & Auth Contexts| AuthProvider[Firebase Auth]
    AppRouter -->|UI Components| Pages[src/pages]
    AppRouter -->|API Calls| ExpressBackend[Express API /server.ts]
    ExpressBackend -->|Authentication| FirebaseAuth[Firebase Auth]
    ExpressBackend -->|Database Ops| FirestoreDB[Firebase Firestore]
    ExpressBackend -->|Relational Data| CloudSQL[Cloud SQL PostgreSQL via Drizzle]
    ExpressBackend -->|GIS Data & Search| GoogleMaps[Google Maps Platform]
    ExpressBackend -->|AI Insights| Gemini[Google Gemini API]
    ExpressBackend -->|Search Index| Algolia[Algolia Search]
    ExpressBackend -->|Cloud Functions Invocation| FirebaseFunctions[Firebase Cloud Functions]
    FirebaseFunctions --> FirestoreDB
    FirebaseFunctions --> CloudSQL
    Client -->|Static Assets| FirebaseHosting[Firebase Hosting]
    Client -->|GIS Rendering| MapLibreGL[MapLibre GL / Deck.gl]
    MapLibreGL --> GoogleMaps
    MapLibreGL --> TurfJS[Turf.js]
```

### Backend Route Modularization

The Express backend (`server.ts`, ~9,025 lines) has been progressively modularized by extracting route handler families into dedicated modules under `src/server/routes/`. Each extraction preserves the original URL, method, middleware order, `requireAuth()` guard placement, rate limiter, and response contract. Handler factories use explicit typed dependencies (no DI container) and are registered inline in `server.ts` at their original positions.

| Route Family | Extracted Module | Routes | Auth |
|--------------|-----------------|--------|------|
| Health | `src/server/routes/healthRoute.ts` | `GET /api/health` | Public |
| Cadastre tiles health | `src/server/routes/cadastreTilesHealthRoute.ts` | `GET /api/tiles/cadastre/health` | Public + rate limit |
| Places | `src/server/routes/placesRoutes.ts` | `GET/POST /api/places/nearby*`, `GET /api/places/details/:placeId` | Public |
| NDVI raster | `src/server/routes/ndviRoutes.ts` | `GET /api/raster/ndvi/*` | Public |
| Context | `src/server/routes/contextRoutes.ts` | `GET/POST /api/context/*` | Public |
| Geocoding | `src/server/routes/geocodeRoutes.ts` | `POST /api/geocode/forward`, `POST /api/geocode/reverse` | requireAuth() + limiter |
| Import | `src/server/routes/importRoutes.ts` | `POST /api/import/csv`, `GET /api/import/:jobId/status` | requireAuth() + limiter |

Each extracted module has characterization tests pinning the pre-extraction HTTP contract (status codes, headers, response shapes, fail-closed behavior, auth posture). Remaining inline route families (`/api/earth-engine/*`, `/api/db/property-notes/*`, `/api/db/field-observations/*`) are scheduled for extraction in subsequent slices.

## 4. Pages & Routes

The application features public, authenticated, and role-gated routes, handled by React Router.

**Base URLs for Testing:**
-   **Local Development:** `http://localhost:3000`
-   **Firebase Emulator Hosting:** `http://localhost:5000`
-   **Production (Firebase Hosting):** `https://capewise-fd-dev.web.app` (verify actual URL in Firebase Console)

**Public Routes (No Authentication Required):**

| URL Pattern            | Page Component       | Notes                                             |
| :--------------------- | :------------------- | :------------------------------------------------ |
| `/`                    | `LandingPage`        | Main landing page.                                |
| `/sign-in`             | `SignInPage`         | User login.                                       |
| `/sign-up`             | `SignUpPage`         | New user registration.                            |
| `/register-tenant`     | `RegisterTenantPage` | Tenant registration flow.                         |
| `/sources`             | `SourcesPage`        | Browse available data sources.                    |
| `/sources/:sourceId`   | `SourceDetailPage`   | Details for a specific data source.               |

**Onboarding Route (Authentication Required, Standalone):**

| URL Pattern            | Page Component       | Notes                                             |
| :--------------------- | :------------------- | :------------------------------------------------ |
| `/auth/onboard`        | `OnboardPage`        | Initial user onboarding after sign-up.            |

**Authenticated Application Routes (Wrapped in `TenantAuthGuard` & `AppLayout`):**

| URL Pattern                  | Page Component             | Auth Role/Notes                                  |
| :--------------------------- | :------------------------- | :----------------------------------------------- |
| `/app`                       | `IndexRedirect`            | Redirects based on user role (map, admin-dashboard, tenant-dashboard). |
| `/app/map`                   | `MapPage`                  | Primary interactive GIS map.                     |
| `/app/map3d`                 | `Map3DPage`                | 3D map visualization.                            |
| `/app/projects`              | `ProjectsPage`             | List of user projects.                           |
| `/app/projects/:projectId`   | `ProjectDetailPage`        | Details for a specific project. (`:projectId` requires seed data) |
| `/app/tasks`                 | `TasksPage`                | User tasks.                                      |
| `/app/team`                  | `TenantUsersPage`          | Manage tenant users.                             |
| `/app/team/invite`           | `TenantAddUserPage`        | Invite new users to tenant.                      |
| `/app/team/:uid/edit`        | `TenantUserRolePage`       | Edit user roles. (`:uid` is user ID)             |
| `/app/roles`                 | `TenantRolesPage`          | Manage tenant roles.                             |
| `/app/roles/new`             | `TenantRoleEditPage`       | Create new role.                                 |
| `/app/roles/:roleId/edit`    | `TenantRoleEditPage`       | Edit existing role. (`:roleId` is role ID)       |
| `/app/permissions`           | `TenantPermissionsPage`    | View/manage permissions.                         |
| `/app/settings`              | `TenantSettingsPage`       | Tenant-level settings.                           |
| `/app/drawings`              | `DrawingsPage`             | Manage user drawings.                            |
| `/app/annotations`           | `AnnotationsPage`          | Manage map annotations.                          |
| `/app/bookmarks`             | `BookmarksPage`            | Saved map bookmarks.                             |
| `/app/watchlists`            | `WatchlistsPage`           | Property watchlists.                             |
| `/app/saved-maps`            | `SavedMapsPage`            | Saved map views.                                 |
| `/app/parcel/:parcelId`      | `ParcelDetailPage`         | Details for a specific property parcel. (`:parcelId` requires seed data) |
| `/app/deals`                 | `DealsPage`                | Property deals/opportunities.                    |
| `/app/areas`                 | `AreaIndexPage`            | Overview of analyzed areas.                      |
| `/app/areas/:areaId`         | `AreaDetailPage`           | Details for a specific area. (`:areaId` requires seed data) |
| `/app/analytics`             | `AnalyticsPage`            | Data analytics dashboards.                       |
| `/app/compare`               | `ComparePage`              | Property comparison tool.                        |
| `/app/verification`          | `FeatureVerificationPage`  | Feature verification dashboard.                  |
| `/app/profile`               | `ProfilePage`              | User profile settings.                           |
| `/app/data-status`           | `DataStatusDashboard`      | Monitor data ingestion status.                   |

**SuperAdmin Routes (Requires `super_admin` role):**

| URL Pattern                      | Page Component             | Notes                                           |
| :------------------------------- | :------------------------- | :---------------------------------------------- |
| `/app/admin-dashboard`           | `SuperAdminDashboard`      | Global admin overview.                          |
| `/app/admin-tenants`             | `TenantsPage`              | Manage all tenants.                             |
| `/app/admin-users`               | `SuperAdminUsersPage`      | Manage all platform users.                      |
| `/app/admin-roles`               | `SuperAdminRolesPage`      | Manage global roles.                            |
| `/app/admin-impersonation-logs`  | `ImpersonationLogsPage`    | Audit impersonation activity.                   |

**TenantAdmin Routes (Requires `tenant_admin` role for current tenant):**

| URL Pattern                  | Page Component             | Notes                                             |
| :--------------------------- | :------------------------- | :------------------------------------------------ |
| `/app/tenant-dashboard`      | `TenantDashboard`          | Tenant-specific admin overview.                   |

## 5. Components Inventory

**Root Components (src/):**
-   `App.tsx`: Main application entry point, routing, and global providers.

**Shared UI Components (src/components/ui & src/components/ui-new):**
-   `AlertDialog`, `AnimatedSection`, `Badge`, `Breadcrumb`, `Button`, `Card`, `Checkbox`, `ConfirmDialog`, `ConnectionDashboard`, `DataFreshnessPill`, `DataStatusBanner`, `DepthCard`, `Dialog`, `Drawer`, `DropdownMenu`, `EmptyState`, `ErrorState`, `FloatingElement`, `GuidedTour`, `Input`, `Label`, `MapFlythrough`, `ObservedChartContainer`, `OnboardingFlow`, `PermissionToggle`, `progress`, `ProvenanceCard`, `ScrollScene`, `select`, `Separator`, `Sheet`, `SkeletonBlock`, `Skeleton`, `SourceBadge`, `Spinner`, `Switch`, `Table`, `Tabs`, `Textarea`, `TiltCard`, `Toaster`, `Toast`, `Tooltip`, `useToast`, `WebGLBackground`.

**Domain-Specific Components (src/components/):**
-   **admin**: `CreateUserModal`, `FirebaseAuthUsersTable`, `ImpersonationBanner`, `RBACDiagnosticView`, `SoftDeleteManager`, `TenantUsageChart`, `UserAuthSqlMismatchPanel`.
-   **ai**: `AiProviderBadge`, `AIStreamingText`, `GisAgentPanel`, `InsightPanel`, `MarketChatPanel`, `SpatialCommandBar`.
-   **algolia**: `AlgoliaSearchPanel`.
-   **annotations**: `AnnotationCard`, `AnnotationEditor`.
-   **audit**: `AuditTrail`, `SuperAdminAuditDashboard`.
-   **auth**: `DeveloperConsole`, `InviteTokenField`, `OnboardStepper`, `RBACGuard`, `SignOutButton`.
-   **charts**: `PriceForecastChart`, `ValuationTrendChart`.
-   **compare**: `AIComparisonSummary`, `CompareTray`, `LiveCompareColumn`, `PropertyComparisonModal`.
-   **drawings**: `DrawingCard`, `EditDrawingDialog`, `SortableDrawingCard`.
-   **env**: `ElevationPanel`, `SolarPotentialPanel`.
-   **forecast**: `ForecastPanel`, `PriceForecastChart`.
-   **history**: `TransactionTimeline`.
-   **landing**: `AnalyticsPreview`, `CTASection`, `FeatureCards`, `FlyoutPanels`, `FlythroughScrollScene`, `GlobeSection`, `HeroSection`, `InteractiveGlobe`, `SpatialStorySection`, `ThreeDMapBackground`, `WorkflowSection`.
-   **layout**: `CollapsibleSidebar`, `FloatingLayerRegistry`, `OnboardingModal`, `TenantSwitcher`, `WorkspaceLayout`.
-   **map**: `ActiveVectorLayer`, `AddBookmarkDialog`, `AddLayerDialog`, `AddressValidationPanel`, `AlgoliaFloatingSearch`, `analysis`, `BaseMapToggle`, `CollaborationPanel`, `ComparableSalesPanel`, `CoreMapViewer`, `DrawControl`, `DrawingStyleEditor`, `DrawToolbar`, `EarthEngineStatusBanner`, `EnvironmentalIntelligencePanel`, `EnvironmentalLegend`, `EnvironmentalSummaryCard`, `ExportDataModal`, `FeaturePopup`, `FilterPanel`, `FloatingMapFAB`, `GoogleNearbyPlaces`, `GooglePlacePanel`, `GooglePlacesAutocomplete`, `GoogleStreetView`, `LayerPanel`, `MapCompass`, `MapContainer`, `MapController`, `MapLegend`, `MapPresetSelector`, `MapSearch`, `MunicipalitySelector`, `NearbyPlacesCard`, `OsintDrawer`, `OsintVerificationModal`, `OverviewMiniMap`, `ParcelHoverTooltip`, `ParcelIntelligenceDashboard`, `PlaceChip`, `ProjectPulseLayer`, `PropertyContextSummary`, `PropertyStreetViewFrame`, `QuotaMonitor`, `RadiusResultsPanel`, `RatesServicesScorecard`, `RecentActivityPanel`, `ReportGeneratorPanel`, `RightDetailDrawer`, `SaveMapDialog`, `SearchBar`, `SiteMeasurementHUD`, `SourceManager`, `SpatialDiagnosticsOverlay`, `SpatialQueryBuilder`, `StreetViewCard`, `StreetViewPanel`, `TimeSeriesSliderHUD`, `UnifiedMapContainer`, `ViewportStatusBar`.
-   **ownership**: `OwnershipChangeAlert`.
-   **places**: `GlobalSearchBar`, `PlacesAutocompleteInput`.
-   **property**: `AccessibilityScoreCard`, `AIZoningPanel`, `AmenitiesSummary`, `ComparableSalesFinder`, `ComparableSalesPanel`, `DynamicStreetView`, `FutureValuationMLPanel`, `NeighborhoodProfileCard`, `RatesScorecard`, `RatesServicesScorecard`, `StreetViewCard`.
-   **rentals**: `RentalEstimatePanel`.
-   **report**: `PropertyPDFReport`.
-   **risk**: `PropertyRiskPanel`.
-   **segments**: `MarketSegmentsPanel`.
-   **transactions**: `TransactionAnomalyPanel`.
-   **valuation**: `ConfidenceScoreBadge`, `EstimatedValuePanel`.
-   **workspace**: `CollapsibleSidebar`, `FloatingLayerRegistry`, `PropertyWorkspacePanel`, `WorkspaceLayout`.

## 6. Hooks Inventory (src/hooks)

Custom React hooks (~50) encapsulate data fetching, persistence, and map/GIS logic:

-   **Data & Firestore**: `useProjects`, `useSavedMaps`, `useBookmarks`, `useDrawings`, `useAnnotations`, `useWatchlists`, `useDeals`, `useTasks`, `useTenantData`, `useTenantDb`, `useSafeFirestoreListener`, `useSecureWrite`, `useAutoSaveProjectMap`, `useMapSessionPersistence`, `useProjectEvidence`, `useProjectHeatmap`, `usePropertyAttachments`, `useSourceCatalog`, `useVerifiedLocations`, `useRecentSearches`.
-   **Spatial / Map**: `useVectorLayer`, `useVectorSchemaValidation`, `useBBoxLoader`, `useImportedGeoJsonLayers`, `useMapFilters`, `useMunicipalityFilter`, `useCoordinateThrottling`, `useGoogleMapTiles`, `useEarthEngineAccess`, `useOfflineTileFallback`, `useOGCAutoDetection`, `useEnvironmentalLayers`, `useSpatialValidation`.
-   **Place & Geocoding**: `useAddressValidation`, `useErfSearch`, `useGooglePlaces`, `useVerifiedLocations`.
-   **Analysis**: `usePriceForecast`, `useRentalEstimate`, `usePropertyRisk`, `useMarketSegments`, `useTransactionAnomalies`.
-   **Auth & Admin**: `useAuthUser`, `useProfile`, `useImpersonation` (via context), `useNotifications`, `useQuotaMonitor`, `useNetworkStatus`, `useStorage`, `useOSINTVerification`, `useGeminiQuery`, `useScrollSound`.

## 7. Services Inventory (src/services)

Client-side service layer that wraps API calls, caches, and AI:

| Service | Purpose |
| :--- | :--- |
| `geminiService.ts` | Gemini API calls for AI insights, zoning, and chat. |
| `spatialAnalysisBus.ts` | Event bus orchestrating spatial analysis jobs. |
| `SpatialComputationService.ts` | Turf.js-based buffer/overlay/interpolation math. |
| `valuationService.ts` | Municipal valuation & rates calculation logic. |
| `forecastService.ts` | Price forecasting models. |
| `riskService.ts` | Property risk scoring. |
| `rentalService.ts` | Rental income estimation. |
| `segmentService.ts` | Market segment classification. |
| `anomalyService.ts` | Transaction anomaly detection. |
| `ownershipService.ts` | Ownership change detection. |
| `geocodingService.ts` | Address geocoding (OpenCage / Nominatim fallback). |
| `historyService.ts` | Transaction/history timeline data. |
| `AuditService.ts` | Audit trail recording. |
| `appCacheService.ts` | IndexedDB application cache. |
| `tileCacheService.ts` | Vector tile caching (IndexedDB). |

## 8. Contexts & State Management

**React Contexts (src/contexts):**

| Context | Responsibility |
| :--- | :--- |
| `AuthContext` | Firebase Auth session, user profile, role claims. |
| `WorkspaceContext` | Active tenant/workspace, layer registry. |
| `ThemeContext` | Light/dark theme (design tokens). |
| `CompareContext` | Property comparison tray state. |
| `EnvironmentalContext` | Environmental layer state. |
| `ConnectionHealthContext` | Backend/emulator connectivity status. |
| `ImpersonationContext` | Super-admin impersonation session. |
| `useProfile` / `useLayerPreferences` | Profile and per-layer preference hooks. |

**Zustand Stores (src/store):**
-   `appStore.ts` — global app UI state.
-   `mapFilterStore.ts` — map filter/query state (viewport, filters, active layers).

## 9. Backend API (Express server.ts)

Single Express server (~60 endpoints) at `/api/*`, proxying Firebase, Google Maps/Earth Engine, Algolia, BigQuery, and serving production static assets.

-   **Health & Status**: `GET /api/health`, `GET /api/auth/status`, `POST /api/validateAccess`, `POST /api/user/permissions`.
-   **Auth & Admin**: `POST /api/auth/check-user-exists`, `POST /api/auth/seed-if-empty`, `POST /api/admin/bootstrap`, `POST /api/admin/create-user`, `POST /api/admin/invite`, `POST /api/admin/force-password-reset`, `POST /api/admin/fix-user-mismatch`, `POST /api/admin/sync-user-roles`, `GET /api/admin/firebase-auth-users`, `GET /api/admin/auth-diagnostics`, `GET /api/admin/user-mismatch-report`, `POST /api/register-tenant`, `POST /api/add-member`, `POST /api/onboard`, `POST /api/invite/validate`, `GET /api/workspaces`.
-   **AI**: `POST /api/gemini`, `POST /api/gisAgent`, `POST /api/spatial-analyze`, `POST /api/property/context/enrich`, `GET /api/property/enrichment/:propertyId`, `GET /api/property/streetview-availability`.
-   **Maps & GIS**: `GET /api/map/style-config`, `GET /api/search`, `POST /api/process-geojson`, `POST /api/seed`, `POST /api/recompute-tiles`, `GET /api/tiles/:layerId/:z/:x/:y.pbf`, `GET /api/tiles/properties/:z/:x/:y.pbf`, `GET /api/earth-engine/tiles/:year/:z/:x/:y`, `GET /api/maps/tiles/:session/:z/:x/:y`.
-   **Google Maps Platform**: `POST /api/maps/autocomplete`, `POST /api/maps/places`, `POST /api/maps/placesNearby`, `POST /api/maps/addressvalidation`, `POST /api/maps/routes`, `POST /api/maps/session`, `POST /api/maps/solar`, `ALL /api/maps/elevation`, `GET /api/maps/places/:placeId`, `GET /api/maps/places/photo/:photoName`, `GET /api/places/nearby`, `GET /api/streetview/metadata`, `GET /api/streetview/static`, `ALL /api/proxy`.
-   **Database (PostgreSQL via Drizzle)**: `GET/POST /api/db/property-notes/:propertyId`, `DELETE /api/db/property-notes/:noteId`, `GET/POST /api/db/property-leads/:propertyId`, `GET/POST /api/db/field-observations/:propertyId`, `POST /api/db/sync-user`.
-   **Analytics**: `POST /api/analytics/bigquery`, `POST /api/analytics/area-summary`.

## 10. Cloud Functions (functions/)

| Function | Trigger | Purpose |
| :--- | :--- | :--- |
| `onPropertyCreated` / `onPropertyUpdated` | Firestore trigger (watchlistAlerts) | Watchlist alert notifications on property changes. |
| `gisAgent` | HTTPS callable | AI GIS agent chat orchestration. |
| `validateInviteCode` | HTTPS callable | Tenant invite code validation. |

## 11. Database Schema

**Firestore Collections (firestore.rules):** `users`, `user_profiles`, `userPreferences`, `tenants`, `roles`, `tasks`, `projects` (via `saved_projects`), `saved_views`, `drawings`, `annotations`, `bookmarks`, `watchlists`, `deals`, `erfs`, `features`, `imported_geojson`, `layer_preferences`, `project_evidence`, `property_attachments`, `source_catalog`, `verified_locations`, `config`, `diagnostics`, `match_logs`, `system`, `system_internal` (+ `tenants/{t}/auditLogs`, `/platform/auditLogs/entries`, legacy `__platform__/superadmin/auditLogs` read-only).

**PostgreSQL (Cloud SQL, Drizzle ORM — src/db/schema.ts):** `users`, `property_notes`, `field_observations`, `property_leads`.

**Algolia:** property search index (index name from `VITE_ALGOLIA_INDEX_NAME`).

**Client Cache:** IndexedDB for vector tiles (`tileCacheService`) and app data (`appCacheService`).

## 12. External Data Sources

-   **City of Cape Town** municipal valuation rolls, zoning registry, erf data.
-   **Google Maps Platform**: Places, Address Validation, Street View, Routes, Solar API, Map Tiles, Elevation.
-   **Google Earth Engine**: satellite imagery and environmental tiles (per-year).
-   **Google Gemini** (`gemini-2.5-flash`): AI insights, zoning, market chat, GIS agent.
-   **Google BigQuery**: analytics simulation queries.
-   **Algolia**: property search.
-   **OpenCage Geocoding** (Nominatim fallback): address geocoding.

## 13. Key Features

-   AI-assisted property intelligence (Gemini insights, zoning analysis, market chat, GIS agent).
-   Interactive GIS map: MapLibre GL + deck.gl, vector tiles, draw tools, buffers, heatmaps, 3D scenes, Street View, elevation & solar panels.
-   Municipal rates & valuation scoring (CoCT sliding-tier formulas).
-   Comparable sales finder, price forecasting, rental estimation, risk scoring, market segments, transaction anomaly detection.
-   Drawings, annotations, bookmarks, saved maps, watchlists, collaboration layers.
-   Multi-tenant RBAC (super_admin / tenant_admin / standard_user), tenant invitations, impersonation, audit trails.
-   OSINT verification, provenance tracking, data-source catalog, PDF property reports.
-   Offline tile fallback, network health monitoring, quota monitoring.

## 14. Environment & Setup

**Scripts (package.json):**
-   `npm run dev` — start dev server (Express + Vite middleware, port 3000).
-   `npm run build` — `vite build` + esbuild bundle of server to `dist/server.cjs`.
-   `npm start` — production server (`NODE_ENV=production node dist/server.cjs`).
-   `npm run preview` — Vite preview.
-   `npm run seed` — seed script (`scripts/seed.ts`).
-   `npm run lint` — `eslint src/ && tsc --noEmit`.
-   `npm run clean` — remove `dist`.

**Firebase Emulators (firebase.json):** hosting 5000, auth 9099, firestore 8080, functions 5001, storage 9199, database 9000, pubsub 8085, eventarc 9299, tasks 9499, dataconnect 9399, UI 4000. App Hosting emulator on 5002.

**Key Environment Variables (.env.example):** `GEMINI_API_KEY`, `APP_URL`, `VITE_FIREBASE_*` (API key, auth domain, project ID, storage bucket, messaging sender ID, app ID, database ID), `VITE_EE_API_KEY` + Earth Engine service account creds, `FIREBASE_SERVICE_ACCOUNT_KEY`, `VITE_ALGOLIA_*` + `ALGOLIA_ADMIN_KEY`, `VITE_OPENCAGE_API_KEY`, `VITE_GOOGLE_MAPS_PLATFORM_KEY`, Firebase AI Logic provider/mode/model, BigQuery credentials.

## 15. Conventions & QA URL Matrix

**Conventions:**
-   Shared spatial/property domain types live in `src/types/spatial.ts` (and sibling domain type files) — do not duplicate in components.
-   Design tokens from `src/index.css` (Tailwind v4 `@theme`): use `primary-*`, `surface-*`, `state-*` tokens; no raw hex or `slate/zinc/white/black` for surfaces.
-   No raw `alert()` — use toast components.
-   Run `npm run lint` before builds (zero unused imports is enforced).

**QA URL Matrix (verify against current route guards & seed data):**

| Environment | Base URL |
| :--- | :--- |
| Local dev (API + app) | `http://localhost:3000` |
| Emulator hosting (SPA only — no `/api/*` proxy; use `:3000` for API) | `http://localhost:5000` |
| Production (placeholder) | `https://capewise-fd-dev.web.app` |

Key flows to verify: `/` landing, `/sign-in`, `/sign-up`, `/register-tenant`, `/auth/onboard`, `/app/map` (needs auth + seeded parcels), `/app/projects`, `/app/team`, `/app/admin-dashboard` (super_admin), `/app/tenant-dashboard` (tenant_admin), `/app/parcel/:parcelId`, `/app/deals`, `/app/analytics`, `/app/compare`, `/app/saved-maps`, `/app/watchlists`, `/api/health` (backend alive).
