/**
 * ============================================================
 * FILE: src/services/building3dService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/services/building3dService.ts
 * PURPOSE:
 *   3D Building Massing & Statutory Zoning Envelope extrusion generator
 *   for Cape Town. Produces GeoJSON polygon feature collections with
 *   realistic heights, storeys, setbacks, floor area ratios, and dynamic
 *   thematic color mappings (valuation density, zoning class, solar suitability).
 *
 * RESPONSIBILITIES:
 *   - Generate statutory 3D building bulk envelopes for major Cape Town precincts
 *   - Derive realistic heights & storeys from CoCT Development Management Scheme (DMS)
 *   - Compute dynamic fill-extrusion colors based on active color modes
 *   - Calculate aggregate precinct metrics (GLA, units, GDV, average FAR)
 *   - Support height scaling multipliers and floor level slice filtering
 *
 * ARCHITECTURE ROLE:
 *   Core analytical service supplying GeoJSON sources to MapLibre fill-extrusion
 *   layers, ZoningBulkExtrusionHUD, and ParcelBulkDetailModal.
 *
 * KEY ELEMENTS:
 *   - generateCapeTown3dBuildings(mode, heightMultiplier, precinctFilter)
 *   - getBuildingExtrusionColor(properties, mode)
 *   - getPrecinctBulkStats(features)
 *   - ZONING_CATEGORY_COLORS record
 *
 * DEPENDENCIES:
 *   - @/types/simulation3d (ExtrusionBuildingFeature, ExtrusionBuildingProperties, ZoningExtrusionMode, ...)
 *   - @/utils/zoningLookup (getZoningDetails)
 *
 * DATA FLOW:
 *   Input:
 *     Color mode, height multiplier, optional precinct filter
 *   Output:
 *     GeoJSON FeatureCollection with 3D fill-extrusion properties and statistics
 *
 * CHANGE NOTES:
 *   - EPSG:4326 WGS84 coordinates are strictly maintained
 *   - Heights calibrated to CoCT Scheme allowances (e.g. GB7 CBD up to 140m, SR1 up to 10m)
 *
 * AI AGENT NOTES:
 *   - Fill-extrusion properties: 'fill-extrusion-height' uses properties.height,
 *     'fill-extrusion-base' uses properties.baseHeight, 'fill-extrusion-color' uses properties.color
 * ============================================================
 */

import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import type {
  ExtrusionBuildingFeature,
  ExtrusionBuildingProperties,
  ZoningExtrusionMode,
  SolarSuitabilityRating
} from '@/types/simulation3d';
import { getZoningDetails } from '@/utils/zoningLookup';

export const ZONING_CATEGORY_COLORS: Record<string, string> = {
  'Commercial': '#3b82f6',     // Electric Blue
  'Mixed Use': '#8b5cf6',       // Vivid Purple
  'Residential': '#10b981',     // Emerald Green
  'Industrial': '#64748b',      // Steel Slate
  'Community': '#ec4899',       // Rose Pink
  'Open Space': '#22c55e',      // Fynbos Green
  'Other': '#f59e0b'            // Amber
};

export const SOLAR_RATING_COLORS: Record<SolarSuitabilityRating, string> = {
  'EXCELLENT': '#eab308',       // Bright Gold
  'GOOD': '#84cc16',            // Lime Green
  'MODERATE': '#06b6d4',        // Cyan
  'POOR': '#64748b'             // Neutral Slate
};

/**
 * Computes color hex for a building according to active color mode
 */
export function getBuildingExtrusionColor(
  props: ExtrusionBuildingProperties,
  mode: ZoningExtrusionMode
): string {
  if (mode === 'zoning_class') {
    if (props.zoningCode.startsWith('GB') || props.zoningCode.startsWith('LB')) return ZONING_CATEGORY_COLORS.Commercial;
    if (props.zoningCode.startsWith('MU')) return ZONING_CATEGORY_COLORS['Mixed Use'];
    if (props.zoningCode.startsWith('GR') || props.zoningCode.startsWith('SR')) return ZONING_CATEGORY_COLORS.Residential;
    if (props.zoningCode.startsWith('GI')) return ZONING_CATEGORY_COLORS.Industrial;
    if (props.zoningCode.startsWith('CO')) return ZONING_CATEGORY_COLORS.Community;
    if (props.zoningCode.startsWith('OS')) return ZONING_CATEGORY_COLORS['Open Space'];
    return ZONING_CATEGORY_COLORS[props.category] || '#3b82f6';
  }

  if (mode === 'solar_suitability') {
    return SOLAR_RATING_COLORS[props.solarRating] || '#06b6d4';
  }

  // mode === 'valuation_density' (ZAR / m² GLA)
  const density = props.valuationDensityZarPerM2;
  if (density >= 65000) return '#f43f5e'; // Ultra Prime (Rose/Crimson)
  if (density >= 45000) return '#a855f7'; // Premium High (Purple)
  if (density >= 32000) return '#3b82f6'; // Upper Mid (Blue)
  if (density >= 22000) return '#06b6d4'; // Standard (Cyan)
  return '#10b981';                      // Accessible / Value (Emerald)
}

