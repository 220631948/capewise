/**
 * ============================================================
 * FILE: src/server/routes/cadastreShardRoutes.ts
 * PURPOSE:
 *   Gated Express handlers for versioned suburb cadastre shard manifest,
 *   shard payload delivery, and PMTiles bulk ingestion trigger endpoints.
 *   Enforces dual fail-closed compliance gates:
 *     1. COCT_COMMERCIAL_CLEARANCE_APPROVED (compile-time & runtime env)
 *     2. HEL48_PMTILES_BULK_INGESTION_APPROVED (HEL-48 Mode A owner sign-off)
 *
 * RESPONSIBILITIES:
 *   - Fail closed with HTTP 403 whenever COCT_COMMERCIAL_CLEARANCE_APPROVED or
 *     HEL-48 Mode A sign-off is false, directing callers to live /api/cct-cadastre
 *   - Validate shardKey parameters strictly against SUBURB_SHARD_KEY_PATTERN
 *   - Validate manifest and shard payloads before serving
 *   - Preserve City of Cape Town Open Data Portal attribution and cache policies
 *     from docs/data/gods-eye-view-provider-registry.md
 *
 * ARCHITECTURE ROLE:
 *   Server-side route handlers mounted in server.ts alongside
 *   GET /api/tiles/pmtiles/cadastre and GET /api/tiles/cadastre/health.
 *
 * KEY ELEMENTS:
 *   - evaluateCadastreShardGate
 *   - createCadastreShardManifestHandler
 *   - createCadastreShardPayloadHandler
 *   - createCadastreShardBulkIngestHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../config/complianceFlags
 *   - ../../types/cadastreShards
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/cadastre/shards/manifest
 *     GET /api/cadastre/shards/:shardKey
 *     POST /api/cadastre/shards/ingest
 *   Output:
 *     HTTP 403 fail-closed gate payload while clearance/Mode A is closed,
 *     or validated SuburbShardManifest / SuburbShardPayload when cleared.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created fail-closed suburb shard manifest, payload, and
 *     bulk ingestion routes enforcing COCT_COMMERCIAL_CLEARANCE_APPROVED and
 *     HEL-48 Mode A sign-off.
 *
 * AI AGENT NOTES:
 *   - Never relax the fail-closed default: both compile-time constants and
 *     runtime env flags must be true before serving bulk shards or running
 *     bulk PMTiles ingestion.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  HEL48_PMTILES_BULK_INGESTION_APPROVED,
} from '../../config/complianceFlags';
import {
  COCT_CADASTRE_ATTRIBUTION,
  COCT_CADASTRE_CACHE_POLICY,
  COCT_CADASTRE_SOURCE_LICENSE,
  isValidSuburbShardKey,
  parseSuburbShardManifest,
  parseSuburbShardPayload,
  type SuburbShardManifest,
  type SuburbShardPayload,
} from '../../types/cadastreShards';

export interface CadastreShardGateState {
  allowed: boolean;
  commercialClearanceApproved: boolean;
  hel48Approved: boolean;
  code: 'OK' | 'COMMERCIAL_CLEARANCE_REQUIRED' | 'HEL48_MODE_A_GATE_ACTIVE';
  message: string;
}

export interface CadastreShardRouteDeps {
  /** Optional gate override for deterministic unit tests. Production always uses evaluateCadastreShardGate(). */
  evaluateGate?: () => CadastreShardGateState;
  /** Optional manifest provider used only when gate.allowed === true. */
  loadManifest?: () => Promise<SuburbShardManifest | null>;
  /** Optional shard payload provider used only when gate.allowed === true. */
  loadShardPayload?: (shardKey: string) => Promise<SuburbShardPayload | null>;
  /** Optional bulk ingestion trigger used only when gate.allowed === true. */
  triggerBulkIngest?: (params: { suburbs?: string[]; dryRun?: boolean }) => Promise<{ jobId: string; status: string }>;
}

/**
 * Evaluates both compile-time and runtime commercial clearance + HEL-48 Mode A gates.
 * Fails closed whenever either compile-time constant or runtime env flag is false.
 */
export function evaluateCadastreShardGate(
  env: Record<string, string | undefined> = process.env,
  compileTimeFlags: {
    coctCommercialClearanceApproved?: boolean;
    hel48PmtilesBulkIngestionApproved?: boolean;
  } = {}
): CadastreShardGateState {
  const compileCommercial =
    compileTimeFlags.coctCommercialClearanceApproved ?? Boolean(COCT_COMMERCIAL_CLEARANCE_APPROVED);
  const compileHel48 =
    compileTimeFlags.hel48PmtilesBulkIngestionApproved ?? Boolean(HEL48_PMTILES_BULK_INGESTION_APPROVED);

  const commercialClearanceApproved =
    compileCommercial && env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true';
  const hel48Approved =
    compileHel48 && env.HEL48_PMTILES_BULK_INGESTION_APPROVED === 'true';

  if (!commercialClearanceApproved) {
    return {
      allowed: false,
      commercialClearanceApproved: false,
      hel48Approved,
      code: 'COMMERCIAL_CLEARANCE_REQUIRED',
      message:
        'Bulk suburb cadastre shards are disabled pending written City of Cape Town IKM, DM, and Webmaster commercial redistribution clearance. Use live /api/cct-cadastre lookups instead.',
    };
  }

  if (!hel48Approved) {
    return {
      allowed: false,
      commercialClearanceApproved: true,
      hel48Approved: false,
      code: 'HEL48_MODE_A_GATE_ACTIVE',
      message:
        'PMTiles bulk cadastre ingestion and suburb shard publishing remain in research/specification mode pending explicit owner sign-off.',
    };
  }

  return {
    allowed: true,
    commercialClearanceApproved: true,
    hel48Approved: true,
    code: 'OK',
    message: 'Commercial clearance and bulk ingestion gates approved.',
  };
}

