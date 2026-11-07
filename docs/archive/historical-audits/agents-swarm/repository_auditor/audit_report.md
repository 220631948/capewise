<!--
FILE: docs/archive/historical-audits/agents-swarm/repository_auditor/audit_report.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Repository Audit Report

**Date**: 2026-09-02  
**Auditor**: repository_auditor agent  
**Project**: CapeWise Urban Property Intelligence WebGIS Platform  
**Repo Path**: `/home/mr/Desktop/firebase-project`

---

## Executive Summary

CapeWise is a **multi-tenant enterprise Urban Property Intelligence and GIS analysis application** focused on the City of Cape Town. The codebase is **large and feature-rich** but shows signs of **organic growth without consistent architecture**. Key findings:

### ✅ Strengths
- **Rich feature set**: 60+ map components, comprehensive spatial analysis, Salesforce-style CRM
- **Good documentation**: Extensive doc headers, AGENTS.md, product docs
- **Modern stack**: React 19, TypeScript, Vite, MapLibre GL, Firestore, Drizzle ORM
- **Design system foundation**: Tailwind v4 with semantic tokens (primary-*, surface-*)
- **Multi-tenant security**: Role-based access with `super_admin`, `tenant_admin`, `standard_user`

### ❌ Critical Issues
1. **3 separate search implementations** (OmniSearchPalette, AlgoliaFloatingSearch, GooglePlacesAutocomplete) with overlapping functionality
2. **No test coverage** (0 test files found)
3. **Massive MapPage.tsx** (224KB, 151+ imports, monolithic component)
4. **Zustand store name collision** (two `useAppStore` exports in different files)
5. **Many `@typescript-eslint/no-explicit-any` warnings** in spatial services

### 🔧 Improvement Priorities
1. **Consolidate search** into single OmniSearchPalette implementation
2. **Extract MapPage sub-features** into separate components/hooks
3. **Add comprehensive test suite** (unit + integration + E2E)
4. **Professional GIS canvas hierarchy** (ArcGIS Pro-style layer management)
5. **Parametric buffer UI** with clear radius/time controls

---

## 1. Architecture Details

### 1.1 State Management

**Primary Pattern**: **Zustand** (client-side) + **Firebase Firestore** (server-side persistence)

```
State Layer Architecture:
├── Zustand Stores (Client)
│   ├── src/store/appStore.ts          ✅ Active (persisted to localStorage)
│   ├── src/store/index.ts              ⚠️  Legacy (name collision with appStore)
│   ├── src/store/mapFilterStore.ts
│   └── src/store/overlayRegistryStore.ts
│
├── React Context (Cross-cutting)
│   ├── AuthContext                     (Firebase Auth)
│   ├── WorkspaceContext               (Active project state)
│   ├── ThemeContext                    (light/dark/system)
│   ├── CompareContext                  (Property comparison)
│   ├── EnvironmentalContext
│   └── ImpersonationContext
│
└── Firestore Collections (Server)
    ├── users/{uid}                     (profiles, roles, tenantId)
    ├── userPreferences/{uid}           (map viewport, theme, layers)
    ├── properties/{id}                 (parcels, GeoJSON geometry)
    ├── drawings/{id}
    ├── annotations/{id}
    ├── bookmarks/{id}
    ├── savedMaps/{id}
    └── deals/{id}                      (CRM pipeline)
```

**Issue**: `src/store/index.ts` exports `useAppStore` but `src/store/appStore.ts` also exports `useAppStore` → **name collision**. Components import from `appStore.ts`; `index.ts` is effectively dead code.

### 1.2 Mapping Libraries

**Primary**: **MapLibre GL** via `react-map-gl/maplibre`

```
Map Technology Stack:
├── react-map-gl (React wrapper)
│   └── maplibre-gl (WebGL rendering engine)
│
├── deck.gl (3D visualization layers)
│   ├── @deck.gl/core
│   ├── @deck.gl/layers
│   ├── @deck.gl/geo-layers
│   └── @deck.gl/google-maps
│
├── @vis.gl/react-google-maps (Street View, Places API)
│
├── Turf.js (Spatial analysis)
│   └── @turf/turf (buffers, centroids, distance, point-in-polygon)
│
└── Vector Tile Pipeline (Backend)
    ├── supercluster (clustering)
    ├── geojson-vt (GeoJSON → tiles)
    └── vt-pbf (Protocol Buffer encoding)
```

**EPSG Standards** (per AGENTS.md):
- **Storage/API**: EPSG:4326 (WGS84 `[lng, lat]`)
- **Rendering**: EPSG:3857 (Spherical Mercator) — MapLibre auto-reprojects

### 1.3 Component Patterns

**Pattern**: **Functional React Components** with hooks + lazy loading for heavy drawers

```typescript
// MapPage.tsx lazy imports (performance optimization)
const RightDetailDrawer = lazy(() => import("@/components/map/RightDetailDrawer"));
const GisAgentPanel = lazy(() => import("@/components/ai/GisAgentPanel"));
const MarketChatPanel = lazy(() => import("@/components/ai/MarketChatPanel"));
// ... 8+ more lazy imports
```

**Component Organization**:
```
src/components/
├── map/                    # 63 map-specific components
│   ├── analysis/          # BufferAnalysisTool, SpatialAnalysisPanel
│   ├── LayerPanel.tsx     # Main layer management
│   ├── MapCanvas.tsx
│   ├── CoreMapViewer.tsx
│   └── UnifiedMapContainer.tsx
│
├── ui/                     # shadcn/ui primitives
│   ├── Button.tsx
│   ├── Dialog.tsx
│   ├── Input.tsx
│   └── useToast.ts
│
├── search/                 # ⚠️  DUPLICATION
│   ├── OmniSearchPalette.tsx
│   └── OmniSearchCommandPalette.tsx
│
├── auth/                   # Sign-in/sign-up forms
├── tenant/                 # Tenant management
├── property/               # Property detail views
├── compare/                # Property comparison
├── ai/                     # GisAgentPanel, MarketChatPanel, SpatialCommandBar
└── ...
```

### 1.4 API/Data Layer

**Backend**: **Express.js server** + **Cloud Functions** (Node.js 24)

```
Backend Architecture:
├── server.ts (Express entry point)
│   ├── /api/properties/search        (Algolia-backed)
│   ├── /api/properties/autocomplete
│   ├── /api/tiles/:z/:x/:y.pbf       (Vector tiles)
│   └── /api/auth/seed-if-empty       (⚠️  Returns 500 in emulator)
│
├── functions/ (Cloud Functions)
│   ├── src/index.ts
│   └── src/watchlistAlerts.ts
│
├── src/backend/ (Shared server modules)
│   ├── algolia.ts                    (Algolia client)
│   ├── firebase.ts                   (Admin SDK)
│   ├── searchApi.ts
│   ├── vectorTiles.ts
│   └── indexingTrigger.ts
│
└── src/source_connectors/
    └── cctOpenDataClient.ts          (City of Cape Town Open Data)
```

