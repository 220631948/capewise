/**
 * ============================================================
 * FILE: .agents/type_system_architect/usage_examples.ts
 * PURPOSE:
 *   Example code demonstrating correct usage of the consolidated
 *   CapeWise type system (capewise.ts). Shows how to use GIS types,
 *   property types, CRM types, and search types following AGENTS.md
 *   spatial invariants.
 *
 * RESPONSIBILITIES:
 *   - Provide reference implementations for type usage
 *   - Demonstrate coordinate validation patterns
 *   - Show proper EPSG:4326 convention adherence
 *
 * ARCHITECTURE ROLE:
 *   Developer reference documentation for Phase 2+ implementation agents.
 *
 * KEY ELEMENTS:
 *   - Example functions for each type category
 *   - Validation patterns
 *   - Common usage scenarios
 *
 * DEPENDENCIES:
 *   - @/types/capewise (all consolidated types)
 *
 * DATA FLOW:
 *   Input:
 *     Example data demonstrating type structure
 *   Output:
 *     Reference patterns for consuming types
 *
 * CHANGE NOTES:
 *   - Examples use Cape Town coordinates (EPSG:4326)
 *   - All coordinates validated before use
 *
 * AI AGENT NOTES:
 *   - Copy these patterns when implementing components/services
 *   - Always validate coordinates before spatial operations
 * ============================================================
 */

// Note: This file is for documentation purposes only.
// It demonstrates correct type usage patterns.

import {
  // GIS Types
  type MapLayer,
  type MapLayerType,
  type Feature,
  type Parcel,
  type SpatialSelection,
  type BufferParams,
  type SpatialQuery,
  type AttributeTableColumn,
  
  // Property Types
  type PropertyDetail,
  type PropertyValuation,
  type Zoning,
  
  // CRM Types
  type Deal,
  DealStage, // Enum - import as value
  type DealPipeline,
  type DealPriority,
  
  // Search Types
  type SearchResult,
  SearchProvider, // Enum - import as value
  type SearchResultType,
  
  // Utility functions
  validateCoordinates,
  isInCapeTown,
  CAPE_TOWN_BOUNDS
} from '../../src/types/capewise';

import type { LngLatTuple } from '../../src/types/spatial';

// ============================================================
// EXAMPLE 1: Map Layer Definition
// ============================================================

/**
 * Example: Create a parcel vector layer
 */
function createParcelLayer(): MapLayer {
  return {
    id: 'coct-parcels',
    name: 'CoCT Cadastral Parcels',
    type: 'fill' as MapLayerType,
    visibility: 'visible',
    order: 10,
    source: 'coct-parcels-source',
    style: {
      'fill-color': '#0e98d9',
      'fill-opacity': 0.3,
      'fill-outline-color': '#0e98d9'
    },
    opacity: 0.8,
    minZoom: 12,
    maxZoom: 22
  };
}

// ============================================================
// EXAMPLE 2: Coordinate Validation
// ============================================================

/**
 * Example: Validate coordinates before spatial operation
 */
function validateAndProcessCoordinates(coords: LngLatTuple): void {
  // Step 1: Validate EPSG:4326 constraints
  const validation = validateCoordinates(coords);
  
  if (!validation.isValid) {
    throw new Error(`Invalid coordinates: ${validation.errors.join(', ')}`);
  }
  
  // Step 2: Optional Cape Town bounds check
  if (!isInCapeTown(coords)) {
    console.warn('Coordinates outside Cape Town metro area');
  }
  
  // Step 3: Proceed with spatial operation
  console.log('Valid coordinates:', coords);
}

// Example usage
const capeTownCBD: LngLatTuple = [18.4241, -33.9249];
validateAndProcessCoordinates(capeTownCBD);

// ============================================================
// EXAMPLE 3: Creating a Parcel Feature
// ============================================================

/**
 * Example: Create a parcel feature from CoCT cadastral data
 */
function createParcelFeature(): Parcel {
  return {
    id: 'parcel-wcgp-1029',
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4241, -33.9249],
        [18.4251, -33.9249],
        [18.4251, -33.9259],
        [18.4241, -33.9259],
        [18.4241, -33.9249]
      ]]
    },
    properties: {
      OBJECTID: 1029,
      ERF_NO: '1029',
      erfNumber: '1029',
      address: '5 Retreat Road, Cafda Village, Retreat',
      zoning: 'SR1',
      area: 492,
      valuation: 1450000,
      OFC_VAL: 1450000,
      SUBURB: 'Retreat',
      SHAPE_Area: 492,
      ownershipType: 'Private',
      landUse: 'Residential',
      municipalAccount: 'CT-1029-2025'
    }
  };
}

