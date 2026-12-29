/**
 * ============================================================
 * FILE: src/server/routes/dealRoomsRoutes.ts
 * PURPOSE:
 *   Express route handlers for authenticated tenant deal-room management
 *   (/api/deal-rooms*) and tokenized public external client portal access
 *   (/api/share/rooms/:token*), including server-side tenant branding
 *   hydration, scoped Q&A comments, and privacy-safe viewer telemetry.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenant isolation and role checks (tenant_admin,
 *     standard_user, super_admin) on all tenant management routes
 *   - Fail closed on every public token check (401 invalid/malformed,
 *     410 expired/revoked) with zero tenant metadata leakage
 *   - Hydrate agency branding from TenantBrandingStore via validated room
 *     token without exposing auth-gated /api/tenants/branding or tenantId
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject [0, 0]
 *   - Sanitize external Q&A submissions, enforce anchor scoping and caps
 *   - Emit X-Robots-Tag: noindex, nofollow and Cache-Control: no-store
 *     headers on all public deal-room API responses
 *
 * ARCHITECTURE ROLE:
 *   Modular route module mounted in server.ts with explicit dependency
 *   injection for unit and HTTP integration testing.
 *
 * KEY ELEMENTS:
 *   - DealRoomsRouteDeps
 *   - createCreateDealRoomHandler, createListDealRoomsHandler,
 *     createGetDealRoomHandler, createUpdateDealRoomHandler,
 *     createRevokeDealRoomHandler, createTeamCommentHandler
 *   - createGetPublicDealRoomHandler, createClientCommentHandler,
 *     createRecordTelemetryHandler
 *
 * DEPENDENCIES:
 *   - node:crypto, express
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../dealRooms/dealRoomToken.ts
 *   - ../dealRooms/dealRoomStore.ts
 *   - ../../services/branding/TenantBrandingStore.ts
 *   - ../../types/dealRoom.ts
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  signDealRoomToken,
  verifyDealRoomToken,
} from '../dealRooms/dealRoomToken.ts';
import {
  createEmptyTelemetrySummary,
  FirestoreDealRoomStore,
  MAX_COMMENTS_PER_ROOM,
  type DealRoomStore,
} from '../dealRooms/dealRoomStore.ts';
import {
  DEFAULT_BRANDING_CONFIG,
  TenantBrandingStore,
} from '../../services/branding/TenantBrandingStore.ts';
import type {
  DealRoomBrandingPayload,
  DealRoomCameraBounds,
  DealRoomComment,
  DealRoomCommentAnchorType,
  DealRoomContactFallback,
  DealRoomDossierSnapshot,
  DealRoomDrawingSnapshot,
  DealRoomParcelSnapshot,
  DealRoomRecord,
  DealRoomSourceType,
  DealRoomStatus,
  DealRoomTelemetryEventType,
  PublicDealRoomPayload,
} from '../../types/dealRoom.ts';

export interface DealRoomsRouteDeps {
  getDb: () => any;
  getStore?: () => DealRoomStore | null;
  getBranding?: (tenantId: string) => Promise<DealRoomBrandingPayload>;
  sanitizeAgentText?: (value: string, max?: number) => string;
  tokenSecret?: string;
  now?: () => Date;
  generateId?: () => string;
}

const ALLOWED_TENANT_ROLES = new Set(['tenant_admin', 'standard_user', 'super_admin', 'owner']);
const VALID_SOURCE_TYPES = new Set<DealRoomSourceType>(['project', 'deal']);
const VALID_GEOMETRY_TYPES = new Set(['Point', 'LineString', 'Polygon', 'MultiPolygon']);
const VALID_ANCHOR_TYPES = new Set<DealRoomCommentAnchorType>(['room', 'parcel', 'drawing']);
const VALID_TELEMETRY_EVENTS = new Set<DealRoomTelemetryEventType>([
  'room_open',
  'tab_view',
  'dossier_view',
  'parcel_select',
  'heartbeat',
]);

const DEFAULT_CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];
const DEFAULT_ZOOM = 13;
const MIN_EXPIRY_HOURS = 1;
const MAX_EXPIRY_HOURS = 24 * 90; // 90 days
const DEFAULT_EXPIRY_HOURS = 24 * 14; // 14 days
const MAX_PARCELS_PER_ROOM = 50;
const MAX_DRAWINGS_PER_ROOM = 50;
const MAX_DOSSIERS_PER_ROOM = 50;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;

function defaultSanitizeText(value: string, max = 500): string {
  let result = '';
  let inTag = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '<') {
      inTag = true;
      continue;
    }
    if (ch === '>') {
      inTag = false;
      continue;
    }
    if (inTag) {
      continue;
    }
    const code = ch.charCodeAt(0);
    if ((code >= 32 && code !== 127) || code === 9 || code === 10 || code === 13) {
      result += ch;
    }
  }
  return result.trim().slice(0, max);
}

function sanitizeText(deps: DealRoomsRouteDeps, value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const cleaned = defaultSanitizeText(value, max);
  if (deps.sanitizeAgentText) {
    return defaultSanitizeText(deps.sanitizeAgentText(cleaned, max), max);
  }
  return cleaned;
}

function isValidCoordinatePair(raw: unknown): raw is [number, number] {
  if (!Array.isArray(raw) || raw.length !== 2) return false;
  const lng = Number(raw[0]);
  const lat = Number(raw[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false; // Null Island rejected
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

function validateGeoJsonCoordinates(coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length === 0) return false;
  if (typeof coords[0] === 'number') {
    return coords.length >= 2 && isValidCoordinatePair([coords[0], coords[1]]);
  }
  return coords.every((nested) => validateGeoJsonCoordinates(nested));
}

function resolveStore(deps: DealRoomsRouteDeps): DealRoomStore | null {
  if (deps.getStore) return deps.getStore();
  const db = deps.getDb();
  if (!db) return null;
  return new FirestoreDealRoomStore(db);
}

async function resolveTenantBranding(
  deps: DealRoomsRouteDeps,
  tenantId: string,
): Promise<DealRoomBrandingPayload> {
  if (deps.getBranding) {
    return deps.getBranding(tenantId);
  }
  const db = deps.getDb();
  if (!db) {
    return {
      agencyName: DEFAULT_BRANDING_CONFIG.agencyName,
      primaryColorHex: DEFAULT_BRANDING_CONFIG.primaryColorHex,
      secondaryColorHex: DEFAULT_BRANDING_CONFIG.secondaryColorHex,
      customDisclaimer: DEFAULT_BRANDING_CONFIG.customDisclaimer,
      whiteLabeling: false,
    };
  }
  const store = new TenantBrandingStore({ db });
  const { config } = await store.getBranding(tenantId);
  return {
    agencyName: config.agencyName || DEFAULT_BRANDING_CONFIG.agencyName,
    primaryColorHex: config.primaryColorHex || DEFAULT_BRANDING_CONFIG.primaryColorHex,
    secondaryColorHex: config.secondaryColorHex || DEFAULT_BRANDING_CONFIG.secondaryColorHex,
    ...(config.logoUrl ? { logoUrl: config.logoUrl } : {}),
    customDisclaimer: config.customDisclaimer || DEFAULT_BRANDING_CONFIG.customDisclaimer,
    whiteLabeling: Boolean(config.whiteLabeling),
    ...(config.contactEmail ? { contactEmail: config.contactEmail } : {}),
    ...(config.contactPhone ? { contactPhone: config.contactPhone } : {}),
    ...(config.websiteUrl ? { websiteUrl: config.websiteUrl } : {}),
  };
}

interface AuthorizedContextResult {
  ok: boolean;
  uid?: string;
  email?: string;
  tenantId?: string;
  role?: string;
  isSuperAdmin?: boolean;
  status?: number;
  error?: string;
  code?: string;
}

function resolveAuthorizedContext(req: Request): AuthorizedContextResult {
  const auth = (req as Partial<AuthedRequest>).auth;
  if (!auth?.decodedToken?.uid || !auth.identity) {
    return { ok: false, status: 401, error: 'Authentication required.', code: 'UNAUTHENTICATED' };
  }

  const isSuperAdmin = Boolean(auth.identity.isSuperAdmin);
  const role = typeof auth.identity.role === 'string' ? auth.identity.role.trim().toLowerCase() : '';
  if (!isSuperAdmin && !ALLOWED_TENANT_ROLES.has(role)) {
    return { ok: false, status: 403, error: 'Insufficient permissions for deal rooms.', code: 'FORBIDDEN_ROLE' };
  }

  const claimTenantId =
    typeof auth.identity.tenantId === 'string' && auth.identity.tenantId.trim()
      ? auth.identity.tenantId.trim()
      : '';
  const requestedSuperAdminTenant =
    isSuperAdmin && typeof req.body?.tenantId === 'string' && req.body.tenantId.trim()
      ? req.body.tenantId.trim()
      : isSuperAdmin && typeof req.query?.tenantId === 'string' && req.query.tenantId.trim()
        ? req.query.tenantId.trim()
        : '';

  const tenantId = claimTenantId || requestedSuperAdminTenant;
  if (!tenantId) {
    return { ok: false, status: 403, error: 'Tenant context is required.', code: 'TENANT_REQUIRED' };
  }

  return {
    ok: true,
    uid: auth.decodedToken.uid,
    email: typeof auth.decodedToken.email === 'string' ? auth.decodedToken.email : '',
    tenantId,
    role: role || (isSuperAdmin ? 'super_admin' : 'standard_user'),
    isSuperAdmin,
  };
}

function computeRoomStatus(room: DealRoomRecord, nowMs: number): DealRoomStatus {
  if (room.revokedAt) return 'revoked';
  const expMs = Date.parse(room.expiresAt);
  if (!Number.isFinite(expMs) || nowMs >= expMs) return 'expired';
  return 'active';
}

function withComputedStatus(room: DealRoomRecord, nowMs: number): DealRoomRecord {
  const status = computeRoomStatus(room, nowMs);
  return {
    ...room,
    status,
    ...(status !== 'active' ? { shareToken: null } : {}),
  };
}

function setPublicNoIndexHeaders(res: Response): void {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store, private');
}

interface ExpiryParseResult {
  ok: boolean;
  expiresAt?: string;
  expiresAtMs?: number;
  error?: string;
}

function parseExpiryIso(
  body: Record<string, unknown>,
  nowMs: number,
  fallbackHours = DEFAULT_EXPIRY_HOURS,
): ExpiryParseResult {
  if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
    const parsed = Date.parse(body.expiresAt);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'Expiry date must be a valid ISO timestamp.' };
    }
    const diffHours = (parsed - nowMs) / (1000 * 60 * 60);
    if (diffHours < MIN_EXPIRY_HOURS || diffHours > MAX_EXPIRY_HOURS) {
      return {
        ok: false,
        error: `Expiry window must be between ${MIN_EXPIRY_HOURS} hour and ${MAX_EXPIRY_HOURS / 24} days from now.`,
      };
    }
    return { ok: true, expiresAt: new Date(parsed).toISOString(), expiresAtMs: parsed };
  }

  const rawHours =
    body.expiresInHours !== undefined ? Number(body.expiresInHours) : fallbackHours;
  if (!Number.isFinite(rawHours) || rawHours < MIN_EXPIRY_HOURS || rawHours > MAX_EXPIRY_HOURS) {
    return {
      ok: false,
      error: `Expiry window must be between ${MIN_EXPIRY_HOURS} hour and ${MAX_EXPIRY_HOURS / 24} days.`,
    };
  }
  const expiresAtMs = nowMs + Math.round(rawHours * 60 * 60 * 1000);
  return { ok: true, expiresAt: new Date(expiresAtMs).toISOString(), expiresAtMs };
}

interface ParcelsParseResult {
  ok: boolean;
  parcels?: DealRoomParcelSnapshot[];
  error?: string;
}

function parseParcels(
  deps: DealRoomsRouteDeps,
  rawParcels: unknown,
): ParcelsParseResult {
  if (!Array.isArray(rawParcels) || rawParcels.length === 0) {
    return { ok: false, error: 'Include at least one parcel in the deal room.' };
  }
  if (rawParcels.length > MAX_PARCELS_PER_ROOM) {
    return { ok: false, error: `A deal room supports up to ${MAX_PARCELS_PER_ROOM} parcels.` };
  }

  const parcels: DealRoomParcelSnapshot[] = [];
  for (const item of rawParcels) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each parcel entry must be an object.' };
    }
    const obj = item as Record<string, unknown>;
    const parcelId = sanitizeText(deps, obj.parcelId, 120);
    const erfNumber = sanitizeText(deps, obj.erfNumber ?? obj.parcelId, 64);
    const title = sanitizeText(deps, obj.title ?? obj.erfNumber ?? obj.parcelId, 160);
    if (!parcelId || !title) {
      return { ok: false, error: 'Each parcel requires a parcelId and title.' };
    }

    let coordinates: [number, number] | null = null;
    if (obj.coordinates !== undefined && obj.coordinates !== null) {
      if (!isValidCoordinatePair(obj.coordinates)) {
        return {
          ok: false,
          error: 'Parcel coordinates must be valid EPSG:4326 [longitude, latitude] and cannot be [0, 0].',
        };
      }
      coordinates = [Number(obj.coordinates[0]), Number(obj.coordinates[1])];
    }

    const valuationZar =
      obj.valuationZar !== undefined && obj.valuationZar !== null && Number.isFinite(Number(obj.valuationZar))
        ? Number(obj.valuationZar)
        : null;
    const areaSqm =
      obj.areaSqm !== undefined && obj.areaSqm !== null && Number.isFinite(Number(obj.areaSqm))
        ? Number(obj.areaSqm)
        : null;
    const monthlyRatesZar =
      obj.monthlyRatesZar !== undefined &&
      obj.monthlyRatesZar !== null &&
      Number.isFinite(Number(obj.monthlyRatesZar))
        ? Number(obj.monthlyRatesZar)
        : null;

    parcels.push({
      parcelId,
      erfNumber: erfNumber || parcelId,
      title,
      ...(typeof obj.address === 'string' && obj.address.trim()
        ? { address: sanitizeText(deps, obj.address, 240) }
        : {}),
      ...(typeof obj.suburb === 'string' && obj.suburb.trim()
        ? { suburb: sanitizeText(deps, obj.suburb, 120) }
        : {}),
      ...(typeof obj.zoning === 'string' && obj.zoning.trim()
        ? { zoning: sanitizeText(deps, obj.zoning, 120) }
        : {}),
      valuationZar,
      areaSqm,
      monthlyRatesZar,
      ...(typeof obj.stage === 'string' && obj.stage.trim()
        ? { stage: sanitizeText(deps, obj.stage, 64) }
        : {}),
      ...(typeof obj.priority === 'string' && obj.priority.trim()
        ? { priority: sanitizeText(deps, obj.priority, 32) }
        : {}),
      coordinates,
    });
  }

  return { ok: true, parcels };
}

interface DrawingsParseResult {
  ok: boolean;
  drawings?: DealRoomDrawingSnapshot[];
  error?: string;
}

function parseDrawings(
  deps: DealRoomsRouteDeps,
  rawDrawings: unknown,
): DrawingsParseResult {
  if (rawDrawings === undefined || rawDrawings === null) {
    return { ok: true, drawings: [] };
  }
  if (!Array.isArray(rawDrawings)) {
    return { ok: false, error: 'Drawings must be an array.' };
  }
  if (rawDrawings.length > MAX_DRAWINGS_PER_ROOM) {
    return { ok: false, error: `A deal room supports up to ${MAX_DRAWINGS_PER_ROOM} drawings.` };
  }

  const drawings: DealRoomDrawingSnapshot[] = [];
  for (const item of rawDrawings) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each drawing must be an object.' };
    }
    const obj = item as Record<string, unknown>;
    const id = sanitizeText(deps, obj.id, 120);
    const title = sanitizeText(deps, obj.title, 160) || 'Site Drawing';
    const geometryType = typeof obj.geometryType === 'string' ? obj.geometryType : '';
    const geometry =
      obj.geometry && typeof obj.geometry === 'object' && !Array.isArray(obj.geometry)
        ? (obj.geometry as Record<string, unknown>)
        : null;

    if (!id || !VALID_GEOMETRY_TYPES.has(geometryType) || !geometry) {
      return { ok: false, error: 'Each drawing requires a valid id, geometryType, and GeoJSON geometry.' };
    }
    if (!validateGeoJsonCoordinates(geometry.coordinates)) {
      return {
        ok: false,
        error: 'Drawing geometry coordinates must be valid EPSG:4326 [longitude, latitude] and cannot contain [0, 0].',
      };
    }

    const styleObj =
      obj.style && typeof obj.style === 'object' && !Array.isArray(obj.style)
        ? (obj.style as Record<string, unknown>)
        : undefined;

    drawings.push({
      id,
      title,
      geometryType: geometryType as DealRoomDrawingSnapshot['geometryType'],
      geometry,
      ...(styleObj
        ? {
            style: {
              ...(typeof styleObj.strokeColor === 'string' ? { strokeColor: styleObj.strokeColor.slice(0, 32) } : {}),
              ...(typeof styleObj.strokeWidth === 'number' && Number.isFinite(styleObj.strokeWidth)
                ? { strokeWidth: Math.min(Math.max(styleObj.strokeWidth, 1), 12) }
                : {}),
              ...(typeof styleObj.fillColor === 'string' ? { fillColor: styleObj.fillColor.slice(0, 32) } : {}),
              ...(typeof styleObj.fillOpacity === 'number' && Number.isFinite(styleObj.fillOpacity)
                ? { fillOpacity: Math.min(Math.max(styleObj.fillOpacity, 0), 1) }
                : {}),
            },
          }
        : {}),
      ...(typeof obj.parcelId === 'string' && obj.parcelId.trim()
        ? { parcelId: sanitizeText(deps, obj.parcelId, 120) }
        : { parcelId: null }),
    });
  }

  return { ok: true, drawings };
}

interface DossiersParseResult {
  ok: boolean;
  dossiers?: DealRoomDossierSnapshot[];
  error?: string;
}

function parseDossiers(
  deps: DealRoomsRouteDeps,
  rawDossiers: unknown,
): DossiersParseResult {
  if (rawDossiers === undefined || rawDossiers === null) {
    return { ok: true, dossiers: [] };
  }
  if (!Array.isArray(rawDossiers)) {
    return { ok: false, error: 'Dossiers must be an array.' };
  }
  if (rawDossiers.length > MAX_DOSSIERS_PER_ROOM) {
    return { ok: false, error: `A deal room supports up to ${MAX_DOSSIERS_PER_ROOM} dossiers.` };
  }

  const dossiers: DealRoomDossierSnapshot[] = [];
  for (const item of rawDossiers) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each dossier must be an object.' };
    }
    const obj = item as Record<string, unknown>;
    const id = sanitizeText(deps, obj.id, 120);
    const title = sanitizeText(deps, obj.title, 180);
    const dossierType = sanitizeText(deps, obj.dossierType, 64) || 'statutory';
    if (!id || !title) {
      return { ok: false, error: 'Each dossier requires an id and title.' };
    }

    const rawVerifyUrl = typeof obj.verifyUrl === 'string' ? obj.verifyUrl.trim() : '';
    const safeVerifyUrl =
      rawVerifyUrl.startsWith('/verify/') || rawVerifyUrl.startsWith('https://')
        ? rawVerifyUrl.slice(0, 300)
        : null;

    dossiers.push({
      id,
      title,
      dossierType,
      ...(typeof obj.erfNumber === 'string' && obj.erfNumber.trim()
        ? { erfNumber: sanitizeText(deps, obj.erfNumber, 64) }
        : {}),
      ...(typeof obj.parcelId === 'string' && obj.parcelId.trim()
        ? { parcelId: sanitizeText(deps, obj.parcelId, 120) }
        : {}),
      ...(typeof obj.status === 'string' && obj.status.trim()
        ? { status: sanitizeText(deps, obj.status, 48) }
        : {}),
      ...(typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? { updatedAt: obj.updatedAt.trim().slice(0, 64) }
        : {}),
      sealId: typeof obj.sealId === 'string' && obj.sealId.trim() ? sanitizeText(deps, obj.sealId, 128) : null,
      verifyUrl: safeVerifyUrl,
      ...(typeof obj.summary === 'string' && obj.summary.trim()
        ? { summary: sanitizeText(deps, obj.summary, 400) }
        : {}),
    });
  }

  return { ok: true, dossiers };
}

interface CameraParseResult {
  ok: boolean;
  camera?: DealRoomCameraBounds;
  error?: string;
}

function parseCamera(
  rawCamera: unknown,
  parcels: DealRoomParcelSnapshot[],
): CameraParseResult {
  if (rawCamera === undefined || rawCamera === null) {
    const firstWithCoords = parcels.find((p) => p.coordinates && isValidCoordinatePair(p.coordinates));
    return {
      ok: true,
      camera: {
        center: firstWithCoords?.coordinates ?? DEFAULT_CAPE_TOWN_CENTER,
        zoom: DEFAULT_ZOOM,
        activeLayers: ['parcels', 'drawings'],
      },
    };
  }

  if (typeof rawCamera !== 'object' || Array.isArray(rawCamera)) {
    return { ok: false, error: 'Camera bounds must be an object.' };
  }

  const obj = rawCamera as Record<string, unknown>;
  if (!isValidCoordinatePair(obj.center)) {
    return {
      ok: false,
      error: 'Camera center must be a valid EPSG:4326 [longitude, latitude] pair and cannot be [0, 0].',
    };
  }

  const zoom =
    typeof obj.zoom === 'number' && Number.isFinite(obj.zoom)
      ? Math.min(Math.max(obj.zoom, 5), 20)
      : DEFAULT_ZOOM;

  const activeLayers = Array.isArray(obj.activeLayers)
    ? obj.activeLayers
        .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
        .map((l) => l.trim().slice(0, 48))
        .slice(0, 12)
    : ['parcels', 'drawings'];

  return {
    ok: true,
    camera: {
      center: [Number(obj.center[0]), Number(obj.center[1])],
      zoom,
      activeLayers,
    },
  };
}

/** POST /api/deal-rooms — authenticated tenant creation of an expiring deal room */
export function createCreateDealRoomHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceType = typeof body.sourceType === 'string' ? body.sourceType.trim() : '';
    if (!VALID_SOURCE_TYPES.has(sourceType as DealRoomSourceType)) {
      return res.status(400).json({ error: 'sourceType must be "project" or "deal".', code: 'INVALID_SOURCE_TYPE' });
    }

    const sourceId = sanitizeText(deps, body.sourceId, 128);
    if (!sourceId || !SAFE_ID_RE.test(sourceId)) {
      return res.status(400).json({ error: 'A valid sourceId is required.', code: 'INVALID_SOURCE_ID' });
    }

    const title = sanitizeText(deps, body.title, 160);
    if (!title) {
      return res.status(400).json({ error: 'Deal room title is required.', code: 'INVALID_TITLE' });
    }

    const summary = sanitizeText(deps, body.summary, 600);
    const nowDate = deps.now ? deps.now() : new Date();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    const expiryParsed = parseExpiryIso(body, nowMs);
    if (!expiryParsed.ok) {
      return res.status(400).json({ error: expiryParsed.error, code: 'INVALID_EXPIRY' });
    }

    const parcelsParsed = parseParcels(deps, body.parcels);
    if (!parcelsParsed.ok) {
      return res.status(400).json({ error: parcelsParsed.error, code: 'INVALID_PARCELS' });
    }

    const drawingsParsed = parseDrawings(deps, body.drawings);
    if (!drawingsParsed.ok) {
      return res.status(400).json({ error: drawingsParsed.error, code: 'INVALID_DRAWINGS' });
    }

    const dossiersParsed = parseDossiers(deps, body.dossiers);
    if (!dossiersParsed.ok) {
      return res.status(400).json({ error: dossiersParsed.error, code: 'INVALID_DOSSIERS' });
    }

    const cameraParsed = parseCamera(body.camera, parcelsParsed.parcels);
    if (!cameraParsed.ok) {
      return res.status(400).json({ error: cameraParsed.error, code: 'INVALID_CAMERA' });
    }

    const roomId = deps.generateId ? deps.generateId() : `dr_${crypto.randomBytes(9).toString('hex')}`;
    const tokenNonce = crypto.randomBytes(8).toString('hex');
    const token = signDealRoomToken(
      {
        rid: roomId,
        tid: ctx.tenantId,
        exp: expiryParsed.expiresAtMs,
        jti: tokenNonce,
      },
      deps.tokenSecret,
    );

    const record: DealRoomRecord = {
      id: roomId,
      tenantId: ctx.tenantId,
      createdByUid: ctx.uid,
      ...(ctx.email ? { createdByName: ctx.email.split('@')[0] } : {}),
      sourceType: sourceType as DealRoomSourceType,
      sourceId,
      title,
      ...(summary ? { summary } : {}),
      parcels: parcelsParsed.parcels,
      drawings: drawingsParsed.drawings,
      dossiers: dossiersParsed.dossiers,
      camera: cameraParsed.camera,
      allowComments: body.allowComments !== false,
      allowExpiredContactFallback: body.allowExpiredContactFallback === true,
      expiresAt: expiryParsed.expiresAt,
      revokedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      tokenNonce,
      shareToken: token,
      telemetry: createEmptyTelemetrySummary(),
      commentCount: 0,
    };

    try {
      const saved = await store.createRoom(record);
      return res.status(201).json({
        success: true,
        room: withComputedStatus(saved, nowMs),
        token,
        sharePath: `/share/room/${token}`,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to create deal room.', code: 'DEAL_ROOM_CREATE_FAILED' });
    }
  };
}

