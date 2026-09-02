/**
 * ============================================================
 * FILE: src/types/capewise.ts
 * PURPOSE:
 *   Consolidated type system for the CapeWise GIS + CRM platform.
 *   Defines all GIS, property intelligence, CRM/deals, and search interfaces
 *   following AGENTS.md spatial invariants (EPSG:4326 for data, EPSG:3857 for rendering).
 *   Created during Phase 2 Foundation consolidation to eliminate type duplications
 *   and provide a single source of truth for the platform's core domain contracts.
 *
 * RESPONSIBILITIES:
 *   - Define GIS map layer contracts (MapLayer, Feature, SpatialSelection, BufferParams)
 *   - Define parcel/property domain types (Parcel, PropertyDetail, Zoning)
 *   - Define CRM/deal pipeline types (Deal, DealStage, DealPipeline)
 *   - Define search contracts (SearchResult, SearchProvider)
 *   - Define attribute table column schema (AttributeTableColumn)
 *   - Enforce EPSG:4326 coordinate conventions ([lng, lat])
 *
 * ARCHITECTURE ROLE:
 *   Central type registry imported by map components, property panels, CRM workflows,
 *   search implementations, spatial analysis services, and attribute table grids.
 *   Bridges existing spatial.ts (low-level geo primitives) and property.ts (aggregate model).
 *
 * KEY ELEMENTS:
 *   GIS Types:
 *   - MapLayer, MapLayerType, MapLayerVisibility
 *   - Feature, FeatureGeometry, FeatureProperties
 *   - Parcel (extends Feature with CoCT-specific parcel properties)
 *   - SpatialSelection, SpatialSelectionSource
 *   - BufferParams, BufferUnit
 *   - SpatialQuery, SpatialOperation
 *   - AttributeTableColumn, AttributeColumnType
 *
 *   Property Types:
 *   - PropertyDetail (comprehensive property intelligence record)
 *   - PropertyValuation (valuation input/output with scoring factors)
 *   - Zoning (CoCT zoning schema with constraints)
 *
 *   CRM/Deal Types:
 *   - DealStage (10-stage acquisition pipeline enum)
 *   - Deal (CRM deal record with lifecycle tracking)
 *   - DealPipeline (deals grouped by stage for Kanban view)
 *   - DealPriority (High | Medium | Low)
 *
 *   Search Types:
 *   - SearchResult (unified search result from multiple providers)
 *   - SearchResultType (Property | Address | Erf | Place | Coordinate)
 *   - SearchProvider (Algolia | GooglePlaces | ErfRegistry | Coordinate)
 *
 * DEPENDENCIES:
 *   - ./spatial (LngLatTuple, ParcelProperties for low-level geo primitives)
 *   - ./property (PropertyData as base aggregate — PropertyDetail extends it)
 *
 * DATA FLOW:
 *   Input:
 *     Map interactions, property queries, CRM workflows, search requests
 *   Output:
 *     Type-safe contracts consumed by components, services, hooks, and stores
 *
 * CHANGE NOTES:
 *   - Coordinates MUST be [lng, lat] (EPSG:4326). Do not flip to [lat, lng].
 *   - Null Island ([0, 0]) is invalid — services should reject this coordinate.
 *   - Longitude range: [-180, 180]; Latitude range: [-90, 90]
 *   - DealStage expanded from 5 stages (audit report) to 10 stages for professional CRM
 *   - PropertyDetail is the superset of PropertyData (from property.ts) + GIS fields
 *
 * AI AGENT NOTES:
 *   - Do NOT duplicate these types in component files or services (AGENTS.md §6)
 *   - Import from this file, not from inline interface definitions
 *   - When extending types, preserve the base contracts (e.g., Feature → Parcel)
 *   - DealStage order matters for pipeline progression logic
 *   - SearchProvider enum used for result provenance tracking and fallback chains
 * ============================================================
 */

import type { LngLatTuple, ParcelProperties } from './spatial';
import type { PropertyData } from './property';

// ============================================================
// GIS TYPES
// ============================================================

/**
 * Map layer visibility state
 */
export type MapLayerVisibility = 'visible' | 'hidden';

/**
 * Map layer type classification
 */
