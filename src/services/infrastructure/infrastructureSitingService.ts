/**
 * ============================================================
 * FILE: src/services/infrastructure/infrastructureSitingService.ts
 * PURPOSE:
 *   Pure-TypeScript domain service that screens individual Cape Town parcels
 *   for 5G freestanding/rooftop telecom masts, EV fast-charging hubs, and
 *   front-of-meter grid-scale BESS installations.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] coordinate order and reject [0, 0].
 *   - Query live CoCT substation headroom (MVA & spare breakers) via
 *     gridCapacityService.ts with explicit fail-closed caveats.
 *   - Resolve DMS 2015 land-use consent & Item 130 criteria via
 *     dms2015Registry.ts across all 27 zones.
 *   - Compute deterministic Turf.js radial buffer polygons via
 *     spatialBufferTool and query COCT_ODP_LAYERS (electricitySubstations,
 *     heritage, roadCenterline, schools, health).
 *   - Compute deterministic 0-100 site scorecards with explicit sub-scores
 *     for grid headroom, statutory consent, road access, and buffer clearance.
 *   - Never invent missing MVA, spare breaker, or distance values (null/unknown).
 *
 * ARCHITECTURE ROLE:
 *   Framework-free service shared by Express route
 *   POST /api/infrastructure/siting-screen and agent-core tool
 *   `infrastructure_siting_screen`.
 *
 * KEY ELEMENTS:
 *   - screenParcelInfrastructureSiting()
 *   - InfrastructureSitingInputError
 *   - VALID_INFRASTRUCTURE_PROFILES
 *   - isInfrastructureAssetProfile()
 *
 * DEPENDENCIES:
 *   - @turf/bbox, @turf/boolean-intersects, @turf/boolean-point-in-polygon,
 *     @turf/distance, @turf/helpers, @turf/point-to-line-distance,
 *     @turf/point-to-polygon-distance
 *   - ../../utils/coordinateGuards
 *   - ../../registry/gisEndpoints (COCT_AGSEXT_FAILOVER_BASE, COCT_AGSEXT_THEME_BASE, COCT_ODP_LAYERS)
 *   - ../coctOdpQueryClient (queryCoctOdpLayer)
 *   - ../../agent-core/tools/spatialBuffer (spatialBufferTool)
 *   - ./gridCapacityService
 *   - ../permitwise/dms2015Registry
 *   - ../../types/infrastructureSiting
 *
 * DATA FLOW:
 *   Input: InfrastructureSitingRequest + optional InfrastructureSitingDependencies
 *   Output: InfrastructureSitingResult (scorecard, grid capacity, statutory, buffers, notices)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Hardened fail-closed verdict & buffer clearance gates, routed spatial
 *     buffer queries through coctOdpQueryClient with failover & bounded pagination,
 *     added Turf circular buffer intersection filtering and exact point/line/polygon
 *     distance calculations, and surfaced truncation warnings.
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports.
 *   - Fail closed whenever grid capacity is NO_MAPPED_CAPACITY_ZONE or UPSTREAM_UNAVAILABLE,
 *     or whenever any required buffer layer (heritage, schools, health, roadCenterline)
 *     is UNAVAILABLE, or a truncated sensitive layer reports CLEAR.
 * ============================================================
 */

import bbox from '@turf/bbox';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import {
  lineString,
  multiLineString,
  multiPolygon,
  point,
  polygon,
} from '@turf/helpers';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import type {
  Feature,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
} from '../../registry/gisEndpoints';
import { queryCoctOdpLayer } from '../coctOdpQueryClient';
import {
  spatialBufferTool,
  type SpatialBufferOutput,
} from '../../agent-core/tools/spatialBuffer';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_MAPPED_SUPPLY_NOTE,
  GRID_UNMAPPED_SUPPLY_NOTE,
  queryGridCapacity,
  type GridCapacityDependencies,
} from './gridCapacityService';
import {
  DMS_ITEM_130_CRITERIA,
  STATUTORY_DISCLAIMER,
  getDmsZoningRules,
  matchLandUseIntent,
} from '../permitwise/dms2015Registry';
import type { GridCapacityResult } from '../../types/gridCapacity';
import type {
  BufferLayerKey,
  DmsItem130Assessment,
  InfrastructureAssetProfile,
  InfrastructureSitingRequest,
  InfrastructureSitingResult,
  SitingScorecard,
  SitingStatutoryAssessment,
  SitingSubScore,
  SitingSubstationSummary,
  SitingVerdict,
  SpatialBufferCheckResult,
} from '../../types/infrastructureSiting';

export const VALID_INFRASTRUCTURE_PROFILES: readonly InfrastructureAssetProfile[] =
  Object.freeze(['5g_mast', 'ev_charging_hub', 'grid_scale_bess'] as const);

