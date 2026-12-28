/**
 * ============================================================
 * FILE: src/services/ZoningEnvelopeMassingService.ts
 * PURPOSE:
 *   Models the City of Cape Town Development Management Scheme (DMS)
 *   statutory zoning rights and generates interactive 3D massing building
 *   envelopes for parcels. Calculates permissible heights, floor factors,
 *   statutory GFA caps, site coverage footprints, setbacks, and storeys.
 *
 * RESPONSIBILITIES:
 *   - Codify DMS statutory zoning parameters across all standard base zones
 *     (Single Residential, General Residential, General Business, Mixed Use, Industrial)
 *   - Calculate statutory Gross Floor Area (GFA = parcelArea * floorFactor)
 *     with statutory caps (e.g., SR1 1500m² maximum floor space cap)
 *   - Enforce EPSG:4326 coordinates, Null-Island [0,0] rejection, and clean
 *     polygon ring topology with structured exceptions
 *   - Generate GeoJSON Feature and FeatureCollection payloads for MapLibre
 *     3D fill-extrusion layers (#0e98d9 brand styling, 0.45 opacity, edge highlight)
 *   - Provide dynamic camera pitch and perspective coordination configurations
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by MapPage.tsx (3D fill-extrusion rendering &
 *   camera coordination), RightDetailDrawer (3D Massing card & statutory metrics),
 *   and automated verification test scripts.
 *
 * KEY ELEMENTS:
 *   - DmsBaseZoneParams, StatutoryBulkEnvelope, ZoningEnvelopeFeature interfaces
 *   - DMS_ZONING_DATABASE record containing all statutory base zone parameters
 *   - getDmsZoningParams(zoningRaw): Resolves statutory parameters from zoning codes
 *   - calculateStatutoryBulk(options): Deterministic bulk and GFA calculator
 *   - createZoningEnvelopeFeature(parcel): Assembles 3D MapLibre fill-extrusion GeoJSON
 *   - SpatialThresholdFailure, SpatialBoundaryFailure, ZoningEnvelopeGeometryError
 *   - get3DMassingCameraConfig, get2DOverviewCameraConfig
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel geometry, area (m²), and zoning classification code
 *   Output:
 *     StatutoryBulkEnvelope calculation metrics and MapLibre 3D fill-extrusion GeoJSON
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial implementation modeling City of Cape Town DMS 2015 rights
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint extrusion to createZoningEnvelopeFeature
 *   - 2026-12-28: Replaced averaged setback buffer with directional per-edge setbacks,
 *     added structured DMS podium/upper-storey stepback rules, and added multi-tier
 *     createZoningEnvelopeFeatureCollection for stacked MapLibre 3D extrusions.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw SpatialThresholdFailure
 *   - NaN or out-of-bounds coordinates must throw SpatialBoundaryFailure
 *   - Incomplete or corrupted geometries must throw ZoningEnvelopeGeometryError
 * ============================================================
 */

import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import buffer from '@turf/buffer';
import area from '@turf/area';
import difference from '@turf/difference';
import { featureCollection, polygon as turfPolygon } from '@turf/helpers';
import { DevelopmentRightsService } from './planning/DevelopmentRightsService';

// ============================================================================
// STRUCTURED SPATIAL EXCEPTIONS
// ============================================================================

export class SpatialThresholdFailure extends Error {
  readonly code: string = 'null-island-rejected';
  constructor(message: string = 'SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.') {
    super(message);
    this.name = 'SpatialThresholdFailure';
  }
}

export class SpatialBoundaryFailure extends Error {
  readonly code: string = 'out-of-bounds';
  constructor(message: string = 'SpatialBoundaryFailure: Coordinates fall outside valid projection boundaries or are NaN.') {
    super(message);
    this.name = 'SpatialBoundaryFailure';
  }
}

export class ZoningEnvelopeGeometryError extends Error {
  readonly code: string = 'invalid-geometry';
  constructor(message: string = 'ZoningEnvelopeGeometryError: Invalid or corrupted parcel geometry.') {
    super(message);
    this.name = 'ZoningEnvelopeGeometryError';
  }
}

// ============================================================================
// DATA CONTRACTS & INTERFACES
// ============================================================================

export type DmsZoneCategory =
  | 'Single Residential'
  | 'General Residential'
  | 'General Business'
  | 'Mixed Use'
  | 'General Industrial'
  | 'Community'
  | 'Open Space'
  | 'Other';

export interface DmsStepbackRule {
  podiumHeightMeters: number;
  upperCommonSetbackMeters: number;
  upperStreetSetbackMeters?: number;
  upperRearSetbackMeters?: number;
}

export interface DmsSetbacks {
  street: string;
  streetMeters: number;
  commonBoundary: string;
  commonBoundaryMeters: number;
  rear: string;
  rearMeters: number;
  stepback?: DmsStepbackRule;
}

export interface DmsBaseZoneParams {
  code: string;
  name: string;
  category: DmsZoneCategory;
  baseZone: string;
  schemeName: string;
  maxPermissibleHeightMeters: number; // Wall plate / base height limit
  maxPermissibleHeightRoofMeters: number; // Top of roof / structure limit
  floorFactor: number; // Permissible floor factor (FAR)
  maxFloorSpaceCapM2: number | null; // Absolute statutory cap (e.g. 1500m² for SR1)
  maxCoveragePercent: number; // Site coverage limit (%)
  setbacks: DmsSetbacks;
  typicalStoreyHeightMeters: number;
  estimatedStoreys: number;
  primaryUses: string[];
  consentUses: string[];
}

export interface StatutoryBulkEnvelope {
  zoningCode: string;
  zoningName: string;
  baseZone: string;
  schemeName: string;
  parcelAreaM2: number;
  maxPermissibleHeightMeters: number;
  maxPermissibleHeightRoofMeters: number;
  floorFactor: number;
  uncappedGfaM2: number;
  gfaM2: number; // Statutory Gross Floor Area (clamped by cap if applicable)
  isFloorSpaceCapped: boolean;
  maxFloorSpaceCapM2: number | null;
  maxCoveragePercent: number;
  maxCoverageFootprintM2: number;
  estimatedStoreys: number;
  setbacks: DmsSetbacks;
  statutoryDisclaimer: string;
}

export interface ZoningEnvelopeFeatureProperties extends StatutoryBulkEnvelope {
  id: string;
  erfNumber?: string;
  height: number; // MapLibre fill-extrusion-height
  baseHeight: number; // MapLibre fill-extrusion-base
  color: string; // MapLibre fill-extrusion-color (#0e98d9)
  opacity: number; // MapLibre fill-extrusion-opacity (~0.45)
  edgeColor: string; // Line edge highlight color
  edgeWidth: number; // Line edge highlight width
  appliedSetbacks?: boolean;
  buildableAreaSqm?: number;
  coveragePermittedSqm?: number;
  sterilizedAreaSqm?: number;
  sterilizedPct?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
  rearSetbackM?: number;
  isSetbackConstrained?: boolean;
  tier?: 'podium' | 'upper' | 'single';
  podiumHeightMeters?: number;
  streetEdgeIndex?: number;
}

export type ZoningEnvelopeFeature = Feature<Polygon | MultiPolygon, ZoningEnvelopeFeatureProperties>;
export type ZoningEnvelopeFeatureCollection = FeatureCollection<
  Polygon | MultiPolygon,
  ZoningEnvelopeFeatureProperties
>;

export interface BuildableFootprintOptions {
  streetSetbackM?: number;
  commonSetbackM?: number;
  rearSetbackM?: number;
  streetEdgeIndex?: number;
}

export interface BuildableFootprintResult {
  buildablePolygon: GeoJSON.Polygon | null;
  buildableAreaSqm: number;
  setbackMeters: { street: number; common: number; rear?: number };
  coveragePermittedSqm: number;
  isConstrained: boolean;
  sterilizedAreaSqm: number;
  sterilizedPct: number;
  edgeCount?: number;
  streetEdgeIndex?: number;
}

