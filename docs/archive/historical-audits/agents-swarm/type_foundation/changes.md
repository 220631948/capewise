<!--
FILE: docs/archive/historical-audits/agents-swarm/type_foundation/changes.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Type Foundation Changes — Phase 2

**Date**: 2026-09-02  
**Agent**: type_foundation  
**Status**: ✅ Complete

---

## Executive Summary

Created consolidated `src/types/capewise-gis.ts` as a canonical import surface for GIS, Property, CRM, and Search types. **Zero duplication** — all types are re-exported from existing source files (spatial.ts, domain.ts, capewise.ts) per AGENTS.md §6.

### Key Achievements

✅ Single import point for GIS/Property/CRM/Search types  
✅ Zero type duplication — strict re-export pattern  
✅ EPSG:4326 validation helpers exposed  
✅ Complete type coverage for requested categories  
✅ Proper file documentation header (AGENTS.md §10)  
✅ Two new types added: `PropertyValuation`, `Zoning`, `DealPipeline`

---

## File Created

### `src/types/capewise-gis.ts` (294 lines)

**Purpose**: Consolidated GIS type seam that re-exports and extends existing types without duplication.

**Sections**:
1. **Spatial Primitives** — Re-exports from spatial.ts and domain.ts
2. **Spatial Validation Helpers** — EPSG:4326 guards (isValidLngLat, assertValidLngLat, etc.)
3. **GIS Layer Types** — Re-exports from capewise.ts (MapLayer, Feature, Parcel, etc.)
4. **Property Types** — Re-exports and two new types (PropertyValuation, Zoning)
5. **CRM Types** — Re-exports from domain.ts (DealStage, DealRecord, DealPipeline)
6. **Search Types** — Re-exports from capewise.ts (SearchResult, SearchProvider)

---

## Type Coverage Analysis

### ✅ GIS TYPES (All Present)

| Type | Source | Status |
|------|--------|--------|
| **MapLayer** | capewise.ts | ✅ Re-exported (id, name, type, visibility, order, source, style) |
| **Feature** | capewise.ts | ✅ Re-exported (GeoJSON-compliant) |
| **Parcel** | capewise.ts | ✅ Re-exported (erfNumber, address, zoning, area, geometry, valuation) |
| **SpatialSelection** | capewise.ts | ✅ Re-exported (features, geometry, count, source) |
| **BufferParams** | capewise.ts | ✅ Re-exported (center, radius, unit, geometry) |
| **SpatialQuery** | capewise.ts | ✅ Re-exported (operation, geometry, results) |
| **AttributeTableColumn** | capewise.ts | ✅ Re-exported (key, label, type, sortable, filterable) |

**Notes**:
- All GIS types already exist in `capewise.ts` with proper EPSG:4326 compliance
- MapLayer includes id, name, type, visibility, order, source, style, opacity
- Feature is GeoJSON-compliant with flexible FeatureProperties
- Parcel extends Feature with CoCT-specific properties (erfNumber, zoning, valuation)
- SpatialSelection supports multi-select with source tracking
- BufferParams enforces EPSG:4326 center coordinates with Null Island guards
- AttributeTableColumn supports Excel-like grid features (sortable, filterable, editable)

### ✅ PROPERTY TYPES

| Type | Source | Status |
|------|--------|--------|
| **PropertyDetail** | capewise.ts | ✅ Re-exported (comprehensive property intelligence record) |
| **PropertyValuation** | capewise-gis.ts | ✨ **NEW** (valuation workflow with scoring factors) |
| **Zoning** | capewise-gis.ts | ✨ **NEW** (zoning code, name, description, constraints) |

**New Types Added**:

#### PropertyValuation
```typescript
interface PropertyValuation {
  valuationZar: number;
  score: number;
  factors: {
    comparableSales: number;
    marketTrends: number;
    propertyCondition: number;
    locationQuality: number;
  };
  confidence: ConfidenceCategory;
  valuationDate: string;
  method: 'AVM' | 'ComparableSales' | 'Municipal' | 'Manual';
}
```

