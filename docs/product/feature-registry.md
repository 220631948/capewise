<!--
  FILE: docs/product/feature-registry.md
  PURPOSE: Canonical registry of all CapeWise product capabilities.
  Last verified: 2026-09-22
  Evidence basis: Repository inspection, route inventory, source component tracing + SDD coherence package (PAR-004/SPА-004/DEC-003).
-->

# CapeWise Feature Registry

> **Canonical index of all CapeWise platform capabilities.**  
> Sort order: Domain → Stable ID. IDs are immutable. Status and priority may change.

---

## Summary by Domain

| Domain | Total | Complete | Partial | Missing/Unknown |
|--------|-------|----------|---------|-----------------|
| PAR — Property & Parcel | 6 | 4 | 2 | 0 |
| PLN — Planning & Zoning | 5 | 3 | 2 | 0 |
| VAL — Valuation & Market | 5 | 4 | 1 | 0 |
| ENV — Environmental & Risk | 4 | 3 | 1 | 0 |
| MAP — Map & Layers | 6 | 4 | 2 | 0 |
| SPA — Spatial Analysis | 5 | 3 | 2 | 0 |
| DEC — Decision Intelligence | 3 | 2 | 1 | 0 |
| AIX — AI Capabilities | 4 | 2 | 2 | 0 |
| COL — Collaboration & Workflow | 5 | 2 | 3 | 0 |
| DAT — Data & Integrations | 4 | 2 | 2 | 0 |
| ENT — Enterprise & Admin | 5 | 4 | 1 | 0 |
| EXP — Experience & Accessibility | 5 | 3 | 2 | 0 |

---

## PAR — Property & Parcel Intelligence

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-PAR-001 | ERF / parcel search (address + SG26 + suburb autocomplete) | `COMPLETE` | `PRODUCTION` | P0 | `/app/map` — OmniSearchPalette, AlgoliaFloatingSearch | `src/hooks/useErfSearch.ts`, `src/components/search/OmniSearchPalette.tsx`, `src/components/map/AlgoliaFloatingSearch.tsx` | 2026-09-21 |
| CW-PAR-002 | Parcel identity card (ERF, SG26, address, suburb, ward, area) | `COMPLETE` | `PRODUCTION` | P0 | `RightDetailDrawer` → Property tab | `src/components/map/drawer/PropertyTab.tsx`, `src/components/property/PropertyOverviewCard.tsx` | 2026-09-21 |
| CW-PAR-003 | Statutory badge bar (zoning, extent, monthly rates, FAR, max height) | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` — above tab bar | `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx` (Task 4, commit 87dc895) | 2026-09-21 |
| CW-PAR-004 | Property dossier PDF export | `PARTIAL` | `PRODUCTION` | P0 | `RightDetailDrawer` → export button | `src/utils/pdfGenerator.ts` (imagery chain: streetview → `/api/map/static-thumbnail` → placeholder, 2026-09-22), backend `/api/map/static-thumbnail` + `/api/streetview/static` | 2026-09-22 |
| CW-PAR-005 | Parcel bookmarks and notes | `PARTIAL` | `PRODUCTION` | P2 | `/app/bookmarks`, MapPage context menu | `src/pages/app/BookmarksPage.tsx`, `src/components/map/AddBookmarkDialog.tsx` | 2026-09-21 |
| CW-PAR-006 | Multi-parcel portfolio summary | `PARTIAL` | `BETA` | P2 | MapPage multi-select mode | `src/components/map/selection/MultiParcelPortfolioSummary.tsx` | 2026-09-21 |

---

## PLN — Planning & Zoning

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-PLN-001 | Base zone lookup (SR1, GR, GB, MU, SR2) with DMS 2015 scheme rules | `COMPLETE` | `PRODUCTION` | P0 | `RightDetailDrawer` → Zoning tab | `src/services/SpatialComputationService.ts`, `src/components/map/drawer/ZoningTab.tsx` | 2026-09-21 |
| CW-PLN-002 | Zoning envelope (FAR, coverage, height, setbacks) | `COMPLETE` | `PRODUCTION` | P0 | `RightDetailDrawer` → Planning tab | `src/services/ZoningEnvelopeMassingService.ts`, `src/components/map/drawer/PlanningTab.tsx` | 2026-09-21 |
| CW-PLN-003 | Development rights card (secondary dwelling, FAR bulk, setback lines) | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` → Planning tab | `src/components/planning/DevelopmentRightsCard.tsx`, `src/services/planning/DevelopmentRightsService.ts` | 2026-09-21 |
| CW-PLN-004 | Heritage overlay detection and boundary display | `PARTIAL` | `BETA` | P1 | `RightDetailDrawer` → Planning tab | `src/services/planning/HeritageService.ts`, `src/data/coctHeritageBoundaries.ts` | 2026-09-21 |
| CW-PLN-005 | Site Assembly Studio (multi-parcel consolidation) | `PARTIAL` | `EXPERIMENTAL` | P2 | `RightDetailDrawer` → Assembly tab (lazy) | `src/components/map/drawer/PlanningTab.tsx` (lazy SiteAssemblyStudio) | 2026-09-21 |

