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
 *   - hasVerifiedEnrichmentProvenance
 *   - createEnrichPropertyContextHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler type)
 *   - ../authGuard.ts (AuthedRequest type)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../utils/coordinateGuards (EPSG:4326 + Null-Island validation)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated Express request with optional `propertyId`,
 *   `lat`, `lng` in JSON body.
 *   Output: Verified cached or provider-enriched JSON payload with `tenantId`
 *   and `provenance`, or 400/403/500/501 structured JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to close cross-tenant IDOR on
 *     `POST /api/property/context/enrich` and tighten untagged-doc handling on
 *     `GET /api/property/enrichment/:propertyId`.
 *   - 2026-12-29: Enforce EPSG:4326 range and Null-Island [0, 0] validation
 *     before Firestore access; remove hardcoded mock metric writes and return
 *     HTTP 501 ENRICHMENT_NOT_CONFIGURED when no live provider is injected;
 *     require verified provider provenance before serving cached documents.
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
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat,
} from '../../utils/coordinateGuards';

export interface PropertyEnrichmentProviderInput {
  propertyId?: string;
  lat?: number;
  lng?: number;
  tenantId: string | null;
}

export interface PropertyEnrichmentProviderResult {
  provider?: string;
  [key: string]: unknown;
}

export interface PropertyEnrichmentProvider {
  name: string;
  enrich(input: PropertyEnrichmentProviderInput): Promise<PropertyEnrichmentProviderResult>;
}

export interface PropertyEnrichmentRouteDependencies {
  getDb: () => any;
  enrichmentProvider?: PropertyEnrichmentProvider | null;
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
const UNVERIFIED_PROVIDER_NAMES = new Set(['mock', 'stub', 'placeholder', 'fake', 'unverified', 'none']);

/**
 * Returns true only when a `propertyEnrichment` document carries verified
 * provider provenance (rejecting legacy mock documents and unverified stubs).
 */
export function hasVerifiedEnrichmentProvenance(
  docData: Record<string, unknown> | undefined | null,
): boolean {
  if (!docData || typeof docData !== 'object') return false;
  const provenance = docData.provenance as Record<string, unknown> | undefined;
  if (!provenance || typeof provenance !== 'object') return false;
  if (provenance.verified !== true) return false;
  if (typeof provenance.provider !== 'string') return false;
  const normalizedProvider = provenance.provider.trim().toLowerCase();
  if (normalizedProvider.length === 0 || UNVERIFIED_PROVIDER_NAMES.has(normalizedProvider)) {
    return false;
  }
  return true;
}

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
    if (!db) return res.status(500).json({ error: 'Firebase not initialized' });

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
    let parsedLat: number | null = null;
    let parsedLng: number | null = null;
    let docId: string;

    const hasCoordinates =
      (lat !== undefined && lat !== null) || (lng !== undefined && lng !== null);

    if (propertyId !== undefined && propertyId !== null) {
      const validation = validatePropertyEnrichmentId(propertyId);
      if (!validation.ok || !validation.value) {
        return res.status(400).json({ error: validation.error, code: 'INVALID_PROPERTY_ID' });
      }
      if (hasCoordinates) {
        parsedLat = parseFiniteCoordinate(lat);
        parsedLng = parseFiniteCoordinate(lng);
        if (
          parsedLat === null ||
          parsedLng === null ||
          !isValidLngLat(parsedLng, parsedLat, NULL_ISLAND_EPSILON_EXACT)
        ) {
          return res.status(400).json({
            error: 'Invalid coordinates: lat must be in [-90, 90], lng in [-180, 180], and Null Island [0, 0] is rejected',
            code: 'INVALID_COORDINATES',
          });
        }
      }
      normalizedPropertyId = validation.value;
      docId = normalizedPropertyId;
    } else {
      parsedLat = parseFiniteCoordinate(lat);
      parsedLng = parseFiniteCoordinate(lng);
      if (
        parsedLat === null ||
        parsedLng === null ||
        !isValidLngLat(parsedLng, parsedLat, NULL_ISLAND_EPSILON_EXACT)
      ) {
        return res.status(400).json({
          error: 'Valid EPSG:4326 lat/lng coordinates (excluding Null Island [0, 0]) are required when propertyId is omitted',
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
          data.timestamp > Date.now() - CACHE_TTL_MS &&
          hasVerifiedEnrichmentProvenance(data)
        ) {
          return res.json(data);
        }
      }

      const provider = deps.enrichmentProvider;
      if (!provider) {
        return res.status(501).json({
          error: 'Property context enrichment provider is not configured',
          code: 'ENRICHMENT_NOT_CONFIGURED',
        });
      }

      const resolvedTenantId = existingTenantId || callerTenant;
      const providerPayload = await provider.enrich({
        ...(normalizedPropertyId !== undefined ? { propertyId: normalizedPropertyId } : {}),
        ...(parsedLat !== null ? { lat: parsedLat } : {}),
        ...(parsedLng !== null ? { lng: parsedLng } : {}),
        tenantId: resolvedTenantId,
      });

      const providerName =
        (typeof providerPayload?.provider === 'string' && providerPayload.provider.trim()) ||
        provider.name.trim();

      const enrichmentData: Record<string, unknown> = {
        ...providerPayload,
        ...(normalizedPropertyId !== undefined ? { propertyId: normalizedPropertyId } : {}),
        ...(parsedLat !== null ? { lat: parsedLat } : {}),
        ...(parsedLng !== null ? { lng: parsedLng } : {}),
        ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
        timestamp: Date.now(),
        provenance: {
          provider: providerName,
          verified: true,
          fetchedAt: new Date().toISOString(),
        },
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