// ============================================================
// EXAMPLE 4: Multi-Select Spatial Selection
// ============================================================

/**
 * Example: Create a spatial selection result from box select
 */
function createBoxSelection(features: Feature[]): SpatialSelection {
  // In real implementation, compute union geometry using Turf.js
  return {
    features,
    geometry: null, // Would be computed union polygon
    count: features.length,
    source: 'box',
    timestamp: new Date().toISOString(),
    bounds: [18.4, -33.95, 18.45, -33.92] // [minLng, minLat, maxLng, maxLat]
  };
}

// ============================================================
// EXAMPLE 5: Parametric Buffer Configuration
// ============================================================

/**
 * Example: Create a multi-ring buffer around a property
 */
function createMultiRingBuffer(center: LngLatTuple): BufferParams {
  // Validate coordinates first
  const validation = validateCoordinates(center);
  if (!validation.isValid) {
    throw new Error('Invalid center coordinates');
  }
  
  return {
    center,
    radius: 1000, // Primary radius
    unit: 'meters',
    rings: [500, 1000, 2000], // Multi-ring distances
    dissolve: true // Dissolve overlapping buffers
  };
}

// Example usage
const bufferParams = createMultiRingBuffer([18.4241, -33.9249]);

// ============================================================
// EXAMPLE 6: Spatial Query Definition
// ============================================================

/**
 * Example: Define a spatial intersection query
 */
function createIntersectionQuery(): SpatialQuery {
  return {
    operation: 'intersect',
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4, -33.95],
        [18.45, -33.95],
        [18.45, -33.92],
        [18.4, -33.92],
        [18.4, -33.95]
      ]]
    },
    targetLayer: 'coct-parcels',
    params: {
      includePartial: true // Include partially intersecting features
    }
  };
}

// ============================================================
// EXAMPLE 7: Attribute Table Column Definition
// ============================================================

/**
 * Example: Define columns for parcel attribute table
 */
function createAttributeTableColumns(): AttributeTableColumn[] {
  return [
    {
      key: 'erfNumber',
      label: 'Erf Number',
      type: 'string',
      sortable: true,
      filterable: true,
      width: 120,
      required: true
    },
    {
      key: 'address',
      label: 'Address',
      type: 'string',
      sortable: true,
      filterable: true,
      width: 300
    },
    {
      key: 'zoning',
      label: 'Zoning',
      type: 'string',
      sortable: true,
      filterable: true,
      width: 100,
      options: ['SR1', 'SR2', 'GR4', 'MU2', 'GB1'] // Dropdown options
    },
    {
      key: 'area',
      label: 'Area (m²)',
      type: 'number',
      sortable: true,
      filterable: true,
      width: 120,
      format: '0,0.00'
    },
    {
      key: 'valuation',
      label: 'Valuation',
      type: 'currency',
      sortable: true,
      filterable: true,
      width: 150,
      format: 'R 0,0'
    }
  ];
}

// ============================================================
// EXAMPLE 8: Property Detail Record
// ============================================================

/**
 * Example: Create a comprehensive property detail record
 */
