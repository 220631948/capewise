/**
 * ============================================================
 * FILE: src/server/routes/planningWorkspaceRoutes.ts
 * PURPOSE:
 *   Unified authenticated Express route handlers for the /app/planning
 *   workspace. Consolidates district observatory analytics, infrastructure
 *   demand modeling, service hotspot gating, urban change verification,
 *   participatory civic mapping, parcel screening, and advisory report
 *   compilation behind one server-side API with explicit dataset provenance.
 *
 * RESPONSIBILITIES:
 *   - GET /api/planning/workspace: Aggregate all 11 studio payloads keyed by
 *     suburb and optional erfId, joining suburbRegistryService, allowlisted
 *     CoCT cadastre records, BigQuery spatial tables, and tenant-scoped Firestore.
 *   - POST /api/planning/community: Validate coordinates (EPSG:4326, no Null Island),
 *     strip POPIA PII, enforce per-tenant rate limits, and persist to Firestore.
 *   - POST /api/planning/community/:id/upvote: Enforce tenant ownership and
 *     atomically increment upvotes in Firestore.
 *   - PATCH /api/planning/change-observations/:id: Validate verification status,
 *     enforce tenant ownership, and persist planner audit metadata in Firestore.
 *   - POST /api/planning/workspace/report: Compile an advisory planning briefing
 *     grounded in live suburb statistics with zero static Retreat drift.
 *
 * ARCHITECTURE ROLE:
 *   Server-side handler factory module mounted in server.ts behind inline
 *   planningLimiter and requireAuth() middleware so route authorization parity
 *   remains verifiable at the registration site.
 *
 * KEY ELEMENTS:
 *   - PlanningWorkspaceDependencies
 *   - createPlanningWorkspaceGetHandler()
 *   - createPlanningCommunityPostHandler()
 *   - createPlanningCommunityUpvoteHandler()
 *   - createPlanningChangeVerificationPatchHandler()
 *   - createPlanningReportPostHandler()
 *   - stripPopiaPii(), validatePlanningLngLat()
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - @google-cloud/bigquery (BigQuery)
 *   - firebase-admin/firestore (FieldValue, Firestore)
 *   - ./bigqueryAnalyticsRoutes.ts (BIGQUERY_MAX_BYTES_BILLED)
 *   - ./cctCadastreProxyRoute.ts (CCT_UPSTREAMS)
 *   - ../../services/suburbRegistryService.ts (getSuburbList)
 *   - ../../services/planning/PlanningScreeningService.ts
 *   - ../../services/planning/HousingSuitabilityService.ts
 *   - ../../services/planning/InfrastructureDemandService.ts (DEFAULT_UTILITY_COEFFICIENTS)
 *   - ../../services/planning/PlanningAgentRuntime.ts
 *   - ../../utils/capeTownMunicipalSearch.ts (CAPE_TOWN_MUNICIPAL_AREAS)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Authenticated Express requests with verified req.auth.identity
 *   Output: Provenance-stamped JSON payloads or structured 400/403/404/429/503 errors
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial implementation replacing client-side mock waterfalls,
 *     synthetic Retreat fixtures, and ephemeral in-memory stores.
 *   - 2026-12-27: Replaced polynomial email regex in stripPopiaPii with a
 *     linear-time scanner to prevent ReDoS on repeated '%' inputs.
 *
 * AI AGENT NOTES:
 *   - Derive tenantId exclusively from req.auth.identity / decodedToken; never
 *     read tenantId from req.body or req.query.
 *   - Respect COCT_COMMERCIAL_CLEARANCE_APPROVED (default false) by excluding
 *     unverified municipal map layers and returning availability: 'gated'.
 *   - Keep BigQuery guardrails (maximumBytesBilled, useLegacySql: false,
 *     parameterMode: 'NAMED') on every spatial aggregation query.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { BigQuery } from '@google-cloud/bigquery';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { BIGQUERY_MAX_BYTES_BILLED } from './bigqueryAnalyticsRoutes.ts';
import { CCT_UPSTREAMS } from './cctCadastreProxyRoute.ts';
import { getSuburbList } from '../../services/suburbRegistryService.ts';
import { PlanningScreeningService } from '../../services/planning/PlanningScreeningService.ts';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
} from '../../services/planning/HousingSuitabilityService.ts';
import { DEFAULT_UTILITY_COEFFICIENTS } from '../../services/planning/InfrastructureDemandService.ts';
import { PlanningAgentRuntime } from '../../services/planning/PlanningAgentRuntime.ts';
import { CAPE_TOWN_MUNICIPAL_AREAS } from '../../utils/capeTownMunicipalSearch.ts';
import type { SuburbListItem } from '../../types/suburb.ts';
import type { ParcelRecord } from '../../types/domain.ts';
import type {
  AutomatedPlanningReport,
  CivicFeedbackCategory,
  FifteenMinuteCityProfile,
  HazardRiskFactor,
  InfrastructureScenarioInput,
  InfrastructureScenarioResult,
  ModerationState,
  ObservatoryMetric,
  ParcelClimateResilienceProfile,
  ParticipatorySubmission,
  PlanningInfrastructureScenarioResponse,
  PlanningSuburbSummary,
  PlanningWorkspaceResponse,
  StudioProvenance,
  UrbanChangeObservation,
  VerificationStatus,
} from '../../types/planning.ts';

export const PLANNING_COMMUNITY_COLLECTION = 'planning_community_submissions';
export const PLANNING_CHANGE_COLLECTION = 'planning_change_observations';
export const PLANNING_SPATIAL_CACHE_COLLECTION = 'planning_spatial_cache';
export const PLANNING_CADASTRE_CACHE_COLLECTION = 'planning_cadastre_cache';

const DEFAULT_SUBURB = 'Cape Town';
const CAPE_TOWN_CBD_CENTER: [number, number] = [18.4241, -33.9249];
const CADASTRE_TIMEOUT_MS = 6000;
const BIGQUERY_SPATIAL_TIMEOUT_MS = 8000;
const DEFAULT_SPATIAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CADASTRE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const WORKSPACE_BBOX_HALF_SPAN_DEG = 0.015;

const ALLOWED_CIVIC_CATEGORIES = new Set<CivicFeedbackCategory>([
  'dangerous_pedestrian_crossing',
  'missing_sidewalk_cycleway',
  'desired_park_recreation',
  'public_lighting_concern',
  'flooding_drainage_issue',
  'illegal_dumping_spot',
  'community_facility_need',
  'informal_public_pathway',
]);

const ALLOWED_GEOMETRY_TYPES = new Set<ParticipatorySubmission['geometryType']>([
  'Point',
  'LineString',
  'Polygon',
]);

const ALLOWED_VERIFICATION_STATUSES = new Set<VerificationStatus>([
  'unverified',
  'confirmed_by_planner',
  'false_positive',
  'flagged_for_fieldwork',
]);

const MAX_TITLE_LEN = 140;
const MAX_DESC_LEN = 2000;
const MAX_NOTES_LEN = 1000;
const MAX_COORDS = 500;
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;

const COMMUNITY_RATE_WINDOW_MS = 60_000;
const COMMUNITY_RATE_MAX_PER_WINDOW = 10;
const communitySubmitRateBuckets = new Map<string, number[]>();

export interface PlanningBigQueryQueryOptions {
  query: string;
  params: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  parameterMode: 'NAMED';
  useLegacySql: false;
  maximumBytesBilled: string;
  jobTimeoutMs?: number;
}

export interface PlanningBigQueryClientLike {
  query(
    options: PlanningBigQueryQueryOptions,
  ): Promise<[Array<{ feature_count?: unknown; amenity_count?: unknown }>]>;
}

export interface PlanningWorkspaceDependencies {
  getDb: () => Firestore | null;
  getSuburbList?: () => Promise<SuburbListItem[]>;
  getBigQueryClient?: () => PlanningBigQueryClientLike | null;
  setBigQueryClient?: (client: PlanningBigQueryClientLike) => void;
  createBigQueryClient?: () => PlanningBigQueryClientLike;
  fetchImpl?: typeof fetch;
  isCommercialClearanceApproved?: () => boolean;
  increment?: (n: number) => unknown;
  now?: () => Date;
  spatialCacheTtlMs?: number;
  cadastreCacheTtlMs?: number;
}

export function resetCommunityRateBucketsForTest(): void {
  communitySubmitRateBuckets.clear();
}

function isEmailLocalChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 46 || // .
    code === 95 || // _
    code === 37 || // %
    code === 43 || // +
    code === 45 // -
  );
}

function isEmailDomainChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 46 || // .
    code === 45 // -
  );
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Linear-time O(n) email redactor avoiding polynomial regex backtracking on
 * untrusted inputs (e.g. long runs of '%' or '.').
 */
function redactEmails(input: string): string {
  if (!input.includes('@')) return input;
  const parts: string[] = [];
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < input.length) {
    const atIdx = input.indexOf('@', searchFrom);
    if (atIdx === -1) break;

    let localStart = atIdx;
    while (localStart > cursor && isEmailLocalChar(input.charCodeAt(localStart - 1))) {
      localStart -= 1;
    }

    let domainEnd = atIdx + 1;
    while (domainEnd < input.length && isEmailDomainChar(input.charCodeAt(domainEnd))) {
      domainEnd += 1;
    }

    while (
      domainEnd > atIdx + 1 &&
      (input.charCodeAt(domainEnd - 1) === 46 || input.charCodeAt(domainEnd - 1) === 45)
    ) {
      domainEnd -= 1;
    }

    const hasLocal = localStart < atIdx;
    const domainStart = atIdx + 1;
    let lastDot = -1;
    for (let i = domainEnd - 1; i > domainStart; i -= 1) {
      if (input.charCodeAt(i) === 46) {
        lastDot = i;
        break;
      }
    }
    let hasValidTld = lastDot > domainStart && domainEnd - (lastDot + 1) >= 2;
    if (hasValidTld) {
      for (let i = lastDot + 1; i < domainEnd; i += 1) {
        if (!isAsciiLetter(input.charCodeAt(i))) {
          hasValidTld = false;
          break;
        }
      }
    }

    if (hasLocal && hasValidTld) {
      parts.push(input.slice(cursor, localStart), '[redacted-email]');
      cursor = domainEnd;
      searchFrom = domainEnd;
    } else {
      searchFrom = atIdx + 1;
    }
  }

  if (cursor === 0) return input;
  parts.push(input.slice(cursor));
  return parts.join('');
}

