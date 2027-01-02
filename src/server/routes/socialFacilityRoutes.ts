/**
 * ============================================================
 * FILE: src/server/routes/socialFacilityRoutes.ts
 * PURPOSE:
 *   Express routes backing the CapeWise Social Facility Siting workbench:
 *   - GET /api/social-facility/fire-station?lng=...&lat=... (nearest CoCT
 *     fire station from ODP_SPLIT_5/7 with Null-Island rejection and
 *     fail-closed provenance)
 *   - GET /api/social-facility/ward-gap (underserved-ward catchment density
 *     combining CoCT health, schools, suburbWards, and residential counts)
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] query parameters and reject Null Island [0, 0]
 *   - Delegate fire-station lookup to findNearestFireStation()
 *   - Delegate ward-gap aggregation to getSocialFacilityWardGapSnapshot()
 *   - Return explicit fail-closed unavailable states without fabricating data
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts under rate-limited /api/social-facility/* endpoints;
 *   consumed by SocialFacilityWorkbenchTab and SocialFacilitySitingWorkbench.
 *
 * KEY ELEMENTS:
 *   - handleNearestFireStationRequest()
 *   - handleSocialFacilityWardGapRequest()
 *   - createSocialFacilityRouter()
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response, RequestHandler)
 *   - ../../services/infrastructure/nearestFireStationService (findNearestFireStation)
 *   - ../../services/socialFacilityWardGapService (getSocialFacilityWardGapSnapshot)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for CapeWise ECD & Primary Clinic Siting Workbench.
 *   - 2027-01-02: Delegated unexpected exceptions to sendSafeError, added
 *     Cache-Control: no-store on 400/500/unavailable responses, and exposed
 *     optional handler dependencies for deterministic unit testing.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { findNearestFireStation } from '../../services/infrastructure/nearestFireStationService.ts';
import {
  getSocialFacilityWardGapSnapshot,
  type WardGapFocus,
} from '../../services/socialFacilityWardGapService.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface SocialFacilityRouteDeps {
  findNearestFireStation?: typeof findNearestFireStation;
  getSocialFacilityWardGapSnapshot?: typeof getSocialFacilityWardGapSnapshot;
  captureException?: (err: unknown) => unknown;
}

export async function handleNearestFireStationRequest(
  req: Request,
  res: Response,
  deps: SocialFacilityRouteDeps = {},
): Promise<Response> {
  const lng = Number(req.query.lng);
  const lat = Number(req.query.lat);

  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({
      code: 'INVALID_COORDINATES',
      message: 'Valid EPSG:4326 [lng, lat] coordinates (excluding Null Island [0, 0]) are required.',
    });
  }

  const lookupFireStation = deps.findNearestFireStation ?? findNearestFireStation;
  try {
    const summary = await lookupFireStation([lng, lat]);
    res.setHeader(
      'Cache-Control',
      summary.status === 'unavailable' ? 'no-store' : 'public, max-age=300',
    );
    return res.status(200).json({ data: summary });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    sendSafeError(res, err, {
      code: 'FIRE_STATION_ERROR',
      message: 'Nearest fire station lookup failed.',
      captureException: deps.captureException,
    });
    return res;
  }
}

export async function handleSocialFacilityWardGapRequest(
  req: Request,
  res: Response,
  deps: SocialFacilityRouteDeps = {},
): Promise<Response> {
  const loadWardGapSnapshot =
    deps.getSocialFacilityWardGapSnapshot ?? getSocialFacilityWardGapSnapshot;
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const rawFocus = typeof req.query.facilityFocus === 'string' ? req.query.facilityFocus : 'all';
    const facilityFocus: WardGapFocus =
      rawFocus === 'ecd' || rawFocus === 'clinic' ? rawFocus : 'all';
    const includeIndustrial = req.query.includeIndustrial === 'true';
    const includeSuppressed = req.query.includeSuppressed === 'true';
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;

    const snapshot = await loadWardGapSnapshot({
      search,
      facilityFocus,
      includeIndustrial,
      includeSuppressed,
      limit,
    });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: snapshot });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    sendSafeError(res, err, {
      code: 'WARD_GAP_ERROR',
      message: 'Social facility ward gap metrics could not be assembled.',
      captureException: deps.captureException,
    });
    return res;
  }
}

export function createSocialFacilityRouter(
  limiter?: RequestHandler,
  deps: SocialFacilityRouteDeps = {},
): Router {
  const router = Router();
  if (limiter) {
    router.get('/api/social-facility/fire-station', limiter, (req, res) => {
      void handleNearestFireStationRequest(req, res, deps);
    });
    router.get('/api/social-facility/ward-gap', limiter, (req, res) => {
      void handleSocialFacilityWardGapRequest(req, res, deps);
    });
  } else {
    router.get('/api/social-facility/fire-station', (req, res) => {
      void handleNearestFireStationRequest(req, res, deps);
    });
    router.get('/api/social-facility/ward-gap', (req, res) => {
      void handleSocialFacilityWardGapRequest(req, res, deps);
    });
  }
  return router;
}
