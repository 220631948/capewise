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
 *   - 2026-12-29: Enforced EPSG:4326 + Null-Island coordinate validation,
 *     replaced hardcoded mock scores with live nearby places + accessibility
 *     scorecard lookups, added schemaVersion/provenance metadata, prevented
 *     caching unavailable/partial responses, and treated legacy unverified
 *     documents as stale on POST and GET.
 *   - 2026-12-21: Created to close cross-tenant IDOR on
 *     `POST /api/property/context/enrich` and tighten untagged-doc handling on
 *     `GET /api/property/enrichment/:propertyId`.
 *
 * AI AGENT NOTES:
 *   - Never swallow Firestore `get()` errors before overwriting an enrichment
 *     document — failing closed prevents transient read errors from bypassing
 *     tenant ownership checks.
 *   - Never cache failed or partial fallback scores in Firestore for 7 days.
 *   - Keep `requireAuth()` at the registration site in `server.ts`.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards.ts';
import {
  searchNearbyPlacesForEnrichment,
  type NearbyPlacesEnrichmentOptions,
  type NearbyPlacesEnrichmentResult,
} from './placesRoutes.ts';
import { AccessibilityScorecardService } from '../../services/urban/AccessibilityScorecardService.ts';
import type {
  AccessibilityAmenity,
  AccessibilityScorecard,
} from '../../types/accessibilityScorecard.ts';
import type { PlaceRecord } from '../../types/neighborhood.ts';

export const ENRICHMENT_SCHEMA_VERSION = 2;

export interface EnrichmentProviderProvenance {
  status: 'available' | 'unavailable' | 'timeout';
  provider: string;
  cached?: boolean;
  networkVersion?: string;
  evidenceTier?: string;
  reason?: string;
}

export interface EnrichmentProvenance {
  schemaVersion: number;
  source: 'live' | 'partial' | 'unavailable';
  computedAt: string;
  places: EnrichmentProviderProvenance;
  accessibility: EnrichmentProviderProvenance;
}

export interface PropertyEnrichmentRouteDependencies {
  getDb: () => any;
  lookupNearbyPlaces?: (
    options: NearbyPlacesEnrichmentOptions,
  ) => Promise<NearbyPlacesEnrichmentResult>;
  accessibilityService?: Pick<AccessibilityScorecardService, 'computeScorecard'>;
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

/**
 * Returns true only when a Firestore `propertyEnrichment` document carries
 * current schemaVersion and verified live provider provenance metadata.
 * Legacy documents written with hardcoded mock scores return false.
 */
export function hasVerifiedEnrichmentProvenance(
  docData: Record<string, unknown> | undefined | null,
): boolean {
  if (!docData) return false;
  if (typeof docData.schemaVersion !== 'number' || docData.schemaVersion < ENRICHMENT_SCHEMA_VERSION) {
    return false;
  }
  const provenance = docData.provenance as Record<string, unknown> | undefined;
  if (!provenance || typeof provenance !== 'object') return false;
  if (provenance.source !== 'live') return false;

  const places = provenance.places as Record<string, unknown> | undefined;
  const accessibility = provenance.accessibility as Record<string, unknown> | undefined;
  if (
    !places ||
    places.status !== 'available' ||
    typeof places.provider !== 'string' ||
    places.provider.trim().length === 0
  ) {
    return false;
  }
  if (
    !accessibility ||
    accessibility.status !== 'available' ||
    typeof accessibility.provider !== 'string' ||
    accessibility.provider.trim().length === 0
  ) {
    return false;
  }
  return true;
}

/**
 * True when an enrichment document is within CACHE_TTL_MS AND has verified live
 * provenance metadata. Expired or legacy unverified docs return false so POST
 * refreshes them and GET flags them as stale.
 */
export function isEnrichmentRecordFreshAndVerified(
  docData: Record<string, unknown> | undefined | null,
  now: number = Date.now(),
): boolean {
  if (!docData) return false;
  if (typeof docData.timestamp !== 'number' || docData.timestamp <= now - CACHE_TTL_MS) {
    return false;
  }
  return hasVerifiedEnrichmentProvenance(docData);
}

/**
 * Formats a `GET /api/property/enrichment/:propertyId` response so legacy docs
 * lacking real provenance metadata or expired docs are explicitly flagged stale.
 */
export function formatEnrichmentReadResponse(
  docData: Record<string, unknown>,
  now: number = Date.now(),
): Record<string, unknown> {
  if (isEnrichmentRecordFreshAndVerified(docData, now)) {
    return {
      ...docData,
      stale: false,
    };
  }
  const staleReason = !hasVerifiedEnrichmentProvenance(docData)
    ? 'LEGACY_UNVERIFIED_PROVENANCE'
    : 'CACHE_EXPIRED';
  return {
    ...docData,
    stale: true,
    staleReason,
  };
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

function parseValidatedCoordinates(
  rawLat: unknown,
  rawLng: unknown,
): { lat: number; lng: number } | null {
  const parsedLat = parseFiniteCoordinate(rawLat);
  const parsedLng = parseFiniteCoordinate(rawLng);
  if (parsedLat === null || parsedLng === null) {
    return null;
  }
  if (!isValidLngLat(parsedLng, parsedLat, NULL_ISLAND_EPSILON_1E4)) {
    return null;
  }
  return { lat: parsedLat, lng: parsedLng };
}

function mapPlacesToAccessibilityAmenities(
  places: readonly PlaceRecord[],
): AccessibilityAmenity[] {
  const amenities: AccessibilityAmenity[] = [];
  for (const place of places) {
    const [lon, lat] = place.location ?? [];
    if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
      continue;
    }

    let mappedCategory: AccessibilityAmenity['category'] | null = null;
    switch (place.category) {
      case 'education':
        mappedCategory = 'schools';
        break;
      case 'healthcare':
        mappedCategory = 'healthcare';
        break;
      case 'shopping':
        mappedCategory = 'groceryRetail';
        break;
      case 'parks':
        mappedCategory = 'publicParks';
        break;
      case 'public_transport': {
        const types = [place.primaryType, ...(place.types ?? [])]
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.toLowerCase());
        mappedCategory =
          types.includes('train_station') || types.includes('light_rail_station')
            ? 'railStations'
            : 'mycitiBusStops';
        break;
      }
      default:
        mappedCategory = null;
    }

    if (!mappedCategory) continue;
    amenities.push({
      id: place.id,
      category: mappedCategory,
      geometry: {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [lon, lat],
        },
        properties: { name: place.name },
      },
    });
  }
  return amenities;
}

