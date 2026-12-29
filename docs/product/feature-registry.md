<!--
  FILE: docs/product/feature-registry.md
  PURPOSE: Canonical registry of all CapeWise product capabilities.
  Last verified: 2026-10-27
  Evidence basis: Repository inspection, route inventory, source component tracing + SDD coherence package (PAR-004/SPA-004/DEC-003).
  Change: 2026-10-27 — Registered `CW-ENV-005` (`PROPOSED`, closes a dangling reference) and `CW-ENV-006` (`PLANNED`, engineering owner `FEAT-SOL-001`); ENV summary 4→6. 2026-09-22 — Added Owner column (domain ownership) + Spec relative links to docs/product/features/ (feat/feature-specs-coverage, uncommitted, pending user review).
-->

# CapeWise Feature Registry

> **Canonical index of all CapeWise platform capabilities.**
> Sort order: Domain → Stable ID. IDs are immutable. Status and priority may change.
> Spec column links to the evidence-backed definition in `features/` (relative links).

---

## Summary by Domain

| Domain | Total | Complete | Partial | Missing/Unknown |
|--------|-------|----------|---------|-----------------|
| PAR — Property & Parcel | 6 | 4 | 2 | 0 |
| PLN — Planning & Zoning | 5 | 3 | 2 | 0 |
| VAL — Valuation & Market | 5 | 4 | 1 | 0 |
| ENV — Environmental & Risk | 6 | 3 | 2 | 1 |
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

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-PAR-001 | ERF / parcel search (address + SG26 + suburb autocomplete) | `COMPLETE` | `PRODUCTION` | P0 | Property Intelligence Lead | `/app/map` — OmniSearchPalette, AlgoliaFloatingSearch | `src/hooks/useErfSearch.ts`, `src/components/search/OmniSearchPalette.tsx`, `src/components/map/AlgoliaFloatingSearch.tsx` | [spec](./features/CW-PAR-001-cadastral-search.md) | 2026-09-21 |
| CW-PAR-002 | Parcel identity card (ERF, SG26, address, suburb, ward, area) | `COMPLETE` | `PRODUCTION` | P0 | Property Intelligence Lead | `RightDetailDrawer` → Property tab | `src/components/map/drawer/PropertyTab.tsx`, `src/components/property/PropertyOverviewCard.tsx` | [spec](./features/CW-PAR-002-parcel-identity-card.md) | 2026-09-21 |
| CW-PAR-003 | Statutory badge bar (zoning, extent, monthly rates, FAR, max height) | `COMPLETE` | `PRODUCTION` | P1 | Property Intelligence Lead | `RightDetailDrawer` — above tab bar | `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx` (Task 4, commit 87dc895) | [spec](./features/CW-PAR-003-statutory-badge-bar.md) | 2026-09-21 |
| CW-PAR-004 | Property dossier PDF export | `PARTIAL` | `PRODUCTION` | P0 | Property Intelligence Lead | `RightDetailDrawer` → export button | `src/utils/pdfGenerator.ts` (imagery chain: streetview → `/api/map/static-thumbnail` → placeholder, 2026-09-22), backend `/api/map/static-thumbnail` + `/api/streetview/static` | [spec](./features/CW-PAR-004-dossier-pdf-export.md) | 2026-09-22 |
| CW-PAR-005 | Parcel bookmarks and notes | `PARTIAL` | `PRODUCTION` | P2 | Property Intelligence Lead | `/app/bookmarks`, MapPage context menu | `src/pages/app/BookmarksPage.tsx`, `src/components/map/AddBookmarkDialog.tsx` | [spec](./features/CW-PAR-005-bookmarks-notes.md) | 2026-09-21 |
| CW-PAR-006 | Multi-parcel portfolio summary | `PARTIAL` | `BETA` | P2 | Property Intelligence Lead | MapPage multi-select mode | `src/components/map/selection/MultiParcelPortfolioSummary.tsx` | [spec](./features/CW-PAR-006-multi-parcel-portfolio.md) | 2026-09-21 |