export function isInfrastructureAssetProfile(
  value: unknown,
): value is InfrastructureAssetProfile {
  return (
    typeof value === 'string' &&
    (VALID_INFRASTRUCTURE_PROFILES as readonly string[]).includes(value)
  );
}

export class InfrastructureSitingInputError extends Error {
  public readonly code = 'INVALID_SITING_REQUEST' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'InfrastructureSitingInputError';
  }
}

export interface InfrastructureSitingDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  gridCapacityDeps?: GridCapacityDependencies;
  gridCapacityQueryFn?: typeof queryGridCapacity;
}

interface ProfileConfig {
  label: string;
  statutoryUseQuery: string;
  weights: {
    gridHeadroom: number;
    statutoryConsent: number;
    roadAccess: number;
    bufferClearance: number;
  };
  radiiMeters: Record<BufferLayerKey, number>;
}

const PROFILE_CONFIGS: Record<InfrastructureAssetProfile, ProfileConfig> = {
  '5g_mast': {
    label: '5G Freestanding Mast',
    statutoryUseQuery: 'Freestanding base telecommunication station',
    weights: {
      gridHeadroom: 0.15,
      statutoryConsent: 0.35,
      roadAccess: 0.15,
      bufferClearance: 0.35,
    },
    radiiMeters: {
      electricitySubstations: 1000,
      roadCenterline: 100,
      heritage: DMS_ITEM_130_CRITERIA.tmipHeritageBufferM,
      schools: DMS_ITEM_130_CRITERIA.tmipSchoolBufferM,
      health: DMS_ITEM_130_CRITERIA.tmipHealthBufferM,
    },
  },
  ev_charging_hub: {
    label: 'EV Fast-Charging Hub',
    statutoryUseQuery: 'EV charging station',
    weights: {
      gridHeadroom: 0.4,
      statutoryConsent: 0.2,
      roadAccess: 0.25,
      bufferClearance: 0.15,
    },
    radiiMeters: {
      electricitySubstations: 1000,
      roadCenterline: 150,
      heritage: 100,
      schools: 50,
      health: 50,
    },
  },
  grid_scale_bess: {
    label: 'Grid-Scale BESS',
    statutoryUseQuery: 'Grid-scale battery energy storage system',
    weights: {
      gridHeadroom: 0.45,
      statutoryConsent: 0.25,
      roadAccess: 0.1,
      bufferClearance: 0.2,
    },
    radiiMeters: {
      electricitySubstations: 1000,
      roadCenterline: 200,
      heritage: 100,
      schools: 100,
      health: 100,
    },
  },
};

function buildOdpFailoverHosts(serviceUrl: string): readonly string[] {
  if (serviceUrl.startsWith(COCT_AGSEXT_THEME_BASE)) {
    const failoverUrl = `${COCT_AGSEXT_FAILOVER_BASE}${serviceUrl.slice(COCT_AGSEXT_THEME_BASE.length)}`;
    return [failoverUrl, serviceUrl];
  }
  return [serviceUrl];
}

const BUFFER_LAYER_META: Record<
  BufferLayerKey,
  {
    label: string;
    url: string;
    layerId: number;
    hosts: readonly string[];
    kind: 'sensitive' | 'access' | 'context';
  }
> = {
  electricitySubstations: {
    label: 'CoCT Electricity Substations',
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    layerId: COCT_ODP_LAYERS.electricitySubstations.layerId,
    hosts: buildOdpFailoverHosts(COCT_ODP_LAYERS.electricitySubstations.serviceUrl),
    kind: 'context',
  },
  roadCenterline: {
    label: 'CoCT Road Centerline',
    url: COCT_ODP_LAYERS.roadCenterline.url,
    layerId: COCT_ODP_LAYERS.roadCenterline.layerId,
    hosts: buildOdpFailoverHosts(COCT_ODP_LAYERS.roadCenterline.serviceUrl),
    kind: 'access',
  },
  heritage: {
    label: 'Heritage Protection & Inventory',
    url: COCT_ODP_LAYERS.heritage.url,
    layerId: COCT_ODP_LAYERS.heritage.layerId,
    hosts: buildOdpFailoverHosts(COCT_ODP_LAYERS.heritage.serviceUrl),
    kind: 'sensitive',
  },
  schools: {
    label: 'Schools (TMIP Sensitive Receptor)',
    url: COCT_ODP_LAYERS.schools.url,
    layerId: COCT_ODP_LAYERS.schools.layerId,
    hosts: buildOdpFailoverHosts(COCT_ODP_LAYERS.schools.serviceUrl),
    kind: 'sensitive',
  },
  health: {
    label: 'Health Facilities (TMIP Sensitive Receptor)',
    url: COCT_ODP_LAYERS.health.url,
    layerId: COCT_ODP_LAYERS.health.layerId,
    hosts: buildOdpFailoverHosts(COCT_ODP_LAYERS.health.serviceUrl),
    kind: 'sensitive',
  },
};

