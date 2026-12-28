/**
 * ============================================================
 * FILE: scripts/pbi051.pmtiles.test.ts
 * PURPOSE:
 *   Red/green unit and contract tests for PBI-051 (serverless cadastral
 *   PMTiles). Covers pagination, feature validation, manifest/descriptor
 *   rules, the public descriptor route, client source selection,
 *   verifyPmtilesArchive, and scripts/pmtiles-smoke-test.ts against
 *   deterministic offline PMTiles v3 fixtures.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { Compression, TileType, zxyToTileId, type Header } from 'pmtiles';

import {
  COCT_CADASTRE_OUT_FIELDS,
  buildArcGisCountUrl,
  buildArcGisPageUrl,
  extractArcGisCount,
  fetchArcGisJson,
  formatRejectionReceipt,
  normalizeCadastreFeature,
  planPageOffsets,
  serializeCadastreFeature,
  shouldFetchNextPage,
} from './tiles/coctCadastreSource';
import {
  buildCadastralSourceSpec,
  buildCadastrePmtilesDescriptor,
  createCadastrePmtilesDescriptorHandler,
  parseCadastreArchiveManifest,
  parseCadastrePmtilesDescriptor,
} from '../src/services/tiles/pmtilesDescriptor';
import { buildCoctPmtiles, parseTippecanoeVersion, verifyPmtilesArchive } from './tiles/build-coct-pmtiles';
import {
  computeSampleTile,
  lonLatToTileXY,
  main as runSmokeCliMain,
  parseCliArgs,
  redactUrl,
  runPmtilesSmokeTest,
  sanitizeErrorMessage,
  validateMvtTileBytes,
} from './pmtiles-smoke-test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const SHA = 'a'.repeat(64);
const ARCHIVE = 'coct-cadastre-v2026-11-04.pmtiles';

const validManifest = {
  schemaVersion: '1.0.0',
  layerId: 'coct-cadastre',
  archive: ARCHIVE,
  sha256: SHA,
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

const publicBase = 'https://capewisefddev.blob.core.windows.net/tiles/';

const validDescriptor = {
  schemaVersion: '1.0.0',
  layerId: 'coct-cadastre',
  archiveUrl: `${publicBase}${ARCHIVE}`,
  attribution: 'City of Cape Town — Corporate GIS Cadastre',
  minzoom: 8,
  maxzoom: 15,
  featureCount: 851345,
  sha256: SHA,
  sourceRetrievedAt: '2026-11-04T12:00:00.000Z',
};

const polygonRing = [
  [18.4241, -33.9249],
  [18.4251, -33.9249],
  [18.4251, -33.9259],
  [18.4241, -33.9259],
  [18.4241, -33.9249],
];

function makeFeature(overrides: Record<string, unknown> = {}) {
  return {
    type: 'Feature',
    properties: {
      OBJECTID: 42,
      SG26_CODE: 'SG26-A-000042',
      STR_NAME: 'Main Road',
      ZONING: 'GR2',
      OWNER_NAME: 'Must not leak',
      NESTED: { secret: true },
    },
    geometry: { type: 'Polygon', coordinates: [polygonRing] },
    ...overrides,
  };
}

function makeResponse() {
  const state = { statusCode: 0, body: null as unknown, headers: {} as Record<string, string> };
  const res = {
    setHeader(name: string, value: string) { state.headers[name] = value; },
    status(code: number) { state.statusCode = code; return res; },
    json(body: unknown) { state.body = body; return res; },
  };
  return { res: res as never, state };
}

// ---------------------------------------------------------------- T1
test('T1 pagination plans 426 offsets for 851,345 features and terminates on a short page', () => {
  const offsets = planPageOffsets(851345, 2000);
  assert.equal(offsets.length, 426);
  assert.equal(offsets[0], 0);
  assert.equal(offsets[425], 850000);
  assert.equal(new Set(offsets).size, 426);

  assert.equal(shouldFetchNextPage({ offset: 0, received: 2000, pageSize: 2000, totalCount: 851345 }), true);
  assert.equal(shouldFetchNextPage({ offset: 850000, received: 1345, pageSize: 2000, totalCount: 851345 }), false);
  assert.equal(shouldFetchNextPage({ offset: 850000, received: 2000, pageSize: 2000, totalCount: 851345 }), false);
  assert.deepEqual(planPageOffsets(0, 2000), []);
  assert.throws(() => planPageOffsets(4_000_001, 2000), /MAX_PAGE_COUNT/);
});

test('T1b ArcGIS query requests the explicit allowlist, 4326 and stable ordering', () => {
  const url = new URL(buildArcGisPageUrl({ offset: 4000, pageSize: 2000 }));
  assert.equal(url.searchParams.get('outSR'), '4326');
  assert.equal(url.searchParams.get('resultOffset'), '4000');
  assert.equal(url.searchParams.get('resultRecordCount'), '2000');
  assert.equal(url.searchParams.get('orderByFields'), 'OBJECTID ASC');
  assert.equal(url.searchParams.get('f'), 'geojson');
  assert.equal(url.searchParams.get('outFields'), COCT_CADASTRE_OUT_FIELDS.join(','));
  assert.equal(url.searchParams.get('outFields')?.includes('*'), false);

  const countUrl = new URL(buildArcGisCountUrl());
  assert.equal(countUrl.searchParams.get('returnCountOnly'), 'true');
  assert.equal(extractArcGisCount({ count: 851345 }), 851345);
});

// ---------------------------------------------------------------- T2
test('T2 a valid parcel serialises deterministically with allowlisted properties only', () => {
  const result = normalizeCadastreFeature(makeFeature());
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.deepEqual(Object.keys(result.value.properties), ['OBJECTID', 'SG26_CODE', 'STR_NAME', 'ZONING']);
  assert.equal(result.value.properties.OWNER_NAME, undefined);
  assert.equal(result.value.properties.NESTED, undefined);

  const line = serializeCadastreFeature(result.value);
  assert.equal(line.endsWith('\n'), true);
  assert.equal(line.trimEnd().includes('\n'), false);
  const parsed = JSON.parse(line);
  assert.equal(parsed.geometry.type, 'Polygon');
  assert.deepEqual(parsed.geometry.coordinates, [polygonRing]);

  const again = normalizeCadastreFeature(makeFeature());
  assert.equal(again.ok, true);
  if (again.ok) assert.equal(serializeCadastreFeature(again.value), line);
});

// ---------------------------------------------------------------- T3
test('T3 rejects Null Island, swapped, out-of-range, non-polygon and missing-key features', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['null island', { geometry: { type: 'Polygon', coordinates: [[[0, 0], [18.4, -33.9], [18.5, -33.9], [0, 0]]] } }, 'NULL_ISLAND'],
    ['swapped', { geometry: { type: 'Polygon', coordinates: [[[-33.9, 18.4], [-33.8, 18.4], [-33.8, 18.5], [-33.9, 18.5], [-33.9, 18.4]]] } }, 'SWAPPED_COORDINATES'],
    ['longitude range', { geometry: { type: 'Polygon', coordinates: [[[200, -33.9], [18.4, -33.9], [18.5, -33.9], [200, -33.9]]] } }, 'OUT_OF_RANGE'],
    ['outside western cape', { geometry: { type: 'Polygon', coordinates: [[[10, 10], [10.1, 10], [10.1, 10.1], [10, 10]]] } }, 'OUTSIDE_WESTERN_CAPE'],
    ['point geometry', { geometry: { type: 'Point', coordinates: [18.4, -33.9] } }, 'UNSUPPORTED_GEOMETRY'],
    ['missing objectid', { properties: { SG26_CODE: 'SG26-A-1' } }, 'MISSING_OBJECTID'],
    ['missing sg26', { properties: { OBJECTID: 7 } }, 'MISSING_SG26_CODE'],
    ['missing geometry', { geometry: null }, 'MISSING_GEOMETRY'],
    ['unclosed ring', { geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34], [18.4, -34]]] } }, 'INVALID_RING'],
    ['malformed position', { geometry: { type: 'Polygon', coordinates: [[[18.4, 'south'], [18.5, -33.9], [18.5, -34], [18.4, -33.9]]] } }, 'INVALID_COORDINATES'],
  ];

  for (const [label, overrides, expectedCode] of cases) {
    const result = normalizeCadastreFeature(makeFeature(overrides));
    assert.equal(result.ok, false, `expected rejection for ${label}`);
    if (!result.ok) assert.equal(result.code, expectedCode, label);
  }

  const receipt = formatRejectionReceipt([
    { ok: false, code: 'MISSING_OBJECTID', message: 'x', objectId: '9' },
    { ok: false, code: 'MISSING_OBJECTID', message: 'x', objectId: '10' },
  ]);
  assert.match(receipt, /2 cadastral feature/);
  assert.match(receipt, /9, 10/);
});

// ---------------------------------------------------------------- T4
test('T4 manifest validator rejects lossy counts, count mismatch, bad hash, CRS and zoom', () => {
  assert.equal(parseCadastreArchiveManifest(validManifest).ok, true);

  const rejected = {
    ...validManifest,
    counts: { fetched: 851346, valid: 851345, rejected: 1 },
  };
  const rejectedResult = parseCadastreArchiveManifest(rejected);
  assert.equal(rejectedResult.ok, false);
  if (!rejectedResult.ok) assert.equal(rejectedResult.code, 'REJECTED_FEATURES');

  const mismatch = { ...validManifest, featureCount: 851344 };
  const mismatchResult = parseCadastreArchiveManifest(mismatch);
  assert.equal(mismatchResult.ok, false);
  if (!mismatchResult.ok) assert.equal(mismatchResult.code, 'COUNT_MISMATCH');

  for (const [label, patch, code] of [
    ['bad hash', { sha256: 'ABC' }, 'INVALID_SHA256'],
    ['bad crs', { crs: 'EPSG:3857' }, 'INVALID_CRS'],
    ['bad zoom', { minzoom: 15, maxzoom: 15 }, 'INVALID_ZOOM'],
    ['bad licence', { source: { ...validManifest.source, licenceBasis: 'unknown' } }, 'INVALID_LICENCE'],
    ['path archive', { archive: '../evil.pmtiles' }, 'INVALID_ARCHIVE_NAME'],
    // An unbuilt archive is not a publishable one. The deployed
    // PMTILES_CADASTRE_MANIFEST was exactly this shape, so the descriptor route
    // handed clients an archiveUrl that answers 409 while claiming to be cadastre.
    ['zero digest', { sha256: '0'.repeat(64) }, 'MANIFEST_NOT_BUILT'],
    ['zero features', { featureCount: 0, counts: { fetched: 0, valid: 0, rejected: 0 } }, 'MANIFEST_NOT_BUILT'],
  ] as Array<[string, Record<string, unknown>, string]>) {
    const result = parseCadastreArchiveManifest({ ...validManifest, ...patch });
    assert.equal(result.ok, false, label);
    if (!result.ok) assert.equal(result.code, code, label);
  }

  const withFutureField = parseCadastreArchiveManifest({ ...validManifest, publisherOwner: 'PII' });
  assert.equal(withFutureField.ok, true);
  if (withFutureField.ok) assert.equal('publisherOwner' in withFutureField.value, false);
});

// ---------------------------------------------------------------- T5
test('T5 descriptor builder enforces the layer, archive allowlist and https base URL', () => {
  const built = buildCadastrePmtilesDescriptor(validManifest, publicBase);
  assert.equal(built.ok, true);
  if (built.ok) {
    assert.equal(built.value.archiveUrl, `${publicBase}${ARCHIVE}`);
    assert.equal(built.value.featureCount, 851345);
    assert.equal(built.value.sha256, SHA);
  }

  for (const [label, manifestPatch, base] of [
    ['unknown layer', { layerId: 'other-cadastre' }, publicBase],
    ['absolute archive', { archive: `https://evil.example/${ARCHIVE}` }, publicBase],
    ['traversal archive', { archive: `../${ARCHIVE}` }, publicBase],
    ['unversioned archive', { archive: 'coct-cadastre.pmtiles' }, publicBase],
    ['http base', {}, 'http://capewisefddev.blob.core.windows.net/tiles/'],
    ['SAS base', {}, `${publicBase}?sv=2024&sig=secret`],
    ['credential base', {}, 'https://user:pass@capewisefddev.blob.core.windows.net/tiles/'],
  ] as Array<[string, Record<string, unknown>, string]>) {
    const result = buildCadastrePmtilesDescriptor({ ...validManifest, ...manifestPatch }, base);
    assert.equal(result.ok, false, label);
  }

  const sasDescriptor = { ...validDescriptor, archiveUrl: `${validDescriptor.archiveUrl}?sig=secret` };
  const sasResult = parseCadastrePmtilesDescriptor(sasDescriptor);
  assert.equal(sasResult.ok, false);
  if (!sasResult.ok) assert.equal(sasResult.code, 'CREDENTIALS_IN_URL');
});

test('T5b descriptor validator accepts only the documented shape', () => {
  assert.equal(parseCadastrePmtilesDescriptor(validDescriptor).ok, true);
  for (const [label, patch] of [
    ['http', { archiveUrl: `http://example.test/${ARCHIVE}` }],
    ['unknown layer', { layerId: 'coct-zoning' }],
    ['bad hash', { sha256: 'not-a-hash' }],
    ['bad zoom', { minzoom: 16, maxzoom: 10 }],
    ['bad date', { sourceRetrievedAt: '2026-11-04' }],
  ] as Array<[string, Record<string, unknown>]>) {
    assert.equal(parseCadastrePmtilesDescriptor({ ...validDescriptor, ...patch }).ok, false, label);
  }
});

// ---------------------------------------------------------------- T6 / T7 / T8
test('T6/T7 descriptor route is 404 when disabled/absent, 503 when invalid, and leaks no secret', () => {
  const disabled = makeResponse();
  createCadastrePmtilesDescriptorHandler({})({} as never, disabled.res);
  assert.equal(disabled.state.statusCode, 404);
  assert.equal((disabled.state.body as { code: string }).code, 'PMTILES_DISABLED');

  for (const value of ['false', 'TRUE', '1', '']) {
    const state = makeResponse();
    createCadastrePmtilesDescriptorHandler({ PMTILES_CADASTRE_ENABLED: value })({} as never, state.res);
    assert.equal(state.state.statusCode, 404, `enabled=${value}`);
  }

  const absent = makeResponse();
  createCadastrePmtilesDescriptorHandler({ PMTILES_CADASTRE_ENABLED: 'true' })({} as never, absent.res);
  assert.equal(absent.state.statusCode, 404);
  assert.equal((absent.state.body as { code: string }).code, 'PMTILES_MANIFEST_ABSENT');

  const invalidJson = makeResponse();
  createCadastrePmtilesDescriptorHandler({
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: '{not-json',
    PMTILES_CADASTRE_PUBLIC_BASE_URL: publicBase,
  })({} as never, invalidJson.res);
  assert.equal(invalidJson.state.statusCode, 503);

  const valid = makeResponse();
  createCadastrePmtilesDescriptorHandler({
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: JSON.stringify(validManifest),
    PMTILES_CADASTRE_PUBLIC_BASE_URL: publicBase,
    AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountKey=secret',
  })({} as never, valid.res);
  assert.equal(valid.state.statusCode, 200);
  assert.deepEqual(valid.state.body, validDescriptor);
  assert.equal(valid.state.headers['Cache-Control'], 'public, max-age=300');
  const body = JSON.stringify(valid.state.body);
  assert.equal(/sig=|AccountKey|secret|tenant/i.test(body), false);
});

test('T8 server mounts the descriptor publicly behind a limiter and never behind requireAuth', () => {
  const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const routeIdx = src.indexOf("app.get('/api/tiles/pmtiles/cadastre'");
  assert.notEqual(routeIdx, -1, 'descriptor route must be mounted');
  const routeLineEnd = src.indexOf('\n', routeIdx);
  const routeBlock = src.slice(routeIdx, routeLineEnd === -1 ? routeIdx + 260 : routeLineEnd);
  assert.match(routeBlock, /pmtilesDescriptorLimiter/);
  assert.equal(routeBlock.includes('requireAuth'), false);
  assert.match(routeBlock, /createCadastrePmtilesDescriptorHandler/);
});

// ---------------------------------------------------------------- T9 / T10
test('T9 builds pmtiles:// only for a valid descriptor', () => {
  const spec = buildCadastralSourceSpec(validDescriptor, '/api/tiles/properties/{z}/{x}/{y}.pbf');
  assert.equal(spec.kind, 'pmtiles');
  if (spec.kind === 'pmtiles') {
    assert.equal(spec.url, `pmtiles://${validDescriptor.archiveUrl}`);
    assert.equal(spec.attribution, validDescriptor.attribution);
    assert.deepEqual([spec.minzoom, spec.maxzoom], [8, 15]);
  }

  for (const invalid of [null, undefined, {}, { ...validDescriptor, layerId: 'nope' }, { ...validDescriptor, archiveUrl: 'http://x/y.pmtiles' }]) {
    assert.equal(buildCadastralSourceSpec(invalid, '/fallback/{z}/{x}/{y}.pbf').kind, 'tiles');
  }
});

test('T9b PMTiles source renders descriptor attribution and uses its maxzoom boundary for native overzooming', () => {
  const src = readFileSync(new URL('../src/components/map/ActiveVectorLayer.tsx', import.meta.url), 'utf8');
  const blockStart = src.indexOf("if (usePmtilesSource && pmtilesSpec && pmtilesSpec.kind === 'pmtiles')");
  const blockEnd = src.indexOf('if (useLegacyTileSource)', blockStart);
  assert.notEqual(blockStart, -1, 'PMTiles render branch must exist');
  assert.notEqual(blockEnd, -1, 'legacy fallback branch must follow the PMTiles branch');
  const block = src.slice(blockStart, blockEnd);
  assert.match(block, /attribution=\{pmtilesSpec\.attribution\}/, 'the CoCT archive attribution must reach MapLibre');
  assert.match(src, /const pmtilesMaxZoom = pmtilesSpec\?\.kind === 'pmtiles' \? pmtilesSpec\.maxzoom : 15;/);
  assert.match(block, /maxzoom=\{pmtilesMaxZoom\}/, 'PMTiles Source must pass descriptor maxzoom so MapLibre overzooms natively above maxzoom');
  assert.equal(src.includes('currentZoom <= pmtilesMaxZoom'), false, 'authenticated sessions must not swap off PMTiles above pmtilesMaxZoom');
});

test('T10 source-selection helper falls back to the existing tile template', () => {
  const fallback = '/api/tiles/properties/{z}/{x}/{y}.pbf';
  const spec = buildCadastralSourceSpec(null, fallback);
  assert.deepEqual(spec, { kind: 'tiles', tiles: [fallback] });
});

// ---------------------------------------------------------------- Phase 2 fetch
test('T11 ArcGIS fetch retries 429/5xx but never a 4xx contract error', async () => {
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls < 3) return new Response('', { status: 503 });
    return new Response(JSON.stringify({ count: 5 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const payload = await fetchArcGisJson(flaky as never, 'https://example.test/query', { attempts: 3, retryDelayMs: 0 });
  assert.equal(extractArcGisCount(payload), 5);
  assert.equal(calls, 3);

  let contractCalls = 0;
  const contractError = async () => {
    contractCalls += 1;
    return new Response('bad request', { status: 400 });
  };
  await assert.rejects(
    fetchArcGisJson(contractError as never, 'https://example.test/query', { attempts: 3, retryDelayMs: 0 }),
    /status 400/,
  );
  assert.equal(contractCalls, 1);
});

test('T12 build pipeline packs every fetched feature and writes a valid manifest', async () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbi051-build-'));
  const seenArgs: string[][] = [];
  const features = [101, 102, 103].map((objectId) => makeFeature({
    properties: {
      OBJECTID: objectId,
      SG26_CODE: `SG26-A-${objectId}`,
      STR_NAME: 'Main Road',
      ZONING: 'GR2',
      OWNER_NAME: 'drop me',
    },
  }));

  const fakeFetch = async (input: string) => {
    const url = new URL(input);
    if (url.searchParams.get('returnCountOnly') === 'true') {
      return new Response(JSON.stringify({ count: features.length }), { status: 200 });
    }
    if (url.searchParams.get('resultOffset') !== null) {
      return new Response(JSON.stringify({ type: 'FeatureCollection', features }), { status: 200 });
    }
    return new Response(JSON.stringify({ copyrightText: 'City of Cape Town' }), { status: 200 });
  };

  try {
    const result = await buildCoctPmtiles({
      outputDir,
      now: () => new Date('2026-11-04T12:00:00.000Z'),
      dependencies: {
        fetchImpl: fakeFetch as never,
        probeTippecanoe: () => 'v2.53.0',
        runTippecanoe: (args) => {
          seenArgs.push(args);
          fs.writeFileSync(args[1], 'fake-pmtiles-bytes');
        },
        verifyArchive: async () => undefined,
      },
    });

    assert.deepEqual(parseTippecanoeVersion('tippecanoe v2.53.0'), { major: 2, version: 'v2.53.0' });
    assert.equal(result.manifest.archive, 'coct-cadastre-v2026-11-04.pmtiles');
    assert.equal(result.manifest.featureCount, 3);
    assert.deepEqual(result.manifest.counts, { fetched: 3, valid: 3, rejected: 0 });
    assert.equal(
      result.manifest.sha256,
      crypto.createHash('sha256').update('fake-pmtiles-bytes').digest('hex'),
    );
    assert.equal(result.manifest.source.copyrightText, 'City of Cape Town');
    assert.equal(result.manifest.build.version, 'v2.53.0');

    const written = JSON.parse(fs.readFileSync(result.manifestPath, 'utf8'));
    assert.deepEqual(written, result.manifest);
    assert.equal(seenArgs.length, 1);
    assert.ok(seenArgs[0].includes('--no-feature-limit'));
    assert.ok(seenArgs[0].includes('--no-tile-size-limit'));
    assert.ok(seenArgs[0].includes('properties'));
  } finally {
    fs.rmSync(outputDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- Offline PMTiles v3 fixture helpers
function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v & 0x7f);
  return out;
}

function writeUint64LE(buf: Buffer, offset: number, value: number): void {
  buf.writeUInt32LE(value >>> 0, offset);
  buf.writeUInt32LE(Math.floor(value / 0x100000000) >>> 0, offset + 4);
}

interface FixtureTileEntry {
  z: number;
  x: number;
  y: number;
  data: Buffer;
}

interface PmtilesFixtureOptions {
  minZoom?: number;
  maxZoom?: number;
  minLon?: number;
  minLat?: number;
  maxLon?: number;
  maxLat?: number;
  tileType?: TileType;
  tileCompression?: Compression;
  numAddressedTilesOverride?: number;
  tiles?: FixtureTileEntry[];
}

function makeCapeTownMvtTile(z: number, x: number, y: number): Buffer {
  const GeoJsonVtCtor = geojsonvt as unknown as new (
    data: unknown,
    options?: Record<string, unknown>,
  ) => { getTile: (zoom: number, tileX: number, tileY: number) => unknown };
  const tileIndex = new GeoJsonVtCtor(
    {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { OBJECTID: 42, SG26_CODE: 'SG26-A-000042', ZONING: 'GR2' },
          geometry: { type: 'Polygon', coordinates: [polygonRing] },
        },
      ],
    },
    { maxZoom: Math.max(z, 15), indexMaxZoom: Math.max(z, 15), buffer: 64 },
  );
  const tile = tileIndex.getTile(z, x, y);
  assert.ok(tile, `expected geojson-vt tile at ${z}/${x}/${y}`);
  return Buffer.from(vtpbf.fromGeojsonVt({ properties: tile as never }));
}

function buildPmtilesV3Fixture(options: PmtilesFixtureOptions = {}): Buffer {
  const minZoom = options.minZoom ?? 8;
  const maxZoom = options.maxZoom ?? 15;
  const minLon = options.minLon ?? 18.35;
  const minLat = options.minLat ?? -34.0;
  const maxLon = options.maxLon ?? 18.5;
  const maxLat = options.maxLat ?? -33.85;
  const tileType = options.tileType ?? TileType.Mvt;
  const tileCompression = options.tileCompression ?? Compression.None;
  const rawTiles = options.tiles ?? [];

  const sortedTiles = rawTiles
    .map((entry) => ({
      tileId: zxyToTileId(entry.z, entry.x, entry.y),
      payload: tileCompression === Compression.Gzip ? zlib.gzipSync(entry.data) : entry.data,
    }))
    .sort((a, b) => a.tileId - b.tileId);

  const dirBytes: number[] = [];
  dirBytes.push(...encodeVarint(sortedTiles.length));

  let lastId = 0;
  for (const item of sortedTiles) {
    dirBytes.push(...encodeVarint(item.tileId - lastId));
    lastId = item.tileId;
  }
  for (let i = 0; i < sortedTiles.length; i += 1) {
    dirBytes.push(...encodeVarint(1)); // runLength = 1
  }
  for (const item of sortedTiles) {
    dirBytes.push(...encodeVarint(item.payload.byteLength));
  }
  let tileOffset = 0;
  for (let i = 0; i < sortedTiles.length; i += 1) {
    dirBytes.push(...encodeVarint(i === 0 ? tileOffset + 1 : 0));
    tileOffset += sortedTiles[i].payload.byteLength;
  }

  const rootDir = Buffer.from(dirBytes);
  const metadata = Buffer.from('{}', 'utf8');
  const tileData = Buffer.concat(sortedTiles.map((item) => item.payload));

  const headerSize = 127;
  const rootDirectoryOffset = headerSize;
  const jsonMetadataOffset = rootDirectoryOffset + rootDir.byteLength;
  const tileDataOffset = jsonMetadataOffset + metadata.byteLength;
  const numAddressedTiles = options.numAddressedTilesOverride ?? sortedTiles.length;

  const header = Buffer.alloc(headerSize);
  header.write('PMTiles', 0, 'ascii');
  header.writeUInt8(3, 7); // spec version 3
  writeUint64LE(header, 8, rootDirectoryOffset);
  writeUint64LE(header, 16, rootDir.byteLength);
  writeUint64LE(header, 24, jsonMetadataOffset);
  writeUint64LE(header, 32, metadata.byteLength);
  writeUint64LE(header, 40, 0); // leafDirectoryOffset
  writeUint64LE(header, 48, 0); // leafDirectoryLength
  writeUint64LE(header, 56, tileDataOffset);
  writeUint64LE(header, 64, tileData.byteLength);
  writeUint64LE(header, 72, numAddressedTiles);
  writeUint64LE(header, 80, sortedTiles.length);
  writeUint64LE(header, 88, sortedTiles.length);
  header.writeUInt8(1, 96); // clustered
  header.writeUInt8(Compression.None, 97); // internalCompression
  header.writeUInt8(tileCompression, 98); // tileCompression
  header.writeUInt8(tileType, 99);
  header.writeUInt8(minZoom, 100);
  header.writeUInt8(maxZoom, 101);
  header.writeInt32LE(Math.round(minLon * 1e7), 102);
  header.writeInt32LE(Math.round(minLat * 1e7), 106);
  header.writeInt32LE(Math.round(maxLon * 1e7), 110);
  header.writeInt32LE(Math.round(maxLat * 1e7), 114);
  header.writeUInt8(minZoom, 118); // centerZoom
  header.writeInt32LE(Math.round(((minLon + maxLon) / 2) * 1e7), 119);
  header.writeInt32LE(Math.round(((minLat + maxLat) / 2) * 1e7), 123);

  return Buffer.concat([header, rootDir, metadata, tileData]);
}

async function startRangeFixtureServer(
  routes: Record<string, { status?: number; body: Buffer }>,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const entry = routes[reqUrl.pathname];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    if (entry.status && entry.status >= 400) {
      res.writeHead(entry.status, { 'Content-Type': 'text/plain' });
      res.end(`Error ${entry.status}`);
      return;
    }
    const total = entry.body.byteLength;
    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      const start = Number.parseInt(match[1], 10);
      const requestedEnd = match[2] ? Number.parseInt(match[2], 10) : total - 1;
      if (start >= total) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      const end = Math.min(requestedEnd, total - 1);
      const slice = entry.body.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': String(slice.byteLength),
      });
      res.end(slice);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
    });
    res.end(entry.body);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

// ---------------------------------------------------------------- T13 verifyPmtilesArchive
test('T13 verifyPmtilesArchive accepts valid zoom 8-15 MVT PMTiles v3 and rejects invalid archives', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbi051-verify-'));
  try {
    const sample = lonLatToTileXY(18.425, -33.925, 8);
    const mvtBytes = makeCapeTownMvtTile(8, sample.x, sample.y);

    const validPath = path.join(tempDir, 'valid.pmtiles');
    fs.writeFileSync(
      validPath,
      buildPmtilesV3Fixture({
        minZoom: 8,
        maxZoom: 15,
        tiles: [{ z: 8, x: sample.x, y: sample.y, data: mvtBytes }],
      }),
    );
    await verifyPmtilesArchive(validPath, { minzoom: 8, maxzoom: 15 });

    const wrongZoomPath = path.join(tempDir, 'wrong-zoom.pmtiles');
    fs.writeFileSync(
      wrongZoomPath,
      buildPmtilesV3Fixture({
        minZoom: 6,
        maxZoom: 12,
        tiles: [{ z: 8, x: sample.x, y: sample.y, data: mvtBytes }],
      }),
    );
    await assert.rejects(
      verifyPmtilesArchive(wrongZoomPath, { minzoom: 8, maxzoom: 15 }),
      /Archive zoom range is 6-12, expected 8-15/,
    );

    const pngPath = path.join(tempDir, 'png.pmtiles');
    fs.writeFileSync(
      pngPath,
      buildPmtilesV3Fixture({
        minZoom: 8,
        maxZoom: 15,
        tileType: TileType.Png,
        tiles: [{ z: 8, x: sample.x, y: sample.y, data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }],
      }),
    );
    await assert.rejects(
      verifyPmtilesArchive(pngPath, { minzoom: 8, maxzoom: 15 }),
      /expected MVT/,
    );

    const emptyTilesPath = path.join(tempDir, 'empty.pmtiles');
    fs.writeFileSync(
      emptyTilesPath,
      buildPmtilesV3Fixture({
        minZoom: 8,
        maxZoom: 15,
        tiles: [],
      }),
    );
    await assert.rejects(
      verifyPmtilesArchive(emptyTilesPath, { minzoom: 8, maxzoom: 15 }),
      /contains no addressed tiles/,
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- T14 URL redaction & CLI parsing
test('T14 redactUrl and sanitizeErrorMessage strip credentials, query params, and fragments', () => {
  const sasUrl = 'https://user:pass@capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles?sv=2024-01-01&sp=r&sig=placeholder-value#section';
  const redacted = redactUrl(sasUrl);
  assert.equal(redacted, 'https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles');
  assert.equal(redacted.includes('sig='), false);
  assert.equal(redacted.includes('user:pass'), false);
  assert.equal(redacted.includes('#section'), false);

  const malformed = 'not-a-valid-url://user:pass@host/file.pmtiles?sig=placeholder-value#frag';
  const redactedMalformed = redactUrl(malformed);
  assert.equal(redactedMalformed.includes('sig='), false);
  assert.equal(redactedMalformed.includes('user:pass'), false);

  const safeErr = sanitizeErrorMessage(new Error(`GET ${sasUrl} failed`), sasUrl);
  assert.equal(safeErr.includes('sig='), false);
  assert.equal(safeErr.includes('placeholder-value'), false);
  assert.equal(safeErr.includes('https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles'), true);

  assert.deepEqual(parseCliArgs(['https://example.test/a.pmtiles', '--tile', '10/564/614']), {
    url: 'https://example.test/a.pmtiles',
    tileOverride: { z: 10, x: 564, y: 614 },
  });
  assert.deepEqual(parseCliArgs(['https://example.test/a.pmtiles', '--z', '9']), {
    url: 'https://example.test/a.pmtiles',
    tileOverride: { z: 9, x: undefined, y: undefined },
  });
  assert.throws(() => parseCliArgs([]), /Missing required PMTiles archive URL/);
  assert.throws(() => parseCliArgs(['https://example.test/a.pmtiles', '--x', '1']), /Both --x and --y/);
});

// ---------------------------------------------------------------- T15 sample tile & MVT validation
test('T15 computeSampleTile derives in-bounds z8-15 tile and validateMvtTileBytes validates gzip/protobuf MVT', () => {
  const header = {
    minZoom: 8,
    maxZoom: 15,
    minLon: 18.35,
    minLat: -34.0,
    maxLon: 18.5,
    maxLat: -33.85,
    centerZoom: 8,
    centerLon: 18.425,
    centerLat: -33.925,
  } as Header;

  const sample = computeSampleTile(header);
  assert.equal(sample.z, 8);
  assert.deepEqual(sample, { z: 8, ...lonLatToTileXY(18.425, -33.925, 8) });

  const mvtBytes = makeCapeTownMvtTile(sample.z, sample.x, sample.y);
  const rawCheck = validateMvtTileBytes(mvtBytes);
  assert.equal(rawCheck.ok, true);
  if (rawCheck.ok) {
    assert.equal(rawCheck.format, 'mvt');
    assert.equal(rawCheck.layerCount, 1);
  }

  const gzipCheck = validateMvtTileBytes(zlib.gzipSync(mvtBytes));
  assert.equal(gzipCheck.ok, true);
  if (gzipCheck.ok) {
    assert.equal(gzipCheck.format, 'gzip-mvt');
    assert.equal(gzipCheck.layerCount, 1);
  }

  for (const [label, invalidBytes] of [
    ['empty', Buffer.alloc(0)],
    ['ASCII MVT\\x02', Buffer.from('MVT\x02')],
    ['plain text', Buffer.from('not a vector tile')],
    ['json error', Buffer.from('{"error":"forbidden"}')],
    ['html error', Buffer.from('<html><body>error</body></html>')],
    ['gzipped non-mvt', zlib.gzipSync(Buffer.from('not a vector tile'))],
    ['corrupt gzip', Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff])],
  ] as Array<[string, Buffer]>) {
    const check = validateMvtTileBytes(invalidBytes);
    assert.equal(check.ok, false, `expected failure for ${label}`);
  }
});

// ---------------------------------------------------------------- T16 smoke test HTTP Range end-to-end
test('T16 pmtiles-smoke-test passes on valid z8-15 MVT fixtures and fails closed without leaking sig=', async () => {
  const sample = lonLatToTileXY(18.425, -33.925, 8);
  const mvtBytes = makeCapeTownMvtTile(8, sample.x, sample.y);

  const validRawArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    tileCompression: Compression.None,
    tiles: [{ z: 8, x: sample.x, y: sample.y, data: mvtBytes }],
  });
  const validGzipArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    tileCompression: Compression.Gzip,
    tiles: [{ z: 8, x: sample.x, y: sample.y, data: mvtBytes }],
  });
  const invalidPayloadArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    tileCompression: Compression.None,
    tiles: [{ z: 8, x: sample.x, y: sample.y, data: Buffer.from('MVT\x02') }],
  });
  const pngArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    tileType: TileType.Png,
    tiles: [{ z: 8, x: sample.x, y: sample.y, data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }],
  });
  const emptyArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    tiles: [],
  });

  const server = await startRangeFixtureServer({
    '/valid-raw.pmtiles': { body: validRawArchive },
    '/valid-gzip.pmtiles': { body: validGzipArchive },
    '/invalid-payload.pmtiles': { body: invalidPayloadArchive },
    '/png.pmtiles': { body: pngArchive },
    '/empty.pmtiles': { body: emptyArchive },
    '/forbidden.pmtiles': { status: 403, body: Buffer.from('Forbidden') },
  });

  const sasQuery = '?sv=2024-01-01&sp=r&sig=redacted-smoke-test-val';
  const captureLogger = () => {
    const lines: string[] = [];
    return {
      lines,
      logger: {
        log: (msg: string) => lines.push(msg),
        error: (msg: string) => lines.push(msg),
      },
    };
  };

  try {
    // 1. Valid uncompressed MVT archive at z=8
    const rawCap = captureLogger();
    const rawRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/valid-raw.pmtiles${sasQuery}`,
      logger: rawCap.logger,
    });
    assert.equal(rawRes.exitCode, 0);
    assert.equal(rawRes.ok, true);
    assert.deepEqual(rawRes.tile, { z: 8, x: sample.x, y: sample.y });
    assert.equal(rawCap.lines.join('\n').includes('sig='), false);
    assert.equal(rawCap.lines.join('\n').includes('redacted-smoke-test-val'), false);

    // 2. Valid gzip-compressed MVT archive at z=8
    const gzipCap = captureLogger();
    const gzipRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/valid-gzip.pmtiles${sasQuery}`,
      logger: gzipCap.logger,
    });
    assert.equal(gzipRes.exitCode, 0);
    assert.equal(gzipRes.ok, true);
    assert.equal(gzipCap.lines.join('\n').includes('sig='), false);

    // 3. Missing tile via CLI override -> exit 1
    const missCap = captureLogger();
    const missRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/valid-raw.pmtiles${sasQuery}`,
      tileOverride: { z: 8, x: 0, y: 0 },
      logger: missCap.logger,
    });
    assert.equal(missRes.exitCode, 1);
    assert.equal(missRes.ok, false);
    assert.equal(missCap.lines.join('\n').includes('sig='), false);

    // 4. Invalid tile bytes (ASCII MVT\x02) -> exit 1
    const badBytesCap = captureLogger();
    const badBytesRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/invalid-payload.pmtiles${sasQuery}`,
      logger: badBytesCap.logger,
    });
    assert.equal(badBytesRes.exitCode, 1);
    assert.equal(badBytesRes.ok, false);
    assert.equal(badBytesCap.lines.join('\n').includes('sig='), false);

    // 5. Non-MVT tileType -> exit 1
    const pngCap = captureLogger();
    const pngRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/png.pmtiles${sasQuery}`,
      logger: pngCap.logger,
    });
    assert.equal(pngRes.exitCode, 1);
    assert.equal(pngCap.lines.join('\n').includes('sig='), false);

    // 6. Zero addressed tiles -> exit 1
    const emptyCap = captureLogger();
    const emptyRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/empty.pmtiles${sasQuery}`,
      logger: emptyCap.logger,
    });
    assert.equal(emptyRes.exitCode, 1);
    assert.equal(emptyCap.lines.join('\n').includes('sig='), false);

    // 7. HTTP 403 header fetch failure -> exit 1 and no sig=
    const httpErrCap = captureLogger();
    const httpErrRes = await runPmtilesSmokeTest({
      url: `${server.baseUrl}/forbidden.pmtiles${sasQuery}`,
      logger: httpErrCap.logger,
    });
    assert.equal(httpErrRes.exitCode, 1);
    assert.equal(httpErrCap.lines.join('\n').includes('sig='), false);

    // 8. Missing CLI argument -> exit 1 and no sig=
    const noArgCap = captureLogger();
    const noArgExit = await runSmokeCliMain([], noArgCap.logger);
    assert.equal(noArgExit, 1);
    assert.equal(noArgCap.lines.join('\n').includes('sig='), false);

    // 9. End-to-end CLI process execution via tsx (async so the local HTTP server can respond)
    const tsxBin = path.resolve(
      process.cwd(),
      'node_modules/.bin',
      process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
    );
    const runCli = (args: string[]) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
        execFile(tsxBin, args, { encoding: 'utf8' }, (error, stdout, stderr) => {
          const status = error && typeof (error as { code?: unknown }).code === 'number'
            ? (error as { code: number }).code
            : error
              ? 1
              : 0;
          resolve({ status, stdout, stderr });
        });
      });

    const cliPass = await runCli([
      'scripts/pmtiles-smoke-test.ts',
      `${server.baseUrl}/valid-raw.pmtiles${sasQuery}`,
    ]);
    assert.equal(cliPass.status, 0, `expected exit 0, stderr=${cliPass.stderr}`);
    assert.equal(`${cliPass.stdout}\n${cliPass.stderr}`.includes('sig='), false);

    const cliFail = await runCli([
      'scripts/pmtiles-smoke-test.ts',
      `${server.baseUrl}/invalid-payload.pmtiles${sasQuery}`,
    ]);
    assert.equal(cliFail.status, 1, `expected exit 1, stdout=${cliFail.stdout}`);
    assert.equal(`${cliFail.stdout}\n${cliFail.stderr}`.includes('sig='), false);
  } finally {
    await server.close();
  }
});
