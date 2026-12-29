/**
 * ============================================================
 * FILE: src/services/share/snapshotShareService.ts
 * PURPOSE:
 *   Server-side cryptographic signing, validation, persistence, revocation,
 *   and public fail-closed resolution for read-only comparison and map
 *   snapshot share links.
 *
 * RESPONSIBILITIES:
 *   - Sign and verify opaque HMAC-SHA256 snapshot tokens (cw1.<id>.<sig>)
 *     using constant-time comparison (crypto.timingSafeEqual)
 *   - Validate comparison payloads (joint MAX_COMPARE_ITEMS cap, weight bounds)
 *     and map payloads (EPSG:4326 bounds, [0,0] rejection, basemap allowlist)
 *   - Freeze tenant white-label branding from TenantBrandingStore at creation
 *     time while stripping internal tenant identifiers from public responses
 *   - Persist and revoke snapshots under Firestore /shared_snapshots/{id}
 *     with strict tenant isolation
 *   - Fail closed with HTTP 401 (invalid/tampered) or 410 (expired/revoked)
 *     without leaking tenant records or branding
 *
 * ARCHITECTURE ROLE:
 *   Core backend domain service consumed by src/server/routes/snapshotShareRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - SnapshotShareError (typed statusCode + code)
 *   - signSnapshotToken, verifySnapshotToken
 *   - createSnapshotRecord, listTenantSnapshots, revokeSnapshotRecord,
 *     resolvePublicSnapshotRecord
 *
 * DEPENDENCIES:
 *   - node:crypto (createHmac, randomBytes, timingSafeEqual)
 *   - ../branding/TenantBrandingStore.ts
 *   - ../branding/pdfBrandingAdapter.ts
 *   - ../branding/enterpriseEligibility.ts
 *   - ../../registry/mapLayerRegistry.ts (BASE_STYLES)
 *   - ./snapshotShareTypes.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for read-only tokenized snapshot links.
 * ============================================================
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TenantBrandingStore, DEFAULT_BRANDING_CONFIG } from '../branding/TenantBrandingStore.ts';
import {
  resolvePdfBranding,
  isValidBrandingLogoUrl,
} from '../branding/pdfBrandingAdapter.ts';
import { isTenantEnterpriseEligible } from '../branding/enterpriseEligibility.ts';
import { BASE_STYLES } from '../../registry/mapLayerRegistry.ts';
import {
  DEFAULT_SNAPSHOT_EXPIRY_HOURS,
  MAX_SNAPSHOT_EXPIRY_HOURS,
  MIN_SNAPSHOT_EXPIRY_HOURS,
  type CompareSnapshotPayload,
  type CreateSnapshotInput,
  type CreateSnapshotResponse,
  type MapSnapshotPayload,
  type PublicSnapshotResponse,
  type SnapshotBranding,
  type SnapshotKind,
  type SnapshotRecord,
  type SnapshotSummary,
} from './snapshotShareTypes.ts';
import type { ComparisonDossierEntry } from '../comparisonDossierService.ts';

const TOKEN_VERSION = 'cw1';
const SNAPSHOT_COLLECTION = 'shared_snapshots';
const MAX_COMPARE_ITEMS_CAP = 4;
const MAX_MAP_LAYERS = 24;
const MAX_MERCATOR_LAT = 85.0511;
const ALLOWED_BASE_MAPS = new Set<string>(BASE_STYLES);
const SNAPSHOT_ID_RE = /^[a-f0-9]{24,40}$/;
const SNAPSHOT_SIG_HEX_RE = /^[a-f0-9]{64}$/;

let ephemeralProcessSecret: Buffer | null = null;
let warnedMissingSecret = false;

export class SnapshotShareError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'SnapshotShareError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Resolves the server-side HMAC signing secret for snapshot tokens.
 * Uses SNAPSHOT_SHARE_SECRET when configured, falling back to a random
 * per-process secret (never a hardcoded literal).
 */