/** GET /api/deal-rooms — list tenant-owned deal rooms */
export function createListDealRoomsHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const sourceTypeRaw = typeof req.query.sourceType === 'string' ? req.query.sourceType.trim() : undefined;
    const sourceIdRaw = typeof req.query.sourceId === 'string' ? req.query.sourceId.trim() : undefined;

    if (sourceTypeRaw && !VALID_SOURCE_TYPES.has(sourceTypeRaw as DealRoomSourceType)) {
      return res.status(400).json({ error: 'Invalid sourceType filter.', code: 'INVALID_FILTER' });
    }

    try {
      const nowMs = (deps.now ? deps.now() : new Date()).getTime();
      const rooms = await store.listRoomsByTenant(ctx.tenantId, {
        ...(sourceTypeRaw ? { sourceType: sourceTypeRaw as DealRoomSourceType } : {}),
        ...(sourceIdRaw ? { sourceId: sourceIdRaw } : {}),
      });
      return res.json({
        success: true,
        rooms: rooms.map((room) => withComputedStatus(room, nowMs)),
      });
    } catch {
      return res.status(500).json({ error: 'Failed to list deal rooms.', code: 'DEAL_ROOM_LIST_FAILED' });
    }
  };
}

/** GET /api/deal-rooms/:roomId — get tenant-owned room with comments & telemetry */
export function createGetDealRoomHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const roomId = String(req.params.roomId || '').trim();
    if (!SAFE_ID_RE.test(roomId)) {
      return res.status(400).json({ error: 'Invalid deal room ID.', code: 'INVALID_ROOM_ID' });
    }

    try {
      const room = await store.getRoomById(roomId);
      if (!room) {
        return res.status(404).json({ error: 'Deal room not found.', code: 'NOT_FOUND' });
      }
      if (!ctx.isSuperAdmin && room.tenantId !== ctx.tenantId) {
        return res.status(403).json({ error: 'Access denied to this deal room.', code: 'TENANT_MISMATCH' });
      }

      const comments = await store.listComments(roomId);
      const nowMs = (deps.now ? deps.now() : new Date()).getTime();
      return res.json({
        success: true,
        room: withComputedStatus(room, nowMs),
        comments,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load deal room.', code: 'DEAL_ROOM_LOAD_FAILED' });
    }
  };
}

