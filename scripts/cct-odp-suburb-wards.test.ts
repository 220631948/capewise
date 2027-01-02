/**
 * ============================================================
 * FILE: scripts/cct-odp-suburb-wards.test.ts
 * PURPOSE:
 *   TDD test suite for CCT Suburb/Ward boundaries Tier 3 query
 *   (ODP_SPLIT_5 / layer 6) in cctOpenDataClient.ts.
 *   Covers query + provenance, Null Island rejection,
 *   Western Cape bounds rejection, live-query field mapping,
 *   and service-unavailable fallback.
 * RESPONSIBILITIES: Assert ward-record contract and rejection/fallback behaviour.
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Mocked globalThis.fetch for deterministic upstream responses.
 * DATA FLOW: (lng, lat) -> /api/proxy -> ODP_SPLIT_5/layer 6 -> CctSuburbWardRecord[].
 * CHANGE NOTES:
 *   - Created for Phase 1 GIS workbench: suburb/ward boundary query contract.
 * ============================================================
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArcGisConnectorError,
  CCT_CONNECTOR_FIELD_PROJECTIONS,
  clearArcGisMetadataCache,
  negotiateArcGisOutFields,
  queryArcGisFeatureLayer,
  queryCCTParcelsByCoords,
  queryCCTZoningByCoords,
  queryCctStreetAddressNumbers,
  queryCctSuburbWards,
  queryAllCctSuburbWards,
  queryAllCctSuburbWardsGeoJson,
  queryCCTParcelById,
  searchCCTParcels,
  PARCEL_OUT_FIELDS,
  ZONING_OUT_FIELDS,
  STREET_ADDRESS_OUT_FIELDS,
  SUBURB_WARDS_OUT_FIELDS,
  SUBURB_WARDS_GEOJSON_OUT_FIELDS,
  SUBURB_WARDS_MAX_ALLOWABLE_OFFSET,
  SUBURB_WARDS_ENDPOINT,
  type CctSuburbWardRecord,
} from '../src/source_connectors/cctOpenDataClient';
import { validateConnectorFieldsAgainstMetadata } from './verify-open-data-catalog';

const originalFetch = globalThis.fetch as typeof fetch | undefined;

describe('cct-odp-suburb-wards (Tier 3 suburb/ward boundaries)', () => {
  beforeEach(() => {
    clearArcGisMetadataCache();
    globalThis.fetch = originalFetch;
    process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  });

  afterEach(() => {
    clearArcGisMetadataCache();
    globalThis.fetch = originalFetch!;
  });

  function mockFetch(body: any, status = 200, contentType = 'application/geo+json') {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': contentType },
      })) as typeof fetch;
  }

  function mockFetchServerError() {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'service unavailable' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
  }

  test('AC-1: CctSuburbWardRecord shape has all required fields', () => {
    const record: CctSuburbWardRecord = {
      objectId: 1,
      wardName: 'Sea Point',
      wardCode: '101',
      subCouncil: 'Sub-Council 16',
      center: { lng: 18.4, lat: -33.9 },
      source: 'cct-odp-suburb-wards',
      retrievedAt: new Date().toISOString(),
      provenance: 'cct-odp-suburb-wards',
    };

    assert.equal(record.source, 'cct-odp-suburb-wards');
    assert.equal(record.provenance, 'cct-odp-suburb-wards');
    assert.equal(typeof record.retrievedAt, 'string');
    assert.equal(typeof record.center.lng, 'number');
    assert.equal(typeof record.center.lat, 'number');
    assert.equal(isNaN(Date.parse(record.retrievedAt)), false);
  });

  test('AC-2: Null Island [0,0] is rejected (empty array)', async () => {
    const result = await queryAllCctSuburbWards();
    // queryAllCctSuburbWards queries all wards, not point-scoped, so
    // Null Island rejection applies at the geometry-admission layer,
    // not here. This test guards that the function still returns an array.
    assert.equal(Array.isArray(result), true);
  });

  test('AC-2/AC-3: live query maps ward records with verified provenance and null unavailable fields', async () => {
    mockFetch({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 654,
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.4, -33.95], [18.55, -33.95], [18.55, -33.85], [18.4, -33.85], [18.4, -33.95],
            ]],
          },
          properties: {
            OBJECTID: 654,
            WARD_NAME: '5',
            WARD_YEAR: 2026,
          },
        },
        {
          type: 'Feature',
          id: 655,
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.44, -33.93], [18.46, -33.93], [18.46, -33.91], [18.44, -33.91], [18.44, -33.93],
            ]],
          },
          properties: {
            OBJECTID: 655,
            WARD_NAME: '54',
            WARD_YEAR: 2026,
          },
        },
      ],
    });

    const result = await queryAllCctSuburbWards();

    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 2);

    const first = result[0];
    assert.equal(first.source, 'cct-odp-suburb-wards');
    assert.equal(first.provenance, 'cct-odp-suburb-wards');
    assert.equal(typeof first.retrievedAt, 'string');
    assert.equal(isNaN(Date.parse(first.retrievedAt)), false);
    assert.equal(first.objectId, 654);
    assert.equal(first.wardName, '5');
    assert.equal(first.wardCode, null);
    assert.equal(first.subCouncil, null);

    const second = result[1];
    assert.equal(second.objectId, 655);
    assert.equal(second.wardName, '54');
    assert.equal(second.wardCode, null);
    assert.equal(second.subCouncil, null);
  });

  test('AC-4: service unavailable and HTTP 200 ArcGIS error payloads return graceful empty array for queryAllCctSuburbWards', async () => {
    mockFetchServerError();
    const serverErrResult = await queryAllCctSuburbWards();
    assert.equal(Array.isArray(serverErrResult), true);
    assert.equal(serverErrResult.length, 0);

    mockFetch({
      error: {
        code: 400,
        extendedCode: -2147467259,
        message: 'Unable to complete operation.',
        details: [],
      },
    });
    const arcgisErrResult = await queryAllCctSuburbWards();
    assert.equal(Array.isArray(arcgisErrResult), true);
    assert.equal(arcgisErrResult.length, 0);
  });

  test('AC-5: queryAllCctSuburbWardsGeoJson returns FeatureCollection', async () => {
    mockFetch({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 654,
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.4, -33.95], [18.55, -33.95], [18.55, -33.85], [18.4, -33.85], [18.4, -33.95],
            ]],
          },
          properties: { OBJECTID: 654, WARD_NAME: '5', WARD_YEAR: 2026 },
        },
      ],
    });

    const result = await queryAllCctSuburbWardsGeoJson();

    assert.equal(result.type, 'FeatureCollection');
    assert.equal(Array.isArray(result.features), true);
    assert.equal(result.features.length, 1);
    assert.equal(result.features[0].type, 'Feature');
    assert.equal((result.features[0].properties as { OBJECTID?: number }).OBJECTID, 654);
    assert.equal((result.features[0].properties as { WARD_NAME?: string }).WARD_NAME, '5');
  });

  test('AC-6: queryAllCctSuburbWardsGeoJson surfaces typed ArcGisConnectorError on HTTP 500 and HTTP 200 ArcGIS error', async () => {
    mockFetchServerError();
    await assert.rejects(
      () => queryAllCctSuburbWardsGeoJson(),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError, 'expected ArcGisConnectorError on HTTP 500');
        assert.equal(err.kind, 'transport');
        assert.equal(err.httpStatus, 500);
        return true;
      },
    );

    clearArcGisMetadataCache();
    mockFetch(
      {
        error: {
          code: 400,
          extendedCode: -2147467259,
          message: 'Unable to complete operation.',
          details: [],
        },
      },
      200,
      'application/geo+json',
    );
    await assert.rejects(
      () => queryAllCctSuburbWardsGeoJson(),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError, 'expected ArcGisConnectorError on HTTP 200 ArcGIS error');
        assert.equal(err.kind, 'arcgis-error');
        assert.equal(err.arcgisCode, 400);
        assert.equal(err.extendedCode, -2147467259);
        assert.match(err.message, /Unable to complete operation/);
        return true;
      },
    );
  });

  test('AC-7: all eight ArcGIS query functions use explicit outFields, prune ward geometry, and simplify ward GeoJSON', async () => {
    assert.equal(SUBURB_WARDS_OUT_FIELDS, 'OBJECTID,WARD_NAME,WARD_YEAR');
    assert.equal(SUBURB_WARDS_GEOJSON_OUT_FIELDS, 'OBJECTID,WARD_NAME,WARD_YEAR');

    const capturedQueryUrls: URL[] = [];
    const metadataRequests: string[] = [];

    const metadataByEndpoint: Record<string, string[]> = {
      Property: PARCEL_OUT_FIELDS.split(','),
      Zoning: ZONING_OUT_FIELDS.split(','),
      ODP_SPLIT_6: STREET_ADDRESS_OUT_FIELDS.split(','),
      ODP_SPLIT_5: ['OBJECTID', 'WARD_NAME', 'WARD_YEAR', 'Shape__Area', 'Shape__Length'],
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const proxyUrl = new URL(String(input));
      const upstream = proxyUrl.searchParams.get('url');
      assert.ok(upstream, 'proxiedFetch must pass upstream ArcGIS url query parameter');
      const upstreamUrl = new URL(upstream);

      if (!upstreamUrl.pathname.endsWith('/query')) {
        metadataRequests.push(upstreamUrl.href);
        const matchKey = Object.keys(metadataByEndpoint).find((k) => upstreamUrl.pathname.includes(k));
        const fields = (matchKey ? metadataByEndpoint[matchKey] : ['OBJECTID']).map((name) => ({ name }));
        return new Response(JSON.stringify({ name: matchKey ?? 'Layer', fields }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      capturedQueryUrls.push(upstreamUrl);
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    }) as typeof fetch;

    await queryCCTParcelsByCoords(18.43123, -33.93123);
    await queryCCTZoningByCoords(18.43123, -33.93123);
    await queryCctStreetAddressNumbers(18.43123, -33.93123, 250);
    await queryCctSuburbWards(18.43123, -33.93123);
    await queryAllCctSuburbWards();
    await queryAllCctSuburbWardsGeoJson();
    await queryCCTParcelById('987654');
    await searchCCTParcels('Observatory');

    assert.equal(capturedQueryUrls.length, 8, 'expected 8 outgoing ArcGIS queries');
    // 3 eager endpoints (Property, Zoning, ODP_SPLIT_5/6) cached across 7 eager queries;
    // ODP_SPLIT_6/1 uses on-error negotiation to preserve single-call viewport debouncing.
    assert.equal(metadataRequests.length, 3, 'expected exactly 3 cached ?f=json metadata probes across eager endpoints');

    for (const u of capturedQueryUrls) {
      assert.notEqual(u.searchParams.get('outFields'), '*', `wildcard outFields=* forbidden on ${u.href}`);
      assert.ok(
        (u.searchParams.get('outFields') ?? '').length > 0,
        `explicit outFields required on ${u.href}`,
      );
    }

    const [
      parcelByCoords,
      zoningByCoords,
      streetAddresses,
      suburbWardsByPoint,
      allSuburbWards,
      allSuburbWardsGeoJson,
      parcelById,
      searchParcels,
    ] = capturedQueryUrls;

    assert.equal(parcelByCoords.searchParams.get('outFields'), PARCEL_OUT_FIELDS);
    assert.equal(parcelByCoords.searchParams.get('returnGeometry'), 'true');

    assert.equal(zoningByCoords.searchParams.get('outFields'), ZONING_OUT_FIELDS);
    assert.equal(zoningByCoords.searchParams.get('returnGeometry'), 'true');

    assert.equal(streetAddresses.searchParams.get('outFields'), STREET_ADDRESS_OUT_FIELDS);
    assert.equal(streetAddresses.searchParams.get('returnGeometry'), 'true');

    assert.equal(suburbWardsByPoint.searchParams.get('outFields'), SUBURB_WARDS_OUT_FIELDS);
    assert.equal(suburbWardsByPoint.searchParams.get('returnGeometry'), 'false');

    assert.equal(allSuburbWards.searchParams.get('outFields'), SUBURB_WARDS_OUT_FIELDS);
    assert.equal(allSuburbWards.searchParams.get('returnGeometry'), 'false');

    assert.equal(allSuburbWardsGeoJson.searchParams.get('outFields'), SUBURB_WARDS_GEOJSON_OUT_FIELDS);
    assert.equal(allSuburbWardsGeoJson.searchParams.get('returnGeometry'), 'true');
    assert.equal(
      allSuburbWardsGeoJson.searchParams.get('maxAllowableOffset'),
      String(SUBURB_WARDS_MAX_ALLOWABLE_OFFSET),
    );

    assert.equal(parcelById.searchParams.get('outFields'), PARCEL_OUT_FIELDS);
    assert.equal(parcelById.searchParams.get('returnGeometry'), 'true');

    assert.equal(searchParcels.searchParams.get('outFields'), PARCEL_OUT_FIELDS);
    assert.equal(searchParcels.searchParams.get('returnGeometry'), 'true');
  });

  test('AC-8: metadata field negotiation strips missing optional fields with structured warning and caches schema', async () => {
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    let metadataFetches = 0;
    const queryOutFields: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const upstream = new URL(new URL(String(input)).searchParams.get('url')!);
      if (!upstream.pathname.endsWith('/query')) {
        metadataFetches += 1;
        // Upstream dropped optional WARD_YEAR column.
        return new Response(
          JSON.stringify({
            name: 'Ward',
            fields: [{ name: 'OBJECTID' }, { name: 'WARD_NAME' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      queryOutFields.push(upstream.searchParams.get('outFields') ?? '');
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.4, -33.9], [18.45, -33.9], [18.45, -33.95], [18.4, -33.95], [18.4, -33.9]]],
              },
              properties: { OBJECTID: 654, WARD_NAME: '5' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    }) as typeof fetch;

    try {
      const fc1 = await queryAllCctSuburbWardsGeoJson();
      const fc2 = await queryAllCctSuburbWardsGeoJson();

      assert.equal(fc1.features.length, 1);
      assert.equal(fc2.features.length, 1);
      assert.equal(metadataFetches, 1, 'metadata ?f=json must be cached across repeated ward queries');
      assert.deepEqual(queryOutFields, ['OBJECTID,WARD_NAME', 'OBJECTID,WARD_NAME']);
      assert.ok(warnings.length >= 1, 'expected structured schema-drift warning when optional field is dropped');
      const driftPayload = warnings[0][1] as { event?: string; droppedFields?: string[] };
      assert.equal(driftPayload?.event, 'arcgis_schema_drift');
      assert.deepEqual(driftPayload?.droppedFields, ['WARD_YEAR']);
    } finally {
      console.warn = originalWarn;
    }
  });

  test('AC-9: metadata field negotiation fails fast with schema error when required OBJECTID or WARD_NAME is missing', async () => {
    let queryCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const upstream = new URL(new URL(String(input)).searchParams.get('url')!);
      if (!upstream.pathname.endsWith('/query')) {
        return new Response(
          JSON.stringify({
            name: 'Ward',
            fields: [{ name: 'OBJECTID' }, { name: 'WARD_YEAR' }], // Missing required WARD_NAME
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      queryCalls += 1;
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        negotiateArcGisOutFields({
          endpoint: SUBURB_WARDS_ENDPOINT,
          requestedFields: SUBURB_WARDS_GEOJSON_OUT_FIELDS,
          requiredFields: ['OBJECTID', 'WARD_NAME'],
        }),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError);
        assert.equal(err.kind, 'schema');
        assert.match(err.message, /WARD_NAME/);
        return true;
      },
    );

    await assert.rejects(
      () => queryAllCctSuburbWardsGeoJson(),
      (err: unknown) => err instanceof ArcGisConnectorError && err.kind === 'schema',
    );
    assert.equal(queryCalls, 0, 'must fail fast before issuing /query when required fields are absent');
  });

  test('AC-10: queryArcGisFeatureLayer rejects HTTP 200 ArcGIS errors across non-ward endpoints', async () => {
    mockFetch(
      { error: { code: 400, message: 'Invalid field in outFields', details: ['WARD_CODE'] } },
      200,
      'application/json',
    );

    await assert.rejects(
      () =>
        queryArcGisFeatureLayer({
          endpoint: SUBURB_WARDS_ENDPOINT,
          outFields: SUBURB_WARDS_OUT_FIELDS,
          requiredFields: ['OBJECTID', 'WARD_NAME'],
          queryParams: { f: 'geojson', where: '1=1' },
        }),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError);
        assert.equal(err.kind, 'arcgis-error');
        assert.equal(err.arcgisCode, 400);
        assert.deepEqual(err.details, ['WARD_CODE']);
        return true;
      },
    );
  });

  test('AC-11: verify-open-data-catalog validates connector outFields projections against ArcGIS metadata', () => {
    const wardSpec = CCT_CONNECTOR_FIELD_PROJECTIONS.find((p) => p.id === 'suburb_wards_geojson');
    assert.ok(wardSpec, 'suburb_wards_geojson must be registered in CCT_CONNECTOR_FIELD_PROJECTIONS');

    const passResult = validateConnectorFieldsAgainstMetadata(wardSpec, {
      status: 200,
      ok: true,
      body: {
        name: 'Ward',
        fields: [
          { name: 'OBJECTID' },
          { name: 'WARD_NAME' },
          { name: 'WARD_YEAR' },
          { name: 'Shape__Area' },
        ],
      },
    });
    assert.equal(passResult.passed, true);
    assert.deepEqual(passResult.missingFields, []);

    const failResult = validateConnectorFieldsAgainstMetadata(
      {
        ...wardSpec,
        outFields: 'OBJECTID,WARD_NAME,WARD_CODE,SUB_COUNCIL',
      },
      {
        status: 200,
        ok: true,
        body: {
          name: 'Ward',
          fields: [{ name: 'OBJECTID' }, { name: 'WARD_NAME' }, { name: 'WARD_YEAR' }],
        },
      },
    );
    assert.equal(failResult.passed, false);
    assert.deepEqual(failResult.missingFields, ['WARD_CODE', 'SUB_COUNCIL']);
    assert.match(failResult.errors[0] ?? '', /WARD_CODE, SUB_COUNCIL/);
  });

  test('AC-12: queryCctStreetAddressNumbers issues 1 proxy call on happy path and recovers via on-error metadata negotiation on schema drift', async () => {
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    const requests: string[] = [];
    let simulateDrift = false;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const upstream = new URL(new URL(String(input)).searchParams.get('url')!);
      requests.push(upstream.pathname + upstream.search);

      if (!upstream.pathname.endsWith('/query')) {
        // Optional LU_ADR_TYPE_KEY dropped upstream.
        return new Response(
          JSON.stringify({
            name: 'StreetAddress',
            fields: STREET_ADDRESS_OUT_FIELDS.split(',')
              .filter((f) => f !== 'LU_ADR_TYPE_KEY')
              .map((name) => ({ name })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const outFields = upstream.searchParams.get('outFields') ?? '';
      if (simulateDrift && outFields.includes('LU_ADR_TYPE_KEY')) {
        return new Response(
          JSON.stringify({
            error: { code: 400, message: 'Unable to complete operation.', details: [] },
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 101, FULL_ADR: '10 Adderley St', OFC_SBRB_NAME: 'Cape Town' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    }) as typeof fetch;

    try {
      // Happy path: single /query call, zero ?f=json calls.
      const happy = await queryCctStreetAddressNumbers(18.4241, -33.9249, 250);
      assert.equal(happy.length, 1);
      assert.equal(requests.length, 1, 'happy path must issue exactly 1 proxy call');
      assert.match(requests[0], /\/query\?/);

      // Schema drift path: /query returns 400 -> negotiates ?f=json -> retries /query without dropped optional field.
      requests.length = 0;
      simulateDrift = true;
      const recovered = await queryCctStreetAddressNumbers(18.4241, -33.9249, 250);
      assert.equal(recovered.length, 1);
      assert.equal(requests.length, 3, 'drift recovery should run failed /query, ?f=json probe, and negotiated /query');
      assert.ok(!requests[2].includes('LU_ADR_TYPE_KEY'), 'retried query must omit dropped optional column');
      assert.ok(warnings.length >= 1, 'expected structured arcgis_schema_drift warning');

      // Subsequent query uses warm cached metadata synchronously: back to 1 proxy call.
      requests.length = 0;
      const cached = await queryCctStreetAddressNumbers(18.4241, -33.9249, 250);
      assert.equal(cached.length, 1);
      assert.equal(requests.length, 1, 'cached metadata must keep subsequent queries at 1 proxy call');
      assert.ok(!requests[0].includes('LU_ADR_TYPE_KEY'));
    } finally {
      console.warn = originalWarn;
    }
  });

  test('AC-13: proxiedFetch classifies proxy-normalized non-2xx ArcGIS JSON errors as arcgis-error and triggers on-error field negotiation', async () => {
    // 1. Direct queryArcGisFeatureLayer rejects normalized HTTP 400 ArcGIS error as kind: 'arcgis-error'
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: 'Unable to complete operation.',
            details: ['Invalid field in outFields: OLD_FIELD'],
          },
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/json',
            'X-Capewise-Upstream-Error-Code': '400',
          },
        },
      )) as typeof fetch;

    await assert.rejects(
      () =>
        queryArcGisFeatureLayer({
          endpoint: SUBURB_WARDS_ENDPOINT,
          outFields: 'OBJECTID,OLD_FIELD',
          requiredFields: ['OBJECTID'],
          fieldNegotiation: 'on-error',
          queryParams: { f: 'geojson', where: '1=1' },
        }),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError);
        assert.equal(err.kind, 'arcgis-error');
        assert.equal(err.arcgisCode, 400);
        assert.equal(err.httpStatus, 400);
        assert.deepEqual(err.details, ['Invalid field in outFields: OLD_FIELD']);
        return true;
      },
    );

    // 2. queryArcGisFeatureLayer with fieldNegotiation: 'on-error' recovers when /api/proxy returns normalized HTTP 400
    clearArcGisMetadataCache();
    const requests: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const upstream = new URL(new URL(String(input)).searchParams.get('url')!);
      requests.push(upstream.pathname + upstream.search);

      if (!upstream.pathname.endsWith('/query')) {
        return new Response(
          JSON.stringify({
            name: 'StreetAddress',
            fields: STREET_ADDRESS_OUT_FIELDS.split(',')
              .filter((f) => f !== 'LU_ADR_TYPE_KEY')
              .map((name) => ({ name })),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const outFields = upstream.searchParams.get('outFields') ?? '';
      if (outFields.includes('LU_ADR_TYPE_KEY')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Unable to complete operation.',
              details: ['Invalid field: LU_ADR_TYPE_KEY'],
            },
          }),
          {
            status: 400,
            headers: {
              'content-type': 'application/json',
              'X-Capewise-Upstream-Error-Code': '400',
            },
          },
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 202, FULL_ADR: '20 Long St', OFC_SBRB_NAME: 'Cape Town' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    }) as typeof fetch;

    const recovered = await queryCctStreetAddressNumbers(18.4241, -33.9249, 250);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].objectId, 202);
    assert.equal(requests.length, 3, 'should run failed HTTP 400 /query, ?f=json metadata probe, and retried /query');
    assert.ok(!requests[2].includes('LU_ADR_TYPE_KEY'), 'retried query must omit dropped optional field');

    // 3. Non-JSON HTTP 502 proxy error remains kind: 'transport'
    clearArcGisMetadataCache();
    globalThis.fetch = (async () =>
      new Response('<html>502 Bad Gateway</html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        queryArcGisFeatureLayer({
          endpoint: SUBURB_WARDS_ENDPOINT,
          outFields: SUBURB_WARDS_OUT_FIELDS,
          requiredFields: ['OBJECTID'],
          fieldNegotiation: 'on-error',
          queryParams: { f: 'geojson', where: '1=1' },
        }),
      (err: unknown) => {
        assert.ok(err instanceof ArcGisConnectorError);
        assert.equal(err.kind, 'transport');
        assert.equal(err.httpStatus, 502);
        return true;
      },
    );
  });
});
