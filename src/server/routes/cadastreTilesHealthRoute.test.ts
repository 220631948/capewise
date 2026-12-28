/**
 * ============================================================
 * FILE: src/server/routes/cadastreTilesHealthRoute.test.ts
 * PURPOSE:
 *   Regression tests for descriptor-gated GET /api/tiles/cadastre/health
 *   and GET /api/tiles/cadastre/meta handlers.
 *
 * RESPONSIBILITIES:
 *   - Assert HTTP 503 when PMTiles is disabled, manifest is absent, or config is invalid
 *   - Assert HTTP 200 { healthy: true } and config-only probe documentation when valid
 *   - Assert /api/tiles/cadastre/meta derives layer `properties` and manifest zoom bounds (8-15)
 *   - Assert no storage secrets leak into responses and routes stay behind planningLimiter
 *
 * ARCHITECTURE ROLE:
 *   Safety net ensuring health and metadata never return false-healthy mock payloads.
 *
 * KEY ELEMENTS:
 *   - createCadastreTilesHealthHandler
 *   - createCadastreTilesMetaHandler
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs
 *   - ./cadastreTilesHealthRoute
 *
 * DATA FLOW:
 *   Input: injected env objects + mock Express res
 *   Output: asserted status codes and JSON contracts
 *
 * AI AGENT NOTES:
 *   - Keep injectable; never touch PMTiles/network in unit tests.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  createCadastreTilesHealthHandler,
  createCadastreTilesMetaHandler,
} from './cadastreTilesHealthRoute.ts';

const VALID_MANIFEST = {
  schemaVersion: '1.0.0',
  layerId: 'coct-cadastre',
  archive: 'coct-cadastre-v2026-11-04.pmtiles',
  sha256: 'a'.repeat(64),
  bytes: 1024,
  featureCount: 851345,
  counts: { fetched: 851345, valid: 851345, rejected: 0 },
  source: {
    name: 'City of Cape Town Property/FeatureServer layer 0',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
    layerId: 0,
    retrievedAt: '2026-11-04T12:00:00.000Z',
    copyrightText: 'City of Cape Town',
    licenceBasis: 'CoCT Open Data Policy 27781 + SDI Act',
  },
  attribution: 'City of Cape Town — Corporate GIS Cadastre',
  minzoom: 8,
  maxzoom: 15,
  tileType: 'mvt',
  crs: 'EPSG:4326',
  build: { tool: 'tippecanoe', version: 'v2.53.0' },
};

const VALID_BASE_URL = 'https://capewisefddev.blob.core.windows.net/tiles/';

function makeRes() {
  const result: { statusCode?: number; body?: unknown } = {};
  return {
    result,
    res: {
      status(code: number) {
        result.statusCode = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  };
}

test('cadastre tiles health and meta return 503 when disabled, absent, or invalid', () => {
  const cases: Array<[string, Record<string, string | undefined>, string]> = [
    ['disabled', {}, 'PMTILES_DISABLED'],
    ['absent manifest', { PMTILES_CADASTRE_ENABLED: 'true' }, 'PMTILES_MANIFEST_ABSENT'],
    [
      'invalid json',
      {
        PMTILES_CADASTRE_ENABLED: 'true',
        PMTILES_CADASTRE_MANIFEST: '{bad-json',
        PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
      },
      'PMTILES_CONFIG_INVALID',
    ],
    [
      'placeholder zero digest manifest',
      {
        PMTILES_CADASTRE_ENABLED: 'true',
        PMTILES_CADASTRE_MANIFEST: JSON.stringify({ ...VALID_MANIFEST, sha256: '0'.repeat(64) }),
        PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
      },
      'PMTILES_CONFIG_INVALID',
    ],
    [
      'invalid http base url',
      {
        PMTILES_CADASTRE_ENABLED: 'true',
        PMTILES_CADASTRE_MANIFEST: JSON.stringify(VALID_MANIFEST),
        PMTILES_CADASTRE_PUBLIC_BASE_URL: 'http://capewisefddev.blob.core.windows.net/tiles/',
      },
      'PMTILES_CONFIG_INVALID',
    ],
  ];

  for (const [label, env, expectedCode] of cases) {
    const healthRes = makeRes();
    createCadastreTilesHealthHandler({ env })({} as never, healthRes.res as never, (() => {}) as never);
    assert.equal(healthRes.result.statusCode, 503, `health status for ${label}`);
    assert.equal((healthRes.result.body as { healthy: boolean }).healthy, false, `health flag for ${label}`);
    assert.equal((healthRes.result.body as { code: string }).code, expectedCode, `health code for ${label}`);

    const metaRes = makeRes();
    createCadastreTilesMetaHandler({ env })({} as never, metaRes.res as never, (() => {}) as never);
    assert.equal(metaRes.result.statusCode, 503, `meta status for ${label}`);
    assert.equal((metaRes.result.body as { code: string }).code, expectedCode, `meta code for ${label}`);
  }
});

test('cadastre tiles health returns 200 healthy config-only payload when descriptor is valid', () => {
  const env = {
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: JSON.stringify(VALID_MANIFEST),
    PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
    AZURE_STORAGE_CONNECTION_STRING: 'redacted-storage-connection-value',
  };
  const { res, result } = makeRes();
  createCadastreTilesHealthHandler({ env })({} as never, res as never, (() => {}) as never);

  assert.equal(result.statusCode, 200);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.healthy, true);
  assert.equal(body.tileType, 'mvt');
  assert.equal(body.minzoom, 8);
  assert.equal(body.maxzoom, 15);
  assert.equal(body.probeMode, 'config-only');
  assert.match(String(body.note), /smoke:pmtiles/);
  assert.equal(JSON.stringify(body).includes('redacted-storage-connection-value'), false);
});

test('cadastre tiles meta derives properties layer and manifest zoom bounds 8-15', () => {
  const env = {
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: JSON.stringify(VALID_MANIFEST),
    PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
  };
  const { res, result } = makeRes();
  createCadastreTilesMetaHandler({ env })({} as never, res as never, (() => {}) as never);

  assert.equal(result.statusCode, 200);
  const meta = result.body as {
    minzoom: number;
    maxzoom: number;
    attribution: string;
    vector_layers: Array<{ id: string; minzoom?: number; maxzoom?: number }>;
  };
  assert.equal(meta.minzoom, 8);
  assert.equal(meta.maxzoom, 15);
  assert.equal(meta.attribution, VALID_MANIFEST.attribution);
  assert.equal(meta.vector_layers[0]?.id, 'properties');
  assert.equal(meta.vector_layers[0]?.minzoom, 8);
  assert.equal(meta.vector_layers[0]?.maxzoom, 15);
});

test('server.ts mounts cadastre health and meta routes behind planningLimiter without argumentless PmtilesCadastreService', () => {
  const serverSrc = readFileSync(new URL('../../../server.ts', import.meta.url), 'utf8');
  assert.match(serverSrc, /app\.get\('\/api\/tiles\/cadastre\/meta',\s*planningLimiter,\s*createCadastreTilesMetaHandler\(\)\)/);
  assert.match(serverSrc, /app\.get\('\/api\/tiles\/cadastre\/health',\s*planningLimiter,\s*createCadastreTilesHealthHandler\(\)\)/);
  assert.equal(serverSrc.includes('new PmtilesCadastreService()'), false);
});
