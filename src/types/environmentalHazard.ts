/**
 * ============================================================
 * FILE: src/types/environmentalHazard.ts
 * PURPOSE:
 *   Domain interfaces, types, statutory citations, and legal disclaimers
 *   for Environmental Floodlines, Coastal Setback Lines, and High-Water Mark
 *   statutory screening under QDR-088.
 *
 * RESPONSIBILITIES:
 *   - Define canonical tri-state verdict union under QDR-088:
 *     'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION' | 'UNKNOWN'
 *   - Define hazard categories, hazard types, and intersection details
 *   - Provide structured statutory citations (NWA §144, NEM:ICMA §15, CoCT Coastal By-Law 2020)
 *   - Enforce mandatory statutory disclosure text prohibiting false "clear" assertions
 *   - Declare IEnvironmentalHazardService interface
 *
 * ARCHITECTURE ROLE:
 *   Canonical types consumed by EnvironmentalHazardService, EnvironmentalHazardCard,
 *   mapLayerRegistry, server.ts spatial routes, and StatutoryHardBlockerService.
 * ============================================================
 */

import type { FeatureCollection, Feature, Polygon, MultiPolygon } from 'geojson';

export type EnvironmentalHazardVerdict =
  | 'HAZARD_INTERSECTS'        // Intersects mapped 1:50/1:100 floodline or coastal setback
  | 'BUFFER_PROXIMITY'         // Within 100m metric buffer of mapped hazard zone
  | 'NO_MAPPED_INTERSECTION'   // Beyond 100m; caveat applies
  | 'UNKNOWN';                 // Uninitialized [0,0] or invalid coordinates

export type HazardType =
  | 'flood_1_50'               // CoCT 1:50 Year Floodline (Municipal planning line)
  | 'flood_1_100'              // NWA §144 1:100 Year Floodline (Regional catchment)
  | 'coastal_setback_25yr'     // CoCT 25-Year Coastal Risk Line (Acute wave action/erosion)
  | 'coastal_setback_100yr'    // CoCT 100-Year Coastal Risk Line (Sea-level rise projection)
  | 'hwm_buffer_100m';         // NEM:ICMA §15 100m High-Water Mark Coastal Buffer

export type HazardCategory = 'RIVERINE_FLOOD' | 'COASTAL_SETBACK' | 'HIGH_WATER_MARK';

export interface HazardCitation {
  statute: string;            // e.g. "National Water Act (Act 36 of 1998)"
  section: string;            // e.g. "Section 144" or "Coastal By-Law 2020 §5"
  gazetteNotice?: string;     // e.g. "Provincial Gazette 8339"
  authority: 'COCT' | 'WCG' | 'DWS';
}

export interface HazardZoneProperties {
  hazardId: string;
  hazardType: HazardType;
  category: HazardCategory;
  recurrenceIntervalYears: number | null;
  watercourseOrReach: string;
  sourceAuthority: 'City of Cape Town' | 'Western Cape Government' | 'Department of Water and Sanitation';
  gazetteRef: string;
  regulatoryNotice: string;
  effectiveDate: string;
  developmentRestricted: boolean;
}

export type HazardZoneFeature = Feature<Polygon, HazardZoneProperties>;

export interface HazardIntersectionDetail {
  hazardId: string;
  hazardType: HazardType;
  category: HazardCategory;
  recurrenceIntervalYears: number | null;
  watercourseOrReach: string;
  distanceMeters: number;     // 0 if intersecting
  developmentRestricted: boolean;
  citation: HazardCitation;
}

export type FloodlineCoverageScope =
  | 'MAPPED_CORRIDOR'      // Inside or within 100m of one of the mapped promulgated corridors
  | 'OUTSIDE_MAPPED_SCOPE' // Valid coordinate outside mapped floodline corridors (partial coverage)
  | 'UNRESOLVED';          // Uninitialized [0, 0] or invalid coordinates

export type WetlandVerdict =
  | 'WETLAND_INTERSECTS'
  | 'WETLAND_BUFFER_PROXIMITY'
  | 'NO_WETLAND_WITHIN_100M'
  | 'UNAVAILABLE';

export interface WetlandFeatureMatch {
  wetlandId: string;
  name: string;
  wetlandType: string | null;
  ecosystemStatus: string | null;
  distanceMeters: number; // 0 if intersecting
}

export interface WetlandScreeningResult {
  verdict: WetlandVerdict;
  wetlandIntersects: boolean;
  within100mBuffer: boolean;
  nearestDistanceMeters: number | null;
  matches: WetlandFeatureMatch[];
  source: string;
  sourceUrl: string;
  coverageScope: 'METRO_WIDE';
  degraded: boolean;
  degradedReason?: string | null;
  evaluatedAt: string;
}

export interface EnvironmentalHazardResult {
  /** Canonical statutory verdict under QDR-088 */
  verdict: EnvironmentalHazardVerdict;

  /** True if parcel intersects a hazard zone requiring structural restriction or hard-blocker capping */
  hazardIntersects: boolean;

  /** True if parcel is within 100m metric buffer of a mapped hazard zone */
  bufferProximity: boolean;

  /** Primary intersecting or nearest hazard details (selected via multi-hazard precedence) */
  primaryHazard: HazardIntersectionDetail | null;

