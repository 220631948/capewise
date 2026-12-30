/**
 * ============================================================
 * FILE: src/server/services/streetAlertsService.ts
 * PURPOSE:
 *   Read-only, short-TTL cached public preview service for City of Cape Town
 *   building-plan approvals and zoning activity by Cape Town suburb or erf
 *   number, backing `GET /api/public/street-alerts`.
 *
 * RESPONSIBILITIES:
 *   - Resolve a requested Cape Town suburb against curated municipal area
 *     bounding boxes (validated in EPSG:4326 via coordinateGuards)
 *   - Query CoCT Building Plan Approvals and Zoning FeatureServers with an
 *     8-second upstream timeout
 *   - Enforce strict allowlist projection and defensive PII scrubbing so zero
 *     owner names, emails, or phone numbers appear in public payloads
 *   - Cache responses in memory with a bounded 5-minute TTL so anonymous
 *     traffic cannot exhaust CoCT ArcGIS quotas
 *   - Degrade gracefully with structured advisory metadata when upstream CoCT
 *     registers time out or are unreachable
 *
 * ARCHITECTURE ROLE:
 *   Public acquisition preview service consumed by `streetAlertsRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - getStreetAlertsPreview()
 *   - createStreetAlertsCache()
 *   - sanitizePublicText()
 *   - resolveSuburbPreviewArea()
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards (validateWgs84Bbox, Wgs84Bbox)
 *   - ../../utils/capeTownMunicipalSearch (CAPE_TOWN_MUNICIPAL_AREAS)
 *   - ../../services/planning/developmentPrecedentService (queryBuildingPlanApprovalsInBbox, normaliseErfNumber)
 *   - ../../agent-core/tools/arcGisQuery (COCT_FEATURE_ENDPOINTS, queryFeatureServer)
 *   - ../../config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED, WD_STAT_01_NO_PI_CLEARED)
 *
 * DATA FLOW:
 *   Input:  Optional suburb name/code and optional erf number
 *   Output: Cached or live PII-free StreetAlertsPreviewResponse with CoCT attribution
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation for public /street-alerts funnel.
 * ============================================================
 */

import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards.ts';
import { CAPE_TOWN_MUNICIPAL_AREAS } from '../../utils/capeTownMunicipalSearch.ts';
import {
  normaliseErfNumber,
  queryBuildingPlanApprovalsInBbox,
} from '../../services/planning/developmentPrecedentService.ts';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '../../agent-core/tools/arcGisQuery.ts';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '../../config/complianceFlags.ts';

export const STREET_ALERTS_UPSTREAM_TIMEOUT_MS = 8_000;
export const STREET_ALERTS_CACHE_TTL_MS = 5 * 60 * 1000;
export const STREET_ALERTS_CACHE_MAX_ENTRIES = 200;
export const STREET_ALERTS_MAX_ITEMS = 12;

export const STREET_ALERTS_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Building Plan Approvals & Zoning Registers';

export const STREET_ALERTS_ADVISORY_NOTICE = COCT_COMMERCIAL_CLEARANCE_APPROVED
  ? 'Municipal register preview sourced from City of Cape Town Open Data.'
  : 'Advisory preview only: records are sourced from City of Cape Town Open Data Portal registers and do not constitute statutory approval, municipal consent, or commercial clearance. Confirm all figures directly with the City of Cape Town.';

export const STREET_ALERTS_PRIVACY_NOTICE = WD_STAT_01_NO_PI_CLEARED
  ? 'Public municipal activity preview.'
  : 'Personal owner details (names, phone numbers, email addresses, and identity numbers) are excluded from public street alert previews.';

export type StreetAlertRegister = 'building_plans' | 'zoning';

export interface StreetAlertPreviewItem {
  id: string;
  sourceRegister: StreetAlertRegister;
  erfNumber: string;
  suburb: string;
  title: string;
  stage: string;
  eventDate: string | null;
  areaSqm: number | null;
  zoneCode: string | null;
  retrievedAt: string;
}

export interface StreetAlertsPreviewResponse {
  suburb: string;
  areaCode: string;
  region: string;
  erfNumber: string | null;
  items: StreetAlertPreviewItem[];
  totalCount: number;
  retrievedAt: string;
  cached: boolean;
  upstreamUnavailable: boolean;
  upstreamErrors: string[];
  attribution: string;
  advisoryNotice: string;
  privacyNotice: string;
}

export interface StreetAlertsCacheEntry {
  expiresAtMs: number;
  value: Omit<StreetAlertsPreviewResponse, 'cached'>;
}

export interface StreetAlertsCache {
  get: (key: string, nowMs: number) => Omit<StreetAlertsPreviewResponse, 'cached'> | null;
  set: (key: string, value: Omit<StreetAlertsPreviewResponse, 'cached'>, nowMs: number) => void;
  clear: () => void;
  size: () => number;
}

export interface StreetAlertsPreviewDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  cache?: StreetAlertsCache;
}