export function resolveSnapshotSigningSecret(explicitSecret?: string): Buffer {
  const configured =
    explicitSecret ??
    process.env.SNAPSHOT_SHARE_SECRET ??
    process.env.MAPS_MEDIA_SIGNING_SECRET;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return Buffer.from(configured.trim(), 'utf8');
  }
  if (!ephemeralProcessSecret) {
    ephemeralProcessSecret = randomBytes(32);
    if (process.env.NODE_ENV === 'production' && !warnedMissingSecret) {
      warnedMissingSecret = true;
      console.warn(
        '[snapshot-share] SNAPSHOT_SHARE_SECRET is not set; using an ephemeral per-process secret.'
      );
    }
  }
  return ephemeralProcessSecret;
}

export function generateSnapshotId(): string {
  return randomBytes(16).toString('hex');
}

export function signSnapshotToken(snapshotId: string, explicitSecret?: string): string {
  const cleanId = snapshotId.trim().toLowerCase();
  if (!SNAPSHOT_ID_RE.test(cleanId)) {
    throw new SnapshotShareError(400, 'INVALID_SNAPSHOT_ID', 'Invalid snapshot identifier.');
  }
  const secret = resolveSnapshotSigningSecret(explicitSecret);
  const signingInput = `${TOKEN_VERSION}-${cleanId}`;
  const sig = createHmac('sha256', secret).update(signingInput).digest('hex');
  return `${signingInput}-${sig}`;
}

/**
 * Verifies token format and HMAC-SHA256 signature using constant-time comparison.
 * Returns the verified snapshotId or null if missing, malformed, or tampered.
 */
export function verifySnapshotToken(
  token: string | null | undefined,
  explicitSecret?: string
): string | null {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim().toLowerCase();
  if (trimmed.length < 40 || trimmed.length > 200) return null;

  const parts = trimmed.split('-');
  if (parts.length !== 3) return null;
  const [version, snapshotId, providedSig] = parts;
  if (
    version !== TOKEN_VERSION ||
    !SNAPSHOT_ID_RE.test(snapshotId) ||
    !SNAPSHOT_SIG_HEX_RE.test(providedSig)
  ) {
    return null;
  }

  const providedBytes = Buffer.from(providedSig, 'hex');
  if (providedBytes.length !== 32) {
    return null;
  }

  const secret = resolveSnapshotSigningSecret(explicitSecret);
  const expectedBytes = createHmac('sha256', secret)
    .update(`${TOKEN_VERSION}-${snapshotId}`)
    .digest();

  if (providedBytes.length !== expectedBytes.length) {
    return null;
  }

  return timingSafeEqual(providedBytes, expectedBytes) ? snapshotId : null;
}

function clampExpiryHours(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_SNAPSHOT_EXPIRY_HOURS;
  }
  const rounded = Math.round(raw);
  return Math.min(MAX_SNAPSHOT_EXPIRY_HOURS, Math.max(MIN_SNAPSHOT_EXPIRY_HOURS, rounded));
}

function clampWeight(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(5, Math.max(0, Math.round(raw)));
}

function sanitizeText(raw: unknown, maxLen: number, sanitizeFn?: (v: string, max?: number) => string): string {
  if (typeof raw !== 'string') return '';
  const cleaned = sanitizeFn ? sanitizeFn(raw, maxLen) : raw.slice(0, maxLen);
  return cleaned.trim();
}

/**
 * Recursively strips `undefined` values so Firestore writes never fail or trip
 * no-undefined payload guards.
 */
function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const safeEntries: Array<[string, unknown]> = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === undefined) continue;
    safeEntries.push([k, stripUndefinedDeep(v)]);
  }
  return Object.fromEntries(safeEntries) as T;
}

function sanitizeCompareEntries(rawEntries: unknown): ComparisonDossierEntry[] {
  if (!Array.isArray(rawEntries)) return [];
  return rawEntries
    .slice(0, MAX_COMPARE_ITEMS_CAP)
    .filter((entry): entry is ComparisonDossierEntry => Boolean(entry && typeof entry === 'object'))
    .map((entry) => stripUndefinedDeep(entry));
}

