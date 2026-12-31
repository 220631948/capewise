/**
 * ============================================================
 * FILE: src/services/infrastructure/energyWheelingService.ts
 * PURPOSE:
 *   Pure-TypeScript, framework-free domain service for City of Cape Town
 *   municipal energy wheeling and IPP offtaker screening.
 *   Joins live Electricity Supply Authority polygons (ODP_SPLIT_1/FeatureServer/3)
 *   with grid capacity zones (ODP_SPLIT_12/FeatureServer/36,37), models
 *   CoCT Large User LV/MV/HV TOU wheeling net savings with D-25 VAT
 *   reconciliation, and ranks DATA-035 suburb commercial load clusters.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0]
 *   - Query ODP_SPLIT_1/FeatureServer/3 with host failover (citymaps -> esapqa)
 *     and 15-minute TTL caching with in-flight coalescing
 *   - Preserve D-24 distributor neutrality (applicableDistributor = null on miss/outage)
 *   - Block CoCT municipal wheeling explicitly for Eskom direct-supply pockets
 *   - Calculate deterministic LV/MV/HV Large User TOU baseline vs wheeled PPA savings
 *   - Enforce D-25 VAT reconciliation via reconcileTariffVat() without mutating rates
 *   - Rank qualifying CoCT suburbs by DATA-035 kWh demand alongside substation headroom
 *
 * ARCHITECTURE ROLE:
 *   Framework-free service shared by Express routes (energyWheelingRoutes.ts),
 *   agent-core tools, and client-side calculators without Express/Firebase/Node Buffer deps.
 *
 * KEY ELEMENTS:
 *   - querySupplyAuthority()
 *   - screenParcelEnergyWheeling()
 *   - calculateWheelingSavings()
 *   - screenSuburbLoadClusters()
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
 *   Input: [lng, lat] parcel coordinates, Large User TOU savings inputs, or suburb candidates
 *   Output: Structured wheeling screening, savings breakdown, or ranked load clusters
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Keep strictly free of Express, Firebase, and Node Buffer-only imports.
 *   - Never fabricate supply authority, capacity, billing, or tariff figures.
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
  getCoctLargeUserPlanByVoltage,
  reconcileTariffVat,
} from '../solar/tariffPlanStore';
import type {
  AmiMeterReadinessChecklist,
  EnergyWheelingScreeningResult,
  SubstationHeadroomSummary,
  SuburbLoadClusterCandidate,
  SuburbLoadClusterEntry,
  SuburbLoadClusterScreeningResult,
  SupplyAuthorityCode,
  SupplyAuthorityLookupResult,
  WheelingEligibilityStatus,
  WheelingSavingsInput,
  WheelingSavingsResult,
  WheelingTouSplit,
} from '../../types/energyWheeling';
import type {
  DistributorBranch,
  LargeUserVoltageTier,
} from '../../types/solarDispatch';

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
const VAT_MULTIPLIER = 1.15;

export const WHEELING_STATUTORY_NOTICE =
  'Published electricity supply authority, substation capacity, and wheeling savings figures are ' +
  'indicative planning screens only. They do not constitute a formal City of Cape Town wheeling ' +
  'agreement, network reservation, tariff migration approval, or AMI meter sign-off. Submit a ' +
  'formal engineering enquiry and wheeling application to the Energy Directorate before committing ' +
  'to a bilateral or trader PPA.';

export const DEFAULT_COMMERCIAL_TOU_SPLIT: WheelingTouSplit = {
  highPeakShare: 0.08,
  highStandardShare: 0.11,
  highOffPeakShare: 0.08,
  lowPeakShare: 0.14,
  lowStandardShare: 0.34,
  lowOffPeakShare: 0.25,
};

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

export interface EnergyWheelingScreeningDependencies extends SupplyAuthorityDependencies {
  gridCapacityDeps?: GridCapacityDependencies;
}

export interface SupplyAuthorityQuery {
  coordinates: [number, number] | { lng: number; lat: number } | null | undefined;
  parcelSg26?: string | null;
}

export interface EnergyWheelingScreeningQuery extends SupplyAuthorityQuery {
  voltageTier?: LargeUserVoltageTier;
  amiMeterInstalled?: boolean;
  onLargeUserTouTariff?: boolean;
}

interface SupplyCacheEntry {
  expiresAt: number;
  value: SupplyAuthorityLookupResult;
}

const supplyCache = new Map<string, SupplyCacheEntry>();
const supplyInFlight = new Map<string, Promise<SupplyAuthorityLookupResult>>();

export function clearSupplyAuthorityCache(): void {
  supplyCache.clear();
  supplyInFlight.clear();
}

function evictSupplyCacheIfFull(): void {
  if (supplyCache.size < CACHE_MAX_ENTRIES) return;
  const oldest = supplyCache.keys().next().value;
  if (oldest !== undefined) supplyCache.delete(oldest);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toCleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function roundZar(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundRate(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Normalizes the raw Esri SUPPLY_AUTHORITY attribute into canonical codes.
 */
