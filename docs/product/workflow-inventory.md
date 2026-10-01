<!--
  FILE: docs/product/workflow-inventory.md
  PURPOSE: End-to-end user workflow inventory tracing the 15 canonical user journeys in CapeWise.
  Last verified: 2026-09-21
-->

# CapeWise Workflow Inventory

> **Complete inventory of end-to-end user journeys across the CapeWise platform.**  
> Evaluated against real repository components, stores, services, failure paths, and completeness scores.

---

## Workflow Summary Table

| ID | Workflow Name | Target User | Entry Point | Primary Route | Status | Completeness |
|----|---------------|-------------|-------------|---------------|--------|--------------|
| `WF-PROP-001` | Find Property or Parcel | Property Analyst | OmniSearch / Top Bar | `/app/map` | `COMPLETE` | 95% |
| `WF-PROP-002` | Select Parcel on Map Canvas | Urban Planner | Cadastre Vector Click | `/app/map` | `COMPLETE` | 90% |
| `WF-PROP-003` | Inspect Parcel Identity & Attributes | Valuer | RightDetailDrawer | `/app/map` | `COMPLETE` | 95% |
| `WF-PLAN-001` | Review Zoning & Statutory Controls | Land Surveyor | Drawer → Planning Tab | `/app/map` | `COMPLETE` | 90% |
| `WF-VAL-001` | Review Valuation, Rates & CMA | Property Investor | Drawer → Valuation Tab | `/app/map` | `COMPLETE` | 85% |
| `WF-ENV-001` | Assess Environmental Hazard & Flood | Risk Analyst | Drawer → Environment Tab | `/app/map` | `COMPLETE` | 85% |
| `WF-MAP-001` | Toggle, Filter & Query Map Layers | GIS Analyst | LayerPanel / Left Rail | `/app/map` | `COMPLETE` | 90% |
| `WF-SPA-001` | Draw, Measure & Buffer Geometries | Urban Designer | SpatialActionPill / Draw | `/app/map` | `COMPLETE` | 90% |
| `WF-DEC-001` | Compare Properties or Scenarios | Acquisition Lead | Compare Mode / Toolbar | `/app/compare` | `PARTIAL` | 60% |
| `WF-WORK-001` | Save & Restore Workspace State | All Users | UserPreferences / Saved Maps | `/app/saved-maps` | `COMPLETE` | 80% |
| `WF-PROJ-001` | Add Parcel to Project Pipeline | Developer | Drawer Action / Add to Deal | `/app/projects` | `COMPLETE` | 85% |
| `WF-EXP-001` | Export Due Diligence Dossier | Due Diligence Lead | Drawer Header → PDF Export | `/app/map` | `PARTIAL` | 70% |
| `WF-AIX-001` | Natural Language Spatial Copilot | Property Analyst | MapRightRail → GIS Agent | `/app/map` | `COMPLETE` | 90% |
| `WF-REC-001` | Error & Offline Recovery | All Users | ConnectionHealth Banner | App-wide | `COMPLETE` | 80% |
| `WF-TEN-001` | Switch Tenant Context Safely | Tenant Admin | App Header Tenant Switcher | `/app/*` | `COMPLETE` | 95% |

---

## Detailed Workflow Traces

### `WF-PROP-001`: Find Property or Parcel
- **Trigger**: User types Erf number, street address, or suburb into top-bar search or presses `Cmd+K`.
- **Components**: `OmniSearchPalette.tsx`, `AlgoliaFloatingSearch.tsx`, `PlacesAutocompleteInput.tsx`.
- **Services**: `useErfSearch.ts`, `offlineCadastreService.ts`, `cctOpenDataClient.ts`.
- **Data & Auth**: Public / Authenticated; query throttled to 150ms.
- **Success State**: Instant dropdown display of matching Erven with synthetic 26-char SG key, zoning pill, and one-click map fly-to.
- **Failure State**: Offline fallback engages IndexedDB cache; empty search returns "No parcels found in active sector".
- **Completeness**: 95%

### `WF-PROP-002`: Select Parcel on Map Canvas
- **Trigger**: User clicks any cadastral boundary polygon rendered on the MapLibre vector canvas.
- **Components**: `MapCanvas.tsx`, `ActiveVectorLayer.tsx`, `RightDetailDrawer.tsx`.
- **Services**: `mapRef.current.queryRenderedFeatures`, `SpatialComputationService.ts`.
- **Data & Auth**: Requires active session; checks EPSG:4326 geometry validity.
- **Success State**: Parcel polygon highlights with cyan outline; `RightDetailDrawer` opens showing property address and statutory badge bar.
- **Failure State**: Click on water/road is ignored; click on overlapping boundary resolves top-most polygon.
- **Completeness**: 90%

