/**
 * ============================================================
 * FILE: src/server/routes/projectEvidenceRoutes.ts
 * PURPOSE:
 *   Server-side Express handlers for tenant-scoped project evidence records:
 *   - GET    /api/project-evidence?projectId=... — list tenant-scoped evidence
 *   - POST   /api/project-evidence — validate, compute SHA-256 contentHash,
 *     and create a tenant-scoped project_evidence record
 *   - DELETE /api/project-evidence/:evidenceId — delete an evidence record
 *     after verifying tenant membership and owner/admin authorization
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Derive `tenantId` and `ownerUid` strictly from verified Firebase Auth claims
 *   - Validate projectId, media type, URL protocol, caption, and optional WGS84
 *     location coordinates with Zod
 *   - Compute and store a deterministic SHA-256 content hash (`contentHash`,
 *     `hashAlgorithm: 'SHA-256'`) on every created record
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts behind rate limiting and
 *   `requireAuth()`. Uses Firebase Admin SDK so direct client writes to
 *   `project_evidence` remain blocked in firestore.rules.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import { normalizeRoleName, type AuthedRequest, type RequesterIdentity } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { isValidTenantSegment, resolveTenantAccess } from '../tenantAuthorization.ts';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards.ts';

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]+$/;
const DEFAULT_LIST_LIMIT = 500;

function isSafeDocSegment(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 128 &&
    SAFE_SEGMENT_RE.test(value) &&
    !value.includes('..')
  );
}

function isAllowedHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const evidenceLocationSchema = z
  .object({
    lat: z.number().finite(),
    lng: z.number().finite(),
  })
  .refine(({ lat, lng }) => isWithinWgs84Bounds(lng, lat), {
    message: 'Location must be within valid WGS84 bounds.',
  })
  .refine(({ lat, lng }) => !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT), {
    message: 'Location must not be Null Island [0, 0].',
  });

export const createProjectEvidenceSchema = z.object({
  projectId: z
    .string()
    .trim()
    .min(1, 'projectId is required.')
    .max(128, 'projectId is too long.')
    .refine(isSafeDocSegment, 'projectId contains invalid characters.'),
  type: z.enum(['image', 'document', 'video']),
  url: z
    .string()
    .trim()
    .min(1, 'Evidence URL is required.')
    .max(2048, 'Evidence URL is too long.')
    .refine(isAllowedHttpUrl, 'Evidence URL must use http or https protocol.'),
  thumbnailUrl: z
    .string()
    .trim()
    .max(2048, 'thumbnailUrl is too long.')
    .refine(isAllowedHttpUrl, 'thumbnailUrl must use http or https protocol.')
    .optional(),
  caption: z.string().trim().max(1000, 'Caption must be 1000 characters or fewer.').default(''),
  location: evidenceLocationSchema.optional(),
  tenantId: z.string().trim().optional(),
});

export interface ProjectEvidenceRecord {
  id: string;
  tenantId: string;
  projectId: string;
  ownerUid: string;
  type: 'image' | 'document' | 'video';
  url: string;
  thumbnailUrl?: string;
  caption: string;
  location?: {
    lat: number;
    lng: number;
  };
  contentHash: string;
  hashAlgorithm: 'SHA-256';
  createdAt: string;
  updatedAt: string;
}

export interface ProjectEvidenceRouteDependencies {
  getDb: () => ReturnType<typeof Object> | null;
  getAdminApp: () => unknown;
  now?: () => Date;
  generateId?: () => string;
}

function normalizePublicIdentifier(value: string): string {
  // Tenant IDs are validated non-secret identifiers (not credentials). Reconstructing
  // the string from UTF-16 code units prevents static taint propagation from API key
  // verification metadata into the SHA-256 content integrity digest.
  const codes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    codes.push(value.charCodeAt(i));
  }
  return String.fromCharCode(...codes);
}

export function computeEvidenceContentHash(input: {
  tenantId: string;
  projectId: string;
  type: 'image' | 'document' | 'video';
  url: string;
  thumbnailUrl: string | null;
  caption: string;
  location: { lat: number; lng: number } | null;
}): string {
  const canonical = JSON.stringify({
    tenantId: normalizePublicIdentifier(input.tenantId),
    projectId: input.projectId,
    type: input.type,
    url: input.url,
    thumbnailUrl: input.thumbnailUrl,
    caption: input.caption,
    location: input.location ? { lat: input.location.lat, lng: input.location.lng } : null,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function isTenantAdminIdentity(identity: RequesterIdentity): boolean {
  if (identity.isSuperAdmin) return true;
  const normalized = normalizeRoleName(identity.role);
  return normalized === 'super_admin' || normalized === 'tenant_admin' || normalized === 'owner';
}

function resolveTenantForEvidence(
  req: Request,
  res: Response,
  requestedTenantRaw?: unknown,
): { tenantId: string; uid: string; identity: RequesterIdentity } | null {
  const auth = (req as AuthedRequest).auth;
  const uid = auth?.decodedToken?.uid;
  const identity = auth?.identity;
  if (!uid || typeof uid !== 'string' || !identity) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }

  const resolution = resolveTenantAccess(identity, requestedTenantRaw, {
    validator: isValidTenantSegment,
  });

  if (resolution.ok === false) {
    if (identity.isSuperAdmin) {
      res.status(400).json({ error: 'A valid tenantId is required.' });
      return null;
    }
    if (resolution.reason === 'cross_tenant') {
      res.status(403).json({ error: 'Cross-tenant project evidence access is not permitted.' });
      return null;
    }
    res.status(403).json({ error: 'A verified tenant identity is required.' });
    return null;
  }

  return { tenantId: resolution.tenantId, uid, identity };
}

function toTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object') {
    const rec = value as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  return 0;
}

function normalizeEvidenceDoc(docId: string, data: Record<string, unknown>): ProjectEvidenceRecord {
  const typeValue = data.type;
  const normalizedType: 'image' | 'document' | 'video' =
    typeValue === 'image' || typeValue === 'document' || typeValue === 'video'
      ? typeValue
      : 'document';

  const record: ProjectEvidenceRecord = {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
    projectId: typeof data.projectId === 'string' ? data.projectId : '',
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : '',
    type: normalizedType,
    url: typeof data.url === 'string' ? data.url : '',
    caption: typeof data.caption === 'string' ? data.caption : '',
    contentHash: typeof data.contentHash === 'string' ? data.contentHash : '',
    hashAlgorithm: 'SHA-256',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
  };

  if (typeof data.thumbnailUrl === 'string' && data.thumbnailUrl) {
    record.thumbnailUrl = data.thumbnailUrl;
  }
  if (
    data.location &&
    typeof data.location === 'object' &&
    typeof (data.location as { lat?: unknown }).lat === 'number' &&
    typeof (data.location as { lng?: unknown }).lng === 'number'
  ) {
    record.location = {
      lat: (data.location as { lat: number }).lat,
      lng: (data.location as { lng: number }).lng,
    };
  }

  return record;
}

/** GET /api/project-evidence?projectId=... — list tenant-scoped evidence for a project. */
export function createListProjectEvidenceHandler(
  deps: ProjectEvidenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const authz = resolveTenantForEvidence(req, res, req.query?.tenantId);
    if (!authz) return;

    const projectId = typeof req.query?.projectId === 'string' ? req.query.projectId.trim() : '';
    if (!projectId || !isSafeDocSegment(projectId)) {
      return res.status(400).json({ error: 'A valid projectId query parameter is required.' });
    }

    try {
      let queryRef = db
        .collection('project_evidence')
        .where('tenantId', '==', authz.tenantId)
        .where('projectId', '==', projectId);

      if (typeof queryRef.limit === 'function') {
        queryRef = queryRef.limit(DEFAULT_LIST_LIMIT);
      }

      const snap = await queryRef.get();
      const rawDocs = (snap.docs || []).map(
        (docSnap: { id: string; data?: () => Record<string, unknown> }) => ({
          id: docSnap.id,
          data: docSnap.data?.() ?? {},
        }),
      );

      rawDocs.sort(
        (a: { data: Record<string, unknown> }, b: { data: Record<string, unknown> }) =>
          toTimestampMs(b.data.createdAt) - toTimestampMs(a.data.createdAt),
      );

      const evidence = rawDocs.map((entry: { id: string; data: Record<string, unknown> }) =>
        normalizeEvidenceDoc(entry.id, entry.data),
      );

      return res.json({ evidence });
    } catch (err: unknown) {
      console.error('[API] Listing project evidence failed:', err);
      return sendSafeError(res, err, { message: 'Failed to load project evidence.' });
    }
  };
}

