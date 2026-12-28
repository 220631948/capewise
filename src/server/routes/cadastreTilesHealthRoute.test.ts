/**
 * ============================================================
 * FILE: src/server/routes/cadastreTilesHealthRoute.test.ts
 * PURPOSE:
 *   Characterization tests for extracted GET /api/tiles/cadastre/health handler.
 *
 * RESPONSIBILITIES:
 *   - Assert 200 healthy payload and 503 unhealthy payload contracts
 *
 * ARCHITECTURE ROLE:
 *   Safety net for low-risk server.ts route extraction.
 *
 * KEY ELEMENTS:
 *   - createCadastreTilesHealthHandler success/failure cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./cadastreTilesHealthRoute
 *
 * DATA FLOW:
 *   Input: mocked service factory + req/res
 *   Output: asserted status/body
 *
 * CHANGE NOTES:
 *   - Preserves existing error contract: 503 { healthy:false, error }.
 *
 * AI AGENT NOTES:
 *   - Keep injectable; never touch PMTiles/network in unit tests.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  createCadastreTilesHealthHandler,
  createCadastreTilesMetaHandler,
} from './cadastreTilesHealthRoute.ts';
import {
  HttpRangeSource,
  MockBlobRangeSource,
  PMTILES_HEADER_SIZE_BYTES,
  PmtilesCadastreService,
  createCadastrePmtilesServiceFactory,
} from '../../services/spatial/pmtilesCadastreService.ts';
import { PmtilesValidationError } from '../../types/cadastreTiles.ts';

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
        if (result.statusCode === undefined) {
          result.statusCode = 200;
        }
        result.body = body;
        return this;
      },
    },
  };
}

function buildPmtilesArchiveBuffer(options: {
  rootDirectoryLength?: number;
  minZoom?: number;
  maxZoom?: number;
  metadata?: Record<string, unknown> | null;
  gzipMetadata?: boolean;
} = {}): Buffer {
  const rootDirectoryLength = options.rootDirectoryLength ?? 512;
  const minZoom = options.minZoom ?? 8;
  const maxZoom = options.maxZoom ?? 15;
  const rootDirectoryOffset = PMTILES_HEADER_SIZE_BYTES;
  const jsonMetadataOffset = rootDirectoryOffset + rootDirectoryLength;

  let metaBuf = Buffer.alloc(0);
  if (options.metadata) {
    const raw = Buffer.from(JSON.stringify(options.metadata), 'utf8');
    metaBuf = options.gzipMetadata ? gzipSync(raw) : raw;
  }

  const header = Buffer.alloc(PMTILES_HEADER_SIZE_BYTES);
  header[0] = 0x50; // 'P'
  header[1] = 0x4d; // 'M'
  header.writeUInt8(3, 2); // specVersion = 3
  header.writeBigUInt64LE(BigInt(rootDirectoryOffset), 3);
  header.writeBigUInt64LE(BigInt(rootDirectoryLength), 11);
  header.writeBigUInt64LE(BigInt(jsonMetadataOffset), 19);
  header.writeBigUInt64LE(BigInt(metaBuf.length), 27);
  header.writeBigUInt64LE(0n, 35);
  header.writeBigUInt64LE(0n, 43);
  header.writeBigUInt64LE(BigInt(jsonMetadataOffset + metaBuf.length), 51);
  header.writeBigUInt64LE(64n, 59);
  header.writeBigUInt64LE(100n, 67);
  header.writeBigUInt64LE(100n, 75);
  header.writeBigUInt64LE(100n, 83);
  header.writeUInt8(1, 91); // clustered
  header.writeUInt8(options.gzipMetadata ? 1 : 0, 92); // internalCompression
  header.writeUInt8(1, 93); // tileCompression = gzip
  header.writeUInt8(1, 94); // tileType = mvt
  header.writeUInt8(minZoom, 95);
  header.writeUInt8(maxZoom, 96);
  header.writeInt32LE(Math.round(18.2 * 1e7), 97);
  header.writeInt32LE(Math.round(-34.5 * 1e7), 101);
  header.writeInt32LE(Math.round(19.2 * 1e7), 105);
  header.writeInt32LE(Math.round(-33.5 * 1e7), 109);
  header.writeUInt8(11, 113);
  header.writeInt32LE(Math.round(18.4241 * 1e7), 114);
  header.writeInt32LE(Math.round(-33.9249 * 1e7), 118);

  return Buffer.concat([
    header,
    Buffer.alloc(rootDirectoryLength),
    metaBuf,
    Buffer.alloc(64),
  ]);
}

const VALID_MANIFEST_JSON = JSON.stringify({
  schemaVersion: '1.0.0',
  layerId: 'coct-cadastre',
  archive: 'coct-cadastre-v2026-11-04.pmtiles',
  sha256: 'a'.repeat(64),
  bytes: 4096,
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
});

const VALID_BASE_URL = 'https://capewisefddev.blob.core.windows.net/tiles/';

function makeRangeFetch(archive: Buffer): {
  fetchImpl: typeof fetch;
  getCallCount: () => number;
  requestedRanges: string[];
} {
  let calls = 0;
  const requestedRanges: string[] = [];
  const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    const headers = new Headers(init?.headers);
    const range = headers.get('range') ?? '';
    requestedRanges.push(range);
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!match) {
      return new Response('', { status: 416 });
    }
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (start >= archive.length) {
      return new Response('', { status: 416 });
    }
    const slice = archive.subarray(start, Math.min(end + 1, archive.length));
    return new Response(new Uint8Array(slice), {
      status: 206,
      headers: { 'Content-Length': String(slice.length) },
    });
  }) as typeof fetch;

  return { fetchImpl, getCallCount: () => calls, requestedRanges };
}

test('cadastre tiles health returns healthy header payload', async () => {
  const handler = createCadastreTilesHealthHandler({
    createService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 42 }),
    }),
  });
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  assert.deepEqual(result.body, { healthy: true, tileType: 'mvt', rootDirectoryLength: 42 });
});

test('cadastre tiles health returns 503 on service failure', async () => {
  const handler = createCadastreTilesHealthHandler({
    createService: () => ({
      getHeader: async () => {
        throw new Error('pmtiles unavailable');
      },
    }),
  });
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 503);
  assert.deepEqual(result.body, { healthy: false, error: 'pmtiles unavailable' });
});

test('PmtilesCadastreService without rangeSource fails closed instead of returning mock data', async () => {
  const service = new PmtilesCadastreService();
  await assert.rejects(
    () => service.getHeader(),
    (err: unknown) => err instanceof PmtilesValidationError && err.code === 'PMTILES_NOT_CONFIGURED',
  );
  await assert.rejects(
    () => service.getMetadata(),
    (err: unknown) => err instanceof PmtilesValidationError && err.code === 'PMTILES_NOT_CONFIGURED',
  );
});

test('MockBlobRangeSource + PmtilesCadastreService aligns fallback metadata to properties at zoom 8-15', async () => {
  const archive = buildPmtilesArchiveBuffer({ minZoom: 8, maxZoom: 15, metadata: null });
  const service = new PmtilesCadastreService(new MockBlobRangeSource(archive));
  const header = await service.getHeader();
  assert.equal(header.minZoom, 8);
  assert.equal(header.maxZoom, 15);
  assert.equal(header.tileType, 'mvt');

  const meta = await service.getMetadata();
  assert.equal(meta.minzoom, 8);
  assert.equal(meta.maxzoom, 15);
  assert.equal(meta.vector_layers[0]?.id, 'properties');
});

test('HttpRangeSource probes bounded byte ranges and honours short TTL cache', async () => {
  const archive = buildPmtilesArchiveBuffer({ rootDirectoryLength: 384, minZoom: 8, maxZoom: 15 });
  const { fetchImpl, getCallCount, requestedRanges } = makeRangeFetch(archive);
  let nowMs = 1_000;
  const source = new HttpRangeSource(
    `${VALID_BASE_URL}coct-cadastre-v2026-11-04.pmtiles`,
    { fetchImpl, cacheTtlMs: 5_000, now: () => nowMs },
  );

  const first = await source.getBytes(0, PMTILES_HEADER_SIZE_BYTES);
  const second = await source.getBytes(0, PMTILES_HEADER_SIZE_BYTES);
  assert.equal(first.length, PMTILES_HEADER_SIZE_BYTES);
  assert.equal(second.length, PMTILES_HEADER_SIZE_BYTES);
  assert.equal(getCallCount(), 1, 'second call within TTL must hit cache');
  assert.deepEqual(requestedRanges, ['bytes=0-126']);

  nowMs += 5_001;
  await source.getBytes(0, PMTILES_HEADER_SIZE_BYTES);
  assert.equal(getCallCount(), 2, 'call after TTL expiry must re-probe archive');
});

test('health and meta handlers return 503 when PMTiles is disabled, absent, or invalid', async () => {
  const envCases: Array<[string, Record<string, string | undefined>]> = [
    ['disabled', { PMTILES_CADASTRE_ENABLED: 'false' }],
    ['absent manifest', { PMTILES_CADASTRE_ENABLED: 'true' }],
    ['invalid JSON manifest', {
      PMTILES_CADASTRE_ENABLED: 'true',
      PMTILES_CADASTRE_MANIFEST: '{not-json',
      PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
    }],
    ['invalid base URL', {
      PMTILES_CADASTRE_ENABLED: 'true',
      PMTILES_CADASTRE_MANIFEST: VALID_MANIFEST_JSON,
      PMTILES_CADASTRE_PUBLIC_BASE_URL: 'http://insecure.example/tiles/',
    }],
  ];

  for (const [label, env] of envCases) {
    const createService = createCadastrePmtilesServiceFactory({
      env,
      rangeSourceOptions: {
        fetchImpl: (async () => {
          throw new Error('should never fetch when config is not ready');
        }) as typeof fetch,
      },
    });

    const health = makeRes();
    await createCadastreTilesHealthHandler({ createService })({} as never, health.res as never, (() => {}) as never);
    assert.equal(health.result.statusCode, 503, `health 503 for ${label}`);
    assert.equal((health.result.body as { healthy: boolean }).healthy, false, `healthy=false for ${label}`);

    const meta = makeRes();
    await createCadastreTilesMetaHandler({ createService })({} as never, meta.res as never, (() => {}) as never);
    assert.equal(meta.result.statusCode, 503, `meta 503 for ${label}`);
  }
});

test('health and meta handlers return 200 for a valid reachable PMTiles v3 archive', async () => {
  const archive = buildPmtilesArchiveBuffer({
    rootDirectoryLength: 512,
    minZoom: 8,
    maxZoom: 15,
    gzipMetadata: true,
    metadata: {
      name: 'coct-cadastre-pmtiles',
      vector_layers: [
        {
          id: 'properties',
          minzoom: 8,
          maxzoom: 15,
          fields: { OBJECTID: 'Number', SG26_CODE: 'String' },
        },
      ],
    },
  });
  const { fetchImpl } = makeRangeFetch(archive);
  const createService = createCadastrePmtilesServiceFactory({
    env: {
      PMTILES_CADASTRE_ENABLED: 'true',
      PMTILES_CADASTRE_MANIFEST: VALID_MANIFEST_JSON,
      PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
    },
    rangeSourceOptions: { fetchImpl },
  });

  const health = makeRes();
  await createCadastreTilesHealthHandler({ createService })({} as never, health.res as never, (() => {}) as never);
  assert.equal(health.result.statusCode, 200);
  assert.deepEqual(health.result.body, {
    healthy: true,
    tileType: 'mvt',
    rootDirectoryLength: 512,
  });

  const meta = makeRes();
  await createCadastreTilesMetaHandler({ createService })({} as never, meta.res as never, (() => {}) as never);
  assert.equal(meta.result.statusCode, 200);
  const metaBody = meta.result.body as {
    minzoom: number;
    maxzoom: number;
    vector_layers: Array<{ id: string }>;
  };
  assert.equal(metaBody.minzoom, 8);
  assert.equal(metaBody.maxzoom, 15);
  assert.equal(metaBody.vector_layers[0]?.id, 'properties');
});

test('health and meta handlers return 503 on 404, 409, timeout, and corrupt magic bytes without leaking URLs', async () => {
  const corruptHeader = Buffer.alloc(PMTILES_HEADER_SIZE_BYTES);
  corruptHeader[0] = 0x00;
  corruptHeader[1] = 0x00;

  const failureCases: Array<[string, typeof fetch]> = [
    ['HTTP 404', (async () => new Response('Not Found', { status: 404 })) as typeof fetch],
    ['HTTP 409', (async () => new Response('PublicAccessNotPermitted', { status: 409 })) as typeof fetch],
    ['HTTP 200 range unsupported', (async () => new Response(new Uint8Array(127), { status: 200 })) as typeof fetch],
    ['network timeout', (async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })) as typeof fetch],
    ['corrupt magic bytes', (async () => new Response(new Uint8Array(corruptHeader), { status: 206 })) as typeof fetch],
  ];

  const archiveHost = new URL(VALID_BASE_URL).hostname;

  for (const [label, fetchImpl] of failureCases) {
    const createService = createCadastrePmtilesServiceFactory({
      env: {
        PMTILES_CADASTRE_ENABLED: 'true',
        PMTILES_CADASTRE_MANIFEST: VALID_MANIFEST_JSON,
        PMTILES_CADASTRE_PUBLIC_BASE_URL: VALID_BASE_URL,
      },
      rangeSourceOptions: { fetchImpl, timeoutMs: 25, cacheTtlMs: 0 },
    });

    const health = makeRes();
    await createCadastreTilesHealthHandler({ createService })({} as never, health.res as never, (() => {}) as never);
    assert.equal(health.result.statusCode, 503, `health 503 for ${label}`);
    assert.equal((health.result.body as { healthy: boolean }).healthy, false, `healthy=false for ${label}`);
    const healthJson = JSON.stringify(health.result.body);
    assert.doesNotMatch(healthJson, /https?:\/\//i, `no URL scheme leak in health for ${label}`);
    assert.equal(healthJson.includes(archiveHost), false, `no archive host leak in health for ${label}`);

    const meta = makeRes();
    await createCadastreTilesMetaHandler({ createService })({} as never, meta.res as never, (() => {}) as never);
    assert.equal(meta.result.statusCode, 503, `meta 503 for ${label}`);
    const metaJson = JSON.stringify(meta.result.body);
    assert.doesNotMatch(metaJson, /https?:\/\//i, `no URL scheme leak in meta for ${label}`);
    assert.equal(metaJson.includes(archiveHost), false, `no archive host leak in meta for ${label}`);
  }
});
