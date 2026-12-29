/**
 * ============================================================
 * FILE: src/utils/capeTownMunicipalSearch.ts
 * PURPOSE:
 *   Provides Cape Town municipal area metadata and search helpers that turn user
 *   queries into direct property navigation, including synthesis of ErfRecords
 *   for ERF-based searches when no live cadastral record is available.
 *
 * RESPONSIBILITIES:
 *   - Define static municipal area codes with centers, bounding boxes, zoning and valuations
 *   - Parse ERF / PRTY / PARCEL / numeric property query patterns
 *   - Search municipal areas by code, suburb, region, or description
 *   - Generate a synthetic high-fidelity ErfRecord with deterministic geometry and valuation
 *
 * ARCHITECTURE ROLE:
 *   Client-side lookup and synthesis layer bridging the ERF search UI with
 *   spatial/property displays and the ErfRecord domain type.
 *
 * KEY ELEMENTS:
 *   - MunicipalAreaCode interface
 *   - CAPE_TOWN_MUNICIPAL_AREAS registry
 *   - parseErfQuery(), searchMunicipalAreas(), generateSyntheticErfRecord()
 *
 * DEPENDENCIES:
 *   - ParcelRecord type from '@/types/domain'
 *
 * DATA FLOW:
 *   Input:
 *     Search query string / erf number (+ optional area hint)
 *   Output:
 *     Parsed query parts, matching MunicipalAreaCode list, or a generated ErfRecord
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced static `@turf/buffer` and `@turf/helpers` imports
 *     with a pure-math geodesic circle polygon helper so `AppRouteShell`
 *     (`useErfSearch` -> `capeTownMunicipalSearch`) never statically pulls
 *     `vendor-turf` into initial route bundles.
 *   - 2026-11-01 (PERF-005): `point` and `buffer` imported from `@turf/helpers`
 *     and `@turf/buffer` instead of the `@turf/turf` barrel (tree-shaking).
 *   - Synthetic records are generated deterministically, never fetched.
 *   - Parcel geometry is a 35m geodesic circle polygon around the area center with tiny offsets.
 *   - Valuation is derived from the area's average land value.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of `@turf/*` imports so `AppRouteShell`
 *     stays free of `vendor-turf`.
 *   - Deterministic offsets and area selection use the erf number modulo operations.
 * ============================================================
 */
import type { ParcelRecord } from '@/types/domain';

const EARTH_RADIUS_METERS = 6371008.8;

/**
 * Builds a closed RFC 7946 right-hand-rule (counterclockwise exterior ring)
 * geodesic circle polygon in EPSG:4326 `[longitude, latitude]` order.
 */
function buildGeodesicCirclePolygon(
  lng: number,
  lat: number,
  radiusMeters: number,
  steps: number = 32,
): { type: 'Polygon'; coordinates: [number, number][][] } {
  const latRad = (lat * Math.PI) / 180;
  const lngRad = (lng * Math.PI) / 180;
  const angularDist = radiusMeters / EARTH_RADIUS_METERS;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinAng = Math.sin(angularDist);
  const cosAng = Math.cos(angularDist);

  const ring: [number, number][] = [];
  // Counterclockwise bearings (East -> North -> West -> South) satisfy RFC 7946 RHR.
  for (let i = 0; i < steps; i++) {
    const theta = (2 * Math.PI * i) / steps;
    const bearing = Math.PI / 2 - theta;
    const destLatRad = Math.asin(sinLat * cosAng + cosLat * sinAng * Math.cos(bearing));
    const destLngRad =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * sinAng * cosLat,
        cosAng - sinLat * Math.sin(destLatRad),
      );
    ring.push([(destLngRad * 180) / Math.PI, (destLatRad * 180) / Math.PI]);
  }
  ring.push([ring[0][0], ring[0][1]]);

  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

export interface MunicipalAreaCode {
  code: string;
  suburb: string;
  region: string;
  center: { lat: number; lng: number };
  zoom: number;
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  description: string;
  avgLandValueZar: number;
  primaryZoning: string;
}

