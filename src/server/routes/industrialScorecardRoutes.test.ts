/**
 * ============================================================
 * FILE: src/server/routes/industrialScorecardRoutes.test.ts
 * PURPOSE:
 *   Unit tests for `GET /api/planning/parcel/:id/industrial-scorecard`
 *   route handler: happy path, Null Island 400 rejection, missing parcel
 *   404 handling, and Eskom unmapped / degraded routing pass-through.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response as ExpressResponse } from 'express';
import { createIndustrialScorecardHandler } from './industrialScorecardRoutes';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '../../services/infrastructure/gridCapacityService';
import type { GridCapacityResult } from '../../types/gridCapacity';

function makeMockRes() {
  let statusCode = 200;
  let jsonBody: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  } as unknown as ExpressResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, any>,
  };
}

const UNMAPPED_GRID: GridCapacityResult = {
  evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
  coordinates: [18.54, -33.88],
  parcelSg26: 'C01600070000100100000',
  transmissionZones: [],
  distributionZones: [],
  supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
  statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
  provenance: {
    dataset: 'Electricity Transmission & Distribution Capacity',
    datasetId: 'DATA-032',
    attribution: 'City of Cape Town Open Data Portal',
    licence: 'City of Cape Town Open Data Terms of Use',
    retrievedAt: '2026-12-30T10:00:00.000Z',
    sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
  },
};

describe('GET /api/planning/parcel/:id/industrial-scorecard handler', () => {
  const failingFetch = (async () =>
    new globalThis.Response('down', { status: 503 })) as typeof fetch;

  it('returns 200 with full industrial scorecard for a valid GI2 parcel and query params', async () => {
    const handler = createIndustrialScorecardHandler({
      resolveParcel: (id) =>
        id === 'erf-gi2-1'
          ? {
              id: 'erf-gi2-1',
              zoning: 'GI2',
              areaSqm: 4500,
              center: { lng: 18.54, lat: -33.88 },
            }
          : undefined,
      scorecardDeps: {
        fetchImpl: failingFetch,
        gridCapacityFn: async () => UNMAPPED_GRID,
        routingProvider: null,
      },
    });

    const mock = makeMockRes();
    await handler(
      { params: { id: 'erf-gi2-1' }, query: {} } as unknown as Request,
      mock.res
    );

    assert.equal(mock.getStatus(), 200);
    const body = mock.getBody();
    assert.equal(body.success, true);
    assert.equal(body.data.zoning.resolvedCode, 'GI2');
    assert.equal(body.data.zoning.industrialYard.heavyVehicleTurningEnvelope.status, 'adequate');
    assert.equal(body.data.grid.isEskomDirectSupplyPossible, true);
    assert.equal(body.data.freight.status, 'unavailable');
  });

  it('returns 400 when Null Island [0, 0] coordinates are supplied', async () => {
    const handler = createIndustrialScorecardHandler({
      resolveParcel: () => undefined,
      scorecardDeps: {
        fetchImpl: failingFetch,
        gridCapacityFn: async () => UNMAPPED_GRID,
      },
    });

    const mock = makeMockRes();
    await handler(
      { params: { id: 'erf-null' }, query: { lng: '0', lat: '0' } } as unknown as Request,
      mock.res
    );

    assert.equal(mock.getStatus(), 400);
    assert.equal(mock.getBody().code, 'INVALID_COORDINATES');
  });

  it('returns 404 when parcel is not found and no coordinates are supplied', async () => {
    const handler = createIndustrialScorecardHandler({
      resolveParcel: () => undefined,
      scorecardDeps: {
        fetchImpl: failingFetch,
        gridCapacityFn: async () => UNMAPPED_GRID,
      },
    });

    const mock = makeMockRes();
    await handler(
      { params: { id: 'nonexistent-erf' }, query: {} } as unknown as Request,
      mock.res
    );

    assert.equal(mock.getStatus(), 404);
    assert.equal(mock.getBody().code, 'PARCEL_NOT_FOUND');
  });

  it('returns 200 redacted guest teaser when requireAuthForFull is true and caller is unauthenticated', async () => {
    const handler = createIndustrialScorecardHandler({
      requireAuthForFull: true,
      resolveParcel: (id) =>
        id === 'erf-gi2-1'
          ? {
              id: 'erf-gi2-1',
              zoning: 'GI2',
              areaSqm: 4500,
              center: { lng: 18.54, lat: -33.88 },
            }
          : undefined,
      scorecardDeps: {
        fetchImpl: failingFetch,
        gridCapacityFn: async () => UNMAPPED_GRID,
        routingProvider: null,
      },
    });

    const mock = makeMockRes();
    await handler(
      { params: { id: 'erf-gi2-1' }, query: {} } as unknown as Request,
      mock.res
    );

    assert.equal(mock.getStatus(), 200);
    const body = mock.getBody();
    assert.equal(body.success, true);
    assert.equal(body.mode, 'teaser');
    assert.equal(body.data.telemetryLocked, true);
    assert.equal(body.data.grid.installedMva, null);
    assert.equal(body.data.grid.firmMva, null);
    assert.equal(body.data.grid.spareBreakers, null);
    assert.ok(body.data.suitabilityBand);
    assert.ok(body.data.statutoryNotices.eskomDirectSupplyNotice);
  });
});