const REQUIRED_BUFFER_LAYER_KEYS: ReadonlySet<BufferLayerKey> = new Set([
  'heritage',
  'schools',
  'health',
  'roadCenterline',
]);

const SENSITIVE_BUFFER_LAYER_KEYS: ReadonlySet<BufferLayerKey> = new Set([
  'heritage',
  'schools',
  'health',
]);

const DEFAULT_BUFFER_TIMEOUT_MS = 8_000;
const MAX_BUFFER_RESPONSE_BYTES = 1_500_000;
const MAX_BUFFER_PAGES = 3;

interface EsriGeometry {
  x?: number;
  y?: number;
  paths?: number[][][];
  rings?: number[][][];
}

interface EsriFeature {
  attributes?: Record<string, unknown>;
  geometry?: EsriGeometry;
}

type SitingGeoJsonFeature = Feature<
  Point | LineString | MultiLineString | Polygon | MultiPolygon
>;

interface BufferLayerQueryOutcome {
  result: SpatialBufferCheckResult;
  truncated: boolean;
  truncationWarning: string | null;
}

function isValidCoordPair(lng: unknown, lat: unknown): lng is number {
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function sanitizeCoordSequence(rawCoords: unknown): Position[] {
  if (!Array.isArray(rawCoords)) return [];
  const valid: Position[] = [];
  for (const coord of rawCoords) {
    if (Array.isArray(coord) && coord.length >= 2 && isValidCoordPair(coord[0], coord[1])) {
      valid.push([coord[0], coord[1] as number]);
    }
  }
  return valid;
}

function closeRing(coords: Position[]): Position[] {
  if (coords.length < 3) return [];
  const first = coords[0];
  const last = coords[coords.length - 1];
  const closed =
    first[0] === last[0] && first[1] === last[1] ? coords : [...coords, [first[0], first[1]]];
  return closed.length >= 4 ? closed : [];
}

function ringSignedArea(ring: Position[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    area += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return area;
}

function esriFeatureToGeoJson(feature: EsriFeature): SitingGeoJsonFeature | null {
  const geom = feature.geometry;
  if (!geom) return null;

  if (isValidCoordPair(geom.x, geom.y)) {
    return point([geom.x, geom.y as number]);
  }

  if (Array.isArray(geom.paths)) {
    const validPaths = geom.paths
      .map((path) => sanitizeCoordSequence(path))
      .filter((path) => path.length >= 2);
    if (validPaths.length === 1) {
      return lineString(validPaths[0]);
    }
    if (validPaths.length > 1) {
      return multiLineString(validPaths);
    }
  }

  if (Array.isArray(geom.rings)) {
    const validRings = geom.rings
      .map((ring) => closeRing(sanitizeCoordSequence(ring)))
      .filter((ring) => ring.length >= 4);
    if (validRings.length === 1) {
      return polygon([validRings[0]]);
    }
    if (validRings.length > 1) {
      // Esri JSON encodes exterior rings clockwise (signedArea > 0) and holes counter-clockwise.
      const exteriorRings = validRings.filter((ring) => ringSignedArea(ring) > 0);
      if (exteriorRings.length >= 2) {
        const holes = validRings.filter((ring) => ringSignedArea(ring) <= 0);
        const groups: Position[][][] = exteriorRings.map((outer) => [outer]);
        for (const hole of holes) {
          const sample = point(hole[0]);
          const host = groups.find((group) => {
            try {
              return booleanPointInPolygon(sample, polygon([group[0]]));
            } catch {
              return false;
            }
          });
          if (host) {
            host.push(hole);
          }
        }
        return multiPolygon(groups);
      }
      return polygon(validRings);
    }
  }

  return null;
}

function extractNearestDistanceMeters(
  center: [number, number],
  features: SitingGeoJsonFeature[],
): number | null {
  const origin = point(center);
  let minMeters: number | null = null;

  const recordDistance = (d: number): void => {
    if (Number.isFinite(d)) {
      const clamped = Math.max(0, d);
      if (minMeters === null || clamped < minMeters) {
        minMeters = clamped;
      }
    }
  };

  for (const feat of features) {
    try {
      switch (feat.geometry.type) {
        case 'Point': {
          recordDistance(distance(origin, feat as Feature<Point>, { units: 'meters' }));
          break;
        }
        case 'LineString': {
          recordDistance(
            pointToLineDistance(origin, feat as Feature<LineString>, { units: 'meters' }),
          );
          break;
        }
        case 'MultiLineString': {
          for (const coords of feat.geometry.coordinates) {
            if (coords.length >= 2) {
              recordDistance(
                pointToLineDistance(origin, lineString(coords), { units: 'meters' }),
              );
            }
          }
          break;
        }
        case 'Polygon':
        case 'MultiPolygon': {
          const polyFeature = feat as Feature<Polygon | MultiPolygon>;
          if (booleanPointInPolygon(origin, polyFeature)) {
            return 0;
          }
          recordDistance(pointToPolygonDistance(origin, polyFeature, { units: 'meters' }));
          break;
        }
      }
    } catch {
      // Skip malformed geometry rather than failing the entire buffer check.
    }
  }

  return minMeters !== null ? Math.round(minMeters) : null;
}

async function querySpatialBufferLayer(
  layerKey: BufferLayerKey,
  center: [number, number],
  radiusMeters: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  nowMs: number,
): Promise<BufferLayerQueryOutcome> {
  const meta = BUFFER_LAYER_META[layerKey];
  const bufferResult = await spatialBufferTool.handler(
    { center, radiusMeters },
    {
      userId: 'system',
      tenantId: 'system',
      sessionId: 'infrastructure-siting',
      traceId: `siting:${layerKey}`,
      budgetRemainingCent: 0,
    },
  );
  const jsonItem = bufferResult.content.find((c) => c.type === 'json');
  const bufferFeature = (jsonItem && jsonItem.type === 'json'
    ? jsonItem.data
    : null) as SpatialBufferOutput | null;

  if (!bufferFeature) {
    return {
      result: {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: 'Spatial buffer geometry could not be computed.',
        sourceUrl: meta.url,
      },
      truncated: false,
      truncationWarning: null,
    };
  }

  const bufferPoly = bufferFeature as unknown as Feature<Polygon | MultiPolygon>;
  const [minLng, minLat, maxLng, maxLat] = bbox(bufferPoly);

  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${minLng},${minLat},${maxLng},${maxLat}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'true',
    outFields: 'OBJECTID',
    resultRecordCount: '100',
    f: 'json',
  });

  const queryOutcome = await queryCoctOdpLayer<EsriFeature>({
    hosts: meta.hosts,
    layerId: meta.layerId,
    params,
    fetchImpl,
    timeoutMs,
    maxResponseBytes: MAX_BUFFER_RESPONSE_BYTES,
    maxPages: MAX_BUFFER_PAGES,
    nowMs,
  });

  if (!queryOutcome.ok) {
    const reasonNote =
      queryOutcome.reason === 'timeout'
        ? `${meta.label} query timed out; buffer status unknown.`
        : `${meta.label} layer unavailable (${queryOutcome.errorMessage ?? queryOutcome.reason ?? 'upstream_error'}); buffer status unknown.`;
    return {
      result: {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: reasonNote,
        sourceUrl: meta.url,
      },
      truncated: false,
      truncationWarning: null,
    };
  }

  const intersectingFeatures: SitingGeoJsonFeature[] = [];
  for (const rawFeature of queryOutcome.features) {
    const geoFeature = esriFeatureToGeoJson(rawFeature);
    if (!geoFeature) continue;
    try {
      if (booleanIntersects(geoFeature, bufferPoly)) {
        intersectingFeatures.push(geoFeature);
      }
    } catch {
      // Ignore malformed geometry that fails intersection predicate.
    }
  }

  const count = intersectingFeatures.length;
  const nearestDistanceM =
    count > 0 ? extractNearestDistanceMeters(center, intersectingFeatures) : null;

  const truncated = queryOutcome.truncated;
  const truncationWarning = truncated
    ? `${meta.label} query reached pagination limit (${queryOutcome.pagesFetched} page(s)); results may be incomplete.`
    : null;
  const truncationSuffix = truncationWarning ? ` ${truncationWarning}` : '';

  if (meta.kind === 'sensitive') {
    const baseNote =
      count > 0
        ? `${count} feature(s) detected within ${radiusMeters}m buffer; requires statutory mitigation / consent review.`
        : `No intersecting features detected within ${radiusMeters}m buffer.`;
    return {
      result: {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: count > 0 ? 'FLAGGED' : 'CLEAR',
        featureCount: count,
        nearestDistanceM,
        note: `${baseNote}${truncationSuffix}`,
        sourceUrl: meta.url,
      },
      truncated,
      truncationWarning,
    };
  }

  if (meta.kind === 'access') {
    const baseNote =
      count > 0
        ? `${count} road centerline segment(s) within ${radiusMeters}m buffer.`
        : `No mapped road centerline detected within ${radiusMeters}m buffer; vehicular access may be constrained.`;
    return {
      result: {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: count > 0 ? 'PRESENT' : 'FLAGGED',
        featureCount: count,
        nearestDistanceM,
        note: `${baseNote}${truncationSuffix}`,
        sourceUrl: meta.url,
      },
      truncated,
      truncationWarning,
    };
  }

  const baseNote =
    count > 0
      ? `${count} CoCT substation feature(s) located within ${radiusMeters}m.`
      : `No CoCT substation point located within ${radiusMeters}m.`;
  return {
    result: {
      layerKey,
      label: meta.label,
      radiusMeters,
      status: count > 0 ? 'PRESENT' : 'CLEAR',
      featureCount: count,
      nearestDistanceM,
      note: `${baseNote}${truncationSuffix}`,
      sourceUrl: meta.url,
    },
    truncated,
    truncationWarning,
  };
}