export const CAPE_TOWN_MUNICIPAL_AREAS: MunicipalAreaCode[] = [
  {
    code: '8001',
    suburb: 'Cape Town City Centre (CBD)',
    region: 'City Bowl',
    center: { lat: -33.9249, lng: 18.4241 },
    zoom: 15,
    bbox: [18.4100, -33.9350, 18.4350, -33.9150],
    description: 'Central Business District, Foreshore, Zonnebloem, and Victoria & Alfred Waterfront.',
    avgLandValueZar: 14500000,
    primaryZoning: 'MU3 - Mixed Use 3 (High Density Commercial/Residential)'
  },
  {
    code: '8005',
    suburb: 'Sea Point & Camps Bay',
    region: 'Atlantic Seaboard',
    center: { lat: -33.9167, lng: 18.3889 },
    zoom: 15,
    bbox: [18.3700, -33.9600, 18.4000, -33.9000],
    description: 'Premier coastal residential belt: Sea Point, Mouille Point, Bantry Bay, Fresnaye, and Camps Bay.',
    avgLandValueZar: 22000000,
    primaryZoning: 'GR4 - General Residential 4 / SR1 Single Residential'
  },
  {
    code: '7925',
    suburb: 'Woodstock & Observatory',
    region: 'Inner City East',
    center: { lat: -33.9272, lng: 18.4468 },
    zoom: 15,
    bbox: [18.4350, -33.9400, 18.4650, -33.9200],
    description: 'Urban regeneration corridor: Woodstock, Salt River, Observatory tech and creative hub.',
    avgLandValueZar: 6800000,
    primaryZoning: 'MU2 - Mixed Use 2 / GB1 General Business'
  },
  {
    code: '7700',
    suburb: 'Rondebosch & Rosebank',
    region: 'Southern Suburbs',
    center: { lat: -33.9575, lng: 18.4716 },
    zoom: 15,
    bbox: [18.4550, -33.9700, 18.4900, -33.9450],
    description: 'Educational & medical core adjacent to University of Cape Town (UCT).',
    avgLandValueZar: 8500000,
    primaryZoning: 'SR1 - Single Residential 1 / GR2'
  },
  {
    code: '7708',
    suburb: 'Claremont & Newlands',
    region: 'Southern Suburbs Business Node',
    center: { lat: -33.9806, lng: 18.4650 },
    zoom: 15,
    bbox: [18.4450, -33.9950, 18.4850, -33.9650],
    description: 'Cavendish commercial precinct, Newlands Forest, and financial services nodes.',
    avgLandValueZar: 11200000,
    primaryZoning: 'GB5 - General Business 5 / SR1'
  },
  {
    code: '7800',
    suburb: 'Constantia & Tokai',
    region: 'Winelands Coastal Valley',
    center: { lat: -34.0264, lng: 18.4230 },
    zoom: 14,
    bbox: [18.3900, -34.0600, 18.4600, -34.0000],
    description: 'Historic wine estates, low-density luxury residential, and Tokai estate properties.',
    avgLandValueZar: 18500000,
    primaryZoning: 'SR1 - Single Residential 1 (Large Erf / Agricultural Exemption)'
  },
  {
    code: '7806',
    suburb: 'Hout Bay & Llandudno',
    region: 'Atlantic Coast South',
    center: { lat: -34.0450, lng: 18.3512 },
    zoom: 14,
    bbox: [18.3200, -34.0750, 18.3800, -34.0150],
    description: 'Coastal valley harbour, Llandudno cove, and eco-estate developments.',
    avgLandValueZar: 12800000,
    primaryZoning: 'SR1 - Single Residential 1 / OS2 Open Space'
  },
  {
    code: '7530',
    suburb: 'Bellville & Parow',
    region: 'Northern Suburbs Central',
    center: { lat: -33.9000, lng: 18.6272 },
    zoom: 14,
    bbox: [18.5900, -33.9250, 18.6600, -33.8750],
    description: 'Major metro decentralised CBD, Voortrekker Road corridor, and healthcare node.',
    avgLandValueZar: 5400000,
    primaryZoning: 'GB3 - General Business 3 / GI1 General Industrial'
  },
  {
    code: '7580',
    suburb: 'Durbanville & Tyger Valley',
    region: 'Northern Suburbs Commercial',
    center: { lat: -33.8344, lng: 18.6481 },
    zoom: 14,
    bbox: [18.6100, -33.8650, 18.6900, -33.8000],
    description: 'Tyger Waterfront, corporate head offices, and high-growth northern residential estates.',
    avgLandValueZar: 9200000,
    primaryZoning: 'GB4 - General Business 4 / SR1'
  },
  {
    code: '7441',
    suburb: 'Century City & Table View',
    region: 'West Coast Corridor',
    center: { lat: -33.8222, lng: 18.4744 },
    zoom: 14,
    bbox: [18.4500, -33.8900, 18.5200, -33.7800],
    description: 'Century City mixed-use precinct, Canal Walk, Bloubergstrand, and Table View coastal belt.',
    avgLandValueZar: 7900000,
    primaryZoning: 'MU3 - Mixed Use 3 / SR1'
  },
  {
    code: '7785',
    suburb: 'Mitchells Plain & Khayelitsha',
    region: 'Cape Flats East',
    center: { lat: -34.0483, lng: 18.6047 },
    zoom: 14,
    bbox: [18.5600, -34.0800, 18.6800, -34.0100],
    description: 'High-density urban expansion node, transport interchanges, and civic centers.',
    avgLandValueZar: 1800000,
    primaryZoning: 'SR2 - Single Residential 2 / CO1 Community'
  },
  {
    code: '7130',
    suburb: 'Somerset West & Strand',
    region: 'Helderberg Basin',
    center: { lat: -34.0833, lng: 18.8500 },
    zoom: 13,
    bbox: [18.8000, -34.1200, 18.9200, -34.0400],
    description: 'Helderberg mountain basin, Somerset Mall precinct, and False Bay beachfront.',
    avgLandValueZar: 6400000,
    primaryZoning: 'SR1 / GB2'
  }
];