### `WF-PROP-003`: Inspect Parcel Identity & Attributes
- **Trigger**: Parcel selection opens `RightDetailDrawer`.
- **Components**: `PropertyTab.tsx`, `ParcelStatutoryBadgeBar.tsx`, `PropertyOverviewCard.tsx`.
- **Services**: `cctOpenDataClient.ts::getLiveErfRecord`, `formatSyntheticSg26`.
- **Data & Auth**: POPIA compliance filter scrubs owner name and identity numbers before display.
- **Success State**: Displays Erf number, SG26 code, suburb, ward, legal status, area m², and statutory badges (zoning, rates, FAR, max height).
- **Failure State**: Missing municipal attributes show honest "Insufficient data" placeholder instead of hallucinated metrics.
- **Completeness**: 95%

### `WF-PLAN-001`: Review Zoning & Statutory Controls
- **Trigger**: User clicks "Planning" or "Zoning" tab in property drawer.
- **Components**: `PlanningTab.tsx`, `ZoningTab.tsx`, `DevelopmentRightsCard.tsx`.
- **Services**: `DevelopmentRightsService.ts`, `ZoningEnvelopeMassingService.ts`.
- **Data & Auth**: City of Cape Town DMS 2015 statutory rules engine.
- **Success State**: Displays base zone, permitted primary uses, max building height, floor factor, setback requirements, coverage ceiling, and secondary dwelling feasibility.
- **Failure State**: Unpromulgated zoning code defaults to SR1 single residential with explicit warning badge.
- **Completeness**: 90%

### `WF-VAL-001`: Review Valuation, Rates & CMA
- **Trigger**: User clicks "Valuation" or "Market" tab in property drawer.
- **Components**: `ValuationTab.tsx`, `ComparableSalesFinder.tsx`, `UdzTaxSimulatorStudio.tsx`.
- **Services**: `SpatialComputationService.coctFY2025()`, `comparableSalesService.ts`.
- **Data & Auth**: GV2025 roll computation with R300k deduction and residential/commercial rate factors.
- **Success State**: Displays monthly property rates in ZAR, water/refuse tariffs, comparable sales within configurable radius (0.5–5km), and UDZ tax depreciation schedule.
- **Failure State**: Missing valuation triggers automated fallback estimation with clear "AI-generated insight" label.
- **Completeness**: 85%

### `WF-ENV-001`: Assess Environmental Hazard & Flood
- **Trigger**: User clicks "Environment" tab or clicks flood hazard badge on parcel card.
- **Components**: `EnvironmentTab.tsx`, `PropertySpatialContextCard.tsx`, `AirQualityPanel.tsx`.
- **Services**: `PropertySpatialContextService.ts`, `CommunityMappingService.ts`.
- **Data & Auth**: Cape Flats retention basins, Table Mountain fire hazard vectors.
- **Success State**: Displays flood risk score (0-100), low-lying catchment indicators, air quality index, and wildfire proximity.
- **Failure State**: Outside coverage zone displays "Environmental data unmapped for this sector".
- **Completeness**: 85%

### `WF-MAP-001`: Toggle, Filter & Query Map Layers
- **Trigger**: User opens `LayerPanel` from left rail or top toolbar.
- **Components**: `LayerPanel.tsx`, `LeftDiscoveryRail.tsx`, `ActiveVectorLayer.tsx`.
- **Services**: `mapLayerRegistry.ts`.
- **Data & Auth**: Client-side MapLibre vector tile and GeoJSON layer switching.
- **Success State**: Layer smoothly mounts with custom fill/outline, opacity slider adjusts in real time, and legend appears.
- **Failure State**: Tile fetch failure surfaces non-blocking warning toast without crashing map viewport.
- **Completeness**: 90%

### `WF-SPA-001`: Draw, Measure & Buffer Geometries
- **Trigger**: User selects Draw, Measure, or Buffer from `SpatialActionPill`.
- **Components**: `DrawControl.tsx`, `SpatialActionPill.tsx`, `BufferAnalysisTool.tsx`.
- **Services**: `SpatialComputationService.ts`, Turf.js zero-allocation spatial filter.
- **Data & Auth**: Pure client-side EPSG:4326 geodesic math.
- **Success State**: User draws polygon/line, instant area (m²/ha) or distance (m/km) displays, or a 500m catchment buffer ring generates with intersecting amenity counts.
- **Failure State**: Self-intersecting rings are flagged with topology error; escape key cancels active mode cleanly.
- **Completeness**: 90%