export type MapLayerType = 
  | 'vector'          // Vector tiles (parcels, zoning)
  | 'raster'          // Satellite, aerial imagery
  | 'geojson'         // Client-side GeoJSON layers
  | 'heatmap'         // Density visualization
  | 'cluster'         // Point clustering
  | 'extrusion'       // 3D building extrusions
  | 'symbol'          // Point symbols/markers
  | 'line'            // Linear features (roads, boundaries)
  | 'fill'            // Polygon fills (zoning, parcels)
  | 'fill-extrusion'; // 3D polygons

/**
 * Map layer definition for layer panel and rendering engine.
 * Coordinates in source data MUST be EPSG:4326 ([lng, lat]).
 * Rendering engine (MapLibre GL) reprojects to EPSG:3857 automatically.
 */
export interface MapLayer {
  id: string;
  name: string;
  type: MapLayerType;
  visibility: MapLayerVisibility;
  order: number;              // Z-index order (higher = on top)
  source: string;             // Source ID (e.g., 'coct-parcels', 'satellite-raster')
  style?: Record<string, any>; // MapLibre paint/layout style spec
  opacity?: number;           // 0.0 to 1.0
  minZoom?: number;           // Minimum zoom level for visibility
  maxZoom?: number;           // Maximum zoom level for visibility
  metadata?: Record<string, any>; // Custom layer metadata
}

/**
 * GeoJSON geometry types
 */
export type FeatureGeometry = 
  | { type: 'Point'; coordinates: LngLatTuple }
  | { type: 'LineString'; coordinates: LngLatTuple[] }
  | { type: 'Polygon'; coordinates: LngLatTuple[][] }
  | { type: 'MultiPolygon'; coordinates: LngLatTuple[][][] }
  | { type: 'MultiPoint'; coordinates: LngLatTuple[] }
  | { type: 'MultiLineString'; coordinates: LngLatTuple[][] };

/**
 * Feature properties (flexible key-value store)
 */
export interface FeatureProperties {
  [key: string]: any;
}

/**
 * GeoJSON Feature (EPSG:4326 standard).
 * Base type for all map features.
 */
export interface Feature<P = FeatureProperties> {
  id: string | number;
  type: 'Feature';
  geometry: FeatureGeometry;
  properties: P;
}

/**
 * CoCT Cadastral Parcel (extends Feature with parcel-specific properties).
 * Coordinates MUST be EPSG:4326 ([lng, lat]).
 */
export interface Parcel extends Feature<ParcelProperties> {
  properties: ParcelProperties & {
    erfNumber?: string;
    address?: string;
    zoning?: string;
    area?: number;              // Square meters
    valuation?: number;         // ZAR (South African Rand)
    ownershipType?: string;     // 'Private' | 'Municipal' | 'National' | 'Unknown'
    landUse?: string;           // Residential, Commercial, Industrial, etc.
    municipalAccount?: string;  // CoCT account number
  };
}

/**
 * Spatial selection source (how the selection was made)
 */
export type SpatialSelectionSource = 
  | 'click'           // Single click
  | 'box'             // Box select (drag rectangle)
  | 'lasso'           // Lasso select (freehand polygon)
  | 'radius'          // Radius/buffer select
  | 'attribute'       // Select by attribute query
  | 'intersection';   // Spatial intersection query

/**
 * Spatial selection result (multi-select support)
 */
export interface SpatialSelection {
  features: Feature[];
  geometry: FeatureGeometry | null;  // Union geometry of all selected features
  count: number;
  source: SpatialSelectionSource;
  timestamp: string;                 // ISO 8601 timestamp
  bounds?: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
}

/**
 * Buffer unit for proximity analysis
 */
export type BufferUnit = 'meters' | 'kilometers' | 'miles' | 'feet';

/**
 * Buffer parameters for proximity/radius analysis.
 * Center coordinates MUST be EPSG:4326 ([lng, lat]).
 * Null Island ([0, 0]) MUST be rejected by validation logic.
 */
export interface BufferParams {
  center: LngLatTuple;
  radius: number;
  unit: BufferUnit;
  geometry?: FeatureGeometry;  // Pre-computed buffer polygon (optional optimization)
  rings?: number[];            // Multi-ring buffer distances (e.g., [500, 1000, 2000])
  dissolve?: boolean;          // Whether to dissolve overlapping buffers
}

/**
 * Spatial operation types for spatial analysis
 */