---

## PLN — Planning & Zoning

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-PLN-001 | Base zone lookup (SR1, GR, GB, MU, SR2) with DMS 2015 scheme rules | `COMPLETE` | `PRODUCTION` | P0 | Urban Planning Lead | `RightDetailDrawer` → Zoning tab | `src/services/SpatialComputationService.ts`, `src/components/map/drawer/ZoningTab.tsx` | [spec](./features/CW-PLN-001-base-zoning-dms2015.md) | 2026-09-21 |
| CW-PLN-002 | Zoning envelope (FAR, coverage, height, setbacks) | `COMPLETE` | `PRODUCTION` | P0 | Urban Planning Lead | `RightDetailDrawer` → Planning tab | `src/services/ZoningEnvelopeMassingService.ts`, `src/components/map/drawer/PlanningTab.tsx` | [spec](./features/CW-PLN-002-zoning-envelope.md) | 2026-09-21 |
| CW-PLN-003 | Development rights card (secondary dwelling, FAR bulk, setback lines) | `COMPLETE` | `PRODUCTION` | P1 | Urban Planning Lead | `RightDetailDrawer` → Planning tab | `src/components/planning/DevelopmentRightsCard.tsx`, `src/services/planning/DevelopmentRightsService.ts` | [spec](./features/CW-PLN-003-development-rights-card.md) | 2026-09-21 |
| CW-PLN-004 | Heritage overlay detection and boundary display | `PARTIAL` | `BETA` | P1 | Urban Planning Lead | `RightDetailDrawer` → Planning tab | `src/services/planning/HeritageService.ts`, `src/data/coctHeritageBoundaries.ts` | [spec](./features/CW-PLN-004-heritage-overlay.md) | 2026-09-21 |
| CW-PLN-005 | Site Assembly Studio (multi-parcel consolidation) | `PARTIAL` | `EXPERIMENTAL` | P2 | Urban Planning Lead | `RightDetailDrawer` → Assembly tab (lazy) | `src/components/map/drawer/PlanningTab.tsx` (lazy SiteAssemblyStudio) | [spec](./features/CW-PLN-005-site-assembly-studio.md) | 2026-09-21 |

---

## VAL — Valuation, Taxation & Market

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-VAL-001 | CoCT statutory rates computation (FY2024/2025/2026) | `COMPLETE` | `PRODUCTION` | P0 | Valuation & Finance Lead | `RightDetailDrawer` → Valuation tab | `src/services/SpatialComputationService.ts::coctFY2025()`, `COCT_TEMPORAL_VALUATION_BANDS` | [spec](./features/CW-VAL-001-statutory-rates-coct.md) | 2026-09-21 |
| CW-VAL-002 | Comparable Sales Finder with distance-weighted CMA | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | `RightDetailDrawer` → Market tab | `src/components/property/ComparableSalesFinder.tsx`, `src/services/comparableSalesService.ts` (unresolved on disk 2026-09-22 — see spec) | [spec](./features/CW-VAL-002-comparable-sales-finder.md) | 2026-09-21 |
| CW-VAL-003 | UDZ tax incentive simulator | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | `RightDetailDrawer` → Tax tab (lazy) | `src/components/tax/UdzTaxSimulatorStudio.tsx`, `src/services/tax/UdzTaxService.ts` | [spec](./features/CW-VAL-003-udz-tax-simulator.md) | 2026-09-21 |
| CW-VAL-004 | AI-assisted market valuation (AVM with confidence) | `COMPLETE` | `PRODUCTION` | P1 | Valuation & Finance Lead | `RightDetailDrawer` → Market tab | `src/components/map/drawer/ValuationTab.tsx`, `src/services/geminiService.ts` | [spec](./features/CW-VAL-004-ai-market-valuation.md) | 2026-09-21 |
| CW-VAL-005 | Property transaction history | `PARTIAL` | `BETA` | P2 | Valuation & Finance Lead | `RightDetailDrawer` → Market tab | Evidence from `ValuationTab.tsx` — transaction section present, data sourcing incomplete | [spec](./features/CW-VAL-005-transaction-history.md) | 2026-09-21 |