function createPropertyDetail(): PropertyDetail {
  return {
    // Core identification
    id: 'wcgp-1029',
    erfNumber: '1029',
    address: '5 Retreat Road, Cafda Village, Retreat',
    
    // Spatial location (EPSG:4326)
    location: { lat: -33.9249, lng: 18.4241 },
    coordinates: [18.4241, -33.9249],
    
    // Geometry
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4241, -33.9249],
        [18.4251, -33.9249],
        [18.4251, -33.9259],
        [18.4241, -33.9259],
        [18.4241, -33.9249]
      ]]
    },
    
    // Zoning
    zoning: {
      code: 'SR1',
      name: 'Single Residential Zone 1',
      description: 'Single dwelling residential zone',
      primaryUses: ['Single dwelling', 'Home occupation'],
      consentUses: ['Guest house', 'Additional dwelling'],
      prohibitedUses: ['Industrial', 'Commercial'],
      constraints: {
        maxCoverage: 50,
        maxHeight: 8,
        maxFAR: 0.5,
        minSetback: { front: 4.5, side: 1.5, rear: 3.0 },
        maxDensity: 25
      },
      parkingRatio: '2 bays per dwelling',
      scheme: 'DMS2015',
      municipality: 'CoCT'
    },
    landUse: 'Residential',
    
    // Valuation
    valuationDetail: {
      inputs: {
        municipalValue: 1450000,
        landValue: 800000,
        improvementValue: 650000,
        comparableSales: [
          { value: 1500000, distance: 250, saleDate: '2025-06-15' },
          { value: 1420000, distance: 380, saleDate: '2025-07-20' }
        ]
      },
      estimatedValue: 1485000,
      valuationMethod: 'comparable-sales',
      confidence: 'High',
      factors: {
        locationScore: 78,
        zoningScore: 65,
        conditionScore: 72,
        marketScore: 85
      },
      valuationDate: new Date().toISOString()
    },
    municipalValue: 1450000,
    marketValue: 1485000,
    
    // Physical characteristics
    area: 492,
    extent: 492,
    buildingArea: 180,
    storeys: 1,
    yearBuilt: 1995,
    
    // Ownership
    ownershipType: 'Private',
    ownerName: 'Smith, J.',
    titleDeedNumber: 'T123456/2010',
    
    // Municipal services
    municipalAccount: 'CT-1029-2025',
    monthlyRates: 499,
    monthlyUtilities: 850,
    
    // Metadata
    tenantId: 'tenant-abc123',
    lastUpdated: new Date().toISOString(),
    status: 'active',
    dataSource: 'coct'
  };
}

// ============================================================
// EXAMPLE 9: CRM Deal Record
// ============================================================

/**
 * Example: Create a property acquisition deal
 */
function createDeal(): Deal {
  return {
    // Core identification
    id: 'deal-1029-2025',
    parcelId: 'wcgp-1029',
    projectName: '5 Retreat Road Acquisition',
    
    // Property context
    address: '5 Retreat Road, Cafda Village, Retreat',
    erfNumber: '1029',
    coordinates: [18.4241, -33.9249],
    
    // Pipeline state
    stage: DealStage.Valuation,
    priority: 'High' as DealPriority,
    
    // Financial
    value: 1450000,
    estimatedValue: 1485000,
    offerAmount: 1420000,
    
    // Ownership
    ownerUid: 'user-abc123',
    assignedTo: ['user-abc123', 'user-def456'],
    tenantId: 'tenant-abc123',
    
    // Dates
    createdAt: new Date('2025-08-01').toISOString(),
    updatedAt: new Date().toISOString(),
    expectedCloseDate: new Date('2025-12-15').toISOString(),
    
    // Notes
    notes: 'Zoning: SR1 • Extent: 492m² • Est. Rates: R 499/mo (GV2025 Roll)',
    tags: ['residential', 'urgent', 'southern-suburbs'],
    
    // Tracking
    stageHistory: [
      {
        stage: DealStage.Lead,
        enteredAt: new Date('2025-08-01').toISOString(),
        exitedAt: new Date('2025-08-05').toISOString(),
        duration: 4 * 24 * 60 * 60 * 1000 // 4 days
      },
      {
        stage: DealStage.Qualified,
        enteredAt: new Date('2025-08-05').toISOString(),
        exitedAt: new Date('2025-08-12').toISOString(),
        duration: 7 * 24 * 60 * 60 * 1000 // 7 days
      },
      {
        stage: DealStage.Valuation,
        enteredAt: new Date('2025-08-12').toISOString()
      }
    ],
    lastActivity: new Date().toISOString(),
    activityCount: 14
  };
}

// ============================================================
// EXAMPLE 10: Deal Pipeline Grouping
// ============================================================

/**
 * Example: Create pipeline view for Kanban board
 */
function createDealPipeline(deals: Deal[]): DealPipeline[] {
  const stages = Object.values(DealStage);
  
  return stages.map(stage => {
    const stageDeals = deals.filter(d => d.stage === stage);
    const totalValue = stageDeals.reduce((sum, d) => sum + d.value, 0);
    
    return {
      stage,
      deals: stageDeals,
      count: stageDeals.length,
      totalValue,
      averageValue: stageDeals.length > 0 ? totalValue / stageDeals.length : 0
    };
  });
}

// ============================================================
// EXAMPLE 11: Unified Search Result
// ============================================================

/**
 * Example: Create search result from Algolia
 */