function summarizeSubstation(grid: GridCapacityResult): SitingSubstationSummary {
  const dx = grid.distributionZones[0] ?? null;
  const tx = grid.transmissionZones[0] ?? null;

  return {
    evidenceTier: grid.evidenceTier,
    primarySubstationName: dx?.mainSubstation ?? tx?.substation ?? null,
    voltageLabel:
      dx?.voltageLabel ??
      (dx?.voltageKv !== null && dx?.voltageKv !== undefined ? `${dx.voltageKv} kV` : null) ??
      (tx?.voltageKv !== null && tx?.voltageKv !== undefined ? `${tx.voltageKv} kV` : null),
    installedMva: dx?.installedMva ?? tx?.installedMva ?? null,
    firmMva: dx?.firmMva ?? null,
    spareCapacityFlag: dx?.spareCapacityFlag ?? null,
    spareBreakers: dx?.spareBreakers ?? tx?.spareBreakers ?? null,
    transmissionZoneCount: grid.transmissionZones.length,
    distributionZoneCount: grid.distributionZones.length,
  };
}

function evaluateStatutory(
  profile: InfrastructureAssetProfile,
  zoningCode: string | null | undefined,
): SitingStatutoryAssessment {
  const config = PROFILE_CONFIGS[profile];
  const rawZone = typeof zoningCode === 'string' && zoningCode.trim() !== '' ? zoningCode.trim() : 'UNMAPPED';
  const rules = getDmsZoningRules(rawZone);
  const match = matchLandUseIntent(config.statutoryUseQuery, rules.code);
  const rooftopMatch =
    profile === '5g_mast'
      ? matchLandUseIntent('Rooftop base telecommunication station', rules.code)
      : null;

  const zoneMaxHeightM = typeof rules.maxHeightM === 'number' ? rules.maxHeightM : null;
  const effectiveHeightLimitM =
    zoneMaxHeightM !== null
      ? Math.min(zoneMaxHeightM, DMS_ITEM_130_CRITERIA.freestandingMaxHeightM)
      : null;

  const dms130Flags: string[] = [];
  if (profile === '5g_mast') {
    if (zoneMaxHeightM !== null && zoneMaxHeightM < DMS_ITEM_130_CRITERIA.freestandingMaxHeightM) {
      dms130Flags.push(
        `Zone height limit (${zoneMaxHeightM}m) is stricter than DMS Item 130 freestanding cap (${DMS_ITEM_130_CRITERIA.freestandingMaxHeightM}m); height departure required above ${zoneMaxHeightM}m.`,
      );
    }
    dms130Flags.push(
      `Minimum ${DMS_ITEM_130_CRITERIA.freestandingMinCommonSetbackM}m common boundary setback and TMIP co-location review apply.`,
    );
    if (rooftopMatch) {
      dms130Flags.push(
        `Rooftop base telecommunication station alternative: ${rooftopMatch.regulatoryStatus.replace(/_/g, ' ')} (max ${DMS_ITEM_130_CRITERIA.rooftopMaxProjectionAboveRoofM}m above roof parapet without screening).`,
      );
    }
  }

  const dmsItem130: DmsItem130Assessment = {
    applicable: profile === '5g_mast',
    bylawReference: DMS_ITEM_130_CRITERIA.bylawReference,
    policyReference: DMS_ITEM_130_CRITERIA.policyReference,
    freestandingMaxHeightM: DMS_ITEM_130_CRITERIA.freestandingMaxHeightM,
    zoneMaxHeightM,
    effectiveHeightLimitM,
    minCommonSetbackM: DMS_ITEM_130_CRITERIA.freestandingMinCommonSetbackM,
    rooftopProjectionLimitM: DMS_ITEM_130_CRITERIA.rooftopMaxProjectionAboveRoofM,
    rooftopConsentStatus: rooftopMatch?.regulatoryStatus ?? null,
    flags: dms130Flags,
  };

  return {
    zoneCode: rules.code,
    zoneName: rules.name,
    statutoryUseName: match?.statutoryUseName ?? config.statutoryUseQuery,
    regulatoryStatus: match?.regulatoryStatus ?? 'REZONING_REQUIRED',
    applicationType: match?.applicationType ?? null,
    policyReference: match?.policyReference ?? rules.bylawSection ?? 'CoCT DMS 2015',
    explanation:
      match?.explanation ??
      `Zone "${rawZone}" could not be verified as permitting ${config.statutoryUseQuery}; formal municipal zoning verification required.`,
    conditions: match?.conditions ? [...match.conditions] : [],
    dmsItem130,
  };
}