export function createStreetAlertsCache(
  ttlMs: number = STREET_ALERTS_CACHE_TTL_MS,
  maxEntries: number = STREET_ALERTS_CACHE_MAX_ENTRIES,
): StreetAlertsCache {
  const store = new Map<string, StreetAlertsCacheEntry>();

  return {
    get(key: string, nowMs: number) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAtMs <= nowMs) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key: string, value: Omit<StreetAlertsPreviewResponse, 'cached'>, nowMs: number) {
      if (store.size >= maxEntries && !store.has(key)) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, {
        expiresAtMs: nowMs + ttlMs,
        value,
      });
    },
    clear() {
      store.clear();
    },
    size() {
      return store.size;
    },
  };
}

const DEFAULT_STREET_ALERTS_CACHE = createStreetAlertsCache();

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+27|0)[0-9\s().-]{8,14}/g;
const SA_ID_PATTERN = /\b\d{13}\b/g;

/**
 * Defensive scrubber ensuring no accidental email, phone number, or 13-digit
 * identity number embedded in upstream free-text descriptions leaks into public
 * street-alert previews.
 */
export function sanitizePublicText(raw: unknown, fallback: string = ''): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = raw
    .replace(EMAIL_PATTERN, '[redacted]')
    .replace(PHONE_PATTERN, '[redacted]')
    .replace(SA_ID_PATTERN, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export interface ResolvedSuburbPreviewArea {
  code: string;
  suburb: string;
  region: string;
  bbox: Wgs84Bbox;
}

export function listStreetAlertSuburbs(): Array<{
  code: string;
  suburb: string;
  region: string;
}> {
  return CAPE_TOWN_MUNICIPAL_AREAS.map((area) => ({
    code: area.code,
    suburb: area.suburb,
    region: area.region,
  }));
}

export function resolveSuburbPreviewArea(suburbQuery?: string | null): ResolvedSuburbPreviewArea {
  const normalized = typeof suburbQuery === 'string' ? suburbQuery.trim().toLowerCase() : '';
  let matched = CAPE_TOWN_MUNICIPAL_AREAS[1] ?? CAPE_TOWN_MUNICIPAL_AREAS[0]; // Default: Sea Point & Camps Bay

  if (normalized) {
    const exact = CAPE_TOWN_MUNICIPAL_AREAS.find(
      (a) => a.suburb.toLowerCase() === normalized || a.code.toLowerCase() === normalized,
    );
    const partial =
      exact ??
      CAPE_TOWN_MUNICIPAL_AREAS.find(
        (a) =>
          a.suburb.toLowerCase().includes(normalized) ||
          normalized.includes(a.suburb.toLowerCase()) ||
          a.description.toLowerCase().includes(normalized),
      );
    if (partial) {
      matched = partial;
    }
  }

  const bboxValidation = validateWgs84Bbox(matched.bbox);
  if (!bboxValidation.valid) {
    throw new Error(`Invalid municipal area bounding box for ${matched.suburb}`);
  }

  return {
    code: matched.code,
    suburb: matched.suburb,
    region: matched.region,
    bbox: bboxValidation.bbox,
  };
}

function normalizeErfFilter(rawErf?: string | null): string | null {
  if (typeof rawErf !== 'string') return null;
  const trimmed = rawErf.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/^erf\s*/i, '').trim();
  const normalized = normaliseErfNumber(stripped);
  return normalized || stripped.toUpperCase();
}

function matchesErfFilter(candidateErf: string, filterErf: string | null): boolean {
  if (!filterErf) return true;
  const normalizedCandidate = normaliseErfNumber(candidateErf) || candidateErf.trim().toUpperCase();
  return (
    normalizedCandidate === filterErf ||
    normalizedCandidate.startsWith(filterErf) ||
    candidateErf.trim().toUpperCase() === filterErf
  );
}