**Data Sources**:
- **Firestore**: User data, preferences, drawings, annotations, bookmarks
- **PostgreSQL** (Drizzle ORM): Property notes, observations, leads
- **Algolia**: Full-text search over properties (`PROPERTIES_INDEX`, `PROPERTIES_AUTOCOMPLETE`)
- **CoCT Open Data**: Live parcel (Erf) records via REST API

### 1.5 Routing

**Library**: **React Router v7**

```
Route Structure:
/                               → LandingPage (marketing)
/auth/sign-in                   → SignInPage
/auth/sign-up                   → SignUpPage
/register-tenant                → RegisterTenantPage

/app/map                        ⭐ PRIMARY MAP WORKSPACE (MapPage.tsx)
/app/map3d                      → 3D map view
/app/projects                   → Project list
/app/areas                      → Municipal areas
/app/deals                      → CRM pipeline (DealsPage.tsx)
/app/compare                    → Property comparison
/app/bookmarks                  → Saved properties
/app/watchlists
/app/annotations
/app/drawings
/app/saved-maps
/app/tasks
/app/analytics
/app/team                       → Team management
/app/tenant-dashboard           → Tenant admin dashboard
/app/settings
/app/permissions
/app/roles
/app/profile

/app/admin/dashboard            → Super admin
/app/admin/users
/app/admin/tenants
/app/admin/roles
/app/admin/impersonation-logs

/sources                        → Data source management
/sources/:id                    → Source detail
/app/data-status                → Data sync status
/app/parcel/:erfNo              → Parcel detail page
```

---

## 2. Existing GIS Features

### 2.1 Map Implementation

**Core Component**: `src/pages/app/MapPage.tsx` (⚠️ **224KB**, needs extraction)

**Key Features**:
- ✅ MapLibre GL WebGL rendering
- ✅ Multi-layer support (vector, raster, GeoJSON)
- ✅ Dynamic layer toggling via LayerPanel
- ✅ Drawing tools (polygon, line, circle)
- ✅ Annotation system with rich text
- ✅ Bookmarks with map state snapshots
- ✅ Saved maps (custom named views)
- ✅ Street View integration (Google Maps)
- ✅ 3D building extrusions
- ✅ Time-series slider for temporal data
- ✅ Parcel hover tooltips
- ✅ Viewport persistence (`userPreferences/{uid}`)

**Architecture Issues**:
- MapPage.tsx has **151+ lines of imports**
- No clear separation between map rendering, UI state, and business logic
- Many features could be extracted into separate route pages

### 2.2 Layer Management (LayerPanel.tsx)

**Features**:
- ✅ Drag-to-reorder layers (dnd-kit)
- ✅ Layer visibility toggles
- ✅ Per-layer opacity controls
- ✅ Layer search/filter
- ✅ Municipality filtering
- ✅ Capability-based controls (from `layerCapabilityRegistry`)
- ✅ Verified location layers
- ✅ Export layer data

**Capabilities Registry**:
```typescript
// src/registry/layerCapabilityRegistry.ts
getLayerCapabilities(layerId) → {
  supportsDownload: boolean
  supportsExport: boolean
  supportsClustering: boolean
  supportsHeatmap: boolean
  supportsFiltering: boolean
}
```

**Gap**: Missing **professional GIS canvas hierarchy** like ArcGIS Pro:
- No **group layers** (collapsible folder structure)
- No **basemap groups** separate from operational layers
- No **layer effects** (blend modes, filters)
- Limited **symbology control** (basic styles only)

### 2.3 Search Implementations (⚠️ **DUPLICATION**)

#### Implementation #1: OmniSearchPalette (Recommended)
**File**: `src/components/search/OmniSearchPalette.tsx`

**Features**:
- ✅ Cmd/Ctrl+K global shortcut
- ✅ 3 filter modes: Address/Erf, AI Query, Layers
- ✅ Algolia full-text search
- ✅ Natural language AI spatial queries (Gemini)
- ✅ Real-time layer toggle from search results
- ✅ Recent search history
- ✅ Keyboard navigation (arrows, enter, escape)

**Status**: **Most complete, should be the single search interface**

#### Implementation #2: AlgoliaFloatingSearch
**File**: `src/components/map/AlgoliaFloatingSearch.tsx`

**Features**:
- ✅ Floating search widget overlay
- ✅ Algolia index queries
- ❌ No keyboard shortcuts
- ❌ No filter modes
- ❌ No AI queries

**Status**: **Redundant, should be removed or merged into OmniSearchPalette**

#### Implementation #3: GooglePlacesAutocomplete
**File**: `src/components/map/GooglePlacesAutocomplete.tsx`

**Features**:
- ✅ Google Places API autocomplete
- ✅ Geocoding support
- ❌ No property/Erf search
- ❌ No keyboard shortcuts

**Status**: **Specialized for places; could be integrated as a mode in OmniSearchPalette**

**Recommendation**: **Consolidate into single OmniSearchPalette** with:
- Address/Erf mode (Algolia)
- Places mode (Google Places API)
- AI Query mode (Gemini)
- Layer mode (layer registry)

### 2.4 Property/Parcel Selection

**Components**:
- `FeaturePopup.tsx` — Click popup with parcel summary
- `RightDetailDrawer.tsx` — Full detail drawer (lazy loaded)
- `ParcelHoverTooltip.tsx` — Hover tooltip
- `ParcelIntelligenceDashboard.tsx` — Analytics panel

**Selection Flow**:
```
User clicks parcel
    ↓
MapPage onClick handler
    ↓
fetchErfDetails(erfNo) → useErfSearch hook
    ↓
getLiveErfRecord(erfNo) → CoCT Open Data API
    ↓
State update → RightDetailDrawer renders
    ↓
Valuation calculations (valuationService)
    ↓
Display:
    - Property summary
    - Market value (comparable sales)
    - CoCT rates (monthly property tax)
    - Zoning code
    - Area (sqm)
    - Comparable sales nearby
    - Environmental factors
```

**Data Shape** (`src/types/spatial.ts`):
```typescript
interface ParcelData {
  id: string;
  type: "Feature";
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
  properties: {
    OBJECTID?: number;
    OFC_VAL?: number;           // Official Municipal Valuation
    ZONING?: string;            // e.g., 'SR1', 'GB1'
    SUBURB?: string;
    ERF_NO?: string | number;
    SHAPE_Area?: number;
  };
}
```

### 2.5 Spatial Analysis

#### BufferAnalysisTool
**File**: `src/components/map/analysis/BufferAnalysisTool.tsx`

**Features**:
- ✅ Walk time buffer (80 m/min approximation)
- ✅ Drive time buffer (500 m/min approximation)
- ✅ Custom radius (meters)
- ✅ Turf.js geodesic buffer generation

**Gap**: **No parametric UI with visual feedback**
- Missing: Radius slider with real-time preview
- Missing: Multiple concurrent buffers
- Missing: Buffer intersection/union tools
- Missing: Save buffer as reusable geometry

#### SpatialAnalysisPanel
**File**: `src/components/map/analysis/SpatialAnalysisPanel.tsx`

**Features**:
- ✅ Query features within buffer
- ✅ Nearby features list
- ✅ Distance calculations
- ✅ Spatial filters

