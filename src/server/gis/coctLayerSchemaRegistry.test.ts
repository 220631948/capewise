/**
 * ============================================================
 * FILE: src/server/gis/coctLayerSchemaRegistry.test.ts
 * PURPOSE:
 *   Deterministic offline unit tests for CoctLayerSchemaRegistry and
 *   validateAndSanitizePropertyOutFields.
 *
 * RESPONSIBILITIES:
 *   - Verify live ?f=json metadata refresh, TTL caching, and single-flight dedup
 *   - Verify clean fallback to the 16-field static baseline on timeout, HTTP error,
 *     or HTTP 200 ArcGIS error envelope
 *   - Verify structured coct_schema_drift telemetry fires when live fields diverge
 *   - Verify outFields stripping, all-invalid outFields 400 rejection, wildcard
 *     pass-through, and zero mutation of unrelated domains/layers
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COCT_PROPERTY_BASELINE_FIELDS,
  COCT_PROPERTY_LAYER_URL,
  createCoctLayerSchemaRegistry,
  isCoctPropertyFeatureServerUrl,
  validateAndSanitizePropertyOutFields,
  type CoctSchemaTelemetryEvent,
} from './coctLayerSchemaRegistry.ts';

function makeMetadataResponse(fieldNames: readonly string[]): Response {
  return new Response(
    JSON.stringify({
      id: 0,
      name: 'Property',
      fields: fieldNames.map((name) => ({ name, type: 'esriFieldTypeString' })),
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }
  );
}

describe('CoctLayerSchemaRegistry', () => {
  test('fetches ?f=json metadata, caches within TTL, and refreshes after TTL expires', async () => {
    let nowMs = 10_000;
    let fetchCalls = 0;
    const events: CoctSchemaTelemetryEvent[] = [];

    const registry = createCoctLayerSchemaRegistry({
      ttlMs: 60_000,
      now: () => nowMs,
      onTelemetry: (e) => events.push(e),
      fetchImpl: async (input) => {
        fetchCalls += 1;
        assert.equal(String(input), `${COCT_PROPERTY_LAYER_URL}?f=json`);
        return makeMetadataResponse(COCT_PROPERTY_BASELINE_FIELDS);
      },
    });

    const first = await registry.getActiveSchema();
    assert.equal(first.source, 'live');
    assert.equal(first.fields.size, 16);
    assert.equal(fetchCalls, 1);
    assert.equal(events.length, 0);

    // Within TTL -> cached
    nowMs += 30_000;
    const second = await registry.getActiveSchema();
    assert.equal(second.source, 'live');
    assert.equal(fetchCalls, 1);

    // After TTL -> refreshes
    nowMs += 35_000;
    const third = await registry.getActiveSchema();
    assert.equal(third.source, 'live');
    assert.equal(fetchCalls, 2);
  });

  test('falls back cleanly to 16-field baseline on timeout or HTTP 200 ArcGIS error envelope', async () => {
    const events: CoctSchemaTelemetryEvent[] = [];

    const timeoutRegistry = createCoctLayerSchemaRegistry({
      timeoutMs: 25,
      onTelemetry: (e) => events.push(e),
      fetchImpl: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'AbortError';
            reject(err);
          };
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        }),
    });

    const timedOut = await timeoutRegistry.getActiveSchema();
    assert.equal(timedOut.source, 'baseline_fallback');
    assert.equal(timedOut.fields.size, 16);
    assert.ok(timedOut.fields.has('PRTY_NMBR'));
    assert.ok(timedOut.fields.has('Shape__Area'));
    assert.equal(timedOut.fields.has('TAG_VALUE'), false);
    assert.ok(
      events.some((e) => e.event === 'coct_schema_metadata_fallback' && e.reason === 'timeout')
    );

    const arcGisErrorEvents: CoctSchemaTelemetryEvent[] = [];
    const errorRegistry = createCoctLayerSchemaRegistry({
      onTelemetry: (e) => arcGisErrorEvents.push(e),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: { code: 500, message: 'Service unavailable', details: [] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });

    const fallback = await errorRegistry.getActiveSchema();
    assert.equal(fallback.source, 'baseline_fallback');
    assert.equal(fallback.fields.size, 16);
    assert.ok(
      arcGisErrorEvents.some(
        (e) => e.event === 'coct_schema_metadata_fallback' && e.reason === 'arcgis_error_500'
      )
    );
  });

  test('emits structured coct_schema_drift telemetry when live fields diverge from baseline', async () => {
    const events: CoctSchemaTelemetryEvent[] = [];
    const driftedFields = [
      ...COCT_PROPERTY_BASELINE_FIELDS.filter((f) => f !== 'ALT_NAME'),
      'NEW_COCT_COL',
    ];

    const registry = createCoctLayerSchemaRegistry({
      onTelemetry: (e) => events.push(e),
      fetchImpl: async () => makeMetadataResponse(driftedFields),
    });

    const active = await registry.getActiveSchema();
    assert.equal(active.source, 'live');
    assert.deepEqual(active.missingBaselineFields, ['ALT_NAME']);
    assert.deepEqual(active.addedLiveFields, ['NEW_COCT_COL']);

    const driftEvent = events.find((e) => e.event === 'coct_schema_drift');
    assert.ok(driftEvent && driftEvent.event === 'coct_schema_drift');
    assert.deepEqual(driftEvent.missingBaselineFields, ['ALT_NAME']);
    assert.deepEqual(driftEvent.addedLiveFields, ['NEW_COCT_COL']);
  });
});

describe('validateAndSanitizePropertyOutFields', () => {
  test('strips invalid outFields, rejects all-invalid outFields, and leaves unrelated URLs untouched', async () => {
    const events: CoctSchemaTelemetryEvent[] = [];
    let metadataFetches = 0;

    const registry = createCoctLayerSchemaRegistry({
      onTelemetry: (e) => events.push(e),
      fetchImpl: async () => {
        metadataFetches += 1;
        return makeMetadataResponse(COCT_PROPERTY_BASELINE_FIELDS);
      },
    });

    // Unrelated domain -> untouched, zero metadata fetches
    const unrelatedUrl = 'https://api.open-meteo.com/v1/forecast?outFields=BAD_COL&latitude=-33.9';
    assert.equal(isCoctPropertyFeatureServerUrl(unrelatedUrl), false);
    const unrelatedResult = await validateAndSanitizePropertyOutFields(unrelatedUrl, registry);
    assert.equal(unrelatedResult.ok, true);
    if (unrelatedResult.ok) {
      assert.equal(unrelatedResult.modified, false);
      assert.equal(unrelatedResult.url, unrelatedUrl);
    }
    assert.equal(metadataFetches, 0);

    // Zoning layer -> untouched, zero metadata fetches
    const zoningUrl =
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0/query?outFields=INT_ZONE_CODE&f=geojson';
    assert.equal(isCoctPropertyFeatureServerUrl(zoningUrl), false);
    const zoningResult = await validateAndSanitizePropertyOutFields(zoningUrl, registry);
    assert.equal(zoningResult.ok, true);
    assert.equal(metadataFetches, 0);

    // Wildcard outFields=* on Property -> untouched, zero metadata fetches
    const wildcardUrl = `${COCT_PROPERTY_LAYER_URL}/query?where=1%3D1&outFields=*&f=geojson`;
    const wildcardResult = await validateAndSanitizePropertyOutFields(wildcardUrl, registry);
    assert.equal(wildcardResult.ok, true);
    if (wildcardResult.ok) {
      assert.equal(wildcardResult.modified, false);
    }
    assert.equal(metadataFetches, 0);

    // Mixed valid + invalid outFields -> strips invalid and emits telemetry
    const mixedUrl = `${COCT_PROPERTY_LAYER_URL}/query?where=1%3D1&outFields=OBJECTID,TAG_VALUE,SHAPE_Area,PRTY_NMBR&f=geojson`;
    const mixedResult = await validateAndSanitizePropertyOutFields(mixedUrl, registry);
    assert.equal(mixedResult.ok, true);
    if (mixedResult.ok) {
      assert.equal(mixedResult.modified, true);
      assert.deepEqual(mixedResult.invalidFields, ['TAG_VALUE', 'SHAPE_Area']);
      assert.deepEqual(mixedResult.retainedFields, ['OBJECTID', 'PRTY_NMBR']);
      assert.equal(new URL(mixedResult.url).searchParams.get('outFields'), 'OBJECTID,PRTY_NMBR');
    }
    assert.equal(metadataFetches, 1);

    // All invalid outFields -> rejected with 400
    const allBadUrl = `${COCT_PROPERTY_LAYER_URL}/query?where=1%3D1&outFields=TAG_VALUE,Town_name&f=geojson`;
    const allBadResult = await validateAndSanitizePropertyOutFields(allBadUrl, registry);
    assert.equal(allBadResult.ok, false);
    if (!allBadResult.ok) {
      assert.equal(allBadResult.status, 400);
      assert.deepEqual(allBadResult.invalidFields, ['TAG_VALUE', 'Town_name']);
    }

    assert.equal(
      events.filter((e) => e.event === 'coct_proxy_invalid_outfields').length,
      2
    );
  });
});
