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
  resolveCadastrePmtilesConfig,
} from '../src/services/tiles/pmtilesDescriptor';
import { PmtilesCadastreService } from '../src/services/spatial/pmtilesCadastreService';
import { buildCoctPmtiles, parseTippecanoeVersion } from './tiles/build-coct-pmtiles';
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

test('T6b resolveCadastrePmtilesConfig returns structured state and PmtilesCadastreService defaults match properties 8-15', async () => {
  const disabled = resolveCadastrePmtilesConfig({});
  assert.equal(disabled.ok, false);
  if ('code' in disabled) {
    assert.equal(disabled.status, 'disabled');
    assert.equal(disabled.code, 'PMTILES_DISABLED');
  }

  const absent = resolveCadastrePmtilesConfig({ PMTILES_CADASTRE_ENABLED: 'true' });
  assert.equal(absent.ok, false);
  if ('code' in absent) {
    assert.equal(absent.status, 'absent');
    assert.equal(absent.code, 'PMTILES_MANIFEST_ABSENT');
  }

  const invalid = resolveCadastrePmtilesConfig({
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: JSON.stringify(validManifest),
    PMTILES_CADASTRE_PUBLIC_BASE_URL: 'http://insecure.example/tiles/',
  });
  assert.equal(invalid.ok, false);
  if ('code' in invalid) {
    assert.equal(invalid.status, 'invalid');
    assert.equal(invalid.code, 'PMTILES_CONFIG_INVALID');
  }

  const active = resolveCadastrePmtilesConfig({
    PMTILES_CADASTRE_ENABLED: 'true',
    PMTILES_CADASTRE_MANIFEST: JSON.stringify(validManifest),
    PMTILES_CADASTRE_PUBLIC_BASE_URL: publicBase,
  });
  assert.equal(active.ok, true);
  if ('descriptor' in active) {
    assert.equal(active.status, 'active');
    assert.deepEqual(active.descriptor, validDescriptor);
  }

  const service = new PmtilesCadastreService();
  const header = await service.getHeader();
  assert.equal(header.minZoom, 8);
  assert.equal(header.maxZoom, 15);
  const meta = await service.getMetadata();
  assert.equal(meta.minzoom, 8);
  assert.equal(meta.maxzoom, 15);
  assert.equal(meta.vector_layers[0]?.id, 'properties');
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