export function validateComparePayload(
  raw: unknown,
  sanitizeFn?: (v: string, max?: number) => string
): CompareSnapshotPayload {
  if (!raw || typeof raw !== 'object') {
    throw new SnapshotShareError(400, 'INVALID_PAYLOAD', 'Comparison snapshot payload is required.');
  }
  const obj = raw as Record<string, unknown>;
  const rawParcels = Array.isArray(obj.parcelIds) ? obj.parcelIds : [];
  const rawAreas = Array.isArray(obj.areaIds) ? obj.areaIds : [];

  const parcelIds: string[] = [];
  const seenParcels = new Set<string>();
  for (const item of rawParcels) {
    const clean = sanitizeText(item, 80, sanitizeFn);
    if (!clean || seenParcels.has(clean)) continue;
    seenParcels.add(clean);
    parcelIds.push(clean);
    if (parcelIds.length >= MAX_COMPARE_ITEMS_CAP) break;
  }

  const remainingSlots = Math.max(0, MAX_COMPARE_ITEMS_CAP - parcelIds.length);
  const areaIds: string[] = [];
  const seenAreas = new Set<string>();
  for (const item of rawAreas) {
    if (areaIds.length >= remainingSlots) break;
    const clean = sanitizeText(item, 120, sanitizeFn);
    const key = clean.toLowerCase();
    if (!clean || seenAreas.has(key)) continue;
    seenAreas.add(key);
    areaIds.push(clean);
  }

  const entries = sanitizeCompareEntries(obj.entries);

  if (parcelIds.length === 0 && areaIds.length === 0 && entries.length === 0) {
    throw new SnapshotShareError(
      400,
      'EMPTY_COMPARISON',
      'Select at least one parcel or area before creating a comparison share link.'
    );
  }

  const rawWeights = (obj.weights && typeof obj.weights === 'object'
    ? obj.weights
    : {}) as Record<string, unknown>;

  return {
    parcelIds,
    areaIds,
    weights: {
      extent: clampWeight(rawWeights.extent, 3),
      affordability: clampWeight(rawWeights.affordability, 3),
      evidence: clampWeight(rawWeights.evidence, 3),
    },
    entries,
  };
}

export function validateMapPayload(
  raw: unknown,
  sanitizeFn?: (v: string, max?: number) => string
): MapSnapshotPayload {
  if (!raw || typeof raw !== 'object') {
    throw new SnapshotShareError(400, 'INVALID_PAYLOAD', 'Map snapshot payload is required.');
  }
  const obj = raw as Record<string, unknown>;
  const vp = (obj.viewport && typeof obj.viewport === 'object'
    ? obj.viewport
    : null) as Record<string, unknown> | null;

  if (!vp) {
    throw new SnapshotShareError(400, 'INVALID_VIEWPORT', 'Valid map viewport coordinates are required.');
  }

  const longitude = typeof vp.longitude === 'number' ? vp.longitude : Number(vp.longitude);
  const latitude = typeof vp.latitude === 'number' ? vp.latitude : Number(vp.latitude);

  if (
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    Math.abs(longitude) > 180 ||
    Math.abs(latitude) > MAX_MERCATOR_LAT ||
    (longitude === 0 && latitude === 0)
  ) {
    throw new SnapshotShareError(
      400,
      'INVALID_COORDINATES',
      'Map viewport must use valid longitude and latitude coordinates.'
    );
  }

  const rawZoom = typeof vp.zoom === 'number' ? vp.zoom : Number(vp.zoom);
  const zoom = Number.isFinite(rawZoom) ? Math.min(22, Math.max(0, rawZoom)) : 12;
  const rawPitch = typeof vp.pitch === 'number' ? vp.pitch : Number(vp.pitch);
  const pitch = Number.isFinite(rawPitch) ? Math.min(85, Math.max(0, rawPitch)) : 0;
  const rawBearing = typeof vp.bearing === 'number' ? vp.bearing : Number(vp.bearing);
  const bearing = Number.isFinite(rawBearing) ? rawBearing : 0;

  const rawLayers = Array.isArray(obj.activeLayers) ? obj.activeLayers : [];
  const activeLayers: string[] = [];
  const seenLayers = new Set<string>();
  for (const layer of rawLayers) {
    const clean = sanitizeText(layer, 100, sanitizeFn);
    if (!clean || seenLayers.has(clean)) continue;
    seenLayers.add(clean);
    activeLayers.push(clean);
    if (activeLayers.length >= MAX_MAP_LAYERS) break;
  }

  const rawBaseMap = sanitizeText(obj.baseMap, 40, sanitizeFn).toLowerCase();
  const baseMap = ALLOWED_BASE_MAPS.has(rawBaseMap) ? rawBaseMap : 'hybrid';

  const savedMapIdRaw = sanitizeText(obj.savedMapId, 120, sanitizeFn);
  const title = sanitizeText(obj.title, 160, sanitizeFn) || 'Shared Map View';
  const description = sanitizeText(obj.description, 500, sanitizeFn);

  return {
    savedMapId: savedMapIdRaw || null,
    title,
    description,
    viewport: {
      longitude,
      latitude,
      zoom,
      pitch,
      bearing,
    },
    activeLayers,
    baseMap,
  };
}