---

## VAL — Valuation, Taxation & Market

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-VAL-001 | CoCT statutory rates computation (FY2024/2025/2026) | `COMPLETE` | `PRODUCTION` | P0 | `RightDetailDrawer` → Valuation tab | `src/services/SpatialComputationService.ts::coctFY2025()`, `COCT_TEMPORAL_VALUATION_BANDS` | 2026-09-21 |
| CW-VAL-002 | Comparable Sales Finder with distance-weighted CMA | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` → Market tab | `src/components/property/ComparableSalesFinder.tsx`, `src/services/comparableSalesService.ts` | 2026-09-21 |
| CW-VAL-003 | UDZ tax incentive simulator | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` → Tax tab (lazy) | `src/components/tax/UdzTaxSimulatorStudio.tsx`, `src/services/tax/UdzTaxService.ts` | 2026-09-21 |
| CW-VAL-004 | AI-assisted market valuation (AVM with confidence) | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` → Market tab | `src/components/map/drawer/ValuationTab.tsx`, `src/services/geminiService.ts` | 2026-09-21 |
| CW-VAL-005 | Property transaction history | `PARTIAL` | `BETA` | P2 | `RightDetailDrawer` → Market tab | Evidence from `ValuationTab.tsx` — transaction section present, data sourcing incomplete | 2026-09-21 |

---

## ENV — Environmental & Risk

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-ENV-001 | Cape Flats flood/stormwater hazard detection | `COMPLETE` | `PRODUCTION` | P0 | MapPage popup badge + `EnvironmentTab` | `src/components/map/PropertySpatialContextCard.tsx` (floodVulnerabilityIndex), `src/components/map/FeaturePopup.tsx` | 2026-09-21 |
| CW-ENV-002 | Air quality, wildfire, and NDVI risk panel | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` → Environment tab | `src/components/env/AirQualityPanel.tsx`, `src/components/env/SolarPotentialPanel.tsx`, `src/components/map/EnvironmentalSummaryCard.tsx` | 2026-09-21 |
| CW-ENV-003 | 500m catchment buffer + amenity scanner | `COMPLETE` | `PRODUCTION` | P0 | MapPage — Buffer tool + Environment tab trigger | `src/agent-core/tools/spatialBuffer.ts`, `src/components/map/buffer/`, `src/components/map/drawer/EnvironmentTab.tsx` | 2026-09-21 |
| CW-ENV-004 | Solar potential assessment | `PARTIAL` | `BETA` | P2 | `RightDetailDrawer` → Environment tab | `src/components/env/SolarPotentialPanel.tsx` — component exists, data source UNKNOWN | 2026-09-21 |

---

