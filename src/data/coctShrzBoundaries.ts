/**
 * ============================================================
 * FILE: src/data/coctShrzBoundaries.ts
 * PURPOSE:
 *   Indicative spatial approximations and regulatory metadata for City of
 *   Cape Town Social Housing Restructuring Zones (SHRZs) designated under
 *   the Social Housing Act No. 16 of 2008. The polygons below are hand-drawn
 *   approximations for advisory feasibility screening only — NOT the
 *   gazetted statutory demarcations. Verify parcel eligibility against the
 *   official City of Cape Town and Western Cape Provincial Gazette notices
 *   before relying on SHRZ status.
 *
 * RESPONSIBILITIES:
 *   - Provide indicative GeoJSON Polygon boundary approximations (EPSG:4326)
 *   - Define metadata for primary Cape Town restructuring corridors separately
 *     from Urban Development Zone (UDZ) boundaries:
 *       1. Inner City, Woodstock & Salt River Restructuring Zone
 *       2. Voortrekker Road Corridor Restructuring Zone
 *       3. Southern Suburbs Transit Corridor (Claremont / Wynberg)
 *       4. Belhar / Symphony Way Restructuring Node
 *   - Expose boundaryQuality and provenanceNote metadata on every zone
 *
 * ARCHITECTURE ROLE:
 *   Static GIS dataset consumed by InclusionaryIncentiveService and
 *   InclusionaryIncentiveCalculator.
 *
 * KEY ELEMENTS:
 *   - ShrzZoneBoundary (interface)
 *   - ShrzEligibilityResult (interface)
 *   - COCT_SHRZ_BOUNDARIES (ShrzZoneBoundary[])
 *   - COCT_SHRZ_GEOJSON (FeatureCollection)
 *   - COCT_SHRZ_METADATA (regulatory reference metadata)
 *
 * DEPENDENCIES:
 *   - None (pure static GeoJSON dataset)
 *
 * DATA FLOW:
 *   Input:  None (static indicative spatial dataset)
 *   Output: Indicative SHRZ geometry approximations and provenance metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for Inclusionary Housing and SHRZ
 *     Incentive-Stacking Calculator, modeled on src/data/coctUdzBoundaries.ts.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Polygons are indicative hand-drawn approximations, NOT gazetted
 *     statutory demarcations — always surface provenanceNote in UI.
 * ============================================================
 */

export interface ShrzZoneBoundary {
  id: string;
  name: string;
  subcouncils: string[];
  description: string;
  /**
   * Data-quality flag for the bundled polygon. The shipped geometries are
   * hand-drawn approximations for advisory simulation — never gazetted
   * statutory demarcations.
   */
  boundaryQuality: 'indicative-approximate';
  /**
   * Human-readable provenance pointer naming the official sources callers
   * must verify against before relying on SHRZ overlap.
   */
  provenanceNote: string;
  geometry: {
    type: 'Polygon';
    coordinates: number[][][]; // [lng, lat][]
  };
}

export interface ShrzEligibilityResult {
  isEligible: boolean;
  zoneId: string | null;
  zoneName: string | null;
  distanceMeters: number; // 0 if inside
  nearestZoneName: string;
  boundaryQuality: 'indicative-approximate';
  provenanceNote: string;
  statutoryReference: string;
  authority: string;
}

const SHRZ_PROVENANCE_NOTE =
  'Indicative approximate Social Housing Restructuring Zone (SHRZ) boundary for advisory modeling only — hand-drawn approximation, not the gazetted demarcation. Verify parcel inclusion against the official City of Cape Town SHRZ register and Western Cape Provincial Gazette notices before relying.';

export const COCT_SHRZ_BOUNDARIES: ShrzZoneBoundary[] = [
  {
    id: 'shrz-cct-inner-city-woodstock',
    name: 'Inner City, Woodstock & Salt River Restructuring Zone',
    subcouncils: ['Subcouncil 16 (Central)'],
    description:
      'Indicative central Cape Town restructuring corridor spanning CBD edges, District Six, Woodstock, Salt River, and lower Observatory.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SHRZ_PROVENANCE_NOTE,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4110, -33.9130],
        [18.4760, -33.9220],
        [18.4810, -33.9430],
        [18.4420, -33.9410],
        [18.4140, -33.9360],
        [18.4090, -33.9230],
        [18.4110, -33.9130],
      ]],
    },
  },
  {
    id: 'shrz-cct-voortrekker-corridor',
    name: 'Voortrekker Road Corridor Restructuring Zone',
    subcouncils: ['Subcouncil 4 (Parow)', 'Subcouncil 6 (Bellville)'],
    description:
      'Indicative transit-oriented restructuring corridor from Maitland through Goodwood and Parow to Bellville CBD.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SHRZ_PROVENANCE_NOTE,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4800, -33.9190],
        [18.5450, -33.9030],
        [18.6440, -33.8920],
        [18.6480, -33.9090],
        [18.5500, -33.9190],
        [18.4770, -33.9340],
        [18.4800, -33.9190],
      ]],
    },
  },
  {
    id: 'shrz-cct-claremont-wynberg',
    name: 'Southern Suburbs Transit Corridor (Claremont / Wynberg) SHRZ',
    subcouncils: ['Subcouncil 20 (Protea)'],
    description:
      'Indicative Main Road and Southern Line rail restructuring node across Claremont, Kenilworth, and Wynberg (distinct from UDZ boundaries).',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SHRZ_PROVENANCE_NOTE,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4590, -33.9750],
        [18.4790, -33.9750],
        [18.4810, -34.0160],
        [18.4580, -34.0160],
        [18.4590, -33.9750],
      ]],
    },
  },
  {
    id: 'shrz-cct-belhar-symphony-way',
    name: 'Belhar / Symphony Way Restructuring Node',
    subcouncils: ['Subcouncil 6 (Bellville)'],
    description:
      'Indicative Metro South-East integration node around Belhar CBD, Symphony Way, and tertiary education precincts.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SHRZ_PROVENANCE_NOTE,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.6180, -33.9320],
        [18.6520, -33.9320],
        [18.6520, -33.9580],
        [18.6180, -33.9580],
        [18.6180, -33.9320],
      ]],
    },
  },
];

export const COCT_SHRZ_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: COCT_SHRZ_BOUNDARIES.map((zone) => ({
    type: 'Feature',
    id: zone.id,
    properties: {
      id: zone.id,
      name: zone.name,
      subcouncils: zone.subcouncils.join(', '),
      description: zone.description,
      boundaryQuality: zone.boundaryQuality,
      provenanceNote: zone.provenanceNote,
      statutoryReference: 'Social Housing Act No. 16 of 2008',
    },
    geometry: zone.geometry,
  })),
};

export const COCT_SHRZ_METADATA = {
  statutoryReference: 'Social Housing Act No. 16 of 2008 — Restructuring Zones',
  authority: 'City of Cape Town & Western Cape Provincial Government',
  boundaryQuality: 'indicative-approximate' as const,
  disclaimer: SHRZ_PROVENANCE_NOTE,
};
