/**
 * ============================================================
 * FILE: src/config/__tests__/coctPropertyContract.unit.test.ts
 * PURPOSE:
 *   Offline contract and regression test suite validating every CoCT
 *   `Property/FeatureServer/0` `outFields` list and `where` clause field
 *   against the shared 16-field contract, and verifying HTTP 200 ArcGIS
 *   error-envelope rejection across clients and caches.
 *
 * RESPONSIBILITIES:
 *   - Verify `COCT_PROPERTY_FIELDS` matches the 16 verified live fields
 *     and rejects invalid fields (TAG_VALUE, Town_name, MUNICNAME, SHAPE_Area).
 *   - Validate `VIEWPORT_PARCEL_OUT_FIELDS`, `PARCEL_OUT_FIELDS`,
 *     `COMPARABLE_NEIGHBOR_OUT_FIELDS`, and `buildCctParcelSearchWhere`.
 *   - Verify zero-dependency discipline for `coctPropertySchema.ts` and
 *     `arcgisErrorGuard.ts`.
 *   - Verify HTTP 200 `{ error: { code: 400 } }` rejection in
 *     `queryFeatureServer`, `hydrateViewportCadastreBBox`, `proxiedFetch`,
 *     `normalizeGeoJSON`, and `searchCCTParcels` (no `geoJsonQueryCache` poisoning).
 *
 * ARCHITECTURE ROLE:
 *   Deterministic offline contract gate executed under `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  COCT_PROPERTY_FIELDS,
  COCT_PROPERTY_FIELD_SET,
  assertCoctPropertyFields,
  buildCoctPropertyOutFields,
  isCoctPropertyField,
  type CoctPropertyField,
} from '@/config/coctPropertySchema';
import {
  ArcGisError,
  assertNoArcGisError,
  extractArcGisError,
  isArcGisErrorEnvelope,
} from '@/utils/arcgisErrorGuard';
import {
  MIN_VIEWPORT_HYDRATION_ZOOM,
  VIEWPORT_PARCEL_OUT_FIELD_LIST,
  VIEWPORT_PARCEL_OUT_FIELDS,
  buildViewportCadastreProxyUrl,
  hydrateViewportCadastreBBox,
} from '@/hooks/useViewportCadastreHydration';
import { COMPARABLE_NEIGHBOR_OUT_FIELDS } from '@/hooks/useCadastreComparables';
import {
  PARCEL_OUT_FIELD_LIST,
  PARCEL_OUT_FIELDS,
  buildCctParcelSearchWhere,
  normalizeGeoJSON,
  proxiedFetch,
  searchCCTParcels,
} from '@/source_connectors/cctOpenDataClient';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '@/agent-core/tools/arcGisQuery';

const REPO_ROOT = path.resolve(process.cwd());

const ARCGIS_400_ENVELOPE = {
  error: {
    code: 400,
    message: 'Unable to complete operation.',
    details: ["'outFields' parameter is invalid"],
  },
};

describe('CoCT Property/FeatureServer/0 16-field contract', () => {
  it('defines exactly the 16 verified live fields and rejects nonexistent legacy fields', () => {
    assert.equal(COCT_PROPERTY_FIELDS.length, 16);
    assert.equal(COCT_PROPERTY_FIELD_SET.size, 16);

    for (const validField of COCT_PROPERTY_FIELDS) {
      assert.equal(isCoctPropertyField(validField), true, `Expected ${validField} to be valid`);
    }

    for (const invalidField of ['TAG_VALUE', 'Town_name', 'MUNICNAME', 'SHAPE_Area', 'ERF_NO']) {
      assert.equal(isCoctPropertyField(invalidField), false, `Expected ${invalidField} to be rejected`);
      assert.throws(
        () => assertCoctPropertyFields([invalidField]),
        /Invalid CoCT Property\/FeatureServer\/0 field/,
      );
      assert.throws(
        () => buildCoctPropertyOutFields([invalidField as unknown as CoctPropertyField]),
        /Invalid CoCT Property\/FeatureServer\/0 field/,
      );
    }
  });

  it('keeps coctPropertySchema.ts and arcgisErrorGuard.ts strictly zero-dependency', () => {
    for (const relPath of ['src/config/coctPropertySchema.ts', 'src/utils/arcgisErrorGuard.ts']) {
      const src = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.equal(/^\s*import\s+/m.test(src), false, `${relPath} must not contain external imports`);
    }
  });

  it('validates all Property/FeatureServer/0 outFields lists against the 16-field contract', () => {
    const outFieldSets: Array<{ label: string; fields: readonly string[] }> = [
      { label: 'VIEWPORT_PARCEL_OUT_FIELD_LIST', fields: VIEWPORT_PARCEL_OUT_FIELD_LIST },
      { label: 'VIEWPORT_PARCEL_OUT_FIELDS', fields: VIEWPORT_PARCEL_OUT_FIELDS.split(',') },
      { label: 'PARCEL_OUT_FIELD_LIST', fields: PARCEL_OUT_FIELD_LIST },
      { label: 'PARCEL_OUT_FIELDS', fields: PARCEL_OUT_FIELDS.split(',') },
      { label: 'COMPARABLE_NEIGHBOR_OUT_FIELDS', fields: COMPARABLE_NEIGHBOR_OUT_FIELDS },
    ];

    for (const { label, fields } of outFieldSets) {
      assert.ok(fields.length > 0, `${label} must not be empty`);
      assert.doesNotThrow(() => assertCoctPropertyFields(fields), `${label} contains invalid field(s)`);
      assert.equal(fields.includes('TAG_VALUE'), false, `${label} must not include TAG_VALUE`);
      assert.equal(fields.includes('Town_name'), false, `${label} must not include Town_name`);
      assert.equal(fields.includes('MUNICNAME'), false, `${label} must not include MUNICNAME`);
      assert.equal(fields.includes('SHAPE_Area'), false, `${label} must not include SHAPE_Area`);
    }

    const proxyUrl = new URL(
      buildViewportCadastreProxyUrl([18.41, -33.92, 18.42, -33.91], { apiBaseUrl: 'http://localhost:3000' })
    );
    const outFieldsParam = proxyUrl.searchParams.get('outFields') ?? '';
    assert.ok(outFieldsParam.length > 0);
    assertCoctPropertyFields(outFieldsParam.split(','));
    assert.equal(outFieldsParam.includes('TAG_VALUE'), false);
  });

  it('validates searchCCTParcels where-clause fields and preserves SQL single-quote escaping', () => {
    const numericWhere = buildCctParcelSearchWhere('1423');
    assert.equal(numericWhere, "PRTY_NMBR = '1423'");

    const textWhere = buildCctParcelSearchWhere('Claremont');
    assert.equal(textWhere, "OFC_SBRB_NAME LIKE 'CLAREMONT%' OR ALT_NAME LIKE 'CLAREMONT%'");

    const escapedWhere = buildCctParcelSearchWhere("O'Brien");
    assert.equal(escapedWhere, "OFC_SBRB_NAME LIKE 'O''BRIEN%' OR ALT_NAME LIKE 'O''BRIEN%'");

    // Extract every field identifier before '=' or 'LIKE' and validate against the 16-field contract.
    for (const clause of [numericWhere, textWhere, escapedWhere]) {
      const fieldMatches = Array.from(clause.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s+(?:=|LIKE\b)/g)).map(
        (m) => m[1]
      );
      assert.ok(fieldMatches.length > 0, `Expected field identifiers in clause: ${clause}`);
      assertCoctPropertyFields(fieldMatches);
      assert.doesNotMatch(clause, /\b(TAG_VALUE|Town_name|MUNICNAME|SHAPE_Area)\b/);
    }
  });
});

describe('HTTP 200 ArcGIS error-envelope guards', () => {
  it('detects ArcGIS error envelopes while ignoring proxy string-error fallbacks and valid GeoJSON', () => {
    assert.equal(isArcGisErrorEnvelope(ARCGIS_400_ENVELOPE), true);
    const extracted = extractArcGisError(ARCGIS_400_ENVELOPE);
    assert.deepEqual(extracted, {
      code: 400,
      message: 'Unable to complete operation.',
      details: ["'outFields' parameter is invalid"],
    });
    assert.throws(() => assertNoArcGisError(ARCGIS_400_ENVELOPE), ArcGisError);

    // CapeWise proxy fallback uses string `error` — must not be misclassified as raw ArcGIS object envelope.
    const proxyFallback = { error: 'Upstream cadastre query rejected', features: [], fallback: true };
    assert.equal(isArcGisErrorEnvelope(proxyFallback), false);
    assert.doesNotThrow(() => assertNoArcGisError(proxyFallback));

    const validFc = { type: 'FeatureCollection', features: [] };
    assert.equal(isArcGisErrorEnvelope(validFc), false);
    assert.doesNotThrow(() => assertNoArcGisError(validFc));
  });

  it('queryFeatureServer rejects HTTP 200 ArcGIS error envelopes', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify(ARCGIS_400_ENVELOPE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249], outFields: ['OBJECTID'] },
          mockFetch
        ),
      (err: unknown) => err instanceof ArcGisError && err.code === 400,
    );
  });

  it('hydrateViewportCadastreBBox rejects HTTP 200 ArcGIS error envelopes and returns 0 on proxy fallback', async () => {
    const validBBox: [number, number, number, number] = [18.41, -33.92, 18.42, -33.91];

    const errorFetch = (async () =>
      new Response(JSON.stringify(ARCGIS_400_ENVELOPE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        hydrateViewportCadastreBBox(validBBox, MIN_VIEWPORT_HYDRATION_ZOOM, {
          fetcher: errorFetch,
          useWorker: false,
          apiBaseUrl: 'http://localhost:3000',
        }),
      (err: unknown) => err instanceof ArcGisError && err.code === 400,
    );

    const fallbackFetch = (async () =>
      new Response(
        JSON.stringify({
          error: 'Upstream cadastre query rejected',
          features: [],
          fallback: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const count = await hydrateViewportCadastreBBox(validBBox, MIN_VIEWPORT_HYDRATION_ZOOM, {
      fetcher: fallbackFetch,
      useWorker: false,
      apiBaseUrl: 'http://localhost:3000',
    });
    assert.equal(count, 0);
  });

  it('proxiedFetch and normalizeGeoJSON reject HTTP 200 ArcGIS error envelopes and searchCCTParcels does not poison geoJsonQueryCache', async () => {
    assert.throws(() => normalizeGeoJSON(ARCGIS_400_ENVELOPE), ArcGisError);

    const prevViteApiBase = process.env.VITE_API_BASE_URL;
    const prevFetch = globalThis.fetch;
    process.env.VITE_API_BASE_URL = 'http://127.0.0.1:3999';

    let fetchCount = 0;
    const uniqueTerm = `99887766${Date.now() % 10000}`;

    try {
      globalThis.fetch = (async () => {
        fetchCount += 1;
        if (fetchCount <= 2) {
          return new Response(JSON.stringify(ARCGIS_400_ENVELOPE), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 55501,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: {
                  OBJECTID: 55501,
                  PRTY_NMBR: uniqueTerm,
                  OFC_SBRB_NAME: 'GARDENS',
                  Shape__Area: 520,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }) as typeof fetch;

      // 1. Direct proxiedFetch must reject HTTP 200 ArcGIS error envelope
      await assert.rejects(
        () => proxiedFetch(`${COCT_FEATURE_ENDPOINTS.parcels}/query?f=geojson&where=1%3D1`),
        (err: unknown) => err instanceof ArcGisError && err.code === 400,
      );
      assert.equal(fetchCount, 1);

      // 2. searchCCTParcels handles the rejection without caching in geoJsonQueryCache
      const firstResult = await searchCCTParcels(uniqueTerm);
      assert.deepEqual(firstResult.features, []);
      assert.equal(fetchCount, 2);

      // 3. Subsequent searchCCTParcels for the same term must re-fetch and return live features
      const recoveredResult = await searchCCTParcels(uniqueTerm);
      assert.equal(fetchCount, 3, 'Error response must not have been cached in geoJsonQueryCache');
      assert.equal(recoveredResult.features.length, 1);
      assert.equal(recoveredResult.features[0].properties.PRTY_NMBR, uniqueTerm);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevViteApiBase === undefined) {
        delete process.env.VITE_API_BASE_URL;
      } else {
        process.env.VITE_API_BASE_URL = prevViteApiBase;
      }
    }
  });
});