---

## ENV — Environmental & Risk

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-ENV-001 | Cape Flats flood/stormwater hazard detection | `COMPLETE` | `PRODUCTION` | P0 | Environmental Intelligence Lead | MapPage popup badge + `EnvironmentTab` | `src/components/map/PropertySpatialContextCard.tsx` (floodVulnerabilityIndex), `src/components/map/FeaturePopup.tsx` | [spec](./features/CW-ENV-001-stormwater-flood-hazard.md) | 2026-09-21 |
| CW-ENV-002 | Air quality, wildfire, and NDVI risk panel | `COMPLETE` | `PRODUCTION` | P1 | Environmental Intelligence Lead | `RightDetailDrawer` → Environment tab | `src/components/env/AirQualityPanel.tsx`, `src/components/env/SolarPotentialPanel.tsx`, `src/components/map/EnvironmentalSummaryCard.tsx` | [spec](./features/CW-ENV-002-air-quality-wildfire-ndvi.md) | 2026-09-21 |
| CW-ENV-003 | 500m catchment buffer + amenity scanner | `COMPLETE` | `PRODUCTION` | P0 | Environmental Intelligence Lead | MapPage — Buffer tool + Environment tab trigger | `src/agent-core/tools/spatialBuffer.ts`, `src/components/map/buffer/`, `src/components/map/drawer/EnvironmentTab.tsx` | [spec](./features/CW-ENV-003-catchment-buffer-amenity.md) | 2026-09-21 |
| CW-ENV-004 | Solar potential assessment | `PARTIAL` | `BETA` | P2 | Environmental Intelligence Lead | `RightDetailDrawer` → Environment tab | `src/components/env/SolarPotentialPanel.tsx` — component exists, data source UNKNOWN | [spec](./features/CW-ENV-004-solar-potential.md) | 2026-09-21 |
| CW-ENV-005 | Satellite imagery NDVI change detection | `PROPOSED` | `UNASSIGNED` | P4 | Environmental Intelligence Lead | — | No implementation. Registered to resolve the dangling `CW-ENV-005` reference (`feature-backlog.md:116-117`) | [spec](./features/CW-ENV-005-ndvi-change-detection.md) | 2026-10-27 |
| CW-ENV-006 | Solar & storage intelligence | `PLANNED` | `BETA` | P1 | Environmental Intelligence Lead | `/app/solar` (planned) | No implementation. Engineering owner `FEAT-SOL-001`; five existing solar paths map in plan §3 | [spec](./features/CW-ENV-006-solar-storage-intelligence.md) | 2026-10-27 |

---