function scoreGridHeadroom(
  summary: SitingSubstationSummary,
  weight: number,
): SitingSubScore {
  if (summary.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return {
      score: null,
      weight,
      status: 'UNKNOWN',
      rationale: 'Municipal electricity capacity register is unreachable; headroom cannot be verified.',
    };
  }
  if (summary.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE') {
    return {
      score: null,
      weight,
      status: 'UNKNOWN',
      rationale: 'Parcel falls outside mapped CoCT substation polygons (possible Eskom direct-supply area).',
    };
  }

  let pts = 40;
  if (summary.spareCapacityFlag !== null && summary.spareCapacityFlag > 0) {
    pts += 25;
  } else if (summary.firmMva !== null && summary.firmMva >= 10) {
    pts += 10;
  }
  if (summary.spareBreakers !== null && summary.spareBreakers >= 2) {
    pts += 20;
  } else if (summary.spareBreakers !== null && summary.spareBreakers === 1) {
    pts += 10;
  }
  if (summary.installedMva !== null && summary.installedMva >= 20) {
    pts += 15;
  } else if (summary.installedMva !== null && summary.installedMva >= 5) {
    pts += 8;
  }

  const clamped = Math.max(0, Math.min(100, pts));
  const status =
    clamped >= 70 ? 'CLEAR' : clamped >= 40 ? 'CONDITIONAL' : 'CONSTRAINED';

  const parts: string[] = [];
  if (summary.primarySubstationName) parts.push(summary.primarySubstationName);
  if (summary.installedMva !== null) parts.push(`${summary.installedMva} MVA installed`);
  if (summary.spareBreakers !== null) parts.push(`${summary.spareBreakers} spare breaker(s)`);

  return {
    score: clamped,
    weight,
    status,
    rationale:
      parts.length > 0
        ? `Mapped CoCT zone (${parts.join(', ')}). Indicative only; confirm via engineering enquiry.`
        : 'Mapped CoCT substation zone present; detailed MVA/breaker counts not recorded.',
  };
}