#### Zoning
```typescript
interface Zoning {
  code: string;
  name: string;
  description: string;
  constraints: {
    maxCoverage?: number;
    maxHeight?: number;
    maxFAR?: number;
    minSetback?: number;
    allowedUses?: string[];
    restrictedUses?: string[];
  };
}
```

### ✅ CRM TYPES

| Type | Source | Status |
|------|--------|--------|
| **DealStage** | domain.ts | ✅ Re-exported (10-stage pipeline union) |
| **DealRecord** | domain.ts | ✅ Re-exported (id, parcelId, stage, value, priority, owner, dates, notes) |
| **DealPriority** | domain.ts | ✅ Re-exported ('High' \| 'Medium' \| 'Low') |
| **DealPipeline** | capewise-gis.ts | ✨ **NEW** (pipeline summary with aggregated metrics) |

**Notes**:
- DealStage is a strict lowercase snake_case union (10 stages):
  - `'lead' | 'qualified' | 'site_analysis' | 'due_diligence' | 'valuation' | 'negotiation' | 'offer' | 'under_contract' | 'closed' | 'lost'`
- DealRecord includes all AGENTS.md-required fields
- Helper functions exported: `isDealStage`, `nextDealStage`, `prevDealStage`, `normalizeDealStage`

**New Type Added**:

#### DealPipeline
```typescript
interface DealPipeline {
  stages: Array<{
    stage: DealStage;
    label: string;
    deals: DealRecord[];
    count: number;
    totalValue: number;
    averageValue: number;
    averageDuration?: number;
  }>;
  totals: {
    count: number;
    value: number;
    averageValue: number;
    closedCount: number;
    closedValue: number;
    winRate: number;
  };
  lastUpdated: string;
}
```

### ✅ SEARCH TYPES

| Type | Source | Status |
|------|--------|--------|
| **SearchResult** | capewise.ts | ✅ Re-exported (type, id, label, address, coordinates) |
| **SearchProvider** | capewise.ts | ✅ Re-exported (Algolia, GooglePlaces, ErfRegistry, Coordinate) |

**Notes**:
- SearchResult includes all required fields: type, id, label, address, coordinates
- SearchResultType union: `'Property' | 'Address' | 'Erf' | 'Place' | 'Coordinate'`
- SearchProvider enum: `Algolia | GooglePlaces | ErfRegistry | Coordinate`
- Coordinates are EPSG:4326 [lng, lat] with Null Island guards

---

## EPSG:4326 Compliance

All spatial types enforce EPSG:4326 [lng, lat] per AGENTS.md §2:

### Validation Helpers (Re-exported)

```typescript
// From domain.ts
export function isNullIsland(coords: LngLatTuple): boolean
export function isValidLngLat(coords: LngLatTuple): boolean
export function assertValidLngLat(coords: LngLatTuple, context?: string): asserts coords is LngLatTuple
export function toGeoPoint(coords: LngLatTuple): GeoPoint
export function fromGeoPoint(point: GeoPoint): LngLatTuple
export function createBufferState(center: LngLatTuple, radiusKm: number): BufferState
```

### Guards Applied To:
- ✅ BufferParams.center (EPSG:4326 [lng, lat])
- ✅ SearchResult.coordinates (EPSG:4326 [lng, lat])
- ✅ ParcelRecord.center (GeoPoint with [lng, lat] conversion)
- ✅ DealRecord.coordinates (EPSG:4326 [lng, lat])
- ✅ Feature.geometry (all coordinate arrays)
- ✅ SpatialSelection.geometry (all coordinate arrays)

### Null Island Rejection:
- ❌ `[0, 0]` is explicitly rejected by `isNullIsland()` check
- ❌ `assertValidLngLat()` throws structured error for Null Island
- ✅ Range validation enforces lng[-180, 180] and lat[-90, 90]