## MAP — Map, Cartography & Layers

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-MAP-001 | MapLibre GL EPSG:4326 cadastral canvas | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | `/app/map` | `src/pages/app/MapPage.tsx`, `src/components/map/MapCanvas.tsx` | [spec](./features/CW-MAP-001-cadastral-canvas.md) | 2026-09-21 |
| CW-MAP-002 | Layer panel (categories, visibility, opacity, legend) | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | MapPage → LayerPanel | `src/components/map/LayerPanel.tsx` (1100+ lines), `src/registry/mapLayerRegistry.ts` | [spec](./features/CW-MAP-002-layer-panel.md) | 2026-09-21 |
| CW-MAP-003 | Unified top-center spatial action pill (draw, select, buffer, measure) | `COMPLETE` | `PRODUCTION` | P1 | Frontend UI Lead | MapPage top bar | `src/components/map/toolbars/SpatialActionPill.tsx` (508 lines) | [spec](./features/CW-MAP-003-spatial-action-pill.md) | 2026-09-21 |
| CW-MAP-004 | Canvas workspace panels (left discovery rail, right drawer, resizable layout) | `COMPLETE` | `PRODUCTION` | P0 | Frontend UI Lead | MapPage | `src/components/layout/WorkspacePanelLayout.tsx` (Task 1 repaired), `src/components/map/rail/LeftDiscoveryRail.tsx` | [spec](./features/CW-MAP-004-workspace-canvas-layout.md) | 2026-09-21 |
| CW-MAP-005 | 3D terrain + building extrusion | `PARTIAL` | `BETA` | P2 | Frontend UI Lead | `/app/3d` | `src/pages/app/Map3DPage.tsx`, `src/components/landing/TerrainHeroMap.tsx` | [spec](./features/CW-MAP-005-3d-terrain-extrusion.md) | 2026-09-21 |
| CW-MAP-006 | Saved map views and basemap presets | `PARTIAL` | `PRODUCTION` | P2 | Frontend UI Lead | `/app/saved-maps` | `src/pages/app/SavedMapsPage.tsx`, userPreferences Firestore persistence | [spec](./features/CW-MAP-006-saved-views-presets.md) | 2026-09-21 |

---

## SPA — Spatial Analysis

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-SPA-001 | Draw and edit geometry (polygon, line, point) | `COMPLETE` | `PRODUCTION` | P1 | GIS Systems Architect | MapPage → DrawToolbar | `src/components/map/DrawToolbar.tsx`, `src/components/map/DrawControl.tsx` | [spec](./features/CW-SPA-001-draw-edit-geometry.md) | 2026-09-21 |
| CW-SPA-002 | Distance and area measurement | `COMPLETE` | `PRODUCTION` | P1 | GIS Systems Architect | MapPage → SpatialActionPill | `src/services/SpatialComputationService.ts` (turf measurement wrappers) | [spec](./features/CW-SPA-002-distance-area-measurement.md) | 2026-09-21 |
| CW-SPA-003 | Parametric geodesic buffer analysis | `COMPLETE` | `PRODUCTION` | P0 | GIS Systems Architect | MapPage buffer panel | `src/agent-core/tools/spatialBuffer.ts`, `src/components/map/analysis/BufferAnalysisTool.tsx` | [spec](./features/CW-SPA-003-geodesic-buffer.md) | 2026-09-21 |
| CW-SPA-004 | Parcel intersection and spatial filter | `PARTIAL` | `PRODUCTION` | P0 | GIS Systems Architect | MapPage spatial toolbar | `src/utils/spatialFilter.ts::computeOverlapPercent` (Turf area/intersect, topology guards, 2026-09-22), `src/components/map/intersection/IntersectionResultsPanel.tsx` (overlap % badge), `src/agent-core/tools/spatialIntersection.ts` | [spec](./features/CW-SPA-004-spatial-intersection-overlap.md) | 2026-09-22 |
| CW-SPA-005 | OSM Overpass spatial queries (amenity, transport, POI) | `PARTIAL` | `BETA` | P2 | GIS Systems Architect | GIS Agent tool | `src/agent-core/tools/` osm_query, osm_geocoder | [spec](./features/CW-SPA-005-osm-overpass-queries.md) | 2026-09-21 |

---

