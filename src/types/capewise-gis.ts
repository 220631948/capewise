/**
 * ============================================================
 * FILE: src/types/capewise-gis.ts
 * PURPOSE:
 *   Consolidated GIS, Property, CRM, and Search type definitions for CapeWise.
 *   Re-exports and extends types from spatial.ts, domain.ts, and capewise.ts
 *   without duplication. Serves as the canonical import surface for GIS
 *   features, property intelligence, deal pipeline, and unified search.
 *
 * RESPONSIBILITIES:
 *   - Re-export core GIS types from spatial.ts and domain.ts
 *   - Re-export MapLayer, Feature, Parcel, SpatialSelection, BufferParams from capewise.ts
 *   - Re-export AttributeTableColumn from capewise.ts
 *   - Re-export PropertyDetail and Zoning types from capewise.ts
 *   - Re-export DealStage, DealRecord, DealPriority from domain.ts
 *   - Re-export SearchResult, SearchProvider from capewise.ts
 *   - Define missing PropertyValuation types if needed
 *
 * ARCHITECTURE ROLE:
 *   Single import point for GIS-heavy components (MapPage, LayerPanel,
 *   property drawers, CRM pipeline, search palettes). Sits atop spatial.ts,
 *   domain.ts, and capewise.ts — does not duplicate their contracts.
 *
 * KEY ELEMENTS:
 *   - GIS: MapLayer, Feature, Parcel, SpatialSelection, BufferParams, SpatialQuery, AttributeTableColumn
 *   - Property: PropertyDetail, PropertyValuation, Zoning
 *   - CRM: DealStage, DealRecord, DealPriority, DealPipeline
 *   - Search: SearchResult, SearchProvider
 *   - Spatial primitives: LngLatTuple, GeoPoint, isValidLngLat, assertValidLngLat
 *
 * DEPENDENCIES:
 *   - ./spatial (LngLatTuple, GeoPoint, spatial validation, ParcelData, ParcelProperties)
 *   - ./domain (DealStage, DealRecord, DealPriority, ParcelRecord, FeatureSelection, BufferState)
 *   - ./capewise (MapLayer, Feature, Parcel, SpatialSelection, BufferParams, SpatialQuery,
 *                 AttributeTableColumn, PropertyDetail, SearchResult, SearchProvider)
 *   - ./property (PropertyData)
 *   - ./valuation (ValuationResult)
 *
 * DATA FLOW:
 *   Input:
 *     Components import from this seam to get consistent type definitions
 *     for map interactions, property selection, deal management, and search.
 *   Output:
 *     Typed contracts consumed by MapPage, LayerPanel, RightDetailDrawer,
 *     DealsPage, OmniSearchPalette, and spatial analysis services.
 *
 * CHANGE NOTES:
 *   - All coordinates are EPSG:4326 [lng, lat] per AGENTS.md §2
 *   - Null Island [0,0] is rejected by validation helpers
 *   - This is a re-export consolidation — do NOT duplicate type definitions
 *   - PropertyValuation is a new type for property valuation workflows
 *
 * AI AGENT NOTES:
 *   - Import from this file for GIS/Property/CRM/Search types
 *   - Do NOT duplicate types — always re-export from source files
 *   - Enforce EPSG:4326 coordinates using isValidLngLat/assertValidLngLat
 *   - MapLayer, Feature, Parcel already exist in capewise.ts — use them
 * ============================================================
 */

// ============================================================
// SPATIAL PRIMITIVES — Re-exports from spatial.ts and domain.ts
// ============================================================

export type {
  // Coordinate types (EPSG:4326)
  LngLatTuple,
  LatLng,
  ProjectedXY,
  
  // Parcel data structures
  ParcelProperties,
  ParcelData,
  
  // Valuation structures
  MunicipalValuationBand,
  ValuationMatrixResult,
  ComparablePropertySale,
  ComparableMatch,
  
  // Validation
  SpatialValidationResult,
  
  // Basemap
  UnifiedBaseStyle,
} from './spatial';

export type {
  // Branded IDs
  ParcelId,
  ErfId,
  
  // GeoPoint
  GeoPoint,
  
  // Parcel records
  ParcelRecord,
  ParcelRecordProvenance,
  
  // Map state
  MapViewState,
  MapViewViewport,
  FlatMapViewState,
  
  // Selection and buffer
  FeatureSelection,
  BufferState,
  SelectionSource,
  
  // Layer definitions
  LayerDefinition,
  LayerCategory,
  GeometryType,
  SourceType,
} from './domain';