## MAP — Map, Cartography & Layers

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-MAP-001 | MapLibre GL EPSG:4326 cadastral canvas | `COMPLETE` | `PRODUCTION` | P0 | `/app/map` | `src/pages/app/MapPage.tsx`, `src/components/map/MapCanvas.tsx` | 2026-09-21 |
| CW-MAP-002 | Layer panel (categories, visibility, opacity, legend) | `COMPLETE` | `PRODUCTION` | P0 | MapPage → LayerPanel | `src/components/map/LayerPanel.tsx` (1100+ lines), `src/registry/mapLayerRegistry.ts` | 2026-09-21 |
| CW-MAP-003 | Unified top-center spatial action pill (draw, select, buffer, measure) | `COMPLETE` | `PRODUCTION` | P1 | MapPage top bar | `src/components/map/toolbars/SpatialActionPill.tsx` (508 lines) | 2026-09-21 |
| CW-MAP-004 | Canvas workspace panels (left discovery rail, right drawer, resizable layout) | `COMPLETE` | `PRODUCTION` | P0 | MapPage | `src/components/layout/WorkspacePanelLayout.tsx` (Task 1 repaired), `src/components/map/rail/LeftDiscoveryRail.tsx` | 2026-09-21 |
| CW-MAP-005 | 3D terrain + building extrusion | `PARTIAL` | `BETA` | P2 | `/app/3d` | `src/pages/app/Map3DPage.tsx`, `src/components/landing/TerrainHeroMap.tsx` | 2026-09-21 |
| CW-MAP-006 | Saved map views and basemap presets | `PARTIAL` | `PRODUCTION` | P2 | `/app/saved-maps` | `src/pages/app/SavedMapsPage.tsx`, userPreferences Firestore persistence | 2026-09-21 |

---

## SPA — Spatial Analysis

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-SPA-001 | Draw and edit geometry (polygon, line, point) | `COMPLETE` | `PRODUCTION` | P1 | MapPage → DrawToolbar | `src/components/map/DrawToolbar.tsx`, `src/components/map/DrawControl.tsx` | 2026-09-21 |
| CW-SPA-002 | Distance and area measurement | `COMPLETE` | `PRODUCTION` | P1 | MapPage → SpatialActionPill | `src/services/SpatialComputationService.ts` (turf measurement wrappers) | 2026-09-21 |
| CW-SPA-003 | Parametric geodesic buffer analysis | `COMPLETE` | `PRODUCTION` | P0 | MapPage buffer panel | `src/agent-core/tools/spatialBuffer.ts`, `src/components/map/analysis/BufferAnalysisTool.tsx` | 2026-09-21 |
| CW-SPA-004 | Parcel intersection and spatial filter | `PARTIAL` | `PRODUCTION` | P0 | MapPage spatial toolbar | `src/utils/spatialFilter.ts::computeOverlapPercent` (Turf area/intersect, topology guards, 2026-09-22), `src/components/map/intersection/IntersectionResultsPanel.tsx` (overlap % badge), `src/agent-core/tools/spatialIntersection.ts` | 2026-09-22 |
| CW-SPA-005 | OSM Overpass spatial queries (amenity, transport, POI) | `PARTIAL` | `BETA` | P2 | GIS Agent tool | `src/agent-core/tools/` osm_query, osm_geocoder | 2026-09-21 |

---

## DEC — Decision Intelligence

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-DEC-001 | Development feasibility summary (zoning envelope + rates + flood risk) | `COMPLETE` | `PRODUCTION` | P1 | `RightDetailDrawer` statutory badge bar + Planning tab | `ParcelStatutoryBadgeBar.tsx`, `DevelopmentRightsCard.tsx`, `StatutoryBulkCalculator` | 2026-09-21 |
| CW-DEC-002 | Deals / acquisition pipeline (CRM Kanban) | `COMPLETE` | `PRODUCTION` | P1 | `/app/deals` | `src/pages/app/DealsPage.tsx`, `AddDealDialog` prefill verified `RightDetailDrawer.tsx:2419-2435` (erf/address/value/zoning, 2026-09-22) | 2026-09-22 |
| CW-DEC-003 | Scenario comparison (multi-parcel or multi-zoning) | `PARTIAL` | `BETA` | P1 | `/app/compare` | `src/pages/app/ComparePage.tsx::scoreCompareScenarios` (extent/affordability/evidence weighting + CSV, 2026-09-22), `ComparePage.tsx`, `MultiParcelPortfolioSummary.tsx` | 2026-09-22 |