function buildGateBlockedPayload(gate: CadastreShardGateState) {
  return {
    error: gate.message,
    code: gate.code,
    commercialClearanceApproved: gate.commercialClearanceApproved,
    hel48GateMode: gate.hel48Approved ? 'mode_b_approved' : 'mode_a_research_only',
    fallbackEndpoint: '/api/cct-cadastre',
    sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
    attribution: COCT_CADASTRE_ATTRIBUTION,
    cachePolicy: COCT_CADASTRE_CACHE_POLICY,
  };
}

export function createCadastreShardManifestHandler(
  deps: CadastreShardRouteDeps = {}
): RequestHandler {
  const checkGate = deps.evaluateGate ?? (() => evaluateCadastreShardGate());

  return async (_req, res) => {
    const gate = checkGate();
    if (!gate.allowed) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json(buildGateBlockedPayload(gate));
      return;
    }

    if (!deps.loadManifest) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Suburb shard manifest store is not configured.',
        code: 'SHARD_MANIFEST_UNAVAILABLE',
      });
      return;
    }

    try {
      const rawManifest = await deps.loadManifest();
      if (!rawManifest) {
        res.status(404).json({
          error: 'Suburb shard manifest not found.',
          code: 'SHARD_MANIFEST_NOT_FOUND',
        });
        return;
      }

      const parsed = parseSuburbShardManifest(rawManifest);
      if (parsed.ok === false) {
        res.status(503).json({
          error: parsed.message,
          code: parsed.code,
        });
        return;
      }

      res.setHeader('Cache-Control', 'public, max-age=900');
      res.json(parsed.value);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load suburb shard manifest';
      res.status(503).json({ error: message, code: 'SHARD_MANIFEST_ERROR' });
    }
  };
}

export function createCadastreShardPayloadHandler(
  deps: CadastreShardRouteDeps = {}
): RequestHandler {
  const checkGate = deps.evaluateGate ?? (() => evaluateCadastreShardGate());

  return async (req, res) => {
    const gate = checkGate();
    if (!gate.allowed) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json(buildGateBlockedPayload(gate));
      return;
    }

    const shardKey = typeof req.params.shardKey === 'string' ? req.params.shardKey : '';
    if (!isValidSuburbShardKey(shardKey)) {
      res.status(400).json({
        error: 'Invalid shardKey format. Expected suburb:<lowercase-slug>.',
        code: 'INVALID_SHARD_KEY',
      });
      return;
    }

    if (!deps.loadShardPayload) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error: 'Suburb shard payload store is not configured.',
        code: 'SHARD_STORE_UNAVAILABLE',
      });
      return;
    }

    try {
      const rawPayload = await deps.loadShardPayload(shardKey);
      if (!rawPayload) {
        res.status(404).json({
          error: `Suburb shard "${shardKey}" not found.`,
          code: 'SHARD_NOT_FOUND',
        });
        return;
      }

      const parsed = parseSuburbShardPayload(rawPayload);
      if (parsed.ok === false) {
        res.status(503).json({
          error: parsed.message,
          code: parsed.code,
        });
        return;
      }

      res.setHeader('Cache-Control', 'public, max-age=900');
      res.setHeader('ETag', `"${parsed.value.checksum}"`);
      res.json(parsed.value);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load suburb shard payload';
      res.status(503).json({ error: message, code: 'SHARD_PAYLOAD_ERROR' });
    }
  };
}

export function createCadastreShardBulkIngestHandler(
  deps: CadastreShardRouteDeps = {}
): RequestHandler {
  const checkGate = deps.evaluateGate ?? (() => evaluateCadastreShardGate());

  return async (req, res) => {
    const gate = checkGate();
    if (!gate.allowed) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json(buildGateBlockedPayload(gate));
      return;
    }

    if (!deps.triggerBulkIngest) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(501).json({
        error: 'PMTiles bulk ingestion pipeline is not provisioned in this environment.',
        code: 'BULK_INGEST_NOT_PROVISIONED',
      });
      return;
    }

    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        suburbs?: unknown;
        dryRun?: unknown;
      };
      const suburbs = Array.isArray(body.suburbs)
        ? body.suburbs.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : undefined;
      const dryRun = body.dryRun === true;

      const job = await deps.triggerBulkIngest({ suburbs, dryRun });
      res.status(202).json(job);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Bulk ingestion request failed';
      res.status(500).json({ error: message, code: 'BULK_INGEST_ERROR' });
    }
  };
}