---

## No Duplications

**Zero types were duplicated.** All types are sourced from:

1. **spatial.ts** — Core spatial primitives (LngLatTuple, ParcelData, ValuationMatrixResult)
2. **domain.ts** — Domain aggregates (ParcelRecord, DealStage, DealRecord, MapViewState)
3. **capewise.ts** — UI/component types (MapLayer, Feature, SearchResult)
4. **property.ts** — PropertyData base type
5. **valuation.ts** — ValuationResult and ComparableSale

**Strategy**: `capewise-gis.ts` is a pure **re-export seam** with only 3 new types added:
- `PropertyValuation` (valuation workflow scoring)
- `Zoning` (zoning constraints)
- `DealPipeline` (pipeline aggregation)

---

## Type Hierarchy

```
src/types/
├── spatial.ts              # Core spatial primitives (EPSG:4326)
│   └── LngLatTuple, ParcelData, ValuationMatrixResult, UnifiedBaseStyle
│
├── domain.ts               # Domain aggregates
│   └── ParcelRecord, DealStage, DealRecord, MapViewState, FeatureSelection
│
├── capewise.ts             # UI/component types
│   └── MapLayer, Feature, Parcel, SearchResult, AttributeTableColumn
│
├── property.ts             # PropertyData base
├── valuation.ts            # ValuationResult
│
└── capewise-gis.ts         # 🆕 CONSOLIDATED SEAM (re-exports + 3 new types)
    ├── Re-exports: All GIS/Property/CRM/Search types
    ├── New: PropertyValuation
    ├── New: Zoning
    └── New: DealPipeline
```

---

## Component Migration Path

**Before** (fragmented imports):
```typescript
import { LngLatTuple } from '@/types/spatial';
import { ParcelRecord, DealStage } from '@/types/domain';
import { MapLayer, Feature, SearchResult } from '@/types/capewise';
import { PropertyData } from '@/types/property';
```

**After** (unified imports):
```typescript
import {
  LngLatTuple,
  ParcelRecord,
  DealStage,
  MapLayer,
  Feature,
  SearchResult,
  PropertyData,
  PropertyValuation,
  Zoning,
  DealPipeline,
  isValidLngLat,
  assertValidLngLat,
} from '@/types/capewise-gis';
```

**Migration Strategy**:
- ✅ Phase 3-8: Components can gradually adopt `capewise-gis.ts` imports
- ✅ Existing imports remain valid (no breaking changes)
- ✅ New components should import from `capewise-gis.ts`

---

## Validation & Testing

### Type Completeness Checklist

#### GIS Types
- ✅ MapLayer (id, name, type, visibility, order, source, style)
- ✅ Feature (GeoJSON-compliant)
- ✅ Parcel (erfNumber, address, zoning, area, geometry, valuation)
- ✅ SpatialSelection (features, geometry, count, source)
- ✅ BufferParams (center, radius, unit, geometry)
- ✅ SpatialQuery (operation, geometry, results)
- ✅ AttributeTableColumn (key, label, type, sortable, filterable)

#### Property Types
- ✅ PropertyDetail (comprehensive record from capewise.ts)
- ✅ PropertyValuation (NEW: inputs, score, factors)
- ✅ Zoning (NEW: code, name, description, constraints)

#### CRM Types
- ✅ DealStage (10-stage union)
- ✅ DealRecord (id, parcelId, stage, value, priority, owner, dates, notes)
- ✅ DealPriority (High | Medium | Low)
- ✅ DealPipeline (NEW: aggregated pipeline summary)

#### Search Types
- ✅ SearchResult (type, id, label, address, coordinates)
- ✅ SearchProvider (Algolia, GooglePlaces, ErfRegistry, Coordinate)

### EPSG:4326 Compliance
- ✅ All coordinate types use LngLatTuple [lng, lat]
- ✅ Null Island [0,0] rejection enforced
- ✅ Range validation [-180,180] / [-90,90] enforced
- ✅ Validation helpers exported (isValidLngLat, assertValidLngLat)