export function normalizeSupplyAuthority(raw: string | null): {
  code: SupplyAuthorityCode;
  applicableDistributor: DistributorBranch | null;
} {
  if (!raw) {
    return { code: 'UNKNOWN', applicableDistributor: null };
  }
  const lower = raw.trim().toLowerCase();
  if (lower.includes('eskom')) {
    return { code: 'Eskom', applicableDistributor: 'ESKOM_DIRECT' };
  }
  if (
    lower === 'cct' ||
    lower === 'coct' ||
    lower.includes('city of cape town') ||
    lower.includes('cape town')
  ) {
    return { code: 'CCT', applicableDistributor: 'CITY_OF_CAPE_TOWN' };
  }
  return { code: 'UNKNOWN', applicableDistributor: null };
}

interface RawEsriFeature {
  attributes?: Record<string, unknown>;
}

interface LayerQueryOutcome {
  ok: boolean;
  features: RawEsriFeature[];
  reason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

async function querySupplyLayerWithFailover(
  coords: [number, number],
  deps: Required<Pick<SupplyAuthorityDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
): Promise<LayerQueryOutcome> {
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
      return { ok: true, features: payload.features as RawEsriFeature[] };
    } catch (err) {
      lastReason = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'upstream_error';
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, features: [], reason: lastReason };
}

/**
 * Queries live CoCT Electricity Supply Authority polygons (ODP_SPLIT_1/FeatureServer/3)
 * with EPSG:4326 validation, host failover, and 15-minute TTL caching.
 * Preserves D-24 distributor neutrality: applicableDistributor is null when unresolved/unavailable.
 */
