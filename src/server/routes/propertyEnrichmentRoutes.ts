/**
 * ============================================================
 * FILE: src/server/routes/propertyEnrichmentRoutes.ts
 * PURPOSE:
 *   Tenant-isolated handler factory and access helpers for property context
 *   enrichment (`POST /api/property/context/enrich` and shared validation /
 *   ownership helpers used by `GET /api/property/enrichment/:propertyId`).
 *
 * RESPONSIBILITIES:
 *   - Require verified tenant context (`identity.tenantId`) for non-super-admin
 *     callers (HTTP 403 `NO_TENANT_CONTEXT`).
 *   - Validate caller-supplied `propertyId` values against empty strings and
 *     Firestore path traversal characters (`/`, `\`, `..`).
 *   - Scope coordinate fallback cache keys to the caller's tenant when
 *     `propertyId` is omitted so caches never collide across tenants.
 *   - Enforce tenant ownership before returning cached data or overwriting an
 *     existing `propertyEnrichment` document (fail closed on untagged docs for
 *     non-super-admin callers).
 *   - Preserve or stamp `tenantId` on every write to `propertyEnrichment`.
 *
 * ARCHITECTURE ROLE:
 *   Backend route module consumed by `server.ts`. Route registration and
 *   `requireAuth()` stay inline in `server.ts` so middleware order and static
 *   auth-parity contracts remain intact.
 *
 * KEY ELEMENTS:
 *   - validatePropertyEnrichmentId
 *   - evaluateEnrichmentTenantAccess
 *   - createEnrichPropertyContextHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler type)
 *   - ../authGuard.ts (AuthedRequest type)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated Express request with optional `propertyId`,
 *   `lat`, `lng` in JSON body.
 *   Output: Cached or refreshed enrichment JSON payload with `tenantId`, or
 *   400/403/500 structured JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to close cross-tenant IDOR on
 *     `POST /api/property/context/enrich` and tighten untagged-doc handling on
 *     `GET /api/property/enrichment/:propertyId`.
 *
 * AI AGENT NOTES:
 *   - Never swallow Firestore `get()` errors before overwriting an enrichment
 *     document — failing closed prevents transient read errors from bypassing
 *     tenant ownership checks.
 *   - Keep `requireAuth()` at the registration site in `server.ts`.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface PropertyEnrichmentRouteDependencies {
  getDb: () => any;
}

export interface PropertyIdValidationResult {
  ok: boolean;
  value?: string;
  error?: string;
}

export interface EnrichmentTenantAccessDecision {
  allowed: boolean;
  existingTenantId?: string | null;
  status?: 403;
  error?: string;
  code?: 'TENANT_MISMATCH';
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Validates that a caller-supplied propertyId is a non-empty string with no
 * Firestore document path traversal segments (`/`, `\`, `..`, or `.`).
 */
export function validatePropertyEnrichmentId(raw: unknown): PropertyIdValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Invalid propertyId: must be a non-empty string' };
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed === '.' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..')
  ) {
    return {
      ok: false,
      error: 'Invalid propertyId: must be a non-empty identifier without path separators or ".."',
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Evaluates whether the caller is allowed to read or overwrite an existing
 * `propertyEnrichment` document. Fails closed for non-super-admin callers when
 * `docData.tenantId` is missing or does not match `caller.tenantId`.
 */
export function evaluateEnrichmentTenantAccess(
  docData: Record<string, unknown> | undefined | null,
  caller: { tenantId: string | null; isSuperAdmin: boolean },
): EnrichmentTenantAccessDecision {
  const rawTenant = docData?.tenantId;
  const existingTenantId =
    typeof rawTenant === 'string' && rawTenant.trim().length > 0 ? rawTenant.trim() : null;

  if (!caller.isSuperAdmin && (!existingTenantId || existingTenantId !== caller.tenantId)) {
    return {
      allowed: false,
      status: 403,
      error: 'Forbidden: Tenant mismatch for property enrichment record',
      code: 'TENANT_MISMATCH',
    };
  }

  return { allowed: true, existingTenantId };
}

function parseFiniteCoordinate(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * POST /api/property/context/enrich
 * Enforces tenant isolation on both cached reads and document writes.
 */
export function createEnrichPropertyContextHandler(
  deps: PropertyEnrichmentRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) return void sendSafeError(res, new Error('Firebase not initialized'), { body: { error: 'Firebase not initialized' } });

    const { identity } = (req as AuthedRequest).auth;
    const callerTenant =
      typeof identity.tenantId === 'string' && identity.tenantId.trim().length > 0
        ? identity.tenantId.trim()
        : null;
    const isSuper = Boolean(identity.isSuperAdmin);

    if (!callerTenant && !isSuper) {
      return res.status(403).json({
        error: 'Forbidden: No tenant context for caller',
        code: 'NO_TENANT_CONTEXT',
      });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const { propertyId, lat, lng } = body;

    let normalizedPropertyId: string | undefined;
    let docId: string;

    if (propertyId !== undefined && propertyId !== null) {
      const validation = validatePropertyEnrichmentId(propertyId);
      if (!validation.ok || !validation.value) {
        return res.status(400).json({ error: validation.error, code: 'INVALID_PROPERTY_ID' });
      }
      normalizedPropertyId = validation.value;
      docId = normalizedPropertyId;
    } else {
      const parsedLat = parseFiniteCoordinate(lat);
      const parsedLng = parseFiniteCoordinate(lng);
      if (parsedLat === null || parsedLng === null) {
        return res.status(400).json({
          error: 'Valid lat and lng coordinates are required when propertyId is omitted',
          code: 'INVALID_COORDINATES',
        });
      }
      const tenantScope = callerTenant || 'super_admin';
      docId = `${tenantScope}_${parsedLat}_${parsedLng}`;
    }

    try {
      const enrichmentRef = db.collection('propertyEnrichment').doc(docId);
      let existingTenantId: string | null = null;

      const snap = await enrichmentRef.get();
      if (snap.exists) {
        const data = snap.data() as Record<string, unknown> | undefined;
        const access = evaluateEnrichmentTenantAccess(data, {
          tenantId: callerTenant,
          isSuperAdmin: isSuper,
        });
        if (!access.allowed) {
          return res.status(access.status ?? 403).json({ error: access.error, code: access.code });
        }
        existingTenantId = access.existingTenantId ?? null;

        if (
          data &&
          typeof data.timestamp === 'number' &&
          data.timestamp > Date.now() - CACHE_TTL_MS
        ) {
          return res.json(data);
        }
      }

      const resolvedTenantId = existingTenantId || callerTenant;

      // Perform multiple lookups
      // 1. Nearby POIs (using internal API logic or direct fetch)
      // 2. Elevation
      // 3. Solar potential (optional check)

      const enrichmentData: Record<string, unknown> = {
        ...(normalizedPropertyId !== undefined ? { propertyId: normalizedPropertyId } : {}),
        ...(lat !== undefined ? { lat } : {}),
        ...(lng !== undefined ? { lng } : {}),
        ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
        timestamp: Date.now(),
        // Mocking for now, in real app would trigger parallel fetches
        nearbyPoiCount: 0,
        accessibilityScore: 85,
      };

      try {
        await enrichmentRef.set(enrichmentData);
      } catch (cacheErr) {
        console.warn('[CACHE] Firestore write failed for propertyEnrichment:', cacheErr);
      }

      return res.json(enrichmentData);
    } catch (err: any) {
      return sendSafeError(res, err);
    }
  };
}