export type SpatialOperation = 
  | 'buffer'
  | 'intersect'
  | 'union'
  | 'difference'
  | 'clip'
  | 'dissolve'
  | 'centroid'
  | 'convex-hull'
  | 'voronoi'
  | 'nearest';

/**
 * Spatial query definition (for spatial analysis workflows)
 */
export interface SpatialQuery {
  operation: SpatialOperation;
  geometry: FeatureGeometry;
  targetLayer?: string;              // Layer ID to query against
  results?: Feature[];               // Query results (populated after execution)
  params?: Record<string, any>;      // Operation-specific parameters
  executedAt?: string;               // ISO 8601 timestamp of execution
}

/**
 * Attribute table column type
 */
export type AttributeColumnType = 
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'currency'
  | 'geometry'
  | 'url';

/**
 * Attribute table column definition (for Excel-like grid)
 */
export interface AttributeTableColumn {
  key: string;                       // Property key in feature.properties
  label: string;                     // Human-readable column header
  type: AttributeColumnType;
  sortable: boolean;
  filterable: boolean;
  width?: number;                    // Column width in pixels
  format?: string;                   // Display format (e.g., '0,0.00' for numbers)
  editable?: boolean;                // Whether the column allows inline editing
  required?: boolean;                // Whether the field is required (for validation)
  options?: string[];                // Dropdown options (for categorical fields)
}

// ============================================================
// PROPERTY TYPES
// ============================================================

/**
 * Comprehensive property intelligence record.
 * Extends PropertyData (from property.ts) with GIS-specific fields.
 * Coordinates MUST be EPSG:4326 ([lng, lat]).
 */
export interface PropertyDetail extends PropertyData {
  // Core identification
  id: string;
  erfNumber: string;
  address: string;
  
  // Spatial location (EPSG:4326)
  location: {
    lat: number;
    lng: number;
  };
  coordinates: LngLatTuple;          // [lng, lat] — redundant with location but required by GIS ops
  
  // Geometry
  geometry?: FeatureGeometry;        // Full parcel boundary polygon
  
  // Zoning and land use
  zoning?: Zoning;
  landUse?: string;
  
  // Valuation (CoCT statutory valuation)
  // Note: 'valuation' is inherited from PropertyData as ValuationResult
  // Extended valuation data is stored separately
  valuationDetail?: PropertyValuation; // Extended valuation with factors
  municipalValue?: number;           // Official municipal roll value (ZAR)
  marketValue?: number;              // Estimated market value (ZAR)
  
  // Physical characteristics
  area?: number;                     // Square meters
  extent?: number;                   // Same as area (CoCT terminology)
  buildingArea?: number;             // Built-up area (square meters)
  storeys?: number;
  yearBuilt?: number;
  
  // Ownership
  ownershipType?: 'Private' | 'Municipal' | 'National' | 'Provincial' | 'Unknown';
  ownerName?: string;
  titleDeedNumber?: string;
  
  // Municipal services
  municipalAccount?: string;
  monthlyRates?: number;             // ZAR
  monthlyUtilities?: number;         // ZAR (water + electricity + refuse)
  
  // Environmental and risk
  environmentalZones?: string[];     // Overlay zones (flood, fire, heritage, etc.)
  riskScore?: number;                // 0-100 composite risk score
  
  // Analytics
  comparableSales?: Array<{
    id: string;
    erfNumber: string;
    address: string;
    distance: number;                // Meters
    value: number;                   // ZAR
    saleDate?: string;
    score: number;                   // Match score (0-100)
  }>;
  
  // Metadata
  tenantId: string;
  lastUpdated: string;
  status: 'active' | 'archived';
  dataSource?: 'coct' | 'wcgp' | 'manual' | 'import';
}

/**
 * Property valuation input/output with scoring factors.
 * Follows CoCT General Valuation Roll (GV2025) statutory framework.
 */
export interface PropertyValuation {
  // Input parameters
  inputs: {
    municipalValue?: number;         // ZAR (from GV roll)
    landValue?: number;              // ZAR
    improvementValue?: number;       // ZAR
    comparableSales?: Array<{
      value: number;
      distance: number;
      saleDate?: string;
    }>;
  };
  
  // Output valuation
  estimatedValue: number;            // ZAR
  valuationMethod: 'municipal' | 'comparable-sales' | 'ml-model' | 'manual';
  confidence: 'High' | 'Moderate' | 'Low';
  