export async function querySupplyAuthority(
  query: SupplyAuthorityQuery,
  deps: SupplyAuthorityDependencies = {},
): Promise<SupplyAuthorityLookupResult> {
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

  const task = (async (): Promise<SupplyAuthorityLookupResult> => {
    const outcome = await querySupplyLayerWithFailover(coords, resolvedDeps);
    const retrievedAt = nowDate.toISOString();
    const provenance = {
      dataset: 'Electricity Supply Authority Polygons',
      datasetId: 'DATA-037' as const,
      attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt,
      sourceQueried: 'ODP_SPLIT_1/FeatureServer/3' as const,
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
        statusNote:
          'City of Cape Town Electricity Supply Authority service is currently unavailable. Distributor cannot be confirmed.',
        provenance,
        unavailableReason: outcome.reason ?? 'upstream_error',
      };
    }

    const first = outcome.features[0]?.attributes ?? null;
    if (!first) {
      const noHitResult: SupplyAuthorityLookupResult = {
        evidenceTier: 'NO_INTERSECTING_POLYGON',
        coordinates: coords,
        parcelSg26,
        supplyAuthority: 'UNKNOWN',
        rawSupplyAuthority: null,
        applicableDistributor: null,
        objectId: null,
        statusNote:
          'Coordinate does not intersect a published City of Cape Town Electricity Supply Authority polygon. Confirm distributor manually.',
        provenance,
      };
      evictSupplyCacheIfFull();
      supplyCache.set(key, { expiresAt: nowDate.getTime() + CACHE_TTL_MS, value: noHitResult });
      return noHitResult;
    }

    const rawSupply = toCleanString(first.SUPPLY_AUTHORITY ?? first.supply_authority);
    const { code, applicableDistributor } = normalizeSupplyAuthority(rawSupply);
    const objectId = toFiniteNumber(first.OBJECTID ?? first.objectid);

    const statusNote =
      code === 'CCT'
        ? 'Verified inside City of Cape Town (CCT) municipal electricity distribution boundary.'
        : code === 'Eskom'
          ? 'Verified inside Eskom direct-supply pocket. City of Cape Town municipal electricity wheeling rules do not apply.'
          : 'Supply authority attribute returned an unrecognized value; distributor remains unconfirmed.';

    const result: SupplyAuthorityLookupResult = {
      evidenceTier: 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY',
      coordinates: coords,
      parcelSg26,
      supplyAuthority: code,
      rawSupplyAuthority: rawSupply,
      applicableDistributor,
      objectId,
      statusNote,
      provenance,
    };

    evictSupplyCacheIfFull();
    supplyCache.set(key, { expiresAt: nowDate.getTime() + CACHE_TTL_MS, value: result });
    return result;
  })();

  supplyInFlight.set(key, task);
  try {
    return await task;
  } finally {
    supplyInFlight.delete(key);
  }
}

function summarizeSubstationHeadroom(
  gridResult: Awaited<ReturnType<typeof queryGridCapacity>>,
): SubstationHeadroomSummary {
  const dx = gridResult.distributionZones[0] ?? null;
  const tx = gridResult.transmissionZones[0] ?? null;

  if (dx) {
    const sparePositive =
      (dx.spareCapacityFlag !== null && dx.spareCapacityFlag > 0) ||
      (dx.spareBreakers !== null && dx.spareBreakers > 0) ||
      (dx.firmMva !== null && dx.firmMva > 0);
    return {
      nearestSubstationName: dx.mainSubstation ?? tx?.substation ?? null,
      voltageLabel: dx.voltageLabel ?? (tx?.voltageKv ? `${tx.voltageKv} kV` : null),
      installedMva: dx.installedMva ?? tx?.installedMva ?? null,
      firmMva: dx.firmMva,
      spareCapacityFlag: dx.spareCapacityFlag,
      spareBreakers: dx.spareBreakers ?? tx?.spareBreakers ?? null,
      hasPublishedHeadroom: sparePositive,
    };
  }

  if (tx) {
    const sparePositive =
      (tx.spareBreakers !== null && tx.spareBreakers > 0) ||
      (tx.installedMva !== null && tx.installedMva > 0);
    return {
      nearestSubstationName: tx.substation,
      voltageLabel: tx.voltageKv ? `${tx.voltageKv} kV` : null,
      installedMva: tx.installedMva,
      firmMva: null,
      spareCapacityFlag: null,
      spareBreakers: tx.spareBreakers,
      hasPublishedHeadroom: sparePositive,
    };
  }

  return {
    nearestSubstationName: null,
    voltageLabel: null,
    installedMva: null,
    firmMva: null,
    spareCapacityFlag: null,
    spareBreakers: null,
    hasPublishedHeadroom: false,
  };
}

