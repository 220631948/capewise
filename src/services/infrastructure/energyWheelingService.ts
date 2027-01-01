/**
 * ============================================================
 * FILE: src/services/infrastructure/energyWheelingService.ts
 * PURPOSE:
 *   Framework-free domain service for City of Cape Town Municipal Energy
 *   Wheeling & IPP Offtaker screening. Joins live Electricity Supply Authority
 *   polygons (ODP_SPLIT_1/FeatureServer/3) with Electrical Grid Capacity
 *   (ODP_SPLIT_12/FeatureServer/36 & 37), computes Large User LV/MV/HV TOU
 *   wheeling net-savings with VAT reconciliation, and ranks suburb load clusters.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0].
 *   - Query ODP_SPLIT_1/FeatureServer/3 with failover from citymaps to esapqa
 *     and 15-minute TTL caching + in-flight coalescing.
 *   - Preserve distributor neutrality: leave applicableDistributor null whenever
 *     the supply-authority layer is unreachable or returns no polygon.
 *   - Block CoCT municipal wheeling eligibility when SUPPLY_AUTHORITY is Eskom.
 *   - Compute deterministic Large User TOU baseline vs wheeled PPA + municipal
 *     use-of-system charges while enforcing VAT reconciliation via reconcileTariffVat.
 *   - Rank Cape Town suburbs by historical kWh demand alongside substation headroom.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TS domain service shared by Express routes, agent-core tools, and UI.
 *   Strictly free of Express, Firebase, and Node Buffer-only imports.
 *
 * KEY ELEMENTS:
 *   - querySupplyAuthority(), clearSupplyAuthorityCache(), extractSupplyAuthorityAttribute()
 *   - screenEnergyWheeling()
 *   - calculateWheelingTariffSavings()
 *   - rankSuburbLoadClusters()
 *   - EnergyWheelingInputError
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards
 *   - ./gridCapacityService
 *   - ../solar/tariffPlanStore
 *   - ../../types/energyWheeling
 *   - ../../types/solarDispatch
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [lng, lat], tariff/PPA assumptions, or suburb billing inputs
 *   Output: Verified supply authority, wheeling eligibility, savings breakdown,
 *     and ranked suburb load clusters
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports.
 *   - Never fabricate capacity, billing, or tariff values on upstream failure.
 *   - Keep statutory caveats explicit: indicative planning screens only.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import {
  queryGridCapacity,
  type GridCapacityDependencies,
} from './gridCapacityService';
import {
  getCoctLargeUserTouPlan,
  reconcileTariffVat,
} from '../solar/tariffPlanStore';
import type { GridCapacityResult } from '../../types/gridCapacity';
import type {
  DistributorBranch,
  LargeUserVoltageLevel,
  TariffPlan,
} from '../../types/solarDispatch';
import type {
  AmiMeterChecklistItem,
  EnergyWheelingScreeningResult,
  SubstationHeadroomSummary,
  SuburbLoadClusterInput,
  SuburbLoadClusterRecord,
  SupplyAuthorityCode,
  SupplyAuthorityResult,
  WheelingEligibilityStatus,
  WheelingTariffCalculationInput,
  WheelingTariffCalculationResult,
} from '../../types/energyWheeling';

export const ODP_SPLIT_1_HOSTS = [
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer',
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer',
] as const;

const SUPPLY_AUTHORITY_LAYER_ID = 3;
const SUPPLY_AUTHORITY_OUT_FIELDS = 'OBJECTID,SUPPLY_AUTHORITY';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;
const VAT_RATE = 0.15;

export const ENERGY_WHEELING_STATUTORY_NOTICE =
  'Published grid capacity, supply-authority boundaries, and energy wheeling eligibility outputs are indicative planning screens only. ' +
  'They do not constitute a formal City of Cape Town wheeling agreement, tariff migration approval, or network capacity reservation. ' +
  'Confirm distributor boundaries, AMI metering compliance, and feeder capacity directly with the City of Cape Town Energy Directorate before financial commitment.';

export class EnergyWheelingInputError extends Error {
  public readonly code = 'INVALID_WHEELING_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'EnergyWheelingInputError';
  }
}

export interface SupplyAuthorityDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  hosts?: readonly string[];
}

export interface EnergyWheelingDependencies {
  supplyAuthorityDeps?: SupplyAuthorityDependencies;
  gridCapacityDeps?: GridCapacityDependencies;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export interface SupplyAuthorityQuery {
  coordinates: [number, number] | { lng: number; lat: number } | null | undefined;
  parcelSg26?: string | null;
}

export interface EnergyWheelingQuery extends SupplyAuthorityQuery {
  notifiedMaxDemandKva?: number | null;
  hasAmiMeter?: boolean | null;
}

interface CacheEntry {
  expiresAt: number;
  value: SupplyAuthorityResult;
}

const supplyCache = new Map<string, CacheEntry>();
const supplyInFlight = new Map<string, Promise<SupplyAuthorityResult>>();

export function clearSupplyAuthorityCache(): void {
  supplyCache.clear();
  supplyInFlight.clear();
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundRate(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Extracts and normalizes the SUPPLY_AUTHORITY attribute from an Esri feature
 * returned by ODP_SPLIT_1/FeatureServer/3.
 */