**Underlying Service**: `src/services/spatialAnalysisBus.ts`
```typescript
export function queryNearbyFeatures(
  center: [number, number],
  radiusMeters: number,
  features: any[]
): SpatialQueryResult[];

export function getBufferPolygon(
  center: [number, number],
  radiusMeters: number
): turf.Feature<turf.Polygon>;

export function queryFeaturesInPolygon(
  polygon: turf.Feature<turf.Polygon>,
  features: any[]
): any[];
```

**Gap**: **Missing spatial intersection workflows**
- No "Select by Location" (ArcGIS-style)
- No "Clip/Intersect/Union" geoprocessing
- No "Buffer & Intersect" chained operations
- No spatial join (attributes from nearby features)

### 2.6 Vector Layers (ActiveVectorLayer.tsx)

**Registry**: `src/hooks/useVectorLayer.ts` exports `VECTOR_LAYERS`

**Built-in Layers**:
```typescript
const VECTOR_LAYERS = [
  { id: 'cadastre', name: 'Cadastre (Parcels)', ... },
  { id: 'zoning', name: 'Zoning Scheme', ... },
  { id: 'municipal-wards', name: 'Municipal Wards', ... },
  { id: 'flood-zones', name: 'Flood Risk Zones', ... },
  { id: 'heritage-sites', name: 'Heritage Sites', ... },
  // ... 15+ total layers
];
```

**Rendering**:
```jsx
{activeVectorLayers.map(layer => (
  <ActiveVectorLayer
    key={layer.id}
    layerId={layer.id}
    sourceUrl={layer.url}
    style={layer.style}
    opacity={layerOpacities[layer.id] ?? 1.0}
  />
))}
```

**Gap**: **Limited thematic visualization**
- No choropleth maps (data-driven styling)
- No graduated symbols (size by attribute)
- No category-based symbology
- Manual style editing only (DrawingStyleEditor)

### 2.7 Attribute Tables (CadastreDataTableModal.tsx)

**Features**:
- ✅ Tabular view of feature attributes
- ✅ Sortable columns
- ✅ Search/filter
- ✅ Export to CSV

**Gap**: **Not Excel-like**
- No inline editing
- No calculated fields
- No pivot table
- No conditional formatting
- No SQL query builder UI

**Recommendation**: **Build AttributeTablePanel** with:
- Inline cell editing (for user layers)
- Field calculator
- Advanced filters (SQL WHERE clause builder)
- Statistics (sum, avg, count per column)

---

## 3. Existing CRM/Deals

### 3.1 DealsPage.tsx Implementation

**File**: `src/pages/app/DealsPage.tsx`

**Features**:
- ✅ Salesforce-style deal pipeline with 5 stages:
  1. Discovery / Sourcing
  2. Valuation & Rates Audit (GV2025)
  3. Zoning Feasibility & Scheme Rights (DMS 2015)
  4. Conveyancing & Due Diligence (SHA-256 Sealed)
  5. Closed Won
- ✅ Kanban board view (drag-to-advance stages)
- ✅ Tabular data grid view
- ✅ Total pipeline value, active deals, average deal size
- ✅ Automated calculations:
  - Yield %
  - Bulk FAR potential
  - CoCT rates overhead (monthly property tax)
  - ROI estimates
- ✅ 1-click map navigation with parcel focus
- ✅ Listen for `capewise:create-deal` events from map

**Deal Data Shape**:
```typescript
interface Deal {
  id: string;
  parcelId: string;
  title: string;
  stage: DealStage;        // 'discovery' | 'valuation' | 'zoning' | 'conveyancing' | 'closed'
  value: number;           // ZAR
  erfNo: string;
  suburb?: string;
  zoning?: string;
  officialValue?: number;
  areaM2?: number;
  closeProbability?: number;
  expectedCloseDate?: string;
  notes?: string;
  assignedTo?: string;
  createdAt: string;
  updatedAt: string;
}
```

### 3.2 Deal Pipeline Stages

**Stage Definitions**:
```typescript
const STAGES: Array<{
  id: DealStage;
  name: string;
  description: string;
  color: string;
  icon: React.ComponentType;
}> = [
  {
    id: 'discovery',
    name: 'Discovery / Sourcing',
    description: 'Identify and qualify potential properties',
    color: 'surface-200',
    icon: Search
  },
  {
    id: 'valuation',
    name: 'Valuation & Rates Audit',
    description: 'GV2025 municipal valuation verification',
    color: 'primary-200',
    icon: DollarSign
  },
  {
    id: 'zoning',
    name: 'Zoning Feasibility',
    description: 'DMS 2015 scheme rights analysis',
    color: 'state-warning',
    icon: Building2
  },
  {
    id: 'conveyancing',
    name: 'Conveyancing & Due Diligence',
    description: 'SHA-256 sealed legal review',
    color: 'state-info',
    icon: ShieldCheck
  },
  {
    id: 'closed',
    name: 'Closed Won',
    description: 'Deal successfully closed',
    color: 'state-success',
    icon: CheckCircle2
  }
];
```

### 3.3 Property Valuation Integration

**Service**: `src/hooks/useDeals.ts`

**Valuation Calculation**:
```typescript
// Pulls from valuationService.ts
const calculatePropertyValuation = (erfRecord: ErfRecord) => {
  const comparableSales = queryNearbyFeatures(
    [erfRecord.longitude, erfRecord.latitude],
    1000, // 1km radius
    allSalesData
  );
  
  const medianPricePerSqm = median(comparableSales.map(s => s.price / s.areaSqm));
  const estimatedValue = medianPricePerSqm * erfRecord.areaM2;
  
  return {
    value: estimatedValue,
    method: 'Comparable Sales Model',
    confidence: comparableSales.length >= 3 ? 'High' : 'Moderate'
  };
};
```

**CoCT Rates Calculation** (per AGENTS.md):
```typescript
const calculateMonthlyRates = (valuation: number, zoning: string) => {
  const isCommercial = ['GB1', 'MU', 'SR2-Commercial'].includes(zoning);
  const rateFactor = isCommercial ? 0.0126 : 0.0063; // Commercial vs residential
  const exemption = isCommercial ? 0 : 300000; // R300k residential exemption
  
  const taxableValue = Math.max(0, valuation - exemption);
  const monthlyRate = (taxableValue * rateFactor) / 12;
  
  return {
    monthlyPropertyRatesZar: monthlyRate,
    monthlyWaterBaseZar: 180,
    monthlyElectricityBaseZar: 250,
    monthlyRefuseBaseZar: 120,
    totalMonthlyUtilityEstimateZar: monthlyRate + 550
  };
};
```

### 3.4 useDeals Hook

**File**: `src/hooks/useDeals.ts`

**Exports**:
```typescript
export const useDeals = () => {
  const [deals, setDeals] = useState<Deal[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // CRUD operations
  const createDeal = async (deal: Omit<Deal, 'id'>) => { ... };
  const updateDeal = async (id: string, updates: Partial<Deal>) => { ... };
  const deleteDeal = async (id: string) => { ... };
  const advanceStage = async (id: string) => { ... };
  
  return { deals, isLoading, createDeal, updateDeal, deleteDeal, advanceStage };
};
```

**Data Source**: Firestore `deals` collection (tenant-scoped)

---

## 4. Duplications

### 4.1 Multiple Search Implementations