---

## AIX — AI Capabilities

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-AIX-001 | GIS spatial agent (natural-language + ArcGIS + OSM) | `COMPLETE` | `PRODUCTION` | P0 | MapPage → MapRightRail (GIS Agent tab) | `src/agent-core/`, `server.ts /api/agent/run`, `src/components/agent/UnifiedIntelligenceRail.tsx` | 2026-09-21 |
| CW-AIX-002 | Market chat (viewport-aware property intelligence) | `COMPLETE` | `PRODUCTION` | P1 | MapPage → MapRightRail (Market Chat tab) | `src/components/ai/MarketChatPanel.tsx` via `MapRightRail.tsx` | 2026-09-21 |
| CW-AIX-003 | AI parcel insight (Gemini-powered, PII-scrubbed) | `PARTIAL` | `PRODUCTION` | P1 | `RightDetailDrawer` → Intelligence tab | `src/components/map/drawer/IntelligenceTab.tsx`, `src/services/geminiService.ts` | 2026-09-21 |
| CW-AIX-004 | Firebase AI Logic (on-device Gemini Nano + cloud fallback) | `PARTIAL` | `BETA` | P2 | PATH A in `src/lib/firebaseAi.ts` | `src/lib/firebaseAi.ts`, `VITE_FIREBASE_AI_INITIALIZATION_MODE=prefer_on_device` | 2026-09-21 |

---

## COL — Collaboration & Workflow

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-COL-001 | Projects workspace (create, add parcels, drawings) | `COMPLETE` | `PRODUCTION` | P1 | `/app/projects` | `src/pages/app/ProjectsPage.tsx`, `src/pages/app/ProjectDetailPage.tsx` | 2026-09-21 |
| CW-COL-002 | Saved drawings and spatial annotations | `COMPLETE` | `PRODUCTION` | P1 | `/app/drawings` | `src/pages/app/DrawingsPage.tsx`, `src/pages/app/AnnotationsPage.tsx` | 2026-09-21 |
| CW-COL-003 | Tasks and workflow management | `PARTIAL` | `PRODUCTION` | P2 | `/app/tasks` | `src/pages/app/TasksPage.tsx` | 2026-09-21 |
| CW-COL-004 | Team collaboration panel | `PARTIAL` | `BETA` | P2 | MapPage → CollaborationPanel | `src/components/map/CollaborationPanel.tsx` | 2026-09-21 |
| CW-COL-005 | Property watchlists | `PARTIAL` | `PRODUCTION` | P2 | `/app/watchlists` | `src/pages/app/WatchlistsPage.tsx` | 2026-09-21 |

---

## DAT — Data & Integrations

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-DAT-001 | CoCT ArcGIS REST (Land Parcels + Zoning live queries) | `COMPLETE` | `PRODUCTION` | P0 | GIS agent + MapPage | `src/source_connectors/cctOpenDataClient.ts`, `src/config/cctOpenDataConfig.ts`, ArcGIS verified 2026-09-06 | 2026-09-21 |
| CW-DAT-002 | Azure Blob Storage (SAS-gated uploads) | `COMPLETE` | `PRODUCTION` | P1 | `/api/storage/azure/sas` | `server.ts`, `VITE_STORAGE_PROVIDER=azure`, account `capewisefddev` | 2026-09-21 |
| CW-DAT-003 | OSM Overpass + Nominatim geocoder | `PARTIAL` | `PRODUCTION` | P1 | GIS agent OSM tools | `src/agent-core/tools/` osm tools, `/api/proxy` allowlist | 2026-09-21 |
| CW-DAT-004 | Data status dashboard and source health | `PARTIAL` | `BETA` | P2 | `/app/data-status` | `src/pages/app/DataStatusDashboard.tsx` | 2026-09-21 |

