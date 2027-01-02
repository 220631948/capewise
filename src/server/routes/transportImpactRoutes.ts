/**
 * ============================================================
 * FILE: src/server/routes/transportImpactRoutes.ts
 * PURPOSE:
 *   Authenticated, rate-limited Express route adapter for live City of Cape
 *   Town PT1/PT2 parking zone resolution and deterministic TMH 16/17 + DMS
 *   Item 138 transport and shared-parking pre-screening.
 *
 * RESPONSIBILITIES:
 *   - Expose POST /api/transport/parking-zone for bounded live CoCT spatial
 *     resolution (PRK_ZONE, arterial road frontage, MyCiTi, taxi, rail).
 *   - Expose POST /api/transport/screen for combined spatial lookup plus
 *     deterministic TMH 17 peak trips, TMH 16 TIS/TIA classification, DMS Item
 *     140/141 flags, and DMS Item 138 shared-parking optimization.
 *   - Enforce rate limiting before requireAuth() and validate EPSG:4326
 *     [lng, lat] coordinates (rejecting Null Island [0, 0] with HTTP 400).
 *   - Fail closed on upstream ArcGIS errors with UNKNOWN_COVERAGE and never
 *     apply unverified PT1/PT2 reductions without an explicit override flag.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over transportSpatialAdapter.ts, TrafficImpactService.ts,
 *   and SharedParkingService.ts.
 *
 * KEY ELEMENTS:
 *   - handleTransportParkingZoneRequest()
 *   - handleTransportScreenRequest()
 *   - createTransportImpactRouter()
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, ../authGuard
 *   - ../../services/planning/transportSpatialAdapter
 *   - ../../services/planning/TrafficImpactService
 *   - ../../services/planning/SharedParkingService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:  Authenticated POST with [lng, lat], optional landUses[], override flags
 *   Output: Structured JSON { data: ... } with provenance and statutory citations
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation for TMH 16/17 transport workbench.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import {
  queryTransportSpatialContext,
  type ParkingZoneClassification,
  type TransportSpatialContext,
  type TransportSpatialDeps,
} from '../../services/planning/transportSpatialAdapter.ts';
import {
  TMH17_TRIP_RATES,
  TrafficImpactService,
  type TrafficImpactResult,
  type TransportLandUseInput,
  type TransportLandUseType,
} from '../../services/planning/TrafficImpactService.ts';
import {
  SharedParkingService,
  type SharedParkingResult,
} from '../../services/planning/SharedParkingService.ts';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards.ts';

export interface TransportImpactRouteDeps {
  spatialDeps?: TransportSpatialDeps;
  querySpatialContext?: (
    lngLat: readonly [number, number],
    deps?: TransportSpatialDeps,
  ) => Promise<TransportSpatialContext>;
}

export interface TransportScreenResponsePayload {
  spatial: TransportSpatialContext;
  traffic: TrafficImpactResult;
  sharedParking: SharedParkingResult;
  screenedAt: string;
}

const VALID_PARKING_ZONES: ReadonlySet<string> = new Set(['Standard', 'PT1', 'PT2']);

function isAuthed(req: Request): boolean {
  const authed = req as AuthedRequest;
  return Boolean(authed.auth || (req as Request & { user?: unknown }).user);
}

function parseCoordinates(body: Record<string, unknown>): [number, number] | null {
  const rawCoords =
    body.coordinates ??
    (body.lng !== undefined && body.lat !== undefined ? [body.lng, body.lat] : null);
  return extractValidLngLat(rawCoords, NULL_ISLAND_EPSILON_1E4);
}

function parseLandUses(raw: unknown): TransportLandUseInput[] | null {
  if (!Array.isArray(raw)) return null;
  const parsed: TransportLandUseInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    const useType = typeof obj.useType === 'string' ? obj.useType.trim() : '';
    if (!(useType in TMH17_TRIP_RATES)) {
      return null;
    }
    const quantity = Number(obj.quantity);
    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 500_000) {
      return null;
    }
    parsed.push({
      useType: useType as TransportLandUseType,
      quantity,
      label: typeof obj.label === 'string' ? obj.label.trim() : undefined,
    });
  }
  return parsed;
}

export async function handleTransportParkingZoneRequest(
  req: Request,
  res: Response,
  deps: TransportImpactRouteDeps = {},
): Promise<Response> {
  if (!isAuthed(req)) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const coords = parseCoordinates(body);
  if (!coords) {
    return res.status(400).json({
      code: 'INVALID_TRANSPORT_REQUEST',
      message: 'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    });
  }

  try {
    const queryFn = deps.querySpatialContext ?? queryTransportSpatialContext;
    const spatial = await queryFn(coords, deps.spatialDeps);
    return res.status(200).json({ data: spatial });
  } catch {
    return res.status(500).json({
      code: 'TRANSPORT_SPATIAL_ERROR',
      message: 'Transport parking zone lookup could not be completed.',
    });
  }
}

export async function handleTransportScreenRequest(
  req: Request,
  res: Response,
  deps: TransportImpactRouteDeps = {},
): Promise<Response> {
  if (!isAuthed(req)) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const coords = parseCoordinates(body);
  if (!coords) {
    return res.status(400).json({
      code: 'INVALID_TRANSPORT_REQUEST',
      message: 'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    });
  }

  const landUses = parseLandUses(body.landUses);
  if (!landUses || landUses.length === 0) {
    return res.status(400).json({
      code: 'INVALID_TRANSPORT_REQUEST',
      message:
        'At least one valid landUse item (residential, office, retail, restaurant, hotel, pbsa, or industrial) with a non-negative quantity is required.',
    });
  }

  const enableInternalCapture =
    typeof body.enableInternalCapture === 'boolean' ? body.enableInternalCapture : true;

  const manualOverrideEnabled = body.manualOverrideEnabled === true;
  let manualParkingZone: ParkingZoneClassification | null = null;
  if (manualOverrideEnabled) {
    const rawOverride = typeof body.manualParkingZone === 'string' ? body.manualParkingZone.trim() : '';
    if (!VALID_PARKING_ZONES.has(rawOverride)) {
      return res.status(400).json({
        code: 'INVALID_TRANSPORT_REQUEST',
        message: 'When manualOverrideEnabled is true, manualParkingZone must be Standard, PT1, or PT2.',
      });
    }
    manualParkingZone = rawOverride as ParkingZoneClassification;
  }

  try {
    const queryFn = deps.querySpatialContext ?? queryTransportSpatialContext;
    const spatial = await queryFn(coords, deps.spatialDeps);

    const traffic = TrafficImpactService.evaluateTrafficImpact(landUses, {
      enableInternalCapture,
      hasArterialFrontage: spatial.hasArterialFrontage,
      nearestArterialRoadName:
        spatial.nearestArterialRoad?.streetName ??
        spatial.nearestArterialRoad?.routeNumber ??
        null,
    });

    const sharedParking = SharedParkingService.evaluateSharedParking(landUses, {
      parkingZoneCoverage: spatial.parkingZone.coverageStatus,
      liveParkingZone: spatial.parkingZone.zone,
      manualOverrideEnabled,
      manualParkingZone,
    });

    const payload: TransportScreenResponsePayload = {
      spatial,
      traffic,
      sharedParking,
      screenedAt: new Date().toISOString(),
    };

    return res.status(200).json({ data: payload });
  } catch {
    return res.status(500).json({
      code: 'TRANSPORT_SCREEN_ERROR',
      message: 'Transport impact and shared-parking screen could not be completed.',
    });
  }
}

export function createTransportImpactRouter(
  requireAuthMiddleware: RequestHandler,
  rateLimitMiddleware?: RequestHandler,
  deps: TransportImpactRouteDeps = {},
): Router {
  const router = Router();
  const limiter =
    rateLimitMiddleware ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many transport screening requests. Please wait a minute and try again.',
      },
    });

  router.post(
    '/api/transport/parking-zone',
    limiter,
    requireAuthMiddleware,
    (req, res) => {
      void handleTransportParkingZoneRequest(req, res, deps);
    },
  );

  router.post(
    '/api/transport/screen',
    limiter,
    requireAuthMiddleware,
    (req, res) => {
      void handleTransportScreenRequest(req, res, deps);
    },
  );

  return router;
}
