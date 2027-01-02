/**
 * ============================================================
 * FILE: src/server/routes/socialFacilityRoutes.test.ts
 * PURPOSE:
 *   Unit tests for src/server/routes/socialFacilityRoutes.ts covering
 *   Cache-Control: no-store on 400, unavailable, and 500 responses, and
 *   sendSafeError + Sentry captureException telemetry on unexpected failures.
 *
 * RESPONSIBILITIES:
 *   - Verify 400 INVALID_COORDINATES sets Cache-Control: no-store.
 *   - Verify 200 available fire station summary caches publicly (max-age=300)
 *     while status === 'unavailable' emits Cache-Control: no-store.
 *   - Verify unexpected exceptions in fire-station and ward-gap handlers
 *     return HTTP 500 via sendSafeError with Cache-Control: no-store and
 *     report the error to Sentry.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/server/routes/socialFacilityRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - handleNearestFireStationRequest() test cases
 *   - handleSocialFacilityWardGapRequest() test cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express
 *   - ./socialFacilityRoutes.ts
 *
 * DATA FLOW:
 *   Input: Mocked Express req/res and injected service/Sentry stubs
 *   Output: Assertions over status codes, headers, JSON bodies, and Sentry calls
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created to verify error telemetry and Cache-Control: no-store.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  handleNearestFireStationRequest,
  handleSocialFacilityWardGapRequest,
} from './socialFacilityRoutes.ts';

function makeMockRes() {
  const out = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
  };
  const res = {
    status(code: number) {
      out.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      out.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      out.headers[name.toLowerCase()] = value;
      return this;
    },
  };
  return { out, res: res as unknown as Response };
}

describe('handleNearestFireStationRequest', () => {
  it('returns 400 INVALID_COORDINATES with Cache-Control: no-store for invalid or Null-Island coordinates', async () => {
    const missing = makeMockRes();
    await handleNearestFireStationRequest({ query: {} } as unknown as Request, missing.res);
    assert.equal(missing.out.statusCode, 400);
    assert.equal(missing.out.headers['cache-control'], 'no-store');
    assert.equal((missing.out.body as { code: string }).code, 'INVALID_COORDINATES');

    const nullIsland = makeMockRes();
    await handleNearestFireStationRequest(
      { query: { lng: '0', lat: '0' } } as unknown as Request,
      nullIsland.res,
    );
    assert.equal(nullIsland.out.statusCode, 400);
    assert.equal(nullIsland.out.headers['cache-control'], 'no-store');
  });

  it('sets public max-age=300 for available summaries and no-store when status is unavailable', async () => {
    const available = makeMockRes();
    await handleNearestFireStationRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      available.res,
      {
        findNearestFireStation: async () => ({
          status: 'available',
          name: 'Roeland Street Fire Station',
          distanceMeters: 620,
          coordinates: [18.4245, -33.9292],
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: '2027-01-02T00:00:00.000Z',
          unavailableReason: null,
        }),
      },
    );
    assert.equal(available.out.statusCode, 200);
    assert.equal(available.out.headers['cache-control'], 'public, max-age=300');

    const unavailable = makeMockRes();
    await handleNearestFireStationRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      unavailable.res,
      {
        findNearestFireStation: async () => ({
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: '2027-01-02T00:00:00.000Z',
          unavailableReason: 'upstream_timeout',
        }),
      },
    );
    assert.equal(unavailable.out.statusCode, 200);
    assert.equal(unavailable.out.headers['cache-control'], 'no-store');
  });

  it('delegates unexpected exceptions to sendSafeError with FIRE_STATION_ERROR, no-store, and Sentry capture', async () => {
    const captured: unknown[] = [];
    const boom = new Error('fire station lookup exploded');
    const mock = makeMockRes();

    await handleNearestFireStationRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      mock.res,
      {
        findNearestFireStation: async () => {
          throw boom;
        },
        captureException: (err) => captured.push(err),
      },
    );

    assert.equal(mock.out.statusCode, 500);
    assert.equal(mock.out.headers['cache-control'], 'no-store');
    assert.equal((mock.out.body as { code: string }).code, 'FIRE_STATION_ERROR');
    assert.equal(captured.length, 1);
    assert.equal(captured[0], boom);
  });
});

describe('handleSocialFacilityWardGapRequest', () => {
  it('delegates unexpected exceptions to sendSafeError with WARD_GAP_ERROR, no-store, and Sentry capture', async () => {
    const captured: unknown[] = [];
    const boom = new Error('ward gap aggregation exploded');
    const mock = makeMockRes();

    await handleSocialFacilityWardGapRequest(
      { query: { facilityFocus: 'ecd' } } as unknown as Request,
      mock.res,
      {
        getSocialFacilityWardGapSnapshot: async () => {
          throw boom;
        },
        captureException: (err) => captured.push(err),
      },
    );

    assert.equal(mock.out.statusCode, 500);
    assert.equal(mock.out.headers['cache-control'], 'no-store');
    assert.equal((mock.out.body as { code: string }).code, 'WARD_GAP_ERROR');
    assert.equal(captured.length, 1);
    assert.equal(captured[0], boom);
  });
});