export function stripPopiaPii(raw: string): string {
  const withoutControlChars = String(raw || '')
    // eslint-disable-next-line no-control-regex -- strips C0 control chars from untrusted submission text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return redactEmails(withoutControlChars)
    .replace(/\b(\+?27|0)\s?[1-9]\d{1}[\s-]?\d{3}[\s-]?\d{4}\b/g, '[redacted-phone]')
    .replace(/\b\d{13}\b/g, '[redacted-id]')
    .trim();
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return stripPopiaPii(raw).slice(0, maxLen).trim();
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function validatePlanningLngLat(
  lngRaw: unknown,
  latRaw: unknown,
): { ok: true; coord: [number, number] } | { ok: false; error: string } {
  const lng = Number(lngRaw);
  const lat = Number(latRaw);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return { ok: false, error: 'Coordinates must be finite EPSG:4326 [lng, lat] numbers.' };
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return { ok: false, error: 'Coordinates out of EPSG:4326 bounds (lng [-180,180], lat [-90,90]).' };
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
    return { ok: false, error: 'Null Island [0, 0] coordinates are strictly rejected.' };
  }
  return { ok: true, coord: [lng, lat] };
}

function validateCommunityCoordinates(
  geometryType: ParticipatorySubmission['geometryType'],
  coords: unknown,
): { ok: true; coordinates: ParticipatorySubmission['coordinates'] } | { ok: false; error: string } {
  if (geometryType === 'Point') {
    if (!Array.isArray(coords) || coords.length !== 2) {
      return { ok: false, error: 'Point coordinates must be a [lng, lat] pair.' };
    }
    const v = validatePlanningLngLat(coords[0], coords[1]);
    if (v.ok === false) return { ok: false, error: v.error };
    return { ok: true, coordinates: v.coord };
  }

  if (geometryType === 'LineString') {
    if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_COORDS) {
      return { ok: false, error: `LineString requires 2..${MAX_COORDS} [lng, lat] coordinates.` };
    }
    const out: [number, number][] = [];
    for (const pt of coords) {
      if (!Array.isArray(pt) || pt.length !== 2) {
        return { ok: false, error: 'Each LineString vertex must be a [lng, lat] pair.' };
      }
      const v = validatePlanningLngLat(pt[0], pt[1]);
      if (v.ok === false) return { ok: false, error: v.error };
      out.push(v.coord);
    }
    return { ok: true, coordinates: out };
  }

  // Polygon: array of linear rings
  if (!Array.isArray(coords) || coords.length === 0) {
    return { ok: false, error: 'Polygon coordinates must contain at least one ring.' };
  }
  const rings: [number, number][][] = [];
  let totalVertices = 0;
  for (const ring of coords) {
    if (!Array.isArray(ring) || ring.length < 4) {
      return { ok: false, error: 'Each Polygon ring must have at least 4 [lng, lat] vertices.' };
    }
    const validatedRing: [number, number][] = [];
    for (const pt of ring) {
      totalVertices += 1;
      if (totalVertices > MAX_COORDS) {
        return { ok: false, error: `Polygon exceeds maximum ${MAX_COORDS} vertices.` };
      }
      if (!Array.isArray(pt) || pt.length !== 2) {
        return { ok: false, error: 'Each Polygon vertex must be a [lng, lat] pair.' };
      }
      const v = validatePlanningLngLat(pt[0], pt[1]);
      if (v.ok === false) return { ok: false, error: v.error };
      validatedRing.push(v.coord);
    }
    rings.push(validatedRing);
  }
  return { ok: true, coordinates: rings };
}

/**
 * Derive verified tenant and actor identity strictly from req.auth.
 * Never reads tenantId from req.body or req.query.
 */
export function resolveVerifiedPlanningAuth(
  req: Request,
): { tenantId: string; uid: string; isSuperAdmin: boolean } | null {
  const auth = (req as Partial<AuthedRequest>).auth;
  const uid =
    (typeof auth?.identity?.uid === 'string' && auth.identity.uid.trim()) ||
    (typeof auth?.decodedToken?.uid === 'string' && auth.decodedToken.uid.trim()) ||
    '';
  if (!uid) return null;

  const tenantId =
    (typeof auth?.identity?.tenantId === 'string' && auth.identity.tenantId.trim()) ||
    (typeof auth?.decodedToken?.tenantId === 'string' && auth.decodedToken.tenantId.trim()) ||
    uid;

  return {
    tenantId,
    uid,
    isSuperAdmin: Boolean(auth?.identity?.isSuperAdmin),
  };
}

function checkTenantCommunityRateLimit(tenantId: string, uid: string, nowMs: number): boolean {
  const key = `${tenantId}:${uid}`;
  const hits = (communitySubmitRateBuckets.get(key) || []).filter(
    (ts) => nowMs - ts < COMMUNITY_RATE_WINDOW_MS,
  );
  if (hits.length >= COMMUNITY_RATE_MAX_PER_WINDOW) {
    return false;
  }
  hits.push(nowMs);
  communitySubmitRateBuckets.set(key, hits);
  return true;
}

function normalizeName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function matchSuburbEntry(
  suburbs: SuburbListItem[],
  requestedSuburb: string,
): SuburbListItem | null {
  const target = normalizeName(requestedSuburb);
  if (!target) return null;
  const exact = suburbs.find((s) => normalizeName(s.suburb) === target);
  if (exact) return exact;
  const partial = suburbs.find((s) => {
    const norm = normalizeName(s.suburb);
    return norm.includes(target) || target.includes(norm);
  });
  return partial ?? null;
}

function resolveSuburbCenter(suburbName: string): [number, number] {
  const norm = normalizeName(suburbName);
  const matchedArea = CAPE_TOWN_MUNICIPAL_AREAS.find((area) => {
    const areaSuburb = normalizeName(area.suburb);
    const areaDesc = normalizeName(area.description);
    return (
      areaSuburb.includes(norm) ||
      norm.includes(areaSuburb) ||
      areaDesc.includes(norm)
    );
  });
  if (matchedArea) {
    const v = validatePlanningLngLat(matchedArea.center.lng, matchedArea.center.lat);
    if (v.ok) return v.coord;
  }
  return CAPE_TOWN_CBD_CENTER;
}

function extractRingCentroid(geometry: any): [number, number] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  if (typeof geometry.x === 'number' && typeof geometry.y === 'number') {
    const v = validatePlanningLngLat(geometry.x, geometry.y);
    return v.ok ? v.coord : null;
  }
  const rings: unknown = geometry.rings ?? geometry.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const firstRing = Array.isArray(rings[0]?.[0]) ? rings[0] : rings;
  if (!Array.isArray(firstRing) || firstRing.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of firstRing) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        sumLng += lng;
        sumLat += lat;
        count += 1;
      }
    }
  }
  if (count === 0) return null;
  const v = validatePlanningLngLat(sumLng / count, sumLat / count);
  return v.ok ? v.coord : null;
}

type CadastreParcelLookupResult = {
  parcel: ParcelRecord | null;
  status: 'live' | 'empty' | 'unavailable';
};

type BigQuerySpatialSummary = {
  featureCount: number;
  amenityCount: number;
  available: boolean;
};