function scoreStatutoryConsent(
  statutory: SitingStatutoryAssessment,
  weight: number,
): SitingSubScore {
  switch (statutory.regulatoryStatus) {
    case 'PRIMARY_RIGHT':
      return {
        score: 100,
        weight,
        status: 'CLEAR',
        rationale: `${statutory.statutoryUseName} is a primary right in ${statutory.zoneCode}.`,
      };
    case 'ADDITIONAL_USE':
      return {
        score: 85,
        weight,
        status: 'CLEAR',
        rationale: `${statutory.statutoryUseName} is an additional use right in ${statutory.zoneCode} subject to conditions.`,
      };
    case 'CONSENT_REQUIRED':
      return {
        score: 60,
        weight,
        status: 'CONDITIONAL',
        rationale: `Requires ${statutory.applicationType ?? 'Section 42(i) Consent Use'} in ${statutory.zoneCode}.`,
      };
    case 'REZONING_REQUIRED':
    default:
      return {
        score: 15,
        weight,
        status: 'CONSTRAINED',
        rationale: `Not permitted as of right or consent in ${statutory.zoneCode}; Section 42(a) rezoning required.`,
      };
  }
}

function scoreRoadAccess(
  roadBuffer: SpatialBufferCheckResult,
  weight: number,
): SitingSubScore {
  if (roadBuffer.status === 'UNAVAILABLE') {
    return {
      score: null,
      weight,
      status: 'UNKNOWN',
      rationale: roadBuffer.note,
    };
  }
  if (roadBuffer.status === 'PRESENT') {
    const score =
      roadBuffer.nearestDistanceM !== null && roadBuffer.nearestDistanceM <= 50
        ? 100
        : 85;
    return {
      score,
      weight,
      status: 'CLEAR',
      rationale:
        roadBuffer.nearestDistanceM !== null
          ? `Mapped road centerline ~${roadBuffer.nearestDistanceM}m from parcel center.`
          : roadBuffer.note,
    };
  }
  return {
    score: 25,
    weight,
    status: 'CONSTRAINED',
    rationale: roadBuffer.note,
  };
}