/**
 * Checks if a search query string matches an Erf pattern (e.g., "Erf 1234", "ERF 5432 Sea Point", "Erf #9910").
 */
export function parseErfQuery(query: string): { erfNum: string; areaHint?: string } | null {
  const normalized = query.trim();
  const erfMatch = normalized.match(/^(?:ERF|PRTY|PARCEL)\s*#?\s*(\d+)(?:\s+(.+))?$/i);
  if (erfMatch) {
    return {
      erfNum: erfMatch[1],
      areaHint: erfMatch[2]?.trim()
    };
  }
  // Check standalone numeric string if user just typed e.g. "12345" or "99401"
  if (/^\d{4,8}$/.test(normalized)) {
    return { erfNum: normalized };
  }
  return null;
}

/**
 * Searches for matching municipal area codes (e.g., "8001", "7530", "Sea Point", "Bellville").
 */
export function searchMunicipalAreas(query: string): MunicipalAreaCode[] {
  const clean = query.trim().toLowerCase();
  if (clean.length < 2) return [];

  return CAPE_TOWN_MUNICIPAL_AREAS.filter(area => 
    area.code.includes(clean) ||
    area.suburb.toLowerCase().includes(clean) ||
    area.region.toLowerCase().includes(clean) ||
    area.description.toLowerCase().includes(clean)
  );
}

/**
 * Generates a synthetic ErfRecord for direct ERF-number navigation when no live
 * cadastral record exists. The record is a navigation affordance, not a real
 * parcel lookup — synthetic status tags and provenance fields make that explicit.
 */
export function generateSyntheticErfRecord(erfNum: string, areaHint?: string): ParcelRecord {
  // Find matching area code or default to City Bowl
  let targetArea = CAPE_TOWN_MUNICIPAL_AREAS[0];
  if (areaHint) {
    const matches = searchMunicipalAreas(areaHint);
    if (matches.length > 0) {
      targetArea = matches[0];
    }
  } else {
    // Pick area deterministically based on erf number modulo
    const index = parseInt(erfNum, 10) % CAPE_TOWN_MUNICIPAL_AREAS.length;
    targetArea = CAPE_TOWN_MUNICIPAL_AREAS[isNaN(index) ? 0 : index];
  }

  // Calculate small deterministic spatial offset around area center
  const erfInt = parseInt(erfNum, 10) || 1234;
  const latOffset = ((erfInt % 100) - 50) * 0.00015;
  const lngOffset = (((erfInt * 7) % 100) - 50) * 0.00015;

  const lat = targetArea.center.lat + latOffset;
  const lng = targetArea.center.lng + lngOffset;

  const parcelGeometry = buildGeodesicCirclePolygon(lng, lat, 35, 32);

  const areaSizeSqm = 450 + (erfInt % 1200);
  const valuationZar = Math.round((targetArea.avgLandValueZar * (0.6 + (erfInt % 100) / 100)) / 100000) * 100000;

  return {
    id: `erf-direct-${erfNum}`,
    erfNumber: erfNum,
    allotmentArea: targetArea.suburb,
    suburb: targetArea.suburb,
    address: `Erf ${erfNum}, ${targetArea.suburb}, Cape Town (${targetArea.code})`,
    center: { lat, lng },
    geometry: parcelGeometry,
    parcelFeature: {
      type: "Feature",
      geometry: parcelGeometry,
      properties: {
        OBJECTID: erfInt,
        ERF_NMBR: erfNum,
        Town_name: targetArea.suburb
      }
    },
    status: 'synthetic',
    zoning: targetArea.primaryZoning,
    lastValuation: valuationZar,
    landValue: Math.round(valuationZar * 0.45),
    improvementValue: Math.round(valuationZar * 0.55),
    pricePerSqm: Math.round(valuationZar / areaSizeSqm),
    valuationYear: '2023 GV Roll',
    valuationSource: 'City of Cape Town General Valuation 2023',
    municipality: 'City of Cape Town',
    provenance: {
      sourceId: 'synthetic-erf-registry',
      sourceName: 'Synthetic navigation placeholder',
      recordId: `ERF-${erfNum}`,
      geometryType: 'Polygon',
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'synthetic_estimated',
      displayMode: 'Vector Polygon'
    }
  };
}
