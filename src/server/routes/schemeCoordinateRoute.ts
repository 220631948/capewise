/**
 * ============================================================
 * FILE: src/server/routes/schemeCoordinateRoute.ts
 * PURPOSE:
 *   Express route handler for `GET /api/schemes/by-coordinate`.
 *   Resolves an EPSG:4326 `[longitude, latitude]` point through
 *   the mirrored cadastre parcel polygons and performs a tenant-
 *   scoped join against persisted sectional title schemes.
 *
 * RESPONSIBILITIES:
 *   - Validate `lng` and `lat` query parameters in EPSG:4326
 *   - Reject Null Island `[0, 0]` and out-of-Western-Cape bounds
 *   - Enforce tenant isolation using verified `req.auth.identity.tenantId`
 *   - Perform spatial point-in-polygon lookup against mirrored cadastre
 *     parcels and join against tenant-owned persisted schemes
 *   - Surface cadastre mirror freshness timestamps in every response
 *   - Fail closed (HTTP 503) when the cadastre mirror snapshot is missing
 *
 * ARCHITECTURE ROLE:
 *   Mounted by `server.ts` on `GET /api/schemes/by-coordinate` and
 *   tested directly by `scripts/spatial-mirror.integration.test.ts`.
 *
 * KEY ELEMENTS:
 *   - handleSchemeByCoordinateRequest(req, res, deps?)
 *   - SchemeCoordinateRouteDeps
 *
 * DEPENDENCIES:
 *   - ../../services/mirror/spatialMirrorStore
 *   - ../../db/sectionalTitleRepository
 *   - ../../types/sectionalTitle
 *
 * DATA FLOW:
 *   Input:  Authenticated request with `lng` and `lat` query params
 *   Output: Matched tenant-scoped SectionalSchemeRecord + cadastre parcel + freshness
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced unconditional 404 SCHEME_RESOLVER_NOT_IMPLEMENTED
 *     with spatial cadastre polygon join against persisted tenant schemes.
 *   - 2026-12-29: Migrated scheme lookup from retired SectionalTitleStore to
 *     PostgreSQL-backed sectionalTitleRepository.
 * ============================================================
 */

import {
  getSpatialMirrorBackend,
  type SpatialMirrorBackend,
} from '../../services/mirror/spatialMirrorStore';
import {
  sectionalTitleRepository,
  type ISectionalTitleRepository,
} from '../../db/sectionalTitleRepository';
import type { SectionalSchemeRecord } from '../../types/sectionalTitle';

export interface SchemeCoordinateRouteDeps {
  mirrorBackend?: SpatialMirrorBackend | null;
  repository?: Pick<ISectionalTitleRepository, 'getSchemeByParentErf'>;
  now?: () => Date;
  freshnessThresholdMs?: number;
}

