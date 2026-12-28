/**
 * ============================================================
 * FILE: scripts/pbi051.pmtiles.test.ts
 * PURPOSE:
 *   Red/green unit and contract tests for PBI-051 (serverless cadastral
 *   PMTiles). Covers pagination, feature validation, manifest/descriptor
 *   rules, the public descriptor route, and the client source-selection
 *   helper without downloading the real 851k-feature source.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  lonLatToTile,
  parseSmokeCliArgs,
  redactUrl,
  runPmtilesSmokeTest,
  sanitizeErrorMessage,
  selectProbeTile,
  validateMvtPayload,
} from './pmtiles-smoke-test';
import { runSmokeTests } from './smoke-test-deployment';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Compression, TileType, zxyToTileId } from 'pmtiles';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';

const execFileAsync = promisify(execFile);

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

// ---------------------------------------------------------------- Phase 3: Real PMTiles v3 fixture & smoke hardening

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
  const low = value >>> 0;
  const high = Math.floor(value / 0x100000000) >>> 0;
  buf.writeUInt32LE(low, offset);
  buf.writeUInt32LE(high, offset + 4);
}

function buildRealMvtTileBytes(z: number, x: number, y: number): Buffer {
  const GeojsonVtCtor = geojsonvt as unknown as new (
    data: unknown,
    options?: Record<string, unknown>,
  ) => { getTile: (z: number, x: number, y: number) => unknown };
  const tileIndex = new GeojsonVtCtor(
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
    { maxZoom: 15, indexMaxZoom: 15, tolerance: 0 },
  );
  const tile = tileIndex.getTile(z, x, y);
  assert.ok(tile, `Expected geojson-vt tile at z=${z} x=${x} y=${y}`);
  const pbf = vtpbf.fromGeojsonVt({ properties: tile as never });
  return Buffer.from(pbf);
}

interface FixtureTile {
  z: number;
  x: number;
  y: number;
  payload: Buffer;
}

/**
 * Construct a spec-compliant PMTiles v3 binary archive in memory without
 * requiring tippecanoe or external network access.
 */