## DEC — Decision Intelligence

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-DEC-001 | Development feasibility summary (zoning envelope + rates + flood risk) | `COMPLETE` | `PRODUCTION` | P1 | Principal Product Strategist & Urban Planning Lead | `RightDetailDrawer` statutory badge bar + Planning tab | `ParcelStatutoryBadgeBar.tsx`, `DevelopmentRightsCard.tsx`, `StatutoryBulkCalculator` | [spec](./features/CW-DEC-001-development-feasibility-summary.md) | 2026-09-21 |
| CW-DEC-002 | Deals / acquisition pipeline (CRM Kanban) | `COMPLETE` | `PRODUCTION` | P1 | Principal Product Strategist & Urban Planning Lead | `/app/deals` | `src/pages/app/DealsPage.tsx`, `AddDealDialog` prefill verified `RightDetailDrawer.tsx:2419-2435` (erf/address/value/zoning, 2026-09-22) | [spec](./features/CW-DEC-002-deals-pipeline.md) | 2026-09-22 |
| CW-DEC-003 | Scenario comparison (multi-parcel or multi-zoning) | `PARTIAL` | `BETA` | P1 | Principal Product Strategist & Urban Planning Lead | `/app/compare` | `src/services/comparisonDossierService.ts` (`assembleComparisonDossier`, `exportComparisonDossierCsv`; extent/affordability/evidence weighting + CSV), `ComparePage.tsx`, `MultiParcelPortfolioSummary.tsx` | [spec](./features/CW-DEC-003-scenario-comparison.md) | 2026-09-22 |

---

## AIX — AI Capabilities

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-AIX-001 | GIS spatial agent (natural-language + ArcGIS + OSM) | `COMPLETE` | `PRODUCTION` | P0 | AI & GIS Systems Lead | MapPage → MapRightRail (GIS Agent tab) | `src/agent-core/`, `server.ts /api/agent/run`, `src/components/agent/UnifiedIntelligenceRail.tsx` | [spec](./features/CW-AIX-001-gis-spatial-agent.md) | 2026-09-21 |
| CW-AIX-002 | Market chat (viewport-aware property intelligence) | `COMPLETE` | `PRODUCTION` | P1 | AI & GIS Systems Lead | MapPage → MapRightRail (Market Chat tab) | `src/components/ai/MarketChatPanel.tsx` via `MapRightRail.tsx` (resolves to `src/components/map/rail/MapRightRail.tsx` — see spec) | [spec](./features/CW-AIX-002-market-chat.md) | 2026-09-21 |
| CW-AIX-003 | AI parcel insight (Gemini-powered, PII-scrubbed) | `PARTIAL` | `PRODUCTION` | P1 | AI & GIS Systems Lead | `RightDetailDrawer` → Intelligence tab | `src/components/map/drawer/IntelligenceTab.tsx`, `src/services/geminiService.ts` | [spec](./features/CW-AIX-003-ai-parcel-insight.md) | 2026-09-21 |
| CW-AIX-004 | Firebase AI Logic (on-device Gemini Nano + cloud fallback) | `PARTIAL` | `BETA` | P2 | AI & GIS Systems Lead | PATH A in `src/lib/firebaseAi.ts` | `src/lib/firebaseAi.ts`, `VITE_FIREBASE_AI_INITIALIZATION_MODE=prefer_on_device` | [spec](./features/CW-AIX-004-firebase-ai-logic.md) | 2026-09-21 |

---

## COL — Collaboration & Workflow

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-COL-001 | Projects workspace (create, add parcels, drawings) | `COMPLETE` | `PRODUCTION` | P1 | Collaboration & Workflow Lead | `/app/projects` | `src/pages/app/ProjectsPage.tsx`, `src/pages/app/ProjectDetailPage.tsx` | [spec](./features/CW-COL-001-projects-workspace.md) | 2026-09-21 |
| CW-COL-002 | Saved drawings and spatial annotations | `COMPLETE` | `PRODUCTION` | P1 | Collaboration & Workflow Lead | `/app/drawings` | `src/pages/app/DrawingsPage.tsx`, `src/pages/app/AnnotationsPage.tsx` | [spec](./features/CW-COL-002-saved-drawings-annotations.md) | 2026-09-21 |
| CW-COL-003 | Tasks and workflow management | `PARTIAL` | `PRODUCTION` | P2 | Collaboration & Workflow Lead | `/app/tasks` | `src/pages/app/TasksPage.tsx` | [spec](./features/CW-COL-003-tasks-workflow.md) | 2026-09-21 |
| CW-COL-004 | Team collaboration panel | `PARTIAL` | `BETA` | P2 | Collaboration & Workflow Lead | MapPage → CollaborationPanel | `src/components/map/CollaborationPanel.tsx` | [spec](./features/CW-COL-004-team-collaboration-panel.md) | 2026-09-21 |
| CW-COL-005 | Property watchlists | `PARTIAL` | `PRODUCTION` | P2 | Collaboration & Workflow Lead | `/app/watchlists` | `src/pages/app/WatchlistsPage.tsx` | [spec](./features/CW-COL-005-property-watchlists.md) | 2026-09-21 |