export function extractSupplyAuthorityAttribute(
  attributes: Record<string, unknown> | undefined | null,
): {
  supplyAuthority: SupplyAuthorityCode;
  rawSupplyAuthority: string | null;
  applicableDistributor: DistributorBranch | null;
  objectId: number | null;
} {
  const attrs = attributes ?? {};
  const rawCandidate =
    attrs.SUPPLY_AUTHORITY ??
    attrs.supply_authority ??
    attrs.Supply_Authority ??
    attrs.AUTHORITY;
  const raw =
    typeof rawCandidate === 'string' && rawCandidate.trim().length > 0
      ? rawCandidate.trim()
      : null;
  const objectId = toFiniteNumber(attrs.OBJECTID ?? attrs.objectid);

  if (!raw) {
    return {
      supplyAuthority: 'UNKNOWN',
      rawSupplyAuthority: null,
      applicableDistributor: null,
      objectId,
    };
  }

  const normalized = raw.toUpperCase();
  if (
    normalized === 'CCT' ||
    normalized.includes('CITY OF CAPE TOWN') ||
    normalized.includes('COCT') ||
    normalized.startsWith('CCT')
  ) {
    return {
      supplyAuthority: 'CCT',
      rawSupplyAuthority: raw,
      applicableDistributor: 'CITY_OF_CAPE_TOWN',
      objectId,
    };
  }

  if (normalized.includes('ESKOM')) {
    return {
      supplyAuthority: 'ESKOM',
      rawSupplyAuthority: raw,
      applicableDistributor: 'ESKOM_DIRECT',
      objectId,
    };
  }

  return {
    supplyAuthority: 'UNKNOWN',
    rawSupplyAuthority: raw,
    applicableDistributor: null,
    objectId,
  };
}

interface RawEsriFeature {
  attributes?: Record<string, unknown>;
}