function buildAmiChecklist(params: {
  isEskomBlocked: boolean;
  isUnavailable: boolean;
  amiMeterInstalled: boolean;
  onLargeUserTouTariff: boolean;
}): AmiMeterReadinessChecklist {
  const { isEskomBlocked, isUnavailable, amiMeterInstalled, onLargeUserTouTariff } = params;
  const blockedStatus = isEskomBlocked || isUnavailable ? 'blocked' : 'action_required';

  return {
    amiMeterRequired: true,
    amiMeterInstalled,
    touTariffMigrationRequired: !onLargeUserTouTariff,
    municipalAccountGoodStandingRequired: true,
    items: [
      {
        id: 'distributor-authority',
        label: 'City of Cape Town (CCT) municipal distribution area verified',
        status: isEskomBlocked ? 'blocked' : isUnavailable ? 'blocked' : 'pass',
        detail: isEskomBlocked
          ? 'Parcel sits inside an Eskom direct-supply pocket; municipal wheeling is blocked.'
          : isUnavailable
            ? 'Supply authority boundary could not be verified from ODP_SPLIT_1/FeatureServer/3.'
            : 'Confirmed inside CoCT distribution area via ODP_SPLIT_1/FeatureServer/3.',
      },
      {
        id: 'large-user-tou',
        label: 'Qualifying Large User LV, MV, or HV Time-of-Use tariff',
        status: isEskomBlocked || isUnavailable ? 'blocked' : onLargeUserTouTariff ? 'pass' : 'action_required',
        detail: onLargeUserTouTariff
          ? 'Customer confirmed on qualifying CoCT Large User TOU schedule.'
          : 'Tariff migration to CoCT Large User LV, MV, or HV TOU is required prior to wheeling.',
      },
      {
        id: 'ami-meter',
        label: 'CoCT-approved AMI bidirectional smart meter installed',
        status: isEskomBlocked || isUnavailable ? 'blocked' : amiMeterInstalled ? 'pass' : 'action_required',
        detail: amiMeterInstalled
          ? 'AMI smart meter confirmed for 30-minute interval settlement.'
          : 'Upgrade to a CoCT-approved AMI smart meter is required for wheeling interval reconciliation.',
      },
      {
        id: 'account-standing',
        label: 'Municipal electricity account in good standing & wheeling addendum signed',
        status: blockedStatus,
        detail: 'Confirm zero municipal arrears and execute CoCT Electricity Wheeling Agreement with licensed trader/IPP.',
      },
    ],
  };
}

/**
 * Joins live ODP_SPLIT_1/FeatureServer/3 supply-authority resolution with
 * ODP_SPLIT_12/FeatureServer/36,37 substation headroom to produce a complete
 * municipal energy wheeling screening verdict.
 */
