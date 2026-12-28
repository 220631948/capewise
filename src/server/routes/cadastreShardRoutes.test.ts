/**
 * ============================================================
 * FILE: src/server/routes/cadastreShardRoutes.test.ts
 * PURPOSE:
 *   Unit tests for gated suburb cadastre shard manifest, payload, and bulk
 *   ingestion Express handlers. Verifies fail-closed HTTP 403 enforcement
 *   when COCT_COMMERCIAL_CLEARANCE_APPROVED or HEL-48 Mode A sign-off is false,
 *   and validates cleared serving contracts via dependency injection.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./cadastreShardRoutes.ts
 *   - ../../config/complianceFlags.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  HEL48_PMTILES_BULK_INGESTION_APPROVED,
} from '../../config/complianceFlags.ts';
import {
  COCT_CADASTRE_ATTRIBUTION,
  COCT_CADASTRE_CACHE_POLICY,
  COCT_CADASTRE_SOURCE_LICENSE,
  type SuburbShardManifest,
  type SuburbShardPayload,
} from '../../types/cadastreShards.ts';
import {
  evaluateCadastreShardGate,
  createCadastreShardManifestHandler,
  createCadastreShardPayloadHandler,
  createCadastreShardBulkIngestHandler,
} from './cadastreShardRoutes.ts';

function invokeHandler(
  handler: ReturnType<typeof createCadastreShardManifestHandler>,
  reqOverrides: Partial<Request> = {}
) {
  let statusCode = 200;
  let body: unknown;
  const headers: Record<string, string> = {};

  const req = {
    params: {},
    body: {},
    ...reqOverrides,
  } as unknown as Request;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  return Promise.resolve(handler(req, res, () => {})).then(() => ({
    statusCode,
    body: body as Record<string, unknown>,
    headers,
  }));
}

const SAMPLE_CHECKSUM = 'c'.repeat(64);

const SAMPLE_MANIFEST: SuburbShardManifest = {
  schemaVersion: '1.0.0',
  generatedAt: '2026-12-28T00:00:00Z',
  sourceProvider: 'City of Cape Town',
  sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
  attribution: COCT_CADASTRE_ATTRIBUTION,
  cachePolicy: COCT_CADASTRE_CACHE_POLICY,
  commercialClearanceApproved: true,
  hel48GateMode: 'mode_b_approved',
  shards: [
    {
      shardKey: 'suburb:green-point',
      suburb: 'Green Point',
      version: 1,
      recordCount: 1,
      updatedAt: '2026-12-01T00:00:00Z',
      sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
      checksum: SAMPLE_CHECKSUM,
      payloadUrl: '/api/cadastre/shards/suburb:green-point',
      estimatedBytes: 1024,
    },
  ],
};

const SAMPLE_PAYLOAD: SuburbShardPayload = {
  shardKey: 'suburb:green-point',
  suburb: 'Green Point',
  version: 1,
  recordCount: 1,
  updatedAt: '2026-12-01T00:00:00Z',
  sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
  checksum: SAMPLE_CHECKSUM,
  attribution: COCT_CADASTRE_ATTRIBUTION,
  cachePolicy: COCT_CADASTRE_CACHE_POLICY,
  records: [
    {
      id: 'cct-2045',
      erfNumber: '2045',
      suburb: 'Green Point',
      address: '42 Somerset Road, Green Point',
      zoningCode: 'GR4',
      center: { lng: 18.411, lat: -33.908 },
    },
  ],
};

describe('cadastreShardRoutes compliance gating & serving contract', () => {
  it('keeps compile-time compliance flags closed by default', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(HEL48_PMTILES_BULK_INGESTION_APPROVED, false);

    // Even if runtime env tries to flip true, compile-time false keeps gate closed
    const gate = evaluateCadastreShardGate({
      COCT_COMMERCIAL_CLEARANCE_APPROVED: 'true',
      HEL48_PMTILES_BULK_INGESTION_APPROVED: 'true',
    });
    assert.strictEqual(gate.allowed, false);
    assert.strictEqual(gate.code, 'COMMERCIAL_CLEARANCE_REQUIRED');
  });

  it('enforces HEL-48 Mode A gate even if commercial clearance is simulated true', () => {
    const gate = evaluateCadastreShardGate(
      {
        COCT_COMMERCIAL_CLEARANCE_APPROVED: 'true',
        HEL48_PMTILES_BULK_INGESTION_APPROVED: 'false',
      },
      {
        coctCommercialClearanceApproved: true,
        hel48PmtilesBulkIngestionApproved: false,
      }
    );
    assert.strictEqual(gate.allowed, false);
    assert.strictEqual(gate.code, 'HEL48_MODE_A_GATE_ACTIVE');
  });

  it('fails closed with HTTP 403 across manifest, shard payload, and bulk ingest routes by default', async () => {
    const manifestRes = await invokeHandler(createCadastreShardManifestHandler());
    assert.strictEqual(manifestRes.statusCode, 403);
    assert.strictEqual(manifestRes.body.code, 'COMMERCIAL_CLEARANCE_REQUIRED');
    assert.strictEqual(manifestRes.body.commercialClearanceApproved, false);
    assert.strictEqual(manifestRes.body.fallbackEndpoint, '/api/cct-cadastre');
    assert.strictEqual(manifestRes.body.attribution, COCT_CADASTRE_ATTRIBUTION);

    const payloadRes = await invokeHandler(createCadastreShardPayloadHandler(), {
      params: { shardKey: 'suburb:green-point' },
    });
    assert.strictEqual(payloadRes.statusCode, 403);
    assert.strictEqual(payloadRes.body.code, 'COMMERCIAL_CLEARANCE_REQUIRED');

    const ingestRes = await invokeHandler(createCadastreShardBulkIngestHandler(), {
      body: { suburbs: ['Green Point'] },
    });
    assert.strictEqual(ingestRes.statusCode, 403);
    assert.strictEqual(ingestRes.body.code, 'COMMERCIAL_CLEARANCE_REQUIRED');
  });

  it('serves validated manifest and shard payload with ETag/Cache-Control when gate is cleared', async () => {
    const clearedGate = () => ({
      allowed: true,
      commercialClearanceApproved: true,
      hel48Approved: true,
      code: 'OK' as const,
      message: 'Approved',
    });

    const manifestRes = await invokeHandler(
      createCadastreShardManifestHandler({
        evaluateGate: clearedGate,
        loadManifest: async () => SAMPLE_MANIFEST,
      })
    );
    assert.strictEqual(manifestRes.statusCode, 200);
    assert.strictEqual(manifestRes.headers['cache-control'], 'public, max-age=900');
    assert.strictEqual(manifestRes.body.schemaVersion, '1.0.0');

    // Reject path-traversal shardKey even when cleared
    const invalidKeyRes = await invokeHandler(
      createCadastreShardPayloadHandler({
        evaluateGate: clearedGate,
        loadShardPayload: async () => SAMPLE_PAYLOAD,
      }),
      { params: { shardKey: '../etc/passwd' } }
    );
    assert.strictEqual(invalidKeyRes.statusCode, 400);
    assert.strictEqual(invalidKeyRes.body.code, 'INVALID_SHARD_KEY');

    // Valid shardKey serves validated payload + ETag
    const payloadRes = await invokeHandler(
      createCadastreShardPayloadHandler({
        evaluateGate: clearedGate,
        loadShardPayload: async (key) => (key === 'suburb:green-point' ? SAMPLE_PAYLOAD : null),
      }),
      { params: { shardKey: 'suburb:green-point' } }
    );
    assert.strictEqual(payloadRes.statusCode, 200);
    assert.strictEqual(payloadRes.headers['etag'], `"${SAMPLE_CHECKSUM}"`);
    assert.strictEqual(payloadRes.headers['cache-control'], 'public, max-age=900');
    assert.strictEqual(payloadRes.body.shardKey, 'suburb:green-point');
  });

  it('mounts rate limiting before adminRequireRole on POST /api/cadastre/shards/ingest in server.ts', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const ingestLine = serverSource
      .split('\n')
      .find((line) => line.includes("app.post('/api/cadastre/shards/ingest'"));
    assert.ok(ingestLine, 'Expected POST /api/cadastre/shards/ingest registration in server.ts');
    const limiterIdx = ingestLine.indexOf('adminWriteLimiter');
    const roleIdx = ingestLine.indexOf("adminRequireRole(['super_admin'])");
    assert.ok(limiterIdx !== -1, 'Expected adminWriteLimiter on POST /api/cadastre/shards/ingest');
    assert.ok(roleIdx !== -1, "Expected adminRequireRole(['super_admin']) on POST /api/cadastre/shards/ingest");
    assert.ok(
      limiterIdx < roleIdx,
      'Rate limiter must precede adminRequireRole so authorization checks are rate-limited'
    );
  });
});