export async function getStreetAlertsPreview(
  params: { suburb?: string | null; erf?: string | null },
  deps: StreetAlertsPreviewDeps = {},
): Promise<StreetAlertsPreviewResponse> {
  const now = deps.now ?? (() => new Date());
  const nowMs = now().getTime();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = Math.min(
    STREET_ALERTS_UPSTREAM_TIMEOUT_MS,
    Math.max(1_000, deps.timeoutMs ?? STREET_ALERTS_UPSTREAM_TIMEOUT_MS),
  );
  const cache = deps.cache ?? DEFAULT_STREET_ALERTS_CACHE;

  const area = resolveSuburbPreviewArea(params.suburb);
  const erfFilter = normalizeErfFilter(params.erf);
  const cacheKey = `${area.code}::${erfFilter ?? '*'}`;

  const cachedValue = cache.get(cacheKey, nowMs);
  if (cachedValue) {
    return {
      ...cachedValue,
      cached: true,
    };
  }

  const retrievedAt = now().toISOString();
  const upstreamErrors: string[] = [];
  const items: StreetAlertPreviewItem[] = [];

  const [buildingPlansResult, zoningResult] = await Promise.all([
    queryBuildingPlanApprovalsInBbox(area.bbox, {
      fetchImpl,
      now,
      timeoutMs,
    }).catch(() => ({
      records: [],
      retrievedAt,
      unavailableReason: 'upstream_error' as const,
    })),
    queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.zoning,
      {
        bbox: area.bbox,
        maxFeatures: 25,
        timeoutMs,
      },
      fetchImpl,
    ).catch((err: unknown) => {
      const reason =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
          ? 'timeout'
          : 'upstream_error';
      upstreamErrors.push(`zoning:${reason}`);
      return null;
    }),
  ]);

  if (buildingPlansResult.unavailableReason) {
    upstreamErrors.push(`building_plans:${buildingPlansResult.unavailableReason}`);
  } else {
    for (const rec of buildingPlansResult.records) {
      if (!matchesErfFilter(rec.erfNumber, erfFilter)) {
        continue;
      }
      const eventDate = rec.approvalDate || rec.submissionDate || rec.commencementDate || null;
      const workDesc = sanitizePublicText(rec.workDescription || rec.caseType, 'Building plan activity');
      items.push({
        id: `bp-${sanitizePublicText(rec.caseId, rec.erfNumber)}`,
        sourceRegister: 'building_plans',
        erfNumber: sanitizePublicText(rec.erfNumber, 'Unlisted'),
        suburb: sanitizePublicText(rec.suburb, area.suburb),
        title: workDesc,
        stage: sanitizePublicText(rec.stage, 'Recorded'),
        eventDate,
        areaSqm: typeof rec.areaNewWorkSqm === 'number' && Number.isFinite(rec.areaNewWorkSqm)
          ? rec.areaNewWorkSqm
          : null,
        zoneCode: null,
        retrievedAt: buildingPlansResult.retrievedAt || retrievedAt,
      });
    }
  }

  if (zoningResult && Array.isArray(zoningResult.features)) {
    const seenZoningKeys = new Set<string>();
    for (const feature of zoningResult.features) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const zoneCode = sanitizePublicText(
        props.ZONING_CODE ?? props.CODE ?? props.ZONING ?? props.INT_ZONE_CODE,
        '',
      );
      const zoneDesc = sanitizePublicText(
        props.INT_ZONE_DESC ?? props.ZONE_DESC ?? zoneCode,
        'Municipal zoning record',
      );
      if (!zoneCode && !zoneDesc) continue;

      const rawErf = sanitizePublicText(
        props.PRTY_NMBR ?? props.ERF_NUMBER ?? props.erfNumber ?? props.SL_LAND_PRCL_KEY,
        '',
      );
      if (erfFilter && (!rawErf || !matchesErfFilter(rawErf, erfFilter))) {
        continue;
      }
      const erfDisplay = rawErf || 'Suburb zone';
      const dedupeKey = `${erfDisplay}::${zoneCode}::${zoneDesc}`;
      if (seenZoningKeys.has(dedupeKey)) continue;
      seenZoningKeys.add(dedupeKey);

      items.push({
        id: `zn-${sanitizePublicText(String(props.OBJECTID ?? feature.id ?? seenZoningKeys.size))}`,
        sourceRegister: 'zoning',
        erfNumber: erfDisplay,
        suburb: sanitizePublicText(props.OFC_SBRB_NAME ?? props.SUBURB, area.suburb),
        title: zoneCode && zoneDesc !== zoneCode ? `${zoneCode} — ${zoneDesc}` : zoneDesc,
        stage: 'Active zoning',
        eventDate: null,
        areaSqm: null,
        zoneCode: zoneCode || null,
        retrievedAt,
      });
    }
  }

  // Sort building plans (with recent dates) ahead of general zoning records, bounded to max items
  items.sort((a, b) => {
    if (a.sourceRegister !== b.sourceRegister) {
      return a.sourceRegister === 'building_plans' ? -1 : 1;
    }
    const dateA = a.eventDate ? Date.parse(a.eventDate) : 0;
    const dateB = b.eventDate ? Date.parse(b.eventDate) : 0;
    return (Number.isFinite(dateB) ? dateB : 0) - (Number.isFinite(dateA) ? dateA : 0);
  });

  const slicedItems = items.slice(0, STREET_ALERTS_MAX_ITEMS);
  const upstreamUnavailable =
    upstreamErrors.length >= 2 || (upstreamErrors.length > 0 && slicedItems.length === 0);

  const payload: Omit<StreetAlertsPreviewResponse, 'cached'> = {
    suburb: area.suburb,
    areaCode: area.code,
    region: area.region,
    erfNumber: erfFilter,
    items: slicedItems,
    totalCount: items.length,
    retrievedAt,
    upstreamUnavailable,
    upstreamErrors,
    attribution: STREET_ALERTS_ATTRIBUTION,
    advisoryNotice: STREET_ALERTS_ADVISORY_NOTICE,
    privacyNotice: STREET_ALERTS_PRIVACY_NOTICE,
  };

  // Only cache healthy/partial responses so transient outages recover immediately on retry
  if (!upstreamUnavailable) {
    cache.set(cacheKey, payload, nowMs);
  }

  return {
    ...payload,
    cached: false,
  };
}
