/**
 * ============================================================
 * FILE: src/server/routes/watchlistMonitorRoutes.ts
 * PURPOSE:
 *   Express routes for on-demand single-user watchlist spatial monitoring
 *   (`POST /api/watchlists/monitor/run`) and secret-authenticated scheduled
 *   batch monitoring (`POST /api/watchlists/monitor/batch`).
 *
 * RESPONSIBILITIES:
 *   - Gate `POST /api/watchlists/monitor/run` behind `express-rate-limit` and
 *     `requireAuth()`, strictly scoping execution to `req.auth.identity.uid`
 *     (or `req.auth.decodedToken.uid`).
 *   - Reject cross-user watchlist IDs (HTTP 403), missing watchlists (HTTP 404),
 *     unauthenticated calls (HTTP 401), and invalid/Null-Island bboxes (HTTP 400).
 *   - Gate `POST /api/watchlists/monitor/batch` behind a configured
 *     `WATCHLIST_MONITOR_SECRET` checked via `crypto.timingSafeEqual`, failing
 *     closed with HTTP 503 when unset and HTTP 401 on missing/invalid secret.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP adapter mounted in `server.ts` over `watchlistMonitorService.ts`.
 *
 * KEY ELEMENTS:
 *   - createWatchlistMonitorRouter()
 *   - handleWatchlistMonitorRun()
 *   - handleWatchlistMonitorBatch()
 *
 * DEPENDENCIES:
 *   - node:crypto (timingSafeEqual)
 *   - express (Router, Request, Response, RequestHandler)
 *   - express-rate-limit (rateLimit)
 *   - ../authGuard (AuthedRequest)
 *   - ../services/watchlistMonitorService
 *
 * DATA FLOW:
 *   Input:  HTTP POST requests with Firebase ID token (single-user) or
 *           scheduler secret header (batch)
 *   Output: JSON run summary with checked counts, createdMatchLogs, and
 *           nextCursor (for batch pagination)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Enforced workspace subscription tier watchlist quotas and cadence
 *     limits via SubscriptionStore, returning HTTP 403 PLAN_UPGRADE_REQUIRED on
 *     over-quota or disallowed-cadence requests.
 *   - 2026-12-29: Initial release for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never allow a caller on `/run` to supply an arbitrary `ownerUid`.
 *   - Always fail closed with HTTP 503 if the scheduler secret is unconfigured.
 * ============================================================
 */

import { timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import type { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import {
  WatchlistMonitorForbiddenError,
  WatchlistMonitorNotFoundError,
  WatchlistMonitorPlanUpgradeError,
  WatchlistMonitorValidationError,
  runBatchWatchlistMonitor,
  runUserWatchlistMonitor,
  type WatchlistMonitorStore,
} from '../services/watchlistMonitorService.ts';

export interface WatchlistMonitorRouterDeps {
  getStore: () => WatchlistMonitorStore | null;
  getSubscriptionStore?: () => Pick<SubscriptionStore, 'getSubscription'> | null;
  requireAuthMiddleware: RequestHandler;
  getSchedulerSecret?: () => string | undefined;
  rateLimiter?: RequestHandler;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

function constantTimeSecretMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

function extractSchedulerSecret(req: Request): string | null {
  const headerSecret = req.headers['x-watchlist-monitor-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export async function handleWatchlistMonitorRun(
  req: Request,
  res: Response,
  deps: Pick<
    WatchlistMonitorRouterDeps,
    'getStore' | 'getSubscriptionStore' | 'fetchImpl' | 'now' | 'timeoutMs'
  >,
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

  const subscriptionStore = deps.getSubscriptionStore?.() ?? undefined;
  const isSuperAdmin = Boolean(authedReq.auth?.identity?.isSuperAdmin);

  try {
    const summary = await runUserWatchlistMonitor(
      {
        ownerUid: uid,
        watchlistId,
        bbox: body.bbox,
        externalRegisters: body.externalRegisters,
        monitoringCadence: body.monitoringCadence ?? body.cadence,
        isSuperAdmin,
      },
      {
        store,
        subscriptionStore,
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
    if (error instanceof WatchlistMonitorPlanUpgradeError) {
      return res.status(403).json({
        code: error.code,
        error: error.message,
        planId: error.planId,
        maxWatchlists: error.maxWatchlists,
        monitorCadence: error.monitorCadence,
      });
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

export async function handleWatchlistMonitorBatch(
  req: Request,
  res: Response,
  deps: Pick<
    WatchlistMonitorRouterDeps,
    'getStore' | 'getSubscriptionStore' | 'getSchedulerSecret' | 'fetchImpl' | 'now' | 'timeoutMs'
  >,
): Promise<Response> {
  const configuredSecret = (
    deps.getSchedulerSecret ? deps.getSchedulerSecret() : process.env.WATCHLIST_MONITOR_SECRET
  )?.trim();

  if (!configuredSecret) {
    return res.status(503).json({
      code: 'SCHEDULER_SECRET_UNCONFIGURED',
      error: 'Scheduled watchlist monitoring is not configured.',
    });
  }

  const providedSecret = extractSchedulerSecret(req);
  if (!providedSecret || !constantTimeSecretMatch(providedSecret, configuredSecret)) {
    return res.status(401).json({
      code: 'UNAUTHORIZED_SCHEDULER',
      error: 'Invalid or missing scheduler secret.',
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
  const limit = typeof body.limit === 'number' ? body.limit : undefined;
  const cursor = typeof body.cursor === 'string' && body.cursor.trim() ? body.cursor.trim() : undefined;

  const subscriptionStore = deps.getSubscriptionStore?.() ?? undefined;

  try {
    const summary = await runBatchWatchlistMonitor(
      { limit, cursor },
      {
        store,
        subscriptionStore,
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
      },
    );
    return res.status(200).json(summary);
  } catch {
    return res.status(500).json({
      code: 'WATCHLIST_BATCH_ERROR',
      error: 'Scheduled watchlist batch run failed.',
    });
  }
}

export function createWatchlistMonitorRouter(deps: WatchlistMonitorRouterDeps): Router {
  const router = Router();
  const userMonitorLimiter =
    deps.rateLimiter ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 10,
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

  router.post('/api/watchlists/monitor/batch', (req, res) => {
    void handleWatchlistMonitorBatch(req, res, deps);
  });

  return router;
}