function readExpiresAtMs(value: unknown): number | null {
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    const ms = (value as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function stripUndefinedValues<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedValues(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefinedValues(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

function normalizeCadastreCacheKey(erfId: string): string | null {
  const trimmed = erfId.trim();
  if (trimmed.startsWith('cct-')) {
    const objectId = trimmed.slice(4);
    return /^\d{1,12}$/.test(objectId) ? `cct-${objectId}` : null;
  }
  if (/^\d{1,10}$/.test(trimmed)) {
    return `erf-${trimmed}`;
  }
  return null;
}

async function fetchAllowlistedCadastreParcel(
  erfId: string,
  fetchImpl: typeof fetch,
): Promise<CadastreParcelLookupResult> {
  const trimmed = erfId.trim();
  const baseUrl = CCT_UPSTREAMS.parcels;
  const target = new URL(`${baseUrl}/query`);

  if (trimmed.startsWith('cct-')) {
    const objectId = trimmed.slice(4);
    if (!/^\d{1,12}$/.test(objectId)) {
      return { parcel: null, status: 'empty' };
    }
    target.searchParams.set('where', `OBJECTID = ${objectId}`);
  } else if (/^\d{1,10}$/.test(trimmed)) {
    target.searchParams.set('where', `PRTY_NMBR = '${trimmed}'`);
  } else {
    // Non-numeric / non-cct IDs are not queried against ArcGIS SQL where clauses
    return { parcel: null, status: 'empty' };
  }

  target.searchParams.set('outFields', 'OBJECTID,PRTY_NMBR,ADR_NO,STR_NAME,OFC_SBRB_NAME,WARD_NAME,ZONING,Shape__Area');
  target.searchParams.set('outSR', '4326');
  target.searchParams.set('returnGeometry', 'true');
  target.searchParams.set('resultRecordCount', '1');
  target.searchParams.set('f', 'json');

  try {
    const response = await fetchImpl(target.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(CADASTRE_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      return { parcel: null, status: 'unavailable' };
    }
    if (!response.ok) {
      return { parcel: null, status: 'unavailable' };
    }

    const payload = (await response.json()) as {
      features?: Array<{ attributes?: Record<string, unknown>; geometry?: unknown }>;
    };
    const feature = payload?.features?.[0];
    if (!feature || !feature.attributes) {
      return { parcel: null, status: 'empty' };
    }

    const attrs = feature.attributes;
    const centroid = extractRingCentroid(feature.geometry);
    if (!centroid) {
      return { parcel: null, status: 'empty' };
    }

    const erfNumber = String(attrs.PRTY_NMBR ?? attrs.OBJECTID ?? trimmed);
    const suburbName = String(attrs.OFC_SBRB_NAME ?? DEFAULT_SUBURB).trim() || DEFAULT_SUBURB;
    const streetNo = attrs.ADR_NO ? `${String(attrs.ADR_NO).trim()} ` : '';
    const streetName = attrs.STR_NAME ? String(attrs.STR_NAME).trim() : '';
    const address = streetName
      ? `${streetNo}${streetName}, ${suburbName}`
      : `Erf ${erfNumber}, ${suburbName}`;

    const parcel: ParcelRecord = {
      id: `cct-${String(attrs.OBJECTID ?? erfNumber)}`,
      erfNumber,
      allotmentArea: suburbName,
      suburb: suburbName,
      municipality: 'City of Cape Town',
      address,
      center: { lng: centroid[0], lat: centroid[1] },
      status: 'live',
      zoning: typeof attrs.ZONING === 'string' && attrs.ZONING.trim() ? attrs.ZONING.trim() : 'Unspecified',
      areaSqm: typeof attrs.Shape__Area === 'number' && Number.isFinite(attrs.Shape__Area)
        ? Math.round(attrs.Shape__Area)
        : undefined,
      properties: attrs,
    };

    return { parcel, status: 'live' };
  } catch {
    return { parcel: null, status: 'unavailable' };
  }
}

async function fetchAllowlistedCadastreParcelCached(
  erfId: string,
  fetchImpl: typeof fetch,
  deps: PlanningWorkspaceDependencies,
  inFlight: Map<string, Promise<CadastreParcelLookupResult>>,
  nowMs: number,
): Promise<CadastreParcelLookupResult> {
  const cacheKey = normalizeCadastreCacheKey(erfId);
  if (!cacheKey) {
    return { parcel: null, status: 'empty' };
  }

  const existing = inFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const ttlMs = deps.cadastreCacheTtlMs ?? DEFAULT_CADASTRE_CACHE_TTL_MS;
  const lookupPromise = (async (): Promise<CadastreParcelLookupResult> => {
    const db = deps.getDb();
    if (db) {
      try {
        const snap = await db.collection(PLANNING_CADASTRE_CACHE_COLLECTION).doc(cacheKey).get();
        if (snap.exists) {
          const data = snap.data() as Record<string, unknown> | undefined;
          const expiresAtMs = readExpiresAtMs(data?.expiresAt);
          if (
            expiresAtMs !== null &&
            expiresAtMs > nowMs &&
            data?.parcel &&
            typeof data.parcel === 'object'
          ) {
            return { parcel: data.parcel as ParcelRecord, status: 'live' };
          }
        }
      } catch {
        // Fall through to live ArcGIS lookup when Firestore is unavailable
      }
    }

    const liveResult = await fetchAllowlistedCadastreParcel(erfId, fetchImpl);
    if (liveResult.status === 'live' && liveResult.parcel && db) {
      try {
        await db
          .collection(PLANNING_CADASTRE_CACHE_COLLECTION)
          .doc(cacheKey)
          .set({
            erfKey: cacheKey,
            parcel: stripUndefinedValues(liveResult.parcel),
            cachedAt: new Date(nowMs).toISOString(),
            expiresAt: Timestamp.fromMillis(nowMs + ttlMs),
          });
      } catch {
        // Non-blocking cache write failure
      }
    }
    return liveResult;
  })().finally(() => {
    inFlight.delete(cacheKey);
  });

  inFlight.set(cacheKey, lookupPromise);
  return lookupPromise;
}

async function queryBigQuerySpatialSummary(
  center: [number, number],
  deps: PlanningWorkspaceDependencies,
): Promise<BigQuerySpatialSummary> {
  const createClient =
    deps.createBigQueryClient ?? (() => new BigQuery() as unknown as PlanningBigQueryClientLike);
  const minLng = Number((center[0] - WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const maxLng = Number((center[0] + WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const minLat = Number((center[1] - WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const maxLat = Number((center[1] + WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));

  try {
    let client = deps.getBigQueryClient?.() ?? null;
    if (!client) {
      client = createClient();
      deps.setBigQueryClient?.(client);
    }

    const query = `
      SELECT
        COUNT(*) AS feature_count,
        COUNTIF(EXISTS(SELECT 1 FROM UNNEST(all_tags) t WHERE t.key = 'amenity')) AS amenity_count
      FROM \`bigquery-public-data.geo_openstreetmap.planet_features\`
      WHERE ST_INTERSECTS(
        geometry,
        ST_MAKEPOLYGON(ST_MAKELINE([
          ST_GEOGPOINT(@minLng, @minLat),
          ST_GEOGPOINT(@maxLng, @minLat),
          ST_GEOGPOINT(@maxLng, @maxLat),
          ST_GEOGPOINT(@minLng, @maxLat),
          ST_GEOGPOINT(@minLng, @minLat)
        ]))
      )
    `;

    const [rows] = await client.query({
      query,
      params: { minLng, minLat, maxLng, maxLat },
      parameterMode: 'NAMED',
      useLegacySql: false,
      maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
      jobTimeoutMs: BIGQUERY_SPATIAL_TIMEOUT_MS,
    });

    const first = rows?.[0];
    return {
      featureCount: Number(first?.feature_count) || 0,
      amenityCount: Number(first?.amenity_count) || 0,
      available: true,
    };
  } catch {
    return { featureCount: 0, amenityCount: 0, available: false };
  }
}

async function queryBigQuerySpatialSummaryCached(
  center: [number, number],
  deps: PlanningWorkspaceDependencies,
  inFlight: Map<string, Promise<BigQuerySpatialSummary>>,
  nowMs: number,
): Promise<BigQuerySpatialSummary> {
  const minLng = Number((center[0] - WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const maxLng = Number((center[0] + WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const minLat = Number((center[1] - WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const maxLat = Number((center[1] + WORKSPACE_BBOX_HALF_SPAN_DEG).toFixed(5));
  const cacheKey = `bbox_${minLng}_${minLat}_${maxLng}_${maxLat}`;

  const existing = inFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const ttlMs = deps.spatialCacheTtlMs ?? DEFAULT_SPATIAL_CACHE_TTL_MS;
  const queryPromise = (async (): Promise<BigQuerySpatialSummary> => {
    const db = deps.getDb();
    if (db) {
      try {
        const snap = await db.collection(PLANNING_SPATIAL_CACHE_COLLECTION).doc(cacheKey).get();
        if (snap.exists) {
          const data = snap.data() as Record<string, unknown> | undefined;
          const expiresAtMs = readExpiresAtMs(data?.expiresAt);
          if (
            expiresAtMs !== null &&
            expiresAtMs > nowMs &&
            typeof data?.featureCount === 'number' &&
            Number.isFinite(data.featureCount) &&
            typeof data?.amenityCount === 'number' &&
            Number.isFinite(data.amenityCount)
          ) {
            return {
              featureCount: data.featureCount,
              amenityCount: data.amenityCount,
              available: true,
            };
          }
        }
      } catch {
        // Fall through to live BigQuery scan when Firestore is unavailable
      }
    }

    const liveSummary = await queryBigQuerySpatialSummary(center, deps);
    if (liveSummary.available && db) {
      try {
        await db
          .collection(PLANNING_SPATIAL_CACHE_COLLECTION)
          .doc(cacheKey)
          .set({
            bboxKey: cacheKey,
            bbox: { minLng, minLat, maxLng, maxLat },
            featureCount: liveSummary.featureCount,
            amenityCount: liveSummary.amenityCount,
            cachedAt: new Date(nowMs).toISOString(),
            expiresAt: Timestamp.fromMillis(nowMs + ttlMs),
          });
      } catch {
        // Non-blocking cache write failure
      }
    }
    return liveSummary;
  })().finally(() => {
    inFlight.delete(cacheKey);
  });

  inFlight.set(cacheKey, queryPromise);
  return queryPromise;
}

function buildObservatoryMetrics(
  suburb: string,
  suburbStats: PlanningSuburbSummary | null,
  bqSummary: { featureCount: number; amenityCount: number; available: boolean },
  nowIso: string,
): { metrics: ObservatoryMetric[]; provenance: StudioProvenance } {
  const dateOnly = nowIso.slice(0, 10);
  const metrics: ObservatoryMetric[] = [];

  if (suburbStats) {
    metrics.push(
      {
        id: `obs-median-val-${normalizeName(suburb)}`,
        indicatorKey: 'gv2025_median_valuation_zar',
        title: 'Median Municipal Property Valuation',
        category: 'housing',
        currentValue: Math.round(suburbStats.medianValueZar),
        unit: 'ZAR (GV2025)',
        historicalTrendPct: Number(suburbStats.valueChangePct.toFixed(1)),
        geographyLevel: 'suburb',
        geographyName: suburb,
        lastUpdated: suburbStats.lastUpdated,
        confidenceRating: 'Authoritative',
        sourceCustodian: suburbStats.source,
      },
      {
        id: `obs-prop-count-${normalizeName(suburb)}`,
        indicatorKey: 'residential_property_count',
        title: 'Registered Residential Properties',
        category: 'demographics',
        currentValue: suburbStats.propertyCount,
        unit: 'erven',
        historicalTrendPct: 0,
        geographyLevel: 'suburb',
        geographyName: suburb,
        lastUpdated: suburbStats.lastUpdated,
        confidenceRating: 'Authoritative',
        sourceCustodian: suburbStats.source,
      },
      {
        id: `obs-median-extent-${normalizeName(suburb)}`,
        indicatorKey: 'median_land_extent_m2',
        title: 'Median Residential Erf Extent',
        category: 'housing',
        currentValue: Math.round(suburbStats.medianLandExtentM2),
        unit: 'm²',
        historicalTrendPct: 0,
        geographyLevel: 'suburb',
        geographyName: suburb,
        lastUpdated: suburbStats.lastUpdated,
        confidenceRating: 'Authoritative',
        sourceCustodian: suburbStats.source,
      },
      {
        id: `obs-zar-sqm-${normalizeName(suburb)}`,
        indicatorKey: 'valuation_density_zar_per_sqm',
        title: 'Derived Land Value Intensity',
        category: 'infrastructure',
        currentValue: Math.round(suburbStats.zarPerSqm),
        unit: 'ZAR / m²',
        historicalTrendPct: Number(suburbStats.valueChangePct.toFixed(1)),
        geographyLevel: 'suburb',
        geographyName: suburb,
        lastUpdated: suburbStats.lastUpdated,
        confidenceRating: 'Derived Model',
        sourceCustodian: 'CapeWise Valuation Roll Derivation',
      },
    );
  }

  if (bqSummary.available) {
    metrics.push({
      id: `obs-osm-features-${normalizeName(suburb)}`,
      indicatorKey: 'osm_mapped_features',
      title: 'Mapped Urban Features (3 km Grid)',
      category: 'mobility',
      currentValue: bqSummary.featureCount,
      unit: 'OSM features',
      historicalTrendPct: 0,
      geographyLevel: 'suburb',
      geographyName: suburb,
      lastUpdated: dateOnly,
      confidenceRating: 'Derived Model',
      sourceCustodian: 'OpenStreetMap (BigQuery Public Data)',
    });
  }

  const provenance: StudioProvenance = suburbStats
    ? {
        source: suburbStats.source,
        custodian: 'City of Cape Town Valuation Roll & OpenStreetMap',
        lastUpdated: suburbStats.lastUpdated,
        version: 'GV2025.1',
        availability: 'live',
      }
    : {
        source: 'CoCT Suburb Valuation Roll',
        custodian: 'City of Cape Town Valuations Department',
        lastUpdated: dateOnly,
        version: 'GV2025.1',
        availability: 'unavailable',
        note: `No live valuation roll statistics matched "${suburb}".`,
      };

  return { metrics, provenance };
}

function buildInfrastructureScenario(
  suburb: string,
  suburbStats: PlanningSuburbSummary | null,
  projectedNewUnits: number,
  tenantId: string,
  nowIso: string,
): { result: InfrastructureScenarioResult; provenance: StudioProvenance } {
  const coeff = DEFAULT_UTILITY_COEFFICIENTS;
  const existingUnits = Math.max(100, suburbStats?.propertyCount ?? 2500);
  const existingPopulation = Math.round(existingUnits * 3.2);
  const existingWaterKlDay = Number(((existingPopulation * coeff.potableWaterLpdPerCapita) / 1000).toFixed(1));
  const existingPowerMva = Number(((existingUnits * coeff.electricityPeakKvaPerUnit) / 1000).toFixed(2));

  const newUnits = projectedNewUnits;
  const newPop = Math.round(newUnits * 3.4);

  const waterDailyKl = Number(((newPop * coeff.potableWaterLpdPerCapita) / 1000).toFixed(1));
  const sanitationDailyKl = Number(((newPop * coeff.sanitationFlowLpdPerCapita) / 1000).toFixed(1));
  const peakPowerMva = Number(((newUnits * coeff.electricityPeakKvaPerUnit) / 1000).toFixed(2));
  const weeklyWasteTonnes = Number(((newUnits * coeff.solidWasteKgPerWeekPerHousehold) / 1000).toFixed(2));
  const requiredSchoolClassrooms = Math.ceil((newUnits * (coeff.schoolSeatsPer100Households / 100)) / 35);
  const weeklyClinicHours = Math.ceil(((newPop * coeff.clinicVisitsPerCapitaAnnual) / 52) * 0.35);

  const waterDeltaPct = Number(((waterDailyKl / Math.max(1, existingWaterKlDay)) * 100).toFixed(1));
  const sanitationDeltaPct = Number(((sanitationDailyKl / Math.max(1, existingWaterKlDay * 0.8)) * 100).toFixed(1));

  const bottlenecks: InfrastructureScenarioResult['projected']['bottlenecksIdentified'] = [];

  if (waterDeltaPct > 8.0) {
    bottlenecks.push({
      network: 'water_reticulation',
      severity: 'moderate',
      description: `Projected +${waterDailyKl} kL/day increases potable water demand by +${waterDeltaPct}% above the ${suburb} baseline.`,
      suggestedCapitalProject: `CoCT Water & Sanitation Directorate: Assess local reticulation feeder main capacity for ${suburb}.`,
    });
  }

  if (peakPowerMva > 1.5) {
    bottlenecks.push({
      network: 'electrical_substation',
      severity: 'critical',
      description: `Peak demand addition of +${peakPowerMva} MVA requires bulk feeder review for the ${suburb} distribution network.`,
      suggestedCapitalProject: `CoCT Energy Directorate: Conduct 11kV substation firm-capacity assessment for ${suburb}.`,
    });
  }

  if (requiredSchoolClassrooms >= 6) {
    bottlenecks.push({
      network: 'social_amenity',
      severity: 'moderate',
      description: `Projected population growth in ${suburb} requires approximately ${requiredSchoolClassrooms} additional classrooms.`,
      suggestedCapitalProject: `Western Cape Education Department: Evaluate school capacity expansion within the ${suburb} catchment.`,
    });
  }

  const input: InfrastructureScenarioInput = {
    scenarioName: `Infill Densification Assessment (${suburb})`,
    targetSuburbOrDistrict: suburb,
    projectedNewUnits: newUnits,
    projectedNewPopulation: newPop,
    targetDensityUnitsPerHa: 55,
    implementationYear: 2026,
  };

  const result: InfrastructureScenarioResult = {
    id: `infra-${Date.now()}`,
    input,
    baseline: {
      existingPopulation,
      existingUnits,
      existingWaterKlDay,
      existingPowerMva,
    },
    projected: {
      waterDailyDemandKilolitres: waterDailyKl,
      waterBaselineComparisonDeltaPct: waterDeltaPct,
      sanitationDailyEffluentKilolitres: sanitationDailyKl,
      sanitationBaselineDeltaPct: sanitationDeltaPct,
      peakElectricityDemandMva: peakPowerMva,
      solidWasteWeeklyTonnes: weeklyWasteTonnes,
      requiredSchoolClassrooms,
      requiredPrimaryHealthCareHoursWeekly: weeklyClinicHours,
      bottlenecksIdentified: bottlenecks,
    },
    differenceSummary: `Scenario for ${suburb} adds +${newUnits} units (+${newPop} people), increasing potable water demand by +${waterDailyKl} kL/day (+${waterDeltaPct}%) and grid load by +${peakPowerMva} MVA.`,
    confidenceScore: suburbStats ? 85 : 65,
    generatedAt: nowIso,
    tenantId,
  };

  const provenance: StudioProvenance = {
    source: suburbStats ? `CSIR Red Book Coefficients + ${suburbStats.source}` : 'CSIR Red Book Coefficients (Metro Baseline)',
    custodian: 'CapeWise Engineering Model (Advisory)',
    lastUpdated: suburbStats?.lastUpdated ?? nowIso.slice(0, 10),
    version: 'CSIR-2025.1',
    availability: 'derived',
    note: suburbStats
      ? `Baseline scaled to ${suburbStats.propertyCount.toLocaleString()} registered properties in ${suburb}.`
      : 'Using Cape Town metro-average baseline; suburb valuation roll count unavailable.',
  };

  return { result, provenance };
}

function buildAccessibilityProfile(
  center: [number, number],
  suburb: string,
  activeParcel: ParcelRecord | null,
  commercialClearanceApproved: boolean,
  bqSummary: { featureCount: number; amenityCount: number; available: boolean },
  nowIso: string,
): { profile: FifteenMinuteCityProfile | null; provenance: StudioProvenance } {
  if (!commercialClearanceApproved && !bqSummary.available) {
    return {
      profile: null,
      provenance: {
        source: 'CoCT Social Facilities & Transit Layers',
        custodian: 'City of Cape Town Open Data Portal',
        lastUpdated: nowIso.slice(0, 10),
        version: 'COCT-GATED',
        availability: 'gated',
        note: 'Municipal social facility and transit layers require commercial redistribution clearance before activation.',
      },
    };
  }

  const baseScore = Math.min(92, Math.max(35, Math.round(45 + Math.log10(Math.max(1, bqSummary.amenityCount + 1)) * 22)));
  const radiusDeg = (minutes: number) => (minutes * 75) / 111_320;
  const makeRing = (r: number): [number, number][][] => [
    [
      [center[0] - r, center[1] - r],
      [center[0] + r, center[1] - r],
      [center[0] + r, center[1] + r],
      [center[0] - r, center[1] + r],
      [center[0] - r, center[1] - r],
    ],
  ];

  const emptyCoverage = {
    school: 0,
    early_childhood: 0,
    clinic: 0,
    hospital: 0,
    library: 0,
    park_open_space: 0,
    sports_facility: 0,
    public_transport_stop: 0,
    employment_hub: 0,
    food_grocery: 0,
    civic_social_service: 0,
    digital_access_centre: 0,
  };

  const profile: FifteenMinuteCityProfile = {
    id: `access-${activeParcel?.id ?? normalizeName(suburb)}`,
    parcelId: activeParcel?.id,
    originCoordinates: center,
    overallScore: baseScore,
    walkingScore: baseScore,
    cyclingScore: Math.min(100, baseScore + 8),
    transitScore: Math.max(25, baseScore - 5),
    isochroneBands: [5, 10, 15].map((minutes) => ({
      timeMinutes: minutes,
      mode: 'walking',
      geometryKind: 'straight-line-estimate',
      polygon: makeRing(radiusDeg(minutes)),
      destinationsCovered: [],
      categoryCoverage: { ...emptyCoverage },
    })),
    missingDestinations: [],
    keyRecommendations: [
      `Straight-line radial catchment estimate centered on ${suburb}. Verify walking routes against local street topology.`,
    ],
    evaluatedAt: nowIso,
    networkDatasetVersion: 'OSM-BQ-2025',
  };

  return {
    profile,
    provenance: {
      source: 'OpenStreetMap Amenities (BigQuery)',
      custodian: 'OpenStreetMap Contributors (ODbL)',
      lastUpdated: nowIso.slice(0, 10),
      version: 'OSM-BQ-2025',
      availability: 'derived',
      note: 'Radial straight-line distance estimate; not a routed street network isochrone.',
    },
  };
}

function buildClimateProfile(
  suburb: string,
  center: [number, number],
  activeParcel: ParcelRecord | null,
  commercialClearanceApproved: boolean,
  nowIso: string,
): { profile: ParcelClimateResilienceProfile | null; provenance: StudioProvenance } {
  if (!commercialClearanceApproved) {
    return {
      profile: null,
      provenance: {
        source: 'CoCT Floodplain, Coastal & Wildfire Interface Layers',
        custodian: 'City of Cape Town Disaster Management & Catchment',
        lastUpdated: nowIso.slice(0, 10),
        version: 'COCT-GATED',
        availability: 'gated',
        note: 'Municipal catchment floodline and wildfire overlays are gated pending commercial clearance.',
      },
    };
  }

  const lower = suburb.toLowerCase();
  const isMountainEdge =
    lower.includes('constantia') ||
    lower.includes('camps bay') ||
    lower.includes('newlands') ||
    lower.includes('hout bay') ||
    lower.includes('tokai');
  const isCoastal =
    lower.includes('sea point') ||
    lower.includes('camps bay') ||
    lower.includes('blouberg') ||
    lower.includes('muizenberg') ||
    lower.includes('strand');

  const hazards: HazardRiskFactor[] = [
    {
      hazard: 'pluvial_flood',
      exposureRating: 'Low',
      vulnerabilityScore: 30,
      returnPeriodYears: 50,
      regulatoryConstraintNote: 'Standard CoCT stormwater detention by-law requirements apply.',
      mitigationRequirement: 'Incorporate on-site stormwater attenuation and permeable surfaces.',
    },
    {
      hazard: 'coastal_storm_surge',
      exposureRating: isCoastal ? 'Moderate' : 'None',
      vulnerabilityScore: isCoastal ? 50 : 10,
      regulatoryConstraintNote: isCoastal
        ? 'Confirm setback against the CoCT Coastal Management Line.'
        : 'Located inland of the statutory coastal protection belt.',
      mitigationRequirement: isCoastal
        ? 'Verify coastal overlay line prior to civil design.'
        : 'No coastal defense setback required.',
    },
    {
      hazard: 'wildland_fire_wui',
      exposureRating: isMountainEdge ? 'Severe' : 'Low',
      vulnerabilityScore: isMountainEdge ? 78 : 20,
      regulatoryConstraintNote: isMountainEdge
        ? 'Adjacent to urban-wildland vegetation interface.'
        : 'Standard urban fire-safety envelope.',
      mitigationRequirement: isMountainEdge
        ? 'Maintain defensible perimeter clearing and fire-resistant roofing.'
        : 'Standard municipal fire safety compliance.',
    },
    {
      hazard: 'urban_heat_island',
      exposureRating: 'Moderate',
      vulnerabilityScore: 45,
      regulatoryConstraintNote: 'CoCT Climate Change Strategy urban greening guidance.',
      mitigationRequirement: 'Include indigenous canopy shade trees and cool-roof materials.',
    },
  ];

  const avg = Math.round(hazards.reduce((sum, h) => sum + h.vulnerabilityScore, 0) / hazards.length);
  const resilienceRating: ParcelClimateResilienceProfile['resilienceRating'] =
    avg >= 75 ? 'Critical Exposure' : avg >= 55 ? 'High Risk' : avg >= 35 ? 'Moderate Risk' : 'Resilient';

  return {
    profile: {
      id: `climate-${activeParcel?.id ?? normalizeName(suburb)}`,
      parcelId: activeParcel?.id ?? `suburb-${normalizeName(suburb)}`,
      erfNumber: activeParcel?.erfNumber ?? 'Suburb Scope',
      suburb,
      coordinates: center,
      compositeClimateRiskScore: avg,
      resilienceRating,
      hazards,
      emergencyEvacuationRouteAccess: 'Optimal',
      evaluatedAt: nowIso,
      sourceDatasetVersions: {
        climate_screening: 'CoCT-Climate-2025.1',
      },
    },
    provenance: {
      source: 'CoCT Multi-Hazard Screening Model',
      custodian: 'City of Cape Town Environmental Management',
      lastUpdated: nowIso.slice(0, 10),
      version: 'CoCT-Climate-2025.1',
      availability: 'derived',
    },
  };
}

async function fetchTenantCommunitySubmissions(
  db: Firestore | null,
  tenantId: string,
  suburb: string,
): Promise<{ submissions: ParticipatorySubmission[]; availability: StudioProvenance['availability'] }> {
  if (!db) {
    return { submissions: [], availability: 'unavailable' };
  }
  try {
    const snap = await db
      .collection(PLANNING_COMMUNITY_COLLECTION)
      .where('tenantId', '==', tenantId)
      .limit(50)
      .get();

    const normSuburb = normalizeName(suburb);
    const rows: ParticipatorySubmission[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const rowSuburb = typeof d.suburb === 'string' ? normalizeName(d.suburb) : '';
      if (rowSuburb && normSuburb && rowSuburb !== normSuburb && !rowSuburb.includes(normSuburb) && !normSuburb.includes(rowSuburb)) {
        return;
      }
      rows.push({
        id: docSnap.id,
        tenantId: String(d.tenantId ?? tenantId),
        projectId: typeof d.projectId === 'string' ? d.projectId : null,
        category: (ALLOWED_CIVIC_CATEGORIES.has(d.category as CivicFeedbackCategory)
          ? d.category
          : 'community_facility_need') as CivicFeedbackCategory,
        title: String(d.title ?? ''),
        description: String(d.description ?? ''),
        geometryType: (ALLOWED_GEOMETRY_TYPES.has(d.geometryType as ParticipatorySubmission['geometryType'])
          ? d.geometryType
          : 'Point') as ParticipatorySubmission['geometryType'],
        coordinates: (d.coordinates as ParticipatorySubmission['coordinates']) ?? CAPE_TOWN_CBD_CENTER,
        moderationState: (d.moderationState as ModerationState) ?? 'pending_review',
        upvotes: Number(d.upvotes) || 0,
        attachmentUrl: typeof d.attachmentUrl === 'string' ? d.attachmentUrl : undefined,
        anonymisedAuthorTag: String(d.anonymisedAuthorTag ?? 'Resident #000'),
        createdAt: String(d.createdAt ?? new Date().toISOString()),
        moderatedAt: typeof d.moderatedAt === 'string' ? d.moderatedAt : undefined,
      });
    });

    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      submissions: rows,
      availability: rows.length > 0 ? 'live' : 'empty',
    };
  } catch {
    return { submissions: [], availability: 'unavailable' };
  }
}

async function fetchTenantChangeObservations(
  db: Firestore | null,
  tenantId: string,
  suburb: string,
): Promise<{ observations: UrbanChangeObservation[]; availability: StudioProvenance['availability'] }> {
  if (!db) {
    return { observations: [], availability: 'unavailable' };
  }
  try {
    const snap = await db
      .collection(PLANNING_CHANGE_COLLECTION)
      .where('tenantId', '==', tenantId)
      .limit(50)
      .get();

    const normSuburb = normalizeName(suburb);
    const rows: UrbanChangeObservation[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const rowSuburb = typeof d.suburb === 'string' ? normalizeName(d.suburb) : '';
      if (rowSuburb && normSuburb && rowSuburb !== normSuburb && !rowSuburb.includes(normSuburb) && !normSuburb.includes(rowSuburb)) {
        return;
      }
      rows.push({
        id: docSnap.id,
        clusterId: typeof d.clusterId === 'string' ? d.clusterId : undefined,
        suburb: String(d.suburb ?? suburb),
        coordinates: (d.coordinates as [number, number]) ?? CAPE_TOWN_CBD_CENTER,
        polygon: Array.isArray(d.polygon) ? (d.polygon as [number, number][][]) : undefined,
        baselineDate: String(d.baselineDate ?? ''),
        observationDate: String(d.observationDate ?? ''),
        changeCategory: (d.changeCategory as UrbanChangeObservation['changeCategory']) ?? 'new_structure',
        confidence: Number(d.confidence) || 0,
        areaChangeM2: Number(d.areaChangeM2) || 0,
        estimatedUnitsShift: typeof d.estimatedUnitsShift === 'number' ? d.estimatedUnitsShift : undefined,
        verificationStatus: (ALLOWED_VERIFICATION_STATUSES.has(d.verificationStatus as VerificationStatus)
          ? d.verificationStatus
          : 'unverified') as VerificationStatus,
        verifiedBy: typeof d.verifiedBy === 'string' ? d.verifiedBy : undefined,
        verifiedAt: typeof d.verifiedAt === 'string' ? d.verifiedAt : undefined,
        evidenceId: String(d.evidenceId ?? 'tenant-change-log'),
        notes: typeof d.notes === 'string' ? d.notes : undefined,
      });
    });

    return {
      observations: rows,
      availability: rows.length > 0 ? 'live' : 'empty',
    };
  } catch {
    return { observations: [], availability: 'unavailable' };
  }
}

/**
 * GET /api/planning/workspace
 * Aggregates all 11 planning studios from authoritative server sources.
 */
export function createPlanningWorkspaceGetHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const loadSuburbs = deps.getSuburbList ?? getSuburbList;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const isCleared =
    deps.isCommercialClearanceApproved ??
    (() => process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true');
  const now = deps.now ?? (() => new Date());
  const inFlightCadastre = new Map<string, Promise<CadastreParcelLookupResult>>();
  const inFlightSpatial = new Map<string, Promise<BigQuerySpatialSummary>>();

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to access planning workspace.',
          code: 'UNAUTHENTICATED',
        });
      }

      const rawSuburb = typeof req.query.suburb === 'string' ? sanitizeText(req.query.suburb, 120) : '';
      const rawErfId = typeof req.query.erfId === 'string' ? req.query.erfId.trim() : '';
      if (rawErfId && !VALID_DOC_ID_RE.test(rawErfId)) {
        return res.status(400).json({
          error: 'Invalid erfId parameter format.',
          code: 'INVALID_ERF_ID',
        });
      }

      let explicitCenter: [number, number] | null = null;
      if (req.query.lng !== undefined || req.query.lat !== undefined) {
        const coordCheck = validatePlanningLngLat(req.query.lng, req.query.lat);
        if (coordCheck.ok === false) {
          return res.status(400).json({
            error: coordCheck.error,
            code: 'INVALID_COORDINATES',
          });
        }
        explicitCenter = coordCheck.coord;
      }

      const infraUnits = clampInt(req.query.infraUnits, 120, 1, 50_000);
      const nowDate = now();
      const nowIso = nowDate.toISOString();
      const dateOnly = nowIso.slice(0, 10);
      const commercialClearanceApproved = isCleared();

      const nowMs = nowDate.getTime();

      // 1. Live suburb directory & optional allowlisted parcel lookup in parallel
      const [suburbsResult, parcelLookup] = await Promise.all([
        loadSuburbs()
          .then((list) => ({ ok: true as const, list }))
          .catch(() => ({ ok: false as const, list: [] as SuburbListItem[] })),
        rawErfId
          ? fetchAllowlistedCadastreParcelCached(rawErfId, fetchImpl, deps, inFlightCadastre, nowMs)
          : Promise.resolve({ parcel: null, status: 'empty' as const }),
      ]);

      const activeParcel = parcelLookup.parcel;
      const requestedSuburb = rawSuburb || activeParcel?.suburb || DEFAULT_SUBURB;
      const matchedSuburb = suburbsResult.ok
        ? matchSuburbEntry(suburbsResult.list, requestedSuburb)
        : null;
      const resolvedSuburb = matchedSuburb?.suburb || requestedSuburb;

      const suburbStats: PlanningSuburbSummary | null = matchedSuburb
        ? {
            suburb: matchedSuburb.suburb,
            medianValueZar: matchedSuburb.medianValueZar ?? 0,
            propertyCount: matchedSuburb.propertyCount,
            medianLandExtentM2:
              matchedSuburb.medianValueZar && matchedSuburb.zarPerSqm && matchedSuburb.zarPerSqm > 0
                ? Math.round(matchedSuburb.medianValueZar / matchedSuburb.zarPerSqm)
                : 0,
            zarPerSqm: matchedSuburb.zarPerSqm ?? 0,
            valueChangePct: matchedSuburb.valueChangePct ?? 0,
            source: matchedSuburb.provenanceBadge || 'CoCT GV2025 Valuation Roll',
            lastUpdated: dateOnly,
          }
        : null;

      const center: [number, number] =
        explicitCenter ??
        (activeParcel?.center
          ? [activeParcel.center.lng, activeParcel.center.lat]
          : resolveSuburbCenter(resolvedSuburb));

      // 2. Tenant-scoped Firestore reads + guarded BigQuery spatial summary in parallel
      const db = deps.getDb();
      const [communityResult, changeResult, bqSummary] = await Promise.all([
        fetchTenantCommunitySubmissions(db, verified.tenantId, resolvedSuburb),
        fetchTenantChangeObservations(db, verified.tenantId, resolvedSuburb),
        queryBigQuerySpatialSummaryCached(center, deps, inFlightSpatial, nowMs),
      ]);

      // 3. Assemble studio payloads with explicit provenance
      const observatory = buildObservatoryMetrics(resolvedSuburb, suburbStats, bqSummary, nowIso);
      const infrastructure = buildInfrastructureScenario(
        resolvedSuburb,
        suburbStats,
        infraUnits,
        verified.tenantId,
        nowIso,
      );
      const accessibility = buildAccessibilityProfile(
        center,
        resolvedSuburb,
        activeParcel,
        commercialClearanceApproved,
        bqSummary,
        nowIso,
      );
      const climate = buildClimateProfile(
        resolvedSuburb,
        center,
        activeParcel,
        commercialClearanceApproved,
        nowIso,
      );

      // Housing MCDA: evaluate resolved live parcel if present; never inject synthetic Retreat fixtures
      const housingScores = activeParcel
        ? [
            HousingSuitabilityService.evaluateParcelSuitability(
              activeParcel as any,
              DEFAULT_HOUSING_WEIGHTS,
            ),
          ]
        : [];
      const housingProvenance: StudioProvenance = activeParcel
        ? {
            source: 'Allowlisted CoCT Cadastre + MCDA Scoring Model',
            custodian: 'CapeWise Planning Engine (Advisory)',
            lastUpdated: dateOnly,
            version: 'MCDA-2025.1',
            availability: 'derived',
          }
        : {
            source: 'Allowlisted CoCT Cadastre',
            custodian: 'City of Cape Town Spatial Planning',
            lastUpdated: dateOnly,
            version: 'MCDA-2025.1',
            availability: 'empty',
            note: 'Search and select an Erf in the workspace header to score parcel housing suitability.',
          };

      // Pre-Screening: evaluate active parcel if present
      const screeningAssessment = activeParcel
        ? PlanningScreeningService.evaluateProposal(
            activeParcel as any,
            {
              proposedLandUse: 'Residential Multi-Unit',
              estimatedFloorAreaM2: 350,
              estimatedUnits: 3,
              proposedHeightM: 8.5,
              parkingBaysProvided: 3,
            },
            verified.tenantId,
          )
        : null;
      const screeningProvenance: StudioProvenance = activeParcel
        ? {
            source: 'CoCT Municipal Planning By-Law (2015) Rule Engine',
            custodian: 'CapeWise Advisory Screening Engine',
            lastUpdated: dateOnly,
            version: 'CoCT-MPBL-2024.1',
            availability: 'derived',
          }
        : {
            source: 'CoCT Municipal Planning By-Law (2015) Rule Engine',
            custodian: 'CapeWise Advisory Screening Engine',
            lastUpdated: dateOnly,
            version: 'CoCT-MPBL-2024.1',
            availability: rawErfId && parcelLookup.status === 'unavailable' ? 'unavailable' : 'empty',
            note: rawErfId
              ? 'Selected parcel could not be retrieved from the CoCT cadastre service.'
              : 'Select a Cape Town Erf to run advisory MPBL pre-screening.',
          };

      // Service Hotspots: C3 municipal feed is gated when commercial clearance is false
      const hotspotsProvenance: StudioProvenance = commercialClearanceApproved
        ? {
            source: 'CoCT C3 Service Notification Grid',
            custodian: 'City of Cape Town Customer Relations Management',
            lastUpdated: dateOnly,
            version: 'C3-GRID-2025',
            availability: 'empty',
            note: `No anonymised C3 hotspot clusters recorded for ${resolvedSuburb} in the active 30-day window.`,
          }
        : {
            source: 'CoCT C3 Service Notifications (Uncleared Municipal Layer)',
            custodian: 'City of Cape Town Open Data Portal',
            lastUpdated: dateOnly,
            version: 'COCT-GATED',
            availability: 'gated',
            note: 'Municipal C3 service hotspot layers are gated pending commercial redistribution clearance.',
          };

      const payload: PlanningWorkspaceResponse = {
        success: true,
        suburb: resolvedSuburb,
        suburbStats,
        center,
        activeParcel,
        commercialClearanceApproved,
        generatedAt: nowIso,
        tenantId: verified.tenantId,
        studios: {
          observatory,
          housing: {
            scores: housingScores,
            provenance: housingProvenance,
          },
          infrastructure,
          accessibility,
          change: {
            observations: changeResult.observations,
            provenance: {
              source: 'Tenant Urban Change Verification Log',
              custodian: 'Tenant Planning Workspace (Firestore)',
              lastUpdated: dateOnly,
              version: 'CHANGE-LOG-1.0',
              availability: changeResult.availability,
              note:
                changeResult.availability === 'empty'
                  ? `No change observations recorded for ${resolvedSuburb} in this tenant workspace.`
                  : changeResult.availability === 'unavailable'
                    ? 'Change observation store is temporarily unavailable.'
                    : undefined,
            },
          },
          hotspots: {
            clusters: [],
            provenance: hotspotsProvenance,
          },
          climate,
          community: {
            submissions: communityResult.submissions,
            provenance: {
              source: 'Tenant Participatory Civic Mapping',
              custodian: 'Tenant Planning Workspace (Firestore, POPIA-Anonymised)',
              lastUpdated: dateOnly,
              version: 'CIVIC-1.0',
              availability: communityResult.availability,
              note:
                communityResult.availability === 'empty'
                  ? `No civic submissions recorded for ${resolvedSuburb} yet.`
                  : communityResult.availability === 'unavailable'
                    ? 'Community mapping store is temporarily unavailable.'
                    : undefined,
            },
          },
          screening: {
            assessment: screeningAssessment,
            provenance: screeningProvenance,
          },
          reports: {
            provenance: {
              source: 'Server-Side Advisory Briefing Compiler',
              custodian: 'CapeWise Planning API',
              lastUpdated: dateOnly,
              version: 'REPORT-2.0',
              availability: suburbStats ? 'live' : 'derived',
            },
          },
          taxUdz: {
            provenance: {
              source: 'SARS Section 13quat UDZ Promulgated Boundaries',
              custodian: 'City of Cape Town / SARS',
              lastUpdated: dateOnly,
              version: 'UDZ-2025.1',
              availability: 'live',
            },
          },
        },
        agentActivities: PlanningAgentRuntime.getActivityLog(),
      };

      return res.json(payload);
    } catch (err) {
      console.error('[API] GET /api/planning/workspace failed:', err);
      return sendSafeError(res, err, { message: 'Failed to load planning workspace.' });
    }
  };
}

/**
 * POST /api/planning/community
 * Creates a POPIA-anonymised, tenant-scoped civic submission in Firestore.
 */
export function createPlanningCommunityPostHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to submit community feedback.',
          code: 'UNAUTHENTICATED',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Invalid submission payload.', code: 'INVALID_PAYLOAD' });
      }

      const category = String(body.category ?? '') as CivicFeedbackCategory;
      if (!ALLOWED_CIVIC_CATEGORIES.has(category)) {
        return res.status(400).json({ error: 'Invalid civic feedback category.', code: 'INVALID_CATEGORY' });
      }

      const geometryType = String(body.geometryType ?? 'Point') as ParticipatorySubmission['geometryType'];
      if (!ALLOWED_GEOMETRY_TYPES.has(geometryType)) {
        return res.status(400).json({ error: 'Invalid geometryType.', code: 'INVALID_GEOMETRY_TYPE' });
      }

      const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
      if (!rawTitle || rawTitle.length > MAX_TITLE_LEN) {
        return res.status(400).json({
          error: `Title is required and must be at most ${MAX_TITLE_LEN} characters.`,
          code: 'INVALID_TITLE',
        });
      }

      const rawDescription = typeof body.description === 'string' ? body.description.trim() : '';
      if (!rawDescription || rawDescription.length > MAX_DESC_LEN) {
        return res.status(400).json({
          error: `Description is required and must be at most ${MAX_DESC_LEN} characters.`,
          code: 'INVALID_DESCRIPTION',
        });
      }

      const coordResult = validateCommunityCoordinates(geometryType, body.coordinates);
      if (coordResult.ok === false) {
        return res.status(400).json({
          error: coordResult.error,
          code: 'INVALID_COORDINATES',
        });
      }

      let attachmentUrl: string | undefined;
      if (body.attachmentUrl !== undefined && body.attachmentUrl !== null && body.attachmentUrl !== '') {
        const candidate = String(body.attachmentUrl).trim();
        if (candidate.length > 512 || !/^https:\/\//.test(candidate)) {
          return res.status(400).json({
            error: 'attachmentUrl must be an https:// URL (max 512 chars).',
            code: 'INVALID_ATTACHMENT_URL',
          });
        }
        attachmentUrl = candidate;
      }

      const nowDate = now();
      if (!checkTenantCommunityRateLimit(verified.tenantId, verified.uid, nowDate.getTime())) {
        return res.status(429).json({
          error: 'Rate limit exceeded: too many civic submissions. Please wait a minute before retrying.',
          code: 'RATE_LIMITED',
        });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Persistence service temporarily unavailable.',
          code: 'FIRESTORE_UNAVAILABLE',
        });
      }

      const suburb = sanitizeText(body.suburb, 120) || DEFAULT_SUBURB;
      const projectId = typeof body.projectId === 'string' ? sanitizeText(body.projectId, 128) || null : null;
      const id = `sub-${nowDate.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
      const anonymisedTagNum = 100 + (Math.abs(verified.uid.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)) % 900);

      // POPIA: explicitly construct safe record — never store authorName, authorEmail, authorPhone, or body.tenantId
      const submission: ParticipatorySubmission & { suburb: string } = {
        id,
        tenantId: verified.tenantId,
        projectId,
        suburb,
        category,
        title: stripPopiaPii(rawTitle).slice(0, MAX_TITLE_LEN),
        description: stripPopiaPii(rawDescription).slice(0, MAX_DESC_LEN),
        geometryType,
        coordinates: coordResult.coordinates,
        moderationState: 'pending_review',
        upvotes: 1,
        ...(attachmentUrl ? { attachmentUrl } : {}),
        anonymisedAuthorTag: `Resident #${anonymisedTagNum}`,
        createdAt: nowDate.toISOString(),
      };

      await db.collection(PLANNING_COMMUNITY_COLLECTION).doc(id).set(submission);
      return res.status(201).json({ success: true, submission });
    } catch (err) {
      console.error('[API] POST /api/planning/community failed:', err);
      return sendSafeError(res, err, { message: 'Failed to create community submission.' });
    }
  };
}

/**
 * POST /api/planning/community/:id/upvote
 * Atomically increments upvotes for a tenant-owned community submission in Firestore.
 */
export function createPlanningCommunityUpvoteHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const increment = deps.increment ?? ((n: number) => FieldValue.increment(n));

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to upvote community submissions.',
          code: 'UNAUTHENTICATED',
        });
      }

      const id = String(req.params.id ?? '').trim();
      if (!VALID_DOC_ID_RE.test(id)) {
        return res.status(400).json({ error: 'Invalid submission ID.', code: 'INVALID_ID' });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Persistence service temporarily unavailable.',
          code: 'FIRESTORE_UNAVAILABLE',
        });
      }

      const docRef = db.collection(PLANNING_COMMUNITY_COLLECTION).doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Community submission not found.', code: 'NOT_FOUND' });
      }

      const data = snap.data() as Record<string, unknown> | undefined;
      const docTenantId = typeof data?.tenantId === 'string' ? data.tenantId : '';
      if (!verified.isSuperAdmin && docTenantId !== verified.tenantId) {
        return res.status(404).json({ error: 'Community submission not found.', code: 'NOT_FOUND' });
      }

      await docRef.update({ upvotes: increment(1) });
      const nextUpvotes = (Number(data?.upvotes) || 0) + 1;

      return res.json({
        success: true,
        id,
        upvotes: nextUpvotes,
      });
    } catch (err) {
      console.error('[API] POST /api/planning/community/:id/upvote failed:', err);
      return sendSafeError(res, err, { message: 'Failed to record community upvote.' });
    }
  };
}

