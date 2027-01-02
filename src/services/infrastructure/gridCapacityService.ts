/**
 * ============================================================
 * FILE: src/services/infrastructure/gridCapacityService.ts
 * PURPOSE:
 *   Pure-TypeScript domain service querying live City of Cape Town Electricity
 *   Transmission Capacity (ODP_SPLIT_12/FeatureServer/36) and Distribution
 *   Capacity (ODP_SPLIT_12/FeatureServer/37) polygons via point-in-polygon
 *   Esri REST queries with failover, HTTP-200 error checking, and TTL caching.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0].
 *   - Parse both numeric voltages (132) and ratio strings ("132/11", "66/11kV").
 *   - Fail over sequentially from citymaps.capetown.gov.za to esapqa.capetown.gov.za.
 *   - Emit Eskom direct-supply caveat whenever no City polygon intersects.
 *   - Cache results in a pure-TS 15-min TTL Map with in-flight coalescing.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free service shared by Express routes and src/agent-core/tools/gridCapacity.ts.
 *
 * KEY ELEMENTS:
 *   - queryGridCapacity()
 *   - parseVoltageField()
 *   - clearGridCapacityCache()
 *   - GridCapacityInputError
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards
 *   - ../../types/gridCapacity
 *
 * DATA FLOW:
 *   Input: { coordinates: [lng, lat], parcelSg26? }
 *   Output: GridCapacityResult with evidence tier, MVA/breaker attributes & provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-032).
 *   - 2026-12-31: Consolidated onto shared coctOdpQueryClient with 30s degraded TTL,
 *                 shared circuit breaker failover, and bounded pagination.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports.
 *   - Always set returnGeometry=false for fast lightweight substation lookups.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_ODP_SPLIT_SERVERS,
} from '../../registry/gisEndpoints';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
  queryCoctOdpLayer,
  type CoctOdpQueryResult,
} from '../coctOdpQueryClient';
import type {
  DistributionCapacityZone,
  GridCapacityResult,
  GridEnergizabilityTier,
  PublicGridCapacityPreview,
  SupplyAuthority,
  TransmissionCapacityZone,
} from '../../types/gridCapacity';
import {
  findNearestSubstation,
  normalizeSupplyAuthority,
  type RawSubstationFeature,
} from './wheelingEligibilityService';

/** Minimum indicative firm/installed capacity threshold (MVA) for ENERGIZABLE tier. */
export const ENERGIZABLE_MVA_THRESHOLD = 5;

export const ODP_SPLIT_12_HOSTS = [
  `${COCT_AGSEXT_FAILOVER_BASE}/ODP_SPLIT_12/FeatureServer`,
  COCT_ODP_SPLIT_SERVERS.split12,
] as const;

export const ODP_SPLIT_1_HOSTS = [
  `${COCT_AGSEXT_FAILOVER_BASE}/ODP_SPLIT_1/FeatureServer`,
  COCT_ODP_SPLIT_SERVERS.split1,
] as const;

const TX_LAYER_ID = 36;
const DX_LAYER_ID = 37;
const SUPPLY_AUTHORITY_LAYER_ID = 3;
const SUBSTATIONS_LAYER_ID = 0;
const SUBSTATIONS_SEARCH_RADIUS_METERS = 5_000;
const TX_SOURCE_ID = 'ODP_SPLIT_12/FeatureServer/36';
const DX_SOURCE_ID = 'ODP_SPLIT_12/FeatureServer/37';
const SUPPLY_AUTHORITY_SOURCE_ID = 'ODP_SPLIT_1/FeatureServer/3';
const SUBSTATIONS_SOURCE_ID = 'ODP_SPLIT_1/FeatureServer/0';
const TX_OUT_FIELDS = 'OBJECTID,Status,Voltage_kV,Instld_MVA,NumSpreBkr,Year,Substation';
const DX_OUT_FIELDS =
  'OBJECTID,MAINSUBSTATION,VOLTAGE,Instld_MVA,Firm_MVA,Firm,Spare,Trfr,NumSpreBkr,TX_DX,I3ph_kA1,I3ph_kA2,Year';
const SUPPLY_AUTHORITY_OUT_FIELDS = 'OBJECTID,SUPPLY_AUTHORITY';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const MAX_PAGES = 3;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;