---

## DAT — Data & Integrations

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-DAT-001 | CoCT ArcGIS REST (Land Parcels + Zoning live queries) | `COMPLETE` | `PRODUCTION` | P0 | Data Platform Lead | GIS agent + MapPage | `src/source_connectors/cctOpenDataClient.ts`, `src/config/cctOpenDataConfig.ts`, ArcGIS verified 2026-09-06 | [spec](./features/CW-DAT-001-coct-arcgis-rest.md) | 2026-09-21 |
| CW-DAT-002 | Azure Blob Storage (SAS-gated uploads) | `COMPLETE` | `PRODUCTION` | P1 | Data Platform Lead | `/api/storage/azure/sas` | `server.ts`, `VITE_STORAGE_PROVIDER=azure`, account `capewisefddev` | [spec](./features/CW-DAT-002-azure-blob-storage.md) | 2026-09-21 |
| CW-DAT-003 | OSM Overpass + Nominatim geocoder | `PARTIAL` | `PRODUCTION` | P1 | Data Platform Lead | GIS agent OSM tools | `src/agent-core/tools/` osm tools, `/api/proxy` allowlist | [spec](./features/CW-DAT-003-osm-overpass-nominatim.md) | 2026-09-21 |
| CW-DAT-004 | Data status dashboard and source health | `PARTIAL` | `BETA` | P2 | Data Platform Lead | `/app/data-status` | `src/pages/app/DataStatusDashboard.tsx` | [spec](./features/CW-DAT-004-data-status-dashboard.md) | 2026-09-21 |

---

## ENT — Enterprise & Administration

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-ENT-001 | Multi-tenant RBAC (super_admin, tenant_admin, standard_user) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | Auth + Firestore security rules | AGENTS.md §3, Firestore rules, `src/layouts/AppLayout.tsx` | [spec](./features/CW-ENT-001-multi-tenant-rbac.md) | 2026-09-21 |
| CW-ENT-002 | Tenant admin panel (users, roles, permissions) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | `/app/tenant/*` | `TenantRolesPage`, `TenantPermissionsPage`, `TenantAddUserPage` | [spec](./features/CW-ENT-002-tenant-admin-panel.md) | 2026-09-21 |
| CW-ENT-003 | Super admin dashboard (platform-wide oversight) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | `/app/super-admin` | `SuperAdminDashboard.tsx`, `SuperAdminUsersPage.tsx`, `SuperAdminRolesPage.tsx` | [spec](./features/CW-ENT-003-super-admin-dashboard.md) | 2026-09-21 |
| CW-ENT-004 | GA4 analytics consent (POPIA-compliant) | `COMPLETE` | `PRODUCTION` | P0 | Platform & Tenancy Lead | Tenant Settings → Privacy tab | `src/services/analytics/ga4AnalyticsHelper.ts`, `ga4EventCatalog.ts`, consent denied by default | [spec](./features/CW-ENT-004-ga4-analytics-consent.md) | 2026-09-21 |
| CW-ENT-005 | Impersonation audit logs | `PARTIAL` | `PRODUCTION` | P1 | Platform & Tenancy Lead | `/app/impersonation-logs` | `src/pages/app/ImpersonationLogsPage.tsx` | [spec](./features/CW-ENT-005-impersonation-audit-logs.md) | 2026-09-21 |