**Duplication**: 3 separate search components with overlapping functionality

| Component | Features | Recommendation |
|-----------|----------|----------------|
| **OmniSearchPalette** | Cmd+K, Algolia, AI, layers, keyboard nav | ✅ **KEEP (primary)** |
| **AlgoliaFloatingSearch** | Algolia only, floating widget | ❌ **REMOVE (redundant)** |
| **GooglePlacesAutocomplete** | Google Places only | ⚠️ **MERGE into OmniSearchPalette as "Places" mode** |

**Impact**: Confusing UX, duplicated Algolia queries, maintenance burden

**Solution**:
```typescript
// Unified search in OmniSearchPalette.tsx
type SearchMode = 'address' | 'places' | 'ai' | 'layers';

const handleSearch = async (query: string, mode: SearchMode) => {
  switch (mode) {
    case 'address':
      return await searchAlgolia(query);  // Parcels/Erf
    case 'places':
      return await searchGooglePlaces(query);  // POIs
    case 'ai':
      return await geminiService.parseQuery(query);  // Natural language
    case 'layers':
      return searchLayers(query);  // Layer registry
  }
};
```

### 4.2 Duplicate State

**Zustand Store Collision**:
```
src/store/index.ts        → exports useAppStore (legacy, unused)
src/store/appStore.ts     → exports useAppStore (active, persisted)
```

**Impact**: Ambiguous imports, potential runtime errors

**Solution**: **Remove `src/store/index.ts`** or rename its export to `useAppStoreV1`

**Other State Duplication**:
- Theme state in both `ThemeContext` and `appStore` (partially)
- Auth loading state in `AuthContext` and `appStore`
- Layer visibility state in `LayerPanel` local state AND `appStore.layerVisibility`

**Recommendation**: **Centralize state ownership**:
- Theme → `ThemeContext` only
- Auth → `AuthContext` only
- Layers → `appStore.layerVisibility` only

### 4.3 Redundant Components

**Map Container Duplication**:
```
src/components/map/MapContainer.tsx         (older)
src/components/map/CoreMapViewer.tsx        (newer)
src/components/map/UnifiedMapContainer.tsx  (newest)
```

**Impact**: Unclear which component to use, inconsistent props

**Solution**: **Deprecate older components**, standardize on `UnifiedMapContainer.tsx`

**Base Map Toggle Duplication**:
- Inline basemap switches in `MapPage.tsx`
- `BaseMapToggle.tsx` component
- `FloatingMapFAB.tsx` includes basemap controls

**Solution**: **Extract basemap state to `appStore`**, use single `BaseMapToggle` component

---

## 5. Gaps

### 5.1 Professional GIS Canvas Hierarchy

**Current State**: Flat layer list in `LayerPanel.tsx`

**Gap**: No **group layers** or **basemap management** like ArcGIS Pro:
```
Desired Layer Hierarchy:
├── 📁 Basemaps
│   ├── 🗺️ Satellite (Google)
│   ├── 🗺️ Roadmap (Google)
│   └── 🗺️ Hybrid (Google + OSM)
│
├── 📁 Operational Layers
│   ├── 📁 Cadastre
│   │   ├── 📄 Parcels (polygons)
│   │   └── 📄 Parcel Labels
│   ├── 📁 Zoning
│   │   ├── 📄 Zoning Scheme (DMS 2015)
│   │   └── 📄 Overlay Zones
│   ├── 📁 Infrastructure
│   │   ├── 📄 Roads
│   │   ├── 📄 Water Mains
│   │   └── 📄 Power Grid
│   └── 📄 Flood Risk Zones
│
├── 📁 User Layers
│   ├── 📄 My Drawings
│   ├── 📄 My Annotations
│   └── 📄 Imported GeoJSON
│
└── 📁 Analysis Layers
    ├── 📄 Buffer Zones
    ├── 📄 Heatmaps
    └── 📄 Spatial Queries
```

**Implementation**:
```typescript
interface LayerGroup {
  id: string;
  name: string;
  expanded: boolean;
  layers: (Layer | LayerGroup)[];
}

interface Layer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  type: 'vector' | 'raster' | 'geojson';
  style: LayerStyle;
}
```

### 5.2 ArcGIS Pro-Style Selection

**Current**: Click → single parcel selected → detail drawer opens

**Gap**: No **multi-select** or **advanced selection tools**:
- ❌ No "Select by Rectangle" (drag box to select multiple)
- ❌ No "Select by Polygon" (draw polygon to select features)
- ❌ No "Select by Location" (select features within/intersecting/near)
- ❌ No "Add to Selection" (Shift+Click)
- ❌ No "Remove from Selection" (Ctrl+Click)
- ❌ No "Selection Summary" (e.g., "12 parcels selected, total area 5.2 ha")

**Desired UI**:
```
Selection Toolbar:
┌─────────────────────────────────────────────────┐
│ [🖱️ Select] [⬛ Rectangle] [⬢ Polygon] [🔵 Circle] │
│ [📍 By Location] [🔍 By Attribute] [🗑️ Clear]      │
└─────────────────────────────────────────────────┘

Selection Summary Panel:
┌─────────────────────────────────────────────────┐
│ 🎯 12 parcels selected                          │
│ 📐 Total Area: 5.2 ha (52,000 m²)              │
│ 💰 Total Value: R 45,200,000                    │
│ 📊 Avg Value: R 3,766,667                       │
│                                                  │
│ [📋 View Attributes] [📤 Export] [🗑️ Clear]      │
└─────────────────────────────────────────────────┘
```

### 5.3 Parametric Buffer with Clear UI

**Current**: `BufferAnalysisTool.tsx` has basic walk/drive/custom modes

**Gap**: No **visual feedback** or **parametric controls**:
- ❌ No real-time buffer preview as user drags slider
- ❌ No multiple concurrent buffers
- ❌ No buffer naming/saving
- ❌ No buffer algebra (union, intersect, difference)

**Desired UI**:
```
┌─────────────────────────────────────────────────┐
│ Buffer Analysis                                  │
├─────────────────────────────────────────────────┤
│ Center: 📍 18.4232°E, 33.9258°S                 │
│                                                  │
│ Radius: [========●────] 800m                    │
│         100m              5km                    │
│                                                  │
│ ○ Walking Time    ● Distance    ○ Drive Time    │
│                                                  │
│ ☑️ Show preview on map                          │
│ ☑️ Display area statistics                      │
│                                                  │
│ Buffer Preview:                                  │
│ • Area: 2.01 km² (201 ha)                       │
│ • Perimeter: 5.03 km                            │
│ • Features inside: 42 parcels, 18 POIs          │
│                                                  │
│ [💾 Save Buffer] [🗑️ Clear] [✅ Apply]           │
└─────────────────────────────────────────────────┘
```

**Implementation**:
```typescript
interface BufferParams {
  center: [number, number];
  radius: number;
  units: 'meters' | 'kilometers' | 'miles';
  mode: 'walk' | 'drive' | 'custom';
  previewEnabled: boolean;
}

const BufferSlider = ({ value, onChange, min, max }: SliderProps) => (
  <input
    type="range"
    value={value}
    onChange={(e) => onChange(Number(e.target.value))}
    min={min}
    max={max}
    className="w-full"
    // Real-time onChange triggers preview update
  />
);
```