export const GRID_CAPACITY_STATUTORY_NOTICE =
  'Published electricity capacity data is an indicative municipal planning snapshot only. ' +
  'It does not constitute reserved load, tariff approval, or formal connection consent. ' +
  'Submit an official engineering enquiry to confirm network capacity before development commitment.';

export const GRID_ESKOM_SUPPLY_NOTE =
  'This coordinate lies inside an Eskom direct-supply area according to City of Cape Town Electricity Supply Authority boundaries. City of Cape Town municipal tariffs and wheeling do not apply; submit connection or wheeling enquiries directly to Eskom.';

export const GRID_UNMAPPED_SUPPLY_NOTE =
  'No City of Cape Town capacity zone intersects this coordinate. Areas within the Cape Town metro may fall inside an Eskom direct-supply area or outside published City switching-station footprints.';

export const GRID_MAPPED_SUPPLY_NOTE =
  'Published polygons cover City of Cape Town switching stations (132kV/66kV) and main substation footprints. Actual spare feeder capacity depends on committed applications.';

export class GridCapacityInputError extends Error {
  public readonly code = 'INVALID_GRID_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'GridCapacityInputError';
  }
}

export interface GridCapacityDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  hosts?: readonly string[];
  supplyAuthorityHosts?: readonly string[];
}

export interface GridCapacityQuery {
  coordinates: [number, number] | { lng: number; lat: number } | null | undefined;
  parcelSg26?: string | null;
}