// ============================================================
// SPATIAL VALIDATION HELPERS — Re-exports from domain.ts
// ============================================================

export {
  isNullIsland,
  isValidLngLat,
  assertValidLngLat,
  toGeoPoint,
  fromGeoPoint,
  createBufferState,
} from './domain';

// ============================================================
// GIS LAYER TYPES — Re-exports from capewise.ts
// ============================================================

export type {
  MapLayerVisibility,
  MapLayerType,
  MapLayer,
  
  // Feature and geometry
  FeatureGeometry,
  FeatureProperties,
  Feature,
  Parcel,
  
  // Spatial selection
  SpatialSelectionSource,
  SpatialSelection,
  
  // Buffer analysis
  BufferUnit,
  BufferParams,
  
  // Spatial operations
  SpatialOperation,
  SpatialQuery,
  
  // Attribute table
  AttributeColumnType,
  AttributeTableColumn,
} from './capewise';

// ============================================================
// PROPERTY TYPES — Re-exports and extensions
// ============================================================

export type {
  PropertyDetail,
} from './capewise';

export type {
  PropertyData,
} from './property';

export type {
  ValuationResult,
  ComparableSale,
  ConfidenceCategory,
} from './valuation';

// Import ConfidenceCategory for use in PropertyValuation
import type { ConfidenceCategory } from './valuation';

/**
 * Property valuation workflow inputs and scoring.
 * Used in property valuation panels and AVM calculations.
 */
export interface PropertyValuation {
  /** Input valuation amount (ZAR) */
  valuationZar: number;
  
  /** Calculated valuation score (0-100) */
  score: number;
  
  /** Scoring factors breakdown */
  factors: {
    comparableSales: number;       // Weight from comparable sales
    marketTrends: number;          // Weight from market trends
    propertyCondition: number;     // Weight from property condition
    locationQuality: number;       // Weight from location factors
  };
  
  /** Confidence level */
  confidence: ConfidenceCategory;
  
  /** Valuation date */
  valuationDate: string;
  
  /** Valuation method */
  method: 'AVM' | 'ComparableSales' | 'Municipal' | 'Manual';
}

/**
 * Zoning information for a property.
 * Already defined in capewise.ts but re-shaped here for clarity.
 */
export interface Zoning {
  /** Zoning code (e.g., 'SR1', 'GB1', 'MU') */
  code: string;
  
  /** Zoning name (e.g., 'Single Residential 1') */
  name: string;
  
  /** Zoning description */
  description: string;
  
  /** Zoning constraints and allowances */
  constraints: {
    maxCoverage?: number;          // Maximum coverage ratio (0-1)
    maxHeight?: number;            // Maximum building height (meters)
    maxFAR?: number;               // Maximum Floor Area Ratio
    minSetback?: number;           // Minimum setback distance (meters)
    allowedUses?: string[];        // Permitted land uses
    restrictedUses?: string[];     // Prohibited land uses
  };
}

// ============================================================
// CRM TYPES — Re-exports from domain.ts
// ============================================================

import type { DealStage, DealRecord, DealPriority } from './domain';

export type {
  DealStage,
  DealRecord,
  DealPriority,
};

export {
  DEAL_STAGES_ORDERED,
  DEAL_STAGE_LABELS,
  isDealStage,
  nextDealStage,
  prevDealStage,
  normalizeDealStage,
} from './domain';

/**
 * Deal pipeline summary for CRM dashboard.
 * Aggregates deals by stage with metrics.
 */
export interface DealPipeline {
  /** Pipeline stages with aggregated deals */
  stages: Array<{
    stage: DealStage;
    label: string;
    deals: DealRecord[];
    count: number;
    totalValue: number;
    averageValue: number;
    averageDuration?: number;
  }>;
  
  /** Total pipeline metrics */
  totals: {
    count: number;
    value: number;
    averageValue: number;
    closedCount: number;
    closedValue: number;
    winRate: number;               // Percentage (0-100)
  };
  
  /** Last updated timestamp */
  lastUpdated: string;
}

// ============================================================
// SEARCH TYPES — Re-exports from capewise.ts
// ============================================================

export type {
  SearchResultType,
  SearchResult,
} from './capewise';

export {
  SearchProvider,
} from './capewise';
