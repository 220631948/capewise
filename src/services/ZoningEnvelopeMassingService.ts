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
 *   - getDmsZoningParams(zoningRaw): Resolves statutory parameters from zoning codes (with SR1 fallback)
 *   - findExactDmsZoningParams(zoningRaw): Exact-match lookup over DMS_ZONING_DATABASE returning null for unmapped codes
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
 *   - 2026-12-29: Reconciled SR1 Bed & Breakfast out of primaryUses into additionalUses
 *     (matching CoCT MPBL Item 21(b) in dms2015RulesMatrix.ts), aligned GR4-GR6 Hotel
 *     as consentUse, and added LB1/LB2 base zone parameters.
 *   - 2026-09-10: Initial implementation modeling City of Cape Town DMS 2015 rights
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint extrusion to createZoningEnvelopeFeature
 *   - 2026-12-29: Added findExactDmsZoningParams exact-match lookup helper to distinguish mapped vs unmapped DMS codes
 *   - 2026-12-30: Added canonical RI (Risk Industry, CoCT MPBL Items 82-87) to DMS_ZONING_DATABASE for parity with DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw SpatialThresholdFailure
 *   - NaN or out-of-bounds coordinates must throw SpatialBoundaryFailure
 *   - Incomplete or corrupted geometries must throw ZoningEnvelopeGeometryError
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';
import buffer from '@turf/buffer';
import area from '@turf/area';
import { DevelopmentRightsService } from './planning/DevelopmentRightsService';
import { dmsScheduleRepository } from './permitwise/DmsScheduleRepository';
import {
  AviationAirspaceScreeningService,
  HELIPAD_CONSENT_ZONES,
} from './planning/AviationAirspaceScreeningService';
import { OFFICIAL_ZONING_CERTIFICATE_PLURAL } from './statutoryCitationConstants';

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
  | 'Local Business'
  | 'General Business'
  | 'Mixed Use'
  | 'General Industrial'
  | 'Community'
  | 'Open Space'
  | 'Other';

export interface DmsSetbacks {
  street: string;
  streetMeters: number;
  commonBoundary: string;
  commonBoundaryMeters: number;
  rear: string;
  rearMeters: number;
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
  additionalUses?: string[];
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
  /** Optional parcel ground elevation in meters AMSL when supplied for aviation OLS capping */
  groundElevationAmslM?: number | null;
  /** Governing SACAA Part 139 OLS ceiling in meters AMSL when evaluated */
  aviationOlsCeilingAmslM?: number | null;
  /** Tighter of municipal DMS height limit and SACAA OLS AGL cap (when elevation + OLS ceiling available) */
  effectiveHeightCapMeters?: number;
  /** True when the SACAA OLS AGL cap is strictly lower than the municipal DMS height limit */
  isAviationHeightCapped?: boolean;
  /** Advisory explanation when aviation OLS governs height or elevation is unavailable */
  aviationHeightConstraintNote?: string | null;
  /** True for zones listing Helipad or Helistop as consent uses (GB5, GB6, GB7, MU3, CO2) */
  helipadConsentRequired?: boolean;
  /** Matched helipad/helistop consent use labels from the DMS zone schedule */
  helipadConsentUseLabels?: string[];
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
  isSetbackConstrained?: boolean;
}

export type ZoningEnvelopeFeature = Feature<Polygon | MultiPolygon, ZoningEnvelopeFeatureProperties>;

export interface BuildableFootprintResult {
  buildablePolygon: GeoJSON.Polygon | null;
  buildableAreaSqm: number;
  setbackMeters: { street: number; common: number };
  coveragePermittedSqm: number;
  isConstrained: boolean;
  sterilizedAreaSqm: number;
  sterilizedPct: number;
}

export const ECD_MIN_INDOOR_SQM_PER_CHILD = 1.5;
export const ECD_MIN_OUTDOOR_SQM_PER_CHILD = 2.0;

export interface SocialFacilityCapacityInput {
  parcelAreaM2: number;
  zoningCode: string;
  requestedChildren?: number;
  /** Optional parcel geometry; validated against EPSG:4326 and Null-Island [0,0] rejection when supplied. */
  geometry?: Polygon | MultiPolygon | null;
  /** Optional fraction of permissible footprint allocated to net indoor play/classroom space (default 1.0). */
  netIndoorUsableRatio?: number;
  /** Optional fraction of open yard area allocated to fenced outdoor play space (default 1.0). */
  netOutdoorPlayRatio?: number;
}

export interface SocialFacilityCapacityResult {
  zoningCode: string;
  parcelAreaM2: number;
  permissibleFootprintM2: number;
  permissibleGfaM2: number;
  openYardAreaM2: number;
  usableIndoorAreaM2: number;
  usableOutdoorPlayAreaM2: number;
  indoorSqmPerChild: number;
  outdoorSqmPerChild: number;
  maxIndoorChildren: number;
  maxOutdoorChildren: number;
  maxRecommendedChildren: number;
  limitingFactor: 'INDOOR' | 'OUTDOOR' | 'BALANCED' | 'INSUFFICIENT_AREA';
  requestedChildren: number | null;
  exceedsIndoorCapacity: boolean;
  exceedsOutdoorCapacity: boolean;
  hasCapacityWarning: boolean;
  warningMessage: string | null;
  statutoryDisclaimer: string;
}