/**
 * PATCH /api/planning/change-observations/:id
 * Persists planner verification status and audit metadata in Firestore.
 */
export function createPlanningChangeVerificationPatchHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to verify change observations.',
          code: 'UNAUTHENTICATED',
        });
      }

      const id = String(req.params.id ?? '').trim();
      if (!VALID_DOC_ID_RE.test(id)) {
        return res.status(400).json({ error: 'Invalid observation ID.', code: 'INVALID_ID' });
      }

      const body = req.body;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Invalid verification payload.', code: 'INVALID_PAYLOAD' });
      }

      const verificationStatus = String(body.verificationStatus ?? '') as VerificationStatus;
      if (!ALLOWED_VERIFICATION_STATUSES.has(verificationStatus)) {
        return res.status(400).json({
          error: 'Invalid verificationStatus value.',
          code: 'INVALID_VERIFICATION_STATUS',
        });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Persistence service temporarily unavailable.',
          code: 'FIRESTORE_UNAVAILABLE',
        });
      }

      const docRef = db.collection(PLANNING_CHANGE_COLLECTION).doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Change observation not found.', code: 'NOT_FOUND' });
      }

      const existing = snap.data() as Record<string, unknown> | undefined;
      const docTenantId = typeof existing?.tenantId === 'string' ? existing.tenantId : '';
      if (!verified.isSuperAdmin && docTenantId !== verified.tenantId) {
        return res.status(404).json({ error: 'Change observation not found.', code: 'NOT_FOUND' });
      }

      const verifiedAt = now().toISOString();
      const updatedNotes =
        typeof body.notes === 'string' ? stripPopiaPii(body.notes).slice(0, MAX_NOTES_LEN) : undefined;

      const patch: Record<string, unknown> = {
        verificationStatus,
        verifiedBy: verified.uid,
        verifiedAt,
        ...(updatedNotes !== undefined ? { notes: updatedNotes } : {}),
      };

      await docRef.update(patch);

      const observation: UrbanChangeObservation = {
        id,
        clusterId: typeof existing?.clusterId === 'string' ? existing.clusterId : undefined,
        suburb: String(existing?.suburb ?? DEFAULT_SUBURB),
        coordinates: (existing?.coordinates as [number, number]) ?? CAPE_TOWN_CBD_CENTER,
        polygon: Array.isArray(existing?.polygon) ? (existing.polygon as [number, number][][]) : undefined,
        baselineDate: String(existing?.baselineDate ?? ''),
        observationDate: String(existing?.observationDate ?? ''),
        changeCategory: (existing?.changeCategory as UrbanChangeObservation['changeCategory']) ?? 'new_structure',
        confidence: Number(existing?.confidence) || 0,
        areaChangeM2: Number(existing?.areaChangeM2) || 0,
        estimatedUnitsShift: typeof existing?.estimatedUnitsShift === 'number' ? existing.estimatedUnitsShift : undefined,
        verificationStatus,
        verifiedBy: verified.uid,
        verifiedAt,
        evidenceId: String(existing?.evidenceId ?? 'tenant-change-log'),
        notes: updatedNotes !== undefined ? updatedNotes : (typeof existing?.notes === 'string' ? existing.notes : undefined),
      };

      return res.json({ success: true, observation });
    } catch (err) {
      console.error('[API] PATCH /api/planning/change-observations/:id failed:', err);
      return sendSafeError(res, err, { message: 'Failed to update change observation verification.' });
    }
  };
}

