/**
 * ============================================================
 * FILE: src/server/routes/verifiedLocationsRoutes.ts
 * PURPOSE:
 *   Server-side Express handlers for tenant-scoped OSINT verified location
 *   overrides:
 *   - GET  /api/osint/verified-locations — list overrides for the caller's tenant
 *   - POST /api/osint/verified-locations — validate and upsert an override keyed
 *     by `${tenantId}_${layerId}_${featureId}` and atomically mark matching
 *     same-tenant `imported_geojson/{layerId}/features/{featureId}` records as
 *     `pending_review`.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Derive `tenantId` and actor UID strictly from verified Firebase Auth claims
 *   - Validate layerId, featureId, WGS84 coordinates (excluding Null Island),
 *     and analyst reason with Zod
 *   - Isolate all reads and writes to the caller's verified tenant
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts behind rate limiting and
 *   `requireAuth()`. Uses Firebase Admin SDK so direct client writes to
 *   `verified_locations` remain blocked in firestore.rules.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { isValidTenantSegment, resolveTenantAccess } from '../tenantAuthorization.ts';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards.ts';

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]+$/;
const DEFAULT_LIST_LIMIT = 2000;

function isSafeDocSegment(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 128 &&
    SAFE_SEGMENT_RE.test(value) &&
    !value.includes('..')
  );
}

const lngLatTupleSchema = z
  .tuple([z.number().finite(), z.number().finite()])
  .refine(([lng, lat]) => isWithinWgs84Bounds(lng, lat), {
    message: 'Coordinates must be within valid WGS84 bounds (lng [-180,180], lat [-90,90]).',
  })
  .refine(([lng, lat]) => !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT), {
    message: 'Coordinates must not be Null Island [0, 0].',
  });

export const upsertVerifiedLocationSchema = z.object({
  layerId: z
    .string()
    .trim()
    .min(1, 'layerId is required.')
    .max(128, 'layerId is too long.')
    .refine(isSafeDocSegment, 'layerId contains invalid characters.'),
  featureId: z
    .string()
    .trim()
    .min(1, 'featureId is required.')
    .max(128, 'featureId is too long.')
    .refine(isSafeDocSegment, 'featureId contains invalid characters.'),
  erfNumber: z.string().trim().max(64).optional(),
  originalCoords: lngLatTupleSchema,
  newCoords: lngLatTupleSchema,
  reason: z
    .string()
    .trim()
    .min(1, 'Verification reason is required.')
    .max(1000, 'Verification reason must be 1000 characters or fewer.'),
  tenantId: z.string().trim().optional(),
});

export interface VerifiedLocationRecord {
  id: string;
  tenantId: string;
  layerId: string;
  featureId: string;
  erfNumber?: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  verifiedAt: string;
  updatedAt: string;
}

export interface VerifiedLocationsRouteDependencies {
  getDb: () => ReturnType<typeof Object> | null;
  getAdminApp: () => unknown;
  now?: () => Date;
}

function resolveTenantForVerifiedLocations(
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
      res.status(403).json({ error: 'Cross-tenant verified location access is not permitted.' });
      return null;
    }
    res.status(403).json({ error: 'A verified tenant identity is required.' });
    return null;
  }

  return { tenantId: resolution.tenantId, uid, identity };
}

function normalizeDocToRecord(docId: string, data: Record<string, unknown>): VerifiedLocationRecord {
  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
    layerId: typeof data.layerId === 'string' ? data.layerId : '',
    featureId: typeof data.featureId === 'string' ? data.featureId : '',
    ...(typeof data.erfNumber === 'string' && data.erfNumber ? { erfNumber: data.erfNumber } : {}),
    originalCoords: Array.isArray(data.originalCoords)
      ? (data.originalCoords as [number, number])
      : [0, 0],
    newCoords: Array.isArray(data.newCoords)
      ? (data.newCoords as [number, number])
      : [0, 0],
    reason: typeof data.reason === 'string' ? data.reason : '',
    verifiedBy: typeof data.verifiedBy === 'string' ? data.verifiedBy : '',
    verifiedAt: typeof data.verifiedAt === 'string' ? data.verifiedAt : '',
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
  };
}

/** GET /api/osint/verified-locations — list verified location overrides for the caller's tenant. */
export function createListVerifiedLocationsHandler(
  deps: VerifiedLocationsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const authz = resolveTenantForVerifiedLocations(req, res, req.query?.tenantId);
    if (!authz) return;

    const rawLayerId = typeof req.query?.layerId === 'string' ? req.query.layerId.trim() : '';
    if (rawLayerId && !isSafeDocSegment(rawLayerId)) {
      return res.status(400).json({ error: 'Invalid layerId query parameter.' });
    }

    try {
      let queryRef = db.collection('verified_locations').where('tenantId', '==', authz.tenantId);
      if (rawLayerId) {
        queryRef = queryRef.where('layerId', '==', rawLayerId);
      }
      if (typeof queryRef.limit === 'function') {
        queryRef = queryRef.limit(DEFAULT_LIST_LIMIT);
      }

      const snap = await queryRef.get();
      const locations: VerifiedLocationRecord[] = [];
      for (const docSnap of snap.docs || []) {
        const data = (docSnap.data?.() ?? {}) as Record<string, unknown>;
        locations.push(normalizeDocToRecord(docSnap.id, data));
      }

      return res.json({ locations });
    } catch (err: unknown) {
      console.error('[API] Listing verified locations failed:', err);
      return sendSafeError(res, err, { message: 'Failed to load verified locations.' });
    }
  };
}

