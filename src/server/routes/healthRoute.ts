/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.ts
 * PURPOSE:
 *   Express handlers for GET /api/live (process liveness), GET /api/ready
 *   (fail-closed dependency readiness), and GET /api/health (aggregate health)
 *   backed by the unified HealthRegistry.
 *
 * RESPONSIBILITIES:
 *   - GET /api/live: fast process-only liveness check (HTTP 200 while alive)
 *   - GET /api/ready: cached dependency readiness check returning HTTP 503
 *     when any required dependency fails or shutdown draining begins
 *   - GET /api/health: aggregate health check returning unified status payload,
 *     failing closed with HTTP 503 when draining or in production when unready
 *   - Keep all health endpoints public (no auth) and free of secrets
 *
 * ARCHITECTURE ROLE:
 *   Registered unconditionally in server.ts before dev/prod middleware so
 *   platform routing, CI pipelines, and frontend status monitors share one
 *   source of truth.
 *
 * KEY ELEMENTS:
 *   - createLivenessHandler, createReadinessHandler, createHealthHandler
 *   - registerHealthRoutes, registerHealthRoute (backwards-compatible alias)
 *
 * DEPENDENCIES:
 *   - express (Express, RequestHandler)
 *   - firebase-admin/app (App type)
 *   - ../health/healthRegistry.ts (HealthRegistry, createDefaultHealthRegistry)
 *
 * DATA FLOW:
 *   Input: HTTP GET /api/live | /api/ready | /api/health (no auth)
 *   Output: Sanitized JSON payload with HTTP 200 or 503 status
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Unified under HealthRegistry; added /api/live and /api/ready;
 *     /api/ready and production /api/health now fail closed with HTTP 503 when
 *     required dependencies fail or draining starts.
 *
 * AI AGENT NOTES:
 *   - Keep all three routes public; do not add requireAuth/adminRequireRole.
 *   - Never include raw exception messages, stack traces, or secrets in responses.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import {
  createDefaultHealthRegistry,
  type HealthRegistry,
} from '../health/healthRegistry.ts';

export interface HealthRouteDependencies {
  healthRegistry?: HealthRegistry;
  getAdminApp?: () => App | null;
  getDb?: () => any;
  createCadastreService?: () => {
    getHeader: () => Promise<{ tileType: unknown; rootDirectoryLength: unknown }>;
  };
  /** Override production detection (defaults to process.env.NODE_ENV === 'production'). */
  isProduction?: () => boolean;
}

function resolveHealthRegistry(deps: HealthRouteDependencies): HealthRegistry {
  if (deps.healthRegistry) {
    return deps.healthRegistry;
  }
  return createDefaultHealthRegistry({
    getAdminApp: deps.getAdminApp ?? (() => null),
    getDb: deps.getDb,
    createCadastreService: deps.createCadastreService,
  });
}

function resolveIsProduction(deps: HealthRouteDependencies): boolean {
  if (deps.isProduction) {
    return deps.isProduction();
  }
  return process.env.NODE_ENV === 'production';
}

export function createLivenessHandler(deps: HealthRouteDependencies = {}): RequestHandler {
  const registry = deps.healthRegistry;
  return (_req, res) => {
    res.status(200).json({
      status: 'alive',
      timestamp: new Date().toISOString(),
      mode: process.env.NODE_ENV,
      uptimeSeconds: Math.floor(process.uptime()),
      draining: registry ? registry.isDraining() : false,
    });
  };
}

export function createReadinessHandler(deps: HealthRouteDependencies): RequestHandler {
  const registry = resolveHealthRegistry(deps);
  return async (_req, res) => {
    const summary = await registry.evaluateReadiness();
    const statusCode = summary.ready ? 200 : 503;
    res.status(statusCode).json(summary);
  };
}

export function createHealthHandler(deps: HealthRouteDependencies): RequestHandler {
  const registry = resolveHealthRegistry(deps);
  return async (_req, res) => {
    const summary = await registry.evaluateReadiness();
    const failClosed = summary.draining || (resolveIsProduction(deps) && !summary.ready);
    const statusCode = failClosed ? 503 : 200;
    console.log(`[HEALTH] Check requested. Status: ${summary.status} (ready=${summary.ready}, http=${statusCode})`);
    res.status(statusCode).json(summary);
  };
}

export function registerHealthRoutes(app: Express, deps: HealthRouteDependencies): void {
  const registry = resolveHealthRegistry(deps);
  const sharedDeps: HealthRouteDependencies = {
    ...deps,
    healthRegistry: registry,
  };
  app.get('/api/live', createLivenessHandler(sharedDeps));
  app.get('/api/ready', createReadinessHandler(sharedDeps));
  app.get('/api/health', createHealthHandler(sharedDeps));
}

export function registerHealthRoute(app: Express, deps: HealthRouteDependencies): void {
  registerHealthRoutes(app, deps);
}
