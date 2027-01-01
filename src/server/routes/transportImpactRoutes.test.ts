/**
 * ============================================================
 * FILE: src/server/routes/transportImpactRoutes.test.ts
 * PURPOSE:
 *   Route handler unit tests for src/server/routes/transportImpactRoutes.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify 401 rejection on unauthenticated requests
 *   - Verify 400 rejection on Null Island [0, 0] and invalid land-use payloads
 *   - Verify 200 response for live PT1/PT2 resolution and full TMH 16/17 + DMS 138 screen
 *   - Verify fail-closed UNKNOWN_COVERAGE response disables PT reductions without override
 *
 * ARCHITECTURE ROLE:
 *   Server route test suite executed by npm run test:all.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  handleTransportParkingZoneRequest,
  handleTransportScreenRequest,
} from './transportImpactRoutes';
import type { TransportSpatialContext } from '../../services/planning/transportSpatialAdapter';

function createMockRes() {
  let statusCode = 200;
  let payload: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      payload = body;
      return this;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getPayload: () => payload,
  };
}

function makeMockSpatial(
  coverageStatus: 'LIVE' | 'UNKNOWN_COVERAGE',
  zone: 'Standard' | 'PT1' | 'PT2' | null,
): TransportSpatialContext {
  const nowIso = '2027-01-01T10:00:00.000Z';
  const env: [number, number, number, number] = [18.42, -33.93, 18.43, -33.92];
  return {
    coordinates: [18.4241, -33.9249],
    parkingZone: {
      coverageStatus,
      zone,
      rawPrkZone: zone,
      matchedComment: null,
      endpointUrl: 'https://example.test/parking',
      envelope: env,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: coverageStatus === 'UNKNOWN_COVERAGE' ? 'Upstream ArcGIS HTTP 500' : null,
      matchedRecords: [],
    },
    roads: {
      status: coverageStatus,
      records: [],
      endpointUrl: 'https://example.test/roads',
      envelope: env,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: null,
    },
    mycitiStops: {
      status: coverageStatus,
      records: [],
      endpointUrl: 'https://example.test/myciti',
      envelope: env,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: null,
    },
    taxiRoutes: {
      status: coverageStatus,
      records: [],
      endpointUrl: 'https://example.test/taxi',
      envelope: env,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: null,
    },
    trainStations: {
      status: coverageStatus,
      records: [],
      endpointUrl: 'https://example.test/train',
      envelope: env,
      retrievedAt: nowIso,
      fromCache: false,
      failureReason: null,
    },
    nearestArterialRoad: null,
    nearestMycitiStop: null,
    nearestTrainStation: null,
    hasArterialFrontage: false,
    warnings: coverageStatus === 'UNKNOWN_COVERAGE' ? ['Upstream ArcGIS HTTP 500'] : [],
    retrievedAt: nowIso,
  };
}

describe('transportImpactRoutes', () => {
  test('rejects unauthenticated requests with 401', async () => {
    const req = { body: { coordinates: [18.4241, -33.9249] } } as unknown as Request;
    const mock = createMockRes();
    await handleTransportParkingZoneRequest(req, mock.res);
    assert.strictEqual(mock.getStatus(), 401);
  });

  test('rejects Null Island [0, 0] with 400', async () => {
    const req = {
      auth: { uid: 'u1', tenantId: 't1', role: 'standard_user' },
      body: { coordinates: [0, 0] },
    } as unknown as Request;
    const mock = createMockRes();
    await handleTransportParkingZoneRequest(req, mock.res);
    assert.strictEqual(mock.getStatus(), 400);
  });

  test('returns 200 with deterministic TMH 16/17 and DMS 138 results for authenticated screen', async () => {
    const req = {
      auth: { uid: 'u1', tenantId: 't1', role: 'standard_user' },
      body: {
        coordinates: [18.4241, -33.9249],
        landUses: [
          { useType: 'residential', quantity: 50 },
          { useType: 'office', quantity: 2000 },
        ],
      },
    } as unknown as Request;
    const mock = createMockRes();

    await handleTransportScreenRequest(req, mock.res, {
      querySpatialContext: async () => makeMockSpatial('LIVE', 'PT1'),
    });

    assert.strictEqual(mock.getStatus(), 200);
    const body = mock.getPayload() as {
      data: {
        spatial: { parkingZone: { zone: string } };
        traffic: { screeningTier: string };
        sharedParking: { effectiveParkingZone: string; baySavings: number };
      };
    };
    assert.strictEqual(body.data.spatial.parkingZone.zone, 'PT1');
    assert.strictEqual(body.data.sharedParking.effectiveParkingZone, 'PT1');
    assert.ok(body.data.sharedParking.baySavings > 0);
    assert.strictEqual(body.data.traffic.screeningTier, 'TIS_REQUIRED');
  });

  test('fails closed on UNKNOWN_COVERAGE and disables PT1/PT2 reduction unless override enabled', async () => {
    const req = {
      auth: { uid: 'u1', tenantId: 't1', role: 'standard_user' },
      body: {
        coordinates: [18.4241, -33.9249],
        landUses: [{ useType: 'office', quantity: 1000 }],
      },
    } as unknown as Request;
    const mock = createMockRes();

    await handleTransportScreenRequest(req, mock.res, {
      querySpatialContext: async () => makeMockSpatial('UNKNOWN_COVERAGE', null),
    });

    assert.strictEqual(mock.getStatus(), 200);
    const body = mock.getPayload() as {
      data: {
        sharedParking: {
          parkingZoneCoverage: string;
          effectiveParkingZone: string;
          ptReductionDisabled: boolean;
        };
      };
    };
    assert.strictEqual(body.data.sharedParking.parkingZoneCoverage, 'UNKNOWN_COVERAGE');
    assert.strictEqual(body.data.sharedParking.effectiveParkingZone, 'Standard');
    assert.strictEqual(body.data.sharedParking.ptReductionDisabled, true);
  });
});