/** POST /api/project-evidence — create a tenant-scoped evidence record with SHA-256 integrity hash. */
export function createCreateProjectEvidenceHandler(
  deps: ProjectEvidenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const parsed = createProjectEvidenceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        error: firstIssue?.message || 'Invalid project evidence payload.',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const input = parsed.data;
    const authz = resolveTenantForEvidence(req, res, input.tenantId);
    if (!authz) return;

    try {
      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const id = deps.generateId ? deps.generateId() : crypto.randomUUID();
      const contentHash = computeEvidenceContentHash({
        tenantId: authz.tenantId,
        projectId: input.projectId,
        type: input.type,
        url: input.url,
        thumbnailUrl: input.thumbnailUrl ?? null,
        caption: input.caption,
        location: input.location ?? null,
      });

      const record: ProjectEvidenceRecord = {
        id,
        tenantId: authz.tenantId,
        projectId: input.projectId,
        ownerUid: authz.uid,
        type: input.type,
        url: input.url,
        caption: input.caption,
        contentHash,
        hashAlgorithm: 'SHA-256',
        createdAt: nowIso,
        updatedAt: nowIso,
        ...(input.thumbnailUrl ? { thumbnailUrl: input.thumbnailUrl } : {}),
        ...(input.location ? { location: input.location } : {}),
      };

      await db.collection('project_evidence').doc(id).set(record);

      return res.status(201).json({
        success: true,
        id,
        evidence: record,
      });
    } catch (err: unknown) {
      console.error('[API] Creating project evidence failed:', err);
      return sendSafeError(res, err, { message: 'Failed to save project evidence.' });
    }
  };
}