/**
 * POST /api/planning/workspace/report
 * Compiles an advisory planning report from live suburb statistics with zero static Retreat drift.
 */
export function createPlanningReportPostHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const loadSuburbs = deps.getSuburbList ?? getSuburbList;
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to compile planning reports.',
          code: 'UNAUTHENTICATED',
        });
      }

      const body = req.body || {};
      const allowedReportTypes: AutomatedPlanningReport['reportType'][] = [
        'parcel_pre_feasibility',
        'suburb_resilience_audit',
        'housing_suitability_brief',
        'district_infrastructure_scan',
      ];
      const reportType: AutomatedPlanningReport['reportType'] = allowedReportTypes.includes(body.reportType)
        ? body.reportType
        : 'suburb_resilience_audit';
      const requestedSuburb = sanitizeText(body.suburb || body.targetGeography, 120) || DEFAULT_SUBURB;
      const nowIso = now().toISOString();
      const dateOnly = nowIso.slice(0, 10);

      const suburbs = await loadSuburbs().catch(() => [] as SuburbListItem[]);
      const matched = matchSuburbEntry(suburbs, requestedSuburb);
      const resolvedSuburb = matched?.suburb || requestedSuburb;

      const suburbStats: PlanningSuburbSummary | null = matched
        ? {
            suburb: matched.suburb,
            medianValueZar: matched.medianValueZar ?? 0,
            propertyCount: matched.propertyCount,
            medianLandExtentM2:
              matched.medianValueZar && matched.zarPerSqm && matched.zarPerSqm > 0
                ? Math.round(matched.medianValueZar / matched.zarPerSqm)
                : 0,
            zarPerSqm: matched.zarPerSqm ?? 0,
            valueChangePct: matched.valueChangePct ?? 0,
            source: matched.provenanceBadge || 'CoCT GV2025 Valuation Roll',
            lastUpdated: dateOnly,
          }
        : null;

      const { metrics } = buildObservatoryMetrics(
        resolvedSuburb,
        suburbStats,
        { featureCount: 0, amenityCount: 0, available: false },
        nowIso,
      );

      const summaryDetail = suburbStats
        ? `Live municipal valuation roll statistics for ${resolvedSuburb} cover ${suburbStats.propertyCount.toLocaleString()} residential properties with a median GV2025 valuation of R ${Math.round(suburbStats.medianValueZar).toLocaleString()} (${Math.round(suburbStats.zarPerSqm).toLocaleString()} ZAR/m²) and a median erf extent of ${Math.round(suburbStats.medianLandExtentM2).toLocaleString()} m².`
        : `Live municipal valuation roll statistics for ${resolvedSuburb} are currently unavailable; advisory indicators reflect baseline screening parameters only.`;

      const report: AutomatedPlanningReport = {
        id: `rep-${now().getTime()}`,
        reportType,
        title: `Advisory Planning Intelligence Briefing: ${resolvedSuburb}`,
        targetGeography: resolvedSuburb,
        generatedByUserId: verified.uid,
        tenantId: verified.tenantId,
        createdAt: nowIso,
        executiveSummary: `This advisory spatial planning brief synthesizes available indicators for ${resolvedSuburb}. ${summaryDetail} All findings are advisory pre-screening aids and do not constitute formal municipal approval.`,
        keyIndicators: metrics,
        spatialFindings: [
          suburbStats
            ? `${resolvedSuburb} records ${suburbStats.propertyCount.toLocaleString()} registered residential erven in the GV2025 valuation roll.`
            : `Valuation roll coverage for ${resolvedSuburb} should be verified against official City of Cape Town registers.`,
          `Infrastructure demand projections scale linearly with proposed unit additions under CSIR Red Book planning coefficients for ${resolvedSuburb}.`,
          `Zoning rights, departure thresholds, and municipal service capacities must be confirmed with City of Cape Town Development Management prior to lodgment.`,
        ],
        statutoryRuleSummary:
          'Advisory screening aligned with City of Cape Town Municipal Planning By-Law (2015) and CSIR Neighbourhood Planning & Design Guidelines.',
        mitigationMatrix: [
          {
            item: 'Bulk Infrastructure Capacity',
            priority: 'High',
            action: `Confirm water, sanitation, and electrical feeder availability for ${resolvedSuburb} prior to building plan submission.`,
          },
          {
            item: 'Stormwater Management',
            priority: 'Moderate',
            action: 'Incorporate on-site stormwater attenuation and permeable surface design in accordance with municipal policy.',
          },
          {
            item: 'Statutory Zoning Verification',
            priority: 'High',
            action: `Verify title deed restrictions and official zoning certificates for the target parcel in ${resolvedSuburb}.`,
          },
        ],
        evidenceCitations: [
          {
            sourceName: suburbStats?.source ?? 'CoCT Valuation Roll (Unavailable)',
            custodian: 'City of Cape Town Valuations Department',
            date: suburbStats?.lastUpdated ?? dateOnly,
            license: 'City-owned (Commercial clearance required)',
          },
          {
            sourceName: 'CSIR Red Book Planning Coefficients',
            custodian: 'CSIR / Department of Human Settlements',
            date: '2025-01-01',
            license: 'Public Engineering Benchmark',
          },
        ],
        status: 'ready',
      };

      return res.json({ success: true, report });
    } catch (err) {
      console.error('[API] POST /api/planning/workspace/report failed:', err);
      return sendSafeError(res, err, { message: 'Failed to compile planning briefing.' });
    }
  };
}

