/**
 * ============================================================
 * FILE: src/server/routes/accessibilityHealthRoute.ts
 * PURPOSE:
 *   Dedicated readiness handler for GET /api/accessibility/health.
 *   Reports live Valhalla pedestrian routing reachability (via
 *   ValhallaNetworkProvider.checkHealth()) and LocalAmenityCatalog
 *   metadata without blocking the public GET /api/health liveness probe.
 *
 * RESPONSIBILITIES:
 *   - Probe ValhallaNetworkProvider.checkHealth() when configured
 *   - Surface misconfigured VALHALLA_ROUTING_URL startup failures as HTTP 503
 *   - Report LocalAmenityCatalog version, refreshedAt, amenityCount, and snapshotLoaded
 *   - Return HTTP 200 when healthy (or unconfigured fail-closed) and HTTP 503 when configured routing is unhealthy
 *
 * ARCHITECTURE ROLE:
 *   Mounted behind mapsLimiter in server.ts alongside POST /api/accessibility/scorecard.
 *
 * KEY ELEMENTS:
 *   - AccessibilityHealthDeps
 *   - AccessibilityHealthResponse
 *   - createAccessibilityHealthHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/urban/ValhallaNetworkProvider (ValhallaHealthStatus)
 *   - ../../services/urban/LocalAmenityCatalog (LocalAmenityCatalog)
 *   - ../accessibilityServiceFactory (AccessibilityStartupMetadata)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/accessibility/health
 *   Output: JSON { healthy, routing, catalog } with HTTP 200 or 503
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 to expose pedestrian routing and amenity catalog readiness.
 *
 * AI AGENT NOTES:
 *   - Keep routingProvider and amenityCatalog injectable for unit testing.
 *   - Never expose raw VALHALLA_ROUTING_URL secrets or internal credentials in the payload.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { ValhallaHealthStatus } from '../../services/urban/ValhallaNetworkProvider';
import type { LocalAmenityCatalog } from '../../services/urban/LocalAmenityCatalog';
import type { AccessibilityStartupMetadata } from '../accessibilityServiceFactory';

export interface AccessibilityRoutingHealthProbe {
  checkHealth: (timeoutMs?: number) => Promise<ValhallaHealthStatus>;
}

export interface AccessibilityHealthDeps {
  routingProvider: AccessibilityRoutingHealthProbe | null;
  amenityCatalog: Pick<LocalAmenityCatalog, 'getVersion' | 'getRefreshedAt' | 'getSize'>;
  startupMetadata: Pick<
    AccessibilityStartupMetadata,
    'routingConfigured' | 'routingConfigError' | 'networkVersion' | 'catalogSnapshotLoaded'
  >;
}

export interface AccessibilityHealthResponse {
  healthy: boolean;
  routing: {
    configured: boolean;
    healthy: boolean;
    networkVersion: string;
    engineVersion: string | null;
    latencyMs: number | null;
    reason: string | null;
  };
  catalog: {
    version: string;
    refreshedAt: string;
    amenityCount: number;
    snapshotLoaded: boolean;
  };
}

export function createAccessibilityHealthHandler(deps: AccessibilityHealthDeps): RequestHandler {
  return async (_req, res) => {
    const catalog = {
      version: deps.amenityCatalog.getVersion(),
      refreshedAt: deps.amenityCatalog.getRefreshedAt(),
      amenityCount: deps.amenityCatalog.getSize(),
      snapshotLoaded: deps.startupMetadata.catalogSnapshotLoaded,
    };

    if (deps.routingProvider) {
      try {
        const probe = await deps.routingProvider.checkHealth();
        const payload: AccessibilityHealthResponse = {
          healthy: probe.healthy,
          routing: {
            configured: true,
            healthy: probe.healthy,
            networkVersion: probe.networkVersion,
            engineVersion: probe.engineVersion,
            latencyMs: probe.latencyMs,
            reason: probe.reason ?? null,
          },
          catalog,
        };
        res.status(probe.healthy ? 200 : 503).json(payload);
        return;
      } catch (err: unknown) {
        const reason =
          process.env.NODE_ENV === 'production'
            ? 'Routing health probe failed.'
            : err instanceof Error
              ? err.message
              : 'Routing health probe failed.';
        const payload: AccessibilityHealthResponse = {
          healthy: false,
          routing: {
            configured: true,
            healthy: false,
            networkVersion: deps.startupMetadata.networkVersion,
            engineVersion: null,
            latencyMs: null,
            reason,
          },
          catalog,
        };
        res.status(503).json(payload);
        return;
      }
    }

    if (deps.startupMetadata.routingConfigured) {
      const payload: AccessibilityHealthResponse = {
        healthy: false,
        routing: {
          configured: true,
          healthy: false,
          networkVersion: deps.startupMetadata.networkVersion,
          engineVersion: null,
          latencyMs: null,
          reason:
            deps.startupMetadata.routingConfigError ??
            'Routing provider failed startup configuration.',
        },
        catalog,
      };
      res.status(503).json(payload);
      return;
    }

    const payload: AccessibilityHealthResponse = {
      healthy: true,
      routing: {
        configured: false,
        healthy: false,
        networkVersion: deps.startupMetadata.networkVersion,
        engineVersion: null,
        latencyMs: null,
        reason: 'Routing provider is not configured.',
      },
      catalog,
    };
    res.status(200).json(payload);
  };
}
