/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handler for GET /api/health. Extracted from server.ts without
 *   changing URL, method, middleware, auth posture, response shape, or log text.
 *
 * RESPONSIBILITIES:
 *   - Return a liveness payload with status, timestamp, mode, and admin readiness on GET /api/health
 *   - Return a fail-closed readiness payload (200 ready / 503 not_ready) on GET /api/ready
 *   - Preserve the existing console log for health checks
 *
 * ARCHITECTURE ROLE:
 *   Low-risk backend route extraction slice (server.ts modularization). Registered
 *   inline in server.ts to preserve middleware/registration order and existing
 *   source-contract tests that assert `app.get('/api/health', ...)` remains present.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler(deps): liveness RequestHandler factory (always HTTP 200)
 *   - createReadyHandler(deps): readiness RequestHandler factory (HTTP 200 or 503)
 *   - registerHealthRoute(app, deps): registers both /api/health and /api/ready
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health or GET /api/ready (no auth)
 *   Output:
 *     - /api/health: JSON { status: 'ok', timestamp, mode, hasAdmin }
 *     - /api/ready: 200 { status: 'ready', checks: { firebaseAdmin: true } }
 *       or 503 { status: 'not_ready', reason }
 *
 * CHANGE NOTES:
 *   - Response contract is stable: { status:'ok', timestamp ISO, mode, hasAdmin }.
 *   - Added fail-closed GET /api/ready probe returning 503 when Firebase Admin is
 *     missing or server shutdown is in progress.
 *   - Routes remain public; do not add requireAuth/adminRequireRole.
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - hasAdmin reflects current adminApp state via injected getter; never expose secrets.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  isShuttingDown?: () => boolean;
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  return (_req, res, _next) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
    });
  };
}

export function createReadyHandler(deps: HealthRouteDependencies): RequestHandler {
  return (_req, res, _next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (deps.isShuttingDown?.()) {
      res.status(503).json({
        status: 'not_ready',
        reason: 'shutting_down',
      });
      return;
    }

    if (!deps.getAdminApp()) {
      res.status(503).json({
        status: 'not_ready',
        reason: 'firebase_admin_not_initialized',
      });
      return;
    }

    res.status(200).json({
      status: 'ready',
      checks: {
        firebaseAdmin: true,
      },
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
  app.get('/api/ready', createReadyHandler(deps));
}