function scoreBufferClearance(
  buffers: SpatialBufferCheckResult[],
  weight: number,
  truncatedLayerKeys: ReadonlySet<BufferLayerKey>,
): SitingSubScore {
  const heritage = buffers.find((b) => b.layerKey === 'heritage');
  const schools = buffers.find((b) => b.layerKey === 'schools');
  const health = buffers.find((b) => b.layerKey === 'health');
  const sensitive = [heritage, schools, health].filter(
    (b): b is SpatialBufferCheckResult => Boolean(b),
  );

  const unavailableCount = sensitive.filter((b) => b.status === 'UNAVAILABLE').length;
  const truncatedClearCount = sensitive.filter(
    (b) => b.status === 'CLEAR' && truncatedLayerKeys.has(b.layerKey),
  ).length;

  const flaggedLabels: string[] = [];
  if (heritage?.status === 'FLAGGED') {
    flaggedLabels.push('Heritage');
  }
  if (schools?.status === 'FLAGGED') {
    flaggedLabels.push('Schools');
  }
  if (health?.status === 'FLAGGED') {
    flaggedLabels.push('Health');
  }

  if (sensitive.length < 3 || unavailableCount > 0 || truncatedClearCount > 0) {
    const rationaleParts: string[] = [];
    if (flaggedLabels.length > 0) {
      rationaleParts.push(`Sensitive buffer intersections flagged: ${flaggedLabels.join(', ')}.`);
    }
    if (sensitive.length === 0 || unavailableCount === sensitive.length) {
      rationaleParts.push(
        'Heritage, school, and health buffer layers were unavailable; clearance cannot be confirmed.',
      );
    } else if (unavailableCount > 0) {
      rationaleParts.push(
        `${unavailableCount} sensitive-receptor buffer layer(s) unavailable; clearance cannot be confirmed.`,
      );
    }
    if (truncatedClearCount > 0) {
      rationaleParts.push(
        `${truncatedClearCount} sensitive-receptor buffer layer(s) truncated at pagination limit; clearance cannot be confirmed.`,
      );
    }
    return {
      score: null,
      weight,
      status: 'UNKNOWN',
      rationale: rationaleParts.join(' '),
    };
  }

  let pts = 100;
  if (heritage?.status === 'FLAGGED') {
    pts -= 40;
  }
  if (schools?.status === 'FLAGGED') {
    pts -= 35;
  }
  if (health?.status === 'FLAGGED') {
    pts -= 35;
  }

  const clamped = Math.max(0, Math.min(100, pts));
  const status: SitingSubScore['status'] =
    flaggedLabels.length > 0 ? (clamped <= 40 ? 'CONSTRAINED' : 'CONDITIONAL') : 'CLEAR';

  const rationale =
    flaggedLabels.length > 0
      ? `Sensitive buffer intersections flagged: ${flaggedLabels.join(', ')}.`
      : 'No heritage, school, or health buffer intersections detected within configured radii.';

  return { score: clamped, weight, status, rationale };
}

function buildScorecard(
  profile: InfrastructureAssetProfile,
  substationSummary: SitingSubstationSummary,
  statutory: SitingStatutoryAssessment,
  buffers: SpatialBufferCheckResult[],
  truncatedLayerKeys: ReadonlySet<BufferLayerKey>,
): SitingScorecard {
  const { weights } = PROFILE_CONFIGS[profile];
  const roadBuffer = buffers.find((b) => b.layerKey === 'roadCenterline')!;

  const gridHeadroom = scoreGridHeadroom(substationSummary, weights.gridHeadroom);
  const statutoryConsent = scoreStatutoryConsent(statutory, weights.statutoryConsent);
  const roadAccess = scoreRoadAccess(roadBuffer, weights.roadAccess);
  const bufferClearance = scoreBufferClearance(
    buffers,
    weights.bufferClearance,
    truncatedLayerKeys,
  );

  // Fail-closed weighted composite: unknown (null) sub-scores contribute 0.
  const weightedSum =
    (gridHeadroom.score ?? 0) * gridHeadroom.weight +
    (statutoryConsent.score ?? 0) * statutoryConsent.weight +
    (roadAccess.score ?? 0) * roadAccess.weight +
    (bufferClearance.score ?? 0) * bufferClearance.weight;
  const compositeScore = Math.round(Math.max(0, Math.min(100, weightedSum)));

  const gridMapped =
    substationSummary.evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY';
  const headroomClearBadgeAllowed =
    gridMapped && gridHeadroom.status === 'CLEAR';

  const hasSensitiveFlag = buffers.some(
    (b) => SENSITIVE_BUFFER_LAYER_KEYS.has(b.layerKey) && b.status === 'FLAGGED',
  );
  const hasRequiredUnavailableLayer = buffers.some(
    (b) => REQUIRED_BUFFER_LAYER_KEYS.has(b.layerKey) && b.status === 'UNAVAILABLE',
  );
  const hasTruncatedClearSensitiveLayer = buffers.some(
    (b) =>
      SENSITIVE_BUFFER_LAYER_KEYS.has(b.layerKey) &&
      b.status === 'CLEAR' &&
      truncatedLayerKeys.has(b.layerKey),
  );

  let verdict: SitingVerdict;
  if (statutory.regulatoryStatus === 'REZONING_REQUIRED') {
    verdict = 'BLOCKED';
  } else if (!gridMapped || hasRequiredUnavailableLayer || hasTruncatedClearSensitiveLayer) {
    verdict = 'INCOMPLETE_DATA';
  } else if (
    statutory.regulatoryStatus === 'CONSENT_REQUIRED' ||
    hasSensitiveFlag ||
    compositeScore < 70
  ) {
    verdict = 'CONSENT_REQUIRED';
  } else {
    verdict = 'PASS';
  }

  return {
    compositeScore,
    verdict,
    headroomClearBadgeAllowed,
    subScores: {
      gridHeadroom,
      statutoryConsent,
      roadAccess,
      bufferClearance,
    },
  };
}

