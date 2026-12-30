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
import type { ValhallaHealthStatus } from '../../services/urban/ValhallaNetworkProvider';

export type RoutingHealthStatus = ValhallaHealthStatus;

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  checkRoutingHealth?: () => Promise<RoutingHealthStatus> | RoutingHealthStatus;
  routingHealthTimeoutMs?: number;
}

const DEFAULT_ROUTING_HEALTH_TIMEOUT_MS = 1000;

async function resolveRoutingHealthWithTimeout(
  probe: Promise<RoutingHealthStatus>,
  timeoutMs: number
): Promise<RoutingHealthStatus> {
  const startMs = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      probe,
      new Promise<RoutingHealthStatus>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            healthy: false,
            networkVersion: 'unknown',
            engineVersion: null,
            latencyMs: Date.now() - startMs,
            reason: `Routing health probe exceeded ${timeoutMs}ms timeout.`
          });
        }, timeoutMs);
      })
    ]);
  } catch (error) {
    return {
      healthy: false,
      networkVersion: 'unknown',
      engineVersion: null,
      latencyMs: Date.now() - startMs,
      reason: error instanceof Error ? error.message : 'Routing health probe failed.'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function'
  );
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  const timeoutMs =
    typeof deps.routingHealthTimeoutMs === 'number' &&
    Number.isFinite(deps.routingHealthTimeoutMs) &&
    deps.routingHealthTimeoutMs > 0
      ? deps.routingHealthTimeoutMs
      : DEFAULT_ROUTING_HEALTH_TIMEOUT_MS;

  return (_req, res) => {
    console.log(`[HEALTH] Check requested. Status: ok`);
    const basePayload = {
      status: 'ok' as const,
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin: !!deps.getAdminApp(),
    };

    if (!deps.checkRoutingHealth) {
      res.json(basePayload);
      return;
    }

    let resultOrPromise: Promise<RoutingHealthStatus> | RoutingHealthStatus;
    try {
      resultOrPromise = deps.checkRoutingHealth();
    } catch (error) {
      res.json({
        ...basePayload,
        routing: {
          healthy: false,
          networkVersion: 'unknown',
          engineVersion: null,
          latencyMs: 0,
          reason: error instanceof Error ? error.message : 'Routing health probe failed.'
        }
      });
      return;
    }

    if (!isPromiseLike(resultOrPromise)) {
      res.json({
        ...basePayload,
        routing: resultOrPromise,
      });
      return;
    }

    return resolveRoutingHealthWithTimeout(resultOrPromise, timeoutMs).then((routing) => {
      res.json({
        ...basePayload,
        routing,
      });
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
}
