/**
 * ============================================================
 * FILE: src/services/planning/heritageInventoryAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript live adapter for City of Cape Town individual-erf
 *   Heritage Inventory Grading (ODP_SPLIT_3 / FeatureServer / 2, DATA-031)
 *   covering Grade I, II, IIIA, IIIB, and IIIC resources outside and inside
 *   HPOZ precincts.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject Null Island [0, 0].
 *   - Query CoCT ODP_SPLIT_3/FeatureServer/2 by point spatial intersection with
 *     bounded LRU+TTL caching (15 minutes, max 500 entries) and request timeout.
 *   - Normalize City of Cape Town grading values (Grade I, II, IIIA, IIIB, IIIC).
 *   - Return honest UNAVAILABLE or NOT_LISTED verdicts without ever claiming a
 *     parcel is heritage-clear (NHRA Section 34 applies province-wide).
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS domain module consumed by HeritageService.ts, server.ts
 *   (/api/planning/heritage/:parcelId), and heritageLookup.ts. Must remain free
 *   of Express, Firebase, and browser DOM imports.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export const ODP_SPLIT_3_HERITAGE_INVENTORY_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/2/query';

export const HERITAGE_INVENTORY_DATASET_ID = 'DATA-031' as const;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

export type CoctHeritageGrade =
  | 'Grade I'
  | 'Grade II'
  | 'Grade IIIA'
  | 'Grade IIIB'
  | 'Grade IIIC';

export type ErfHeritageGradingStatus = 'MATCHED' | 'NOT_LISTED' | 'UNAVAILABLE';

export interface ErfHeritageGradingResult {
  status: ErfHeritageGradingStatus;
  grade: CoctHeritageGrade | null;
  rawGrade: string | null;
  siteName: string | null;
  nhraStatus: string | null;
  statementOfSignificance: string | null;
  datasetId: typeof HERITAGE_INVENTORY_DATASET_ID;
  dataSource: 'cct-odp-split3-inventory-live' | 'unavailable';
  retrievedAt: string;
  unavailableReason: string | null;
  advisoryNotice: string;
}

export interface HeritageInventoryDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  bypassCache?: boolean;
}

interface InventoryCacheEntry {
  result: ErfHeritageGradingResult;
  fetchedAtMs: number;
}

const inventoryCache = new Map<string, InventoryCacheEntry>();

export function clearErfHeritageGradingCache(): void {
  inventoryCache.clear();
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

/**
 * Normalizes CoCT Heritage Inventory grading strings (e.g. "3A", "IIIA",
 * "Grade 3A", "Grade IIIA", "Grade 1", "II") into canonical NHRA Grade I-IIIC.
 */
export function normalizeCoctHeritageGrade(raw: unknown): CoctHeritageGrade | null {
  const s = cleanStr(raw);
  if (!s) return null;
  const compact = s.toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (
    compact === 'GRADEIIIA' ||
    compact === 'GRADE3A' ||
    compact === 'IIIA' ||
    compact === '3A'
  ) {
    return 'Grade IIIA';
  }
  if (
    compact === 'GRADEIIIB' ||
    compact === 'GRADE3B' ||
    compact === 'IIIB' ||
    compact === '3B'
  ) {
    return 'Grade IIIB';
  }
  if (
    compact === 'GRADEIIIC' ||
    compact === 'GRADE3C' ||
    compact === 'IIIC' ||
    compact === '3C'
  ) {
    return 'Grade IIIC';
  }
  if (
    compact === 'GRADEII' ||
    compact === 'GRADE2' ||
    compact === 'II' ||
    compact === '2' ||
    compact === 'PHS'
  ) {
    return 'Grade II';
  }
  if (
    compact === 'GRADEI' ||
    compact === 'GRADE1' ||
    compact === 'I' ||
    compact === '1' ||
    compact === 'NHS'
  ) {
    return 'Grade I';
  }

  // Fallback substring checks for verbose descriptions like "Grade IIIA - High Local Significance"
  const upper = s.toUpperCase();
  if (/\b(III\s*A|3\s*A)\b/.test(upper)) return 'Grade IIIA';
  if (/\b(III\s*B|3\s*B)\b/.test(upper)) return 'Grade IIIB';
  if (/\b(III\s*C|3\s*C)\b/.test(upper)) return 'Grade IIIC';
  if (/\bGRADE\s*(II|2)\b/.test(upper)) return 'Grade II';
  if (/\bGRADE\s*(I|1)\b/.test(upper)) return 'Grade I';

  return null;
}

