/**
 * ============================================================
 * FILE: src/data/capeTownAviationCatalog.ts
 * PURPOSE:
 *   Versioned, deterministic Cape Town civil aviation geometry catalog
 *   in EPSG:4326 [longitude, latitude] coordinates covering Cape Town
 *   International (FACT), AFB Ysterplaat (FAYP), Fisantekraal (FAWN),
 *   Stellenbosch (FASH), registered hospital and commercial helipads,
 *   and SACAA Part 101 RPAS restricted zones.
 *
 * RESPONSIBILITIES:
 *   - Define pinned catalog version metadata and modeled Cape Town coverage bounds
 *   - Store runway thresholds, aerodrome reference points, and ICAO Annex 14 /
 *     SACAA Part 139 Obstacle Limitation Surface (OLS) parameters in meters AMSL
 *   - Store registered hospital and commercial helipad FATO coordinates, AMSL
 *     elevations, obstacle cone dimensions, and RPAS buffers
 *   - Store SACAA Part 101 restricted RPAS zones (national parks, key points)
 *   - Generate deterministic EPSG:4326 GeoJSON FeatureCollections for 2D map
 *     layers (`aviation_ols_surfaces` and `rpas_restriction_zones`)
 *
 * ARCHITECTURE ROLE:
 *   Static spatial data module consumed by `AviationAirspaceScreeningService`,
 *   `mapLayerRegistry.ts`, `MapPage.tsx`, and `aviationAirspaceRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_AVIATION_CATALOG_VERSION, CAPE_TOWN_AVIATION_CATALOG_METADATA
 *   - CAPE_TOWN_AVIATION_COVERAGE_BBOX
 *   - CAPE_TOWN_AERODROMES, CAPE_TOWN_HELIPADS, CAPE_TOWN_RPAS_RESTRICTED_ZONES
 *   - buildAviationOlsGeoJson(), buildRpasRestrictionGeoJson()
 *   - AVIATION_OLS_SURFACES_GEOJSON, RPAS_RESTRICTION_ZONES_GEOJSON
 *
 * DEPENDENCIES:
 *   - @turf/circle, @turf/destination, @turf/helpers (individual Turf packages)
 *   - ../utils/coordinateGuards (Wgs84Bbox)
 *
 * DATA FLOW:
 *   Input:
 *     Static aerodrome, runway, helipad, and RPAS zone definitions in EPSG:4326
 *   Output:
 *     Typed catalog records and EPSG:4326 GeoJSON FeatureCollections for screening
 *     and 2D MapLibre overlays
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created initial versioned catalog (`SACAA-CT-2026.1`).
 *   - All coordinates strictly follow EPSG:4326 [longitude, latitude] order.
 *
 * AI AGENT NOTES:
 *   - Never import the `@turf/turf` barrel; use individual `@turf/*` packages only.
 *   - Never swap coordinate order; longitude (~18.3..19.0) precedes latitude (~-34.4..-33.6).
 * ============================================================
 */