const cache = createTwoTierTtlCache<GridCapacityResult>({
  healthyTtlMs: CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

export function clearGridCapacityCache(): void {
  cache.clear();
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

/**
 * Parses either numeric kV values (132) or ratio labels ("132/11", "66/11kV").
 */
export function parseVoltageField(value: unknown): {
  voltageKv: number | null;
  voltageLabel: string | null;
} {
  if (value === null || value === undefined || value === '') {
    return { voltageKv: null, voltageLabel: null };
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { voltageKv: value, voltageLabel: `${value} kV` };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { voltageKv: null, voltageLabel: null };
    const match = trimmed.match(/^(\d+(?:\.\d+)?)/);
    return {
      voltageKv: match ? Number(match[1]) : null,
      voltageLabel: trimmed,
    };
  }
  return { voltageKv: null, voltageLabel: null };
}

interface RawEsriFeature {
  attributes?: Record<string, unknown>;
  geometry?: {
    x?: number;
    y?: number;
    coordinates?: unknown;
  } | null;
}

async function queryLayer(
  layerId: number,
  outFields: string,
  coords: [number, number],
  deps: Required<Pick<GridCapacityDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
  nowMs: number,
  options?: { returnGeometry?: boolean; distanceMeters?: number; resultRecordCount?: number },
): Promise<CoctOdpQueryResult<RawEsriFeature>> {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${coords[0]},${coords[1]}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: options?.returnGeometry ? 'true' : 'false',
    outFields,
    f: 'json',
  });
  if (options?.returnGeometry) {
    params.set('outSR', '4326');
  }
  if (options?.distanceMeters && options.distanceMeters > 0) {
    params.set('distance', String(options.distanceMeters));
    params.set('units', 'esriSRUnit_Meter');
  }
  if (options?.resultRecordCount && options.resultRecordCount > 0) {
    params.set('resultRecordCount', String(options.resultRecordCount));
  }

  return queryCoctOdpLayer<RawEsriFeature>({
    hosts: deps.hosts,
    layerId,
    params,
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs,
    maxResponseBytes: MAX_RESPONSE_BYTES,
    maxPages: MAX_PAGES,
    nowMs,
  });
}

function resolveSupplyAuthorityFromFeatures(features: readonly RawEsriFeature[]): {
  supplyAuthority: SupplyAuthority;
  supplyAuthorityRaw: string | null;
  supplyAuthorityObjectId: number | null;
} {
  for (const feature of features) {
    const attrs = feature.attributes ?? {};
    const raw =
      toCleanString(attrs.SUPPLY_AUTHORITY) ??
      toCleanString(attrs.Supply_Authority) ??
      toCleanString(attrs.AUTHORITY);
    if (raw) {
      return {
        supplyAuthority: normalizeSupplyAuthority(raw),
        supplyAuthorityRaw: raw,
        supplyAuthorityObjectId: toFiniteNumber(attrs.OBJECTID ?? attrs.objectid),
      };
    }
  }
  return { supplyAuthority: 'UNKNOWN', supplyAuthorityRaw: null, supplyAuthorityObjectId: null };
}

function mapTransmission(features: RawEsriFeature[]): TransmissionCapacityZone[] {
  return features.map((f, idx) => {
    const a = f.attributes ?? {};
    return {
      objectId: toFiniteNumber(a.OBJECTID) ?? idx + 1,
      substation: toCleanString(a.Substation),
      statusCode: toCleanString(a.Status),
      voltageKv: toFiniteNumber(a.Voltage_kV),
      installedMva: toFiniteNumber(a.Instld_MVA),
      spareBreakers: toFiniteNumber(a.NumSpreBkr),
      assessmentYear: toFiniteNumber(a.Year),
    };
  });
}

function mapDistribution(features: RawEsriFeature[]): DistributionCapacityZone[] {
  return features.map((f, idx) => {
    const a = f.attributes ?? {};
    const { voltageKv, voltageLabel } = parseVoltageField(a.VOLTAGE);
    return {
      objectId: toFiniteNumber(a.OBJECTID) ?? idx + 1,
      mainSubstation: toCleanString(a.MAINSUBSTATION),
      voltageKv,
      voltageLabel,
      installedMva: toFiniteNumber(a.Instld_MVA),
      firmMva: toFiniteNumber(a.Firm_MVA),
      firmNumeric: toFiniteNumber(a.Firm),
      spareCapacityFlag: toFiniteNumber(a.Spare),
      transformerCount: toFiniteNumber(a.Trfr),
      spareBreakers: toFiniteNumber(a.NumSpreBkr),
      txDxClass: toCleanString(a.TX_DX),
      existingFault3phKa: toFiniteNumber(a.I3ph_kA1),
      futureFault3phKa: toFiniteNumber(a.I3ph_kA2),
      assessmentYear: toFiniteNumber(a.Year),
    };
  });
}

export async function queryGridCapacity(
  query: GridCapacityQuery,
  deps: GridCapacityDependencies = {},
): Promise<GridCapacityResult> {
  const coords = extractValidLngLat(query.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new GridCapacityInputError(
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
  const cached = cache.get(key, nowMs);
  if (cached) {
    return { ...cached, parcelSg26 };
  }

  const existing = cache.getInFlight(key);
  if (existing) {
    const shared = await existing;
    return { ...shared, parcelSg26 };
  }

  const resolvedDeps = {
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    hosts: deps.hosts ?? ODP_SPLIT_12_HOSTS,
  };

  const split1Deps = {
    fetchImpl: deps.fetchImpl ?? fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    hosts: deps.supplyAuthorityHosts ?? ODP_SPLIT_1_HOSTS,
  };

  const task = (async (): Promise<GridCapacityResult> => {
    const [txRes, dxRes, saRes, subRes] = await Promise.all([
      queryLayer(TX_LAYER_ID, TX_OUT_FIELDS, coords, resolvedDeps, nowMs),
      queryLayer(DX_LAYER_ID, DX_OUT_FIELDS, coords, resolvedDeps, nowMs),
      queryLayer(
        SUPPLY_AUTHORITY_LAYER_ID,
        SUPPLY_AUTHORITY_OUT_FIELDS,
        coords,
        split1Deps,
        nowMs,
      ),
      queryLayer(
        SUBSTATIONS_LAYER_ID,
        '*',
        coords,
        split1Deps,
        nowMs,
        {
          returnGeometry: true,
          distanceMeters: SUBSTATIONS_SEARCH_RADIUS_METERS,
          resultRecordCount: 15,
        },
      ),
    ]);

    const retrievedAt = nowDate.toISOString();
    const baseProvenance = {
      dataset: 'Electricity Transmission & Distribution Capacity',
      datasetId: 'DATA-032' as const,
      attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt,
      sourcesQueried: [
        TX_SOURCE_ID,
        DX_SOURCE_ID,
        SUPPLY_AUTHORITY_SOURCE_ID,
        SUBSTATIONS_SOURCE_ID,
      ],
    };

    const { supplyAuthority, supplyAuthorityRaw, supplyAuthorityObjectId } = saRes.ok
      ? resolveSupplyAuthorityFromFeatures(saRes.features)
      : { supplyAuthority: 'UNKNOWN' as const, supplyAuthorityRaw: null, supplyAuthorityObjectId: null };
    const supplyAuthorityHostUsed = saRes.ok ? (saRes.hostUsed ?? null) : null;
    const supplyAuthorityUnavailableReason = !saRes.ok
      ? (saRes.reason ?? 'upstream_error')
      : undefined;

    const nearestSubstation = subRes.ok
      ? findNearestSubstation(coords, subRes.features as readonly RawSubstationFeature[])
      : null;

    const failedSources: string[] = [];
    if (!txRes.ok) failedSources.push(TX_SOURCE_ID);
    if (!dxRes.ok) failedSources.push(DX_SOURCE_ID);
    if (!saRes.ok) failedSources.push(SUPPLY_AUTHORITY_SOURCE_ID);
    if (!subRes.ok) failedSources.push(SUBSTATIONS_SOURCE_ID);

    if (!txRes.ok && !dxRes.ok) {
      return {
        evidenceTier: 'UPSTREAM_UNAVAILABLE',
        coordinates: coords,
        parcelSg26,
        supplyAuthority,
        supplyAuthorityRaw,
        supplyAuthorityObjectId,
        supplyAuthorityHostUsed,
        ...(supplyAuthorityUnavailableReason ? { supplyAuthorityUnavailableReason } : {}),
        nearestSubstation,
        transmissionZones: [],
        distributionZones: [],
        supplyAreaNote:
          supplyAuthority === 'ESKOM' ? GRID_ESKOM_SUPPLY_NOTE : GRID_UNMAPPED_SUPPLY_NOTE,
        statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
        provenance: { ...baseProvenance, failedSources },
        unavailableReason: txRes.reason ?? dxRes.reason ?? 'upstream_error',
      };
    }

    const transmissionZones = txRes.ok ? mapTransmission(txRes.features) : [];
    const distributionZones = dxRes.ok ? mapDistribution(dxRes.features) : [];
    const hasHit = transmissionZones.length > 0 || distributionZones.length > 0;
    const truncated = txRes.truncated || dxRes.truncated;

    const warnings: string[] = [];
    if (!txRes.ok) {
      warnings.push('Transmission capacity layer (132kV/66kV) was unreachable; showing distribution only.');
    }
    if (!dxRes.ok) {
      warnings.push('Distribution substation layer was unreachable; showing transmission only.');
    }
    if (!saRes.ok) {
      warnings.push(
        'Electricity supply authority boundary layer was unreachable; supply jurisdiction could not be confirmed.',
      );
    }
    if (truncated) {
      warnings.push('Upstream electricity capacity results exceeded the pagination limit; returned zones may be truncated.');
    }
    const partialWarning = warnings.length > 0 ? warnings.join(' ') : undefined;

    const supplyAreaNote =
      supplyAuthority === 'ESKOM'
        ? GRID_ESKOM_SUPPLY_NOTE
        : hasHit
          ? GRID_MAPPED_SUPPLY_NOTE
          : GRID_UNMAPPED_SUPPLY_NOTE;

    const provenance = {
      ...baseProvenance,
      ...(partialWarning ? { partialWarning } : {}),
      ...(truncated ? { truncated: true } : {}),
      ...(failedSources.length > 0 ? { failedSources } : {}),
    };

    const result: GridCapacityResult = {
      evidenceTier: hasHit ? 'TIER_1_OFFICIAL_GRID_CAPACITY' : 'NO_MAPPED_CAPACITY_ZONE',
      coordinates: coords,
      parcelSg26,
      supplyAuthority,
      supplyAuthorityRaw,
      supplyAuthorityObjectId,
      supplyAuthorityHostUsed,
      ...(supplyAuthorityUnavailableReason ? { supplyAuthorityUnavailableReason } : {}),
      nearestSubstation,
      transmissionZones,
      distributionZones,
      supplyAreaNote,
      statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      provenance,
    };

    const degraded = Boolean(partialWarning || truncated || failedSources.length > 0);
    cache.set(key, result, nowMs, { degraded });
    return result;
  })();

  cache.setInFlight(key, task);
  try {
    return await task;
  } finally {
    cache.deleteInFlight(key);
  }
}

/**
 * Derives an indicative public energizability tier from a live GridCapacityResult.
 * Uses the >= 5 MVA threshold aligned with acquisitionRadarService.ts without
 * exposing raw MVA, breaker, transformer, or fault-current telemetry.
 */
export function deriveEnergizabilityTier(result: GridCapacityResult): GridEnergizabilityTier {
  if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return 'UPSTREAM_UNAVAILABLE';
  }
  if (
    result.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE' ||
    (result.distributionZones.length === 0 && result.transmissionZones.length === 0)
  ) {
    return 'ESKOM_OR_UNMAPPED';
  }

  if (result.distributionZones.length > 0) {
    const hasEnergizableDx = result.distributionZones.some((zone) => {
      if (zone.spareCapacityFlag !== null && zone.spareCapacityFlag <= 0) {
        return false;
      }
      const capacityMva = zone.firmMva ?? zone.firmNumeric ?? zone.installedMva;
      return capacityMva !== null && capacityMva >= ENERGIZABLE_MVA_THRESHOLD;
    });
    return hasEnergizableDx ? 'ENERGIZABLE' : 'CONSTRAINED';
  }

  const hasEnergizableTx = result.transmissionZones.some((zone) => {
    const hasMva = zone.installedMva !== null && zone.installedMva >= ENERGIZABLE_MVA_THRESHOLD;
    const hasSpareBreakers = zone.spareBreakers !== null && zone.spareBreakers > 0;
    return hasMva || hasSpareBreakers;
  });
  return hasEnergizableTx ? 'ENERGIZABLE' : 'CONSTRAINED';
}

/**
 * Redacts a full GridCapacityResult into a bounded PublicGridCapacityPreview.
 * Strictly omits installedMva, firmMva, firmNumeric, spareBreakers, transformerCount,
 * existingFault3phKa, futureFault3phKa, and raw zone arrays.
 */
export function projectPublicGridCapacityPreview(
  result: GridCapacityResult,
): PublicGridCapacityPreview {
  const energizabilityTier = deriveEnergizabilityTier(result);

  const primaryDx = result.distributionZones.find(
    (z) => z.mainSubstation !== null || z.voltageLabel !== null || z.voltageKv !== null,
  ) ?? result.distributionZones[0];
  const primaryTx = result.transmissionZones.find(
    (z) => z.substation !== null || z.voltageKv !== null,
  ) ?? result.transmissionZones[0];

  const primaryMainSubstation =
    primaryDx?.mainSubstation ?? primaryTx?.substation ?? null;

  const voltageBandLabel =
    primaryDx?.voltageLabel ??
    (primaryDx?.voltageKv !== null && primaryDx?.voltageKv !== undefined
      ? `${primaryDx.voltageKv} kV`
      : primaryTx?.voltageKv !== null && primaryTx?.voltageKv !== undefined
        ? `${primaryTx.voltageKv} kV`
        : null);

  const preview: PublicGridCapacityPreview = {
    energizabilityTier,
    evidenceTier: result.evidenceTier,
    coordinates: [result.coordinates[0], result.coordinates[1]],
    parcelSg26: result.parcelSg26,
    primaryMainSubstation,
    voltageBandLabel,
    supplyAreaNote: result.supplyAreaNote,
    statutoryNotice: result.statutoryNotice,
    provenance: {
      dataset: result.provenance.dataset,
      datasetId: result.provenance.datasetId,
      attribution: result.provenance.attribution,
      licence: result.provenance.licence,
      retrievedAt: result.provenance.retrievedAt,
      sourcesQueried: [...result.provenance.sourcesQueried],
      ...(result.provenance.partialWarning
        ? { partialWarning: result.provenance.partialWarning }
        : {}),
    },
    telemetryLocked: true,
    ...(result.unavailableReason ? { unavailableReason: result.unavailableReason } : {}),
  };

  return preview;
}