function cacheKeyForCoords(lng: number, lat: number): string {
  return `${lng.toFixed(5)},${lat.toFixed(5)}`;
}

function setBoundedCache(key: string, entry: InventoryCacheEntry): void {
  if (inventoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = inventoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      inventoryCache.delete(oldestKey);
    }
  }
  inventoryCache.set(key, entry);
}

/**
 * Parses an ArcGIS GeoJSON or Esri JSON FeatureSet response from
 * ODP_SPLIT_3 / FeatureServer / 2 into an ErfHeritageGradingResult.
 */
export function parseErfHeritageGradingResponse(
  raw: unknown,
  retrievedAt: string
): ErfHeritageGradingResult {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid Heritage Inventory payload');
  }

  const obj = raw as {
    error?: { message?: string; code?: number };
    features?: Array<{
      properties?: Record<string, unknown>;
      attributes?: Record<string, unknown>;
    }>;
  };

  if (obj.error) {
    throw new Error(obj.error.message || `ArcGIS error ${obj.error.code ?? 'unknown'}`);
  }

  if (!Array.isArray(obj.features)) {
    throw new Error('Heritage Inventory payload missing features array');
  }

  if (obj.features.length === 0) {
    return {
      status: 'NOT_LISTED',
      grade: null,
      rawGrade: null,
      siteName: null,
      nhraStatus: null,
      statementOfSignificance: null,
      datasetId: HERITAGE_INVENTORY_DATASET_ID,
      dataSource: 'cct-odp-split3-inventory-live',
      retrievedAt,
      unavailableReason: null,
      advisoryNotice:
        'No individual-erf grading matched in the CoCT Heritage Inventory layer at this location. This does not mean the parcel is heritage-clear — NHRA Section 34 applies province-wide to any structure 60 years or older.',
    };
  }

  // Prefer the first feature that carries a recognizable CoCT grade, else fall back to feature 0
  let chosenProps: Record<string, unknown> =
    obj.features[0]?.properties ?? obj.features[0]?.attributes ?? {};
  let matchedGrade: CoctHeritageGrade | null = null;
  let matchedRawGrade: string | null = null;

  for (const feat of obj.features) {
    const p = feat?.properties ?? feat?.attributes ?? {};
    const candidateRaw =
      cleanStr(p.CITY_GRD) ??
      cleanStr(p.PROPOSED_GRD) ??
      cleanStr(p.NHRA_GRD) ??
      cleanStr(p.HERITAGE_GRD) ??
      cleanStr(p.GRD) ??
      cleanStr(p.GRADING);
    const normalized = normalizeCoctHeritageGrade(candidateRaw);
    if (normalized) {
      chosenProps = p;
      matchedGrade = normalized;
      matchedRawGrade = candidateRaw;
      break;
    }
    if (!matchedRawGrade && candidateRaw) {
      chosenProps = p;
      matchedRawGrade = candidateRaw;
    }
  }

  const siteName =
    cleanStr(chosenProps.SITE_NAME) ??
    cleanStr(chosenProps.B_NAME) ??
    cleanStr(chosenProps.NAME) ??
    cleanStr(chosenProps.CNSR_AREA);
  const nhraStatus =
    cleanStr(chosenProps.NHRA_STTS) ??
    cleanStr(chosenProps.STTS) ??
    cleanStr(chosenProps.FORMAL_PROT);
  const statementOfSignificance =
    cleanStr(chosenProps.STMT_SGNF) ??
    cleanStr(chosenProps.SIGNIFICANCE) ??
    cleanStr(chosenProps.HIST_NOTE);

  if (!matchedGrade) {
    return {
      status: 'NOT_LISTED',
      grade: null,
      rawGrade: matchedRawGrade,
      siteName,
      nhraStatus,
      statementOfSignificance,
      datasetId: HERITAGE_INVENTORY_DATASET_ID,
      dataSource: 'cct-odp-split3-inventory-live',
      retrievedAt,
      unavailableReason: null,
      advisoryNotice:
        'An inventory record was returned without a canonical Grade I to IIIC classification. Verify grading directly with CoCT Environmental & Heritage Management; NHRA Section 34 applies province-wide.',
    };
  }

  const authorityHint =
    matchedGrade === 'Grade I'
      ? 'SAHRA national heritage permit authority applies.'
      : matchedGrade === 'Grade II'
        ? 'Heritage Western Cape (HWC) provincial permit authority applies.'
        : 'City of Cape Town Environmental & Heritage Management (E&HM) and HWC consultation apply for alterations or adaptive reuse.';

  return {
    status: 'MATCHED',
    grade: matchedGrade,
    rawGrade: matchedRawGrade,
    siteName,
    nhraStatus,
    statementOfSignificance,
    datasetId: HERITAGE_INVENTORY_DATASET_ID,
    dataSource: 'cct-odp-split3-inventory-live',
    retrievedAt,
    unavailableReason: null,
    advisoryNotice: `Matched CoCT Heritage Inventory ${matchedGrade}${siteName ? ` (${siteName})` : ''}. ${authorityHint}`,
  };
}