/** PATCH /api/deal-rooms/:roomId — update expiry, Q&A permissions, or title */
export function createUpdateDealRoomHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const roomId = String(req.params.roomId || '').trim();
    if (!SAFE_ID_RE.test(roomId)) {
      return res.status(400).json({ error: 'Invalid deal room ID.', code: 'INVALID_ROOM_ID' });
    }

    try {
      const existing = await store.getRoomById(roomId);
      if (!existing) {
        return res.status(404).json({ error: 'Deal room not found.', code: 'NOT_FOUND' });
      }
      if (!ctx.isSuperAdmin && existing.tenantId !== ctx.tenantId) {
        return res.status(403).json({ error: 'Access denied to this deal room.', code: 'TENANT_MISMATCH' });
      }
      if (existing.revokedAt) {
        return res.status(409).json({ error: 'Revoked deal rooms cannot be modified.', code: 'ROOM_REVOKED' });
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const nowDate = deps.now ? deps.now() : new Date();
      const nowMs = nowDate.getTime();
      const updates: Partial<DealRoomRecord> = {
        updatedAt: nowDate.toISOString(),
      };

      if (typeof body.title === 'string') {
        const cleaned = sanitizeText(deps, body.title, 160);
        if (!cleaned) {
          return res.status(400).json({ error: 'Title cannot be empty.', code: 'INVALID_TITLE' });
        }
        updates.title = cleaned;
      }

      if (typeof body.summary === 'string') {
        updates.summary = sanitizeText(deps, body.summary, 600);
      }

      if (typeof body.allowComments === 'boolean') {
        updates.allowComments = body.allowComments;
      }

      if (typeof body.allowExpiredContactFallback === 'boolean') {
        updates.allowExpiredContactFallback = body.allowExpiredContactFallback;
      }

      let nextToken = existing.shareToken;
      if (body.expiresAt !== undefined || body.expiresInHours !== undefined) {
        const expiryParsed = parseExpiryIso(body, nowMs);
        if (!expiryParsed.ok) {
          return res.status(400).json({ error: expiryParsed.error, code: 'INVALID_EXPIRY' });
        }
        updates.expiresAt = expiryParsed.expiresAt;
        // Re-sign token with updated expiry while preserving room nonce
        nextToken = signDealRoomToken(
          {
            rid: existing.id,
            tid: existing.tenantId,
            exp: expiryParsed.expiresAtMs,
            jti: existing.tokenNonce,
          },
          deps.tokenSecret,
        );
        updates.shareToken = nextToken;
      }

      const updated = await store.updateRoom(roomId, updates);
      if (!updated) {
        return res.status(404).json({ error: 'Deal room not found.', code: 'NOT_FOUND' });
      }

      return res.json({
        success: true,
        room: withComputedStatus(updated, nowMs),
        ...(nextToken ? { token: nextToken, sharePath: `/share/room/${nextToken}` } : {}),
      });
    } catch {
      return res.status(500).json({ error: 'Failed to update deal room.', code: 'DEAL_ROOM_UPDATE_FAILED' });
    }
  };
}