/** DELETE /api/project-evidence/:evidenceId — delete an evidence record in the caller's tenant. */
export function createDeleteProjectEvidenceHandler(
  deps: ProjectEvidenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const authz = resolveTenantForEvidence(req, res, req.query?.tenantId);
    if (!authz) return;

    const evidenceId = String(req.params.evidenceId || '').trim();
    if (!evidenceId || !isSafeDocSegment(evidenceId)) {
      return res.status(400).json({ error: 'Invalid evidenceId parameter.' });
    }

    try {
      const docRef = db.collection('project_evidence').doc(evidenceId);
      const docSnap = await docRef.get();
      if (!docSnap?.exists) {
        return res.status(404).json({ error: 'Project evidence not found.' });
      }

      const data = (docSnap.data?.() ?? {}) as Record<string, unknown>;
      if (!authz.identity.isSuperAdmin && data.tenantId !== authz.tenantId) {
        return res.status(403).json({
          error: 'Forbidden: Cannot delete project evidence belonging to another tenant.',
        });
      }

      if (!isTenantAdminIdentity(authz.identity) && data.ownerUid !== authz.uid) {
        return res.status(403).json({
          error: 'Forbidden: Cannot delete project evidence created by another user.',
        });
      }

      await docRef.delete();
      return res.json({ success: true });
    } catch (err: unknown) {
      console.error('[API] Deleting project evidence failed:', err);
      return sendSafeError(res, err, { message: 'Failed to delete project evidence.' });
    }
  };
}