/**
 * Screens a Cape Town parcel for 5G Mast, EV Fast-Charging Hub, or Grid-Scale
 * BESS siting feasibility by joining live CoCT substation capacity, DMS 2015
 * zoning & Item 130 rules, and ODP spatial buffer layers.
 */
export async function screenParcelInfrastructureSiting(
  request: InfrastructureSitingRequest,
  deps: InfrastructureSitingDependencies = {},
): Promise<InfrastructureSitingResult> {
  const coords = extractValidLngLat(request.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new InfrastructureSitingInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    );
  }

  if (!isInfrastructureAssetProfile(request.profile)) {
    throw new InfrastructureSitingInputError(
      `Unsupported infrastructure asset profile "${String(request.profile)}". Expected one of: ${VALID_INFRASTRUCTURE_PROFILES.join(', ')}.`,
    );
  }

  const parcelSg26 =
    typeof request.parcelSg26 === 'string' && request.parcelSg26.trim() !== ''
      ? request.parcelSg26.trim()
      : null;

  const nowDate = (deps.now ?? (() => new Date()))();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_BUFFER_TIMEOUT_MS;
  const config = PROFILE_CONFIGS[request.profile];
  const gridQueryFn = deps.gridCapacityQueryFn ?? queryGridCapacity;

  const bufferLayerKeys: BufferLayerKey[] = [
    'electricitySubstations',
    'roadCenterline',
    'heritage',
    'schools',
    'health',
  ];

  const nowMs = nowDate.getTime();
  const [gridCapacity, ...bufferOutcomes] = await Promise.all([
    gridQueryFn(
      { coordinates: coords, parcelSg26 },
      {
        fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
        ...(deps.gridCapacityDeps ?? {}),
      },
    ),
    ...bufferLayerKeys.map((layerKey) =>
      querySpatialBufferLayer(
        layerKey,
        coords,
        config.radiiMeters[layerKey],
        fetchImpl,
        timeoutMs,
        nowMs,
      ),
    ),
  ]);

  const buffers = bufferOutcomes.map((outcome) => outcome.result);
  const truncatedLayerKeys = new Set<BufferLayerKey>(
    bufferOutcomes
      .filter((outcome) => outcome.truncated)
      .map((outcome) => outcome.result.layerKey),
  );

  const substationSummary = summarizeSubstation(gridCapacity);
  const statutory = evaluateStatutory(request.profile, request.zoningCode);
  const scorecard = buildScorecard(
    request.profile,
    substationSummary,
    statutory,
    buffers,
    truncatedLayerKeys,
  );

  const unmappedSupplyNoteApplied =
    gridCapacity.evidenceTier !== 'TIER_1_OFFICIAL_GRID_CAPACITY';
  const gridSupplyNote = unmappedSupplyNoteApplied
    ? GRID_UNMAPPED_SUPPLY_NOTE
    : GRID_MAPPED_SUPPLY_NOTE;

  const partialWarnings: string[] = [];
  if (gridCapacity.provenance.partialWarning) {
    partialWarnings.push(gridCapacity.provenance.partialWarning);
  }
  if (gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    partialWarnings.push(
      `Electricity capacity register unavailable (${gridCapacity.unavailableReason ?? 'upstream_error'}).`,
    );
  }
  for (const outcome of bufferOutcomes) {
    if (outcome.result.status === 'UNAVAILABLE') {
      partialWarnings.push(outcome.result.note);
    } else if (outcome.truncationWarning) {
      partialWarnings.push(outcome.truncationWarning);
    }
  }

  return {
    profile: request.profile,
    profileLabel: config.label,
    coordinates: coords,
    parcelSg26,
    scorecard,
    substationSummary,
    gridCapacity,
    statutory,
    buffers,
    notices: {
      statutoryDisclaimer: STATUTORY_DISCLAIMER,
      gridCapacityNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      gridSupplyNote,
      unmappedSupplyNoteApplied,
    },
    provenance: {
      evaluatedAt: nowDate.toISOString(),
      sourcesQueried: [
        ...gridCapacity.provenance.sourcesQueried,
        ...buffers.map((b) => b.sourceUrl),
      ],
      partialWarnings,
    },
  };
}