---

## EXP — Experience, Accessibility & Onboarding

| ID | Capability | Status | Delivery | Priority | Owner | Entry Point | Evidence | Spec | Last Verified |
|----|-----------|--------|----------|----------|-------|-------------|----------|------|---------------|
| CW-EXP-001 | WCAG 2.2 AA focus ring + keyboard navigation | `COMPLETE` | `PRODUCTION` | P0 | Product Experience Lead | Global — all interactive elements | `src/components/ui/Button.tsx` (commit 432ca16), `src/index.css` focus-ring vars | [spec](./features/CW-EXP-001-wcag-focus-keyboard.md) | 2026-09-21 |
| CW-EXP-002 | Responsive map canvas (mobile + tablet + desktop) | `COMPLETE` | `PRODUCTION` | P0 | Product Experience Lead | `/app/map` | MapPage responsive breakpoints, `WorkspacePanelLayout` panel collapse | [spec](./features/CW-EXP-002-responsive-map-canvas.md) | 2026-09-21 |
| CW-EXP-003 | Map canvas clear-center (no floating HUD occlusion) | `COMPLETE` | `PRODUCTION` | P1 | Product Experience Lead | `/app/map` | Task 2 commit 4c7e74d — bottom-docked HUD and toast | [spec](./features/CW-EXP-003-clear-center-canvas.md) | 2026-09-21 |
| CW-EXP-004 | Onboarding flow | `PARTIAL` | `PRODUCTION` | P2 | Product Experience Lead | `/auth/onboard` | `src/pages/auth/OnboardPage.tsx` | [spec](./features/CW-EXP-004-onboarding-flow.md) | 2026-09-21 |
| CW-EXP-005 | Error, empty, loading, and offline states | `PARTIAL` | `PRODUCTION` | P1 | Product Experience Lead | App-wide | `ConnectionHealthContext.tsx`, `cctServerOffline` banner in MapPage, partial coverage of empty states | [spec](./features/CW-EXP-005-error-empty-loading-offline.md) | 2026-09-21 |

---

## Deferred / Not Recommended

| ID | Capability | Status | Reason |
|----|-----------|--------|--------|
| — | Vertex AI / Cloud SQL migration | `NOT_NEEDED` | No Blaze upgrade planned; existing Firebase free tier sufficient |
| — | Google Maps Platform replacement | `NOT_NEEDED` | MapLibre GL serves all vector tile needs; no GMaps dependency |
| — | GenAI FastAPI/Python backend | `NOT_NEEDED` | Actual stack is Express/Node — `docs/ai/gemini-integration.md` describes a phantom stack |

---

## Governance Notes (2026-09-22 review)

- **ADR duplicate flagged**: `docs/product/decisions/ADR-0001-feature-registry-governance.md` (IMPLEMENTED, 2026-09-21) and `docs/product/decisions/ADR-0016-feature-registry-governance.md` (PROPOSED, 2026-09-21) share the same slug/topic. ADR-0016 carries a §10 FILE header and proposes canonical governance; ADR-0001 is the implemented lifecycle record. Recommendation: consolidate on one ID (keep ADR-0001, retire/merge ADR-0016) with owner acceptance — pending user review, no files changed.
- **Evidence discrepancies flagged (registry vs disk, uncommitted specs note corrections)**: `src/services/comparableSalesService.ts` (CW-VAL-002) did not resolve — scoring resolves via `SpatialComputationService.coctFY2025()`; `src/components/map/RightDetailDrawer.tsx` (CW-DEC-002) resolves at `src/components/map/RightDetailDrawer.tsx` (not `drawer/`); `MapRightRail.tsx` (CW-AIX-002) resolves at `src/components/map/rail/MapRightRail.tsx`. Registry rows annotated; specs cite verified paths.