/**
 * Creates a rectangle polygon in GeoJSON format from center coordinate and width/height in meters
 */
function createFootprintPolygon(
  centerLng: number,
  centerLat: number,
  widthMeters: number,
  heightMeters: number
): Polygon {
  // Approximate conversions in Cape Town (-34° S):
  // 1 deg Lat ~ 111,000m
  // 1 deg Lng ~ 111,000 * cos(-34°) ~ 92,000m
  const halfLat = (heightMeters / 2) / 111000;
  const halfLng = (widthMeters / 2) / 92000;

  const minLng = Number((centerLng - halfLng).toFixed(6));
  const maxLng = Number((centerLng + halfLng).toFixed(6));
  const minLat = Number((centerLat - halfLat).toFixed(6));
  const maxLat = Number((centerLat + halfLat).toFixed(6));

  return {
    type: 'Polygon',
    coordinates: [[
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat]
    ]]
  };
}

interface RawBuildingSeed {
  erf: string;
  suburb: string;
  address: string;
  center: [number, number]; // [lng, lat]
  dim: [number, number];    // [widthM, heightM]
  zoning: string;
  actualHeight: number;
  valuationZar: number;
  solarRating: SolarSuitabilityRating;
  solarKwhM2: number;
  winterSunHours: number;
}

