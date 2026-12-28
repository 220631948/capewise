/**
 * ============================================================
 * FILE: src/server/routes/isochroneRoutes.ts
 * PURPOSE:
 *   Express routes for server-side network-routed isochrone generation
 *   (POST /api/spatial/isochrone) and point-to-point route metrics
 *   (POST /api/spatial/route-metrics).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] origin/destination coordinates and reject [0, 0]
 *   - Validate travel mode ('walking' | 'driving' | 'transit') and minute bands (5, 10, 15)
 *   - Proxy requests through RoutedIsochroneProviderAdapter with caching and timeouts
 *   - Preserve explicit 'unavailable' and 'timeout' statuses without fabricating contours
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind mapsLimiter and requireAuth().
 *
 * KEY ELEMENTS:
 *   - createIsochroneRouter
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - ../../services/urban/RoutedIsochroneProviderAdapter
 *   - ../../services/urban/AccessibilityScorecardService (validateOrigin)
 *   - ../../types/accessibilityScorecard
 *
 * DATA FLOW:
 *   Input: JSON { origin: [lng, lat], mode, minutes, timeoutMs? }
 *   Output: JSON { status, mode, minutes, contours, provenance, unavailableReason? }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for live routed isochrone proxy and neighborhood route metrics.
 *
 * AI AGENT NOTES:
 *   - Never synthesize radial polygons or fallback estimates when routing is unavailable.
 *   - Always validate coordinates before invoking any upstream routing backend.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import { validateOrigin } from '../../services/urban/AccessibilityScorecardService';
import {
  RoutedIsochroneProviderAdapter,
  createRoutedIsochroneProviderAdapterFromEnv,
} from '../../services/urban/RoutedIsochroneProviderAdapter';
import type {
  AccessibilityMinutes,
  AccessibilityTravelMode,
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

const ALLOWED_MODES = new Set<AccessibilityTravelMode>(['walking', 'driving', 'transit']);
const ALLOWED_MINUTES = new Set<AccessibilityMinutes>([5, 10, 15]);
const DEFAULT_MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];

function parseMode(raw: unknown): AccessibilityTravelMode | null {
  if (raw === undefined || raw === null) return 'walking';
  if (typeof raw === 'string' && ALLOWED_MODES.has(raw as AccessibilityTravelMode)) {
    return raw as AccessibilityTravelMode;
  }
  return null;
}

function parseMinutes(raw: unknown): readonly AccessibilityMinutes[] | null {
  if (raw === undefined || raw === null) return DEFAULT_MINUTES;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const parsed: AccessibilityMinutes[] = [];
  for (const item of raw) {
    if (typeof item !== 'number' || !ALLOWED_MINUTES.has(item as AccessibilityMinutes)) {
      return null;
    }
    if (!parsed.includes(item as AccessibilityMinutes)) {
      parsed.push(item as AccessibilityMinutes);
    }
  }
  return parsed.sort((a, b) => a - b);
}

export function createIsochroneRouter(
  adapter: RoutedIsochroneProviderAdapter = createRoutedIsochroneProviderAdapterFromEnv(),
  requireAuthMiddleware?: (req: Request, res: Response, next: () => void) => unknown
): Router {
  const router = Router();

  const isochroneHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as {
        origin?: unknown;
        mode?: unknown;
        minutes?: unknown;
        timeoutMs?: unknown;
      };

      validateOrigin(body.origin as Wgs84Coord);

      const mode = parseMode(body.mode);
      if (!mode) {
        res.status(400).json({
          code: 'invalid-travel-mode',
          message: "mode must be one of 'walking', 'driving', or 'transit'.",
        });
        return;
      }

      const minutes = parseMinutes(body.minutes);
      if (!minutes) {
        res.status(400).json({
          code: 'invalid-minute-bands',
          message: 'minutes must be a non-empty subset of [5, 10, 15].',
        });
        return;
      }

      const timeoutMs =
        typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
          ? Math.min(Math.max(50, body.timeoutMs), 10000)
          : 4000;

      const result = await adapter.getContours({
        origin: body.origin as Wgs84Coord,
        mode,
        minutes,
        timeoutMs,
      });

      if (result.status !== 'available') {
        res.status(200).json({
          status: result.status,
          mode,
          minutes,
          contours: null,
          provenance: {
            provider: adapter.getConfiguredProvider() ?? 'unconfigured',
            networkVersion: result.networkVersion ?? adapter.getNetworkVersion(),
            evidenceTier: 'unavailable',
          },
          unavailableReason: result.reason,
        });
        return;
      }

      res.status(200).json({
        status: 'available',
        mode,
        minutes,
        contours: result.contours,
        provenance: {
          provider: adapter.getConfiguredProvider() ?? 'configured',
          networkVersion: result.contours.networkVersion,
          evidenceTier: 'Tier 0',
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid isochrone request.';
      res.status(400).json({ code: 'invalid-isochrone-request', message });
    }
  };

  const routeMetricsHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as {
        origin?: unknown;
        destinations?: unknown;
        mode?: unknown;
        timeoutMs?: unknown;
      };

      validateOrigin(body.origin as Wgs84Coord);

      const mode = parseMode(body.mode);
      if (!mode) {
        res.status(400).json({
          code: 'invalid-travel-mode',
          message: "mode must be one of 'walking', 'driving', or 'transit'.",
        });
        return;
      }

      if (!Array.isArray(body.destinations) || body.destinations.length === 0) {
        res.status(400).json({
          code: 'invalid-destinations',
          message: 'destinations must be a non-empty array of { id, coordinates }.',
        });
        return;
      }

      const capped = body.destinations.slice(0, 12) as Array<{
        id?: unknown;
        coordinates?: unknown;
      }>;

      for (const dest of capped) {
        if (!dest || typeof dest.id !== 'string' || !dest.id.trim()) {
          res.status(400).json({
            code: 'invalid-destinations',
            message: 'Each destination must include a string id.',
          });
          return;
        }
        validateOrigin(dest.coordinates as Wgs84Coord);
      }

      if (!adapter.getConfiguredProvider()) {
        res.status(200).json({
          status: 'unavailable',
          reason: 'routes_api_unconfigured',
          metrics: {},
        });
        return;
      }

      const timeoutMs =
        typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
          ? Math.min(Math.max(50, body.timeoutMs), 6000)
          : 2500;

      const entries = await Promise.all(
        capped.map(async (dest) => {
          const metric = await adapter.getRouteMetrics(
            body.origin as Wgs84Coord,
            dest.coordinates as Wgs84Coord,
            mode,
            timeoutMs
          );
          return [dest.id as string, metric] as const;
        })
      );

      const metrics: Record<string, { routeDistanceMeters: number; routeDurationMinutes: number }> = {};
      for (const [id, metric] of entries) {
        if (metric) {
          metrics[id] = {
            routeDistanceMeters: metric.routeDistanceMeters,
            routeDurationMinutes: metric.routeDurationMinutes,
          };
        }
      }

      const hasAny = Object.keys(metrics).length > 0;
      res.status(200).json({
        status: hasAny ? 'available' : 'unavailable',
        ...(hasAny ? {} : { reason: 'routing_upstream_unavailable' }),
        metrics,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid route metrics request.';
      res.status(400).json({ code: 'invalid-route-metrics-request', message });
    }
  };

  if (requireAuthMiddleware) {
    router.post('/api/spatial/isochrone', requireAuthMiddleware, isochroneHandler);
    router.post('/api/spatial/route-metrics', requireAuthMiddleware, routeMetricsHandler);
  } else {
    router.post('/api/spatial/isochrone', isochroneHandler);
    router.post('/api/spatial/route-metrics', routeMetricsHandler);
  }

  return router;
}
