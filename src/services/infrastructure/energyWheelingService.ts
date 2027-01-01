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
 *   - 2027-01-01: Unified wheeling eligibility under wheelingEligibilityService,
 *                 replaced fabricated MVA headroom with qualitative capacityStatus,
 *                 reused queryGridCapacity supplyAuthority, and routed standalone
 *                 querySupplyAuthority through coctOdpQueryClient.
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
  ODP_SPLIT_1_HOSTS,
  queryGridCapacity,
  type GridCapacityDependencies,
} from './gridCapacityService';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
  queryCoctOdpLayer,
} from '../coctOdpQueryClient';
import {
  evaluateWheelingEligibility,
  type WheelingCustomerClass,
} from './wheelingEligibilityService';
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
  SubstationCapacityStatus,
  SubstationHeadroomSummary,
  SuburbLoadClusterInput,
  SuburbLoadClusterRecord,
  SupplyAuthorityCode,
  SupplyAuthorityResult,
  WheelingEligibilityStatus,
  WheelingTariffCalculationInput,
  WheelingTariffCalculationResult,
} from '../../types/energyWheeling';

export { ODP_SPLIT_1_HOSTS };

const SUPPLY_AUTHORITY_LAYER_ID = 3;
const SUPPLY_AUTHORITY_SOURCE_ID = 'ODP_SPLIT_1/FeatureServer/3';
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
  zoning?: string | null;
}