export async function screenParcelEnergyWheeling(
  query: EnergyWheelingScreeningQuery,
  deps: EnergyWheelingScreeningDependencies = {},
): Promise<EnergyWheelingScreeningResult> {
  const coords = extractValidLngLat(query.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new EnergyWheelingInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    );
  }

  const nowDate = (deps.now ?? (() => new Date()))();
  const voltageTier: LargeUserVoltageTier = query.voltageTier ?? 'MV';
  const amiMeterInstalled = query.amiMeterInstalled ?? false;
  const onLargeUserTouTariff = query.onLargeUserTouTariff ?? true;

  const [supplyAuthority, gridCapacity] = await Promise.all([
    querySupplyAuthority(
      { coordinates: coords, parcelSg26: query.parcelSg26 },
      {
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
        hosts: deps.hosts,
      },
    ),
    queryGridCapacity(
      { coordinates: coords, parcelSg26: query.parcelSg26 },
      deps.gridCapacityDeps ?? {
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
      },
    ),
  ]);

  const substationHeadroom = summarizeSubstationHeadroom(gridCapacity);
  const reasons: string[] = [];
  let eligibilityStatus: WheelingEligibilityStatus;
  let eligibilityHeadline: string;
  let recommendedTariffPlan = null;

  if (supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    eligibilityStatus = 'UNAVAILABLE';
    eligibilityHeadline = 'Unavailable — Supply authority register unreachable';
    reasons.push(
      'ODP_SPLIT_1/FeatureServer/3 did not respond. CapeWise fails closed rather than assuming CoCT or Eskom distribution.',
    );
  } else if (supplyAuthority.supplyAuthority === 'Eskom') {
    eligibilityStatus = 'INELIGIBLE';
    eligibilityHeadline = 'Ineligible for CoCT Municipal Wheeling — Eskom Direct Supply';
    reasons.push(
      'Parcel intersects an Eskom direct-supply polygon in ODP_SPLIT_1/FeatureServer/3. City of Cape Town municipal wheeling tariffs and use-of-system schedules do not apply.',
    );
    reasons.push(
      'Evaluate Eskom national transmission/distribution wheeling directly with Eskom and NERSA-licensed traders.',
    );
  } else if (supplyAuthority.supplyAuthority !== 'CCT') {
    eligibilityStatus = 'UNAVAILABLE';
    eligibilityHeadline = 'Unconfirmed — No intersecting municipal supply polygon';
    reasons.push(
      'Coordinate fell outside published City of Cape Town supply-authority polygons. Distributor neutrality is preserved (applicableDistributor = null).',
    );
  } else {
    recommendedTariffPlan = getCoctLargeUserPlanByVoltage(voltageTier);
    reasons.push('Confirmed inside City of Cape Town (CCT) municipal distribution area.');

    if (gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      eligibilityStatus = 'CONDITIONAL';
      eligibilityHeadline = 'Conditional — CoCT Supply Verified, Substation Headroom Unavailable';
      reasons.push(
        'Substation capacity layers (ODP_SPLIT_12) were unreachable; submit a formal CoCT engineering enquiry to verify feeder headroom.',
      );
    } else if (!substationHeadroom.hasPublishedHeadroom) {
      eligibilityStatus = 'CONDITIONAL';
      eligibilityHeadline = 'Conditional — CoCT Supply Verified, Confirm Substation Headroom';
      reasons.push(
        substationHeadroom.nearestSubstationName
          ? `Nearest mapped substation (${substationHeadroom.nearestSubstationName}) does not publish positive spare headroom; engineering confirmation required.`
          : 'No published substation capacity polygon intersects this parcel; confirm feeder headroom with CoCT Energy Directorate.',
      );
    } else if (!amiMeterInstalled || !onLargeUserTouTariff) {
      eligibilityStatus = 'CONDITIONAL';
      eligibilityHeadline = 'Conditional — CoCT Supply & Headroom Verified, Meter/Tariff Migration Needed';
      reasons.push(
        `Mapped substation ${substationHeadroom.nearestSubstationName ?? 'zone'} shows available published capacity (${substationHeadroom.firmMva ?? substationHeadroom.installedMva ?? '—'} MVA).`,
      );
      if (!amiMeterInstalled) {
        reasons.push('Install a CoCT-approved AMI bidirectional smart meter before wheeling energization.');
      }
      if (!onLargeUserTouTariff) {
        reasons.push(`Migrate municipal account onto CoCT Large User ${voltageTier} TOU schedule.`);
      }
    } else {
      eligibilityStatus = 'ELIGIBLE';
      eligibilityHeadline = `Eligible — CoCT Large User ${voltageTier} TOU Municipal Wheeling`;
      reasons.push(
        `Mapped substation ${substationHeadroom.nearestSubstationName ?? 'zone'} shows published headroom (${substationHeadroom.firmMva ?? substationHeadroom.installedMva ?? '—'} MVA) with AMI & Large User ${voltageTier} TOU readiness confirmed.`,
      );
    }
  }

  const amiChecklist = buildAmiChecklist({
    isEskomBlocked: supplyAuthority.supplyAuthority === 'Eskom',
    isUnavailable: eligibilityStatus === 'UNAVAILABLE',
    amiMeterInstalled,
    onLargeUserTouTariff,
  });

  return {
    coordinates: coords,
    parcelSg26: supplyAuthority.parcelSg26,
    eligibilityStatus,
    eligibilityHeadline,
    eligibilityReasons: reasons,
    recommendedVoltageTier: voltageTier,
    recommendedTariffPlan,
    supplyAuthority,
    gridCapacity,
    substationHeadroom,
    amiChecklist,
    statutoryNotice: WHEELING_STATUTORY_NOTICE,
    screenedAt: nowDate.toISOString(),
  };
}

/**
 * Deterministic CoCT Large User LV/MV/HV TOU wheeling net-savings calculator.
 * Compares baseline CoCT Large User TOU bills against wheeled IPP PPA energy plus
 * municipal use-of-system charges while enforcing D-25 VAT reconciliation.
 */
