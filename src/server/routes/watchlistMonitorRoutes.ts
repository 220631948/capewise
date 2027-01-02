/**
 * ============================================================
 * FILE: src/server/routes/watchlistMonitorRoutes.ts
 * PURPOSE:
 *   Express route for on-demand single-user watchlist spatial monitoring
 *   (`POST /api/watchlists/monitor/run`). Scheduled multi-user monitoring
 *   is handled natively by `scheduledSpatialMonitoringAgent` in Firebase
 *   Cloud Functions (`functions/src/spatialMonitoringAgent.ts`).
 *
 * RESPONSIBILITIES:
 *   - Gate `POST /api/watchlists/monitor/run` behind `express-rate-limit` and
 *     `requireAuth()`, strictly scoping execution to `req.auth.identity.uid`
 *     (or `req.auth.decodedToken.uid`).
 *   - Reject cross-user watchlist IDs (HTTP 403), missing watchlists (HTTP 404),
 *     unauthenticated calls (HTTP 401), and invalid/Null-Island bboxes (HTTP 400).
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP adapter mounted in `server.ts` over `watchlistMonitorService.ts`.
 *
 * KEY ELEMENTS:
 *   - createWatchlistMonitorRouter()
 *   - handleWatchlistMonitorRun()
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response, RequestHandler)
 *   - express-rate-limit (rateLimit)
 *   - ../authGuard (AuthedRequest)
 *   - ../services/watchlistMonitorService
 *
 * DATA FLOW:
 *   Input:  HTTP POST requests with Firebase ID token (single-user)
 *   Output: JSON run summary with checked counts and createdMatchLogs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Removed unwired `POST /api/watchlists/monitor/batch` route
 *     and `WATCHLIST_MONITOR_SECRET` check; scheduled monitoring is
 *     standardized on `scheduledSpatialMonitoringAgent` (Cloud Scheduler).
 *   - 2026-12-30: Wired `/run` to the unified spatial monitoring engine
 *     (supporting bbox, radius, and polygon `spatialAoi`, plus canonical
 *     `monitoredRegisters` alongside legacy `bbox` / `externalRegisters`).
 *   - 2026-12-29: Initial release for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never allow a caller on `/run` to supply an arbitrary `ownerUid`.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import {
  WatchlistMonitorForbiddenError,
  WatchlistMonitorNotFoundError,
  WatchlistMonitorValidationError,
  runUserWatchlistMonitor,
  type WatchlistMonitorStore,
} from '../services/watchlistMonitorService.ts';

export interface WatchlistMonitorRouterDeps {
  getStore: () => WatchlistMonitorStore | null;
  requireAuthMiddleware: RequestHandler;
  rateLimiter?: RequestHandler;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export async function handleWatchlistMonitorRun(
  req: Request,
  res: Response,
  deps: Pick<WatchlistMonitorRouterDeps, 'getStore' | 'fetchImpl' | 'now' | 'timeoutMs'>,
): Promise<Response> {
  const authedReq = req as AuthedRequest;
  const uid =
    authedReq.auth?.identity?.uid?.trim() ||
    authedReq.auth?.decodedToken?.uid?.trim() ||
    '';

  if (!uid) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      error: 'Authentication required.',
    });
  }

  const store = deps.getStore();
  if (!store) {
    return res.status(503).json({
      code: 'SERVICE_UNAVAILABLE',
      error: 'Watchlist monitoring store is not initialized.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const watchlistId = typeof body.watchlistId === 'string' && body.watchlistId.trim()
    ? body.watchlistId.trim()
    : undefined;

  try {
    const summary = await runUserWatchlistMonitor(
      {
        ownerUid: uid,
        watchlistId,
        spatialAoi: body.spatialAoi,
        bbox: body.bbox,
        monitoredRegisters: body.monitoredRegisters,
        externalRegisters: body.externalRegisters,
      },
      {
        store,
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
      },
    );
    return res.status(200).json(summary);
  } catch (error) {
    if (error instanceof WatchlistMonitorValidationError) {
      return res.status(400).json({ code: error.code, error: error.message });
    }
    if (error instanceof WatchlistMonitorForbiddenError) {
      return res.status(403).json({ code: error.code, error: error.message });
    }
    if (error instanceof WatchlistMonitorNotFoundError) {
      return res.status(404).json({ code: error.code, error: error.message });
    }
    return res.status(500).json({
      code: 'WATCHLIST_MONITOR_ERROR',
      error: 'Watchlist monitoring run failed.',
    });
  }
}

export function createWatchlistMonitorRouter(deps: WatchlistMonitorRouterDeps): Router {
  const router = Router();
  const userMonitorLimiter =
    deps.rateLimiter ??
    rateLimit({
      windowMs: 60 * 1000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many watchlist check requests. Please wait a minute and try again.',
      },
    });

  router.post(
    '/api/watchlists/monitor/run',
    userMonitorLimiter,
    deps.requireAuthMiddleware,
    (req, res) => {
      void handleWatchlistMonitorRun(req, res, deps);
    },
  );

  return router;
}
