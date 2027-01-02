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
 *   - Cache siting results in a bounded two-tier TTL cache (15m healthy / 30s
 *     degraded) with in-flight request coalescing.
 *   - Never invent missing MVA, spare breaker, or distance values (null/unknown).
 *
 * ARCHITECTURE ROLE:
 *   Framework-free service shared by Express route
 *   POST /api/infrastructure/siting-screen and agent-core tool
 *   `infrastructure_siting_screen`.
 *
 * KEY ELEMENTS:
 *   - screenParcelInfrastructureSiting()
 *   - clearInfrastructureSitingCache()
 *   - InfrastructureSitingInputError
 *   - VALID_INFRASTRUCTURE_PROFILES
 *   - isInfrastructureAssetProfile()
 *
 * DEPENDENCIES:
 *   - @turf/bbox, @turf/distance, @turf/helpers
 *   - ../../utils/coordinateGuards
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - ../../agent-core/tools/spatialBuffer (spatialBufferTool)
 *   - ../coctOdpQueryClient (createTwoTierTtlCache, DEGRADED_CACHE_TTL_MS)
 *   - ./gridCapacityService
 *   - ../permitwise/dms2015Registry
 *   - ../../types/infrastructureSiting
 *
 * DATA FLOW:
 *   Input: InfrastructureSitingRequest + optional InfrastructureSitingDependencies
 *   Output: InfrastructureSitingResult (scorecard, grid capacity, statutory, buffers, notices)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 *   - 2027-01-01: Added bounded two-tier TTL cache (15m healthy / 30s degraded)
 *                 and in-flight request coalescing via createTwoTierTtlCache.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports.
 *   - Fail closed whenever grid capacity is NO_MAPPED_CAPACITY_ZONE or UPSTREAM_UNAVAILABLE.
 * ============================================================
 */

import bbox from '@turf/bbox';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { COCT_ODP_LAYERS } from '../../registry/gisEndpoints';
import {
  spatialBufferTool,
  type SpatialBufferOutput,
} from '../../agent-core/tools/spatialBuffer';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
} from '../coctOdpQueryClient';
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

const BUFFER_LAYER_META: Record<
  BufferLayerKey,
  { label: string; url: string; kind: 'sensitive' | 'access' | 'context' }
> = {
  electricitySubstations: {
    label: 'CoCT Electricity Substations',
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    kind: 'context',
  },
  roadCenterline: {
    label: 'CoCT Road Centerline',
    url: COCT_ODP_LAYERS.roadCenterline.url,
    kind: 'access',
  },
  heritage: {
    label: 'Heritage Protection & Inventory',
    url: COCT_ODP_LAYERS.heritage.url,
    kind: 'sensitive',
  },
  schools: {
    label: 'Schools (TMIP Sensitive Receptor)',
    url: COCT_ODP_LAYERS.schools.url,
    kind: 'sensitive',
  },
  health: {
    label: 'Health Facilities (TMIP Sensitive Receptor)',
    url: COCT_ODP_LAYERS.health.url,
    kind: 'sensitive',
  },
};

const DEFAULT_BUFFER_TIMEOUT_MS = 8_000;
const MAX_BUFFER_RESPONSE_BYTES = 1_500_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;