export function calculateWheelingSavings(
  input: WheelingSavingsInput,
): WheelingSavingsResult {
  if (!Number.isFinite(input.annualConsumptionKwh) || input.annualConsumptionKwh <= 0) {
    throw new EnergyWheelingInputError('Annual electricity consumption (kWh) must be greater than zero.');
  }
  if (!Number.isFinite(input.monthlyMaxDemandKva) || input.monthlyMaxDemandKva < 0) {
    throw new EnergyWheelingInputError('Monthly maximum demand (kVA) must be zero or positive.');
  }
  if (
    !Number.isFinite(input.wheeledEnergySharePercent) ||
    input.wheeledEnergySharePercent < 0 ||
    input.wheeledEnergySharePercent > 100
  ) {
    throw new EnergyWheelingInputError('Wheeled energy share (%) must be between 0 and 100.');
  }
  if (!Number.isFinite(input.ippPpaRateZarPerKwh) || input.ippPpaRateZarPerKwh < 0) {
    throw new EnergyWheelingInputError('IPP PPA rate (ZAR/kWh) must be zero or positive.');
  }

  const tariffPlan = getCoctLargeUserPlanByVoltage(input.voltageTier);
  const high = tariffPlan.highDemandTouRates!;
  const low = tariffPlan.lowDemandTouRates!;
  const split = input.touSplit ?? DEFAULT_COMMERCIAL_TOU_SPLIT;

  const splitSum =
    split.highPeakShare +
    split.highStandardShare +
    split.highOffPeakShare +
    split.lowPeakShare +
    split.lowStandardShare +
    split.lowOffPeakShare;
  if (!Number.isFinite(splitSum) || Math.abs(splitSum - 1) > 0.01) {
    throw new EnergyWheelingInputError('TOU period shares must sum to 1.0.');
  }

  const blendedTouEnergyRate =
    split.highPeakShare * high.peakRateZarPerKwh +
    split.highStandardShare * high.standardRateZarPerKwh +
    split.highOffPeakShare * high.offPeakRateZarPerKwh +
    split.lowPeakShare * low.peakRateZarPerKwh +
    split.lowStandardShare * low.standardRateZarPerKwh +
    split.lowOffPeakShare * low.offPeakRateZarPerKwh;

  const annualKwh = input.annualConsumptionKwh;
  const wheeledFraction = input.wheeledEnergySharePercent / 100;
  const wheeledEnergyKwh = roundZar(annualKwh * wheeledFraction);
  const residualMunicipalEnergyKwh = roundZar(annualKwh - wheeledEnergyKwh);

  const demandRate = tariffPlan.demandChargeZarPerKva ?? 0;
  const networkRate = tariffPlan.networkAccessChargeZarPerKva ?? 0;
  const useOfSystemRate =
    input.useOfSystemOverrideZarPerKwh !== undefined &&
    Number.isFinite(input.useOfSystemOverrideZarPerKwh) &&
    input.useOfSystemOverrideZarPerKwh >= 0
      ? input.useOfSystemOverrideZarPerKwh
      : (tariffPlan.wheelingUseOfSystemZarPerKwh ?? 0.34);

  const baselineAnnualEnergyCostExVatZar = roundZar(annualKwh * blendedTouEnergyRate);
  const baselineAnnualDemandAndNetworkExVatZar = roundZar(
    input.monthlyMaxDemandKva * (demandRate + networkRate) * 12,
  );
  const baselineAnnualFixedChargeExVatZar = roundZar(tariffPlan.fixedDailyChargeZar * 365);

  const baselineAnnualTotalExVatZar = roundZar(
    baselineAnnualEnergyCostExVatZar +
      baselineAnnualDemandAndNetworkExVatZar +
      baselineAnnualFixedChargeExVatZar,
  );
  const baselineAnnualTotalInclVatZar = roundZar(baselineAnnualTotalExVatZar * VAT_MULTIPLIER);

  const wheeledIppEnergyCostExVatZar = roundZar(wheeledEnergyKwh * input.ippPpaRateZarPerKwh);
  const wheeledUseOfSystemCostExVatZar = roundZar(wheeledEnergyKwh * useOfSystemRate);
  const residualMunicipalEnergyCostExVatZar = roundZar(
    residualMunicipalEnergyKwh * blendedTouEnergyRate,
  );

  // Demand, network access, and fixed daily municipal charges continue under CoCT wheeling.
  const wheeledAnnualTotalExVatZar = roundZar(
    wheeledIppEnergyCostExVatZar +
      wheeledUseOfSystemCostExVatZar +
      residualMunicipalEnergyCostExVatZar +
      baselineAnnualDemandAndNetworkExVatZar +
      baselineAnnualFixedChargeExVatZar,
  );
  const wheeledAnnualTotalInclVatZar = roundZar(wheeledAnnualTotalExVatZar * VAT_MULTIPLIER);

  const netAnnualSavingsExVatZar = roundZar(
    baselineAnnualTotalExVatZar - wheeledAnnualTotalExVatZar,
  );
  const netAnnualSavingsInclVatZar = roundZar(
    baselineAnnualTotalInclVatZar - wheeledAnnualTotalInclVatZar,
  );
  const savingsPercent =
    baselineAnnualTotalExVatZar > 0
      ? roundZar((netAnnualSavingsExVatZar / baselineAnnualTotalExVatZar) * 100)
      : 0;

  const referenceExVat = tariffPlan.publishedExVatZar ?? high.standardRateZarPerKwh;
  const publishedInclVat = input.publishedInclVatReferenceZar ?? tariffPlan.publishedInclVatZar;
  const vatCheck = reconcileTariffVat(referenceExVat, publishedInclVat);

  return {
    tariffPlan,
    voltageTier: input.voltageTier,
    annualConsumptionKwh: annualKwh,
    wheeledEnergyKwh,
    residualMunicipalEnergyKwh,
    monthlyMaxDemandKva: input.monthlyMaxDemandKva,
    ippPpaRateZarPerKwh: input.ippPpaRateZarPerKwh,
    useOfSystemRateZarPerKwh: useOfSystemRate,
    baselineAnnualEnergyCostExVatZar,
    baselineAnnualDemandAndNetworkExVatZar,
    baselineAnnualFixedChargeExVatZar,
    baselineAnnualTotalExVatZar,
    baselineAnnualTotalInclVatZar,
    wheeledIppEnergyCostExVatZar,
    wheeledUseOfSystemCostExVatZar,
    residualMunicipalEnergyCostExVatZar,
    wheeledAnnualTotalExVatZar,
    wheeledAnnualTotalInclVatZar,
    netAnnualSavingsExVatZar,
    netAnnualSavingsInclVatZar,
    savingsPercent,
    baselineBlendedRateExVatZarPerKwh: roundRate(baselineAnnualTotalExVatZar / annualKwh),
    wheeledBlendedRateExVatZarPerKwh: roundRate(wheeledAnnualTotalExVatZar / annualKwh),
    vatReconciliation: {
      vatRatePercent: 15,
      referenceExVatZar: vatCheck.exVat,
      calculatedInclVatZar: vatCheck.calculatedInclVat,
      publishedInclVatZar: vatCheck.publishedInclVat,
      discrepancyFlagged: vatCheck.discrepancyFlagged,
      note: vatCheck.discrepancyFlagged
        ? `Published incl-VAT rate (R ${vatCheck.publishedInclVat}) differs from ex-VAT × 1.15 (R ${vatCheck.calculatedInclVat}). Published tariff book figure preserved without mutation (D-25).`
        : 'Published incl-VAT tariff reconciles with canonical ex-VAT × 1.15 (15% South African VAT).',
    },
    statutoryNotice: WHEELING_STATUTORY_NOTICE,
  };
}