/**
 * POST /api/property/context/enrich
 * Enforces tenant isolation on both cached reads and document writes, validates
 * coordinates with the shared EPSG:4326 + Null-Island guard, and computes live
 * nearby POI and accessibility metrics with provenance metadata.
 */
export function createEnrichPropertyContextHandler(
  deps: PropertyEnrichmentRouteDependencies,
): RequestHandler {
  const defaultAccessibilityService = new AccessibilityScorecardService();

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

    const hasCoordinateInput = lat !== undefined || lng !== undefined;
    const validatedBodyCoords = hasCoordinateInput
      ? parseValidatedCoordinates(lat, lng)
      : null;

    if (hasCoordinateInput && !validatedBodyCoords) {
      return res.status(400).json({
        error: 'Valid EPSG:4326 lat and lng coordinates outside Null Island [0, 0] are required',
        code: 'INVALID_COORDINATES',
      });
    }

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
      if (!validatedBodyCoords) {
        return res.status(400).json({
          error: 'Valid EPSG:4326 lat and lng coordinates outside Null Island [0, 0] are required when propertyId is omitted',
          code: 'INVALID_COORDINATES',
        });
      }
      const tenantScope = callerTenant || 'super_admin';
      docId = `${tenantScope}_${validatedBodyCoords.lat}_${validatedBodyCoords.lng}`;
    }

    try {
      const enrichmentRef = db.collection('propertyEnrichment').doc(docId);
      let existingTenantId: string | null = null;
      let existingDocData: Record<string, unknown> | undefined;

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
        existingDocData = data;

        if (isEnrichmentRecordFreshAndVerified(data)) {
          return res.json({
            ...data,
            stale: false,
          });
        }
      }

      const resolvedCoords =
        validatedBodyCoords ??
        (existingDocData
          ? parseValidatedCoordinates(existingDocData.lat, existingDocData.lng)
          : null);

      if (!resolvedCoords) {
        return res.status(400).json({
          error: 'Valid EPSG:4326 lat and lng coordinates outside Null Island [0, 0] are required to compute property enrichment',
          code: 'INVALID_COORDINATES',
        });
      }

      const resolvedTenantId = existingTenantId || callerTenant;
      const lookupPlaces = deps.lookupNearbyPlaces ?? searchNearbyPlacesForEnrichment;
      const accessibilityService = deps.accessibilityService ?? defaultAccessibilityService;

      let placesResult: NearbyPlacesEnrichmentResult;
      try {
        placesResult = await lookupPlaces({
          lat: resolvedCoords.lat,
          lng: resolvedCoords.lng,
          tenantId: resolvedTenantId || 'super_admin',
          parcelId: normalizedPropertyId,
          db,
        });
      } catch (placesErr: unknown) {
        placesResult = {
          status: 'unavailable',
          places: [],
          nearbyPoiCount: null,
          provider: 'none',
          cached: false,
          reason: placesErr instanceof Error ? placesErr.message : 'Nearby places lookup failed',
        };
      }

      const mappedAmenities =
        placesResult.status === 'available'
          ? mapPlacesToAccessibilityAmenities(placesResult.places)
          : [];

      let scorecard: AccessibilityScorecard;
      try {
        scorecard = await accessibilityService.computeScorecard(
          docId,
          [resolvedCoords.lng, resolvedCoords.lat],
          mappedAmenities,
        );
      } catch (accErr: unknown) {
        scorecard = {
          parcelSg26: docId,
          status: 'unavailable',
          walkScore15Min: null,
          transitScore15Min: null,
          amenitiesWithin15MinWalk: {
            schools: 0,
            healthcare: 0,
            groceryRetail: 0,
            publicParks: 0,
            mycitiBusStops: 0,
            railStations: 0,
          },
          isochroneContours: null,
          provenance: {
            networkVersion: 'unavailable',
            evidenceTier: 'unavailable',
          },
          unavailableReason:
            accErr instanceof Error ? accErr.message : 'Accessibility scorecard lookup failed',
        };
      }

      const placesAvailable =
        placesResult.status === 'available' && typeof placesResult.nearbyPoiCount === 'number';
      const accessibilityAvailable =
        scorecard.status === 'available' && typeof scorecard.walkScore15Min === 'number';

      const computedAt = new Date().toISOString();
      const provenanceSource: EnrichmentProvenance['source'] =
        placesAvailable && accessibilityAvailable
          ? 'live'
          : placesAvailable || accessibilityAvailable
            ? 'partial'
            : 'unavailable';

      const provenance: EnrichmentProvenance = {
        schemaVersion: ENRICHMENT_SCHEMA_VERSION,
        source: provenanceSource,
        computedAt,
        places: {
          status: placesAvailable ? 'available' : 'unavailable',
          provider: placesResult.provider,
          cached: placesResult.cached,
          ...(placesResult.reason ? { reason: placesResult.reason } : {}),
        },
        accessibility: {
          status: scorecard.status,
          provider: 'accessibility-scorecard',
          networkVersion: scorecard.provenance.networkVersion,
          evidenceTier: scorecard.provenance.evidenceTier,
          ...(scorecard.unavailableReason ? { reason: scorecard.unavailableReason } : {}),
        },
      };

      const enrichmentData: Record<string, unknown> = {
        ...(normalizedPropertyId !== undefined ? { propertyId: normalizedPropertyId } : {}),
        lat: resolvedCoords.lat,
        lng: resolvedCoords.lng,
        ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
        schemaVersion: ENRICHMENT_SCHEMA_VERSION,
        timestamp: Date.now(),
        nearbyPoiCount: placesAvailable ? placesResult.nearbyPoiCount : null,
        accessibilityScore: accessibilityAvailable ? scorecard.walkScore15Min : null,
        walkScore15Min: accessibilityAvailable ? scorecard.walkScore15Min : null,
        transitScore15Min: accessibilityAvailable ? scorecard.transitScore15Min : null,
        ...(accessibilityAvailable
          ? { amenitiesWithin15MinWalk: scorecard.amenitiesWithin15MinWalk }
          : {}),
        provenance,
        stale: false,
      };

      if (provenanceSource === 'unavailable') {
        return res.status(503).json({
          ...enrichmentData,
          cached: false,
          error: 'Spatial enrichment providers are currently unavailable',
          code: 'ENRICHMENT_PROVIDERS_UNAVAILABLE',
        });
      }

      if (provenanceSource === 'live') {
        try {
          await enrichmentRef.set(enrichmentData);
        } catch (cacheErr) {
          console.warn('[CACHE] Firestore write failed for propertyEnrichment:', cacheErr);
        }
        return res.json(enrichmentData);
      }

      // Partial provider availability: return truthful metrics without caching
      // for 7 days in Firestore.
      return res.json({
        ...enrichmentData,
        cached: false,
      });
    } catch (err: any) {
      return sendSafeError(res, err);
    }
  };
}