async function resolveSnapshotBranding(db: any, tenantId: string): Promise<SnapshotBranding> {
  const store = new TenantBrandingStore({ db });
  const [brandingResult, enterpriseEligible] = await Promise.all([
    store.getBranding(tenantId),
    isTenantEnterpriseEligible(db, tenantId).catch(() => false),
  ]);

  const resolved = resolvePdfBranding(brandingResult.config, {
    enterpriseEligible,
  });

  const safeLogoUrl =
    resolved.logoUrl && isValidBrandingLogoUrl(resolved.logoUrl)
      ? resolved.logoUrl
      : null;

  return {
    agencyName: resolved.displayName,
    primaryColorHex: resolved.primaryColorHex,
    secondaryColorHex: resolved.secondaryColorHex,
    logoUrl: safeLogoUrl,
    customDisclaimer:
      resolved.customDisclaimer ||
      DEFAULT_BRANDING_CONFIG.customDisclaimer ||
      'Statutory advisory notice: Evidence compiled via City of Cape Town statutory databases.',
    isWhiteLabeled: resolved.isWhiteLabeled,
  };
}

export interface SnapshotServiceDeps {
  db: any;
  sanitizeText?: (value: string, max?: number) => string;
  signingSecret?: string;
  now?: () => Date;
}

export async function createSnapshotRecord(
  deps: SnapshotServiceDeps,
  actor: { uid: string; tenantId: string },
  input: CreateSnapshotInput
): Promise<CreateSnapshotResponse> {
  const { db, sanitizeText: sanitizeFn, signingSecret } = deps;
  const nowDate = deps.now ? deps.now() : new Date();

  if (!actor.tenantId) {
    throw new SnapshotShareError(403, 'TENANT_REQUIRED', 'Missing tenant context.');
  }

  const kind = input.kind;
  if (kind !== 'compare' && kind !== 'map') {
    throw new SnapshotShareError(400, 'INVALID_KIND', 'Snapshot kind must be compare or map.');
  }

  const payload =
    kind === 'compare'
      ? validateComparePayload(input.payload, sanitizeFn)
      : validateMapPayload(input.payload, sanitizeFn);

  const defaultTitle =
    kind === 'compare'
      ? 'Shared Parcel Comparison'
      : (payload as MapSnapshotPayload).title;
  const title = sanitizeText(input.title, 160, sanitizeFn) || defaultTitle;

  const expiryHours = clampExpiryHours(input.expiresInHours);
  const createdAt = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + expiryHours * 3600 * 1000).toISOString();
  const branding = await resolveSnapshotBranding(db, actor.tenantId);

  const snapshotId = generateSnapshotId();
  const record: SnapshotRecord = {
    id: snapshotId,
    kind,
    tenantId: actor.tenantId,
    createdByUid: actor.uid,
    createdAt,
    expiresAt,
    revokedAt: null,
    revokedByUid: null,
    title,
    payload,
    branding,
  };

  await db.collection(SNAPSHOT_COLLECTION).doc(snapshotId).set(stripUndefinedDeep(record));

  const token = signSnapshotToken(snapshotId, signingSecret);
  const sharePath = `/share/${kind}/${token}`;

  return {
    success: true,
    snapshotId,
    token,
    sharePath,
    kind,
    title,
    createdAt,
    expiresAt,
  };
}

