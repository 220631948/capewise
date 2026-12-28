/**
 * ============================================================
 * FILE: src/server/routes/cadastreTilesHealthRoute.ts
 * PURPOSE:
 *   Handler for GET /api/tiles/cadastre/health. Extracted from server.ts without
 *   changing URL, middleware, auth posture, response shapes, or status codes.
 *
 * RESPONSIBILITIES:
 *   - Probe PMTiles cadastre header via injected service factory
 *   - Return { healthy:true, tileType, rootDirectoryLength } or 503 { healthy:false, error }
 *
 * ARCHITECTURE ROLE:
 *   Low-risk server.ts route extraction slice; registered inline in server.ts to
 *   preserve registration/middleware order and any source-contract assertions.
 *
 * KEY ELEMENTS:
 *   - CadastreTilesHealthDeps.createService
 *   - createCadastreTilesHealthHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *
 * DATA FLOW:
 *   Input: GET /api/tiles/cadastre/health (planningLimiter applied at mount in server.ts)
 *   Output: JSON 200 healthy payload or 503 unhealthy payload
 *
 * CHANGE NOTES:
 *   - Error path uses HTTP 503 with { healthy:false, error: message } (existing contract).
 *   - planningLimiter remains in server.ts registration; do not add auth.
 *
 * AI AGENT NOTES:
 *   - Keep service construction injectable for characterization tests.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { HealthRegistry } from '../health/healthRegistry.ts';

export interface CadastreTilesHealthHeader {
  tileType: unknown;
  rootDirectoryLength: unknown;
}

export interface CadastreTilesHealthDeps {
  createService?: () => { getHeader: () => Promise<CadastreTilesHealthHeader> };
  healthRegistry?: HealthRegistry;
}

export function createCadastreTilesHealthHandler(deps: CadastreTilesHealthDeps): RequestHandler {
  return async (_req, res) => {
    if (deps.healthRegistry?.hasProbe('cadastreTiles')) {
      const report = await deps.healthRegistry.runProbe('cadastreTiles');
      if (report.healthy) {
        res.json({
          healthy: true,
          tileType: report.meta?.tileType,
          rootDirectoryLength: report.meta?.rootDirectoryLength,
        });
        return;
      }
      const message =
        report.internalError instanceof Error
          ? report.internalError.message
          : report.reason || 'Unknown error';
      res.status(503).json({ healthy: false, error: message });
      return;
    }

    try {
      if (!deps.createService) {
        res.status(503).json({ healthy: false, error: 'Cadastre tile service not configured' });
        return;
      }
      const service = deps.createService();
      const header = await service.getHeader();
      res.json({ healthy: true, tileType: header.tileType, rootDirectoryLength: header.rootDirectoryLength });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      res.status(503).json({ healthy: false, error: message });
    }
  };
}