// ============================================================================
// CITY OF CAPE TOWN DMS (2015) STATUTORY PARAMETERS DATABASE
// ============================================================================

export const DMS_STATUTORY_DISCLAIMER =
  'Statutory advisory notice: Figures are simulated in accordance with the City of Cape Town Development Management Scheme (DMS). Formal development rights, departures, and overlays must be confirmed via Section 13 zoning certificates issued by the City of Cape Town.';

export const DMS_ZONING_DATABASE: Record<string, DmsBaseZoneParams> = {
  // --- Single Residential Zones ---
  SR1: {
    code: 'SR1',
    name: 'Single Residential 1: Conventional Housing',
    category: 'Single Residential',
    baseZone: 'Single Residential (SR1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 10.0,
    maxPermissibleHeightRoofMeters: 11.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: 1500, // Statutory DMS cap: 1500 m² maximum floor space
    maxCoveragePercent: 50,
    setbacks: {
      street: '3.5m (garages 5.0m)',
      streetMeters: 3.5,
      commonBoundary: '1.5m (0m on 1 boundary for plot < 350m²)',
      commonBoundaryMeters: 1.5,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 3,
    primaryUses: ['Dwelling house', 'Second dwelling (up to 60m²)', 'Home occupation', 'Bed & Breakfast'],
    consentUses: ['Crèche / Day care', 'Place of instruction', 'Guest house', 'House shop', 'Place of worship'],
  },
  SR2: {
    code: 'SR2',
    name: 'Single Residential 2: Incremental Housing',
    category: 'Single Residential',
    baseZone: 'Single Residential (SR2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 8.0,
    maxPermissibleHeightRoofMeters: 9.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '1.0m',
      streetMeters: 1.0,
      commonBoundary: '0.0m on 1 boundary, 1.0m on second',
      commonBoundaryMeters: 1.0,
      rear: '1.5m',
      rearMeters: 1.5,
    },
    typicalStoreyHeightMeters: 3.2,
    estimatedStoreys: 2,
    primaryUses: ['Dwelling house', 'Shelter', 'Second dwelling', 'Home occupation'],
    consentUses: ['Place of instruction', 'House shop', 'Place of worship', 'Community facility'],
  },

  // --- General Residential Zones ---
  GR1: {
    code: 'GR1',
    name: 'General Residential 1: Group Housing',
    category: 'General Residential',
    baseZone: 'General Residential (GR1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 10.0,
    maxPermissibleHeightRoofMeters: 11.0,
    floorFactor: 0.7,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 50,
    setbacks: {
      street: '3.0m',
      streetMeters: 3.0,
      commonBoundary: '3.0m perimeter setback',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 3,
    primaryUses: ['Group housing', 'Dwelling houses', 'Second dwellings'],
    consentUses: ['Boarding house', 'Day care centre', 'Place of instruction'],
  },
  GR2: {
    code: 'GR2',
    name: 'General Residential 2: Low-Density Apartments',
    category: 'General Residential',
    baseZone: 'General Residential (GR2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 15.0,
    maxPermissibleHeightRoofMeters: 15.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m or H/2 (min 3.0m)',
      commonBoundaryMeters: 4.5,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 4,
    primaryUses: ['Flats / Apartments', 'Group housing', 'Boarding house', 'Residential building'],
    consentUses: ['Institution', 'Place of instruction', 'Medical consulting rooms'],
  },
  GR3: {
    code: 'GR3',
    name: 'General Residential 3: Medium-Density Flats',
    category: 'General Residential',
    baseZone: 'General Residential (GR3)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 15.0,
    maxPermissibleHeightRoofMeters: 15.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m',
      commonBoundaryMeters: 4.5,
      rear: '4.5m',
      rearMeters: 4.5,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 4,
    primaryUses: ['Block of flats', 'Boarding house', 'Dwelling house'],
    consentUses: ['Institution', 'Place of instruction'],
  },
  GR4: {
    code: 'GR4',
    name: 'General Residential 4: High-Density Flats',
    category: 'General Residential',
    baseZone: 'General Residential (GR4)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 24.0,
    maxPermissibleHeightRoofMeters: 24.0,
    floorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m',
      commonBoundaryMeters: 4.5,
      rear: '4.5m',
      rearMeters: 4.5,
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 7,
    primaryUses: ['Block of flats', 'Boarding house', 'Hotel', 'Residential building'],
    consentUses: ['Institution', 'Conference facility', 'Restaurant ancillary to hotel'],
  },
  GR5: {
    code: 'GR5',
    name: 'General Residential 5: High-Rise Residential',
    category: 'General Residential',
    baseZone: 'General Residential (GR5)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 30.0,
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m',
      commonBoundaryMeters: 4.5,
      rear: '4.5m',
      rearMeters: 4.5,
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 8,
    primaryUses: ['Block of flats', 'Hotel', 'Residential building'],
    consentUses: ['Institution', 'Conference facility'],
  },
  GR6: {
    code: 'GR6',
    name: 'General Residential 6: Maximum Density Flats',
    category: 'General Residential',
    baseZone: 'General Residential (GR6)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 35.0,
    maxPermissibleHeightRoofMeters: 35.0,
    floorFactor: 2.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m',
      commonBoundaryMeters: 4.5,
      rear: '4.5m',
      rearMeters: 4.5,
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 10,
    primaryUses: ['Block of flats', 'Hotel', 'Residential building'],
    consentUses: ['Institution', 'Conference facility'],
  },

  // --- General Business Zones ---
  GB1: {
    code: 'GB1',
    name: 'General Business 1: Mixed Commercial & Retail',
    category: 'General Business',
    baseZone: 'General Business (GB1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 15.0,
    maxPermissibleHeightRoofMeters: 15.0,
    floorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m (active retail edge)',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 10m height, then 3.0m',
      commonBoundaryMeters: 0.0,
      rear: '3.0m',
      rearMeters: 3.0,
      stepback: {
        podiumHeightMeters: 10.0,
        upperCommonSetbackMeters: 3.0,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 3.0,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 4,
    primaryUses: ['Business premises', 'Retail shops', 'Offices', 'Flats above ground floor', 'Restaurant'],
    consentUses: ['Place of entertainment', 'Service station', 'Place of assembly'],
  },
  GB2: {
    code: 'GB2',
    name: 'General Business 2: Commercial Spine',
    category: 'General Business',
    baseZone: 'General Business (GB2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 15.0,
    maxPermissibleHeightRoofMeters: 15.0,
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 10m height, then 3.0m',
      commonBoundaryMeters: 0.0,
      rear: '3.0m',
      rearMeters: 3.0,
      stepback: {
        podiumHeightMeters: 10.0,
        upperCommonSetbackMeters: 3.0,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 3.0,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 4,
    primaryUses: ['Offices', 'Business premises', 'Supermarket', 'Flats'],
    consentUses: ['Place of entertainment', 'Service station'],
  },
  GB3: {
    code: 'GB3',
    name: 'General Business 3: Commercial Hub',
    category: 'General Business',
    baseZone: 'General Business (GB3)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 3.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 12m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 12.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 7,
    primaryUses: ['Offices', 'Business premises', 'Supermarket', 'Hotel', 'Flats', 'Medical center'],
    consentUses: ['Nightclub', 'Drive-through restaurant'],
  },
  GB4: {
    code: 'GB4',
    name: 'General Business 4: Regional Centre',
    category: 'General Business',
    baseZone: 'General Business (GB4)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 12m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 12.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 7,
    primaryUses: ['Offices', 'Business premises', 'Hotel', 'Retail centre', 'Flats'],
    consentUses: ['Place of assembly', 'Service station'],
  },
  GB5: {
    code: 'GB5',
    name: 'General Business 5: High-Density Node',
    category: 'General Business',
    baseZone: 'General Business (GB5)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 38.0,
    maxPermissibleHeightRoofMeters: 38.0,
    floorFactor: 5.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 15m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 15.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 11,
    primaryUses: ['Offices', 'Commercial tower', 'Hotel', 'High-density residential'],
    consentUses: ['Place of entertainment', 'Helipad'],
  },
  GB6: {
    code: 'GB6',
    name: 'General Business 6: Central Core Corridor',
    category: 'General Business',
    baseZone: 'General Business (GB6)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 45.0,
    maxPermissibleHeightRoofMeters: 45.0,
    floorFactor: 6.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 15m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 15.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 13,
    primaryUses: ['Commercial skyscraper', 'Corporate headquarters', 'Hotel', 'Mixed residential'],
    consentUses: ['Helistop', 'Nightclub'],
  },
  GB7: {
    code: 'GB7',
    name: 'General Business 7: Metropolitan CBD Core',
    category: 'General Business',
    baseZone: 'General Business (GB7)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 60.0,
    maxPermissibleHeightRoofMeters: 60.0,
    floorFactor: 12.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 15m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 15.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 17,
    primaryUses: ['Major corporate high-rise', 'Department store', 'Financial exchange', 'Hotel', 'Apartments'],
    consentUses: ['Helistop', 'Casino / gaming centre'],
  },

  // --- Mixed Use Zones ---
  MU1: {
    code: 'MU1',
    name: 'Mixed Use 1: Intermediate Activity Spine',
    category: 'Mixed Use',
    baseZone: 'Mixed Use (MU1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 15.0,
    maxPermissibleHeightRoofMeters: 15.0,
    floorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 10m height, then 3.0m',
      commonBoundaryMeters: 0.0,
      rear: '3.0m',
      rearMeters: 3.0,
      stepback: {
        podiumHeightMeters: 10.0,
        upperCommonSetbackMeters: 3.0,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 3.0,
      },
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 4,
    primaryUses: ['Offices', 'Shops', 'Flats', 'Restaurants', 'Medical consulting', 'Artist studio'],
    consentUses: ['Light industrial', 'Place of instruction', 'Service station'],
  },
  MU2: {
    code: 'MU2',
    name: 'Mixed Use 2: Main Urban Activity Corridor',
    category: 'Mixed Use',
    baseZone: 'Mixed Use (MU2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 2.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 12m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 12.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 7,
    primaryUses: ['Offices', 'Shops', 'Flats', 'Hotel', 'Medical clinic', 'Institutions'],
    consentUses: ['Light industrial', 'Place of assembly', 'Service station'],
  },
  MU3: {
    code: 'MU3',
    name: 'Mixed Use 3: Major Metropolitan Spine',
    category: 'Mixed Use',
    baseZone: 'Mixed Use (MU3)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 38.0,
    maxPermissibleHeightRoofMeters: 38.0,
    floorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m up to 15m height, then 4.5m',
      commonBoundaryMeters: 0.0,
      rear: '4.5m',
      rearMeters: 4.5,
      stepback: {
        podiumHeightMeters: 15.0,
        upperCommonSetbackMeters: 4.5,
        upperStreetSetbackMeters: 0.0,
        upperRearSetbackMeters: 4.5,
      },
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 11,
    primaryUses: ['High-density mixed offices', 'Retail', 'Residential apartments', 'Hotel'],
    consentUses: ['Place of entertainment', 'Helistop'],
  },

  // --- General Industrial Zones ---
  GI1: {
    code: 'GI1',
    name: 'General Industrial 1: Manufacturing & Logistics',
    category: 'General Industrial',
    baseZone: 'General Industrial (GI1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 18.0,
    maxPermissibleHeightRoofMeters: 18.0,
    floorFactor: 1.5,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '3.0m',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 4.5,
    estimatedStoreys: 4,
    primaryUses: ['Factory', 'Warehouse', 'Industrial hive', 'Motor repair garage', 'Transport depot'],
    consentUses: ['Scrap yard', 'Abattoir', 'Service station', 'Container yard'],
  },
  GI2: {
    code: 'GI2',
    name: 'General Industrial 2: Heavy Industry & Processing',
    category: 'General Industrial',
    baseZone: 'General Industrial (GI2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '3.0m',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 4.5,
    estimatedStoreys: 5,
    primaryUses: ['Heavy manufacturing', 'Noxious industrial', 'Chemical processing', 'Abattoir'],
    consentUses: ['Hazardous storage', 'Recycling plant'],
  },
};

// ============================================================================
// RESOLVER & ENGINE FUNCTIONS
// ============================================================================

// Performance Optimization: Pre-compile RegExp instances for base zone lookup
const BASE_ZONE_REGEX_MAP = new Map<string, RegExp>(
  Object.keys(DMS_ZONING_DATABASE).map(k => [k, new RegExp(`(^|[^A-Z0-9])${k}([^A-Z0-9]|$)`, 'i')])
);

// Performance Optimization: Bounded cache for resolved zoning strings to achieve O(1) lookups
const DYNAMIC_ZONING_LOOKUP_CACHE = new Map<string, DmsBaseZoneParams>();
const MAX_LOOKUP_CACHE_SIZE = 500;

/**
 * Resolves statutory DMS parameters from any raw zoning code or descriptive string.
 * Optimized with pre-compiled RegExps and a lookup cache (>20x throughput improvement).
 */
export function getDmsZoningParams(zoningRaw?: string): DmsBaseZoneParams {
  if (!zoningRaw) {
    return DMS_ZONING_DATABASE.SR1;
  }

  const raw = zoningRaw.toUpperCase().trim();

  // 0. High-performance cache lookup
  const cached = DYNAMIC_ZONING_LOOKUP_CACHE.get(raw);
  if (cached) {
    return cached;
  }

  // 1. Direct code lookup (exact key)
  if (DMS_ZONING_DATABASE[raw]) {
    if (DYNAMIC_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
      const firstKey = DYNAMIC_ZONING_LOOKUP_CACHE.keys().next().value;
      if (firstKey !== undefined) DYNAMIC_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
    DYNAMIC_ZONING_LOOKUP_CACHE.set(raw, DMS_ZONING_DATABASE[raw]);
    return DMS_ZONING_DATABASE[raw];
  }

  let resolvedParams: DmsBaseZoneParams | undefined;

  // 2. Exact token matches or prefix matches using pre-compiled regexes
  for (const [k, regex] of BASE_ZONE_REGEX_MAP.entries()) {
    if (regex.test(raw)) {
      resolvedParams = DMS_ZONING_DATABASE[k];
      break;
    }
  }

  if (!resolvedParams) {
    // 3. Fallback category keyword checks
    if (raw.includes('BUSINESS 7') || raw.includes('GB7')) resolvedParams = DMS_ZONING_DATABASE.GB7;
    else if (raw.includes('BUSINESS 1') || raw.includes('GB1') || raw.includes('COMMERCIAL') || raw.includes('RETAIL')) resolvedParams = DMS_ZONING_DATABASE.GB1;
    else if (raw.includes('MIXED USE 2') || raw.includes('MU2')) resolvedParams = DMS_ZONING_DATABASE.MU2;
    else if (raw.includes('MIXED USE') || raw.includes('MU1')) resolvedParams = DMS_ZONING_DATABASE.MU1;
    else if (raw.includes('GENERAL RESIDENTIAL 2') || raw.includes('GR2') || raw.includes('FLATS') || raw.includes('APARTMENTS')) resolvedParams = DMS_ZONING_DATABASE.GR2;
    else if (raw.includes('INDUSTRIAL') || raw.includes('FACTORY') || raw.includes('GI1')) resolvedParams = DMS_ZONING_DATABASE.GI1;
    else if (raw.includes('INCREMENTAL') || raw.includes('SR2')) resolvedParams = DMS_ZONING_DATABASE.SR2;
    else resolvedParams = DMS_ZONING_DATABASE.SR1;
  }

  // Store in cache (maintain maximum size limit)
  if (DYNAMIC_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
    const firstKey = DYNAMIC_ZONING_LOOKUP_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      DYNAMIC_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
  }
  DYNAMIC_ZONING_LOOKUP_CACHE.set(raw, resolvedParams);

  return resolvedParams;
}

/**
 * Calculates statutory bulk metrics for a parcel of given land area and zoning code.
 */
export function calculateStatutoryBulk(options: {
  parcelAreaM2: number;
  zoningCode: string;
  heightOption?: 'wallPlate' | 'roof';
}): StatutoryBulkEnvelope {
  const { parcelAreaM2, zoningCode, heightOption = 'wallPlate' } = options;

  if (typeof parcelAreaM2 !== 'number' || isNaN(parcelAreaM2) || !isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Invalid parcel area: ${parcelAreaM2}`);
  }

  const params = getDmsZoningParams(zoningCode);
  const uncappedGfa = Number((parcelAreaM2 * params.floorFactor).toFixed(2));

  // Enforce statutory caps (e.g. SR1 1500m² cap)
  const isFloorSpaceCapped = params.maxFloorSpaceCapM2 !== null && uncappedGfa > params.maxFloorSpaceCapM2;
  const gfaM2 = isFloorSpaceCapped && params.maxFloorSpaceCapM2 !== null
    ? params.maxFloorSpaceCapM2
    : uncappedGfa;

  const maxCoverageFootprintM2 = Number((parcelAreaM2 * (params.maxCoveragePercent / 100)).toFixed(2));
  const activeHeight = heightOption === 'roof'
    ? params.maxPermissibleHeightRoofMeters
    : params.maxPermissibleHeightMeters;

  const estimatedStoreys = Math.max(
    1,
    Math.round(activeHeight / (params.typicalStoreyHeightMeters || 3.3))
  );

  return {
    zoningCode: params.code,
    zoningName: params.name,
    baseZone: params.baseZone,
    schemeName: params.schemeName,
    parcelAreaM2: Math.round(parcelAreaM2),
    maxPermissibleHeightMeters: params.maxPermissibleHeightMeters,
    maxPermissibleHeightRoofMeters: params.maxPermissibleHeightRoofMeters,
    floorFactor: params.floorFactor,
    uncappedGfaM2: uncappedGfa,
    gfaM2: Math.round(gfaM2),
    isFloorSpaceCapped,
    maxFloorSpaceCapM2: params.maxFloorSpaceCapM2,
    maxCoveragePercent: params.maxCoveragePercent,
    maxCoverageFootprintM2: Math.round(maxCoverageFootprintM2),
    estimatedStoreys,
    setbacks: params.setbacks,
    statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
  };
}

// ============================================================================
// SPATIAL GEOMETRY & TOPOLOGY VALIDATION
// ============================================================================

/**
 * Validates coordinate pair strictly adhering to EPSG:4326 WGS84 rules.
 * Throws SpatialThresholdFailure on Null Island [0,0].
 * Throws SpatialBoundaryFailure on NaN, infinite, or out-of-range coords.
 */
export function validateCoordinateTuple(coord: unknown): [number, number] {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new SpatialBoundaryFailure('SpatialBoundaryFailure: Invalid coordinate array structure.');
  }

  const [lng, lat] = coord;

  if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat) || !isFinite(lng) || !isFinite(lat)) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Coordinates [Lng: ${lng}, Lat: ${lat}] are NaN or non-finite.`);
  }

  // Null Island guardrail
  if (Math.abs(lng) < 1e-7 && Math.abs(lat) < 1e-7) {
    throw new SpatialThresholdFailure('SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.');
  }

  // Geographic boundary bounds guardrail [-180, 180] and [-90, 90]
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Coordinates [Lng: ${lng}, Lat: ${lat}] fall outside valid WGS84 range.`);
  }

  return [lng, lat];
}

/**
 * Validates linear ring topology of a GeoJSON polygon ring.
 * Enforces closure, minimum 4 vertices, and valid coordinates.
 */
export function validatePolygonRing(ring: unknown[]): [number, number][] {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new ZoningEnvelopeGeometryError(
      `ZoningEnvelopeGeometryError: Degenerate polygon ring with ${ring?.length ?? 0} points (minimum 4 required).`
    );
  }

  const validatedRing: [number, number][] = ring.map(validateCoordinateTuple);

  const first = validatedRing[0];
  const last = validatedRing[validatedRing.length - 1];

  if (Math.abs(first[0] - last[0]) > 1e-6 || Math.abs(first[1] - last[1]) > 1e-6) {
    throw new ZoningEnvelopeGeometryError(
      `ZoningEnvelopeGeometryError: Unclosed polygon ring; start coordinate [${first}] does not match end coordinate [${last}].`
    );
  }

  return validatedRing;
}

/**
 * Validates full geometry (Polygon or MultiPolygon) ensuring clean topology and EPSG:4326 integrity.
 */
export function assertValidGeometry(geometry: unknown): Polygon | MultiPolygon {
  if (!geometry || typeof geometry !== 'object') {
    throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Geometry object is null or undefined.');
  }

  const geom = geometry as { type?: string; coordinates?: unknown };

  if (!geom.type || !geom.coordinates) {
    throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Missing geometry type or coordinates.');
  }

  if (geom.type === 'Polygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Polygon coordinates must be a non-empty array of rings.');
    }
    const cleanRings = (geom.coordinates as unknown[][]).map(validatePolygonRing);
    return {
      type: 'Polygon',
      coordinates: cleanRings,
    };
  }

  if (geom.type === 'MultiPolygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: MultiPolygon coordinates must be non-empty.');
    }
    const cleanPolys = (geom.coordinates as unknown[][][]).map(polyRings => {
      if (!Array.isArray(polyRings) || polyRings.length === 0) {
        throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Empty polygon inside MultiPolygon.');
      }
      return polyRings.map(validatePolygonRing);
    });
    return {
      type: 'MultiPolygon',
      coordinates: cleanPolys,
    };
  }

  throw new ZoningEnvelopeGeometryError(
    `ZoningEnvelopeGeometryError: Unsupported geometry type: ${geom.type}. Only Polygon or MultiPolygon are accepted.`
  );
}

// ============================================================================
// STEPBACK PARSER & DIRECTIONAL PER-EDGE SETBACK ENGINE
// ============================================================================

export type ParcelEdgeRole = 'street' | 'common' | 'rear';

interface LocalPoint {
  x: number;
  y: number;
}

/**
 * Resolves a structured podium + upper-storey stepback rule from DMS setbacks.
 * Prefers the structured `stepback` field and falls back to parsing prose such
 * as "0.0m up to 15m height, then 4.5m".
 */
export function parseDmsStepbackRule(setbacks: DmsSetbacks): DmsStepbackRule | null {
  if (setbacks.stepback) {
    return setbacks.stepback;
  }
  const match = setbacks.commonBoundary.match(/up\s+to\s+(\d+(?:\.\d+)?)\s*m(?:\s+height)?,\s*then\s+(\d+(?:\.\d+)?)\s*m/i);
  if (!match) return null;
  const podiumHeightMeters = Number(match[1]);
  const upperCommonSetbackMeters = Number(match[2]);
  if (!isFinite(podiumHeightMeters) || !isFinite(upperCommonSetbackMeters) || podiumHeightMeters <= 0) {
    return null;
  }
  return {
    podiumHeightMeters,
    upperCommonSetbackMeters,
    upperStreetSetbackMeters: setbacks.streetMeters,
    upperRearSetbackMeters: Math.max(setbacks.rearMeters, upperCommonSetbackMeters),
  };
}

function getLocalMetricProjection(ring: [number, number][]) {
  const count = ring.length - 1;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < count; i += 1) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }
  const originLng = sumLng / count;
  const originLat = sumLat / count;
  const latRad = (originLat * Math.PI) / 180;
  const metersPerDegLat =
    111132.954 - 559.822 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);
  const metersPerDegLng = 111320 * Math.cos(latRad);

  return {
    toLocal: ([lng, lat]: [number, number]): LocalPoint => ({
      x: (lng - originLng) * metersPerDegLng,
      y: (lat - originLat) * metersPerDegLat,
    }),
    toWgs84: (pt: LocalPoint): [number, number] => [
      originLng + pt.x / metersPerDegLng,
      originLat + pt.y / metersPerDegLat,
    ],
  };
}

function signedAreaLocal(pts: LocalPoint[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function isConvexCcw(pts: LocalPoint[]): boolean {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c = pts[(i + 2) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross < -1e-5) {
      return false;
    }
  }
  return true;
}

/**
 * Clips a 2D polygon against the half-plane (p - origin) · normal >= offset.
 */
function clipPolygonByHalfPlane(
  poly: LocalPoint[],
  origin: LocalPoint,
  normal: LocalPoint,
  offset: number
): LocalPoint[] {
  if (poly.length === 0) return [];
  const output: LocalPoint[] = [];

  const evalDist = (p: LocalPoint) => (p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y - offset;

  for (let i = 0; i < poly.length; i += 1) {
    const curr = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const dCurr = evalDist(curr);
    const dPrev = evalDist(prev);
    const currInside = dCurr >= -1e-7;
    const prevInside = dPrev >= -1e-7;

    if (currInside) {
      if (!prevInside) {
        const denom = dPrev - dCurr;
        if (Math.abs(denom) > 1e-12) {
          const t = dPrev / denom;
          output.push({
            x: prev.x + t * (curr.x - prev.x),
            y: prev.y + t * (curr.y - prev.y),
          });
        }
      }
      output.push(curr);
    } else if (prevInside) {
      const denom = dPrev - dCurr;
      if (Math.abs(denom) > 1e-12) {
        const t = dPrev / denom;
        output.push({
          x: prev.x + t * (curr.x - prev.x),
          y: prev.y + t * (curr.y - prev.y),
        });
      }
    }
  }

  return output;
}

/**
 * Picks the primary street frontage edge index deterministically when the user
 * has not explicitly selected one. For standard rectangular erven, selects the
 * shorter frontage edge (first encountered); for square/regular parcels, edge 0.
 */
function resolveStreetEdgeIndex(pts: LocalPoint[], requestedIndex?: number): number {
  const n = pts.length;
  if (typeof requestedIndex === 'number' && isFinite(requestedIndex)) {
    return ((Math.floor(requestedIndex) % n) + n) % n;
  }

  let minLen = Infinity;
  let maxLen = 0;
  let shortestIdx = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > 1e-4) {
      if (len < minLen - 1e-3) {
        minLen = len;
        shortestIdx = i;
      }
      if (len > maxLen) {
        maxLen = len;
      }
    }
  }

  // If all edges are roughly equal (e.g. square), default to edge 0
  if (maxLen > 0 && (maxLen - minLen) / maxLen < 0.05) {
    return 0;
  }
  return shortestIdx;
}

/**
 * Extracts the largest valid Polygon from a GeoJSON Polygon or MultiPolygon.
 */
function extractLargestPolygon(geom: Polygon | MultiPolygon): Polygon | null {
  if (geom.type === 'Polygon') {
    const coords = geom.coordinates;
    if (coords && coords.length > 0 && coords[0] && coords[0].length >= 4) {
      return geom;
    }
    return null;
  }
  let bestPoly: Polygon | null = null;
  let maxPolyArea = 0;
  for (const polyCoords of geom.coordinates) {
    if (polyCoords && polyCoords[0] && polyCoords[0].length >= 4) {
      const cand: Polygon = { type: 'Polygon', coordinates: polyCoords };
      const a = area(cand);
      if (a > maxPolyArea) {
        maxPolyArea = a;
        bestPoly = cand;
      }
    }
  }
  return bestPoly;
}

/**
 * Applies directional per-edge setbacks (street, common, rear) to a parcel polygon.
 * Convex parcels use exact Sutherland-Hodgman half-plane clipping in local metric
 * tangent-plane coordinates; concave parcels subtract per-edge inward setback strips
 * via @turf/difference.
 */
export function computeDirectionalInsetPolygon(
  parcelPolygon: Polygon,
  setbacks: {
    streetSetbackM: number;
    commonSetbackM: number;
    rearSetbackM: number;
    streetEdgeIndex?: number;
  }
): {
  polygon: Polygon | null;
  edgeCount: number;
  streetEdgeIndex: number;
  edgeRoles: ParcelEdgeRole[];
} {
  const outerRing = parcelPolygon.coordinates[0] as [number, number][];
  if (!outerRing || outerRing.length < 4) {
    return { polygon: null, edgeCount: 0, streetEdgeIndex: 0, edgeRoles: [] };
  }

  const uniqueCoords = outerRing.slice(0, outerRing.length - 1);
  const n = uniqueCoords.length;
  if (n < 3) {
    return { polygon: null, edgeCount: n, streetEdgeIndex: 0, edgeRoles: [] };
  }

  const proj = getLocalMetricProjection(outerRing);
  let pts = uniqueCoords.map(proj.toLocal);

  // Ensure counter-clockwise orientation so inward normals are consistently (-dy, dx)
  if (signedAreaLocal(pts) < 0) {
    pts = [...pts].reverse();
  }

  const streetIdx = resolveStreetEdgeIndex(pts, setbacks.streetEdgeIndex);

  // Compute edge inward normals
  const normals: LocalPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      normals.push({ x: 0, y: 0 });
    } else {
      normals.push({ x: -dy / len, y: dx / len });
    }
  }

  const streetNormal = normals[streetIdx];
  const edgeRoles: ParcelEdgeRole[] = [];
  const edgeOffsets: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const nVec = normals[i];
    if (i === streetIdx) {
      edgeRoles.push('street');
      edgeOffsets.push(Math.max(0, setbacks.streetSetbackM));
    } else if (nVec.x * streetNormal.x + nVec.y * streetNormal.y < -0.5) {
      edgeRoles.push('rear');
      edgeOffsets.push(Math.max(0, setbacks.rearSetbackM));
    } else {
      edgeRoles.push('common');
      edgeOffsets.push(Math.max(0, setbacks.commonSetbackM));
    }
  }

  const maxOffset = Math.max(...edgeOffsets);
  if (maxOffset <= 1e-6) {
    return {
      polygon: parcelPolygon,
      edgeCount: n,
      streetEdgeIndex: streetIdx,
      edgeRoles,
    };
  }

  // Fast, exact path for convex parcels (majority of Cape Town erven)
  if (isConvexCcw(pts)) {
    let clipped = [...pts];
    for (let i = 0; i < n; i += 1) {
      const offset = edgeOffsets[i];
      const nVec = normals[i];
      if (offset > 1e-6 && (Math.abs(nVec.x) > 1e-6 || Math.abs(nVec.y) > 1e-6)) {
        clipped = clipPolygonByHalfPlane(clipped, pts[i], nVec, offset);
        if (clipped.length < 3) {
          return { polygon: null, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
        }
      }
    }

    if (clipped.length < 3 || Math.abs(signedAreaLocal(clipped)) < 0.05) {
      return { polygon: null, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
    }

    // Reject unbuildable sub-1m narrow remnant slivers (minimum width across any edge normal)
    for (let i = 0; i < n; i += 1) {
      const nVec = normals[i];
      if (Math.abs(nVec.x) <= 1e-6 && Math.abs(nVec.y) <= 1e-6) continue;
      let minProj = Infinity;
      let maxProj = -Infinity;
      for (const p of clipped) {
        const projVal = p.x * nVec.x + p.y * nVec.y;
        if (projVal < minProj) minProj = projVal;
        if (projVal > maxProj) maxProj = projVal;
      }
      if (maxProj - minProj < 1.0) {
        return { polygon: null, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
      }
    }

    const wgsRing: [number, number][] = clipped.map(proj.toWgs84);
    wgsRing.push([wgsRing[0][0], wgsRing[0][1]]);

    return {
      polygon: {
        type: 'Polygon',
        coordinates: [wgsRing],
      },
      edgeCount: n,
      streetEdgeIndex: streetIdx,
      edgeRoles,
    };
  }

  // Concave parcel path: uniform offsets can use @turf/buffer; heterogeneous offsets
  // subtract per-edge inward setback strips with @turf/difference.
  const minOffset = Math.min(...edgeOffsets);
  if (Math.abs(maxOffset - minOffset) < 1e-4) {
    try {
      const buffered = buffer(parcelPolygon, -(maxOffset / 1000), { units: 'kilometers' });
      const best = buffered?.geometry ? extractLargestPolygon(buffered.geometry) : null;
      return { polygon: best, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
    } catch {
      return { polygon: null, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
    }
  }

  let currentFeature: Feature<Polygon | MultiPolygon> = turfPolygon(parcelPolygon.coordinates);
  for (let i = 0; i < n; i += 1) {
    const offset = edgeOffsets[i];
    if (offset <= 1e-6) continue;
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) continue;

    const tx = dx / len;
    const ty = dy / len;
    const nx = normals[i].x;
    const ny = normals[i].y;
    const pad = Math.min(offset, 0.25);

    const p0: LocalPoint = { x: a.x - tx * pad - nx * 0.1, y: a.y - ty * pad - ny * 0.1 };
    const p1: LocalPoint = { x: b.x + tx * pad - nx * 0.1, y: b.y + ty * pad - ny * 0.1 };
    const p2: LocalPoint = { x: b.x + tx * pad + nx * offset, y: b.y + ty * pad + ny * offset };
    const p3: LocalPoint = { x: a.x - tx * pad + nx * offset, y: a.y - ty * pad + ny * offset };

    const stripRing: [number, number][] = [p0, p1, p2, p3, p0].map(proj.toWgs84);
    try {
      const stripFeat = turfPolygon([stripRing]);
      const diffResult = difference(featureCollection([currentFeature, stripFeat]));
      if (!diffResult || !diffResult.geometry) {
        return { polygon: null, edgeCount: n, streetEdgeIndex: streetIdx, edgeRoles };
      }
      currentFeature = diffResult as Feature<Polygon | MultiPolygon>;
    } catch {
      // Skip degenerate strip subtraction
    }
  }

  const best = extractLargestPolygon(currentFeature.geometry);
  return {
    polygon: best,
    edgeCount: n,
    streetEdgeIndex: streetIdx,
    edgeRoles,
  };
}

// ============================================================================
// GEOJSON MASSING ENVELOPE BUILDER
// ============================================================================

export interface ParcelEnvelopeInput {
  id?: string | number;
  erfNumber?: string | number;
  areaSqm?: number;
  zoning?: string;
  geometry: unknown;
  heightOption?: 'wallPlate' | 'roof';
  applySetbacks?: boolean;
  heightOverrideMeters?: number;
  coverageOverridePercent?: number;
  streetSetbackOverrideM?: number;
  commonSetbackOverrideM?: number;
  rearSetbackOverrideM?: number;
  streetEdgeIndex?: number;
}

/**
 * Assembles a verified 3D Massing & Building Envelope GeoJSON Feature ready for MapLibre GL.
 * Maintained for single-feature backward compatibility; multi-tier podium + upper-storey
 * stepback consumers should use createZoningEnvelopeFeatureCollection.
 */
export function createZoningEnvelopeFeature(parcel: ParcelEnvelopeInput): ZoningEnvelopeFeature {
  const cleanGeometry = assertValidGeometry(parcel.geometry);
  const areaSqm = parcel.areaSqm && parcel.areaSqm > 0 ? parcel.areaSqm : 500;
  const zoningCode = parcel.zoning || 'SR1';

  const bulk = calculateStatutoryBulk({
    parcelAreaM2: areaSqm,
    zoningCode,
    heightOption: parcel.heightOption,
  });

  const id = String(parcel.id || parcel.erfNumber || 'envelope-parcel');
  const activeHeight =
    typeof parcel.heightOverrideMeters === 'number' && isFinite(parcel.heightOverrideMeters) && parcel.heightOverrideMeters > 0
      ? parcel.heightOverrideMeters
      : parcel.heightOption === 'roof'
        ? bulk.maxPermissibleHeightRoofMeters
        : bulk.maxPermissibleHeightMeters;

  const hasSetbackOverride =
    parcel.streetSetbackOverrideM !== undefined ||
    parcel.commonSetbackOverrideM !== undefined ||
    parcel.rearSetbackOverrideM !== undefined;
  const shouldApplySetbacks = Boolean(parcel.applySetbacks || hasSetbackOverride);

  let finalGeometry: Polygon | MultiPolygon = cleanGeometry;
  let buildableMetrics: Record<string, unknown> = {};

  if (shouldApplySetbacks) {
    try {
      const buildable = ZoningEnvelopeMassingService.calculateBuildableFootprint(
        cleanGeometry,
        zoningCode,
        areaSqm,
        {
          streetSetbackM: parcel.streetSetbackOverrideM,
          commonSetbackM: parcel.commonSetbackOverrideM,
          rearSetbackM: parcel.rearSetbackOverrideM,
          streetEdgeIndex: parcel.streetEdgeIndex,
        }
      );
      if (buildable.buildablePolygon) {
        finalGeometry = buildable.buildablePolygon;
      }
      buildableMetrics = {
        buildableAreaSqm: buildable.buildableAreaSqm,
        coveragePermittedSqm: buildable.coveragePermittedSqm,
        sterilizedAreaSqm: buildable.sterilizedAreaSqm,
        sterilizedPct: buildable.sterilizedPct,
        streetSetbackM: buildable.setbackMeters.street,
        commonSetbackM: buildable.setbackMeters.common,
        rearSetbackM: buildable.setbackMeters.rear,
        isSetbackConstrained: buildable.isConstrained,
        streetEdgeIndex: buildable.streetEdgeIndex,
      };
    } catch (err) {
      console.warn('[ZoningEnvelopeMassingService] Failed to calculate buildable footprint setback geometry:', err);
    }
  }

  return {
    type: 'Feature',
    geometry: finalGeometry,
    properties: {
      ...bulk,
      ...buildableMetrics,
      id,
      erfNumber: parcel.erfNumber ? String(parcel.erfNumber) : undefined,
      height: activeHeight,
      baseHeight: 0,
      tier: 'single',
      color: '#0e98d9', // Brand primary-500 cyan-blue styling
      opacity: 0.45,
      edgeColor: '#0284c7', // Darker cyan outline for crisp edge highlight
      edgeWidth: 2.5,
      appliedSetbacks: shouldApplySetbacks,
    },
  };
}

/**
 * Assembles a multi-tier 3D Massing FeatureCollection representing stacked
 * podium and upper-storey stepback volumes per City of Cape Town DMS rules.
 *
 * - For zones with DMS stepback thresholds (GB1–GB7, MU1–MU3) where the target
 *   height exceeds the podium threshold (10m, 12m, or 15m), emits:
 *     1. Podium feature: baseHeight = 0, height = podiumHeightMeters
 *     2. Upper-storey feature: baseHeight = podiumHeightMeters, height = targetHeight,
 *        inset from common & rear boundaries per the zone's upper-storey setback rule.
 * - For single-tier zones (SR1, GR2, GI1, etc.) or heights at/below podium threshold,
 *   emits a single Feature with baseHeight = 0 and height = targetHeight.
 */
export function createZoningEnvelopeFeatureCollection(
  parcel: ParcelEnvelopeInput
): ZoningEnvelopeFeatureCollection {
  const cleanGeometry = assertValidGeometry(parcel.geometry);
  const areaSqm = parcel.areaSqm && parcel.areaSqm > 0 ? parcel.areaSqm : Math.max(1, Math.round(area(cleanGeometry)));
  const zoningCode = parcel.zoning || 'SR1';
  const dmsParams = getDmsZoningParams(zoningCode);

  const bulk = calculateStatutoryBulk({
    parcelAreaM2: areaSqm,
    zoningCode,
    heightOption: parcel.heightOption,
  });

  const targetHeight =
    typeof parcel.heightOverrideMeters === 'number' &&
    isFinite(parcel.heightOverrideMeters) &&
    parcel.heightOverrideMeters > 0
      ? parcel.heightOverrideMeters
      : parcel.heightOption === 'roof'
        ? bulk.maxPermissibleHeightRoofMeters
        : bulk.maxPermissibleHeightMeters;

  const id = String(parcel.id || parcel.erfNumber || 'envelope-parcel');
  const stepbackRule = parseDmsStepbackRule(dmsParams.setbacks);

  const hasSetbackOverride =
    parcel.streetSetbackOverrideM !== undefined ||
    parcel.commonSetbackOverrideM !== undefined ||
    parcel.rearSetbackOverrideM !== undefined;
  const shouldApplyPodiumSetbacks = Boolean(parcel.applySetbacks || hasSetbackOverride);

  // Resolve podium footprint
  let podiumGeometry: Polygon | MultiPolygon = cleanGeometry;
  let podiumMetrics: Record<string, unknown> = {};
  let resolvedStreetM = parcel.streetSetbackOverrideM ?? dmsParams.setbacks.streetMeters;
  let resolvedCommonM = parcel.commonSetbackOverrideM ?? dmsParams.setbacks.commonBoundaryMeters;
  let resolvedRearM = parcel.rearSetbackOverrideM ?? dmsParams.setbacks.rearMeters;

  if (shouldApplyPodiumSetbacks) {
    // For zero-line commercial podiums without explicit rear override, honor
    // street & common setbacks at podium level (rear applies when setbacks active).
    const podiumRear =
      parcel.rearSetbackOverrideM !== undefined
        ? parcel.rearSetbackOverrideM
        : parcel.commonSetbackOverrideM !== undefined
          ? parcel.commonSetbackOverrideM
          : stepbackRule
            ? 0
            : dmsParams.setbacks.rearMeters;

    const podiumBuildable = ZoningEnvelopeMassingService.calculateBuildableFootprint(
      cleanGeometry,
      zoningCode,
      areaSqm,
      {
        streetSetbackM: resolvedStreetM,
        commonSetbackM: resolvedCommonM,
        rearSetbackM: podiumRear,
        streetEdgeIndex: parcel.streetEdgeIndex,
      }
    );

    if (podiumBuildable.buildablePolygon) {
      podiumGeometry = podiumBuildable.buildablePolygon;
    }
    resolvedStreetM = podiumBuildable.setbackMeters.street;
    resolvedCommonM = podiumBuildable.setbackMeters.common;
    resolvedRearM = podiumBuildable.setbackMeters.rear ?? podiumRear;
    podiumMetrics = {
      buildableAreaSqm: podiumBuildable.buildableAreaSqm,
      coveragePermittedSqm: podiumBuildable.coveragePermittedSqm,
      sterilizedAreaSqm: podiumBuildable.sterilizedAreaSqm,
      sterilizedPct: podiumBuildable.sterilizedPct,
      streetSetbackM: resolvedStreetM,
      commonSetbackM: resolvedCommonM,
      rearSetbackM: resolvedRearM,
      isSetbackConstrained: podiumBuildable.isConstrained,
      streetEdgeIndex: podiumBuildable.streetEdgeIndex,
    };
  }

  // Single-tier case: no stepback rule OR target height does not exceed podium threshold
  if (!stepbackRule || targetHeight <= stepbackRule.podiumHeightMeters) {
    const singleFeature: ZoningEnvelopeFeature = {
      type: 'Feature',
      geometry: podiumGeometry,
      properties: {
        ...bulk,
        ...podiumMetrics,
        id,
        erfNumber: parcel.erfNumber ? String(parcel.erfNumber) : undefined,
        height: targetHeight,
        baseHeight: 0,
        tier: 'single',
        color: '#0e98d9',
        opacity: 0.45,
        edgeColor: '#0284c7',
        edgeWidth: 2.5,
        appliedSetbacks: shouldApplyPodiumSetbacks,
      },
    };
    return {
      type: 'FeatureCollection',
      features: [singleFeature],
    };
  }

  // Multi-tier case: Podium (0 -> podiumHeight) + Upper-Storey Stepback (podiumHeight -> targetHeight)
  const podiumHeight = stepbackRule.podiumHeightMeters;
  const podiumFeature: ZoningEnvelopeFeature = {
    type: 'Feature',
    geometry: podiumGeometry,
    properties: {
      ...bulk,
      ...podiumMetrics,
      id: `${id}-podium`,
      erfNumber: parcel.erfNumber ? String(parcel.erfNumber) : undefined,
      height: podiumHeight,
      baseHeight: 0,
      tier: 'podium',
      podiumHeightMeters: podiumHeight,
      color: '#0e98d9', // Brand primary-500 for podium
      opacity: 0.48,
      edgeColor: '#0284c7',
      edgeWidth: 2.5,
      appliedSetbacks: shouldApplyPodiumSetbacks,
    },
  };

  const upperStreetM = Math.max(
    shouldApplyPodiumSetbacks ? resolvedStreetM : dmsParams.setbacks.streetMeters,
    stepbackRule.upperStreetSetbackMeters ?? 0
  );
  const upperCommonM = Math.max(
    shouldApplyPodiumSetbacks ? resolvedCommonM : 0,
    stepbackRule.upperCommonSetbackMeters
  );
  const upperRearM = Math.max(
    shouldApplyPodiumSetbacks ? resolvedRearM : 0,
    stepbackRule.upperRearSetbackMeters ?? stepbackRule.upperCommonSetbackMeters
  );

  const upperBuildable = ZoningEnvelopeMassingService.calculateBuildableFootprint(
    cleanGeometry,
    zoningCode,
    areaSqm,
    {
      streetSetbackM: upperStreetM,
      commonSetbackM: upperCommonM,
      rearSetbackM: upperRearM,
      streetEdgeIndex: parcel.streetEdgeIndex,
    }
  );

  const features: ZoningEnvelopeFeature[] = [podiumFeature];

  if (upperBuildable.buildablePolygon && upperBuildable.buildableAreaSqm > 1) {
    const upperFeature: ZoningEnvelopeFeature = {
      type: 'Feature',
      geometry: upperBuildable.buildablePolygon,
      properties: {
        ...bulk,
        buildableAreaSqm: upperBuildable.buildableAreaSqm,
        coveragePermittedSqm: upperBuildable.coveragePermittedSqm,
        sterilizedAreaSqm: upperBuildable.sterilizedAreaSqm,
        sterilizedPct: upperBuildable.sterilizedPct,
        streetSetbackM: upperStreetM,
        commonSetbackM: upperCommonM,
        rearSetbackM: upperRearM,
        isSetbackConstrained: upperBuildable.isConstrained,
        streetEdgeIndex: upperBuildable.streetEdgeIndex,
        id: `${id}-upper`,
        erfNumber: parcel.erfNumber ? String(parcel.erfNumber) : undefined,
        height: targetHeight,
        baseHeight: podiumHeight,
        tier: 'upper',
        podiumHeightMeters: podiumHeight,
        color: '#0284c7', // Brand primary-600 for stepped-back upper tower
        opacity: 0.52,
        edgeColor: '#0369a1',
        edgeWidth: 2.0,
        appliedSetbacks: true,
      },
    };
    features.push(upperFeature);
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

// ============================================================================
// CAMERA COORDINATION HELPERS
// ============================================================================

export interface MassingCameraCoordination {
  pitch: number;
  bearing: number;
  center?: [number, number];
  duration: number;
}

/**
 * Computes 3D massing camera perspective configuration.
 */
export function get3DMassingCameraConfig(center?: [number, number]): MassingCameraCoordination {
  if (center) {
    validateCoordinateTuple(center);
  }
  return {
    pitch: 45,
    bearing: -15, // Slight perspective bearing tilt
    center,
    duration: 850,
  };
}

/**
 * Computes 2D top-down reset camera configuration.
 */
export function get2DOverviewCameraConfig(): MassingCameraCoordination {
  return {
    pitch: 0,
    bearing: 0,
    duration: 650,
  };
}

// ============================================================================
// STATUTORY SETBACK & BUILDABLE FOOTPRINT GENERATOR
// ============================================================================

export class ZoningEnvelopeMassingService {
  static calculateStatutoryBulk = calculateStatutoryBulk;
  static getDmsZoningParams = getDmsZoningParams;
  static parseDmsStepbackRule = parseDmsStepbackRule;
  static computeDirectionalInsetPolygon = computeDirectionalInsetPolygon;
  static createZoningEnvelopeFeature = createZoningEnvelopeFeature;
  static createZoningEnvelopeFeatureCollection = createZoningEnvelopeFeatureCollection;
  static get3DMassingCameraConfig = get3DMassingCameraConfig;
  static get2DOverviewCameraConfig = get2DOverviewCameraConfig;

  /**
   * Calculates the directional per-edge statutory setback envelope and buildable
   * footprint polygon for a parcel geometry based on City of Cape Town DMS 2015
   * zoning rights and optional user setback / street-frontage overrides.
   */
  static calculateBuildableFootprint(
    parcelGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
    zoningCode: string,
    erfAreaSqm: number,
    options?: BuildableFootprintOptions
  ): BuildableFootprintResult {
    const safeErfAreaSqm =
      typeof erfAreaSqm === 'number' && !isNaN(erfAreaSqm) && erfAreaSqm > 0 ? erfAreaSqm : 0;

    const dmsParams = getDmsZoningParams(zoningCode);
    let streetSetbackM: number;
    let commonSetbackM: number;
    let rearSetbackM: number = dmsParams.setbacks.rearMeters;
    let coveragePermittedSqm: number;

    try {
      const rights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode,
        erfAreaSqm: safeErfAreaSqm,
      });
      streetSetbackM = rights.setbacks.streetSetbackM;
      commonSetbackM = rights.setbacks.commonSetbackM;
      coveragePermittedSqm = rights.maxCoverageSqm;
    } catch {
      streetSetbackM = dmsParams.setbacks.streetMeters;
      commonSetbackM = dmsParams.setbacks.commonBoundaryMeters;
      coveragePermittedSqm =
        safeErfAreaSqm > 0 ? Math.round((safeErfAreaSqm * dmsParams.maxCoveragePercent) / 100) : 0;
    }

    if (typeof options?.streetSetbackM === 'number' && isFinite(options.streetSetbackM)) {
      streetSetbackM = Math.max(0, options.streetSetbackM);
    }
    if (typeof options?.commonSetbackM === 'number' && isFinite(options.commonSetbackM)) {
      commonSetbackM = Math.max(0, options.commonSetbackM);
      if (options.rearSetbackM === undefined) {
        rearSetbackM = commonSetbackM;
      }
    }
    if (typeof options?.rearSetbackM === 'number' && isFinite(options.rearSetbackM)) {
      rearSetbackM = Math.max(0, options.rearSetbackM);
    }

    // Guardrail: Null, undefined, or empty geometry returns safe degradation
    if (!parcelGeometry) {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: safeErfAreaSqm,
        sterilizedPct: safeErfAreaSqm > 0 ? 100 : 0,
      };
    }

    // Guardrail: Topology and EPSG:4326 coordinate validation (rejects Null-Island [0,0])
    let cleanGeometry: Polygon | MultiPolygon;
    try {
      cleanGeometry = assertValidGeometry(parcelGeometry);
    } catch {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: safeErfAreaSqm,
        sterilizedPct: safeErfAreaSqm > 0 ? 100 : 0,
      };
    }

    // Derive effective erf area from polygon geometry if erfAreaSqm was not specified or 0
    let effectiveErfArea = safeErfAreaSqm;
    if (effectiveErfArea <= 0) {
      try {
        effectiveErfArea = Math.round(area(cleanGeometry));
        if (effectiveErfArea > 0) {
          const rights = DevelopmentRightsService.evaluateDevelopmentRights({
            zoningCode,
            erfAreaSqm: effectiveErfArea,
          });
          if (options?.streetSetbackM === undefined) {
            streetSetbackM = rights.setbacks.streetSetbackM;
          }
          if (options?.commonSetbackM === undefined) {
            commonSetbackM = rights.setbacks.commonSetbackM;
          }
          coveragePermittedSqm = rights.maxCoverageSqm;
        }
      } catch {
        // Retain previously resolved setback numbers
      }
    }

    const basePolygon = extractLargestPolygon(cleanGeometry);
    if (!basePolygon) {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: effectiveErfArea,
        sterilizedPct: 100,
      };
    }

    // Apply directional per-edge setbacks (street, common, rear)
    try {
      const insetResult = computeDirectionalInsetPolygon(basePolygon, {
        streetSetbackM,
        commonSetbackM,
        rearSetbackM,
        streetEdgeIndex: options?.streetEdgeIndex,
      });

      const buildablePolygon = insetResult.polygon;
      if (!buildablePolygon) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
          edgeCount: insetResult.edgeCount,
          streetEdgeIndex: insetResult.streetEdgeIndex,
        };
      }

      const buildableAreaSqm = Math.round(area(buildablePolygon) * 100) / 100;
      if (buildableAreaSqm <= 0) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
          edgeCount: insetResult.edgeCount,
          streetEdgeIndex: insetResult.streetEdgeIndex,
        };
      }

      const sterilizedAreaSqm = Math.max(0, Math.round((effectiveErfArea - buildableAreaSqm) * 100) / 100);
      const sterilizedPct =
        effectiveErfArea > 0
          ? Math.min(100, Math.max(0, Math.round((sterilizedAreaSqm / effectiveErfArea) * 1000) / 10))
          : 0;
      const isConstrained = buildableAreaSqm < 30 || sterilizedPct >= 75;

      return {
        buildablePolygon,
        buildableAreaSqm,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
        coveragePermittedSqm,
        isConstrained,
        sterilizedAreaSqm,
        sterilizedPct,
        edgeCount: insetResult.edgeCount,
        streetEdgeIndex: insetResult.streetEdgeIndex,
      };
    } catch {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM, rear: rearSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: effectiveErfArea,
        sterilizedPct: 100,
      };
    }
  }
}

/**
 * Functional export alias for calculateBuildableFootprint.
 */
export function calculateBuildableFootprint(
  parcelGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
  zoningCode: string,
  erfAreaSqm: number,
  options?: BuildableFootprintOptions
): BuildableFootprintResult {
  return ZoningEnvelopeMassingService.calculateBuildableFootprint(
    parcelGeometry,
    zoningCode,
    erfAreaSqm,
    options
  );
}