  // Scoring factors (contribution to final valuation)
  factors: {
    locationScore: number;           // 0-100 (proximity to amenities, transport)
    zoningScore: number;             // 0-100 (zoning rights and bulk potential)
    conditionScore: number;          // 0-100 (property condition/age)
    marketScore: number;             // 0-100 (recent comparable sales trends)
  };
  
  // Valuation date
  valuationDate: string;             // ISO 8601 timestamp
  expiresAt?: string;                // ISO 8601 timestamp (for cached valuations)
}

/**
 * CoCT DMS 2015 Zoning Scheme definition.
 * Defines permitted land uses, building heights, coverage, and bulk constraints.
 */
export interface Zoning {
  code: string;                      // e.g., 'SR1', 'GR4', 'MU2', 'GB1'
  name: string;                      // e.g., 'Single Residential Zone 1'
  description: string;               // Full zoning scheme description
  
  // Permitted uses
  primaryUses: string[];             // e.g., ['Single dwelling', 'Home occupation']
  consentUses?: string[];            // Uses requiring consent
  prohibitedUses?: string[];         // Explicitly prohibited uses
  
  // Bulk constraints
  constraints: {
    maxCoverage?: number;            // Percentage (e.g., 50 for 50%)
    maxHeight?: number;              // Meters
    maxFAR?: number;                 // Floor Area Ratio
    minSetback?: {
      front?: number;                // Meters
      side?: number;
      rear?: number;
    };
    maxDensity?: number;             // Dwelling units per hectare
  };
  
  // Parking requirements
  parkingRatio?: string;             // e.g., '2 bays per dwelling'
  
  // Metadata
  scheme: 'DMS2015' | 'DMS1985' | 'Custom';
  municipality: 'CoCT' | 'Other';
  lastUpdated?: string;
}

// ============================================================
// CRM/DEAL TYPES
// ============================================================

/**
 * Deal priority classification
 */
export type DealPriority = 'High' | 'Medium' | 'Low';

/**
 * Property acquisition pipeline stage (10-stage professional CRM).
 * Order matters for stage progression logic.
 */
export enum DealStage {
  Lead = 'Lead',                           // Initial lead/prospect
  Qualified = 'Qualified',                 // Qualified opportunity
  SiteAnalysis = 'SiteAnalysis',           // Site inspection and analysis
  DueDiligence = 'DueDiligence',           // Legal, environmental, zoning DD
  Valuation = 'Valuation',                 // Formal valuation (GV roll + comps)
  Negotiation = 'Negotiation',             // Price negotiation
  Offer = 'Offer',                         // Offer submitted
  UnderContract = 'UnderContract',         // Offer accepted, contract signed
  Closed = 'Closed',                       // Deal closed (successful acquisition)
  Lost = 'Lost'                            // Deal lost (unsuccessful)
}

/**
 * CRM deal record with lifecycle tracking.
 * Represents a property acquisition opportunity through the pipeline.
 */
export interface Deal {
  // Core identification
  id: string;
  parcelId: string;                        // Reference to property/parcel
  projectName?: string;                    // Deal name/title
  
  // Property context
  address?: string;
  erfNumber?: string;
  coordinates?: LngLatTuple;               // [lng, lat] EPSG:4326
  
  // Pipeline state
  stage: DealStage;
  priority?: DealPriority;
  
  // Financial
  value: number;                           // Deal value (ZAR)
  estimatedValue?: number;                 // Estimated value (ZAR)
  offerAmount?: number;                    // Submitted offer amount (ZAR)
  
  // Ownership and assignment
  ownerUid: string;                        // Firebase Auth UID of deal owner
  assignedTo?: string[];                   // UIDs of assigned team members
  tenantId?: string;                       // Multi-tenant scope
  
  // Dates
  createdAt: string | Date;                // ISO 8601 or Firestore Timestamp
  updatedAt: string | Date;
  expectedCloseDate?: string;              // ISO 8601
  closedAt?: string;                       // ISO 8601 (if stage = Closed or Lost)
  
  // Notes and metadata
  notes?: string;                          // Rich text notes
  tags?: string[];                         // Categorical tags (e.g., ['urgent', 'commercial'])
  attachments?: Array<{
    id: string;
    name: string;
    url: string;
    type: string;                          // MIME type
    uploadedAt: string;
  }>;
  