const supplyAuthorityCache = createTwoTierTtlCache<SupplyAuthorityResult>({
  healthyTtlMs: CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

export function clearSupplyAuthorityCache(): void {
  supplyAuthorityCache.clear();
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

/**
 * Derives a qualitative substation spare-capacity status strictly from
 * published spareCapacityFlag and spareBreakers attributes without fabricating
 * load utilization or MVA headroom.
 */
export function deriveSubstationCapacityStatus(
  spareCapacityFlag: number | null,
  spareBreakers: number | null,
): SubstationCapacityStatus {
  if (spareCapacityFlag === 0 || (spareBreakers !== null && spareBreakers <= 0)) {
    return 'CONSTRAINED';
  }
  if (
    (spareCapacityFlag !== null && spareCapacityFlag > 0) ||
    (spareBreakers !== null && spareBreakers > 0)
  ) {
    return 'SPARE_INDICATED';
  }
  return 'UNRECORDED';
}

export function formatSubstationCapacityStatus(status: SubstationCapacityStatus): string {
  switch (status) {
    case 'SPARE_INDICATED':
      return 'Spare indicated';
    case 'CONSTRAINED':
      return 'Constrained';
    default:
      return 'Unrecorded';
  }
}

/**
 * Queries City of Cape Town Electricity Supply Authority polygons
 * (ODP_SPLIT_1/FeatureServer/3) for an EPSG:4326 [lng, lat] point via the
 * shared coctOdpQueryClient.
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
  const nowMs = nowDate.getTime();
  const key = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}`;
  const cached = supplyAuthorityCache.get(key, nowMs);
  if (cached) {
    return { ...cached, parcelSg26 };
  }

  const existing = supplyAuthorityCache.getInFlight(key);
  if (existing) {
    const shared = await existing;
    return { ...shared, parcelSg26 };
  }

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

  const task = (async (): Promise<SupplyAuthorityResult> => {
    const outcome = await queryCoctOdpLayer<RawEsriFeature>({
      hosts: deps.hosts ?? ODP_SPLIT_1_HOSTS,
      layerId: SUPPLY_AUTHORITY_LAYER_ID,
      params,
      fetchImpl: deps.fetchImpl ?? fetch,
      timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxResponseBytes: MAX_RESPONSE_BYTES,
      maxPages: 1,
      nowMs,
    });
    const retrievedAt = nowDate.toISOString();
    const baseProvenance = {
      dataset: 'Electricity Supply Authority Polygons',
      datasetId: 'DATA-044' as const,
      attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt,
      sourceLayer: SUPPLY_AUTHORITY_SOURCE_ID,
      hostUsed: outcome.hostUsed ?? null,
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
      supplyAuthorityCache.set(key, unmappedResult, nowMs, { degraded: false });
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

    supplyAuthorityCache.set(key, result, nowMs, { degraded: outcome.truncated });
    return result;
  })();

  supplyAuthorityCache.setInFlight(key, task);
  try {
    return await task;
  } finally {
    supplyAuthorityCache.deleteInFlight(key);
  }
}

function buildSupplyAuthorityFromGridCapacity(
  grid: GridCapacityResult,
  coords: [number, number],
  parcelSg26: string | null,
  retrievedAt: string,
): SupplyAuthorityResult {
  const saFailed =
    grid.provenance.failedSources?.includes(SUPPLY_AUTHORITY_SOURCE_ID) ?? false;
  const baseProvenance = {
    dataset: 'Electricity Supply Authority Polygons',
    datasetId: 'DATA-044' as const,
    attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    licence: 'City of Cape Town Open Data Terms of Use',
    retrievedAt: grid.provenance.retrievedAt ?? retrievedAt,
    sourceLayer: SUPPLY_AUTHORITY_SOURCE_ID,
    hostUsed: grid.supplyAuthorityHostUsed ?? null,
  };

  if (saFailed) {
    return {
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      coordinates: coords,
      parcelSg26,
      supplyAuthority: 'UNKNOWN',
      rawSupplyAuthority: null,
      applicableDistributor: null,
      objectId: null,
      provenance: baseProvenance,
      unavailableReason: grid.supplyAuthorityUnavailableReason ?? 'upstream_error',
    };
  }

  const authority: SupplyAuthorityCode = grid.supplyAuthority ?? 'UNKNOWN';
  const raw = grid.supplyAuthorityRaw ?? null;

  if (authority === 'UNKNOWN' && !raw) {
    return {
      evidenceTier: 'NO_MAPPED_SUPPLY_POLYGON',
      coordinates: coords,
      parcelSg26,
      supplyAuthority: 'UNKNOWN',
      rawSupplyAuthority: null,
      applicableDistributor: null,
      objectId: null,
      provenance: baseProvenance,
    };
  }

  const applicableDistributor: DistributorBranch | null =
    authority === 'CCT'
      ? 'CITY_OF_CAPE_TOWN'
      : authority === 'ESKOM'
        ? 'ESKOM_DIRECT'
        : null;

  return {
    evidenceTier: 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY',
    coordinates: coords,
    parcelSg26,
    supplyAuthority: authority,
    rawSupplyAuthority: raw,
    applicableDistributor,
    objectId: grid.supplyAuthorityObjectId ?? null,
    provenance: baseProvenance,
  };
}

function summarizeSubstationHeadroom(grid: GridCapacityResult): SubstationHeadroomSummary {
  const dx = grid.distributionZones[0] ?? null;
  const tx = grid.transmissionZones[0] ?? null;

  if (dx) {
    const installedMva = dx.installedMva;
    const firmMva = dx.firmMva ?? dx.firmNumeric;
    const spareBreakers = dx.spareBreakers ?? tx?.spareBreakers ?? null;
    const spareCapacityFlag = dx.spareCapacityFlag;

    return {
      nearestSubstationName: dx.mainSubstation ?? tx?.substation ?? null,
      voltageLabel: dx.voltageLabel ?? (tx?.voltageKv ? `${tx.voltageKv} kV` : null),
      voltageKv: dx.voltageKv ?? tx?.voltageKv ?? null,
      installedMva,
      firmMva,
      capacityStatus: deriveSubstationCapacityStatus(spareCapacityFlag, spareBreakers),
      spareBreakers,
      spareCapacityFlag,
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
      capacityStatus: deriveSubstationCapacityStatus(null, tx.spareBreakers),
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
    capacityStatus: 'UNRECORDED',
    spareBreakers: null,
    spareCapacityFlag: null,
    assessmentYear: null,
    zoneCount: 0,
  };
}

function resolveCustomerClassFromDemand(
  notifiedMaxDemandKva?: number | null,
): WheelingCustomerClass {
  if (typeof notifiedMaxDemandKva === 'number' && Number.isFinite(notifiedMaxDemandKva)) {
    if (notifiedMaxDemandKva >= 2000) return 'HV_TOU';
    if (notifiedMaxDemandKva >= 500) return 'MV_TOU';
    return 'LV_COMMERCIAL';
  }
  return 'UNKNOWN';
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
            substationHeadroom.capacityStatus === 'SPARE_INDICATED'
          ? 'met'
          : 'action_required',
      detail:
        substationHeadroom.nearestSubstationName !== null
          ? `Mapped to ${substationHeadroom.nearestSubstationName} (${substationHeadroom.voltageLabel ?? 'voltage unrecorded'}) — ${formatSubstationCapacityStatus(substationHeadroom.capacityStatus)}. Confirm feeder allocation via engineering enquiry.`
          : 'No mapped City substation capacity zone intersected; submit a formal network enquiry.',
    },
  ];
}

/**
 * Joins Supply Authority lookup with Electrical Grid Capacity via a single
 * queryGridCapacity call and delegates eligibility evaluation to
 * wheelingEligibilityService.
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

  const parcelSg26 =
    typeof query.parcelSg26 === 'string' && query.parcelSg26.trim() !== ''
      ? query.parcelSg26.trim()
      : null;

  const nowFn = deps.now ?? (() => new Date());
  const gridDeps: GridCapacityDependencies = {
    fetchImpl: deps.gridCapacityDeps?.fetchImpl ?? deps.supplyAuthorityDeps?.fetchImpl ?? deps.fetchImpl,
    now: deps.gridCapacityDeps?.now ?? deps.supplyAuthorityDeps?.now ?? nowFn,
    timeoutMs: deps.gridCapacityDeps?.timeoutMs ?? deps.supplyAuthorityDeps?.timeoutMs ?? deps.timeoutMs,
    hosts: deps.gridCapacityDeps?.hosts,
    supplyAuthorityHosts:
      deps.gridCapacityDeps?.supplyAuthorityHosts ?? deps.supplyAuthorityDeps?.hosts,
  };

  const gridCapacity = await queryGridCapacity(
    { coordinates: coords, parcelSg26 },
    gridDeps,
  );

  const evaluatedAt = nowFn().toISOString();
  const supplyAuthority = buildSupplyAuthorityFromGridCapacity(
    gridCapacity,
    coords,
    parcelSg26,
    evaluatedAt,
  );
  const substationHeadroom = summarizeSubstationHeadroom(gridCapacity);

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

  // Unmapped supply polygon -> fail-closed unavailable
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

  // Verified City of Cape Town supply area — delegate eligibility rules to wheelingEligibilityService
  const recommendedVoltageLevel = resolveRecommendedVoltageLevel(
    substationHeadroom,
    query.notifiedMaxDemandKva,
  );
  const customerClass = resolveCustomerClassFromDemand(query.notifiedMaxDemandKva);
  const assessment = evaluateWheelingEligibility({
    supplyAuthority: 'CCT',
    zoning: query.zoning ?? null,
    customerClass,
    hasAmiMeter: query.hasAmiMeter,
    transmissionZones: gridCapacity.transmissionZones,
    distributionZones: gridCapacity.distributionZones,
    zoneCount: substationHeadroom.zoneCount,
    spareCapacityFlag: substationHeadroom.spareCapacityFlag,
    spareBreakers: substationHeadroom.spareBreakers,
  });

  const eligibilityStatus: WheelingEligibilityStatus =
    assessment.status === 'ELIGIBLE'
      ? 'PASS'
      : assessment.status === 'INELIGIBLE'
        ? 'INELIGIBLE'
        : 'CONDITIONAL';

  const recommendedTariffPlan =
    eligibilityStatus === 'INELIGIBLE'
      ? null
      : getCoctLargeUserTouPlan(recommendedVoltageLevel);

  const amiChecklist = buildAmiChecklist(
    'CCT',
    query.hasAmiMeter,
    recommendedTariffPlan,
    substationHeadroom,
  );

  const reasons: string[] = assessment.criteria.map((criterion) => criterion.detail);
  if (recommendedTariffPlan) {
    reasons.push(
      `Recommended tariff schedule: ${recommendedTariffPlan.tariffName} (${recommendedTariffPlan.effectiveFiscalYear}).`,
    );
  }
  if (gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    reasons.push(
      'Electrical grid capacity layers could not be reached; confirm substation capacity separately.',
    );
  } else if (substationHeadroom.nearestSubstationName) {
    reasons.push(
      `Mapped to ${substationHeadroom.nearestSubstationName} (${formatSubstationCapacityStatus(substationHeadroom.capacityStatus)}).`,
    );
  }

  const eligibilityHeadline =
    eligibilityStatus === 'PASS'
      ? 'Eligible for City of Cape Town municipal wheeling screening'
      : eligibilityStatus === 'INELIGIBLE'
        ? assessment.summary
        : gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE'
          ? 'Conditional — CoCT supply confirmed; substation capacity register unavailable'
          : assessment.summary;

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
 * verified supply authority, qualitative substation capacity status, and
 * spare breaker counts.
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

    const hasSpareIndicated = item.capacityStatus === 'SPARE_INDICATED';
    const isHighLoad = item.annualisedKwh >= 5_000_000;

    if (item.supplyAuthority === 'CCT' && isHighLoad && hasSpareIndicated) {
      return {
        ...item,
        rank: null,
        wheelingFitTier: 'HIGH_PRIORITY',
        fitReason:
          'High commercial/industrial load inside CoCT supply area with spare substation capacity indicated.',
      };
    }

    return {
      ...item,
      rank: null,
      wheelingFitTier: 'QUALIFYING',
      fitReason:
        item.supplyAuthority === 'CCT'
          ? item.capacityStatus === 'CONSTRAINED'
            ? 'Inside CoCT supply area; mapped substation capacity is constrained — confirm feeder upgrades.'
            : 'Inside CoCT supply area; confirm substation feeder availability.'
          : 'Billing load recorded; verify municipal supply-authority polygon at parcel level.',
    };
  });

  const tierOrder: Record<SuburbLoadClusterRecord['wheelingFitTier'], number> = {
    HIGH_PRIORITY: 0,
    QUALIFYING: 1,
    UNAVAILABLE: 2,
    ESKOM_EXCLUDED: 3,
  };

  const capacityOrder: Record<SubstationCapacityStatus, number> = {
    SPARE_INDICATED: 0,
    UNRECORDED: 1,
    CONSTRAINED: 2,
  };

  classified.sort((a, b) => {
    const tierDiff = tierOrder[a.wheelingFitTier] - tierOrder[b.wheelingFitTier];
    if (tierDiff !== 0) return tierDiff;
    const loadA = a.annualisedKwh ?? -1;
    const loadB = b.annualisedKwh ?? -1;
    if (loadB !== loadA) return loadB - loadA;
    const capacityDiff = capacityOrder[a.capacityStatus] - capacityOrder[b.capacityStatus];
    if (capacityDiff !== 0) return capacityDiff;
    const breakersA = a.spareBreakers ?? -1;
    const breakersB = b.spareBreakers ?? -1;
    if (breakersB !== breakersA) return breakersB - breakersA;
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