function buildUnavailableResult(reason: string, retrievedAt: string): ErfHeritageGradingResult {
  return {
    status: 'UNAVAILABLE',
    grade: null,
    rawGrade: null,
    siteName: null,
    nhraStatus: null,
    statementOfSignificance: null,
    datasetId: HERITAGE_INVENTORY_DATASET_ID,
    dataSource: 'unavailable',
    retrievedAt,
    unavailableReason: reason,
    advisoryNotice:
      'Individual-erf CoCT Heritage Inventory Grading could not be verified because the live service is currently unavailable. Do not treat this parcel as heritage-clear — verify erf grading with CoCT E&HM and confirm structure age under NHRA Section 34.',
  };
}

/**
 * Queries live CoCT ODP_SPLIT_3 / FeatureServer / 2 (DATA-031) for individual-erf
 * heritage grading at EPSG:4326 [longitude, latitude] with bounded TTL caching
 * and honest unavailable fallback.
 */
export async function evaluateErfHeritageGradingLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  deps: HeritageInventoryDeps = {}
): Promise<ErfHeritageGradingResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const retrievedAt = nowDate.toISOString();

  const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    return buildUnavailableResult(
      'Invalid EPSG:4326 coordinates or Null-Island [0, 0] rejected',
      retrievedAt
    );
  }

  const [lng, lat] = coords;
  const key = cacheKeyForCoords(lng, lat);

  if (!deps.bypassCache && !deps.endpoint) {
    const cached = inventoryCache.get(key);
    if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
      return cached.result;
    }
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return buildUnavailableResult('fetch is not available for Heritage Inventory query', retrievedAt);
  }

  const baseUrl = deps.endpoint ?? ODP_SPLIT_3_HERITAGE_INVENTORY_URL;
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'false',
    resultRecordCount: '5',
    f: 'json',
  });

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const res = await fetchImpl(`${baseUrl}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return buildUnavailableResult(`Heritage Inventory upstream HTTP ${res.status}`, retrievedAt);
    }

    const rawText = await res.text();
    if (rawText.length > MAX_RESPONSE_BYTES) {
      return buildUnavailableResult('Heritage Inventory response exceeded size budget', retrievedAt);
    }

    const parsed = JSON.parse(rawText);
    const result = parseErfHeritageGradingResponse(parsed, retrievedAt);

    if (!deps.endpoint) {
      setBoundedCache(key, { result, fetchedAtMs: nowMs });
    }

    return result;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return buildUnavailableResult(reason, retrievedAt);
  }
}