function createSearchResult(): SearchResult {
  return {
    // Core identification
    id: 'search-wcgp-1029',
    type: 'Property' as SearchResultType,
    provider: SearchProvider.Algolia,
    
    // Display
    label: '5 Retreat Road',
    description: 'Cafda Village, Retreat • SR1 • 492 m² • R 1.45M',
    
    // Location
    address: '5 Retreat Road, Cafda Village, Retreat',
    erfNumber: '1029',
    coordinates: [18.4241, -33.9249],
    bounds: [18.424, -33.925, 18.425, -33.924],
    
    // Metadata
    score: 0.95,
    propertyId: 'wcgp-1029',
    metadata: {
      zoning: 'SR1',
      area: 492,
      valuation: 1450000
    },
    
    // Actions
    action: 'navigate'
  };
}

// ============================================================
// EXAMPLE 12: Search Result from Google Places
// ============================================================

/**
 * Example: Create search result from Google Places Autocomplete
 */
function createGooglePlacesResult(): SearchResult {
  return {
    id: 'google-places-ChIJD7fiBh9FMQARYmpSYqBdAgE',
    type: 'Address' as SearchResultType,
    provider: SearchProvider.GooglePlaces,
    label: 'Table Mountain',
    description: 'Table Mountain National Park, Cape Town',
    address: 'Table Mountain National Park, Cape Town, 8001',
    coordinates: [18.4092, -33.9628],
    score: 0.88,
    action: 'navigate'
  };
}

// ============================================================
// EXAMPLE 13: Coordinate Search Result
// ============================================================

/**
 * Example: Create search result from direct coordinate input
 */
function createCoordinateSearchResult(input: string): SearchResult | null {
  // Parse "lat,lng" or "lng,lat" input
  const parts = input.split(',').map(s => parseFloat(s.trim()));
  
  if (parts.length !== 2 || parts.some(isNaN)) {
    return null;
  }
  
  // Assume input is [lat, lng] if first value is in [-90, 90]
  const coords: LngLatTuple = Math.abs(parts[0]) <= 90 
    ? [parts[1], parts[0]] // [lng, lat]
    : [parts[0], parts[1]]; // [lng, lat]
  
  const validation = validateCoordinates(coords);
  if (!validation.isValid) {
    return null;
  }
  
  return {
    id: `coord-${coords.join(',')}`,
    type: 'Coordinate' as SearchResultType,
    provider: SearchProvider.Coordinate,
    label: `${coords[1].toFixed(4)}, ${coords[0].toFixed(4)}`,
    description: isInCapeTown(coords) ? 'Cape Town' : 'Outside Cape Town metro',
    coordinates: coords,
    action: 'navigate'
  };
}

// Example usage
const result = createCoordinateSearchResult('-33.9249, 18.4241');
console.log(result);

// ============================================================
// EXAMPLE 14: Type Guards
// ============================================================

/**
 * Example: Type guard for Parcel features
 */
function isParcel(feature: Feature): feature is Parcel {
  return (
    feature.properties &&
    'erfNumber' in feature.properties &&
    typeof feature.properties.erfNumber === 'string'
  );
}

/**
 * Example: Type guard for Property search results
 */
function isPropertyResult(result: SearchResult): boolean {
  return result.type === 'Property' && result.propertyId !== undefined;
}

// ============================================================
// EXAMPLE 15: Error Handling Patterns
// ============================================================

/**
 * Example: Safe coordinate validation wrapper
 */
function safeValidateCoordinates(coords: LngLatTuple): boolean {
  try {
    const validation = validateCoordinates(coords);
    return validation.isValid;
  } catch (error) {
    console.error('Coordinate validation error:', error);
    return false;
  }
}

/**
 * Example: Safe Cape Town bounds check with logging
 */
function checkCapeTownBoundsWithLogging(coords: LngLatTuple): boolean {
  const inBounds = isInCapeTown(coords);
  
  if (!inBounds) {
    console.warn(
      `Coordinates [${coords}] outside Cape Town bounds ${CAPE_TOWN_BOUNDS}`
    );
  }
  
  return inBounds;
}

// ============================================================
// Export examples for testing
// ============================================================

export {
  createParcelLayer,
  validateAndProcessCoordinates,
  createParcelFeature,
  createBoxSelection,
  createMultiRingBuffer,
  createIntersectionQuery,
  createAttributeTableColumns,
  createPropertyDetail,
  createDeal,
  createDealPipeline,
  createSearchResult,
  createGooglePlacesResult,
  createCoordinateSearchResult,
  isParcel,
  isPropertyResult,
  safeValidateCoordinates,
  checkCapeTownBoundsWithLogging
};
