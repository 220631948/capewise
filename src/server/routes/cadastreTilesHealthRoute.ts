/**
 * ============================================================
 * FILE: src/server/routes/cadastreTilesHealthRoute.ts
 * PURPOSE:
 *   Handlers for GET /api/tiles/cadastre/health and GET /api/tiles/cadastre/meta.
 *   Validates cadastral PMTiles configuration in memory via
 *   resolveCadastrePmtilesConfig(env) instead of returning mock PmtilesCadastreService
 *   success payloads.
 *
 * RESPONSIBILITIES:
 *   - Validate PMTiles kill switch, manifest JSON, and public base URL in memory
 *   - Return HTTP 200 { healthy: true, ... } or HTTP 503 { healthy: false, code, error }
 *   - Derive /api/tiles/cadastre/meta from the validated descriptor with layer
 *     `properties` and manifest zoom bounds (8-15), or HTTP 503 when invalid/unavailable
 *   - Never issue outbound Azure Blob requests or leak storage credentials/secrets
 *
 * ARCHITECTURE ROLE:
 *   Public rate-limited route handlers mounted behind `planningLimiter` in server.ts.
 *
 * KEY ELEMENTS:
 *   - CadastreTilesRouteDeps
 *   - createCadastreTilesHealthHandler
 *   - createCadastreTilesMetaHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/tiles/pmtilesDescriptor (resolveCadastrePmtilesConfig)
 *   - ../../types/cadastreTiles (PMTILES_COCT_BOUNDS, PmtilesMetadata)
 *
 * DATA FLOW:
 *   Input: GET /api/tiles/cadastre/health | /api/tiles/cadastre/meta (planningLimiter in server.ts)
 *   Output: JSON 200 descriptor-derived payload or 503 unavailable/invalid payload
 *
 * CHANGE NOTES:
 *   - Validates manifest and public base URL configuration in memory only; does
 *     NOT probe remote Azure Blob reachability. Operators must still run
 *     `npm run smoke:pmtiles` to verify blob HTTP Range availability.
 *   - planningLimiter remains in server.ts registration; do not add auth.
 *
 * AI AGENT NOTES:
 *   - Keep env injectable for unit tests; never touch network or leak env secrets.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { resolveCadastrePmtilesConfig } from '../../services/tiles/pmtilesDescriptor';
import { buildCadastreMetadataFromDescriptor } from '../../services/spatial/pmtilesCadastreService';

export interface CadastreTilesRouteDeps {
  env?: Record<string, string | undefined>;
}

const CONFIG_ONLY_HEALTH_NOTE =
  'Validates PMTiles manifest and public base URL configuration in memory only; does not probe remote Azure Blob reachability. Run `npm run smoke:pmtiles` to verify blob HTTP Range availability.';

export function createCadastreTilesHealthHandler(
  deps: CadastreTilesRouteDeps = {},
): RequestHandler {
  return (_req, res, _next) => {
    const config = resolveCadastrePmtilesConfig(deps.env ?? process.env);
    if ('code' in config) {
      res.status(503).json({
        healthy: false,
        code: config.code,
        error: config.message,
        probeMode: 'config-only',
        note: CONFIG_ONLY_HEALTH_NOTE,
      });
      return;
    }

    res.status(200).json({
      healthy: true,
      tileType: 'mvt',
      layerId: config.descriptor.layerId,
      minzoom: config.descriptor.minzoom,
      maxzoom: config.descriptor.maxzoom,
      featureCount: config.descriptor.featureCount,
      sourceRetrievedAt: config.descriptor.sourceRetrievedAt,
      probeMode: 'config-only',
      note: CONFIG_ONLY_HEALTH_NOTE,
    });
  };
}

export function createCadastreTilesMetaHandler(
  deps: CadastreTilesRouteDeps = {},
): RequestHandler {
  return (_req, res, _next) => {
    const config = resolveCadastrePmtilesConfig(deps.env ?? process.env);
    if ('code' in config) {
      res.status(503).json({
        code: config.code,
        error: config.message,
      });
      return;
    }

    res.status(200).json(buildCadastreMetadataFromDescriptor(config.descriptor));
  };
}