function buildPmtilesV3Fixture(options: {
  minZoom?: number;
  maxZoom?: number;
  centerZoom?: number;
  centerLon?: number;
  centerLat?: number;
  tileType?: TileType;
  tileCompression?: Compression;
  tiles?: FixtureTile[];
  numAddressedTilesOverride?: number;
} = {}): Buffer {
  const minZoom = options.minZoom ?? 8;
  const maxZoom = options.maxZoom ?? 15;
  const centerZoom = options.centerZoom ?? 12;
  const centerLon = options.centerLon ?? 18.4241;
  const centerLat = options.centerLat ?? -33.9249;
  const tileType = options.tileType ?? TileType.Mvt;
  const tileCompression = options.tileCompression ?? Compression.Gzip;

  const defaultTiles: FixtureTile[] =
    options.tiles ??
    [minZoom, centerZoom].map((zoom) => {
      const coord = lonLatToTile(centerLon, centerLat, zoom);
      return {
        ...coord,
        payload: buildRealMvtTileBytes(coord.z, coord.x, coord.y),
      };
    });

  const sortedTiles = [...defaultTiles]
    .map((tile) => ({
      tileId: zxyToTileId(tile.z, tile.x, tile.y),
      storedBytes:
        tileCompression === Compression.Gzip ? zlib.gzipSync(tile.payload) : Buffer.from(tile.payload),
    }))
    .sort((a, b) => a.tileId - b.tileId);

  // Serialize PMTiles v3 root directory
  const dirBytes: number[] = [];
  dirBytes.push(...encodeVarint(sortedTiles.length));
  let lastId = 0;
  for (const t of sortedTiles) {
    dirBytes.push(...encodeVarint(t.tileId - lastId));
    lastId = t.tileId;
  }
  for (let i = 0; i < sortedTiles.length; i++) {
    dirBytes.push(...encodeVarint(1)); // runLength = 1
  }
  for (const t of sortedTiles) {
    dirBytes.push(...encodeVarint(t.storedBytes.length));
  }
  let tileOffset = 0;
  for (let i = 0; i < sortedTiles.length; i++) {
    if (i === 0) {
      dirBytes.push(...encodeVarint(tileOffset + 1));
    } else {
      dirBytes.push(...encodeVarint(0)); // contiguous with previous entry
    }
    tileOffset += sortedTiles[i].storedBytes.length;
  }

  const rootDirCompressed = zlib.gzipSync(Buffer.from(dirBytes));
  const jsonMetadataCompressed = zlib.gzipSync(
    Buffer.from(JSON.stringify({ name: 'coct-cadastre-fixture', vector_layers: [{ id: 'properties' }] }), 'utf8'),
  );
  const tileDataBuffer = Buffer.concat(sortedTiles.map((t) => t.storedBytes));

  const headerSize = 127;
  const rootDirOffset = headerSize;
  const jsonMetadataOffset = rootDirOffset + rootDirCompressed.length;
  const leafDirOffset = jsonMetadataOffset + jsonMetadataCompressed.length;
  const tileDataOffset = leafDirOffset;

  const header = Buffer.alloc(headerSize);
  header.write('PMTiles', 0, 'ascii');
  header.writeUInt8(3, 7); // specVersion = 3
  writeUint64LE(header, 8, rootDirOffset);
  writeUint64LE(header, 16, rootDirCompressed.length);
  writeUint64LE(header, 24, jsonMetadataOffset);
  writeUint64LE(header, 32, jsonMetadataCompressed.length);
  writeUint64LE(header, 40, leafDirOffset);
  writeUint64LE(header, 48, 0); // leafDirectoryLength
  writeUint64LE(header, 56, tileDataOffset);
  writeUint64LE(header, 64, tileDataBuffer.length);
  const addressedCount = options.numAddressedTilesOverride ?? sortedTiles.length;
  writeUint64LE(header, 72, addressedCount);
  writeUint64LE(header, 80, sortedTiles.length);
  writeUint64LE(header, 88, sortedTiles.length);
  header.writeUInt8(1, 96); // clustered
  header.writeUInt8(Compression.Gzip, 97); // internalCompression
  header.writeUInt8(tileCompression, 98); // tileCompression
  header.writeUInt8(tileType, 99);
  header.writeUInt8(minZoom, 100);
  header.writeUInt8(maxZoom, 101);
  header.writeInt32LE(Math.round(18.3 * 1e7), 102); // minLon
  header.writeInt32LE(Math.round(-34.1 * 1e7), 106); // minLat
  header.writeInt32LE(Math.round(18.6 * 1e7), 110); // maxLon
  header.writeInt32LE(Math.round(-33.8 * 1e7), 114); // maxLat
  header.writeUInt8(centerZoom, 118);
  header.writeInt32LE(Math.round(centerLon * 1e7), 119);
  header.writeInt32LE(Math.round(centerLat * 1e7), 123);

  return Buffer.concat([header, rootDirCompressed, jsonMetadataCompressed, tileDataBuffer]);
}

async function startRangeServer(routes: Record<string, Buffer | { status: number; body?: string }>): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    const entry = routes[parsed.pathname];
    if (!entry) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    if (!Buffer.isBuffer(entry)) {
      res.statusCode = entry.status;
      res.end(entry.body ?? '');
      return;
    }

    const etag = `"${crypto.createHash('sha256').update(entry).digest('hex').slice(0, 16)}"`;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', etag);

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      if (!match) {
        res.statusCode = 416;
        res.end();
        return;
      }
      const start = Number(match[1]);
      const requestedEnd = match[2] ? Number(match[2]) : entry.length - 1;
      const end = Math.min(requestedEnd, entry.length - 1);
      if (start > end || start >= entry.length) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${entry.length}`);
        res.end();
        return;
      }
      const slice = entry.subarray(start, end + 1);
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${entry.length}`);
      res.setHeader('Content-Length', String(slice.length));
      res.end(slice);
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Length', String(entry.length));
    res.end(entry);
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

async function runSmokeCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'pmtiles-smoke-test.ts');
  try {
    const { stdout, stderr } = await execFileAsync(tsxBin, [scriptPath, ...args], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    return { code: 0, stdout, stderr };
  } catch (err: unknown) {
    const execErr = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof execErr.code === 'number' ? execErr.code : 1,
      stdout: execErr.stdout ?? '',
      stderr: execErr.stderr ?? '',
    };
  }
}