  // Tracking
  stageHistory?: Array<{
    stage: DealStage;
    enteredAt: string;                     // ISO 8601
    exitedAt?: string;
    duration?: number;                     // Milliseconds
  }>;
  
  // Activity
  lastActivity?: string;                   // ISO 8601
  activityCount?: number;
}

/**
 * Deal pipeline grouping (for Kanban board view).
 * Groups deals by stage with aggregate metrics.
 */
export interface DealPipeline {
  stage: DealStage;
  deals: Deal[];
  
  // Aggregate metrics per stage
  count: number;
  totalValue: number;                      // Sum of all deal values in stage (ZAR)
  averageValue: number;                    // Average deal value in stage (ZAR)
  averageDuration?: number;                // Average time in stage (milliseconds)
}

// ============================================================
// SEARCH TYPES
// ============================================================

/**
 * Search result type classification
 */
export type SearchResultType = 
  | 'Property'        // Full property record (from Firestore/Algolia)
  | 'Address'         // Address only (from Google Places)
  | 'Erf'             // Erf number lookup (from cadastre registry)
  | 'Place'           // Named place (from Google Places)
  | 'Coordinate';     // Direct coordinate input (lat,lng)

/**
 * Search provider/source
 */
export enum SearchProvider {
  Algolia = 'Algolia',                     // Algolia property search index
  GooglePlaces = 'GooglePlaces',           // Google Places Autocomplete API
  ErfRegistry = 'ErfRegistry',             // CoCT cadastre erf number registry
  Coordinate = 'Coordinate'                // Direct coordinate parsing
}

/**
 * Unified search result from multiple providers.
 * Coordinates MUST be EPSG:4326 ([lng, lat]).
 */
export interface SearchResult {
  // Core identification
  id: string;
  type: SearchResultType;
  provider: SearchProvider;
  
  // Display
  label: string;                           // Primary display text
  description?: string;                    // Secondary text (e.g., suburb, context)
  
  // Location
  address?: string;
  erfNumber?: string;
  coordinates?: LngLatTuple;               // [lng, lat] EPSG:4326
  bounds?: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  
  // Metadata
  score?: number;                          // Search relevance score (0-1)
  propertyId?: string;                     // Link to full PropertyDetail
  metadata?: Record<string, any>;          // Provider-specific metadata
  
  // Actions
  action?: 'navigate' | 'select' | 'preview'; // Default action on selection
}

// ============================================================
// UTILITY TYPES
// ============================================================

/**
 * Coordinate validation result
 */
export interface CoordinateValidation {
  isValid: boolean;
  coordinate: LngLatTuple;
  errors: string[];                        // Validation error messages
}

/**
 * Validates EPSG:4326 coordinates against Null Island and range boundaries.
 * 
 * @param coords - [lng, lat] tuple to validate
 * @returns CoordinateValidation result
 */
export function validateCoordinates(coords: LngLatTuple): CoordinateValidation {
  const [lng, lat] = coords;
  const errors: string[] = [];
  
  // Null Island guard (AGENTS.md requirement)
  if (lng === 0 && lat === 0) {
    errors.push('Null Island ([0, 0]) is not a valid coordinate for CapeWise operations');
  }
  
  // Longitude range: [-180, 180]
  if (lng < -180 || lng > 180) {
    errors.push(`Longitude ${lng} out of range [-180, 180]`);
  }
  
  // Latitude range: [-90, 90]
  if (lat < -90 || lat > 90) {
    errors.push(`Latitude ${lat} out of range [-90, 90]`);
  }
  
  return {
    isValid: errors.length === 0,
    coordinate: coords,
    errors
  };
}

/**
 * Cape Town metropolitan bounds (EPSG:4326).
 * Used for basic sanity checks on property coordinates.
 */
export const CAPE_TOWN_BOUNDS: [number, number, number, number] = [
  18.3, -34.3, 18.9, -33.7
]; // [minLng, minLat, maxLng, maxLat]

/**
 * Checks if coordinates fall within Cape Town metropolitan area.
 * 
 * @param coords - [lng, lat] tuple
 * @returns true if within Cape Town bounds
 */
export function isInCapeTown(coords: LngLatTuple): boolean {
  const [lng, lat] = coords;
  const [minLng, minLat, maxLng, maxLat] = CAPE_TOWN_BOUNDS;
  return lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;
}
