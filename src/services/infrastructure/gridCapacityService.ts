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
 *   - 2026-12-31: Bypass shared TTL cache when partialWarning is set (keep inFlight coalescing).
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
import type {
  DistributionCapacityZone,
  GridCapacityResult,
  SupplyAuthority,
  TransmissionCapacityZone,
} from '../../types/gridCapacity';
import {
  findNearestSubstation,
  normalizeSupplyAuthority,
  type RawSubstationFeature,
} from './wheelingEligibilityService';

export const ODP_SPLIT_12_HOSTS = [
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer',
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer',
] as const;

export const ODP_SPLIT_1_HOSTS = [
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer',
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer',
] as const;

const TX_LAYER_ID = 36;
const DX_LAYER_ID = 37;
const SUPPLY_AUTHORITY_LAYER_ID = 3;
const SUBSTATIONS_LAYER_ID = 0;
const SUBSTATIONS_SEARCH_RADIUS_METERS = 5_000;
const TX_OUT_FIELDS = 'OBJECTID,Status,Voltage_kV,Instld_MVA,NumSpreBkr,Year,Substation';
const DX_OUT_FIELDS =
  'OBJECTID,MAINSUBSTATION,VOLTAGE,Instld_MVA,Firm_MVA,Firm,Spare,Trfr,NumSpreBkr,TX_DX,I3ph_kA1,I3ph_kA2,Year';
const SUPPLY_AUTHORITY_OUT_FIELDS = 'OBJECTID,SUPPLY_AUTHORITY';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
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

interface CacheEntry {
  expiresAt: number;
  value: GridCapacityResult;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<GridCapacityResult>>();

export function clearGridCapacityCache(): void {
  cache.clear();
  inFlight.clear();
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

interface LayerOutcome {
  ok: boolean;
  features: RawEsriFeature[];
  reason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

async function queryLayerWithFailover(
  layerId: number,
  outFields: string,
  coords: [number, number],
  deps: Required<Pick<GridCapacityDependencies, 'fetchImpl' | 'timeoutMs' | 'hosts'>>,
  options?: { returnGeometry?: boolean; distanceMeters?: number; resultRecordCount?: number },
): Promise<LayerOutcome> {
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

  let lastReason: 'timeout' | 'upstream_error' | 'invalid_response' = 'upstream_error';
  for (const host of deps.hosts) {
    const url = `${host}/${layerId}/query?${params.toString()}`;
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

function resolveSupplyAuthorityFromFeatures(features: readonly RawEsriFeature[]): {
  supplyAuthority: SupplyAuthority;
  supplyAuthorityRaw: string | null;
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
      };
    }
  }
  return { supplyAuthority: 'UNKNOWN', supplyAuthorityRaw: null };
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

function evictCacheIfFull(): void {
  if (cache.size < CACHE_MAX_ENTRIES) return;
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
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
  const key = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > nowDate.getTime()) {
    return { ...cached.value, parcelSg26 };
  }

  const existing = inFlight.get(key);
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
      queryLayerWithFailover(TX_LAYER_ID, TX_OUT_FIELDS, coords, resolvedDeps),
      queryLayerWithFailover(DX_LAYER_ID, DX_OUT_FIELDS, coords, resolvedDeps),
      queryLayerWithFailover(
        SUPPLY_AUTHORITY_LAYER_ID,
        SUPPLY_AUTHORITY_OUT_FIELDS,
        coords,
        split1Deps,
      ),
      queryLayerWithFailover(
        SUBSTATIONS_LAYER_ID,
        '*',
        coords,
        split1Deps,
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
        'ODP_SPLIT_12/FeatureServer/36',
        'ODP_SPLIT_12/FeatureServer/37',
        'ODP_SPLIT_1/FeatureServer/3',
        'ODP_SPLIT_1/FeatureServer/0',
      ],
    };

    const { supplyAuthority, supplyAuthorityRaw } = saRes.ok
      ? resolveSupplyAuthorityFromFeatures(saRes.features)
      : { supplyAuthority: 'UNKNOWN' as const, supplyAuthorityRaw: null };

    const nearestSubstation = subRes.ok
      ? findNearestSubstation(coords, subRes.features as readonly RawSubstationFeature[])
      : null;

    if (!txRes.ok && !dxRes.ok) {
      return {
        evidenceTier: 'UPSTREAM_UNAVAILABLE',
        coordinates: coords,
        parcelSg26,
        supplyAuthority,
        supplyAuthorityRaw,
        nearestSubstation,
        transmissionZones: [],
        distributionZones: [],
        supplyAreaNote:
          supplyAuthority === 'ESKOM' ? GRID_ESKOM_SUPPLY_NOTE : GRID_UNMAPPED_SUPPLY_NOTE,
        statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
        provenance: baseProvenance,
        unavailableReason: txRes.reason ?? dxRes.reason ?? 'upstream_error',
      };
    }

    const transmissionZones = txRes.ok ? mapTransmission(txRes.features) : [];
    const distributionZones = dxRes.ok ? mapDistribution(dxRes.features) : [];
    const hasHit = transmissionZones.length > 0 || distributionZones.length > 0;

    const partialWarnings: string[] = [];
    if (!txRes.ok) {
      partialWarnings.push(
        'Transmission capacity layer (132kV/66kV) was unreachable; showing distribution only.',
      );
    }
    if (!dxRes.ok) {
      partialWarnings.push(
        'Distribution substation layer was unreachable; showing transmission only.',
      );
    }
    if (!saRes.ok) {
      partialWarnings.push(
        'Electricity supply authority boundary layer was unreachable; supply jurisdiction could not be confirmed.',
      );
    }
    const partialWarning = partialWarnings.length > 0 ? partialWarnings.join(' ') : undefined;

    const supplyAreaNote =
      supplyAuthority === 'ESKOM'
        ? GRID_ESKOM_SUPPLY_NOTE
        : hasHit
          ? GRID_MAPPED_SUPPLY_NOTE
          : GRID_UNMAPPED_SUPPLY_NOTE;

    const result: GridCapacityResult = {
      evidenceTier: hasHit ? 'TIER_1_OFFICIAL_GRID_CAPACITY' : 'NO_MAPPED_CAPACITY_ZONE',
      coordinates: coords,
      parcelSg26,
      supplyAuthority,
      supplyAuthorityRaw,
      nearestSubstation,
      transmissionZones,
      distributionZones,
      supplyAreaNote,
      statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      provenance: partialWarning ? { ...baseProvenance, partialWarning } : baseProvenance,
    };

    if (!partialWarning) {
      evictCacheIfFull();
      cache.set(key, { expiresAt: nowDate.getTime() + CACHE_TTL_MS, value: result });
    }
    return result;
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}