### 5.4 Spatial Intersection Workflow

**Current**: `spatialAnalysisBus.ts` has basic `queryFeaturesInPolygon`

**Gap**: No **geoprocessing toolbox** like ArcGIS:
- ❌ No "Clip" (cut features by polygon boundary)
- ❌ No "Intersect" (find overlapping areas)
- ❌ No "Union" (merge multiple polygons)
- ❌ No "Difference" (subtract one polygon from another)
- ❌ No "Buffer & Intersect" (chained operations)

**Desired UI**:
```
┌─────────────────────────────────────────────────┐
│ Geoprocessing Toolbox                           │
├─────────────────────────────────────────────────┤
│ 📁 Overlay                                      │
│   ├── 🔲 Intersect                              │
│   ├── 🔲 Union                                  │
│   ├── 🔲 Clip                                   │
│   ├── 🔲 Difference                             │
│   └── 🔲 Symmetrical Difference                │
│                                                  │
│ 📁 Proximity                                    │
│   ├── 🔵 Buffer                                 │
│   ├── 📍 Near                                   │
│   └── 🎯 Select by Location                    │
│                                                  │
│ 📁 Analysis                                     │
│   ├── 📊 Summarize Within                       │
│   ├── 🗂️ Spatial Join                          │
│   └── 📈 Hot Spot Analysis                      │
└─────────────────────────────────────────────────┘
```

**Implementation** (using Turf.js):
```typescript
import * as turf from '@turf/turf';

export const geoprocessing = {
  intersect: (poly1: turf.Polygon, poly2: turf.Polygon) => 
    turf.intersect(poly1, poly2),
  
  union: (poly1: turf.Polygon, poly2: turf.Polygon) => 
    turf.union(poly1, poly2),
  
  difference: (poly1: turf.Polygon, poly2: turf.Polygon) => 
    turf.difference(poly1, poly2),
  
  clip: (features: turf.FeatureCollection, clipPoly: turf.Polygon) => 
    features.features.map(f => turf.booleanWithin(f, clipPoly) ? f : null),
};
```

### 5.5 Thematic/Zoning Visualization

**Current**: Manual layer styling via `DrawingStyleEditor.tsx`

**Gap**: No **data-driven styling** or **choropleth maps**:
- ❌ No color ramps based on attribute values
- ❌ No graduated symbols (size by population, value, etc.)
- ❌ No category-based symbology (unique value renderer)
- ❌ No label expressions (e.g., `{ERF_NO} - {SUBURB}`)

**Desired UI**:
```
┌─────────────────────────────────────────────────┐
│ Symbology                                        │
├─────────────────────────────────────────────────┤
│ ○ Single Symbol                                 │
│ ● Graduated Colors        ▼ Official Value      │
│ ○ Graduated Symbols                             │
│ ○ Unique Values           ▼ Zoning Code         │
│                                                  │
│ Classification Method:                           │
│ ● Natural Breaks (Jenks)                        │
│ ○ Equal Interval                                │
│ ○ Quantile                                      │
│ ○ Manual                                        │
│                                                  │
│ Classes: [5 ▼]                                  │
│                                                  │
│ Color Ramp:                                     │
│ [🎨 Green → Yellow → Red]                       │
│                                                  │
│ ┌───────────────────────────────────────────┐  │
│ │ R 0 - 500k      █████ Green               │  │
│ │ R 500k - 1M     █████ Yellow-Green        │  │
│ │ R 1M - 2M       █████ Yellow              │  │
│ │ R 2M - 5M       █████ Orange              │  │
│ │ R 5M+           █████ Red                 │  │
│ └───────────────────────────────────────────┘  │
│                                                  │
│ [🔄 Refresh] [💾 Save Style] [✅ Apply]          │
└─────────────────────────────────────────────────┘
```

**Implementation**:
```typescript
interface ThematicStyle {
  type: 'graduated-colors' | 'graduated-symbols' | 'unique-values';
  field: string;  // Attribute field name
  classificationMethod: 'natural-breaks' | 'equal-interval' | 'quantile' | 'manual';
  classes: Array<{
    minValue: number;
    maxValue: number;
    color: string;
    size?: number;
    label: string;
  }>;
  colorRamp: 'green-red' | 'blue-yellow' | 'purple-orange';
}

// MapLibre data-driven style
const createGraduatedColorStyle = (config: ThematicStyle): FillLayer => ({
  type: 'fill',
  paint: {
    'fill-color': [
      'step',
      ['get', config.field],
      config.classes[0].color,
      config.classes[1].minValue, config.classes[1].color,
      config.classes[2].minValue, config.classes[2].color,
      // ...
    ],
    'fill-opacity': 0.7
  }
});
```

### 5.6 Excel-like Attribute Table

**Current**: `CadastreDataTableModal.tsx` is basic read-only table

**Gap**: No **inline editing** or **calculated fields**:
- ❌ No cell editing (for user layers)
- ❌ No field calculator (e.g., `[PRICE] / [AREA_SQM]`)
- ❌ No statistics panel (sum, avg, count per column)
- ❌ No conditional formatting (highlight cells by value)
- ❌ No SQL query builder UI

**Desired UI**:
```
┌──────────────────────────────────────────────────────────────────────┐
│ Attribute Table: Cadastre Layer                          [X] Close   │
├──────────────────────────────────────────────────────────────────────┤
│ [🔍 Search] [+ Add Field] [🧮 Field Calculator] [📊 Statistics]       │
├──────────────────────────────────────────────────────────────────────┤
│ OBJECTID ▲│ ERF_NO      │ SUBURB           │ OFFICIAL_VAL │ ZONING  │
├──────────────────────────────────────────────────────────────────────┤
│ 1001      │ 42170       │ Retreat          │  2,450,000   │ SR1     │
│ 1002      │ 42171       │ Retreat          │  1,850,000   │ SR1     │
│ 1003      │ 42172       │ Muizenberg       │  5,200,000   │ GB1     │
│ ...       │ ...         │ ...              │  ...         │ ...     │
├──────────────────────────────────────────────────────────────────────┤
│ 152 records | 12 selected | Sum(OFFICIAL_VAL): R 45,200,000         │
└──────────────────────────────────────────────────────────────────────┘

Field Calculator:
┌──────────────────────────────────────────────────────────────────────┐
│ New Field Name: [PRICE_PER_SQM        ]                              │
│                                                                       │
│ Expression:                                                           │
│ ┌────────────────────────────────────────────────────────────┐     │
│ │ [OFFICIAL_VAL] / [SHAPE_Area]                               │     │
│ └────────────────────────────────────────────────────────────┘     │
│                                                                       │
│ Preview: 2,450,000 / 850 = 2,882.35 ZAR/m²                          │
│                                                                       │
│ [✅ Calculate] [Cancel]                                               │
└──────────────────────────────────────────────────────────────────────┘
```

### 5.7 Salesforce-style Pipeline UI

**Current**: DealsPage has Kanban board

