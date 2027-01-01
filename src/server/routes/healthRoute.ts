/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handler for GET /api/health. Extracted from server.ts without
 *   changing URL, method, middleware, auth posture, response shape, or log text.
 *
 * RESPONSIBILITIES:
 *   - Return a liveness payload with status, timestamp, mode, and admin readiness
 *   - Optionally include bounded Valhalla routing sidecar health status
 *   - Preserve the existing console log for health checks
 *
 * ARCHITECTURE ROLE:
 *   Low-risk backend route extraction slice (server.ts modularization). Registered
 *   inline in server.ts to preserve middleware/registration order and existing
 *   source-contract tests that assert `app.get('/api/health', ...)` remains present.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler(deps): RequestHandler factory
 *   - registerHealthRoute(app, deps): explicit registration helper
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *   - ValhallaHealthStatus (type-only)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/health (no auth)
 *   Output: JSON { status, timestamp, mode, hasAdmin, routing? }
 *
 * CHANGE NOTES:
 *   - Response contract preserves { status:'ok', timestamp ISO, mode, hasAdmin }.
 *   - When checkRoutingHealth is provided, attaches bounded `routing` status without
 *     failing container liveness (HTTP 200, status:'ok').
 *   - Route remains public; do not add requireAuth/adminRequireRole.
 *
 * AI AGENT NOTES:
 *   - Keep registration position in server.ts unchanged.
 *   - hasAdmin reflects current adminApp state via injected getter; never expose secrets.
 *   - Keep synchronous response path when checkRoutingHealth is omitted.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { ValhallaHealthStatus } from '../../services/urban/ValhallaNetworkProvider';
import type { AccessibilityHealthMonitor } from '../accessibilityHealthMonitor';

export const DEFAULT_ROUTING_HEALTH_TIMEOUT_MS = 500;

export interface RoutingHealthSummary {
  configured: boolean;
  healthy: boolean;
  networkVersion: string | null;
  engineVersion: string | null;
  latencyMs: number | null;
  reason?: string;
}

export interface HealthRouteDependencies {
  getAdminApp: () => App | null;
  getAccessibilityHealthMonitor?: () => AccessibilityHealthMonitor | null;
  checkRoutingHealth?: () => Promise<ValhallaHealthStatus | null>;
  routingHealthTimeoutMs?: number;
}

async function resolveBoundedRoutingHealth(
  checkRoutingHealth: () => Promise<ValhallaHealthStatus | null>,
  timeoutMs: number
): Promise<RoutingHealthSummary> {
  const startMs = Date.now();
  const boundedTimeoutMs = Math.max(1, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const status = await Promise.race<ValhallaHealthStatus | null>([
      checkRoutingHealth(),
      new Promise<ValhallaHealthStatus>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            healthy: false,
            networkVersion: '',
            engineVersion: null,
            latencyMs: Date.now() - startMs,
            reason: `Routing health probe exceeded ${boundedTimeoutMs}ms bound.`,
          });
        }, boundedTimeoutMs);
      }),
    ]);

    if (!status) {
      return {
        configured: false,
        healthy: false,
        networkVersion: null,
        engineVersion: null,
        latencyMs: null,
        reason: 'Routing provider is not configured.',
      };
    }

    return {
      configured: true,
      healthy: status.healthy,
      networkVersion: status.networkVersion || null,
      engineVersion: status.engineVersion,
      latencyMs: status.latencyMs,
      ...(status.reason ? { reason: status.reason } : {}),
    };
  } catch (error) {
    return {
      configured: true,
      healthy: false,
      networkVersion: null,
      engineVersion: null,
      latencyMs: Date.now() - startMs,
      reason: error instanceof Error ? error.message : 'Routing health probe failed.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  const { getAdminApp, checkRoutingHealth } = deps;
  const routingHealthTimeoutMs =
    deps.routingHealthTimeoutMs ?? DEFAULT_ROUTING_HEALTH_TIMEOUT_MS;

  if (!checkRoutingHealth) {
    return (_req, res) => {
      console.log(`[HEALTH] Check requested. Status: ok`);
      res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        mode: process.env.NODE_ENV,
        hasAdmin: !!getAdminApp(),
      });
    };
  }

  return (_req, res) => {
    void resolveBoundedRoutingHealth(checkRoutingHealth, routingHealthTimeoutMs).then(
      (routing) => {
        console.log(
          `[HEALTH] Check requested. Status: ok (routing: ${routing.configured ? (routing.healthy ? 'healthy' : 'unhealthy') : 'unconfigured'})`
        );
        res.json({
          status: 'ok',
          timestamp: new Date().toISOString(),
          mode: process.env.NODE_ENV,
          hasAdmin: !!getAdminApp(),
          routing,
        });
      }
    );
  };
}

export function createReadinessHandler(deps: HealthRouteDependencies): RequestHandler {
  return async (_req, res) => {
    const hasAdmin = !!deps.getAdminApp();
    const monitor = deps.getAccessibilityHealthMonitor?.() ?? null;
    const accessibility = monitor ? await monitor.getReadiness() : null;
    const ready = accessibility ? accessibility.ready : true;
    const degraded = accessibility ? accessibility.degraded : false;
    const status = !ready ? 'unhealthy' : degraded ? 'degraded' : 'ok';

    res.status(ready ? 200 : 503).json({
      status,
      ready,
      degraded,
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      hasAdmin,
      accessibility,
    });
  };
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  app.get('/api/health', createHealthHandler(deps));
  app.get('/api/health/ready', createReadinessHandler(deps));
}