interface SupplyLayerOutcome {
  ok: boolean;
  features: RawEsriFeature[];
  hostUsed: string | null;
  reason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

async function querySupplyAuthorityLayerWithFailover(
  coords: [number, number],
  deps: Required<Pick<SupplyAuthorityDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
): Promise<SupplyLayerOutcome> {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${coords[0]},${coords[1]}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'false',
    outFields: SUPPLY_AUTHORITY_OUT_FIELDS,
    f: 'json',
  });

  let lastReason: 'timeout' | 'upstream_error' | 'invalid_response' = 'upstream_error';
  for (const host of deps.hosts) {
    const url = `${host}/${SUPPLY_AUTHORITY_LAYER_ID}/query?${params.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
    try {
      const res = await deps.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        lastReason = 'upstream_error';
        continue;
      }
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        lastReason = 'invalid_response';
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastReason = 'invalid_response';
        continue;
      }
      if (!json || typeof json !== 'object') {
        lastReason = 'invalid_response';
        continue;
      }
      const payload = json as { error?: unknown; features?: unknown };
      if (payload.error) {
        lastReason = 'upstream_error';
        continue;
      }
      if (!Array.isArray(payload.features)) {
        lastReason = 'invalid_response';
        continue;
      }
      return {
        ok: true,
        features: payload.features as RawEsriFeature[],
        hostUsed: host,
      };
    } catch (err) {
      lastReason =
        err instanceof Error && err.name === 'AbortError'
          ? 'timeout'
          : 'upstream_error';
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, features: [], hostUsed: null, reason: lastReason };
}

function evictSupplyCacheIfFull(): void {
  if (supplyCache.size < CACHE_MAX_ENTRIES) return;
  const oldest = supplyCache.keys().next().value;
  if (oldest !== undefined) supplyCache.delete(oldest);
}

/**
 * Queries City of Cape Town Electricity Supply Authority polygons
 * (ODP_SPLIT_1/FeatureServer/3) for an EPSG:4326 [lng, lat] point.
 */
export async function querySupplyAuthority(
  query: SupplyAuthorityQuery,
  deps: SupplyAuthorityDependencies = {},
): Promise<SupplyAuthorityResult> {
  const coords = extractValidLngLat(query.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new EnergyWheelingInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    );
  }

  const parcelSg26 =
    typeof query.parcelSg26 === 'string' && query.parcelSg26.trim() !== ''
      ? query.parcelSg26.trim()
      : null;

  const nowDate = (deps.now ?? (() => new Date()))();
  const key = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}`;
  const cached = supplyCache.get(key);
  if (cached && cached.expiresAt > nowDate.getTime()) {
    return { ...cached.value, parcelSg26 };
  }

  const existing = supplyInFlight.get(key);
  if (existing) {
    const shared = await existing;
    return { ...shared, parcelSg26 };
  }

  const resolvedDeps = {
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    hosts: deps.hosts ?? ODP_SPLIT_1_HOSTS,
  };

  const task = (async (): Promise<SupplyAuthorityResult> => {
    const outcome = await querySupplyAuthorityLayerWithFailover(coords, resolvedDeps);
    const retrievedAt = nowDate.toISOString();
    const baseProvenance = {
      dataset: 'Electricity Supply Authority Polygons',
      datasetId: 'DATA-044' as const,
      attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt,
      sourceLayer: 'ODP_SPLIT_1/FeatureServer/3',
      hostUsed: outcome.hostUsed,
    };

    if (!outcome.ok) {
      return {
        evidenceTier: 'UPSTREAM_UNAVAILABLE',
        coordinates: coords,
        parcelSg26,
        supplyAuthority: 'UNKNOWN',
        rawSupplyAuthority: null,
        applicableDistributor: null,
        objectId: null,
        provenance: baseProvenance,
        unavailableReason: outcome.reason ?? 'upstream_error',
      };
    }

    if (outcome.features.length === 0) {
      const unmappedResult: SupplyAuthorityResult = {
        evidenceTier: 'NO_MAPPED_SUPPLY_POLYGON',
        coordinates: coords,
        parcelSg26,
        supplyAuthority: 'UNKNOWN',
        rawSupplyAuthority: null,
        applicableDistributor: null,
        objectId: null,
        provenance: baseProvenance,
      };
      evictSupplyCacheIfFull();
      supplyCache.set(key, {
        expiresAt: nowDate.getTime() + CACHE_TTL_MS,
        value: unmappedResult,
      });
      return unmappedResult;
    }

    const extracted = extractSupplyAuthorityAttribute(outcome.features[0]?.attributes);
    const result: SupplyAuthorityResult = {
      evidenceTier: 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY',
      coordinates: coords,
      parcelSg26,
      supplyAuthority: extracted.supplyAuthority,
      rawSupplyAuthority: extracted.rawSupplyAuthority,
      applicableDistributor: extracted.applicableDistributor,
      objectId: extracted.objectId,
      provenance: baseProvenance,
    };

    evictSupplyCacheIfFull();
    supplyCache.set(key, {
      expiresAt: nowDate.getTime() + CACHE_TTL_MS,
      value: result,
    });
    return result;
  })();

  supplyInFlight.set(key, task);
  try {
    return await task;
  } finally {
    supplyInFlight.delete(key);
  }
}