const sitingCache = createTwoTierTtlCache<InfrastructureSitingResult>({
  healthyTtlMs: CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

export function clearInfrastructureSitingCache(): void {
  sitingCache.clear();
}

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

function extractNearestDistanceMeters(
  center: [number, number],
  features: EsriFeature[],
): number | null {
  const origin = point(center);
  let minMeters: number | null = null;

  const inspectCoord = (lng: unknown, lat: unknown): void => {
    if (
      typeof lng !== 'number' ||
      typeof lat !== 'number' ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    ) {
      return;
    }
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return;
    const d = distance(origin, point([lng, lat]), { units: 'meters' });
    if (Number.isFinite(d) && (minMeters === null || d < minMeters)) {
      minMeters = d;
    }
  };

  for (const feature of features) {
    const geom = feature.geometry;
    if (!geom) continue;
    if (typeof geom.x === 'number' && typeof geom.y === 'number') {
      inspectCoord(geom.x, geom.y);
    }
    if (Array.isArray(geom.paths)) {
      for (const path of geom.paths) {
        for (const coord of path) {
          if (Array.isArray(coord) && coord.length >= 2) {
            inspectCoord(coord[0], coord[1]);
          }
        }
      }
    }
    if (Array.isArray(geom.rings)) {
      for (const ring of geom.rings) {
        for (const coord of ring) {
          if (Array.isArray(coord) && coord.length >= 2) {
            inspectCoord(coord[0], coord[1]);
          }
        }
      }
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
): Promise<SpatialBufferCheckResult> {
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
      layerKey,
      label: meta.label,
      radiusMeters,
      status: 'UNAVAILABLE',
      featureCount: null,
      nearestDistanceM: null,
      note: 'Spatial buffer geometry could not be computed.',
      sourceUrl: meta.url,
    };
  }

  const [minLng, minLat, maxLng, maxLat] = bbox(
    bufferFeature as unknown as Feature<Polygon | MultiPolygon>,
  );

  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${minLng},${minLat},${maxLng},${maxLat}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'true',
    outFields: 'OBJECTID',
    resultRecordCount: '25',
    f: 'json',
  });

  const url = `${meta.url}/query?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: `${meta.label} layer returned HTTP ${res.status}; buffer status unknown.`,
        sourceUrl: meta.url,
      };
    }

    const text = await res.text();
    if (text.length > MAX_BUFFER_RESPONSE_BYTES) {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: `${meta.label} response exceeded size limit; buffer status unknown.`,
        sourceUrl: meta.url,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: `${meta.label} returned non-JSON payload; buffer status unknown.`,
        sourceUrl: meta.url,
      };
    }

    const payload = parsed as { error?: unknown; features?: unknown };
    if (!payload || typeof payload !== 'object' || payload.error || !Array.isArray(payload.features)) {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: 'UNAVAILABLE',
        featureCount: null,
        nearestDistanceM: null,
        note: `${meta.label} layer returned an upstream error; buffer status unknown.`,
        sourceUrl: meta.url,
      };
    }

    const features = payload.features as EsriFeature[];
    const count = features.length;
    const nearestDistanceM =
      count > 0 ? extractNearestDistanceMeters(center, features) : null;

    if (meta.kind === 'sensitive') {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: count > 0 ? 'FLAGGED' : 'CLEAR',
        featureCount: count,
        nearestDistanceM,
        note:
          count > 0
            ? `${count} feature(s) detected within ${radiusMeters}m buffer; requires statutory mitigation / consent review.`
            : `No intersecting features detected within ${radiusMeters}m buffer.`,
        sourceUrl: meta.url,
      };
    }

    if (meta.kind === 'access') {
      return {
        layerKey,
        label: meta.label,
        radiusMeters,
        status: count > 0 ? 'PRESENT' : 'FLAGGED',
        featureCount: count,
        nearestDistanceM,
        note:
          count > 0
            ? `${count} road centerline segment(s) within ${radiusMeters}m buffer.`
            : `No mapped road centerline detected within ${radiusMeters}m buffer; vehicular access may be constrained.`,
        sourceUrl: meta.url,
      };
    }

    return {
      layerKey,
      label: meta.label,
      radiusMeters,
      status: count > 0 ? 'PRESENT' : 'CLEAR',
      featureCount: count,
      nearestDistanceM,
      note:
        count > 0
          ? `${count} CoCT substation feature(s) located within ${radiusMeters}m.`
          : `No CoCT substation point located within ${radiusMeters}m.`,
      sourceUrl: meta.url,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      layerKey,
      label: meta.label,
      radiusMeters,
      status: 'UNAVAILABLE',
      featureCount: null,
      nearestDistanceM: null,
      note: isTimeout
        ? `${meta.label} query timed out; buffer status unknown.`
        : `${meta.label} layer unreachable; buffer status unknown.`,
      sourceUrl: meta.url,
    };
  } finally {
    clearTimeout(timer);
  }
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
): SitingSubScore {
  const heritage = buffers.find((b) => b.layerKey === 'heritage');
  const schools = buffers.find((b) => b.layerKey === 'schools');
  const health = buffers.find((b) => b.layerKey === 'health');
  const sensitive = [heritage, schools, health].filter(
    (b): b is SpatialBufferCheckResult => Boolean(b),
  );

  const unavailableCount = sensitive.filter((b) => b.status === 'UNAVAILABLE').length;
  if (sensitive.length === 0 || unavailableCount === sensitive.length) {
    return {
      score: null,
      weight,
      status: 'UNKNOWN',
      rationale: 'Heritage, school, and health buffer layers were unavailable; clearance cannot be confirmed.',
    };
  }

  let pts = 100;
  const flaggedLabels: string[] = [];
  if (heritage?.status === 'FLAGGED') {
    pts -= 40;
    flaggedLabels.push('Heritage');
  }
  if (schools?.status === 'FLAGGED') {
    pts -= 35;
    flaggedLabels.push('Schools');
  }
  if (health?.status === 'FLAGGED') {
    pts -= 35;
    flaggedLabels.push('Health');
  }
  pts -= unavailableCount * 15;

  const clamped = Math.max(0, Math.min(100, pts));
  let status: SitingSubScore['status'] = 'CLEAR';
  if (flaggedLabels.length > 0) {
    status = clamped <= 40 ? 'CONSTRAINED' : 'CONDITIONAL';
  } else if (unavailableCount > 0) {
    status = 'UNKNOWN';
  }

  const rationale =
    flaggedLabels.length > 0
      ? `Sensitive buffer intersections flagged: ${flaggedLabels.join(', ')}.`
      : unavailableCount > 0
        ? `${unavailableCount} sensitive-receptor buffer layer(s) unavailable; partial clearance only.`
        : 'No heritage, school, or health buffer intersections detected within configured radii.';

  return { score: clamped, weight, status, rationale };
}

function buildScorecard(
  profile: InfrastructureAssetProfile,
  substationSummary: SitingSubstationSummary,
  statutory: SitingStatutoryAssessment,
  buffers: SpatialBufferCheckResult[],
): SitingScorecard {
  const { weights } = PROFILE_CONFIGS[profile];
  const roadBuffer = buffers.find((b) => b.layerKey === 'roadCenterline')!;

  const gridHeadroom = scoreGridHeadroom(substationSummary, weights.gridHeadroom);
  const statutoryConsent = scoreStatutoryConsent(statutory, weights.statutoryConsent);
  const roadAccess = scoreRoadAccess(roadBuffer, weights.roadAccess);
  const bufferClearance = scoreBufferClearance(buffers, weights.bufferClearance);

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
    (b) =>
      (b.layerKey === 'heritage' || b.layerKey === 'schools' || b.layerKey === 'health') &&
      b.status === 'FLAGGED',
  );
  const hasUnavailableLayer = buffers.some((b) => b.status === 'UNAVAILABLE');

  let verdict: SitingVerdict;
  if (statutory.regulatoryStatus === 'REZONING_REQUIRED') {
    verdict = 'BLOCKED';
  } else if (!gridMapped) {
    verdict = 'INCOMPLETE_DATA';
  } else if (hasUnavailableLayer && compositeScore < 70) {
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
  const nowMs = nowDate.getTime();
  const normalizedZoning =
    typeof request.zoningCode === 'string' && request.zoningCode.trim() !== ''
      ? request.zoningCode.trim().toUpperCase()
      : 'UNMAPPED';
  const cacheKey = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}|${request.profile}|${normalizedZoning}`;

  const cached = sitingCache.get(cacheKey, nowMs);
  if (cached) {
    return {
      ...cached,
      parcelSg26,
      gridCapacity: { ...cached.gridCapacity, parcelSg26 },
    };
  }

  const existing = sitingCache.getInFlight(cacheKey);
  if (existing) {
    const shared = await existing;
    return {
      ...shared,
      parcelSg26,
      gridCapacity: { ...shared.gridCapacity, parcelSg26 },
    };
  }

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

  const task = (async (): Promise<InfrastructureSitingResult> => {
    const [gridCapacity, ...buffers] = await Promise.all([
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
        ),
      ),
    ]);

    const substationSummary = summarizeSubstation(gridCapacity);
    const statutory = evaluateStatutory(request.profile, request.zoningCode);
    const scorecard = buildScorecard(
      request.profile,
      substationSummary,
      statutory,
      buffers,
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
    for (const buf of buffers) {
      if (buf.status === 'UNAVAILABLE') {
        partialWarnings.push(buf.note);
      }
    }

    const result: InfrastructureSitingResult = {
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

    const degraded =
      partialWarnings.length > 0 ||
      buffers.some((buf) => buf.status === 'UNAVAILABLE') ||
      gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE';
    sitingCache.set(cacheKey, result, nowMs, { degraded });
    return result;
  })();

  sitingCache.setInFlight(cacheKey, task);
  try {
    return await task;
  } finally {
    sitingCache.deleteInFlight(cacheKey);
  }
}