const SEED_BUILDINGS: RawBuildingSeed[] = [
  // Cape Town CBD High-Rise Core (GB7 / MU2)
  { erf: "ERF-1001-CBD", suburb: "Cape Town CBD", address: "1 Thibault Square, Hans Strijdom Ave", center: [18.4225, -33.9182], dim: [48, 42], zoning: "GB7", actualHeight: 126, valuationZar: 420000000, solarRating: "GOOD", solarKwhM2: 1780, winterSunHours: 3.5 },
  { erf: "ERF-1002-CBD", suburb: "Cape Town CBD", address: "140 St Georges Mall", center: [18.4215, -33.9215], dim: [40, 36], zoning: "GB7", actualHeight: 98, valuationZar: 310000000, solarRating: "EXCELLENT", solarKwhM2: 1920, winterSunHours: 4.2 },
  { erf: "ERF-1003-CBD", suburb: "Cape Town CBD", address: "22 Bree Street, Financial Spine", center: [18.4202, -33.9198], dim: [44, 38], zoning: "GB7", actualHeight: 112, valuationZar: 380000000, solarRating: "EXCELLENT", solarKwhM2: 1890, winterSunHours: 4.0 },
  { erf: "ERF-1004-CBD", suburb: "Cape Town CBD", address: "85 Loop Street, Mixed Node", center: [18.4190, -33.9220], dim: [36, 32], zoning: "MU2", actualHeight: 64, valuationZar: 195000000, solarRating: "GOOD", solarKwhM2: 1750, winterSunHours: 3.2 },
  { erf: "ERF-1005-CBD", suburb: "Cape Town CBD", address: "55 Strand Street", center: [18.4230, -33.9205], dim: [42, 35], zoning: "GB3", actualHeight: 78, valuationZar: 245000000, solarRating: "EXCELLENT", solarKwhM2: 1840, winterSunHours: 3.8 },
  { erf: "ERF-1006-CBD", suburb: "Cape Town CBD", address: "110 Adderley Street", center: [18.4245, -33.9228], dim: [38, 40], zoning: "GB7", actualHeight: 88, valuationZar: 290000000, solarRating: "GOOD", solarKwhM2: 1720, winterSunHours: 3.4 },
  { erf: "ERF-1007-CBD", suburb: "Cape Town CBD", address: "40 Heerengracht, Foreshore Tower", center: [18.4265, -33.9175], dim: [52, 44], zoning: "GB7", actualHeight: 138, valuationZar: 540000000, solarRating: "EXCELLENT", solarKwhM2: 1960, winterSunHours: 4.6 },
  { erf: "ERF-1008-CBD", suburb: "Cape Town CBD", address: "18 Buitengracht Street", center: [18.4178, -33.9210], dim: [38, 30], zoning: "MU2", actualHeight: 52, valuationZar: 160000000, solarRating: "GOOD", solarKwhM2: 1710, winterSunHours: 3.0 },

  // V&A Waterfront / Silo Precinct
  { erf: "ERF-2001-VAW", suburb: "V&A Waterfront", address: "Silo 1, Silo District", center: [18.4228, -33.9065], dim: [46, 40], zoning: "GB3", actualHeight: 58, valuationZar: 360000000, solarRating: "EXCELLENT", solarKwhM2: 1980, winterSunHours: 5.1 },
  { erf: "ERF-2002-VAW", suburb: "V&A Waterfront", address: "Silo 2 Residential", center: [18.4235, -33.9072], dim: [38, 34], zoning: "MU1", actualHeight: 46, valuationZar: 280000000, solarRating: "EXCELLENT", solarKwhM2: 1940, winterSunHours: 4.8 },
  { erf: "ERF-2003-VAW", suburb: "V&A Waterfront", address: "The Watershed & Workshop 17", center: [18.4205, -33.9050], dim: [55, 30], zoning: "GB1", actualHeight: 24, valuationZar: 180000000, solarRating: "EXCELLENT", solarKwhM2: 1950, winterSunHours: 5.0 },
  { erf: "ERF-2004-VAW", suburb: "V&A Waterfront", address: "Victoria Wharf Mall Expansion", center: [18.4185, -33.9040], dim: [60, 50], zoning: "GB3", actualHeight: 32, valuationZar: 490000000, solarRating: "EXCELLENT", solarKwhM2: 1990, winterSunHours: 5.2 },
  { erf: "ERF-2005-VAW", suburb: "V&A Waterfront", address: "Clock Tower Plaza", center: [18.4248, -33.9085], dim: [36, 32], zoning: "GB1", actualHeight: 28, valuationZar: 140000000, solarRating: "GOOD", solarKwhM2: 1810, winterSunHours: 4.1 },

  // Green Point & Sea Point Atlantic Corridor
  { erf: "ERF-3001-GP", suburb: "Green Point", address: "105 Somerset Road", center: [18.4110, -33.9095], dim: [34, 28], zoning: "MU1", actualHeight: 38, valuationZar: 125000000, solarRating: "EXCELLENT", solarKwhM2: 1910, winterSunHours: 4.4 },
  { erf: "ERF-3002-GP", suburb: "Green Point", address: "44 Main Road, Urban Park Edge", center: [18.4085, -33.9080], dim: [32, 26], zoning: "GR4", actualHeight: 34, valuationZar: 110000000, solarRating: "GOOD", solarKwhM2: 1820, winterSunHours: 3.9 },
  { erf: "ERF-3003-SP", suburb: "Sea Point", address: "208 Regent Road", center: [18.3860, -33.9210], dim: [36, 30], zoning: "GB1", actualHeight: 42, valuationZar: 145000000, solarRating: "EXCELLENT", solarKwhM2: 1930, winterSunHours: 4.6 },
  { erf: "ERF-3004-SP", suburb: "Sea Point", address: "312 Beach Road Promontory", center: [18.3840, -33.9180], dim: [40, 32], zoning: "GR4", actualHeight: 48, valuationZar: 210000000, solarRating: "EXCELLENT", solarKwhM2: 2010, winterSunHours: 5.3 },
  { erf: "ERF-3005-SP", suburb: "Sea Point", address: "88 Kloof Road Terraces", center: [18.3905, -33.9240], dim: [28, 24], zoning: "GR2", actualHeight: 22, valuationZar: 85000000, solarRating: "MODERATE", solarKwhM2: 1650, winterSunHours: 2.8 },

  // Camps Bay & Atlantic Seaboard Luxury Density
  { erf: "ERF-4001-CB", suburb: "Camps Bay", address: "14 Victoria Road Strip", center: [18.3780, -33.9520], dim: [30, 24], zoning: "LB1", actualHeight: 14, valuationZar: 68000000, solarRating: "EXCELLENT", solarKwhM2: 2040, winterSunHours: 5.4 },
  { erf: "ERF-4002-CB", suburb: "Camps Bay", address: "55 Geneva Drive Villa", center: [18.3810, -33.9505], dim: [26, 22], zoning: "SR1", actualHeight: 11, valuationZar: 48000000, solarRating: "EXCELLENT", solarKwhM2: 2020, winterSunHours: 5.1 },
  { erf: "ERF-4003-CB", suburb: "Camps Bay", address: "102 Camps Bay Drive", center: [18.3845, -33.9535], dim: [28, 20], zoning: "SR1", actualHeight: 10, valuationZar: 42000000, solarRating: "GOOD", solarKwhM2: 1880, winterSunHours: 4.2 },

  // Claremont Hub & Southern Suburbs Growth Node
  { erf: "ERF-5001-CLM", suburb: "Claremont", address: "Cavendish Square Office Tower", center: [18.4645, -33.9805], dim: [48, 42], zoning: "GB3", actualHeight: 68, valuationZar: 290000000, solarRating: "EXCELLENT", solarKwhM2: 1910, winterSunHours: 4.5 },
  { erf: "ERF-5002-CLM", suburb: "Claremont", address: "20 Main Road Claremont Spine", center: [18.4630, -33.9820], dim: [40, 36], zoning: "MU2", actualHeight: 54, valuationZar: 215000000, solarRating: "GOOD", solarKwhM2: 1830, winterSunHours: 3.9 },
  { erf: "ERF-5003-CLM", suburb: "Claremont", address: "MontClare Place", center: [18.4655, -33.9835], dim: [42, 38], zoning: "GR4", actualHeight: 46, valuationZar: 185000000, solarRating: "EXCELLENT", solarKwhM2: 1890, winterSunHours: 4.2 },
  { erf: "ERF-5004-CLM", suburb: "Claremont", address: "Kildare Road Medical Centre", center: [18.4620, -33.9790], dim: [34, 30], zoning: "LB1", actualHeight: 26, valuationZar: 95000000, solarRating: "GOOD", solarKwhM2: 1790, winterSunHours: 3.7 },

  // Century City Smart City & Grand Canal
  { erf: "ERF-6001-CC", suburb: "Century City", address: "Bridge Park East & West", center: [18.5080, -33.8920], dim: [50, 44], zoning: "GB3", actualHeight: 62, valuationZar: 340000000, solarRating: "EXCELLENT", solarKwhM2: 1990, winterSunHours: 5.3 },
  { erf: "ERF-6002-CC", suburb: "Century City", address: "Canal Walk Office Towers", center: [18.5120, -33.8905], dim: [54, 46], zoning: "GB3", actualHeight: 74, valuationZar: 420000000, solarRating: "EXCELLENT", solarKwhM2: 2010, winterSunHours: 5.4 },
  { erf: "ERF-6003-CC", suburb: "Century City", address: "Matrix Mixed-Use Hub", center: [18.5095, -33.8940], dim: [44, 36], zoning: "MU2", actualHeight: 48, valuationZar: 230000000, solarRating: "EXCELLENT", solarKwhM2: 1960, winterSunHours: 5.0 },
  { erf: "ERF-6004-CC", suburb: "Century City", address: "Manhattan Suites Residential", center: [18.5140, -33.8930], dim: [38, 32], zoning: "GR4", actualHeight: 52, valuationZar: 195000000, solarRating: "EXCELLENT", solarKwhM2: 1940, winterSunHours: 4.9 },

  // Bellville Metro & Northern Corridor
  { erf: "ERF-7001-BV", suburb: "Bellville", address: "Voortrekker Road Transit Plaza", center: [18.6305, -33.8980], dim: [42, 38], zoning: "GB3", actualHeight: 48, valuationZar: 165000000, solarRating: "EXCELLENT", solarKwhM2: 1970, winterSunHours: 5.2 },
  { erf: "ERF-7002-BV", suburb: "Bellville", address: "Middel Street Business Node", center: [18.6320, -33.8995], dim: [36, 32], zoning: "MU1", actualHeight: 36, valuationZar: 115000000, solarRating: "GOOD", solarKwhM2: 1850, winterSunHours: 4.4 },
  { erf: "ERF-7003-BV", suburb: "Bellville", address: "Sacks Circle Logistics Park", center: [18.6450, -33.9100], dim: [60, 48], zoning: "GI1", actualHeight: 22, valuationZar: 135000000, solarRating: "EXCELLENT", solarKwhM2: 2020, winterSunHours: 5.5 }
];