function summarizeSubstationHeadroom(grid: GridCapacityResult): SubstationHeadroomSummary {
  const dx = grid.distributionZones[0] ?? null;
  const tx = grid.transmissionZones[0] ?? null;

  if (dx) {
    const installedMva = dx.installedMva;
    const firmMva = dx.firmMva ?? dx.firmNumeric;
    const estimatedHeadroomMva =
      installedMva !== null && firmMva !== null
        ? Math.max(0, Math.round((installedMva - firmMva) * 10) / 10)
        : firmMva;

    return {
      nearestSubstationName: dx.mainSubstation ?? tx?.substation ?? null,
      voltageLabel: dx.voltageLabel ?? (tx?.voltageKv ? `${tx.voltageKv} kV` : null),
      voltageKv: dx.voltageKv ?? tx?.voltageKv ?? null,
      installedMva,
      firmMva,
      estimatedHeadroomMva,
      spareBreakers: dx.spareBreakers ?? tx?.spareBreakers ?? null,
      spareCapacityFlag: dx.spareCapacityFlag,
      assessmentYear: dx.assessmentYear ?? tx?.assessmentYear ?? null,
      zoneCount: grid.distributionZones.length + grid.transmissionZones.length,
    };
  }

  if (tx) {
    return {
      nearestSubstationName: tx.substation,
      voltageLabel: tx.voltageKv !== null ? `${tx.voltageKv} kV` : null,
      voltageKv: tx.voltageKv,
      installedMva: tx.installedMva,
      firmMva: null,
      estimatedHeadroomMva: tx.installedMva,
      spareBreakers: tx.spareBreakers,
      spareCapacityFlag: null,
      assessmentYear: tx.assessmentYear,
      zoneCount: grid.transmissionZones.length,
    };
  }

  return {
    nearestSubstationName: null,
    voltageLabel: null,
    voltageKv: null,
    installedMva: null,
    firmMva: null,
    estimatedHeadroomMva: null,
    spareBreakers: null,
    spareCapacityFlag: null,
    assessmentYear: null,
    zoneCount: 0,
  };
}

function resolveRecommendedVoltageLevel(
  headroom: SubstationHeadroomSummary,
  notifiedMaxDemandKva?: number | null,
): LargeUserVoltageLevel {
  if (typeof notifiedMaxDemandKva === 'number' && Number.isFinite(notifiedMaxDemandKva)) {
    if (notifiedMaxDemandKva >= 2000) return 'HV';
    if (notifiedMaxDemandKva >= 500) return 'MV';
    return 'LV';
  }
  if (headroom.voltageKv !== null && headroom.voltageKv >= 66) return 'HV';
  if (headroom.voltageKv !== null && headroom.voltageKv >= 11) return 'MV';
  return 'MV';
}

function buildAmiChecklist(
  supplyAuthority: SupplyAuthorityCode,
  hasAmiMeter: boolean | null | undefined,
  recommendedPlan: TariffPlan | null,
  substationHeadroom: SubstationHeadroomSummary,
): AmiMeterChecklistItem[] {
  const isEskom = supplyAuthority === 'ESKOM';
  const isUnknown = supplyAuthority === 'UNKNOWN';

  return [
    {
      id: 'supply-authority',
      label: 'City of Cape Town Distribution Area',
      required: true,
      status: isEskom ? 'blocked' : isUnknown ? 'unverified' : 'met',
      detail: isEskom
        ? 'Parcel falls inside an Eskom direct-supply area; City of Cape Town municipal wheeling rules do not apply.'
        : isUnknown
          ? 'Supply authority could not be verified from municipal boundary polygons.'
          : 'Parcel lies inside the City of Cape Town electricity distribution area.',
    },
    {
      id: 'tou-tariff-migration',
      label: 'Large User Time-of-Use (TOU) Tariff',
      required: true,
      status: isEskom ? 'blocked' : recommendedPlan ? 'action_required' : 'unverified',
      detail: recommendedPlan
        ? `Qualifies for ${recommendedPlan.tariffName} (${recommendedPlan.effectiveFiscalYear}); confirm customer tariff migration.`
        : 'Confirm commercial Large User LV, MV, or HV Time-of-Use tariff eligibility.',
    },
    {
      id: 'ami-smart-meter',
      label: 'Bi-Directional AMI Interval Meter',
      required: true,
      status: isEskom
        ? 'blocked'
        : hasAmiMeter === true
          ? 'met'
          : hasAmiMeter === false
            ? 'action_required'
            : 'unverified',
      detail:
        hasAmiMeter === true
          ? 'AMI half-hourly interval metering confirmed ready for municipal wheeling settlement.'
          : 'Half-hourly AMI smart meter installation and remote reading commissioning are required prior to wheeling start.',
    },
    {
      id: 'substation-headroom',
      label: 'Substation Feeder & Capacity Check',
      required: true,
      status: isEskom
        ? 'blocked'
        : substationHeadroom.zoneCount > 0 &&
            (substationHeadroom.spareBreakers === null || substationHeadroom.spareBreakers > 0)
          ? 'met'
          : 'action_required',
      detail:
        substationHeadroom.nearestSubstationName !== null
          ? `Mapped to ${substationHeadroom.nearestSubstationName} (${substationHeadroom.voltageLabel ?? 'voltage unrecorded'}). Confirm feeder allocation via engineering enquiry.`
          : 'No mapped City substation capacity zone intersected; submit a formal network enquiry.',
    },
  ];
}