**Gap**: No **advanced CRM features**:
- ❌ No deal timeline/activity log
- ❌ No deal probability scoring (weighted pipeline)
- ❌ No automated stage transitions (e.g., "auto-advance after 30 days")
- ❌ No deal templates (pre-fill standard fields)
- ❌ No bulk actions (move multiple deals to stage)

**Desired UI Enhancements**:
```
Deal Detail View:
┌──────────────────────────────────────────────────────────────────────┐
│ 🏠 5 Retreat Road, Cafda Village                           [X] Close │
├──────────────────────────────────────────────────────────────────────┤
│ 📊 Stage: Valuation & Rates Audit          ━━━━━●━━━━━  40%         │
│ 💰 Value: R 2,450,000                      📅 Expected: 2026-10-15   │
│ 📈 Probability: 65%                        👤 Assigned: John Doe     │
├──────────────────────────────────────────────────────────────────────┤
│ ┌─ Timeline ──────────────────────────────────────────────────────┐ │
│ │ 2026-09-02 10:15  📝 Deal created by Jane Smith                │ │
│ │ 2026-09-02 14:30  ✅ Moved to "Valuation & Rates Audit"        │ │
│ │ 2026-09-03 09:00  💬 Comment: "Valuation report requested"     │ │
│ │ 2026-09-03 16:45  📎 Attachment: valuation_report.pdf          │ │
│ └────────────────────────────────────────────────────────────────┘ │
├──────────────────────────────────────────────────────────────────────┤
│ ┌─ Related Records ──────────────────────────────────────────────┐ │
│ │ 📍 Parcel: ERF 42170 (View on Map)                            │ │
│ │ 📊 Comparable Sales: 5 nearby properties                      │ │
│ │ 📋 Tasks: 3 open, 2 completed                                 │ │
│ │ 📎 Attachments: 4 files (12.5 MB)                             │ │
│ └────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

### 5.8 Coherent Single Search

**Current**: 3 separate search implementations (see §4.1)

**Solution**: Already detailed in §4.1 — **consolidate into OmniSearchPalette**

---

## 6. Consolidation Strategy

### Phase 1: Search Unification (Priority 1)

**Goal**: Single, coherent search interface

**Actions**:
1. ✅ **Keep**: `OmniSearchPalette.tsx` as primary search
2. ❌ **Remove**: `AlgoliaFloatingSearch.tsx` (redundant)
3. ⚠️ **Integrate**: Google Places API as "Places" mode in OmniSearchPalette
4. ✅ **Add**: Keyboard shortcut help overlay (Cmd+K hints)

**Implementation**:
```typescript
// OmniSearchPalette.tsx (enhanced)
type SearchMode = 'address' | 'places' | 'ai' | 'layers';

const SEARCH_MODES = [
  { id: 'address', label: '📍 Address / Erf', icon: MapPin },
  { id: 'places', label: '🏢 Places (Google)', icon: Building },
  { id: 'ai', label: '🤖 AI Query', icon: Sparkles },
  { id: 'layers', label: '🗂️ Layers', icon: Layers }
];

const handleSearch = async (query: string, mode: SearchMode) => {
  switch (mode) {
    case 'address':
      return await searchAlgolia(query);
    case 'places':
      return await searchGooglePlaces(query);
    case 'ai':
      return await geminiService.parseQuery(query);
    case 'layers':
      return searchLayers(query);
  }
};
```

### Phase 2: State Cleanup (Priority 2)

**Goal**: Eliminate duplicate state, centralize ownership

**Actions**:
1. ❌ **Remove**: `src/store/index.ts` (unused legacy store)
2. ✅ **Centralize**: Theme → `ThemeContext` only
3. ✅ **Centralize**: Auth → `AuthContext` only
4. ✅ **Centralize**: Layers → `appStore.layerVisibility` only
5. ✅ **Document**: State ownership in ARCHITECTURE.md

### Phase 3: MapPage Extraction (Priority 3)

**Goal**: Break down 224KB MapPage.tsx into manageable sub-pages

**Extract into separate routes**:
```
/app/map → MapPage.tsx (core map canvas only)
/app/map/analysis → SpatialAnalysisPage.tsx (buffer, intersect, geoprocessing)
/app/map/thematic → ThematicMappingPage.tsx (symbology, choropleth)
/app/map/selection → SelectionToolsPage.tsx (select by rectangle, polygon, location)
/app/map/layers → LayerManagementPage.tsx (layer tree, styles, effects)
```

**MapPage.tsx (reduced to core)**:
```typescript
// Simplified MapPage.tsx (after extraction)
export const MapPage = () => {
  const mapRef = useRef<MapRef>(null);
  const { activeProject } = useWorkspace();
  const { profile } = useProfile();

  return (
    <div className="h-screen flex flex-col">
      <MapToolbar />
      
      <div className="flex-1 relative">
        <UnifiedMapContainer
          mapRef={mapRef}
          center={activeProject?.center}
          zoom={activeProject?.zoom}
        />
        
        <LayerPanel />
        <SearchBar />
        <MapControls />
      </div>
    </div>
  );
};
```

### Phase 4: GIS Canvas Hierarchy (Priority 4)

**Goal**: Implement ArcGIS Pro-style layer groups

**Data Model**:
```typescript
interface LayerGroup {
  id: string;
  name: string;
  expanded: boolean;
  visible: boolean;
  locked: boolean;
  layers: (Layer | LayerGroup)[];
}

const layerTree: LayerGroup = {
  id: 'root',
  name: 'All Layers',
  expanded: true,
  visible: true,
  locked: false,
  layers: [
    {
      id: 'basemaps',
      name: 'Basemaps',
      expanded: true,
      visible: true,
      locked: true,
      layers: [
        { id: 'satellite', name: 'Satellite', ... },
        { id: 'roadmap', name: 'Roadmap', ... }
      ]
    },
    {
      id: 'operational',
      name: 'Operational Layers',
      expanded: true,
      visible: true,
      locked: false,
      layers: [
        {
          id: 'cadastre-group',
          name: 'Cadastre',
          expanded: true,
          visible: true,
          locked: false,
          layers: [
            { id: 'parcels', name: 'Parcels', ... },
            { id: 'parcel-labels', name: 'Labels', ... }
          ]
        },
        // ...
      ]
    }
  ]
};
```

**UI Component**:
```typescript
const LayerTreeItem = ({ node }: { node: LayerGroup | Layer }) => {
  const isGroup = 'layers' in node;
  
  return (
    <div className="ml-4">
      <div className="flex items-center gap-2 py-1">
        {isGroup && (
          <button onClick={() => toggleExpanded(node.id)}>
            {node.expanded ? <ChevronDown /> : <ChevronRight />}
          </button>
        )}
        
        <button onClick={() => toggleVisibility(node.id)}>
          {node.visible ? <Eye /> : <EyeOff />}
        </button>
        
        <span>{node.name}</span>
      </div>
      
      {isGroup && node.expanded && (
        <div className="ml-4">
          {node.layers.map(child => (
            <LayerTreeItem key={child.id} node={child} />
          ))}
        </div>
      )}
    </div>
  );
};
```

### Phase 5: Advanced Selection Tools (Priority 5)

**Goal**: ArcGIS Pro-style multi-select

**Actions**:
1. ✅ **Add**: Selection toolbar with rectangle/polygon/circle tools
2. ✅ **Add**: "Select by Location" dialog (within/intersecting/near)
3. ✅ **Add**: Shift+Click (add to selection), Ctrl+Click (remove from selection)
4. ✅ **Add**: Selection summary panel (count, total area, total value)
5. ✅ **Add**: Bulk operations (export selected, delete selected, copy to layer)

### Phase 6: Geoprocessing Toolbox (Priority 6)

**Goal**: Spatial intersection workflows

**Actions**:
1. ✅ **Add**: Intersect tool
2. ✅ **Add**: Union tool
3. ✅ **Add**: Clip tool
4. ✅ **Add**: Difference tool
5. ✅ **Add**: Buffer & Intersect (chained operations)
6. ✅ **Add**: Spatial Join tool

**Implementation** (using Turf.js):
```typescript
// src/services/geoprocessingService.ts
import * as turf from '@turf/turf';