/** POST /api/deal-rooms/:roomId/revoke — immediately invalidate room access */
export function createRevokeDealRoomHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const roomId = String(req.params.roomId || '').trim();
    if (!SAFE_ID_RE.test(roomId)) {
      return res.status(400).json({ error: 'Invalid deal room ID.', code: 'INVALID_ROOM_ID' });
    }

    try {
      const existing = await store.getRoomById(roomId);
      if (!existing) {
        return res.status(404).json({ error: 'Deal room not found.', code: 'NOT_FOUND' });
      }
      if (!ctx.isSuperAdmin && existing.tenantId !== ctx.tenantId) {
        return res.status(403).json({ error: 'Access denied to this deal room.', code: 'TENANT_MISMATCH' });
      }

      const nowDate = deps.now ? deps.now() : new Date();
      const nowIso = nowDate.toISOString();
      const updated = await store.updateRoom(roomId, {
        revokedAt: existing.revokedAt ?? nowIso,
        updatedAt: nowIso,
        shareToken: null,
      });

      return res.json({
        success: true,
        room: updated ? withComputedStatus(updated, nowDate.getTime()) : null,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to revoke deal room.', code: 'DEAL_ROOM_REVOKE_FAILED' });
    }
  };
}

/** POST /api/deal-rooms/:roomId/comments — authenticated tenant team reply */
export function createTeamCommentHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    const ctx = resolveAuthorizedContext(req);
    if (!ctx.ok) {
      return res.status(ctx.status).json({ error: ctx.error, code: ctx.code });
    }

    const store = resolveStore(deps);
    if (!store) {
      return res.status(503).json({ error: 'Database not initialized.', code: 'DB_UNAVAILABLE' });
    }

    const roomId = String(req.params.roomId || '').trim();
    if (!SAFE_ID_RE.test(roomId)) {
      return res.status(400).json({ error: 'Invalid deal room ID.', code: 'INVALID_ROOM_ID' });
    }

    try {
      const room = await store.getRoomById(roomId);
      if (!room) {
        return res.status(404).json({ error: 'Deal room not found.', code: 'NOT_FOUND' });
      }
      if (!ctx.isSuperAdmin && room.tenantId !== ctx.tenantId) {
        return res.status(403).json({ error: 'Access denied to this deal room.', code: 'TENANT_MISMATCH' });
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const commentBody = sanitizeText(deps, body.body, 2000);
      if (!commentBody) {
        return res.status(400).json({ error: 'Reply message is required.', code: 'INVALID_COMMENT_BODY' });
      }

      const existingComments = await store.listComments(roomId);
      if (existingComments.length >= MAX_COMMENTS_PER_ROOM) {
        return res.status(429).json({
          error: 'Maximum comment limit reached for this deal room.',
          code: 'COMMENT_LIMIT_REACHED',
        });
      }

      const anchorTypeRaw = typeof body.anchorType === 'string' ? body.anchorType : 'room';
      const anchorType: DealRoomCommentAnchorType = VALID_ANCHOR_TYPES.has(
        anchorTypeRaw as DealRoomCommentAnchorType,
      )
        ? (anchorTypeRaw as DealRoomCommentAnchorType)
        : 'room';
      const anchorId = typeof body.anchorId === 'string' ? sanitizeText(deps, body.anchorId, 120) : null;
      const anchorLabel =
        typeof body.anchorLabel === 'string' ? sanitizeText(deps, body.anchorLabel, 120) : null;

      const authorName =
        sanitizeText(deps, body.authorName, 80) ||
        (ctx.email ? ctx.email.split('@')[0] : 'Advisory Team');
      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const comment: DealRoomComment = {
        id: `drc_${crypto.randomBytes(8).toString('hex')}`,
        roomId,
        authorName,
        authorRole: 'team',
        ...(ctx.email ? { authorEmail: ctx.email } : {}),
        body: commentBody,
        anchorType,
        anchorId,
        anchorLabel,
        createdAt: nowIso,
      };

      const saved = await store.addComment(roomId, comment);
      return res.status(201).json({
        success: true,
        comment: saved.comment,
        totalCount: saved.totalCount,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to post reply.', code: 'COMMENT_POST_FAILED' });
    }
  };
}

/**
 * Shared fail-closed token + live-room verifier for public external endpoints.
 * Rejects missing/malformed/tampered tokens with 401 and expired/revoked rooms
 * with 410, leaking zero tenant metadata.
 */
interface PublicRoomVerificationResult {
  ok: boolean;
  room?: DealRoomRecord;
  store?: DealRoomStore;
  status?: number;
  code?: string;
  error?: string;
  contactFallback?: DealRoomContactFallback;
}

async function verifyActivePublicRoom(
  deps: DealRoomsRouteDeps,
  rawToken: unknown,
): Promise<PublicRoomVerificationResult> {
  const nowMs = (deps.now ? deps.now() : new Date()).getTime();
  const verification = verifyDealRoomToken(rawToken, {
    secret: deps.tokenSecret,
    nowMs,
  });

  if (!verification.valid) {
    if (verification.reason === 'expired' && verification.payload) {
      // Check if the room explicitly opted in to an expired contact fallback
      let contactFallback: DealRoomContactFallback | undefined;
      try {
        const store = resolveStore(deps);
        const room = store ? await store.getRoomById(verification.payload.rid) : null;
        if (
          room &&
          room.tenantId === verification.payload.tid &&
          !room.revokedAt &&
          room.allowExpiredContactFallback
        ) {
          const branding = await resolveTenantBranding(deps, room.tenantId);
          contactFallback = {
            agencyName: branding.agencyName,
            ...(branding.contactEmail ? { contactEmail: branding.contactEmail } : {}),
            ...(branding.contactPhone ? { contactPhone: branding.contactPhone } : {}),
            ...(branding.websiteUrl ? { websiteUrl: branding.websiteUrl } : {}),
          };
        }
      } catch {
        contactFallback = undefined;
      }

      return {
        ok: false,
        status: 410,
        code: 'TOKEN_EXPIRED',
        error: 'This deal room link has expired.',
        ...(contactFallback ? { contactFallback } : {}),
      };
    }

    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'This deal room link is invalid or malformed.',
    };
  }

  const store = resolveStore(deps);
  if (!store) {
    return {
      ok: false,
      status: 503,
      code: 'DB_UNAVAILABLE',
      error: 'Service temporarily unavailable.',
    };
  }

  const room = await store.getRoomById(verification.payload.rid);
  if (
    !room ||
    room.tenantId !== verification.payload.tid ||
    room.tokenNonce !== verification.payload.jti
  ) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      error: 'This deal room link is invalid or no longer recognized.',
    };
  }

  if (room.revokedAt) {
    return {
      ok: false,
      status: 410,
      code: 'ROOM_REVOKED',
      error: 'Access to this deal room has been revoked.',
    };
  }

  const dbExpMs = Date.parse(room.expiresAt);
  if (!Number.isFinite(dbExpMs) || nowMs >= dbExpMs) {
    let contactFallback: DealRoomContactFallback | undefined;
    if (room.allowExpiredContactFallback) {
      try {
        const branding = await resolveTenantBranding(deps, room.tenantId);
        contactFallback = {
          agencyName: branding.agencyName,
          ...(branding.contactEmail ? { contactEmail: branding.contactEmail } : {}),
          ...(branding.contactPhone ? { contactPhone: branding.contactPhone } : {}),
          ...(branding.websiteUrl ? { websiteUrl: branding.websiteUrl } : {}),
        };
      } catch {
        contactFallback = undefined;
      }
    }
    return {
      ok: false,
      status: 410,
      code: 'TOKEN_EXPIRED',
      error: 'This deal room link has expired.',
      ...(contactFallback ? { contactFallback } : {}),
    };
  }

  return { ok: true, room, store };
}