/**
 * Joins DATA-035 suburb electricity demand with ODP_SPLIT_1/FeatureServer/3 supply
 * authority and ODP_SPLIT_12 substation capacity zones to rank qualifying CoCT
 * commercial offtaker load clusters. Fails closed when suburb_boundaries rights
 * are not approved or upstream data is unavailable.
 */
export function screenSuburbLoadClusters(params: {
  suburbBoundariesRightsApproved: boolean;
  candidates: readonly SuburbLoadClusterCandidate[];
  upstreamError?: string | null;
}): SuburbLoadClusterScreeningResult {
  const provenance = {
    billingDatasetId: 'DATA-035' as const,
    supplyAuthorityLayer: 'ODP_SPLIT_1/FeatureServer/3' as const,
    gridCapacityLayers: [
      'ODP_SPLIT_12/FeatureServer/36',
      'ODP_SPLIT_12/FeatureServer/37',
    ] as const,
    prepaidElectricityEnabled: false as const,
  };

  if (!params.suburbBoundariesRightsApproved) {
    return {
      rightsApproved: false,
      available: false,
      degradedReason:
        'Suburb boundary data rights are not approved. Load-cluster screening fails closed without fabricating demand or capacity rankings.',
      entries: [],
      provenance,
    };
  }

  if (params.upstreamError) {
    return {
      rightsApproved: true,
      available: false,
      degradedReason: params.upstreamError,
      entries: [],
      provenance,
    };
  }

  const mapped: Omit<SuburbLoadClusterEntry, 'rank'>[] = params.candidates.map((c) => {
    const municipalWheelingEligible = c.supplyAuthority === 'CCT';
    const headroomStatus: SuburbLoadClusterEntry['headroomStatus'] =
      c.spareCapacityFlag !== null && c.spareCapacityFlag > 0
        ? 'AVAILABLE'
        : c.installedMva !== null || c.firmMva !== null
          ? 'CONSTRAINED'
          : 'UNMAPPED';

    let score: number | null = null;
    if (c.billingAvailable && c.latestAnnualizedKwh !== null && c.latestAnnualizedKwh >= 0) {
      const demandWeight = Math.min(70, Math.round((c.latestAnnualizedKwh / 50_000_000) * 70));
      const authorityBonus = municipalWheelingEligible ? 20 : 0;
      const headroomBonus = headroomStatus === 'AVAILABLE' ? 10 : headroomStatus === 'CONSTRAINED' ? 4 : 0;
      score = municipalWheelingEligible ? Math.min(100, demandWeight + authorityBonus + headroomBonus) : 0;
    }

    return {
      suburb: c.suburb,
      coordinates: c.coordinates,
      annualizedDemandKwh: c.billingAvailable ? c.latestAnnualizedKwh : null,
      latestPeriod: c.billingAvailable ? c.latestPeriod : null,
      supplyAuthority: c.supplyAuthority,
      municipalWheelingEligible,
      nearestSubstation: c.nearestSubstation,
      installedMva: c.installedMva,
      firmMva: c.firmMva,
      headroomStatus,
      offtakerClusterScore: score,
    };
  });

  // Sort: CoCT municipal wheeling eligible first, then highest annualized kWh demand, then suburb name.
  mapped.sort((a, b) => {
    if (a.municipalWheelingEligible !== b.municipalWheelingEligible) {
      return a.municipalWheelingEligible ? -1 : 1;
    }
    const aKwh = a.annualizedDemandKwh ?? -1;
    const bKwh = b.annualizedDemandKwh ?? -1;
    if (aKwh !== bKwh) return bKwh - aKwh;
    return a.suburb.localeCompare(b.suburb);
  });

  const entries: SuburbLoadClusterEntry[] = mapped.map((item, index) => ({
    ...item,
    rank: index + 1,
  }));

  const hasAnyAvailable = entries.some((e) => e.annualizedDemandKwh !== null);
  return {
    rightsApproved: true,
    available: hasAnyAvailable || entries.length > 0,
    degradedReason: hasAnyAvailable
      ? null
      : 'DATA-035 suburb electricity billing series returned no live kWh records; rankings show supply authority and substation context only.',
    entries,
    provenance,
  };
}