export const intersect = (
  layer1: turf.FeatureCollection,
  layer2: turf.FeatureCollection
): turf.FeatureCollection => {
  const results: turf.Feature[] = [];
  
  layer1.features.forEach(f1 => {
    layer2.features.forEach(f2 => {
      const intersection = turf.intersect(f1, f2);
      if (intersection) results.push(intersection);
    });
  });
  
  return turf.featureCollection(results);
};
```

### Phase 7: Thematic Mapping (Priority 7)

**Goal**: Data-driven symbology

**Actions**:
1. ✅ **Add**: Graduated colors symbology
2. ✅ **Add**: Graduated symbols symbology
3. ✅ **Add**: Unique values symbology
4. ✅ **Add**: Classification methods (Natural Breaks, Equal Interval, Quantile)
5. ✅ **Add**: Color ramp selector
6. ✅ **Add**: Legend generation

### Phase 8: Test Coverage (Priority 8)

**Goal**: 80%+ code coverage

**Actions**:
1. ✅ **Setup**: Vitest + React Testing Library
2. ✅ **Add**: Unit tests for services (valuationService, spatialAnalysisBus)
3. ✅ **Add**: Component tests (LayerPanel, BufferAnalysisTool)
4. ✅ **Add**: Integration tests (search → select → buffer → value)
5. ✅ **Add**: E2E tests (Playwright) for critical user journeys

---

## 7. Build Commands

### 7.1 Development

```bash
npm run dev          # Start dev server (Express + Vite HMR)
npm run seed         # Seed Firestore with test data
```

**Dev Server Stack**:
- Express: Port 3000 (`/api/*` endpoints)
- Vite: HMR proxy (frontend)
- Firebase Emulator Suite: Auth, Firestore, Functions, Storage

### 7.2 Production Build

```bash
npm run clean        # Remove dist/
npm run build        # Vite build + esbuild server bundle
npm run start        # NODE_ENV=production node dist/server.cjs
```

**Build Output**:
```
dist/
├── assets/          # Vite-bundled frontend assets
├── index.html       # Entry point
└── server.cjs       # Express server (bundled)
```

### 7.3 Lint & Type Check

```bash
npm run lint         # ESLint + TypeScript type check
npx eslint --quiet "src/"    # Zero-warning enforcement (per AGENTS.md §7)
```

**ESLint Config**: `eslint.config.ts` (ESLint v10)

**Known Issues**:
- Many `@typescript-eslint/no-explicit-any` warnings in `SpatialComputationService.ts`, `spatialAnalysisBus.ts`
- MapPage.tsx has `/* eslint-disable @typescript-eslint/no-explicit-any */` at line 1

### 7.4 Firebase Deployment

```bash
firebase deploy              # Deploy all (hosting, functions, Firestore rules)
firebase deploy --only hosting
firebase deploy --only functions
firebase deploy --only firestore:rules
```

**Firebase Config**: `firebase.json`

### 7.5 Database Migrations

```bash
npx drizzle-kit generate      # Generate SQL migration
npx drizzle-kit migrate       # Apply migration
```

**Drizzle Config**: PostgreSQL connection in `src/db/index.ts`

### 7.6 Test Commands (Not Yet Implemented)

```bash
# Proposed test commands (once tests are added)
npm test                      # Run all tests
npm run test:unit             # Unit tests (Vitest)
npm run test:integration      # Integration tests
npm run test:e2e              # E2E tests (Playwright)
npm run test:coverage         # Coverage report
```

---

## 8. Available MCP Tools

**MCP Tools** (Model Context Protocol) are not explicitly configured in this repo. The project uses standard development tools:

### 8.1 Development Tools

| Tool | Purpose |
|------|---------|
| **Vite** | Frontend bundler (HMR, dev server) |
| **esbuild** | Server bundler (production) |
| **tsx** | TypeScript executor (scripts/) |
| **ESLint** | Linting (TypeScript ESLint v10) |
| **TypeScript** | Type checking (tsc --noEmit) |

### 8.2 Firebase Tools

| Tool | Purpose |
|------|---------|
| **Firebase CLI** | Deploy, emulator, functions |
| **Firebase Emulator Suite** | Local Auth, Firestore, Functions, Storage |

### 8.3 Spatial Tools

| Tool | Purpose |
|------|---------|
| **Turf.js** | Spatial analysis (buffers, distance, point-in-polygon) |
| **MapLibre GL** | WebGL map rendering |
| **supercluster** | Point clustering |
| **geojson-vt** | GeoJSON → vector tiles |
| **vt-pbf** | Vector tile Protocol Buffer encoding |

### 8.4 AI/Search Tools

| Tool | Purpose |
|------|---------|
| **Algolia** | Full-text property search |
| **Google Gemini** | Natural language spatial queries |
| **Google Places API** | POI search & geocoding |

---

## 9. Recommendations Summary

### Immediate Actions (Week 1)

1. ✅ **Remove** `AlgoliaFloatingSearch.tsx` (redundant)
2. ✅ **Integrate** Google Places API into `OmniSearchPalette.tsx` as "Places" mode
3. ✅ **Remove** `src/store/index.ts` (name collision)
4. ✅ **Add** `/* eslint-disable */` cleanup plan to Phase 1 roadmap

### Short-Term (Weeks 2-4)

5. ✅ **Extract** MapPage.tsx sub-features into separate components/routes
6. ✅ **Implement** layer groups (ArcGIS Pro-style hierarchy)
7. ✅ **Add** selection toolbar (rectangle, polygon, circle tools)
8. ✅ **Add** parametric buffer UI with real-time preview

### Medium-Term (Weeks 5-8)

9. ✅ **Implement** geoprocessing toolbox (intersect, union, clip, difference)
10. ✅ **Implement** thematic mapping (graduated colors, unique values)
11. ✅ **Build** Excel-like attribute table with field calculator
12. ✅ **Add** test suite (Vitest + Playwright)

### Long-Term (Weeks 9-12)

13. ✅ **Enhance** DealsPage with activity timeline, probability scoring
14. ✅ **Add** bulk operations (multi-select → bulk actions)
15. ✅ **Document** architecture decisions in ADRs
16. ✅ **Refactor** services to eliminate `@typescript-eslint/no-explicit-any` warnings

---

## 10. Architecture Diagram

```mermaid
flowchart TB
    subgraph Client
        React[React 19 + TypeScript]
        Router[React Router 7]
        Zustand[Zustand Stores]
        MapGL[MapLibre GL]
        
        React --> Router
        React --> Zustand
        React --> MapGL
    end
    
    subgraph State
        AppStore[appStore.ts]
        MapFilterStore[mapFilterStore.ts]
        OverlayStore[overlayRegistryStore.ts]
        
        Zustand --> AppStore
        Zustand --> MapFilterStore
        Zustand --> OverlayStore
    end
    
    subgraph Backend
        Express[Express Server]
        Functions[Cloud Functions]
        
        Express --> Algolia[Algolia Search]
        Express --> Firestore[(Firestore)]
        Express --> PostgreSQL[(PostgreSQL)]
        Functions --> Firestore
    end
    
    subgraph External
        CoCT[CoCT Open Data API]
        GoogleMaps[Google Maps API]
        Gemini[Google Gemini API]
    end
    
    React --> Express
    React --> CoCT
    React --> GoogleMaps
    React --> Gemini
    
    style React fill:#61dafb
    style MapGL fill:#00d4ff
    style Express fill:#68a063
    style Firestore fill:#ffa611
    style PostgreSQL fill:#336791
    style Algolia fill:#5468ff