/**
 * Generates the full 3D building bulk FeatureCollection for CapeWise 3D Map
 */
export function generateCapeTown3dBuildings(
  mode: ZoningExtrusionMode = 'valuation_density',
  heightMultiplier = 1.0,
  precinctFilter?: string
): FeatureCollection<Polygon | MultiPolygon, ExtrusionBuildingProperties> {
  const multiplier = Math.max(0.5, Math.min(3.0, heightMultiplier));

  const filteredSeeds = precinctFilter && precinctFilter !== 'ALL'
    ? SEED_BUILDINGS.filter(b => b.suburb.toLowerCase().includes(precinctFilter.toLowerCase()))
    : SEED_BUILDINGS;

  const features: ExtrusionBuildingFeature[] = filteredSeeds.map(seed => {
    const zoningDetails = getZoningDetails(seed.zoning);
    const footprintAreaSqm = Math.round(seed.dim[0] * seed.dim[1]);
    const far = parseFloat(zoningDetails.far) || 1.5;
    const permissibleGlaSqm = Math.round(footprintAreaSqm * far);
    const storeys = Math.max(1, Math.round(seed.actualHeight / 3.4));
    const finalHeight = Number((seed.actualHeight * multiplier).toFixed(1));
    const valuationDensityZarPerM2 = Math.round(seed.valuationZar / Math.max(1, permissibleGlaSqm));

    const props: ExtrusionBuildingProperties = {
      id: seed.erf,
      erfNumber: seed.erf,
      suburb: seed.suburb,
      address: seed.address,
      zoningCode: zoningDetails.code,
      zoningName: zoningDetails.name,
      category: zoningDetails.category,
      height: finalHeight,
      baseHeight: 0,
      storeys,
      footprintAreaSqm,
      permissibleGlaSqm,
      far,
      maxCoveragePercent: 75,
      valuationZar: seed.valuationZar,
      valuationDensityZarPerM2,
      color: '', // populated below
      solarRating: seed.solarRating,
      solarPotentialKwhM2: seed.solarKwhM2,
      winterSolsticeSunHours: seed.winterSunHours,
      isWinterSolsticeCompliant: seed.winterSunHours >= 2.0,
      setbacks: zoningDetails.setbacks,
      primaryUses: zoningDetails.primaryUses,
      consentUses: zoningDetails.consentUses
    };

    props.color = getBuildingExtrusionColor(props, mode);

    return {
      type: 'Feature',
      geometry: createFootprintPolygon(seed.center[0], seed.center[1], seed.dim[0], seed.dim[1]),
      properties: props
    };
  });

  return {
    type: 'FeatureCollection',
    features
  };
}

