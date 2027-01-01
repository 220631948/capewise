/**
 * ============================================================
 * FILE: src/server/routes/aviationAirspaceRoutes.test.ts
 * PURPOSE:
 *   Unit tests for `src/server/routes/aviationAirspaceRoutes.ts` verifying
 *   coordinate and GeoJSON polygon validation, deterministic OLS/RPAS screening,
 *   pinned catalog version metadata, and fail-closed UNKNOWN_COVERAGE handling.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered route unit test suite executed by `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createAviationAirspaceHandler,
  validateGeoJsonPolygonGeometry,
} from './aviationAirspaceRoutes';
import { CAPE_TOWN_AVIATION_CATALOG_VERSION } from '../../data/capeTownAviationCatalog';

function createMockRes(): {
  res: Response;
  statusCode: number;
  body: Record<string, unknown> | null;
} {
  const state: { statusCode: number; body: Record<string, unknown> | null } = {
    statusCode: 200,
    body: null,
  };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;

  return {
    res,
    get statusCode() {
      return state.statusCode;
    },
    get body() {
      return state.body;
    },
  };
}

describe('aviationAirspaceRoutes', () => {
  test('POST handler returns deterministic OLS/RPAS screening verdict and pinned catalog version', () => {
    const handler = createAviationAirspaceHandler();
    const mock = createMockRes();
    const req = {
      body: {
        coordinates: [18.618, -33.9648],
        groundElevationAmslM: 42.0,
        proposedHeightM: 55.0,
        zoningCode: 'GB7',
      },
      query: {},
      params: {},
    } as unknown as Request;

    handler(req, mock.res);

    assert.strictEqual(mock.statusCode, 200);
    assert.strictEqual(mock.body?.success, true);
    const catalog = mock.body?.catalog as Record<string, unknown>;
    const data = mock.body?.data as Record<string, any>;
    assert.strictEqual(catalog.version, CAPE_TOWN_AVIATION_CATALOG_VERSION);
    assert.strictEqual(data.overallVerdict, 'CONSTRAINT_IDENTIFIED');
    assert.strictEqual(data.ols.verdict, 'OLS_BREACH');
    assert.strictEqual(data.rpas.zoneClass, 'AERODROME_EXCLUSION_10KM');
  });

  test('fails closed to UNKNOWN_COVERAGE when groundElevationAmslM is omitted', () => {
    const handler = createAviationAirspaceHandler();
    const mock = createMockRes();
    const req = {
      body: {
        coordinates: [18.618, -33.9648],
        proposedHeightM: 25.0,
      },
      query: {},
      params: {},
    } as unknown as Request;

    handler(req, mock.res);

    assert.strictEqual(mock.statusCode, 200);
    const data = mock.body?.data as Record<string, any>;
    assert.strictEqual(data.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(data.ols.verdict, 'UNKNOWN_COVERAGE');
  });

  test('rejects origin [0, 0] and malformed GeoJSON polygon geometry with 400', () => {
    const handler = createAviationAirspaceHandler();

    const originMock = createMockRes();
    handler(
      {
        body: { coordinates: [0, 0], groundElevationAmslM: 10 },
        query: {},
        params: {},
      } as unknown as Request,
      originMock.res,
    );
    assert.strictEqual(originMock.statusCode, 400);
    assert.strictEqual(originMock.body?.code, 'INVALID_COORDINATES');

    const badGeomMock = createMockRes();
    handler(
      {
        body: {
          coordinates: [18.618, -33.9648],
          geometry: { type: 'Point', coordinates: [18.618, -33.9648] },
        },
        query: {},
        params: {},
      } as unknown as Request,
      badGeomMock.res,
    );
    assert.strictEqual(badGeomMock.statusCode, 400);
    assert.strictEqual(badGeomMock.body?.code, 'INVALID_GEOMETRY');
  });

  test('validates EPSG:4326 polygon geometry rings and resolves parcel from store', () => {
    const validPolygon = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18.617, -33.965],
          [18.619, -33.965],
          [18.619, -33.964],
          [18.617, -33.964],
          [18.617, -33.965],
        ],
      ],
    };
    const geomCheck = validateGeoJsonPolygonGeometry(validPolygon);
    assert.strictEqual(geomCheck.valid, true);

    const handler = createAviationAirspaceHandler({
      resolveParcel: (id) =>
        id === 'erf-101'
          ? {
              id: 'erf-101',
              zoning: 'GB6',
              elevationAmslM: 42.0,
              center: { lng: 18.618, lat: -33.9648 },
            }
          : undefined,
    });

    const mock = createMockRes();
    handler(
      {
        params: { id: 'erf-101' },
        query: { proposedHeightM: '20' },
        body: {},
      } as unknown as Request,
      mock.res,
    );

    assert.strictEqual(mock.statusCode, 200);
    assert.strictEqual(mock.body?.parcelId, 'erf-101');
    const data = mock.body?.data as Record<string, any>;
    assert.strictEqual(data.groundElevationAmslM, 42.0);
    assert.strictEqual(data.ols.governingOlsCeilingAmslM, 91.0);
  });
});