### `WF-DEC-001`: Compare Properties or Scenarios
- **Trigger**: User navigates to `/app/compare` or selects multiple parcels on MapPage.
- **Components**: `ComparePage.tsx`, `MultiParcelPortfolioSummary.tsx`.
- **Services**: `SpatialComputationService.ts`.
- **Data & Auth**: Requires active project or session state.
- **Success State**: Side-by-side comparison grid of zoning, rates, extent, and development potential.
- **Failure State**: Single parcel selected displays prompt to select at least 2 properties.
- **Completeness**: 60% (usable, but needs deeper multi-criteria scenario weighting)

### `WF-WORK-001`: Save & Restore Workspace State
- **Trigger**: User bookmarks parcel, creates a saved map view, or returns to app.
- **Components**: `SavedMapsPage.tsx`, `BookmarksPage.tsx`, `WorkspacePanelLayout.tsx`.
- **Services**: Firestore user preferences store `userPreferences/{uid}`.
- **Data & Auth**: Debounced by 2000ms; scoped to authenticated user UID.
- **Success State**: Viewport latitude, longitude, zoom, active layers, and panel collapse state restore seamlessly.
- **Failure State**: Network loss saves to local storage with automated sync on reconnection.
- **Completeness**: 80%

### `WF-PROJ-001`: Add Parcel to Project Pipeline
- **Trigger**: User clicks "Add to Project" or "Add to Deal" inside parcel drawer.
- **Components**: `AddDealDialog.tsx`, `DealsPage.tsx`, `ProjectsPage.tsx`.
- **Services**: Firestore `projects` and `deals` collections.
- **Data & Auth**: Tenant-isolated; requires `standard_user` or `tenant_admin` role.
- **Success State**: Pre-populates Erf number, address, valuation, and statutory rates into deal Kanban board.
- **Failure State**: Unsaved deal prompts user before dismissing dialog.
- **Completeness**: 85%

### `WF-EXP-001`: Export Due Diligence Dossier
- **Trigger**: User clicks "Export PDF" from `RightDetailDrawer` header.
- **Components**: `pdfGenerator.ts`, `pdfExport.ts`, StreetView static map bridge.
- **Services**: Client-side jsPDF / html2canvas rendering.
- **Data & Auth**: Formats statutory CoCT rates, DMS zoning rights, and environmental risk into client-ready dossier.
- **Success State**: Generates multi-page PDF document with map screenshot, statutory figures, and disclaimers.
- **Failure State**: WebGL context timeout triggers fallback static layout without crashing.
- **Completeness**: 70% (functional, but mobile map capture requires server-side thumbnail fallback)

### `WF-AIX-001`: Natural Language Spatial Copilot
- **Trigger**: User opens `MapRightRail` and enters query into GIS Agent or Market Chat.
- **Components**: `MapRightRail.tsx`, `UnifiedIntelligenceRail.tsx`, `MarketChatPanel.tsx`.
- **Services**: `server.ts /api/agent/run`, `agent-core/`, `@google/genai`.
- **Data & Auth**: Scoped to user session and remaining cent budget; PII data scrubbed before prompt submission.
- **Success State**: Multi-step agent executes spatial buffer, ArcGIS parcels query, and synthesizes findings with source citations.
- **Failure State**: 429 quota or 503 unavailability surfaces retry warning; deterministic fallback handles basic queries.
- **Completeness**: 90%

### `WF-REC-001`: Error & Offline Recovery
- **Trigger**: Network connection drops, external ArcGIS server is unreachable, or invalid query.
- **Components**: `ConnectionHealthContext.tsx`, MapPage offline alert banner.
- **Services**: `offlineCadastreService.ts`, IndexedDB caching.
- **Data & Auth**: Offline mode transparently switches search and cadastre to local store.
- **Success State**: Persistent amber banner warns user; core navigation and cached cadastre remain fully responsive.
- **Failure State**: Cache miss prompts user to reconnect to fetch remote sector.
- **Completeness**: 80%

### `WF-TEN-001`: Switch Tenant Context Safely
- **Trigger**: User switches active organization in header tenant dropdown.
- **Components**: `AppHeader.tsx`, `TenantContext.tsx`, `ImpersonationContext.tsx`.
- **Services**: Firestore security rules, Firebase custom claims.
- **Data & Auth**: `tenantId` strict boundary; prevent cross-tenant queries.
- **Success State**: Projects, deals, drawings, and team members instantly refresh to new tenant scope with zero leakage.
- **Failure State**: Unauthorized tenant ID returns 403 Forbidden with immediate audit log recording.
- **Completeness**: 95%
