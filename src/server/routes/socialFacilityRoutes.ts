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

export async function handleNearestFireStationRequest(
  req: Request,
  res: Response,
): Promise<Response> {
  const lng = Number(req.query.lng);
  const lat = Number(req.query.lat);

  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return res.status(400).json({
      code: 'INVALID_COORDINATES',
      message: 'Valid EPSG:4326 [lng, lat] coordinates (excluding Null Island [0, 0]) are required.',
    });
  }

  try {
    const summary = await findNearestFireStation([lng, lat]);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: summary });
  } catch {
    return res.status(200).json({
      data: {
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: new Date().toISOString(),
        unavailableReason: 'service_exception',
      },
    });
  }
}

export async function handleSocialFacilityWardGapRequest(
  req: Request,
  res: Response,
): Promise<Response> {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const rawFocus = typeof req.query.facilityFocus === 'string' ? req.query.facilityFocus : 'all';
    const facilityFocus: WardGapFocus =
      rawFocus === 'ecd' || rawFocus === 'clinic' ? rawFocus : 'all';
    const includeIndustrial = req.query.includeIndustrial === 'true';
    const includeSuppressed = req.query.includeSuppressed === 'true';
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;

    const snapshot = await getSocialFacilityWardGapSnapshot({
      search,
      facilityFocus,
      includeIndustrial,
      includeSuppressed,
      limit,
    });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: snapshot });
  } catch {
    return res.status(500).json({
      code: 'WARD_GAP_ERROR',
      message: 'Social facility ward gap metrics could not be assembled.',
    });
  }
}

export function createSocialFacilityRouter(limiter?: RequestHandler): Router {
  const router = Router();
  if (limiter) {
    router.get('/api/social-facility/fire-station', limiter, (req, res) => {
      void handleNearestFireStationRequest(req, res);
    });
    router.get('/api/social-facility/ward-gap', limiter, (req, res) => {
      void handleSocialFacilityWardGapRequest(req, res);
    });
  } else {
    router.get('/api/social-facility/fire-station', (req, res) => {
      void handleNearestFireStationRequest(req, res);
    });
    router.get('/api/social-facility/ward-gap', (req, res) => {
      void handleSocialFacilityWardGapRequest(req, res);
    });
  }
  return router;
}