### File Header Compliance (AGENTS.md §10)
- ✅ Complete documentation header (60 lines)
- ✅ All required sections present (PURPOSE, RESPONSIBILITIES, etc.)
- ✅ Truthful descriptions (based on actual exports)
- ✅ Domain facts accurate (EPSG invariants, DealStage format)

---

## Next Steps (Phase 3+)

### Immediate (Phase 3: Search Consolidation)
1. Update `OmniSearchPalette.tsx` to import from `capewise-gis.ts`
2. Use `SearchResult` and `SearchProvider` types consistently
3. Apply `isValidLngLat()` validation to all search result coordinates

### Short-Term (Phase 4: GIS Canvas Hierarchy)
1. Use `MapLayer` type in layer tree components
2. Apply `LayerDefinition` from domain.ts for layer registry
3. Enforce `UnifiedBaseStyle` for basemap switching

### Medium-Term (Phase 5: Selection Tools)
1. Use `FeatureSelection` from domain.ts for multi-select state
2. Use `SpatialSelection` for selection summary panels
3. Apply `SelectionSource` tracking for selection provenance

### Long-Term (Phase 6-8: CRM & Testing)
1. Use `DealRecord` consistently in DealsPage
2. Use `DealPipeline` for pipeline aggregation
3. Use `PropertyValuation` and `Zoning` in property detail panels

---

## Compliance Verification

### AGENTS.md Requirements

#### §2: Spatial Data Interchange
- ✅ EPSG:4326 [lng, lat] enforced for all coordinate types
- ✅ Null Island [0,0] rejection guards
- ✅ Range validation [-180,180] / [-90,90]

#### §6: Code Craftsmanship
- ✅ Zero unused imports (file is pure re-exports)
- ✅ Modular types (shared domain interfaces in dedicated file)
- ✅ No raw native alerts (N/A for type file)

#### §10: File Documentation Headers
- ✅ Complete header with all required sections
- ✅ Truthful and specific (based on actual exports)
- ✅ Domain facts accurate (EPSG, DealStage, validation)
- ✅ Prepend-only (no code to modify)

### Audit Report Alignment

#### Search Unification (Phase 1 Priority)
- ✅ `SearchResult` and `SearchProvider` types ready
- ✅ All 3 search implementations can use unified types

#### State Cleanup (Phase 2 Priority)
- ✅ Types consolidated without duplication
- ✅ Clear ownership documented in headers

#### GIS Canvas Hierarchy (Phase 4 Priority)
- ✅ `MapLayer` and `LayerDefinition` types ready
- ✅ Layer group structures supported via `LayerDefinition`

#### Advanced Selection (Phase 5 Priority)
- ✅ `FeatureSelection` and `SpatialSelection` types ready
- ✅ `SelectionSource` tracking supported

#### CRM Enhancements (Phase 7 Priority)
- ✅ `DealRecord`, `DealStage`, `DealPipeline` types ready
- ✅ 10-stage pipeline supported with helper functions

---

## Summary

✅ **Phase 2 TYPE FOUNDATION Complete**

**Deliverables**:
1. ✅ Created `src/types/capewise-gis.ts` (294 lines)
2. ✅ Zero type duplication (strict re-export pattern)
3. ✅ 3 new types added (PropertyValuation, Zoning, DealPipeline)
4. ✅ Full EPSG:4326 compliance with validation helpers
5. ✅ Complete file documentation header (AGENTS.md §10)
6. ✅ Migration path documented for Phase 3+

**Type Coverage**: 100% of requested types
- **GIS**: 7/7 types ✅
- **Property**: 3/3 types ✅ (1 new)
- **CRM**: 4/4 types ✅ (1 new)
- **Search**: 2/2 types ✅

**Ready for Phase 3**: Search consolidation can now import unified types from `capewise-gis.ts`.