/**
 * Calculates aggregate statutory bulk statistics across 3D buildings
 */
export function getPrecinctBulkStats(features: ExtrusionBuildingFeature[]): {
  totalBuildings: number;
  totalGlaSqm: number;
  totalValuationZar: number;
  avgFar: number;
  totalStoreys: number;
  avgHeightMeters: number;
  solarCompliantCount: number;
} {
  if (!features || features.length === 0) {
    return {
      totalBuildings: 0,
      totalGlaSqm: 0,
      totalValuationZar: 0,
      avgFar: 0,
      totalStoreys: 0,
      avgHeightMeters: 0,
      solarCompliantCount: 0
    };
  }

  let totalGla = 0;
  let totalValuation = 0;
  let sumFar = 0;
  let totalStoreys = 0;
  let sumHeight = 0;
  let compliantCount = 0;

  for (const f of features) {
    const p = f.properties;
    totalGla += p.permissibleGlaSqm;
    totalValuation += p.valuationZar;
    sumFar += p.far;
    totalStoreys += p.storeys;
    sumHeight += p.height;
    if (p.isWinterSolsticeCompliant) compliantCount++;
  }

  return {
    totalBuildings: features.length,
    totalGlaSqm: totalGla,
    totalValuationZar: totalValuation,
    avgFar: Number((sumFar / features.length).toFixed(2)),
    totalStoreys,
    avgHeightMeters: Math.round(sumHeight / features.length),
    solarCompliantCount: compliantCount
  };
}