export async function listTenantSnapshots(
  deps: SnapshotServiceDeps,
  actor: { tenantId: string },
  options?: { kind?: SnapshotKind }
): Promise<SnapshotSummary[]> {
  const { db } = deps;
  const nowMs = (deps.now ? deps.now() : new Date()).getTime();

  let query = db.collection(SNAPSHOT_COLLECTION).where('tenantId', '==', actor.tenantId);
  if (options?.kind === 'compare' || options?.kind === 'map') {
    query = query.where('kind', '==', options.kind);
  }

  const snap = await query.get();
  const summaries: SnapshotSummary[] = [];

  for (const doc of snap.docs ?? []) {
    const data = doc.data() as SnapshotRecord | undefined;
    if (!data || data.tenantId !== actor.tenantId) continue;
    const isRevoked = Boolean(data.revokedAt);
    const isExpired = !Number.isFinite(Date.parse(data.expiresAt)) || Date.parse(data.expiresAt) <= nowMs;
    summaries.push({
      id: data.id,
      kind: data.kind,
      title: data.title,
      createdAt: data.createdAt,
      expiresAt: data.expiresAt,
      revokedAt: data.revokedAt ?? null,
      status: isRevoked ? 'revoked' : isExpired ? 'expired' : 'active',
    });
  }

  summaries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return summaries.slice(0, 50);
}

export async function revokeSnapshotRecord(
  deps: SnapshotServiceDeps,
  actor: { uid: string; tenantId: string; isSuperAdmin?: boolean },
  snapshotId: string
): Promise<{ revoked: true; snapshotId: string; revokedAt: string }> {
  const { db } = deps;
  const cleanId = snapshotId.trim().toLowerCase();
  if (!SNAPSHOT_ID_RE.test(cleanId)) {
    throw new SnapshotShareError(400, 'INVALID_SNAPSHOT_ID', 'Invalid snapshot identifier.');
  }

  const docRef = db.collection(SNAPSHOT_COLLECTION).doc(cleanId);
  const snap = await docRef.get();
  if (!snap.exists) {
    throw new SnapshotShareError(404, 'SNAPSHOT_NOT_FOUND', 'Snapshot link not found.');
  }

  const record = snap.data() as SnapshotRecord;
  if (record.tenantId !== actor.tenantId && !actor.isSuperAdmin) {
    throw new SnapshotShareError(403, 'TENANT_MISMATCH', 'Cross-tenant snapshot revocation denied.');
  }

  const revokedAt = record.revokedAt ?? (deps.now ? deps.now() : new Date()).toISOString();
  if (!record.revokedAt) {
    await docRef.set(
      {
        revokedAt,
        revokedByUid: actor.uid,
      },
      { merge: true }
    );
  }

  return {
    revoked: true,
    snapshotId: cleanId,
    revokedAt,
  };
}

/**
 * Resolves a public snapshot token. Always fails closed (401 on invalid/tampered,
 * 410 on revoked or expired) without returning any tenant branding or records.
 */
export async function resolvePublicSnapshotRecord(
  deps: SnapshotServiceDeps,
  token: string,
  expectedKind?: SnapshotKind
): Promise<PublicSnapshotResponse> {
  const { db, signingSecret } = deps;
  const nowMs = (deps.now ? deps.now() : new Date()).getTime();

  const snapshotId = verifySnapshotToken(token, signingSecret);
  if (!snapshotId) {
    throw new SnapshotShareError(401, 'SNAPSHOT_INVALID', 'Invalid or unrecognized share link.');
  }

  const snap = await db.collection(SNAPSHOT_COLLECTION).doc(snapshotId).get();
  if (!snap.exists) {
    throw new SnapshotShareError(401, 'SNAPSHOT_INVALID', 'Invalid or unrecognized share link.');
  }

  const record = snap.data() as SnapshotRecord;

  if (expectedKind && record.kind !== expectedKind) {
    throw new SnapshotShareError(401, 'SNAPSHOT_INVALID', 'Invalid or unrecognized share link.');
  }

  if (record.revokedAt) {
    throw new SnapshotShareError(410, 'SNAPSHOT_REVOKED', 'This shared snapshot link has been revoked.');
  }

  const expiresMs = Date.parse(record.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    throw new SnapshotShareError(410, 'SNAPSHOT_EXPIRED', 'This shared snapshot link has expired.');
  }

  return {
    kind: record.kind,
    title: record.title,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    payload: record.payload,
    branding: {
      agencyName: record.branding.agencyName,
      primaryColorHex: record.branding.primaryColorHex,
      secondaryColorHex: record.branding.secondaryColorHex,
      logoUrl: record.branding.logoUrl ?? null,
      customDisclaimer: record.branding.customDisclaimer,
      isWhiteLabeled: Boolean(record.branding.isWhiteLabeled),
    },
  };
}
