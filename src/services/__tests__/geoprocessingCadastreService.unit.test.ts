/**
 * ============================================================
 * FILE: src/services/__tests__/geoprocessingCadastreService.unit.test.ts
 * PURPOSE:
 *   Unit tests for live City of Cape Town cadastre querying, GeoJSON
 *   normalization, EPSG:4326 validation, server spatial buffer/intersect
 *   integration, truncation detection, and fail-closed error handling.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/cct-cadastre/query URL contract and required ArcGIS params
 *   - Verify EPSG:4326 CAPE_TOWN_BBOX and zeroed [0, 0] coordinate rejection
 *   - Verify CoCT GeoJSON feature normalization and synthetic fixture stripping
 *   - Verify exact polygon intersection filtering and record-cap truncation
 *   - Verify fail-closed behavior on HTTP 500, network error, and fallback flags
 *   - Verify POST /api/spatial/buffer auth path and unauthenticated preview fallback
 *   - Verify POST /api/spatial/intersect overlap confirmation for drawn polygons
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/services/geoprocessingCadastreService.ts.
 *
 * KEY ELEMENTS:
 *   - buildGeoprocessingCadastreQueryUrl, computeGeometryEnvelope
 *   - normalizeCoctGeoJsonFeatureToParcel, fetchLiveGeoprocessingParcels
 *   - requestValidatedBufferPolygon, confirmDrawnPolygonIntersection
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geoprocessingCadastreService
 *   - @/services/cadastreProvenance
 *
 * DATA FLOW:
 *   Input:  Mocked fetch responses, EPSG:4326 coordinates, GeoJSON features
 *   Output: Assertions on normalized CadastreParcelRecord[] and error paths
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created unit tests for live geoprocessing cadastre service.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and network-free via injected fetcher mocks.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GeoprocessingQueryError,
  assertValidCapeTownCenter,
  buildGeoprocessingCadastreQueryUrl,
  computeGeometryEnvelope,
  confirmDrawnPolygonIntersection,
  fetchLiveGeoprocessingParcels,
  normalizeCoctGeoJsonFeatureToParcel,
  normalizePolygonFeature,
  requestValidatedBufferPolygon,
  type PolygonLikeFeature,
} from '@/services/geoprocessingCadastreService';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  isSyntheticFeatureOrRecord,
} from '@/services/cadastreProvenance';

const SEA_POINT_POLYGON: PolygonLikeFeature = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.382, -33.918],
        [18.392, -33.918],
        [18.392, -33.926],
        [18.382, -33.926],
        [18.382, -33.918],
      ],
    ],
  },
  properties: {},
};

function makeCoctFeature(overrides: {
  objectId?: number;
  erf?: string;
  suburb?: string;
  lng?: number;
  lat?: number;
  zoning?: string;
  area?: number;
  extraProps?: Record<string, unknown>;
} = {}): GeoJSON.Feature {
  const lng = overrides.lng ?? 18.387;
  const lat = overrides.lat ?? -33.922;
  const delta = 0.0002;
  return {
    type: 'Feature',
    id: overrides.objectId ?? 99001,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lng - delta, lat - delta],
          [lng + delta, lat - delta],
          [lng + delta, lat + delta],
          [lng - delta, lat + delta],
          [lng - delta, lat - delta],
        ],
      ],
    },
    properties: {
      OBJECTID: overrides.objectId ?? 99001,
      PRTY_NMBR: overrides.erf ?? '1452',
      STR_NAME: 'MAIN',
      ADR_NO: '120',
      LU_STR_NAME_TYPE: 'RD',
      OFC_SBRB_NAME: overrides.suburb ?? 'SEA POINT',
      ZONING: overrides.zoning ?? 'GR4',
      LU_LGL_STS_DSCR: 'General Residential 4',
      Shape__Area: overrides.area ?? 640,
      MARKET_VALUATION: 8500000,
      ...(overrides.extraProps ?? {}),
    },
  };
}

describe('geoprocessingCadastreService', () => {
  it('builds /api/cct-cadastre/query URL with required EPSG:4326 ArcGIS parameters', () => {
    const url = buildGeoprocessingCadastreQueryUrl(
      [18.382, -33.926, 18.392, -33.918],
      { maxRecords: 150, apiBaseUrl: 'https://api.example.test' },
    );
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/api/cct-cadastre/query');
    assert.equal(parsed.searchParams.get('upstream'), 'parcels');
    assert.equal(parsed.searchParams.get('f'), 'geojson');
    assert.equal(parsed.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(parsed.searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
    assert.equal(parsed.searchParams.get('returnGeometry'), 'true');
    assert.equal(parsed.searchParams.get('inSR'), '4326');
    assert.equal(parsed.searchParams.get('outSR'), '4326');
    assert.equal(parsed.searchParams.get('resultRecordCount'), '150');
    assert.equal(
      parsed.searchParams.get('geometry'),
      '18.382000,-33.926000,18.392000,-33.918000',
    );
  });

  it('rejects Null-Island [0, 0] and out-of-Cape-Town coordinates', () => {
    assert.throws(() => assertValidCapeTownCenter([0, 0]), GeoprocessingQueryError);
    assert.throws(() => assertValidCapeTownCenter([-33.92, 18.42]), GeoprocessingQueryError);
    assert.throws(() => assertValidCapeTownCenter([28.04, -26.20]), GeoprocessingQueryError);
    assert.deepEqual(assertValidCapeTownCenter([18.4241, -33.9249]), [18.4241, -33.9249]);

    const nullIslandPoly = normalizePolygonFeature({
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.001, -0.001],
            [0.001, -0.001],
            [0.001, 0.001],
            [-0.001, 0.001],
            [-0.001, -0.001],
          ],
        ],
      },
    });
    assert.ok(nullIslandPoly);
    assert.throws(() => computeGeometryEnvelope(nullIslandPoly), GeoprocessingQueryError);
  });

  it('normalizes CoCT GeoJSON features and strips synthetic demo fixtures', () => {
    const liveFeature = makeCoctFeature();
    const normalized = normalizeCoctGeoJsonFeatureToParcel(liveFeature);
    assert.ok(normalized);
    assert.equal(normalized.record.id, 'cct-99001');
    assert.equal(normalized.record.erfNumber, '1452');
    assert.equal(normalized.record.suburb, 'SEA POINT');
    assert.equal(normalized.record.address, '120 MAIN RD, SEA POINT');
    assert.equal(normalized.record.zoningCode, 'GR4');
    assert.equal(normalized.record.extentM2, 1642);
    assert.equal(normalized.record.valuationZar, 8500000);
    assert.equal(isSyntheticFeatureOrRecord(normalized.record), false);

    // Synthetic feature marked with DEMO_FIXTURE_CADASTRE must be stripped
    const syntheticFeature = makeCoctFeature({
      objectId: 99002,
      erf: '9999',
      extraProps: { dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE },
    });
    assert.equal(normalizeCoctGeoJsonFeatureToParcel(syntheticFeature), null);

    // Laundered Tier-2 fixture fingerprint (cct-1029) must be stripped
    const launderedFeature = makeCoctFeature({
      objectId: 1029,
      erf: '1029',
      lng: 18.472,
      lat: -34.058,
      extraProps: { address: '5 Retreat Road, Cafda Village, Cape Town' },
    });
    assert.equal(normalizeCoctGeoJsonFeatureToParcel(launderedFeature), null);
  });

  it('fetches live parcels, filters exact polygon intersection, and detects record-cap truncation', async () => {
    const insideFeature = makeCoctFeature({ objectId: 70001, erf: '701', lng: 18.387, lat: -33.922 });
    const outsideFeature = makeCoctFeature({ objectId: 70002, erf: '702', lng: 18.45, lat: -33.95 });
    const syntheticFeature = makeCoctFeature({
      objectId: 70003,
      erf: '703',
      lng: 18.387,
      lat: -33.922,
      extraProps: { isDemoFixture: true },
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      assert.ok(url.includes('/api/cct-cadastre/query?'));
      assert.ok(url.includes('upstream=parcels'));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [insideFeature, outsideFeature, syntheticFeature],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    };

    const result = await fetchLiveGeoprocessingParcels({
      queryPolygon: SEA_POINT_POLYGON,
      maxRecords: 3,
      fetcher: mockFetch,
      apiBaseUrl: 'http://localhost',
    });

    assert.equal(result.provenance, 'live-cadastre');
    assert.equal(result.parcels.length, 1);
    assert.equal(result.parcels[0].erfNumber, '701');
    assert.equal(result.truncated, true);
    assert.equal(result.totalFetched, 3);
  });

  it('fails closed on HTTP 500, network error, or upstream fallback flag', async () => {
    const failing500: typeof fetch = async () =>
      new Response(JSON.stringify({ error: 'Upstream failure' }), { status: 500 });
    await assert.rejects(
      () =>
        fetchLiveGeoprocessingParcels({
          queryPolygon: SEA_POINT_POLYGON,
          fetcher: failing500,
          apiBaseUrl: 'http://localhost',
        }),
      (err: unknown) => err instanceof GeoprocessingQueryError && err.code === 'HTTP_ERROR',
    );

    const fallbackPayload: typeof fetch = async () =>
      new Response(JSON.stringify({ features: [], fallback: true }), { status: 200 });
    await assert.rejects(
      () =>
        fetchLiveGeoprocessingParcels({
          queryPolygon: SEA_POINT_POLYGON,
          fetcher: fallbackPayload,
          apiBaseUrl: 'http://localhost',
        }),
      (err: unknown) => err instanceof GeoprocessingQueryError && err.code === 'UPSTREAM_FALLBACK',
    );

    const networkErr: typeof fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(
      () =>
        fetchLiveGeoprocessingParcels({
          queryPolygon: SEA_POINT_POLYGON,
          fetcher: networkErr,
          apiBaseUrl: 'http://localhost',
        }),
      (err: unknown) => err instanceof GeoprocessingQueryError && err.code === 'NETWORK_ERROR',
    );
  });

  it('calls POST /api/spatial/buffer when authenticated and falls back to Turf preview when unauthenticated', async () => {
    let capturedAuthHeader: string | null = null;
    const serverBufferFetch: typeof fetch = async (input, init) => {
      assert.ok(String(input).endsWith('/api/spatial/buffer'));
      assert.equal(init?.method, 'POST');
      const headers = new Headers(init?.headers);
      capturedAuthHeader = headers.get('Authorization');
      return new Response(
        JSON.stringify({
          feature: SEA_POINT_POLYGON,
          center: [18.387, -33.922],
          radiusMeters: 500,
          crs: 'EPSG:4326',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const serverRes = await requestValidatedBufferPolygon({
      center: [18.387, -33.922],
      radiusMeters: 500,
      fetcher: serverBufferFetch,
      getIdToken: async () => 'mock-bearer-value',
      apiBaseUrl: 'http://localhost',
    });
    assert.equal(serverRes.source, 'server');
    assert.equal(capturedAuthHeader, 'Bearer mock-bearer-value');

    let fetchCalled = false;
    const unauthRes = await requestValidatedBufferPolygon({
      center: [18.387, -33.922],
      radiusMeters: 500,
      fetcher: async () => {
        fetchCalled = true;
        return new Response('', { status: 500 });
      },
      getIdToken: async () => null,
      apiBaseUrl: 'http://localhost',
    });
    assert.equal(unauthRes.source, 'client-preview');
    assert.equal(fetchCalled, false);
    assert.equal(unauthRes.feature.geometry.type, 'Polygon');
  });

  it('confirms drawn polygon overlap via POST /api/spatial/intersect when authenticated', async () => {
    const normalized = normalizeCoctGeoJsonFeatureToParcel(makeCoctFeature());
    assert.ok(normalized);

    let calledIntersect = false;
    const okFetch: typeof fetch = async (input, init) => {
      calledIntersect = true;
      assert.ok(String(input).endsWith('/api/spatial/intersect'));
      assert.equal(init?.method, 'POST');
      return new Response(JSON.stringify({ intersects: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const confirmed = await confirmDrawnPolygonIntersection({
      drawnPolygon: SEA_POINT_POLYGON,
      parcel: normalized.record,
      parcelGeometry: normalized.geometry,
      fetcher: okFetch,
      getIdToken: async () => 'mock-bearer-value',
      apiBaseUrl: 'http://localhost',
    });
    assert.equal(calledIntersect, true);
    assert.equal(confirmed.confirmed, true);
    assert.equal(confirmed.source, 'server');

    const rejected = await confirmDrawnPolygonIntersection({
      drawnPolygon: SEA_POINT_POLYGON,
      parcel: normalized.record,
      parcelGeometry: normalized.geometry,
      fetcher: async () =>
        new Response(JSON.stringify({ intersects: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      getIdToken: async () => 'mock-bearer-value',
      apiBaseUrl: 'http://localhost',
    });
    assert.equal(rejected.confirmed, false);
    assert.equal(rejected.source, 'server');
  });
});