/**
 * Joins Supply Authority lookup with Electrical Grid Capacity to produce a full
 * municipal wheeling eligibility screen.
 */
export async function screenEnergyWheeling(
  query: EnergyWheelingQuery,
  deps: EnergyWheelingDependencies = {},
): Promise<EnergyWheelingScreeningResult> {
  const coords = extractValidLngLat(query.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new EnergyWheelingInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    );
  }

  const nowFn = deps.now ?? (() => new Date());
  const supplyDeps: SupplyAuthorityDependencies = {
    fetchImpl: deps.supplyAuthorityDeps?.fetchImpl ?? deps.fetchImpl,
    now: deps.supplyAuthorityDeps?.now ?? nowFn,
    timeoutMs: deps.supplyAuthorityDeps?.timeoutMs ?? deps.timeoutMs,
    hosts: deps.supplyAuthorityDeps?.hosts,
  };
  const gridDeps: GridCapacityDependencies = {
    fetchImpl: deps.gridCapacityDeps?.fetchImpl ?? deps.fetchImpl,
    now: deps.gridCapacityDeps?.now ?? nowFn,
    timeoutMs: deps.gridCapacityDeps?.timeoutMs ?? deps.timeoutMs,
    hosts: deps.gridCapacityDeps?.hosts,
  };

  const [supplyAuthority, gridCapacity] = await Promise.all([
    querySupplyAuthority({ coordinates: coords, parcelSg26: query.parcelSg26 }, supplyDeps),
    queryGridCapacity({ coordinates: coords, parcelSg26: query.parcelSg26 }, gridDeps),
  ]);

  const substationHeadroom = summarizeSubstationHeadroom(gridCapacity);
  const evaluatedAt = nowFn().toISOString();

  // Fail-closed on upstream unavailability of supply authority
  if (supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return {
      coordinates: coords,
      parcelSg26: supplyAuthority.parcelSg26,
      eligibilityStatus: 'UNAVAILABLE',
      eligibilityHeadline: 'Supply authority register unavailable',
      eligibilityReasons: [
        'The City of Cape Town Electricity Supply Authority layer could not be reached. Wheeling eligibility was not inferred.',
      ],
      supplyAuthority,
      gridCapacity,
      recommendedVoltageLevel: null,
      recommendedTariffPlan: null,
      substationHeadroom,
      amiChecklist: buildAmiChecklist('UNKNOWN', query.hasAmiMeter, null, substationHeadroom),
      statutoryNotice: ENERGY_WHEELING_STATUTORY_NOTICE,
      evaluatedAt,
    };
  }

  // Explicit Eskom direct-supply block
  if (supplyAuthority.supplyAuthority === 'ESKOM') {
    return {
      coordinates: coords,
      parcelSg26: supplyAuthority.parcelSg26,
      eligibilityStatus: 'INELIGIBLE',
      eligibilityHeadline: 'Eskom direct-supply area — outside City of Cape Town municipal wheeling',
      eligibilityReasons: [
        'Parcel lies inside an Eskom direct-supply pocket. City of Cape Town municipal wheeling tariffs and bilateral municipal wheeling agreements do not apply.',
        'Evaluate Eskom national transmission wheeling separately under Eskom Megaflex rules.',
      ],
      supplyAuthority,
      gridCapacity,
      recommendedVoltageLevel: null,
      recommendedTariffPlan: null,
      substationHeadroom,
      amiChecklist: buildAmiChecklist('ESKOM', query.hasAmiMeter, null, substationHeadroom),
      statutoryNotice: ENERGY_WHEELING_STATUTORY_NOTICE,
      evaluatedAt,
    };
  }

  // Unmapped supply polygon -> fail-closed conditional/unavailable
  if (supplyAuthority.supplyAuthority !== 'CCT') {
    return {
      coordinates: coords,
      parcelSg26: supplyAuthority.parcelSg26,
      eligibilityStatus: 'UNAVAILABLE',
      eligibilityHeadline: 'Unverified supply authority boundary',
      eligibilityReasons: [
        'No City of Cape Town or Eskom supply-authority polygon intersected this coordinate. Confirm municipal account utility before wheeling onboarding.',
      ],
      supplyAuthority,
      gridCapacity,
      recommendedVoltageLevel: null,
      recommendedTariffPlan: null,
      substationHeadroom,
      amiChecklist: buildAmiChecklist('UNKNOWN', query.hasAmiMeter, null, substationHeadroom),
      statutoryNotice: ENERGY_WHEELING_STATUTORY_NOTICE,
      evaluatedAt,
    };
  }

  // Verified City of Cape Town supply area
  const recommendedVoltageLevel = resolveRecommendedVoltageLevel(
    substationHeadroom,
    query.notifiedMaxDemandKva,
  );
  const recommendedTariffPlan = getCoctLargeUserTouPlan(recommendedVoltageLevel);
  const amiChecklist = buildAmiChecklist(
    'CCT',
    query.hasAmiMeter,
    recommendedTariffPlan,
    substationHeadroom,
  );

  const reasons: string[] = [
    'Verified inside City of Cape Town municipal electricity distribution boundaries.',
    `Recommended tariff schedule: ${recommendedTariffPlan.tariffName} (${recommendedTariffPlan.effectiveFiscalYear}).`,
  ];

  let eligibilityStatus: WheelingEligibilityStatus = 'PASS';
  let eligibilityHeadline = 'Eligible for City of Cape Town municipal wheeling screening';

  if (gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    eligibilityStatus = 'CONDITIONAL';
    eligibilityHeadline = 'Conditional — CoCT supply confirmed; substation capacity register unavailable';
    reasons.push('Electrical grid capacity layers could not be reached; confirm substation headroom separately.');
  } else if (substationHeadroom.zoneCount === 0) {
    eligibilityStatus = 'CONDITIONAL';
    eligibilityHeadline = 'Conditional — CoCT supply confirmed; no mapped substation capacity zone';
    reasons.push('No mapped switching-station or main substation polygon intersected; formal engineering enquiry required.');
  } else if (substationHeadroom.spareBreakers !== null && substationHeadroom.spareBreakers <= 0) {
    eligibilityStatus = 'CONDITIONAL';
    eligibilityHeadline = 'Conditional — CoCT supply confirmed; zero spare substation breakers recorded';
    reasons.push(
      `${substationHeadroom.nearestSubstationName ?? 'Mapped substation'} shows 0 spare breakers; confirm network upgrades with City of Cape Town.`,
    );
  } else if (query.hasAmiMeter === false) {
    eligibilityStatus = 'CONDITIONAL';
    eligibilityHeadline = 'Conditional — AMI smart meter upgrade required';
    reasons.push('Bi-directional half-hourly AMI interval metering must be commissioned before wheeling commences.');
  } else {
    reasons.push(
      `Mapped to ${substationHeadroom.nearestSubstationName ?? 'City substation'} with ${
        substationHeadroom.estimatedHeadroomMva !== null
          ? `${substationHeadroom.estimatedHeadroomMva} MVA indicative headroom`
          : 'published zone coverage'
      }.`,
    );
  }

  return {
    coordinates: coords,
    parcelSg26: supplyAuthority.parcelSg26,
    eligibilityStatus,
    eligibilityHeadline,
    eligibilityReasons: reasons,
    supplyAuthority,
    gridCapacity,
    recommendedVoltageLevel,
    recommendedTariffPlan,
    substationHeadroom,
    amiChecklist,
    statutoryNotice: ENERGY_WHEELING_STATUTORY_NOTICE,
    evaluatedAt,
  };
}