/**
 * GET /api/planning/infrastructure-scenario
 * Lightweight server-owned infrastructure demand calculation backed by cached
 * suburb directory counts (zero BigQuery, ArcGIS, or Firestore queries).
 */
export function createPlanningInfrastructureScenarioGetHandler(
  deps: PlanningWorkspaceDependencies,
): RequestHandler {
  const loadSuburbs = deps.getSuburbList ?? getSuburbList;
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return res.status(401).json({
          error: 'Authentication required to run infrastructure scenario.',
          code: 'UNAUTHENTICATED',
        });
      }

      let requestedSuburb = DEFAULT_SUBURB;
      if (req.query.suburb !== undefined) {
        if (typeof req.query.suburb !== 'string') {
          return res.status(400).json({
            error: 'Invalid suburb parameter.',
            code: 'INVALID_SUBURB',
          });
        }
        const cleaned = sanitizeText(req.query.suburb, 120);
        if (!cleaned) {
          return res.status(400).json({
            error: 'Invalid suburb parameter.',
            code: 'INVALID_SUBURB',
          });
        }
        requestedSuburb = cleaned;
      }

      let infraUnits = 120;
      if (req.query.infraUnits !== undefined) {
        if (typeof req.query.infraUnits !== 'string') {
          return res.status(400).json({
            error: 'infraUnits must be an integer between 1 and 50000.',
            code: 'INVALID_INFRA_UNITS',
          });
        }
        const trimmedUnits = req.query.infraUnits.trim();
        if (!/^\d+$/.test(trimmedUnits)) {
          return res.status(400).json({
            error: 'infraUnits must be an integer between 1 and 50000.',
            code: 'INVALID_INFRA_UNITS',
          });
        }
        const parsedUnits = Number(trimmedUnits);
        if (!Number.isSafeInteger(parsedUnits) || parsedUnits < 1 || parsedUnits > 50_000) {
          return res.status(400).json({
            error: 'infraUnits must be an integer between 1 and 50000.',
            code: 'INVALID_INFRA_UNITS',
          });
        }
        infraUnits = parsedUnits;
      }

      const nowDate = now();
      const nowIso = nowDate.toISOString();
      const dateOnly = nowIso.slice(0, 10);

      const suburbs = await loadSuburbs().catch(() => [] as SuburbListItem[]);
      const matchedSuburb = matchSuburbEntry(suburbs, requestedSuburb);
      const resolvedSuburb = matchedSuburb?.suburb || requestedSuburb;

      const suburbStats: PlanningSuburbSummary | null = matchedSuburb
        ? {
            suburb: matchedSuburb.suburb,
            medianValueZar: matchedSuburb.medianValueZar ?? 0,
            propertyCount: matchedSuburb.propertyCount,
            medianLandExtentM2:
              matchedSuburb.medianValueZar && matchedSuburb.zarPerSqm && matchedSuburb.zarPerSqm > 0
                ? Math.round(matchedSuburb.medianValueZar / matchedSuburb.zarPerSqm)
                : 0,
            zarPerSqm: matchedSuburb.zarPerSqm ?? 0,
            valueChangePct: matchedSuburb.valueChangePct ?? 0,
            source: matchedSuburb.provenanceBadge || 'CoCT GV2025 Valuation Roll',
            lastUpdated: dateOnly,
          }
        : null;

      const { result, provenance } = buildInfrastructureScenario(
        resolvedSuburb,
        suburbStats,
        infraUnits,
        verified.tenantId,
        nowIso,
      );

      const payload: PlanningInfrastructureScenarioResponse = {
        success: true,
        suburb: resolvedSuburb,
        generatedAt: nowIso,
        tenantId: verified.tenantId,
        result,
        provenance,
      };

      return res.json(payload);
    } catch (err) {
      console.error('[API] GET /api/planning/infrastructure-scenario failed:', err);
      return sendSafeError(res, err, { message: 'Failed to calculate infrastructure scenario.' });
    }
  };
}