import circle from '@turf/circle';
import destination from '@turf/destination';
import { featureCollection, point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { Wgs84Bbox } from '../utils/coordinateGuards';

export const CAPE_TOWN_AVIATION_CATALOG_VERSION = 'SACAA-CT-2026.1';

export const CAPE_TOWN_AVIATION_CATALOG_METADATA = Object.freeze({
  version: CAPE_TOWN_AVIATION_CATALOG_VERSION,
  effectiveDate: '2026-10-01',
  crs: 'EPSG:4326',
  elevationDatum: 'AMSL_METERS',
  regulatoryFramework: [
    'Civil Aviation Act 13 of 2009',
    'SACAR Part 139 (Aerodromes and Heliports)',
    'ICAO Annex 14 Volumes I & II',
    'SACAR Part 101 (Remotely Piloted Aircraft Systems)',
  ],
  sourceNote:
    'Deterministic Cape Town metropolitan aviation pre-screening catalog modeled from published AIP South Africa aerodrome reference points, runway thresholds, and registered hospital/commercial helipads.',
  advisoryDisclaimer:
    'ADVISORY PRE-SCREENING ONLY: Results are deterministic screening estimates and do not constitute formal SACAA, ATNS, or municipal airspace clearance or obstacle approval.',
});

/**
 * Modeled Cape Town & Cape Winelands aviation coverage envelope in EPSG:4326
 * [minLng, minLat, maxLng, maxLat]. Coordinates outside this envelope fail
 * closed to UNKNOWN_COVERAGE.
 */
export const CAPE_TOWN_AVIATION_COVERAGE_BBOX: Wgs84Bbox = [18.25, -34.45, 19.05, -33.6];

export interface RunwayEndDefinition {
  readonly designator: string;
  /** EPSG:4326 [lng, lat] threshold position */
  readonly thresholdCoord: readonly [number, number];
  /** Threshold elevation in meters AMSL */
  readonly thresholdElevationAmslM: number;
  /** True bearing (degrees clockwise from North) along the outbound approach fan away from the runway */
  readonly approachOutboundBearingDeg: number;
}

export interface RunwayDefinition {
  readonly id: string;
  readonly lengthM: number;
  readonly stripHalfWidthM: number;
  readonly endA: RunwayEndDefinition;
  readonly endB: RunwayEndDefinition;
}

export interface AerodromeOlsParameters {
  /** Inner Horizontal Surface radius from ARP in meters */
  readonly ihsRadiusM: number;
  /** Inner Horizontal Surface height above aerodrome elevation in meters (typically 45 m) */
  readonly ihsHeightAboveAerodromeM: number;
  /** Conical Surface outer radius from ARP in meters */
  readonly conicalOuterRadiusM: number;
  /** Conical Surface upward slope (e.g. 0.05 = 5% / 1:20) */
  readonly conicalSlope: number;
  /** Approach Surface length from threshold in meters */
  readonly approachLengthM: number;
  /** Approach Surface inner half-width at threshold in meters */
  readonly approachInnerHalfWidthM: number;
  /** Approach Surface lateral divergence ratio per side (e.g. 0.15 = 15%) */
  readonly approachDivergence: number;
  /** First-section approach slope (e.g. 0.02 = 2% / 1:50) */
  readonly approachSlopePrimary: number;
  /** Distance from threshold where second-section approach slope begins (meters) */
  readonly approachPrimaryLengthM: number;
  /** Second-section approach slope (e.g. 0.025 = 2.5% / 1:40) */
  readonly approachSlopeSecondary: number;
  /** Transitional Surface upward lateral slope (e.g. 0.143 = 14.3% / 1:7) */
  readonly transitionalSlope: number;
}

export interface AerodromeCatalogEntry {
  readonly code: 'FACT' | 'FAYP' | 'FAWN' | 'FASH';
  readonly name: string;
  readonly icaoReferenceCode: string;
  readonly category: 'international_airport' | 'military_airfield' | 'general_aviation';
  /** EPSG:4326 [lng, lat] Aerodrome Reference Point (ARP) */
  readonly arp: readonly [number, number];
  /** Aerodrome reference elevation in meters AMSL */
  readonly elevationAmslM: number;
  readonly rpasExclusionRadiusM: number;
  readonly ols: AerodromeOlsParameters;
  readonly runways: readonly RunwayDefinition[];
}

export interface HelipadCatalogEntry {
  readonly code: string;
  readonly name: string;
  readonly facilityType: 'hospital' | 'commercial';
  /** EPSG:4326 [lng, lat] FATO center */
  readonly coord: readonly [number, number];
  /** Touchdown / FATO elevation in meters AMSL */
  readonly elevationAmslM: number;
  readonly fatoDiameterM: number;
  /** Protected approach / obstacle cone radius in meters */
  readonly obstacleConeRadiusM: number;
  /** Obstacle cone upward slope (ICAO Annex 14 Vol II Category A/B = 8% / 1:12.5) */
  readonly obstacleConeSlope: number;
  /** SACAA Part 101 helipad RPAS exclusion / coordination buffer in meters */
  readonly rpasBufferRadiusM: number;
}

export interface RpasRestrictedZoneEntry {
  readonly id: string;
  readonly name: string;
  readonly zoneType: 'national_park' | 'national_key_point' | 'restricted_airspace';
  readonly authority: string;
  readonly maxAglM: number;
  readonly reason: string;
  readonly geometryType: 'polygon' | 'circle';
  /** Closed EPSG:4326 ring for polygon zones */
  readonly ring?: readonly (readonly [number, number])[];
  /** EPSG:4326 [lng, lat] center for circular zones */
  readonly center?: readonly [number, number];
  /** Radius in meters for circular zones */
  readonly radiusM?: number;
}

export const CAPE_TOWN_AERODROMES: readonly AerodromeCatalogEntry[] = Object.freeze([
  {
    code: 'FACT',
    name: 'Cape Town International Airport',
    icaoReferenceCode: '4E',
    category: 'international_airport',
    arp: [18.6017, -33.9648],
    elevationAmslM: 46.0,
    rpasExclusionRadiusM: 10000,
    ols: {
      ihsRadiusM: 4000,
      ihsHeightAboveAerodromeM: 45,
      conicalOuterRadiusM: 6000,
      conicalSlope: 0.05,
      approachLengthM: 15000,
      approachInnerHalfWidthM: 150,
      approachDivergence: 0.15,
      approachSlopePrimary: 0.02,
      approachPrimaryLengthM: 3000,
      approachSlopeSecondary: 0.025,
      transitionalSlope: 0.143,
    },
    runways: [
      {
        id: '01/19',
        lengthM: 3201,
        stripHalfWidthM: 150,
        endA: {
          designator: '01',
          thresholdCoord: [18.5978, -33.9788],
          thresholdElevationAmslM: 45.1,
          approachOutboundBearingDeg: 194,
        },
        endB: {
          designator: '19',
          thresholdCoord: [18.6056, -33.9508],
          thresholdElevationAmslM: 46.0,
          approachOutboundBearingDeg: 14,
        },
      },
      {
        id: '16/34',
        lengthM: 1701,
        stripHalfWidthM: 75,
        endA: {
          designator: '16',
          thresholdCoord: [18.5944, -33.9597],
          thresholdElevationAmslM: 44.8,
          approachOutboundBearingDeg: 320,
        },
        endB: {
          designator: '34',
          thresholdCoord: [18.6052, -33.9721],
          thresholdElevationAmslM: 45.4,
          approachOutboundBearingDeg: 140,
        },
      },
    ],
  },
  {
    code: 'FAYP',
    name: 'Air Force Base Ysterplaat',
    icaoReferenceCode: '3C',
    category: 'military_airfield',
    arp: [18.4972, -33.9006],
    elevationAmslM: 15.5,
    rpasExclusionRadiusM: 10000,
    ols: {
      ihsRadiusM: 4000,
      ihsHeightAboveAerodromeM: 45,
      conicalOuterRadiusM: 5500,
      conicalSlope: 0.05,
      approachLengthM: 3000,
      approachInnerHalfWidthM: 75,
      approachDivergence: 0.15,
      approachSlopePrimary: 0.0333,
      approachPrimaryLengthM: 3000,
      approachSlopeSecondary: 0.0333,
      transitionalSlope: 0.143,
    },
    runways: [
      {
        id: '02/20',
        lengthM: 1578,
        stripHalfWidthM: 75,
        endA: {
          designator: '02',
          thresholdCoord: [18.4951, -33.9074],
          thresholdElevationAmslM: 15.0,
          approachOutboundBearingDeg: 196,
        },
        endB: {
          designator: '20',
          thresholdCoord: [18.4993, -33.8938],
          thresholdElevationAmslM: 15.5,
          approachOutboundBearingDeg: 16,
        },
      },
    ],
  },
  {
    code: 'FAWN',
    name: 'Fisantekraal (Cape Winelands) Airfield',
    icaoReferenceCode: '2B',
    category: 'general_aviation',
    arp: [18.7336, -33.7694],
    elevationAmslM: 122.0,
    rpasExclusionRadiusM: 10000,
    ols: {
      ihsRadiusM: 2500,
      ihsHeightAboveAerodromeM: 45,
      conicalOuterRadiusM: 3600,
      conicalSlope: 0.05,
      approachLengthM: 2500,
      approachInnerHalfWidthM: 40,
      approachDivergence: 0.1,
      approachSlopePrimary: 0.04,
      approachPrimaryLengthM: 2500,
      approachSlopeSecondary: 0.04,
      transitionalSlope: 0.2,
    },
    runways: [
      {
        id: '05/23',
        lengthM: 900,
        stripHalfWidthM: 40,
        endA: {
          designator: '05',
          thresholdCoord: [18.7297, -33.772],
          thresholdElevationAmslM: 121.0,
          approachOutboundBearingDeg: 230,
        },
        endB: {
          designator: '23',
          thresholdCoord: [18.7375, -33.7668],
          thresholdElevationAmslM: 122.0,
          approachOutboundBearingDeg: 50,
        },
      },
    ],
  },
  {
    code: 'FASH',
    name: 'Stellenbosch Airfield',
    icaoReferenceCode: '2B',
    category: 'general_aviation',
    arp: [18.8219, -33.9806],
    elevationAmslM: 90.0,
    rpasExclusionRadiusM: 10000,
    ols: {
      ihsRadiusM: 2500,
      ihsHeightAboveAerodromeM: 45,
      conicalOuterRadiusM: 3600,
      conicalSlope: 0.05,
      approachLengthM: 2500,
      approachInnerHalfWidthM: 40,
      approachDivergence: 0.1,
      approachSlopePrimary: 0.04,
      approachPrimaryLengthM: 2500,
      approachSlopeSecondary: 0.04,
      transitionalSlope: 0.2,
    },
    runways: [
      {
        id: '01/19',
        lengthM: 790,
        stripHalfWidthM: 40,
        endA: {
          designator: '01',
          thresholdCoord: [18.8211, -33.9841],
          thresholdElevationAmslM: 89.5,
          approachOutboundBearingDeg: 192,
        },
        endB: {
          designator: '19',
          thresholdCoord: [18.8227, -33.9771],
          thresholdElevationAmslM: 90.0,
          approachOutboundBearingDeg: 12,
        },
      },
    ],
  },
]);

export const CAPE_TOWN_HELIPADS: readonly HelipadCatalogEntry[] = Object.freeze([
  {
    code: 'HEL-GSH',
    name: 'Groote Schuur Hospital Helipad',
    facilityType: 'hospital',
    coord: [18.4624, -33.9412],
    elevationAmslM: 42.0,
    fatoDiameterM: 25,
    obstacleConeRadiusM: 500,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 1500,
  },
  {
    code: 'HEL-RXH',
    name: 'Red Cross War Memorial Children\'s Hospital Helipad',
    facilityType: 'hospital',
    coord: [18.4904, -33.9539],
    elevationAmslM: 16.0,
    fatoDiameterM: 25,
    obstacleConeRadiusM: 500,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 1500,
  },
  {
    code: 'HEL-TYG',
    name: 'Tygerberg Hospital Helipad',
    facilityType: 'hospital',
    coord: [18.6134, -33.9114],
    elevationAmslM: 48.0,
    fatoDiameterM: 25,
    obstacleConeRadiusM: 500,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 1500,
  },
  {
    code: 'HEL-CCB',
    name: 'Netcare Christiaan Barnard Memorial Hospital Helipad',
    facilityType: 'hospital',
    coord: [18.427, -33.9178],
    elevationAmslM: 58.0,
    fatoDiameterM: 22,
    obstacleConeRadiusM: 500,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 1500,
  },
  {
    code: 'HEL-VAW',
    name: 'V&A Waterfront Commercial Heliport',
    facilityType: 'commercial',
    coord: [18.4242, -33.9041],
    elevationAmslM: 4.0,
    fatoDiameterM: 30,
    obstacleConeRadiusM: 800,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 2000,
  },
  {
    code: 'HEL-CTICC',
    name: 'Cape Town Foreshore Commercial Helistop',
    facilityType: 'commercial',
    coord: [18.4263, -33.9154],
    elevationAmslM: 12.0,
    fatoDiameterM: 24,
    obstacleConeRadiusM: 500,
    obstacleConeSlope: 0.08,
    rpasBufferRadiusM: 1500,
  },
]);

export const CAPE_TOWN_RPAS_RESTRICTED_ZONES: readonly RpasRestrictedZoneEntry[] = Object.freeze([
  {
    id: 'RPAS-TMNP-01',
    name: 'Table Mountain National Park No-Drone Zone',
    zoneType: 'national_park',
    authority: 'SANParks / SACAA',
    maxAglM: 0,
    reason: 'RPAS flights are prohibited over declared national parks without written SANParks and SACAA authorization (NEM:PAA & SACAR Part 101).',
    geometryType: 'polygon',
    ring: [
      [18.378, -33.992],
      [18.442, -33.992],
      [18.448, -33.952],
      [18.425, -33.938],
      [18.382, -33.948],
      [18.378, -33.992],
    ],
  },
  {
    id: 'RPAS-ROBBEN-02',
    name: 'Robben Island Restricted Airspace & Heritage Buffer',
    zoneType: 'restricted_airspace',
    authority: 'SACAA / National Key Points',
    maxAglM: 0,
    reason: 'Protected heritage and restricted airspace around Robben Island prohibits unauthorized RPAS operations.',
    geometryType: 'circle',
    center: [18.3712, -33.8067],
    radiusM: 3000,
  },
  {
    id: 'RPAS-PARL-03',
    name: 'Parliament & Tuynhuys National Key Point Buffer',
    zoneType: 'national_key_point',
    authority: 'SACAA / National Key Points',
    maxAglM: 0,
    reason: 'SACAR Part 101 prohibits RPAS flights over or adjacent to National Key Points without explicit security and SACAA authorization.',
    geometryType: 'circle',
    center: [18.4193, -33.9263],
    radiusM: 1000,
  },
]);

export interface AviationOlsOverlayProperties {
  id: string;
  facilityCode: string;
  facilityName: string;
  surfaceType: 'inner_horizontal' | 'conical' | 'approach' | 'helipad_cone';
  ceilingAmslM: number;
  label: string;
  color: string;
  outlineColor: string;
  catalogVersion: string;
}

export interface RpasOverlayProperties {
  id: string;
  facilityCode: string;
  facilityName: string;
  zoneClass: 'AERODROME_EXCLUSION_10KM' | 'HELIPAD_BUFFER_RESTRICTED' | 'RESTRICTED_AIRSPACE';
  maxAglM: number;
  label: string;
  color: string;
  outlineColor: string;
  catalogVersion: string;
}

function buildApproachTrapezoid(
  aerodrome: AerodromeCatalogEntry,
  runway: RunwayDefinition,
  end: RunwayEndDefinition,
): Feature<Polygon, AviationOlsOverlayProperties> {
  const origin = point([end.thresholdCoord[0], end.thresholdCoord[1]]);
  const bearing = end.approachOutboundBearingDeg;
  const leftBearing = (bearing - 90 + 360) % 360;
  const rightBearing = (bearing + 90) % 360;

  const innerHalfKm = aerodrome.ols.approachInnerHalfWidthM / 1000;
  const lengthKm = Math.min(aerodrome.ols.approachLengthM, 6000) / 1000;
  const outerHalfKm =
    (aerodrome.ols.approachInnerHalfWidthM +
      Math.min(aerodrome.ols.approachLengthM, 6000) * aerodrome.ols.approachDivergence) /
    1000;

  const innerLeft = destination(origin, innerHalfKm, leftBearing, { units: 'kilometers' }).geometry.coordinates;
  const innerRight = destination(origin, innerHalfKm, rightBearing, { units: 'kilometers' }).geometry.coordinates;
  const outerCenter = destination(origin, lengthKm, bearing, { units: 'kilometers' });
  const outerLeft = destination(outerCenter, outerHalfKm, leftBearing, { units: 'kilometers' }).geometry.coordinates;
  const outerRight = destination(outerCenter, outerHalfKm, rightBearing, { units: 'kilometers' }).geometry.coordinates;

  return polygon(
    [[innerLeft, innerRight, outerRight, outerLeft, innerLeft]],
    {
      id: `ols-${aerodrome.code}-rwy-${end.designator}-approach`,
      facilityCode: aerodrome.code,
      facilityName: aerodrome.name,
      surfaceType: 'approach',
      ceilingAmslM: Number(end.thresholdElevationAmslM.toFixed(1)),
      label: `${aerodrome.code} RWY ${end.designator} Approach Surface`,
      color: '#dc2626',
      outlineColor: '#991b1b',
      catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
    },
  );
}

/**
 * Generates a deterministic EPSG:4326 GeoJSON FeatureCollection for the
 * `aviation_ols_surfaces` 2D map layer.
 */
export function buildAviationOlsGeoJson(): FeatureCollection<Polygon, AviationOlsOverlayProperties> {
  const features: Feature<Polygon, AviationOlsOverlayProperties>[] = [];

  for (const aerodrome of CAPE_TOWN_AERODROMES) {
    const ihsCeiling = Number(
      (aerodrome.elevationAmslM + aerodrome.ols.ihsHeightAboveAerodromeM).toFixed(1),
    );
    const conicalTop = Number(
      (
        ihsCeiling +
        (aerodrome.ols.conicalOuterRadiusM - aerodrome.ols.ihsRadiusM) * aerodrome.ols.conicalSlope
      ).toFixed(1),
    );

    const conicalPoly = circle(
      [aerodrome.arp[0], aerodrome.arp[1]],
      aerodrome.ols.conicalOuterRadiusM / 1000,
      { steps: 48, units: 'kilometers' },
    );
    features.push({
      ...conicalPoly,
      properties: {
        id: `ols-${aerodrome.code}-conical`,
        facilityCode: aerodrome.code,
        facilityName: aerodrome.name,
        surfaceType: 'conical',
        ceilingAmslM: conicalTop,
        label: `${aerodrome.code} Conical Surface (${ihsCeiling}m–${conicalTop}m AMSL)`,
        color: '#f59e0b',
        outlineColor: '#b45309',
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
    });

    const ihsPoly = circle(
      [aerodrome.arp[0], aerodrome.arp[1]],
      aerodrome.ols.ihsRadiusM / 1000,
      { steps: 48, units: 'kilometers' },
    );
    features.push({
      ...ihsPoly,
      properties: {
        id: `ols-${aerodrome.code}-ihs`,
        facilityCode: aerodrome.code,
        facilityName: aerodrome.name,
        surfaceType: 'inner_horizontal',
        ceilingAmslM: ihsCeiling,
        label: `${aerodrome.code} Inner Horizontal (${ihsCeiling}m AMSL)`,
        color: '#ea580c',
        outlineColor: '#9a3412',
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
    });

    for (const runway of aerodrome.runways) {
      features.push(buildApproachTrapezoid(aerodrome, runway, runway.endA));
      features.push(buildApproachTrapezoid(aerodrome, runway, runway.endB));
    }
  }

  for (const helipad of CAPE_TOWN_HELIPADS) {
    const conePoly = circle(
      [helipad.coord[0], helipad.coord[1]],
      helipad.obstacleConeRadiusM / 1000,
      { steps: 32, units: 'kilometers' },
    );
    features.push({
      ...conePoly,
      properties: {
        id: `ols-${helipad.code}-cone`,
        facilityCode: helipad.code,
        facilityName: helipad.name,
        surfaceType: 'helipad_cone',
        ceilingAmslM: Number(helipad.elevationAmslM.toFixed(1)),
        label: `${helipad.name} Obstacle Cone (${helipad.obstacleConeRadiusM}m)`,
        color: '#7c3aed',
        outlineColor: '#5b21b6',
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
    });
  }

  return featureCollection(features);
}

/**
 * Generates a deterministic EPSG:4326 GeoJSON FeatureCollection for the
 * `rpas_restriction_zones` 2D map layer.
 */
export function buildRpasRestrictionGeoJson(): FeatureCollection<Polygon, RpasOverlayProperties> {
  const features: Feature<Polygon, RpasOverlayProperties>[] = [];

  for (const aerodrome of CAPE_TOWN_AERODROMES) {
    const bufferPoly = circle(
      [aerodrome.arp[0], aerodrome.arp[1]],
      aerodrome.rpasExclusionRadiusM / 1000,
      { steps: 48, units: 'kilometers' },
    );
    features.push({
      ...bufferPoly,
      properties: {
        id: `rpas-${aerodrome.code}-10km`,
        facilityCode: aerodrome.code,
        facilityName: aerodrome.name,
        zoneClass: 'AERODROME_EXCLUSION_10KM',
        maxAglM: 0,
        label: `${aerodrome.code} 10km RPAS Aerodrome Exclusion`,
        color: '#dc2626',
        outlineColor: '#991b1b',
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
    });
  }

  for (const helipad of CAPE_TOWN_HELIPADS) {
    const bufferPoly = circle(
      [helipad.coord[0], helipad.coord[1]],
      helipad.rpasBufferRadiusM / 1000,
      { steps: 32, units: 'kilometers' },
    );
    features.push({
      ...bufferPoly,
      properties: {
        id: `rpas-${helipad.code}-buffer`,
        facilityCode: helipad.code,
        facilityName: helipad.name,
        zoneClass: 'HELIPAD_BUFFER_RESTRICTED',
        maxAglM: 0,
        label: `${helipad.name} RPAS Buffer (${(helipad.rpasBufferRadiusM / 1000).toFixed(1)}km)`,
        color: '#d97706',
        outlineColor: '#92400e',
        catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
    });
  }

  for (const zone of CAPE_TOWN_RPAS_RESTRICTED_ZONES) {
    if (zone.geometryType === 'polygon' && zone.ring) {
      features.push(
        polygon(
          [zone.ring.map(([lng, lat]) => [lng, lat])],
          {
            id: `rpas-${zone.id}`,
            facilityCode: zone.id,
            facilityName: zone.name,
            zoneClass: 'RESTRICTED_AIRSPACE',
            maxAglM: zone.maxAglM,
            label: zone.name,
            color: '#9333ea',
            outlineColor: '#6b21a8',
            catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
          },
        ),
      );
    } else if (zone.geometryType === 'circle' && zone.center && zone.radiusM) {
      const zonePoly = circle([zone.center[0], zone.center[1]], zone.radiusM / 1000, {
        steps: 32,
        units: 'kilometers',
      });
      features.push({
        ...zonePoly,
        properties: {
          id: `rpas-${zone.id}`,
          facilityCode: zone.id,
          facilityName: zone.name,
          zoneClass: 'RESTRICTED_AIRSPACE',
          maxAglM: zone.maxAglM,
          label: zone.name,
          color: '#9333ea',
          outlineColor: '#6b21a8',
          catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
        },
      });
    }
  }

  return featureCollection(features);
}

export const AVIATION_OLS_SURFACES_GEOJSON: FeatureCollection<Polygon, AviationOlsOverlayProperties> =
  buildAviationOlsGeoJson();

export const RPAS_RESTRICTION_ZONES_GEOJSON: FeatureCollection<Polygon, RpasOverlayProperties> =
  buildRpasRestrictionGeoJson();