/** GET /api/share/rooms/:token — public tokenized read with hydrated tenant branding */
export function createGetPublicDealRoomHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    setPublicNoIndexHeaders(res);

    const verified = await verifyActivePublicRoom(deps, req.params.token);
    if (!verified.ok) {
      return res.status(verified.status).json({
        error: verified.error,
        code: verified.code,
        ...(verified.contactFallback ? { contactFallback: verified.contactFallback } : {}),
      });
    }

    try {
      const { room, store } = verified;
      const [branding, comments] = await Promise.all([
        resolveTenantBranding(deps, room.tenantId),
        store.listComments(room.id),
      ]);

      const payload: PublicDealRoomPayload = {
        roomId: room.id,
        title: room.title,
        ...(room.summary ? { summary: room.summary } : {}),
        sourceType: room.sourceType,
        expiresAt: room.expiresAt,
        allowComments: room.allowComments,
        branding,
        parcels: room.parcels,
        drawings: room.drawings,
        dossiers: room.dossiers,
        camera: room.camera,
        comments: comments.map((c) => ({
          id: c.id,
          roomId: c.roomId,
          authorName: c.authorName,
          authorRole: c.authorRole,
          body: c.body,
          anchorType: c.anchorType,
          anchorId: c.anchorId ?? null,
          anchorLabel: c.anchorLabel ?? null,
          createdAt: c.createdAt,
        })),
      };

      return res.json({ success: true, room: payload });
    } catch {
      return res.status(500).json({ error: 'Unable to load deal room.', code: 'PUBLIC_ROOM_LOAD_FAILED' });
    }
  };
}