export async function handleSchemeByCoordinateRequest(
  req: {
    query?: { lng?: unknown; lat?: unknown };
    auth?: { identity?: { tenantId?: string; role?: string; isSuperAdmin?: boolean } };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  deps: SchemeCoordinateRouteDeps = {},
): Promise<unknown> {
  const { lng, lat } = req.query ?? {};
  if (lng === undefined || lat === undefined) {
    return res.status(400).json({
      error: 'Coordinates lng and lat are required',
      code: 'MISSING_COORDINATES',
    });
  }

  const numLng = Number(lng);
  const numLat = Number(lat);

  if (!Number.isFinite(numLng) || !Number.isFinite(numLat)) {
    return res.status(400).json({
      error: 'Coordinates lng and lat must be valid numbers',
      code: 'INVALID_COORDINATES',
    });
  }

  if (Math.abs(numLng) < 1e-4 && Math.abs(numLat) < 1e-4) {
    return res.status(400).json({
      error: 'Spatial operations cannot be anchored on Null Island [0,0]',
      code: 'NULL_ISLAND_REJECTED',
    });
  }

  if (numLng < 17.5 || numLng > 20.0 || numLat < -35.0 || numLat > -30.0) {
    return res.status(400).json({
      error: 'Coordinates outside Western Cape bounds',
      code: 'OUT_OF_BOUNDS',
    });
  }

  const tenantId = req.auth?.identity?.tenantId?.trim();
  if (!tenantId || tenantId === 'system') {
    return res.status(403).json({
      error: 'A valid tenant context is required to resolve sectional title schemes',
      code: 'TENANT_REQUIRED',
    });
  }

  const mirrorBackend =
    deps.mirrorBackend !== undefined ? deps.mirrorBackend : getSpatialMirrorBackend();
  const repository = deps.repository ?? sectionalTitleRepository;
  const nowDate = (deps.now ?? (() => new Date()))();

  if (!mirrorBackend) {
    return res.status(503).json({
      error: 'Spatial mirror database is not initialized',
      code: 'CADASTRE_MIRROR_UNAVAILABLE',
      coordinates: [numLng, numLat],
      freshness: {
        cadastreSyncedAt: null,
        freshnessStatus: 'missing',
        snapshotId: null,
        isStale: true,
      },
    });
  }

  const cadastreResult = mirrorBackend.findCadastreParcelsContainingPoint(numLng, numLat, {
    now: nowDate,
    freshnessThresholdMs: deps.freshnessThresholdMs,
  });

  const freshness = {
    cadastreSyncedAt: cadastreResult.freshness.syncedAt,
    freshnessStatus: cadastreResult.freshness.freshnessStatus,
    snapshotId: cadastreResult.freshness.snapshotId,
    sourceHost: cadastreResult.freshness.sourceHost,
    isStale: cadastreResult.freshness.isStale,
  };

  if (!cadastreResult.snapshot || cadastreResult.freshness.freshnessStatus === 'missing') {
    return res.status(503).json({
      error: 'Cadastre spatial mirror has no active snapshot; run the scheduled mirror sync before resolving schemes by coordinate',
      code: 'CADASTRE_MIRROR_UNAVAILABLE',
      coordinates: [numLng, numLat],
      freshness,
    });
  }

  if (cadastreResult.parcels.length === 0) {
    return res.status(404).json({
      error: 'No mirrored cadastre parcel contains the supplied coordinate',
      code: 'PARCEL_NOT_FOUND_AT_COORDINATE',
      coordinates: [numLng, numLat],
      freshness,
    });
  }

  for (const parcel of cadastreResult.parcels) {
    const candidateKeys = Array.from(
      new Set(
        [
          parcel.prclKey,
          parcel.sg26 ?? '',
          parcel.sg21 ?? '',
          parcel.erfNumber,
        ]
          .map((k) => k.trim())
          .filter((k) => k.length > 0),
      ),
    );

    const matchedById = new Map<string, SectionalSchemeRecord>();
    for (const key of candidateKeys) {
      const match = await repository.getSchemeByParentErf(key, tenantId);
      if (match && !matchedById.has(match.id)) {
        matchedById.set(match.id, match);
      }
    }
    const schemes = Array.from(matchedById.values());
    if (schemes.length > 0) {
      return res.status(200).json({
        scheme: schemes[0],
        schemes,
        matchedParcel: {
          prclKey: parcel.prclKey,
          sg26: parcel.sg26,
          sg21: parcel.sg21,
          erfNumber: parcel.erfNumber,
          suburb: parcel.suburb,
        },
        coordinates: [numLng, numLat],
        freshness,
      });
    }
  }

  const primaryParcel = cadastreResult.parcels[0];
  return res.status(404).json({
    error: 'No tenant-owned sectional title scheme is registered for the cadastre parcel at this coordinate',
    code: 'SCHEME_NOT_FOUND_AT_COORDINATE',
    matchedParcel: {
      prclKey: primaryParcel.prclKey,
      sg26: primaryParcel.sg26,
      sg21: primaryParcel.sg21,
      erfNumber: primaryParcel.erfNumber,
      suburb: primaryParcel.suburb,
    },
    coordinates: [numLng, numLat],
    freshness,
  });
}
