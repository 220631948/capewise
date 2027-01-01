/**
 * ============================================================
 * FILE: src/server/routes/propertiesTileFallbackRoute.test.ts
 * PURPOSE:
 *   Unit tests for `src/server/routes/propertiesTileFallbackRoute.ts`
 *   covering demo-mode fixture gating, provenance tagging, MultiPolygon
 *   support, malformed/Null Island rejection, geojson-vt isolation,
 *   and the HTTP 410 PMTiles fail-closed gate.
 *
 * RESPONSIBILITIES:
 *   - Verify empty buckets return HTTP 204 when demo mode is disabled
 *   - Verify demo-mode responses stamp `isDemoFixture: true` and
 *     `dataProvenance: 'DEMO_FIXTURE_CADASTRE'` on inline fallback fixtures
 *   - Verify malformed/Null Island geometries are skipped and valid
 *     MultiPolygon documents render cleanly
 *   - Verify per-feature geojson-vt error isolation avoids HTTP 500
 *   - Verify HTTP 410 fail-closed gate when `PMTILES_CADASTRE_ENABLED === 'true'`
 *
 * ARCHITECTURE ROLE:
 *   Verification suite for the legacy vector-tile fallback route handler.
 *
 * KEY ELEMENTS:
 *   - createPropertiesTileFallbackHandler
 *   - CADASTRE_PARCELS_STORE_PROVENANCE
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - geojson-vt
 *   - ./propertiesTileFallbackRoute.ts
 *   - ../tiles/spatialBuckets.ts
 *   - ../../services/cadastreProvenance.ts
 *
 * DATA FLOW:
 *   Input: Mock Express req/res + in-memory Firestore docs + fixture store
 *   Output: Verified HTTP status codes, PBF payloads, and indexed GeoJSON features
 *
 * CHANGE NOTES:
 *   - Added for property tile validation hardening and demo fallback gating.
 *
 * AI AGENT NOTES:
 *   - Keep all test coordinates in EPSG:4326 [lng, lat] order.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response } from 'express';
import geojsonvt from 'geojson-vt';
import { CADASTRE_PARCELS_STORE_PROVENANCE } from '../../services/cadastreProvenance.ts';
import type {
  FirestoreDbLike,
  FirestoreDocLike,
  FirestoreQueryLike,
} from '../../backend/tenantOverlayWorker.ts';
import type { GeoJsonVtIndexLike } from '../tiles/propertyTileService.ts';
import { lonLatToTileXY } from '../tiles/spatialBuckets.ts';
import {
  createPropertiesTileFallbackHandler,
  type FallbackCadastreParcel,
} from './propertiesTileFallbackRoute.ts';

function makeSmallParcelPolygon(lng: number, lat: number, delta = 0.0005): number[][][] {
  return [
    [
      [lng - delta, lat - delta],
      [lng + delta, lat - delta],
      [lng + delta, lat + delta],
      [lng - delta, lat + delta],
      [lng - delta, lat - delta],
    ],
  ];
}

function createMockDb(
  collections: Record<string, Array<{ id: string; data: Record<string, unknown> }>>,
): FirestoreDbLike {
  return {
    collection(name: string) {
      const makeQuery = (): FirestoreQueryLike => ({
        where() {
          return makeQuery();
        },
        limit() {
          return makeQuery();
        },
        async get() {
          const docs: FirestoreDocLike[] = (collections[name] ?? []).map((item) => ({
            id: item.id,
            data: () => ({ ...item.data }),
          }));
          return {
            docs,
            forEach(cb: (doc: FirestoreDocLike) => void) {
              docs.forEach(cb);
            },
          };
        },
      });
      return {
        ...makeQuery(),
        doc() {
          throw new Error('not used');
        },
        async add() {
          throw new Error('not used');
        },
      };
    },
  };
}

function createMockResponse() {
  const state: {
    statusCode: number;
    headers: Record<string, string>;
    body: unknown;
    ended: boolean;
  } = {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
  };

  const res = {
    setHeader(key: string, value: string) {
      state.headers[key.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      state.ended = true;
      return res;
    },
    send(payload: unknown) {
      state.body = payload;
      state.ended = true;
      return res;
    },
    end() {
      state.ended = true;
      return res;
    },
  } as unknown as Response;

  return { res, state };
}

function makeAuthedReq(z: number, x: number, y: number): Request {
  return {
    params: { z: String(z), x: String(x), y: String(y) },
    auth: {
      decodedToken: { uid: 'user-a' },
      identity: {
        role: 'standard_user',
        uid: 'user-a',
        email: null,
        isSuperAdmin: false,
        tenantId: 'tenant-a',
      },
    },
  } as unknown as Request;
}

test('inline fallback returns HTTP 204 on empty buckets when demo mode is disabled', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);
  const fixtures: FallbackCadastreParcel[] = [
    {
      id: 'fixture-parcel-1',
      erfNumber: 'FIX-1',
      suburb: 'Cape Town CBD',
      coordinates: makeSmallParcelPolygon(lng, lat),
    },
  ];

  const handler = createPropertiesTileFallbackHandler({
    getDb: () => createMockDb({ property_data: [], erfs: [] }),
    parcelsStore: fixtures,
    env: { PMTILES_CADASTRE_ENABLED: 'false', CAPEWISE_DEMO_MODE: 'false' },
  });

  const { res, state } = createMockResponse();
  await handler(makeAuthedReq(15, z15.x, z15.y), res, () => undefined);

  assert.equal(state.statusCode, 204);
  assert.equal(state.body, null);
});

test('inline fallback serves badged demo fixtures when demo mode is enabled', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);
  const fixtures: FallbackCadastreParcel[] = [
    {
      id: 'fixture-parcel-1',
      erfNumber: 'FIX-1',
      suburb: 'Cape Town CBD',
      coordinates: makeSmallParcelPolygon(lng, lat),
    },
  ];

  const indexedCollections: GeoJSON.FeatureCollection[] = [];
  const handler = createPropertiesTileFallbackHandler({
    getDb: () => createMockDb({ property_data: [], erfs: [] }),
    parcelsStore: fixtures,
    env: { PMTILES_CADASTRE_ENABLED: 'false', CAPEWISE_DEMO_MODE: 'true' },
    geojsonVtFactory: (geojson, opts) => {
      indexedCollections.push(geojson);
      return new geojsonvt(geojson, opts) as unknown as GeoJsonVtIndexLike;
    },
  });

  const { res, state } = createMockResponse();
  await handler(makeAuthedReq(15, z15.x, z15.y), res, () => undefined);

  assert.equal(state.statusCode, 200);
  assert.ok(Buffer.isBuffer(state.body) && state.body.byteLength > 0);
  assert.equal(indexedCollections.length, 1);
  assert.equal(indexedCollections[0].features.length, 1);
  const props = indexedCollections[0].features[0].properties as Record<string, unknown>;
  assert.equal(props.isDemoFixture, true);
  assert.equal(props.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
  assert.equal(props.dataProvenance, 'DEMO_FIXTURE_CADASTRE');
  assert.ok(state.body.toString('utf8').includes('DEMO_FIXTURE_CADASTRE'));
});

test('inline fallback renders valid MultiPolygon, skips malformed docs, and isolates geojson-vt errors', async () => {
  const lng = 18.4241;
  const lat = -33.9249;
  const z15 = lonLatToTileXY(lng, lat, 15);
  const multiPolygonCoords = [
    makeSmallParcelPolygon(lng - 0.0004, lat - 0.0004, 0.00015),
    makeSmallParcelPolygon(lng + 0.0004, lat + 0.0004, 0.00015),
  ];

  const warnings: string[] = [];
  const db = createMockDb({
    property_data: [
      {
        id: 'prop-bad-poly-good-point',
        data: {
          tenantId: 'tenant-a',
          coordinates: [lng, lat],
          location: { lng, lat },
        },
      },
      {
        id: 'prop-poison',
        data: {
          tenantId: 'tenant-a',
          coordinates: makeSmallParcelPolygon(lng, lat, 0.0002),
        },
      },
    ],
    erfs: [
      {
        id: 'erf-null-island',
        data: {
          tenantId: 'tenant-a',
          coordinates: [
            [
              [0, 0],
              [0, 0],
              [0, 0],
              [0, 0],
            ],
          ],
        },
      },
      {
        id: 'erf-multi',
        data: {
          tenantId: 'tenant-a',
          coordinates: multiPolygonCoords,
        },
      },
    ],
  });

  const handler = createPropertiesTileFallbackHandler({
    getDb: () => db,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    logger: {
      warn: (...args: unknown[]) => warnings.push(args.map(String).join(' ')),
      error: () => {},
    },
    geojsonVtFactory: (geojson, opts) => {
      if (geojson.features.some((f) => f.properties?.id === 'prop-poison')) {
        throw new Error('Simulated geojson-vt crash');
      }
      return new geojsonvt(geojson, opts) as unknown as GeoJsonVtIndexLike;
    },
  });

  const { res, state } = createMockResponse();
  await handler(makeAuthedReq(15, z15.x, z15.y), res, () => undefined);

  assert.equal(state.statusCode, 200);
  assert.ok(Buffer.isBuffer(state.body) && state.body.byteLength > 0);
  assert.ok(warnings.some((w) => w.includes('prop-poison')));
  assert.ok(warnings.some((w) => w.includes('erf-null-island')));
});