```

---

## Appendix A: Component Inventory

### Map Components (63 total)

```
src/components/map/
├── ActiveVectorLayer.tsx
├── AddBookmarkDialog.tsx
├── AddLayerDialog.tsx
├── AddressValidationPanel.tsx
├── AlgoliaFloatingSearch.tsx         ❌ DUPLICATE (remove)
├── ArcGisSpatialGeoprocessingHUD.tsx
├── BaseMapToggle.tsx
├── CadastreDataTableModal.tsx
├── CollaborationPanel.tsx
├── ComparableSalesPanel.tsx
├── ContextualSpatialActionBar.tsx
├── CoreMapViewer.tsx
├── DrawControl.tsx
├── DrawingStyleEditor.tsx
├── DrawToolbar.tsx
├── EarthEngineStatusBanner.tsx
├── EnvironmentalIntelligencePanel.tsx
├── EnvironmentalLegend.tsx
├── EnvironmentalSummaryCard.tsx
├── ExportDataModal.tsx
├── FeaturePopup.tsx
├── FilterPanel.tsx
├── FloatingMapFAB.tsx
├── GoogleNearbyPlaces.tsx
├── GooglePlacePanel.tsx
├── GooglePlacesAutocomplete.tsx      ⚠️  PARTIAL DUPLICATE (merge)
├── GoogleStreetView.tsx
├── GoogleStreetViewCard.tsx
├── LayerPanel.tsx
├── MapCompass.tsx
├── MapContainer.tsx                   ⚠️  OLD (deprecate)
├── MapController.tsx
├── MapLegend.tsx
├── MapPresetSelector.tsx
├── MunicipalitySelector.tsx
├── NearbyPlacesCard.tsx
├── OsintDrawer.tsx
├── OsintVerificationModal.tsx
├── OverviewMiniMap.tsx
├── ParcelHoverTooltip.tsx
├── ParcelIntelligenceDashboard.tsx
├── PlaceChip.tsx
├── ProjectPulseLayer.tsx
├── PropertyContextSummary.tsx
├── PropertyStreetViewFrame.tsx
├── QuotaMonitor.tsx
├── RadiusResultsPanel.tsx
├── RatesServicesScorecard.tsx
├── RecentActivityPanel.tsx
├── ReportGeneratorPanel.tsx
├── RightDetailDrawer.tsx
├── SaveMapDialog.tsx
├── SiteAssemblyStudio.tsx
├── SiteMeasurementHUD.tsx
├── SourceManager.tsx
├── SpatialDiagnosticsOverlay.tsx
├── SpatialQueryBuilder.tsx
├── StreetViewCard.tsx
├── StreetViewPanel.tsx
├── TimeSeriesSliderHUD.tsx
├── UnifiedMapContainer.tsx            ✅ CURRENT (use this)
├── ViewportStatusBar.tsx
└── analysis/
    ├── BufferAnalysisTool.tsx
    └── SpatialAnalysisPanel.tsx
```

### Search Components (2)

```
src/components/search/
├── OmniSearchCommandPalette.tsx
└── OmniSearchPalette.tsx              ✅ PRIMARY (keep)
```

### Services (22)

```
src/services/
├── AuditService.ts
├── EvidenceFindingService.ts
├── ReportPreflightService.ts
├── SpatialComputationService.ts
├── anomalyService.ts
├── appCacheService.ts
├── building3dService.ts
├── flightPathService.ts
├── forecastService.ts
├── geocodingService.ts
├── geminiService.ts
├── historyService.ts
├── ownershipService.ts
├── rentalService.ts
├── riskService.ts
├── segmentService.ts
├── siteAssemblyService.ts
├── solarSimulationService.ts
├── spatialAnalysisBus.ts
├── tileCacheService.ts
├── topographyElevationService.ts
└── valuationService.ts
```

---

## Appendix B: Type Definitions (16 files)

```
src/types/
├── LayerCapabilities.ts
├── agent.ts
├── anomaly.ts
├── capewise.ts
├── domain.ts              # Main aggregator
├── evidence.ts
├── forecast.ts
├── history.ts
├── property.ts
├── rental.ts
├── risk.ts
├── segment.ts
├── simulation3d.ts
├── siteAssembly.ts
├── spatial.ts             # Core spatial contracts (EPSG:4326)
└── valuation.ts
```

---

## Appendix C: Hooks (51+ files)

```
src/hooks/
├── useAddressValidation.ts
├── useAnnotations.ts
├── useAutoSaveProjectMap.ts
├── useBookmarks.ts
├── useCoordinateThrottling.ts
├── useDeals.ts                    # CRM hook
├── useDrawings.ts
├── useEarthEngineAccess.ts
├── useErfSearch.ts                # Parcel search
├── useGeminiQuery.ts
├── useGooglePlaces.ts
├── useImportedGeoJsonLayers.ts
├── useLayerPreferences.ts
├── useMapFilters.ts
├── useMapSessionPersistence.ts
├── useMarketSegments.ts
├── useNetworkStatus.ts
├── useNotifications.ts
├── useOfflineTileFallback.ts
├── useOSINTVerification.ts
├── usePriceForecast.ts
├── useProjects.ts
├── useProjectEvidence.ts
├── useProjectHeatmap.ts
├── usePropertyAttachments.ts
├── useQuotaMonitor.ts
├── useRecentSearches.ts
├── useSafeFirestoreListener.ts
├── useSapsCrimeData.ts
├── useSavedMaps.ts
├── useScrollSound.ts
├── useSiteReport.ts
├── useSpatialValidation.ts
├── useTasks.ts
├── useTenantData.ts
├── useTenantDb.ts
├── useVectorLayer.ts              # VECTOR_LAYERS registry
├── useVerifiedLocations.ts
└── ... (51+ total)
```

---

## End of Report

**Next Steps**: Review this report with the orchestrator agent and proceed to Phase 2 (implementation planning).