/**
 * Deterministic Large User LV/MV/HV TOU wheeling tariff net-savings calculator.
 * Enforces VAT reconciliation via reconcileTariffVat without mutating published rates.
 */
export function calculateWheelingTariffSavings(
  input: WheelingTariffCalculationInput,
): WheelingTariffCalculationResult {
  if (!Number.isFinite(input.annualConsumptionKwh) || input.annualConsumptionKwh <= 0) {
    throw new EnergyWheelingInputError('Annual consumption (kWh) must be a positive number.');
  }
  if (!Number.isFinite(input.notifiedMaxDemandKva) || input.notifiedMaxDemandKva < 0) {
    throw new EnergyWheelingInputError('Notified maximum demand (kVA) must be zero or greater.');
  }
  if (!Number.isFinite(input.ppaRateZarPerKwhExVat) || input.ppaRateZarPerKwhExVat < 0) {
    throw new EnergyWheelingInputError('Wheeled PPA rate (ZAR/kWh) must be zero or greater.');
  }
  if (
    !Number.isFinite(input.wheeledSharePercent) ||
    input.wheeledSharePercent < 0 ||
    input.wheeledSharePercent > 100
  ) {
    throw new EnergyWheelingInputError('Wheeled energy share must be between 0% and 100%.');
  }

  const plan = getCoctLargeUserTouPlan(input.voltageLevel);
  const highDemandShare = input.highDemandShare ?? 0.25; // 3 winter months / 12
  const lowDemandShare = 1 - highDemandShare;
  const peakShare = input.peakShare ?? 0.2;
  const standardShare = input.standardShare ?? 0.52;
  const offPeakShare = input.offPeakShare ?? 0.28;

  const hd = plan.highDemandTouRates!;
  const ld = plan.lowDemandTouRates!;

  const highSeasonBlended =
    hd.peakRateZarPerKwh * peakShare +
    hd.standardRateZarPerKwh * standardShare +
    hd.offPeakRateZarPerKwh * offPeakShare;
  const lowSeasonBlended =
    ld.peakRateZarPerKwh * peakShare +
    ld.standardRateZarPerKwh * standardShare +
    ld.offPeakRateZarPerKwh * offPeakShare;

  const blendedBaselineEnergyRateExVat = roundRate(
    highSeasonBlended * highDemandShare + lowSeasonBlended * lowDemandShare,
  );

  const useOfSystemRateZarPerKwhExVat = plan.wheelingUseOfSystemZarPerKwh ?? 0.39;
  const demandChargePerKvaMonthly = plan.demandChargeZarPerKva ?? 242.0;

  const wheeledFraction = input.wheeledSharePercent / 100;
  const wheeledEnergyKwh = Math.round(input.annualConsumptionKwh * wheeledFraction);
  const residualMunicipalKwh = Math.max(0, input.annualConsumptionKwh - wheeledEnergyKwh);

  const baselineAnnualEnergyCostExVat = roundZar(
    input.annualConsumptionKwh * blendedBaselineEnergyRateExVat,
  );
  const baselineAnnualDemandAndFixedExVat = roundZar(
    input.notifiedMaxDemandKva * demandChargePerKvaMonthly * 12 +
      plan.fixedDailyChargeZar * 365,
  );
  const baselineAnnualTotalExVat = roundZar(
    baselineAnnualEnergyCostExVat + baselineAnnualDemandAndFixedExVat,
  );
  const baselineAnnualTotalInclVat = roundZar(baselineAnnualTotalExVat * (1 + VAT_RATE));

  const wheeledPpaAnnualCostExVat = roundZar(
    wheeledEnergyKwh * input.ppaRateZarPerKwhExVat,
  );
  const municipalUseOfSystemAnnualExVat = roundZar(
    wheeledEnergyKwh * useOfSystemRateZarPerKwhExVat,
  );
  const residualMunicipalEnergyAnnualExVat = roundZar(
    residualMunicipalKwh * blendedBaselineEnergyRateExVat,
  );

  const wheeledScenarioAnnualTotalExVat = roundZar(
    wheeledPpaAnnualCostExVat +
      municipalUseOfSystemAnnualExVat +
      residualMunicipalEnergyAnnualExVat +
      baselineAnnualDemandAndFixedExVat,
  );
  const wheeledScenarioAnnualTotalInclVat = roundZar(
    wheeledScenarioAnnualTotalExVat * (1 + VAT_RATE),
  );

  const netAnnualSavingsExVat = roundZar(
    baselineAnnualTotalExVat - wheeledScenarioAnnualTotalExVat,
  );
  const netAnnualSavingsInclVat = roundZar(
    baselineAnnualTotalInclVat - wheeledScenarioAnnualTotalInclVat,
  );
  const savingsPercent =
    baselineAnnualTotalExVat > 0
      ? Math.round((netAnnualSavingsExVat / baselineAnnualTotalExVat) * 1000) / 10
      : 0;

  const effectiveWheeledBlendedRateExVat = roundRate(
    wheeledScenarioAnnualTotalExVat / input.annualConsumptionKwh,
  );

  const vatCheckExVat = plan.publishedExVatZar ?? blendedBaselineEnergyRateExVat;
  const vatCheckPublishedInclVat =
    input.publishedInclVatReferenceZar ?? plan.publishedInclVatZar;
  const reconciled = reconcileTariffVat(vatCheckExVat, vatCheckPublishedInclVat);

  return {
    tariffPlanId: plan.id,
    tariffName: plan.tariffName,
    voltageLevel: input.voltageLevel,
    effectiveFiscalYear: plan.effectiveFiscalYear,
    sourceCitation: plan.sourceCitation,
    annualConsumptionKwh: input.annualConsumptionKwh,
    wheeledEnergyKwh,
    residualMunicipalKwh,
    notifiedMaxDemandKva: input.notifiedMaxDemandKva,
    blendedBaselineEnergyRateExVat,
    ppaRateZarPerKwhExVat: input.ppaRateZarPerKwhExVat,
    useOfSystemRateZarPerKwhExVat,
    baselineAnnualEnergyCostExVat,
    baselineAnnualDemandAndFixedExVat,
    baselineAnnualTotalExVat,
    baselineAnnualTotalInclVat,
    wheeledPpaAnnualCostExVat,
    municipalUseOfSystemAnnualExVat,
    residualMunicipalEnergyAnnualExVat,
    wheeledScenarioAnnualTotalExVat,
    wheeledScenarioAnnualTotalInclVat,
    netAnnualSavingsExVat,
    netAnnualSavingsInclVat,
    savingsPercent,
    effectiveWheeledBlendedRateExVat,
    vatReconciliation: {
      ...reconciled,
      vatRate: VAT_RATE,
    },
    statutoryNotice: ENERGY_WHEELING_STATUTORY_NOTICE,
  };
}