  /** All intersecting or proximal hazard details */
  allHazards: HazardIntersectionDetail[];

  /** Distance in meters to nearest mapped hazard boundary (0 if inside, -1 if unknown) */
  nearestDistanceMeters: number;

  /** Mandatory non-negotiable statutory disclosure notice */
  statutoryNotice: string;

  /** Required citations for legal due diligence dossier */
  citations: HazardCitation[];

  /** Timestamp of evaluation */
  evaluatedAt: string;

  /** Floodline/coastal corridor coverage scope distinguishing mapped corridors from unmapped areas */
  coverageScope?: FloodlineCoverageScope;

  /** Plain-language disclosure when parcel falls outside mapped floodline corridors */
  coverageNotice?: string;

  /** Number of promulgated floodline/coastal corridors evaluated */
  mappedCorridorCount?: number;

  /** Live metro-wide City of Cape Town wetlands proximity screening (ODP_SPLIT_3/15) */
  wetlandScreening?: WetlandScreeningResult | null;
}

/**
 * Pre-defined statutory citations for each hazard classification
 */
export const HAZARD_CITATIONS: Record<HazardType, HazardCitation> = {
  flood_1_50: {
    statute: 'City of Cape Town Management of Urban Stormwater Impacts Policy (Policy 21142)',
    section: 'Section 4 (Municipal Planning Control Lines & Freeboard Requirements)',
    authority: 'COCT',
  },
  flood_1_100: {
    statute: 'National Water Act (Act 36 of 1998)',
    section: 'Section 144 (Township Establishment Floodline Demarcation)',
    authority: 'DWS',
  },
  coastal_setback_25yr: {
    statute: 'City of Cape Town Coastal Management By-Law 2020',
    section: 'Section 5 (25-Year Coastal Risk Line: Wave Run-Up & Coastal Erosion)',
    gazetteNotice: 'Provincial Gazette 8339',
    authority: 'COCT',
  },
  coastal_setback_100yr: {
    statute: 'City of Cape Town Coastal Management By-Law 2020',
    section: 'Section 5 (100-Year Coastal Risk Line: Sea-Level Rise Projections)',
    gazetteNotice: 'Provincial Gazette 8339',
    authority: 'COCT',
  },
  hwm_buffer_100m: {
    statute: 'National Environmental Management: Integrated Coastal Management Act (Act 24 of 2008)',
    section: 'Section 15 (Coastal Protection Zone 100m High-Water Mark Buffer)',
    authority: 'WCG',
  },
};

/**
 * Standard statutory disclaimers & safe-harbor notices.
 * In accordance with QDR-088, false "clear", "flood-clear", or "climate-safe" claims are strictly forbidden.
 */
export const ENVIRONMENTAL_DISCLAIMERS = {
  GENERAL_STATUTORY_NOTICE:
    'STATUTORY ENVIRONMENTAL FLOOD & COASTAL HAZARD NOTICE (NWA 36 OF 1998 SECTION 144 & NEM:ICMA 24 OF 2008 SECTION 15): Mapped riverine floodlines and coastal setback risk lines represent promulgated municipal and national layers. Screening does NOT constitute a registered civil engineering floodline certificate. Site-specific hydrological analysis is required prior to building plan submission.',

  NO_MAPPED_INTERSECTION_CAVEAT:
    'No mapped 1:50/1:100 year floodline or Coastal Setback Line intersection in named City of Cape Town / WCG datasets. Mapped lines do not cover all minor watercourses, unmodeled micro-catchments, localized stormwater ponding, or extreme storm surges. This screening does not replace an on-site professional civil engineering floodline certification.',

  BUFFER_PROXIMITY_NOTICE:
    'Property boundary is located within a 100m metric buffer of a promulgated environmental hazard zone. Heightened stormwater attenuation controls and minimum floor level freeboard apply under CoCT Stormwater Policy 21142.',

  HAZARD_INTERSECTS_NOTICE:
    'Property boundary intersects a statutory environmental hazard zone. Mandatory building development restrictions and minimum finished floor elevations apply under NWA Section 144 and CoCT Coastal Management By-Law 2020.',

  NULL_ISLAND_NOTICE:
    'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Environmental hazard status could not be evaluated.',

  PARTIAL_COVERAGE_NOTICE:
    'Official 1:100-year floodline polygons are not mapped for this area yet. Promulgated floodline and coastal setback screening currently covers 7 corridors (Diep River, False Bay, Liesbeek/Black River, Atlantic Seaboard, and Table Bay). Site-specific hydrological verification is required.',
} as const;

/**
 * Service Contract for Environmental Hazard Evaluation
 */
export interface IEnvironmentalHazardService {
  /**
   * Evaluates coordinate against promulgated flood and coastal polygons.
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  evaluateCoordinate(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined
  ): EnvironmentalHazardResult;

  /**
   * Evaluates an Erf parcel boundary GeoJSON feature against hazard polygons.
   */
  evaluateParcelGeometry(
    feature: Feature<Polygon | MultiPolygon>
  ): EnvironmentalHazardResult;

  /**
   * Returns complete Environmental Hazard GeoJSON FeatureCollection for MapLibre rendering.
   */
  getHazardBoundariesGeoJson(): FeatureCollection<Polygon, HazardZoneProperties>;
}