test('T13 verifyPmtilesArchive validates real PMTiles v3 MVT archives and rejects invalid headers', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbi051-verify-'));
  try {
    const validPath = path.join(tempDir, 'valid-z8-15.pmtiles');
    fs.writeFileSync(validPath, buildPmtilesV3Fixture({ minZoom: 8, maxZoom: 15 }));
    await verifyPmtilesArchive(validPath, { minzoom: 8, maxzoom: 15 });

    await assert.rejects(
      verifyPmtilesArchive(validPath, { minzoom: 8, maxzoom: 14 }),
      /Archive zoom range is 8-15, expected 8-14/,
    );

    const pngPath = path.join(tempDir, 'png.pmtiles');
    fs.writeFileSync(pngPath, buildPmtilesV3Fixture({ tileType: TileType.Png }));
    await assert.rejects(
      verifyPmtilesArchive(pngPath, { minzoom: 8, maxzoom: 15 }),
      /expected MVT/,
    );

    const emptyPath = path.join(tempDir, 'empty.pmtiles');
    fs.writeFileSync(emptyPath, buildPmtilesV3Fixture({ numAddressedTilesOverride: 0 }));
    await assert.rejects(
      verifyPmtilesArchive(emptyPath, { minzoom: 8, maxzoom: 15 }),
      /no addressed tiles/,
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('T14 pmtiles-smoke-test redacts SAS/userinfo/fragments, derives in-bounds tile, and validates MVT bytes', async () => {
  const validArchive = buildPmtilesV3Fixture({ minZoom: 8, maxZoom: 15, centerZoom: 12 });
  const pngArchive = buildPmtilesV3Fixture({ minZoom: 8, maxZoom: 15, tileType: TileType.Png });
  const asciiCorruptCoord = lonLatToTile(18.4241, -33.9249, 12);
  const corruptMvtArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    centerZoom: 12,
    tileCompression: Compression.None,
    tiles: [{ ...asciiCorruptCoord, payload: Buffer.from('MVT\x02not-valid-protobuf', 'binary') }],
  });
  // Archive that only contains z=8 tile, so probing z=12 misses
  const z8OnlyCoord = lonLatToTile(18.4241, -33.9249, 8);
  const missingCenterTileArchive = buildPmtilesV3Fixture({
    minZoom: 8,
    maxZoom: 15,
    centerZoom: 12,
    tiles: [{ ...z8OnlyCoord, payload: buildRealMvtTileBytes(z8OnlyCoord.z, z8OnlyCoord.x, z8OnlyCoord.y) }],
  });

  const server = await startRangeServer({
    '/valid.pmtiles': validArchive,
    '/png.pmtiles': pngArchive,
    '/corrupt.pmtiles': corruptMvtArchive,
    '/missing-tile.pmtiles': missingCenterTileArchive,
    '/forbidden.pmtiles': { status: 403, body: 'Forbidden' },
  });

  try {
    // Pure helper checks
    assert.equal(
      redactUrl('https://user:pass@example.blob.core.windows.net/tiles/a.pmtiles?sp=r&sig=secret#frag'),
      'https://example.blob.core.windows.net/tiles/a.pmtiles',
    );
    assert.equal(
      sanitizeErrorMessage(new Error('Failed https://example.test/x.pmtiles?sig=topsecret&sp=r#h')).includes('topsecret'),
      false,
    );
    assert.equal(validateMvtPayload(Buffer.from('MVT\x02', 'binary')).ok, false);
    const gzipMvt = zlib.gzipSync(buildRealMvtTileBytes(12, asciiCorruptCoord.x, asciiCorruptCoord.y));
    const gzipValidation = validateMvtPayload(gzipMvt);
    assert.equal(gzipValidation.ok, true);
    if (gzipValidation.ok) {
      assert.equal(gzipValidation.compressed, true);
      assert.deepEqual(gzipValidation.layers, ['properties']);
    }

    // CLI pass case with SAS query + fragment: exits 0, derives z=12 in [8, 15], leaks zero secrets
    const passRes = await runSmokeCli([
      `${server.baseUrl}/valid.pmtiles?sp=r&sig=super-secret-token#fragment`,
    ]);
    assert.equal(passRes.code, 0, `Expected exit 0, got ${passRes.code}: ${passRes.stderr}`);
    assert.match(passRes.stdout, /Fetching tile z=12 /);
    assert.match(passRes.stdout, /Valid MVT payload/);
    assert.equal(`${passRes.stdout}${passRes.stderr}`.includes('sig='), false);
    assert.equal(`${passRes.stdout}${passRes.stderr}`.includes('super-secret-token'), false);
    assert.equal(`${passRes.stdout}${passRes.stderr}`.includes('#fragment'), false);

    // CLI pass case with explicit --z --x --y overrides
    const overrideRes = await runSmokeCli([
      `${server.baseUrl}/valid.pmtiles?sig=override-secret`,
      '--z',
      String(z8OnlyCoord.z),
      '--x',
      String(z8OnlyCoord.x),
      '--y',
      String(z8OnlyCoord.y),
    ]);
    assert.equal(overrideRes.code, 0, `Expected exit 0 on override, got ${overrideRes.code}: ${overrideRes.stderr}`);
    assert.match(overrideRes.stdout, new RegExp(`Fetching tile z=${z8OnlyCoord.z} x=${z8OnlyCoord.x} y=${z8OnlyCoord.y}`));
    assert.equal(`${overrideRes.stdout}${overrideRes.stderr}`.includes('override-secret'), false);

    // CLI fail case: missing target tile exits 1 and redacts sig=
    const missingRes = await runSmokeCli([
      `${server.baseUrl}/missing-tile.pmtiles?sig=missing-tile-secret`,
    ]);
    assert.equal(missingRes.code, 1);
    assert.match(missingRes.stderr, /missing or empty/i);
    assert.equal(`${missingRes.stdout}${missingRes.stderr}`.includes('sig='), false);
    assert.equal(`${missingRes.stdout}${missingRes.stderr}`.includes('missing-tile-secret'), false);

    // CLI fail case: non-MVT TileType exits 1 and redacts sig=
    const pngRes = await runSmokeCli([
      `${server.baseUrl}/png.pmtiles?sig=png-secret`,
    ]);
    assert.equal(pngRes.code, 1);
    assert.match(pngRes.stderr, /expected Mvt/i);
    assert.equal(`${pngRes.stdout}${pngRes.stderr}`.includes('sig='), false);
    assert.equal(`${pngRes.stdout}${pngRes.stderr}`.includes('png-secret'), false);

    // CLI fail case: non-MVT tile bytes (ASCII 'MVT\x02') exits 1 and redacts sig=
    const corruptRes = await runSmokeCli([
      `${server.baseUrl}/corrupt.pmtiles?sig=corrupt-secret`,
    ]);
    assert.equal(corruptRes.code, 1);
    assert.match(corruptRes.stderr, /FAILED MVT validation/i);
    assert.equal(`${corruptRes.stdout}${corruptRes.stderr}`.includes('sig='), false);
    assert.equal(`${corruptRes.stdout}${corruptRes.stderr}`.includes('corrupt-secret'), false);

    // CLI fail case: HTTP 403 / userinfo URL exits 1 and leaks neither userinfo nor sig=
    const forbiddenRes = await runSmokeCli([
      `${server.baseUrl}/forbidden.pmtiles?sig=forbidden-secret`,
    ]);
    assert.equal(forbiddenRes.code, 1);
    assert.equal(`${forbiddenRes.stdout}${forbiddenRes.stderr}`.includes('forbidden-secret'), false);

    const parsedCli = parseSmokeCliArgs(['https://example.test/a.pmtiles', '--zoom=10', '--x=564', '--y=615']);
    assert.deepEqual(parsedCli.tileOverride, { z: 10, x: 564, y: 615 });
    const derived = selectProbeTile(
      {
        minZoom: 8,
        maxZoom: 15,
        centerZoom: 0,
        centerLon: 0,
        centerLat: 0,
        minLon: 18.3,
        minLat: -34.1,
        maxLon: 18.6,
        maxLat: -33.8,
      } as never,
    );
    assert.equal(derived.z, 8);
  } finally {
    await server.close();
  }
});

test('T15 smoke-test-deployment verifies GIS probes while respecting the HEL-48 production gate', async () => {
  const validArchive = buildPmtilesV3Fixture({ minZoom: 8, maxZoom: 15, centerZoom: 12 });
  const rangeServer = await startRangeServer({ '/coct-cadastre-v2026-11-04.pmtiles': validArchive });

  let pmtilesMode: 'disabled' | 'enabled' | 'leaking-sas' = 'disabled';

  const mockAppServer = http.createServer(async (req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'GET' && parsed.pathname === '/api/health') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
      return;
    }

    if (req.method === 'GET' && parsed.pathname === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html><title>CapeWise</title><body><div id="root"></div></body></html>');
      return;
    }

    if (req.method === 'POST' && parsed.pathname === '/api/places/nearbySearch') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.setHeader('Content-Type', 'application/json');
      if (body.center?.[0] === 0 && body.center?.[1] === 0) {
        res.statusCode = 400;
        res.end(JSON.stringify({ code: 'spatial_threshold_failure' }));
        return;
      }
      if (body.radiusMeters === 500) {
        res.statusCode = 400;
        res.end(JSON.stringify({ code: 'invalid_radius' }));
        return;
      }
      res.end(JSON.stringify({ places: [{ id: 'p1', name: 'Cape Town High', location: [18.42, -33.92] }] }));
      return;
    }

    if (req.method === 'GET' && parsed.pathname === '/api/tiles/pmtiles/cadastre') {
      res.setHeader('Content-Type', 'application/json');
      if (pmtilesMode === 'disabled') {
        res.statusCode = 404;
        res.end(JSON.stringify({ code: 'PMTILES_DISABLED', message: 'Cadastral vector tile archive is not enabled.' }));
        return;
      }
      if (pmtilesMode === 'leaking-sas') {
        res.statusCode = 200;
        res.end(JSON.stringify({ ...validDescriptor, archiveUrl: `${validDescriptor.archiveUrl}?sig=leak` }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify(validDescriptor));
      return;
    }

    if (req.method === 'GET' && parsed.pathname === '/api/tiles/cadastre/health') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ healthy: true, tileType: 'mvt', rootDirectoryLength: 256 }));
      return;
    }

    if (req.method === 'GET' && parsed.pathname === '/api/suburbs/choropleth') {
      res.setHeader('Content-Type', 'application/json');
      const metric = parsed.searchParams.get('metric');
      if (metric !== 'medianValueZar') {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'invalid_metric', detail: 'metric must be valid' }));
        return;
      }
      res.end(
        JSON.stringify({
          type: 'FeatureCollection',
          metric: 'medianValueZar',
          features: [{ type: 'Feature', properties: { suburb: 'Sea Point', value: 4500000 }, geometry: { type: 'Polygon', coordinates: [polygonRing] } }],
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolve) => mockAppServer.listen(0, '127.0.0.1', resolve));
  const addr = mockAppServer.address();
  assert.ok(addr && typeof addr === 'object');
  const mockHost = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Default HEL-48 gated mode passes when descriptor returns 404 PMTILES_DISABLED
    pmtilesMode = 'disabled';
    const gatedResult = await runSmokeTests({
      azureApiHost: mockHost,
      firebaseSpaHost: mockHost,
      expectPmtilesEnabled: false,
      maxRetries: 1,
      initialDelayMs: 10,
    });
    assert.equal(gatedResult.ok, true, `Expected gated smoke test to pass (${gatedResult.passedTests}/${gatedResult.totalTests})`);

    // 2. Opt-in enabled mode validates descriptor + executes real PMTiles Range smoke test
    pmtilesMode = 'enabled';
    const enabledResult = await runSmokeTests({
      azureApiHost: mockHost,
      firebaseSpaHost: mockHost,
      expectPmtilesEnabled: true,
      maxRetries: 1,
      initialDelayMs: 10,
      pmtilesSmokeProbe: () =>
        runPmtilesSmokeTest({
          url: `${rangeServer.baseUrl}/coct-cadastre-v2026-11-04.pmtiles`,
          logger: { log: () => undefined, error: () => undefined },
        }),
    });
    assert.equal(enabledResult.ok, true, `Expected opt-in enabled smoke test to pass (${enabledResult.passedTests}/${enabledResult.totalTests})`);

    // 3. Opt-in enabled mode rejects a descriptor leaking SAS credentials
    pmtilesMode = 'leaking-sas';
    const leakResult = await runSmokeTests({
      azureApiHost: mockHost,
      firebaseSpaHost: mockHost,
      expectPmtilesEnabled: true,
      maxRetries: 1,
      initialDelayMs: 10,
    });
    assert.equal(leakResult.ok, false, 'Expected smoke test to fail when descriptor leaks SAS credentials');
  } finally {
    await new Promise<void>((resolve, reject) => mockAppServer.close((err) => (err ? reject(err) : resolve())));
    await rangeServer.close();
  }
});