---

## ENT — Enterprise & Administration

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-ENT-001 | Multi-tenant RBAC (super_admin, tenant_admin, standard_user) | `COMPLETE` | `PRODUCTION` | P0 | Auth + Firestore security rules | `AGENTS.md §3`, Firestore rules, `src/layouts/AppLayout.tsx` | 2026-09-21 |
| CW-ENT-002 | Tenant admin panel (users, roles, permissions) | `COMPLETE` | `PRODUCTION` | P0 | `/app/tenant/*` | `TenantRolesPage`, `TenantPermissionsPage`, `TenantAddUserPage` | 2026-09-21 |
| CW-ENT-003 | Super admin dashboard (platform-wide oversight) | `COMPLETE` | `PRODUCTION` | P0 | `/app/super-admin` | `SuperAdminDashboard.tsx`, `SuperAdminUsersPage.tsx`, `SuperAdminRolesPage.tsx` | 2026-09-21 |
| CW-ENT-004 | GA4 analytics consent (POPIA-compliant) | `COMPLETE` | `PRODUCTION` | P0 | Tenant Settings → Privacy tab | `src/services/analytics/ga4AnalyticsHelper.ts`, `ga4EventCatalog.ts`, consent denied by default | 2026-09-21 |
| CW-ENT-005 | Impersonation audit logs | `PARTIAL` | `PRODUCTION` | P1 | `/app/impersonation-logs` | `src/pages/app/ImpersonationLogsPage.tsx` | 2026-09-21 |

---

## EXP — Experience, Accessibility & Onboarding

| ID | Capability | Status | Delivery | Priority | Entry Point | Evidence | Last Verified |
|----|-----------|--------|----------|----------|-------------|----------|---------------|
| CW-EXP-001 | WCAG 2.2 AA focus ring + keyboard navigation | `COMPLETE` | `PRODUCTION` | P0 | Global — all interactive elements | `src/components/ui/Button.tsx` (commit 432ca16), `src/index.css` focus-ring vars | 2026-09-21 |
| CW-EXP-002 | Responsive map canvas (mobile + tablet + desktop) | `COMPLETE` | `PRODUCTION` | P0 | `/app/map` | MapPage responsive breakpoints, `WorkspacePanelLayout` panel collapse | 2026-09-21 |
| CW-EXP-003 | Map canvas clear-center (no floating HUD occlusion) | `COMPLETE` | `PRODUCTION` | P1 | `/app/map` | Task 2 commit 4c7e74d — bottom-docked HUD and toast | 2026-09-21 |
| CW-EXP-004 | Onboarding flow | `PARTIAL` | `PRODUCTION` | P2 | `/auth/onboard` | `src/pages/auth/OnboardPage.tsx` | 2026-09-21 |
| CW-EXP-005 | Error, empty, loading, and offline states | `PARTIAL` | `PRODUCTION` | P1 | App-wide | `ConnectionHealthContext.tsx`, `cctServerOffline` banner in MapPage, partial coverage of empty states | 2026-09-21 |

---

## Deferred / Not Recommended

| ID | Capability | Status | Reason |
|----|-----------|--------|--------|
| — | Vertex AI / Cloud SQL migration | `NOT_NEEDED` | No Blaze upgrade planned; existing Firebase free tier sufficient |
| — | Google Maps Platform replacement | `NOT_NEEDED` | MapLibre GL serves all vector tile needs; no GMaps dependency |
| — | GenAI FastAPI/Python backend | `NOT_NEEDED` | Actual stack is Express/Node — `docs/ai/gemini-integration.md` describes a phantom stack |