/** POST /api/osint/verified-locations — validate and upsert a tenant-scoped verified location override. */
export function createUpsertVerifiedLocationHandler(
  deps: VerifiedLocationsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const parsed = upsertVerifiedLocationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        error: firstIssue?.message || 'Invalid verified location payload.',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const input = parsed.data;
    const authz = resolveTenantForVerifiedLocations(req, res, input.tenantId);
    if (!authz) return;

    try {
      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const docId = `${authz.tenantId}_${input.layerId}_${input.featureId}`;
      const originalCoords: [number, number] = [
        Number(input.originalCoords[0]),
        Number(input.originalCoords[1]),
      ];
      const newCoords: [number, number] = [
        Number(input.newCoords[0]),
        Number(input.newCoords[1]),
      ];

      const record: VerifiedLocationRecord = {
        id: docId,
        tenantId: authz.tenantId,
        layerId: input.layerId,
        featureId: input.featureId,
        ...(input.erfNumber ? { erfNumber: input.erfNumber } : {}),
        originalCoords,
        newCoords,
        reason: input.reason,
        verifiedBy: authz.uid,
        verifiedAt: nowIso,
        updatedAt: nowIso,
      };

      const verifiedRef = db.collection('verified_locations').doc(docId);

      // Check whether the originating layer belongs to the same tenant in `imported_geojson`.
      let importedFeatureRef: { update: (patch: Record<string, unknown>) => Promise<unknown> } | null = null;
      const layerRef = db.collection('imported_geojson').doc(input.layerId);
      const layerSnap = await layerRef.get();
      if (layerSnap?.exists) {
        const layerData = (layerSnap.data?.() ?? {}) as Record<string, unknown>;
        if (layerData.tenantId === authz.tenantId) {
          const candidateFeatureRef = layerRef.collection('features').doc(input.featureId);
          const featureSnap = await candidateFeatureRef.get();
          if (featureSnap?.exists) {
            const featureData = (featureSnap.data?.() ?? {}) as Record<string, unknown>;
            if (!featureData.tenantId || featureData.tenantId === authz.tenantId) {
              importedFeatureRef = candidateFeatureRef;
            }
          }
        }
      }

      if (importedFeatureRef && typeof db.batch === 'function') {
        const batch = db.batch();
        batch.set(verifiedRef, record, { merge: true });
        batch.update(importedFeatureRef, {
          'properties.verification_status': 'pending_review',
          updatedAt: nowIso,
        });
        await batch.commit();
      } else {
        await verifiedRef.set(record, { merge: true });
        if (importedFeatureRef) {
          await importedFeatureRef.update({
            'properties.verification_status': 'pending_review',
            updatedAt: nowIso,
          });
        }
      }

      return res.status(200).json({
        success: true,
        location: record,
        importedFeatureUpdated: Boolean(importedFeatureRef),
      });
    } catch (err: unknown) {
      console.error('[API] Upserting verified location failed:', err);
      return sendSafeError(res, err, { message: 'Failed to save verified location.' });
    }
  };
}