/**
 * Ranks Cape Town suburbs by historical electricity kWh demand alongside
 * verified supply authority and substation MVA headroom.
 */
export function rankSuburbLoadClusters(
  inputs: readonly SuburbLoadClusterInput[],
): SuburbLoadClusterRecord[] {
  const classified: SuburbLoadClusterRecord[] = inputs.map((item) => {
    if (item.supplyAuthority === 'ESKOM') {
      return {
        ...item,
        rank: null,
        wheelingFitTier: 'ESKOM_EXCLUDED',
        fitReason: 'Eskom direct-supply pocket; excluded from City of Cape Town municipal wheeling.',
      };
    }

    if (!item.billingAvailable || item.annualisedKwh === null || item.annualisedKwh <= 0) {
      return {
        ...item,
        rank: null,
        wheelingFitTier: 'UNAVAILABLE',
        fitReason: 'Historical suburb electricity billing series is unavailable.',
      };
    }

    const hasHeadroom =
      item.estimatedHeadroomMva !== null && item.estimatedHeadroomMva > 0;
    const isHighLoad = item.annualisedKwh >= 5_000_000;

    if (item.supplyAuthority === 'CCT' && isHighLoad && hasHeadroom) {
      return {
        ...item,
        rank: null,
        wheelingFitTier: 'HIGH_PRIORITY',
        fitReason: 'High commercial/industrial load inside CoCT supply area with mapped substation headroom.',
      };
    }

    return {
      ...item,
      rank: null,
      wheelingFitTier: 'QUALIFYING',
      fitReason:
        item.supplyAuthority === 'CCT'
          ? 'Inside CoCT supply area; confirm substation feeder availability.'
          : 'Billing load recorded; verify municipal supply-authority polygon at parcel level.',
    };
  });

  const tierOrder: Record<SuburbLoadClusterRecord['wheelingFitTier'], number> = {
    HIGH_PRIORITY: 0,
    QUALIFYING: 1,
    UNAVAILABLE: 2,
    ESKOM_EXCLUDED: 3,
  };

  classified.sort((a, b) => {
    const tierDiff = tierOrder[a.wheelingFitTier] - tierOrder[b.wheelingFitTier];
    if (tierDiff !== 0) return tierDiff;
    const loadA = a.annualisedKwh ?? -1;
    const loadB = b.annualisedKwh ?? -1;
    if (loadB !== loadA) return loadB - loadA;
    const headroomA = a.estimatedHeadroomMva ?? -1;
    const headroomB = b.estimatedHeadroomMva ?? -1;
    if (headroomB !== headroomA) return headroomB - headroomA;
    return a.suburb.localeCompare(b.suburb);
  });

  let nextRank = 1;
  return classified.map((record) => {
    if (record.wheelingFitTier === 'HIGH_PRIORITY' || record.wheelingFitTier === 'QUALIFYING') {
      return { ...record, rank: nextRank++ };
    }
    return record;
  });
}
