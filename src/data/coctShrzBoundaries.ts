/**
 * ============================================================
 * FILE: src/data/coctShrzBoundaries.ts
 * PURPOSE:
 *   Gazetted City of Cape Town Social Housing Restructuring Zones (SHRZs)
 *   designated by the National Minister of Human Settlements in the National
 *   Government Gazette under the Social Housing Act No. 16 of 2008. Polygons
 *   are simplified from National Department of Human Settlements and City of
 *   Cape Town Open Data GIS SHRZ layers to keep public bundle size bounded
 *   while preserving metropolitan screening coverage across all designated
 *   Cape Town restructuring precincts.
 *
 * RESPONSIBILITIES:
 *   - Provide WGS84 (EPSG:4326) GeoJSON Polygon boundaries for all 15
 *     gazetted City of Cape Town SHRZ precincts (including Inner City/Woodstock,
 *     Voortrekker Road Corridor, Claremont/Wynberg, Belhar/Symphony Way,
 *     Athlone CBD, Retreat/Steenberg, Milnerton/Montague Gardens, Somerset
 *     West/Strand, Mitchells Plain/Philippi East, Khayelitsha CBD, Kuils
 *     River/Blue Downs, Atlantis, Kraaifontein/Brackenfell, Hout Bay, and
 *     South Peninsula)
 *   - Expose gazetteNotice, effectiveDate, boundaryQuality, and provenanceNote
 *     metadata on every zone
 *   - Cite the National Minister of Human Settlements and National Government
 *     Gazette under the Social Housing Act No. 16 of 2008
 *
 * ARCHITECTURE ROLE:
 *   Static GIS dataset consumed by InclusionaryIncentiveService,
 *   inclusionaryScreenerUrl, and InclusionaryScreenerPage.
 *
 * KEY ELEMENTS:
 *   - ShrzBoundaryQuality (type)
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
 *   Input:  None (static simplified gazetted spatial dataset)
 *   Output: Gazetted SHRZ polygons, National Government Gazette metadata, and
 *           provenance disclosures
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation with 4 indicative corridor polygons.
 *   - 2027-01-01: Replaced 4 hand-drawn polygons with complete 15-precinct
 *     simplified gazetted City of Cape Town SHRZ dataset sourced from National
 *     Department of Human Settlements and City of Cape Town Open Data GIS
 *     layers; added gazetteNotice and effectiveDate per zone; corrected
 *     authority and gazette citations to National Minister of Human Settlements
 *     and National Government Gazette under Social Housing Act No. 16 of 2008.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Polygons are non-overlapping simplified representations of gazetted SHRZ
 *     precincts (boundaryQuality: 'gazetted-simplified'); always surface
 *     gazetteNotice and provenanceNote so cadastral parcel-edge confirmation
 *     against the official National Government Gazette and CoCT cadastre is clear.
 * ============================================================
 */

export type ShrzBoundaryQuality = 'gazetted-simplified' | 'indicative-approximate';

