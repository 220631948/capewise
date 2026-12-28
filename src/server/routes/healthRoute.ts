/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handler for GET /api/health. Extracted from server.ts without
 *   changing URL, method, middleware, auth posture, response shape, or log text.
 *
 * RESPONSIBILITIES:
 *   - Return a liveness payload with status, timestamp, mode, and admin readiness
 *   - Preserve the existing console log for health checks
 *
 * ARCHITECTURE ROLE:
 *   Low-risk backend route extraction slice (server.ts modularization). Registered
 *   inline in server.ts to preserve middleware/registration order and existing
 *   source-contract tests that assert `app.get('/api/health', ...)` remains present.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler(getAdminApp): RequestHandler factory
 *   - registerHealthRoute(app, deps): explicit registration helper (optional)
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health (no auth)
 *   Output: JSON { status, timestamp, mode, hasAdmin }
 *
 * CHANGE NOTES:
 *   - Response contract is stable: { status:'ok', timestamp ISO, mode, hasAdmin }.
 *   - Route remains public; do not add requireAuth/adminRequireRole.
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - hasAdmin reflects current adminApp state via injected getter; never expose secrets.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import { isServerSentryEnabled, resolveServerSentryRelease } from '../sentry';

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  getTelemetryEnabled?: () => boolean;
  getRelease?: () => string;
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  return (_req, res, _next) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    const telemetryEnabled = deps.getTelemetryEnabled
      ? deps.getTelemetryEnabled()
      : isServerSentryEnabled();
    const release = deps.getRelease
      ? deps.getRelease()
      : resolveServerSentryRelease();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
      telemetryEnabled,
      release,
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
}