/** POST /api/share/rooms/:token/comments — scoped external client Q&A submission */
export function createClientCommentHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    setPublicNoIndexHeaders(res);

    const verified = await verifyActivePublicRoom(deps, req.params.token);
    if (!verified.ok) {
      return res.status(verified.status).json({
        error: verified.error,
        code: verified.code,
      });
    }

    const { room, store } = verified;
    if (!room.allowComments) {
      return res.status(403).json({
        error: 'Client Q&A is disabled for this deal room.',
        code: 'COMMENTS_DISABLED',
      });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const authorName = sanitizeText(deps, body.authorName, 80);
    if (!authorName || authorName.length < 2) {
      return res.status(400).json({
        error: 'Please provide your name (at least 2 characters).',
        code: 'INVALID_AUTHOR_NAME',
      });
    }

    const commentBody = sanitizeText(deps, body.body, 2000);
    if (!commentBody || commentBody.length < 2) {
      return res.status(400).json({
        error: 'Please enter a question or comment.',
        code: 'INVALID_COMMENT_BODY',
      });
    }

    let authorEmail: string | undefined;
    if (typeof body.authorEmail === 'string' && body.authorEmail.trim()) {
      const cleanedEmail = body.authorEmail.trim().toLowerCase().slice(0, 120);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
        return res.status(400).json({
          error: 'Please provide a valid email address or leave it blank.',
          code: 'INVALID_EMAIL',
        });
      }
      authorEmail = cleanedEmail;
    }

    const anchorTypeRaw = typeof body.anchorType === 'string' ? body.anchorType.trim() : 'room';
    if (!VALID_ANCHOR_TYPES.has(anchorTypeRaw as DealRoomCommentAnchorType)) {
      return res.status(400).json({ error: 'Invalid comment anchor type.', code: 'INVALID_ANCHOR' });
    }
    const anchorType = anchorTypeRaw as DealRoomCommentAnchorType;

    let anchorId: string | null = null;
    let anchorLabel: string | null = null;

    if (anchorType === 'parcel') {
      const requestedId = sanitizeText(deps, body.anchorId, 120);
      const matchedParcel = room.parcels.find((p) => p.parcelId === requestedId);
      if (!matchedParcel) {
        return res.status(400).json({
          error: 'Selected parcel is not part of this deal room.',
          code: 'ANCHOR_OUT_OF_SCOPE',
        });
      }
      anchorId = matchedParcel.parcelId;
      anchorLabel = matchedParcel.title || matchedParcel.erfNumber;
    } else if (anchorType === 'drawing') {
      const requestedId = sanitizeText(deps, body.anchorId, 120);
      const matchedDrawing = room.drawings.find((d) => d.id === requestedId);
      if (!matchedDrawing) {
        return res.status(400).json({
          error: 'Selected drawing is not part of this deal room.',
          code: 'ANCHOR_OUT_OF_SCOPE',
        });
      }
      anchorId = matchedDrawing.id;
      anchorLabel = matchedDrawing.title;
    }

    try {
      const existingComments = await store.listComments(room.id);
      if (existingComments.length >= MAX_COMMENTS_PER_ROOM) {
        return res.status(429).json({
          error: 'This deal room has reached its comment limit.',
          code: 'COMMENT_LIMIT_REACHED',
        });
      }

      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const comment: DealRoomComment = {
        id: `drc_${crypto.randomBytes(8).toString('hex')}`,
        roomId: room.id,
        authorName,
        authorRole: 'client',
        ...(authorEmail ? { authorEmail } : {}),
        body: commentBody,
        anchorType,
        anchorId,
        anchorLabel,
        createdAt: nowIso,
      };

      const saved = await store.addComment(room.id, comment);
      return res.status(201).json({
        success: true,
        comment: {
          id: saved.comment.id,
          roomId: saved.comment.roomId,
          authorName: saved.comment.authorName,
          authorRole: saved.comment.authorRole,
          body: saved.comment.body,
          anchorType: saved.comment.anchorType,
          anchorId: saved.comment.anchorId ?? null,
          anchorLabel: saved.comment.anchorLabel ?? null,
          createdAt: saved.comment.createdAt,
        },
      });
    } catch {
      return res.status(500).json({ error: 'Unable to submit comment.', code: 'COMMENT_SUBMIT_FAILED' });
    }
  };
}