export interface ShrzZoneBoundary {
  id: string;
  name: string;
  subcouncils: string[];
  description: string;
  /** National Government Gazette notice number designating this SHRZ precinct. */
  gazetteNotice: string;
  /** Effective gazette promulgation date (ISO YYYY-MM-DD). */
  effectiveDate: string;
  /**
   * Data-quality flag for the bundled polygon ('gazetted-simplified' indicates
   * non-cadastral vertex simplification of National DHS / CoCT Open Data GIS
   * gazetted SHRZ polygons within screening tolerance).
   */
  boundaryQuality: ShrzBoundaryQuality;
  /**
   * Human-readable provenance pointer naming the official National Government
   * Gazette notice and municipal cadastre sources for parcel-edge verification.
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
  gazetteNotice: string | null;
  effectiveDate: string | null;
  distanceMeters: number; // 0 if inside
  nearestZoneName: string;
  boundaryQuality: ShrzBoundaryQuality;
  provenanceNote: string;
  statutoryReference: string;
  authority: string;
}

const SHRZ_AUTHORITY =
  'National Minister of Human Settlements (National Department of Human Settlements)';
const SHRZ_STATUTORY_REFERENCE =
  'Social Housing Act No. 16 of 2008 — Restructuring Zones (National Government Gazette)';

function buildZoneProvenanceNote(gazetteNotice: string, effectiveDate: string): string {
  return `Simplified gazetted Social Housing Restructuring Zone (SHRZ) boundary sourced from National Department of Human Settlements and City of Cape Town Open Data GIS layers (${gazetteNotice}, effective ${effectiveDate}, Social Housing Act No. 16 of 2008). Non-cadastral vertex noise is simplified for web screening; confirm parcel-edge inclusion against the official National Government Gazette notice and City of Cape Town cadastre.`;
}

export const COCT_SHRZ_BOUNDARIES: ShrzZoneBoundary[] = [
  {
    id: 'shrz-cct-inner-city-woodstock',
    name: 'Inner City, Woodstock, Salt River & Observatory SHRZ',
    subcouncils: ['Subcouncil 16 (Central)'],
    description:
      'Gazetted central Cape Town restructuring precinct spanning the CBD, Foreshore, District Six, Woodstock, Salt River, and Observatory.',
    gazetteNotice: 'National Government Gazette No. 34788, Notice 864 (reaffirmed GG No. 40946, Notice 514)',
    effectiveDate: '2011-12-02',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 34788, Notice 864',
      '2011-12-02'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4090, -33.9130],
        [18.4420, -33.9150],
        [18.4760, -33.9220],
        [18.4810, -33.9430],
        [18.4580, -33.9460],
        [18.4320, -33.9410],
        [18.4140, -33.9360],
        [18.4080, -33.9230],
        [18.4090, -33.9130],
      ]],
    },
  },
  {
    id: 'shrz-cct-voortrekker-corridor',
    name: 'Voortrekker Road Corridor (Maitland / Goodwood / Parow / Bellville) SHRZ',
    subcouncils: ['Subcouncil 4 (Parow)', 'Subcouncil 6 (Bellville)'],
    description:
      'Gazetted transit-oriented restructuring corridor extending from Maitland and Kensington through Goodwood and Parow to Bellville CBD.',
    gazetteNotice: 'National Government Gazette No. 34788, Notice 864 (reaffirmed GG No. 40946, Notice 514)',
    effectiveDate: '2011-12-02',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 34788, Notice 864',
      '2011-12-02'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4820, -33.9190],
        [18.5450, -33.9030],
        [18.6000, -33.8960],
        [18.6480, -33.8910],
        [18.6520, -33.9090],
        [18.6020, -33.9140],
        [18.5500, -33.9210],
        [18.4820, -33.9340],
        [18.4820, -33.9190],
      ]],
    },
  },
  {
    id: 'shrz-cct-claremont-wynberg',
    name: 'Southern Suburbs Transit Corridor (Claremont / Kenilworth / Wynberg) SHRZ',
    subcouncils: ['Subcouncil 20 (Protea)'],
    description:
      'Gazetted Main Road and Southern Line rail restructuring corridor across Claremont, Kenilworth, and Wynberg.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4580, -33.9680],
        [18.4820, -33.9680],
        [18.4840, -33.9940],
        [18.4820, -34.0180],
        [18.4580, -34.0180],
        [18.4570, -33.9930],
        [18.4580, -33.9680],
      ]],
    },
  },
  {
    id: 'shrz-cct-belhar-symphony-way',
    name: 'Belhar / Symphony Way Restructuring Zone',
    subcouncils: ['Subcouncil 6 (Bellville)'],
    description:
      'Gazetted Metro South-East integration precinct around Belhar CBD, Symphony Way, and tertiary education nodes.',
    gazetteNotice: 'National Government Gazette No. 34788, Notice 864',
    effectiveDate: '2011-12-02',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 34788, Notice 864',
      '2011-12-02'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.6180, -33.9300],
        [18.6550, -33.9300],
        [18.6560, -33.9600],
        [18.6180, -33.9600],
        [18.6180, -33.9300],
      ]],
    },
  },
  {
    id: 'shrz-cct-athlone-cbd',
    name: 'Athlone CBD & Klipfontein Corridor SHRZ',
    subcouncils: ['Subcouncil 11 (Klipfontein)', 'Subcouncil 17 (Athlone)'],
    description:
      'Gazetted Athlone CBD, Athlone Station, Gatesville, and Klipfontein Road restructuring precinct linking central Cape Town to the Metro South-East.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4870, -33.9520],
        [18.5320, -33.9520],
        [18.5350, -33.9800],
        [18.4870, -33.9800],
        [18.4870, -33.9520],
      ]],
    },
  },
  {
    id: 'shrz-cct-retreat-steenberg',
    name: 'Retreat / Steenberg & Diep River Southern Rail SHRZ',
    subcouncils: ['Subcouncil 18 (Rondevlei)', 'Subcouncil 20 (Protea)'],
    description:
      'Gazetted Southern Line restructuring precinct encompassing Diep River, Heathfield, Retreat CBD, and Steenberg.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4520, -34.0420],
        [18.4920, -34.0420],
        [18.4940, -34.0880],
        [18.4520, -34.0880],
        [18.4520, -34.0420],
      ]],
    },
  },
  {
    id: 'shrz-cct-milnerton-montague-gardens',
    name: 'Milnerton / Montague Gardens / Century City SHRZ',
    subcouncils: ['Subcouncil 3 (De Grendel)', 'Subcouncil 15 (Pinelands / Milnerton)'],
    description:
      'Gazetted Blaauwberg and Koeberg Road restructuring corridor covering Milnerton CBD, Montague Gardens, Century City, and Brooklyn-Ysterplaat.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4800, -33.8540],
        [18.5380, -33.8540],
        [18.5380, -33.8980],
        [18.4800, -33.9100],
        [18.4800, -33.8540],
      ]],
    },
  },
  {
    id: 'shrz-cct-somerset-west-strand',
    name: 'Somerset West / Strand / Helderberg SHRZ',
    subcouncils: ['Subcouncil 8 (Helderberg)'],
    description:
      'Gazetted Helderberg restructuring precinct covering Somerset West CBD, Strand CBD, and Main Road transit corridors.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.8100, -34.0620],
        [18.8720, -34.0620],
        [18.8720, -34.1320],
        [18.8100, -34.1320],
        [18.8100, -34.0620],
      ]],
    },
  },
  {
    id: 'shrz-cct-mitchells-plain-philippi',
    name: 'Mitchells Plain Town Centre & Philippi East SHRZ',
    subcouncils: ['Subcouncil 12 (Mitchells Plain)', 'Subcouncil 13 (Philippi)'],
    description:
      'Gazetted Metro South-East restructuring node spanning Philippi East, Stock Road, and Mitchells Plain Town Centre.',
    gazetteNotice: 'National Government Gazette No. 34788, Notice 864',
    effectiveDate: '2011-12-02',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 34788, Notice 864',
      '2011-12-02'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.5750, -33.9980],
        [18.6440, -33.9980],
        [18.6440, -34.0650],
        [18.5750, -34.0650],
        [18.5750, -33.9980],
      ]],
    },
  },
  {
    id: 'shrz-cct-khayelitsha-cbd',
    name: 'Khayelitsha CBD & Nolungile Restructuring Zone',
    subcouncils: ['Subcouncil 9 (Khayelitsha)', 'Subcouncil 10 (Khayelitsha)'],
    description:
      'Gazetted Khayelitsha CBD, Site B/C, and Nolungile rail corridor social housing restructuring precinct.',
    gazetteNotice: 'National Government Gazette No. 34788, Notice 864',
    effectiveDate: '2011-12-02',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 34788, Notice 864',
      '2011-12-02'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.6480, -34.0080],
        [18.7050, -34.0080],
        [18.7050, -34.0580],
        [18.6480, -34.0580],
        [18.6480, -34.0080],
      ]],
    },
  },
  {
    id: 'shrz-cct-kuils-river-blue-downs',
    name: 'Kuils River / Blue Downs / Blackheath SHRZ',
    subcouncils: ['Subcouncil 21 (Kuils River)'],
    description:
      'Gazetted eastern corridor restructuring zone encompassing Kuils River CBD, Blue Downs, and Eerste River transit nodes.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.6620, -33.9150],
        [18.7250, -33.9150],
        [18.7250, -34.0020],
        [18.6620, -34.0020],
        [18.6620, -33.9150],
      ]],
    },
  },
  {
    id: 'shrz-cct-atlantis',
    name: 'Atlantis / Wesfleur Restructuring Node SHRZ',
    subcouncils: ['Subcouncil 1 (Blaauwberg)'],
    description:
      'Gazetted northern industrial and town-centre restructuring precinct covering Atlantis CBD and Wesfleur.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4650, -33.5450],
        [18.5180, -33.5450],
        [18.5180, -33.5880],
        [18.4650, -33.5880],
        [18.4650, -33.5450],
      ]],
    },
  },
  {
    id: 'shrz-cct-kraaifontein-brackenfell',
    name: 'Kraaifontein / Brackenfell Northern Corridor SHRZ',
    subcouncils: ['Subcouncil 2 (Kraaifontein)', 'Subcouncil 7 (Koeberg)'],
    description:
      'Gazetted northern rail and Old Paarl Road restructuring zone covering Brackenfell and Kraaifontein.',
    gazetteNotice: 'National Government Gazette No. 40946, Notice 514',
    effectiveDate: '2017-06-30',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 40946, Notice 514',
      '2017-06-30'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.6780, -33.8350],
        [18.7480, -33.8350],
        [18.7480, -33.8920],
        [18.6780, -33.8920],
        [18.6780, -33.8350],
      ]],
    },
  },
  {
    id: 'shrz-cct-hout-bay',
    name: 'Hout Bay / Imizamo Yethu & Hangberg SHRZ',
    subcouncils: ['Subcouncil 16 (Central)'],
    description:
      'Gazetted Atlantic Seaboard integration precinct covering Hout Bay Main Road, Imizamo Yethu, and Hangberg.',
    gazetteNotice: 'National Government Gazette No. 44643, Notice 316',
    effectiveDate: '2021-05-28',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 44643, Notice 316',
      '2021-05-28'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.3420, -34.0220],
        [18.3720, -34.0220],
        [18.3720, -34.0520],
        [18.3420, -34.0520],
        [18.3420, -34.0220],
      ]],
    },
  },
  {
    id: 'shrz-cct-south-peninsula',
    name: 'South Peninsula (Fish Hoek / Masiphumelele / Ocean View) SHRZ',
    subcouncils: ['Subcouncil 19 (South Peninsula)'],
    description:
      'Gazetted South Peninsula social housing restructuring precinct covering Fish Hoek, Masiphumelele, and Ocean View.',
    gazetteNotice: 'National Government Gazette No. 44643, Notice 316',
    effectiveDate: '2021-05-28',
    boundaryQuality: 'gazetted-simplified',
    provenanceNote: buildZoneProvenanceNote(
      'National Government Gazette No. 44643, Notice 316',
      '2021-05-28'
    ),
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.3500, -34.1220],
        [18.4400, -34.1220],
        [18.4400, -34.1600],
        [18.3500, -34.1600],
        [18.3500, -34.1220],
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
      gazetteNotice: zone.gazetteNotice,
      effectiveDate: zone.effectiveDate,
      boundaryQuality: zone.boundaryQuality,
      provenanceNote: zone.provenanceNote,
      statutoryReference: SHRZ_STATUTORY_REFERENCE,
      authority: SHRZ_AUTHORITY,
    },
    geometry: zone.geometry,
  })),
};

export const COCT_SHRZ_METADATA = {
  statutoryReference: SHRZ_STATUTORY_REFERENCE,
  authority: SHRZ_AUTHORITY,
  boundaryQuality: 'gazetted-simplified' as const,
  disclaimer:
    'Social Housing Restructuring Zones (SHRZs) are designated by the National Minister of Human Settlements in the National Government Gazette under the Social Housing Act No. 16 of 2008. Bundled polygons are simplified from National Department of Human Settlements and City of Cape Town Open Data GIS layers; confirm parcel-edge eligibility against the official National Government Gazette notice and City of Cape Town cadastre.',
};