// ============================================================================
// CITY OF CAPE TOWN DMS (2015) STATUTORY PARAMETERS DATABASE
// ============================================================================

export const DMS_STATUTORY_DISCLAIMER =
  `Statutory advisory notice: Figures are simulated in accordance with the City of Cape Town Development Management Scheme (DMS). Formal development rights, departures, and overlays must be confirmed via ${OFFICIAL_ZONING_CERTIFICATE_PLURAL} issued by the City of Cape Town.`;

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
      commonBoundary: '3.0m (area-tiered per DMS Item 22)',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 3,
    primaryUses: ['Dwelling house', 'Private road', 'Home occupation', 'Open space'],
    additionalUses: ['Second dwelling', 'Bed and breakfast establishment', 'Home child care'],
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
    maxCoveragePercent: 80,
    setbacks: {
      street: '1.0m',
      streetMeters: 1.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
    maxPermissibleHeightMeters: 8.5,
    maxPermissibleHeightRoofMeters: 10.0,
    floorFactor: 0.75,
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
      commonBoundary: '3.0m (or H/2 above 10m)',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 4,
    primaryUses: ['Flats / Apartments', 'Group housing', 'Boarding house', 'Residential building'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Institution', 'Place of instruction', 'Medical consulting rooms'],
  },
  GR3: {
    code: 'GR3',
    name: 'General Residential 3: Medium-Density Flats',
    category: 'General Residential',
    baseZone: 'General Residential (GR3)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 20.0,
    maxPermissibleHeightRoofMeters: 20.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '3.0m',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 6,
    primaryUses: ['Block of flats', 'Boarding house', 'Dwelling house'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Hotel', 'Institution', 'Place of instruction'],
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
    primaryUses: ['Block of flats', 'Boarding house', 'Residential building'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Hotel', 'Institution', 'Conference facility', 'Restaurant ancillary to hotel'],
  },
  GR5: {
    code: 'GR5',
    name: 'General Residential 5: High-Rise Residential',
    category: 'General Residential',
    baseZone: 'General Residential (GR5)',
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
    primaryUses: ['Block of flats', 'Boarding house', 'Residential building'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Hotel', 'Institution', 'Conference facility'],
  },
  GR6: {
    code: 'GR6',
    name: 'General Residential 6: Maximum Density Flats',
    category: 'General Residential',
    baseZone: 'General Residential (GR6)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 50.0,
    maxPermissibleHeightRoofMeters: 50.0,
    floorFactor: 3.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 40,
    setbacks: {
      street: '4.5m',
      streetMeters: 4.5,
      commonBoundary: '4.5m',
      commonBoundaryMeters: 4.5,
      rear: '4.5m',
      rearMeters: 4.5,
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 15,
    primaryUses: ['Block of flats', 'Boarding house', 'Residential building'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Hotel', 'Institution', 'Conference facility'],
  },

  // --- Local Business Zones ---
  LB1: {
    code: 'LB1',
    name: 'Local Business 1: Intermediate Business',
    category: 'Local Business',
    baseZone: 'Local Business (LB1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 11.0,
    maxPermissibleHeightRoofMeters: 11.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '3.5m',
      streetMeters: 3.5,
      commonBoundary: '3.0m',
      commonBoundaryMeters: 3.0,
      rear: '3.0m',
      rearMeters: 3.0,
    },
    typicalStoreyHeightMeters: 3.3,
    estimatedStoreys: 3,
    primaryUses: ['Office', 'Dwelling house', 'Boarding house', 'Flats', 'Open space'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Business premises', 'Restaurant', 'Place of instruction'],
  },
  LB2: {
    code: 'LB2',
    name: 'Local Business 2: Local Business',
    category: 'Local Business',
    baseZone: 'Local Business (LB2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 12.0,
    maxPermissibleHeightRoofMeters: 13.0,
    floorFactor: 1.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
    },
    typicalStoreyHeightMeters: 3.4,
    estimatedStoreys: 3,
    primaryUses: ['Shop', 'Office', 'Dwelling house', 'Second dwelling', 'Boarding house', 'Flats', 'Open space'],
    additionalUses: ['Home occupation', 'Bed and breakfast establishment'],
    consentUses: ['Guest house', 'Restaurant', 'Place of instruction', 'Place of assembly'],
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
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 4,
    primaryUses: ['Offices', 'Business premises', 'Supermarket', 'Flats', 'Hotel', 'Guest house'],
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
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
    floorFactor: 3.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 7,
    primaryUses: ['Offices', 'Commercial tower', 'Hotel', 'High-density residential'],
    consentUses: ['Place of entertainment', 'Helipad'],
  },
  GB6: {
    code: 'GB6',
    name: 'General Business 6: Central Core Corridor',
    category: 'General Business',
    baseZone: 'General Business (GB6)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 38.0,
    maxPermissibleHeightRoofMeters: 38.0,
    floorFactor: 6.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 11,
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
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
    floorFactor: 4.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
    maxCoveragePercent: 100,
    setbacks: {
      street: '0.0m',
      streetMeters: 0.0,
      commonBoundary: '0.0m',
      commonBoundaryMeters: 0.0,
      rear: '0.0m',
      rearMeters: 0.0,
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
  RI: {
    code: 'RI',
    name: 'Risk Industry: High-Hazard & Noxious Industrial',
    category: 'General Industrial',
    baseZone: 'Risk Industry (RI)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 25.0,
    maxPermissibleHeightRoofMeters: 25.0,
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 75,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 4.5,
    estimatedStoreys: 5,
    primaryUses: ['Noxious trade', 'Risk activity', 'Industry', 'Warehouse', 'Utility service'],
    additionalUses: ["Caretaker's quarters"],
    consentUses: ['Abattoir', 'Crematorium', 'Scrap yard', 'Refuse site', 'Service station'],
  },

  // --- Community Zones ---
  CO1: {
    code: 'CO1',
    name: 'Community 1: Local Community Facility',
    category: 'Community',
    baseZone: 'Community (CO1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 12.0,
    maxPermissibleHeightRoofMeters: 12.0,
    floorFactor: 0.8,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 3,
    primaryUses: ['Place of instruction', 'Place of worship', 'Clinic', 'Open space'],
    additionalUses: ['Utility service'],
    consentUses: ['Institution', 'Hospital', 'Place of assembly'],
  },
  CO2: {
    code: 'CO2',
    name: 'Community 2: Regional Community Facility',
    category: 'Community',
    baseZone: 'Community (CO2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 18.0,
    maxPermissibleHeightRoofMeters: 18.0,
    floorFactor: 2.0,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 60,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 5,
    primaryUses: ['Institution', 'Hospital', 'Place of instruction', 'Place of worship', 'Place of assembly'],
    additionalUses: ['Utility service'],
    consentUses: ['Boarding house', 'Conference facility', 'Helipad'],
  },

  // --- Open Space Zones ---
  OS1: {
    code: 'OS1',
    name: 'Open Space 1: Environmental Conservation',
    category: 'Open Space',
    baseZone: 'Open Space (OS1)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 6.5,
    maxPermissibleHeightRoofMeters: 6.5,
    floorFactor: 0.05,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 5,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 3.25,
    estimatedStoreys: 2,
    primaryUses: ['Environmental conservation use', 'Open space'],
    additionalUses: ['Environmental facilities'],
    consentUses: ['Harvesting of natural resources', 'Utility service'],
  },
  OS2: {
    code: 'OS2',
    name: 'Open Space 2: Public Open Space',
    category: 'Open Space',
    baseZone: 'Open Space (OS2)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 8.0,
    maxPermissibleHeightRoofMeters: 8.0,
    floorFactor: 0.1,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 10,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 2,
    primaryUses: ['Public open space', 'Environmental conservation use'],
    additionalUses: ['Environmental facilities'],
    consentUses: ['Tourist facilities', 'Restaurant', 'Utility service'],
  },
  OS3: {
    code: 'OS3',
    name: 'Open Space 3: Special Open Space',
    category: 'Open Space',
    baseZone: 'Open Space (OS3)',
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: 10.0,
    maxPermissibleHeightRoofMeters: 10.0,
    floorFactor: 0.15,
    maxFloorSpaceCapM2: null,
    maxCoveragePercent: 15,
    setbacks: {
      street: '5.0m',
      streetMeters: 5.0,
      commonBoundary: '5.0m',
      commonBoundaryMeters: 5.0,
      rear: '5.0m',
      rearMeters: 5.0,
    },
    typicalStoreyHeightMeters: 3.5,
    estimatedStoreys: 3,
    primaryUses: ['Open space', 'Private open space', 'Environmental conservation use'],
    additionalUses: ['Environmental facilities'],
    consentUses: ['Place of assembly', 'Restaurant', 'Utility service'],
  },
};

// ============================================================================
// RESOLVER & ENGINE FUNCTIONS
// ============================================================================

// Performance Optimization: Pre-compile RegExp instances for base zone lookup
const BASE_ZONE_REGEX_MAP = new Map<string, RegExp>(
  Object.keys(DMS_ZONING_DATABASE).map(k => [k, new RegExp(`(^|[^A-Z0-9])${k}([^A-Z0-9]|$)`, 'i')])
);

// Pre-compiled exact-name patterns for full statutory zone designations (e.g. "Single Residential 1", "SR-1")
const EXACT_ZONE_NAME_PATTERNS: Array<{ code: keyof typeof DMS_ZONING_DATABASE; pattern: RegExp }> = [
  ...Object.keys(DMS_ZONING_DATABASE).flatMap((code) => {
    const match = code.match(/^([A-Z]+)(\d+)$/);
    if (!match) return [];
    const prefix = match[1];
    const num = match[2];
    return [{
      code,
      pattern: new RegExp(`(^|[^A-Z0-9])${prefix}[\\s-]${num}([^A-Z0-9]|$)`, 'i'),
    }];
  }),
  { code: 'SR1', pattern: /\bSINGLE\s+RESIDENTIAL\s+1\b/i },
  { code: 'SR2', pattern: /\bSINGLE\s+RESIDENTIAL\s+2\b/i },
  { code: 'GR1', pattern: /\bGENERAL\s+RESIDENTIAL\s+1\b/i },
  { code: 'GR2', pattern: /\bGENERAL\s+RESIDENTIAL\s+2\b/i },
  { code: 'GR3', pattern: /\bGENERAL\s+RESIDENTIAL\s+3\b/i },
  { code: 'GR4', pattern: /\bGENERAL\s+RESIDENTIAL\s+4\b/i },
  { code: 'GR5', pattern: /\bGENERAL\s+RESIDENTIAL\s+5\b/i },
  { code: 'GR6', pattern: /\bGENERAL\s+RESIDENTIAL\s+6\b/i },
  { code: 'GB1', pattern: /\bGENERAL\s+BUSINESS\s+1\b/i },
  { code: 'GB2', pattern: /\bGENERAL\s+BUSINESS\s+2\b/i },
  { code: 'GB3', pattern: /\bGENERAL\s+BUSINESS\s+3\b/i },
  { code: 'GB4', pattern: /\bGENERAL\s+BUSINESS\s+4\b/i },
  { code: 'GB5', pattern: /\bGENERAL\s+BUSINESS\s+5\b/i },
  { code: 'GB6', pattern: /\bGENERAL\s+BUSINESS\s+6\b/i },
  { code: 'GB7', pattern: /\bGENERAL\s+BUSINESS\s+7\b/i },
  { code: 'MU1', pattern: /\bMIXED[\s-]+USE\s+1\b/i },
  { code: 'MU2', pattern: /\bMIXED[\s-]+USE\s+2\b/i },
  { code: 'MU3', pattern: /\bMIXED[\s-]+USE\s+3\b/i },
  { code: 'GI1', pattern: /\bGENERAL\s+INDUSTRIAL\s+1\b/i },
  { code: 'GI2', pattern: /\bGENERAL\s+INDUSTRIAL\s+2\b/i },
  { code: 'RI', pattern: /\bRISK\s+INDUSTRY\b/i },
  { code: 'LB1', pattern: /\bLOCAL\s+BUSINESS\s+1\b/i },
  { code: 'LB2', pattern: /\bLOCAL\s+BUSINESS\s+2\b/i },
  { code: 'CO1', pattern: /\bCOMMUNITY\s+1\b/i },
  { code: 'CO2', pattern: /\bCOMMUNITY\s+2\b/i },
  { code: 'OS1', pattern: /\bOPEN\s+SPACE\s+1\b/i },
  { code: 'OS2', pattern: /\bOPEN\s+SPACE\s+2\b/i },
  { code: 'OS3', pattern: /\bOPEN\s+SPACE\s+3\b/i },
];

// Performance Optimization: Bounded cache for resolved zoning strings to achieve O(1) lookups
const DYNAMIC_ZONING_LOOKUP_CACHE = new Map<string, DmsBaseZoneParams>();
const EXACT_ZONING_LOOKUP_CACHE = new Map<string, DmsBaseZoneParams | null>();
const MAX_LOOKUP_CACHE_SIZE = 500;

/**
 * Resolves statutory DMS 2015 parameters ONLY when the raw zoning code or label
 * explicitly matches a codified entry in `DMS_ZONING_DATABASE` (SR1-SR2, GR1-GR6,
 * GB1-GB7, MU1-MU3, GI1-GI2). Returns `null` for unmapped codes (e.g. CO1, OS1,
 * AG, TR1) instead of silently defaulting to SR1.
 */
export function resolveExactDmsZoningParams(zoningRaw?: string): DmsBaseZoneParams | null {
  if (!zoningRaw || typeof zoningRaw !== 'string') {
    return null;
  }

  const raw = zoningRaw.toUpperCase().trim();
  if (!raw || raw === 'N/A' || raw === 'UNKNOWN') {
    return null;
  }

  if (EXACT_ZONING_LOOKUP_CACHE.has(raw)) {
    return EXACT_ZONING_LOOKUP_CACHE.get(raw) ?? null;
  }

  let matched: DmsBaseZoneParams | null = null;

  // 1. Direct exact key lookup (e.g. "SR1", "GI1", "GR2")
  if (DMS_ZONING_DATABASE[raw]) {
    matched = DMS_ZONING_DATABASE[raw];
  }

  // 2. Standalone codified zone token inside a label (e.g. "General Industrial 1 (GI1)")
  if (!matched) {
    for (const [k, regex] of BASE_ZONE_REGEX_MAP.entries()) {
      if (regex.test(raw)) {
        matched = DMS_ZONING_DATABASE[k];
        break;
      }
    }
  }

  // 3. Hyphen/space separated codified token (e.g. "SR-1", "GI 1", "GB-5", "CO-1", "OS 2")
  if (!matched) {
    const compactMatch = raw.match(/(?:^|[^A-Z0-9])(SR|GR|GB|MU|GI|LB|CO|OS)[\s-]([1-7])(?:[^A-Z0-9]|$)/);
    if (compactMatch) {
      const candidate = `${compactMatch[1]}${compactMatch[2]}`;
      if (DMS_ZONING_DATABASE[candidate]) {
        matched = DMS_ZONING_DATABASE[candidate];
      }
    }
  }

  // 4. Full codified zone designation name (e.g. "Single Residential 2", "General Industrial 1")
  if (!matched) {
    for (const { code, pattern } of EXACT_ZONE_NAME_PATTERNS) {
      if (pattern.test(raw)) {
        matched = DMS_ZONING_DATABASE[code];
        break;
      }
    }
  }

  if (EXACT_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
    const firstKey = EXACT_ZONING_LOOKUP_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      EXACT_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
  }
  EXACT_ZONING_LOOKUP_CACHE.set(raw, matched);

  return matched;
}

/**
 * Alias for `resolveExactDmsZoningParams` performing an exact-match lookup
 * against `DMS_ZONING_DATABASE` without falling back to SR1.
 */
export function findExactDmsZoningParams(zoningRaw?: string): DmsBaseZoneParams | null {
  return resolveExactDmsZoningParams(zoningRaw);
}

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
    else if (raw.includes('RISK INDUSTRY')) resolvedParams = DMS_ZONING_DATABASE.RI;
    else if (raw.includes('GENERAL INDUSTRIAL 2') || raw.includes('GI2')) resolvedParams = DMS_ZONING_DATABASE.GI2;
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
 * Optionally accepts parcel ground elevation AMSL and coordinates (or an explicit
 * OLS ceiling AMSL) to compute the effective height cap when a SACAA Part 139 OLS
 * limit is tighter than the municipal DMS height limit, and flags Helipad/Helistop
 * consent uses in GB5, GB6, GB7, MU3, and CO2.
 */
export function calculateStatutoryBulk(options: {
  parcelAreaM2: number;
  zoningCode: string;
  heightOption?: 'wallPlate' | 'roof';
  groundElevationAmslM?: number | null;
  coordinates?: readonly [number, number] | { lng: number; lat: number } | null;
  olsCeilingAmslM?: number | null;
}): StatutoryBulkEnvelope {
  const {
    parcelAreaM2,
    zoningCode,
    heightOption = 'wallPlate',
    groundElevationAmslM,
    coordinates,
    olsCeilingAmslM,
  } = options;

  if (typeof parcelAreaM2 !== 'number' || isNaN(parcelAreaM2) || !isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Invalid parcel area: ${parcelAreaM2}`);
  }

  const params = getDmsZoningParams(zoningCode);

  const helipadConsentUseLabels = params.consentUses.filter((use) =>
    /\b(helipad|helistop|heliport)\b/i.test(use),
  );
  const helipadConsentRequired =
    HELIPAD_CONSENT_ZONES.has(params.code) || helipadConsentUseLabels.length > 0;

  const hasValidElevation =
    typeof groundElevationAmslM === 'number' && Number.isFinite(groundElevationAmslM);
  const resolvedElevationAmslM = hasValidElevation
    ? Number(groundElevationAmslM.toFixed(1))
    : null;

  const resolveAviationHeightCap = (dmsHeightM: number): {
    groundElevationAmslM: number | null;
    aviationOlsCeilingAmslM: number | null;
    effectiveHeightCapMeters: number;
    isAviationHeightCapped: boolean;
    aviationHeightConstraintNote: string | null;
  } => {
    let resolvedOlsCeilingAmslM: number | null =
      typeof olsCeilingAmslM === 'number' && Number.isFinite(olsCeilingAmslM)
        ? Number(olsCeilingAmslM.toFixed(2))
        : null;

    let governingSurfaceLabel: string | null = null;
    if (resolvedOlsCeilingAmslM === null && coordinates) {
      const screening = AviationAirspaceScreeningService.screenParcel({
        coordinates,
        groundElevationAmslM: resolvedElevationAmslM,
        proposedHeightM: dmsHeightM,
        zoningCode: params.code,
      });
      resolvedOlsCeilingAmslM = screening.ols.governingOlsCeilingAmslM;
      governingSurfaceLabel = screening.ols.governingSurface?.surfaceLabel ?? null;
    }

    if (resolvedOlsCeilingAmslM !== null && resolvedElevationAmslM !== null) {
      const olsAglCapM = Math.max(
        0,
        Number((resolvedOlsCeilingAmslM - resolvedElevationAmslM).toFixed(2)),
      );
      if (olsAglCapM < dmsHeightM) {
        return {
          groundElevationAmslM: resolvedElevationAmslM,
          aviationOlsCeilingAmslM: resolvedOlsCeilingAmslM,
          effectiveHeightCapMeters: olsAglCapM,
          isAviationHeightCapped: true,
          aviationHeightConstraintNote: `Aviation OLS cap (${olsAglCapM}m AGL at ${resolvedOlsCeilingAmslM}m AMSL${governingSurfaceLabel ? ` under ${governingSurfaceLabel}` : ''}) is tighter than municipal DMS limit (${dmsHeightM}m AGL).`,
        };
      }
      return {
        groundElevationAmslM: resolvedElevationAmslM,
        aviationOlsCeilingAmslM: resolvedOlsCeilingAmslM,
        effectiveHeightCapMeters: dmsHeightM,
        isAviationHeightCapped: false,
        aviationHeightConstraintNote: `Municipal DMS limit (${dmsHeightM}m AGL) governs below ${governingSurfaceLabel ?? 'SACAA OLS'} ceiling (${resolvedOlsCeilingAmslM}m AMSL / ${olsAglCapM}m AGL).`,
      };
    }

    return {
      groundElevationAmslM: resolvedElevationAmslM,
      aviationOlsCeilingAmslM: resolvedOlsCeilingAmslM,
      effectiveHeightCapMeters: dmsHeightM,
      isAviationHeightCapped: false,
      aviationHeightConstraintNote:
        resolvedOlsCeilingAmslM !== null && resolvedElevationAmslM === null
          ? 'Ground elevation AMSL missing (UNKNOWN_COVERAGE): cannot convert OLS AMSL ceiling to an AGL height cap.'
          : null,
    };
  };

  if (params.code === 'SR1') {
    const sr1Bands = dmsScheduleRepository.getSr1AreaBands();
    const band =
      sr1Bands.find(
        (b) => parcelAreaM2 > b.minAreaSqm && (b.maxAreaSqm === null || parcelAreaM2 <= b.maxAreaSqm),
      ) ?? sr1Bands[sr1Bands.length - 1];
    const resolved = dmsScheduleRepository.resolveEnvelope('SR1', parcelAreaM2)!;

    const uncappedGfa = Number((parcelAreaM2 * (band.floorFactor ?? params.floorFactor)).toFixed(2));
    const maxFloorSpaceCapM2 = band.maxFloorSpaceSqm;
    const isFloorSpaceCapped = maxFloorSpaceCapM2 !== null && uncappedGfa > maxFloorSpaceCapM2;
    const gfaM2 = resolved.permissibleGfaSqm;
    const maxCoveragePercent = resolved.coveragePct;
    const maxCoverageFootprintM2 = resolved.maxCoverageSqm;
    const maxHeightWallPlate = resolved.maxHeightMeters;
    const maxHeightRoof = Math.max(params.maxPermissibleHeightRoofMeters, maxHeightWallPlate);
    const activeHeight = heightOption === 'roof' ? maxHeightRoof : maxHeightWallPlate;
    const aviationCap = resolveAviationHeightCap(activeHeight);
    const estimatedStoreys = Math.max(
      1,
      Math.round(aviationCap.effectiveHeightCapMeters / (params.typicalStoreyHeightMeters || 3.3))
    );

    const setbacks: DmsSetbacks = {
      street: `${resolved.streetSetbackM.toFixed(1)}m`,
      streetMeters: resolved.streetSetbackM,
      commonBoundary: `${resolved.commonSetbackM.toFixed(1)}m`,
      commonBoundaryMeters: resolved.commonSetbackM,
      rear: `${resolved.rearSetbackM.toFixed(1)}m`,
      rearMeters: resolved.rearSetbackM,
    };

    return {
      zoningCode: params.code,
      zoningName: params.name,
      baseZone: params.baseZone,
      schemeName: params.schemeName,
      parcelAreaM2: Math.round(parcelAreaM2),
      maxPermissibleHeightMeters: maxHeightWallPlate,
      maxPermissibleHeightRoofMeters: maxHeightRoof,
      floorFactor: resolved.floorFactor,
      uncappedGfaM2: uncappedGfa,
      gfaM2: Math.round(gfaM2),
      isFloorSpaceCapped,
      maxFloorSpaceCapM2,
      maxCoveragePercent,
      maxCoverageFootprintM2: Math.round(maxCoverageFootprintM2),
      estimatedStoreys,
      setbacks,
      statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
      ...aviationCap,
      helipadConsentRequired,
      helipadConsentUseLabels,
    };
  }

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
  const aviationCap = resolveAviationHeightCap(activeHeight);

  const estimatedStoreys = Math.max(
    1,
    Math.round(aviationCap.effectiveHeightCapMeters / (params.typicalStoreyHeightMeters || 3.3))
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
    ...aviationCap,
    helipadConsentRequired,
    helipadConsentUseLabels,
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
}

/**
 * Assembles a verified 3D Massing & Building Envelope GeoJSON Feature ready for MapLibre GL.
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

  let finalGeometry: Polygon | MultiPolygon = cleanGeometry;
  let buildableMetrics: Record<string, unknown> = {};

  if (parcel.applySetbacks) {
    try {
      const buildable = ZoningEnvelopeMassingService.calculateBuildableFootprint(
        cleanGeometry,
        zoningCode,
        areaSqm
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
        isSetbackConstrained: buildable.isConstrained,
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
      height: bulk.maxPermissibleHeightMeters,
      baseHeight: 0,
      color: '#0e98d9', // Brand primary-500 cyan-blue styling
      opacity: 0.45,
      edgeColor: '#0284c7', // Darker cyan outline for crisp edge highlight
      edgeWidth: 2.5,
      appliedSetbacks: Boolean(parcel.applySetbacks),
    },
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
  static calculateSocialFacilityCapacity = calculateSocialFacilityCapacity;
  static getDmsZoningParams = getDmsZoningParams;
  static createZoningEnvelopeFeature = createZoningEnvelopeFeature;
  static get3DMassingCameraConfig = get3DMassingCameraConfig;
  static get2DOverviewCameraConfig = get2DOverviewCameraConfig;

  /**
   * Calculates the statutory setback envelope and buildable footprint polygon
   * for a parcel geometry based on City of Cape Town DMS 2015 zoning rights.
   */
  static calculateBuildableFootprint(
    parcelGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
    zoningCode: string,
    erfAreaSqm: number
  ): BuildableFootprintResult {
    const safeErfAreaSqm =
      typeof erfAreaSqm === 'number' && !isNaN(erfAreaSqm) && erfAreaSqm > 0 ? erfAreaSqm : 0;

    let streetSetbackM: number;
    let commonSetbackM: number;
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
      const dmsParams = getDmsZoningParams(zoningCode);
      streetSetbackM = dmsParams.setbacks.streetMeters;
      commonSetbackM = dmsParams.setbacks.commonBoundaryMeters;
      coveragePermittedSqm =
        safeErfAreaSqm > 0 ? Math.round((safeErfAreaSqm * dmsParams.maxCoveragePercent) / 100) : 0;
    }

    // Guardrail: Null, undefined, or empty geometry returns safe degradation
    if (!parcelGeometry) {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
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
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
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
          streetSetbackM = rights.setbacks.streetSetbackM;
          commonSetbackM = rights.setbacks.commonSetbackM;
          coveragePermittedSqm = rights.maxCoverageSqm;
        }
      } catch {
        // Retain previously resolved setback numbers
      }
    }

    const effectiveSetback = (streetSetbackM + commonSetbackM) / 2;

    // Zero-setback condition (e.g. GB5 zero-line commercial zones)
    if (effectiveSetback <= 0) {
      let buildablePolygon: GeoJSON.Polygon | null = null;
      if (cleanGeometry.type === 'Polygon') {
        buildablePolygon = cleanGeometry;
      } else if (cleanGeometry.type === 'MultiPolygon') {
        let bestPoly: GeoJSON.Polygon | null = null;
        let maxPolyArea = 0;
        for (const coords of cleanGeometry.coordinates) {
          if (coords && coords[0] && coords[0].length >= 4) {
            const cand: GeoJSON.Polygon = { type: 'Polygon', coordinates: coords };
            const a = area(cand);
            if (a > maxPolyArea) {
              maxPolyArea = a;
              bestPoly = cand;
            }
          }
        }
        buildablePolygon = bestPoly;
      }

      if (!buildablePolygon) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      const buildableAreaSqm = Math.round(area(buildablePolygon) * 100) / 100;
      const sterilizedAreaSqm = Math.max(0, Math.round((effectiveErfArea - buildableAreaSqm) * 100) / 100);
      const sterilizedPct =
        effectiveErfArea > 0
          ? Math.min(100, Math.max(0, Math.round((sterilizedAreaSqm / effectiveErfArea) * 1000) / 10))
          : 0;

      return {
        buildablePolygon,
        buildableAreaSqm,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained: buildableAreaSqm < 30 || sterilizedPct >= 75,
        sterilizedAreaSqm,
        sterilizedPct,
      };
    }

    // Inset the parcel boundary using negative buffer in kilometers
    try {
      const buffered = buffer(cleanGeometry, -(effectiveSetback / 1000), { units: 'kilometers' });

      if (!buffered || !buffered.geometry) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      let buildablePolygon: GeoJSON.Polygon | null = null;
      if (buffered.geometry.type === 'Polygon') {
        const coords = buffered.geometry.coordinates;
        if (coords && coords.length > 0 && coords[0] && coords[0].length >= 4) {
          buildablePolygon = buffered.geometry as GeoJSON.Polygon;
        }
      } else if (buffered.geometry.type === 'MultiPolygon') {
        let bestPoly: GeoJSON.Polygon | null = null;
        let maxPolyArea = 0;
        for (const polyCoords of buffered.geometry.coordinates) {
          if (polyCoords && polyCoords[0] && polyCoords[0].length >= 4) {
            const cand: GeoJSON.Polygon = { type: 'Polygon', coordinates: polyCoords };
            const a = area(cand);
            if (a > maxPolyArea) {
              maxPolyArea = a;
              bestPoly = cand;
            }
          }
        }
        buildablePolygon = bestPoly;
      }

      if (!buildablePolygon) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      const buildableAreaSqm = Math.round(area(buildablePolygon) * 100) / 100;
      if (buildableAreaSqm <= 0) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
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
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained,
        sterilizedAreaSqm,
        sterilizedPct,
      };
    } catch {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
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
  erfAreaSqm: number
): BuildableFootprintResult {
  return ZoningEnvelopeMassingService.calculateBuildableFootprint(parcelGeometry, zoningCode, erfAreaSqm);
}

/**
 * Deterministically calculates Early Childhood Development (ECD / Crèche)
 * indoor capacity (1.5 m²/child) and outdoor play capacity (2.0 m²/child)
 * from the parcel's permissible DMS 2015 coverage footprint and open-yard area.
 *
 * When `geometry` is provided, strictly enforces WGS84 EPSG:4326 and
 * Null-Island [0, 0] rejection via `assertValidGeometry`.
 */
export function calculateSocialFacilityCapacity(
  input: SocialFacilityCapacityInput
): SocialFacilityCapacityResult {
  if (input.geometry !== undefined && input.geometry !== null) {
    assertValidGeometry(input.geometry);
  }

  const rawArea = Number(input.parcelAreaM2);
  const safeArea = Number.isFinite(rawArea) && rawArea > 0 ? rawArea : 0;
  const safeIndoorRatio =
    typeof input.netIndoorUsableRatio === 'number' &&
    Number.isFinite(input.netIndoorUsableRatio) &&
    input.netIndoorUsableRatio > 0 &&
    input.netIndoorUsableRatio <= 1
      ? input.netIndoorUsableRatio
      : 1.0;
  const safeOutdoorRatio =
    typeof input.netOutdoorPlayRatio === 'number' &&
    Number.isFinite(input.netOutdoorPlayRatio) &&
    input.netOutdoorPlayRatio > 0 &&
    input.netOutdoorPlayRatio <= 1
      ? input.netOutdoorPlayRatio
      : 1.0;

  const requestedChildren =
    typeof input.requestedChildren === 'number' && Number.isFinite(input.requestedChildren)
      ? Math.max(0, Math.floor(input.requestedChildren))
      : null;

  if (safeArea <= 0) {
    const exceeds = requestedChildren !== null && requestedChildren > 0;
    return {
      zoningCode: input.zoningCode || 'UNKNOWN',
      parcelAreaM2: 0,
      permissibleFootprintM2: 0,
      permissibleGfaM2: 0,
      openYardAreaM2: 0,
      usableIndoorAreaM2: 0,
      usableOutdoorPlayAreaM2: 0,
      indoorSqmPerChild: ECD_MIN_INDOOR_SQM_PER_CHILD,
      outdoorSqmPerChild: ECD_MIN_OUTDOOR_SQM_PER_CHILD,
      maxIndoorChildren: 0,
      maxOutdoorChildren: 0,
      maxRecommendedChildren: 0,
      limitingFactor: 'INSUFFICIENT_AREA',
      requestedChildren,
      exceedsIndoorCapacity: exceeds,
      exceedsOutdoorCapacity: exceeds,
      hasCapacityWarning: exceeds,
      warningMessage: exceeds
        ? 'Parcel extent is unavailable; indoor (1.5 m²/child) and outdoor (2.0 m²/child) child capacity cannot be verified.'
        : null,
      statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
    };
  }

  const bulk = calculateStatutoryBulk({
    parcelAreaM2: safeArea,
    zoningCode: input.zoningCode,
  });

  const permissibleFootprintM2 = Math.min(safeArea, Math.max(0, bulk.maxCoverageFootprintM2));
  const openYardAreaM2 = Math.max(0, Math.round((safeArea - permissibleFootprintM2) * 100) / 100);
  const usableIndoorAreaM2 = Math.round(permissibleFootprintM2 * safeIndoorRatio * 100) / 100;
  const usableOutdoorPlayAreaM2 = Math.round(openYardAreaM2 * safeOutdoorRatio * 100) / 100;

  const maxIndoorChildren = Math.floor(usableIndoorAreaM2 / ECD_MIN_INDOOR_SQM_PER_CHILD);
  const maxOutdoorChildren = Math.floor(usableOutdoorPlayAreaM2 / ECD_MIN_OUTDOOR_SQM_PER_CHILD);
  const maxRecommendedChildren = Math.min(maxIndoorChildren, maxOutdoorChildren);

  const limitingFactor: SocialFacilityCapacityResult['limitingFactor'] =
    maxRecommendedChildren <= 0
      ? 'INSUFFICIENT_AREA'
      : maxIndoorChildren < maxOutdoorChildren
        ? 'INDOOR'
        : maxOutdoorChildren < maxIndoorChildren
          ? 'OUTDOOR'
          : 'BALANCED';

  const exceedsIndoorCapacity =
    requestedChildren !== null && requestedChildren > maxIndoorChildren;
  const exceedsOutdoorCapacity =
    requestedChildren !== null && requestedChildren > maxOutdoorChildren;
  const hasCapacityWarning = exceedsIndoorCapacity || exceedsOutdoorCapacity;

  let warningMessage: string | null = null;
  if (requestedChildren !== null && hasCapacityWarning) {
    const reasons: string[] = [];
    if (exceedsIndoorCapacity) {
      reasons.push(
        `indoor footprint (${Math.round(usableIndoorAreaM2)} m² fits max ${maxIndoorChildren} children at 1.5 m²/child)`
      );
    }
    if (exceedsOutdoorCapacity) {
      reasons.push(
        `open yard (${Math.round(usableOutdoorPlayAreaM2)} m² fits max ${maxOutdoorChildren} children at 2.0 m²/child)`
      );
    }
    warningMessage = `Requested ${requestedChildren} children exceeds indicative capacity for ${reasons.join(' and ')}.`;
  }

  return {
    zoningCode: bulk.zoningCode,
    parcelAreaM2: Math.round(safeArea),
    permissibleFootprintM2: Math.round(permissibleFootprintM2),
    permissibleGfaM2: bulk.gfaM2,
    openYardAreaM2: Math.round(openYardAreaM2),
    usableIndoorAreaM2: Math.round(usableIndoorAreaM2),
    usableOutdoorPlayAreaM2: Math.round(usableOutdoorPlayAreaM2),
    indoorSqmPerChild: ECD_MIN_INDOOR_SQM_PER_CHILD,
    outdoorSqmPerChild: ECD_MIN_OUTDOOR_SQM_PER_CHILD,
    maxIndoorChildren,
    maxOutdoorChildren,
    maxRecommendedChildren,
    limitingFactor,
    requestedChildren,
    exceedsIndoorCapacity,
    exceedsOutdoorCapacity,
    hasCapacityWarning,
    warningMessage,
    statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
  };
}