/** POST /api/share/rooms/:token/telemetry — privacy-safe engagement event */
export function createRecordTelemetryHandler(deps: DealRoomsRouteDeps): RequestHandler {
  return async (req, res) => {
    setPublicNoIndexHeaders(res);

    const verified = await verifyActivePublicRoom(deps, req.params.token);
    if (!verified.ok) {
      return res.status(verified.status).json({
        error: verified.error,
        code: verified.code,
      });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = sanitizeText(deps, body.sessionId, 128);
    if (!sessionId || sessionId.length < 6) {
      return res.status(400).json({ error: 'A valid sessionId is required.', code: 'INVALID_SESSION_ID' });
    }

    const eventTypeRaw = typeof body.eventType === 'string' ? body.eventType.trim() : '';
    if (!VALID_TELEMETRY_EVENTS.has(eventTypeRaw as DealRoomTelemetryEventType)) {
      return res.status(400).json({ error: 'Unsupported engagement event type.', code: 'INVALID_EVENT_TYPE' });
    }

    const target = typeof body.target === 'string' ? sanitizeText(deps, body.target, 80) : undefined;
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

    try {
      await verified.store.recordTelemetry(verified.room.id, {
        sessionId,
        eventType: eventTypeRaw as DealRoomTelemetryEventType,
        ...(target ? { target } : {}),
        timestamp: nowIso,
      });
      return res.status(202).json({ success: true });
    } catch {
      return res.status(500).json({ error: 'Unable to record activity.', code: 'TELEMETRY_FAILED' });
    }
  };
}
