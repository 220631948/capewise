/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.test.ts
 * PURPOSE:
 *   Contract and unit tests for GET /api/public/building-plans/screen
 *   (handlePublicBuildingPlanScreenRequest) and authenticated
 *   GET /api/planning/parcels/:sg26/development-precedent
 *   (handleDevelopmentPrecedentRequest).
 *
 * RESPONSIBILITIES:
 *   - Verify public screener validates erfNumber and suburb (400 on missing/invalid)
 *   - Verify public screener returns TIER_1_OFFICIAL_REGISTER, NO_RECORD_ON_REGISTER,
 *     and fail-closed UPSTREAM_UNAVAILABLE (502/504) with provenance and statutory notice
 *   - Verify bounded short-TTL caching caches successful/no-record results and
 *     NEVER caches UPSTREAM_UNAVAILABLE failures
 *   - Verify authenticated parcel route still enforces 401 UNAUTHENTICATED for guests
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import {
  clearPublicBuildingPlanCache,
  handleDevelopmentPrecedentRequest,
  handlePublicBuildingPlanScreenRequest,
} from './developmentPrecedentRoutes.ts';
import { DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE } from '../../services/planning/developmentPrecedentService.ts';

const ENDPOINT = 'https://example.test/building-plans/query';

const SAMPLE_ROW = {
  Case_ID: 70432035,
  ERF_Number: 20488,
  Suburb: 'HUNTERS CREEK',
  Case_Type: 'Building Plan > 500m2',
  Type_of_Work_Description: 'New Residential Dwelling',
  Submission_Date: 1551429720000,
  Approval_Date: 1551429720000,
  Commencement_Date: null,
  Completion_Date: null,
  Area_of_New_Work: 389,
  Number_of_Units: 2,
  Building_Work_Value: 1_450_000,
  Financial_Year: '19-20',
  District_Office__: 'CENTRAL',
};

function createMockRes() {
  let statusCode = 0;
  let body: any = null;
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as ExpressResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (name: string) => headers[name.toLowerCase()],
  };
}

function stubFetch(rows: Record<string, unknown>[], status = 200): typeof fetch {
  const features = rows.map((attributes) => ({ attributes }));
  return (async () =>
    new globalThis.Response(JSON.stringify({ features }), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
}

describe('developmentPrecedentRoutes — public screener & auth parcel route', () => {
  beforeEach(() => {
    clearPublicBuildingPlanCache();
  });

  it('rejects missing or invalid erfNumber / suburb with HTTP 400', async () => {
    const mock1 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock1.res,
      { endpoint: ENDPOINT },
    );
    assert.equal(mock1.getStatus(), 400);
    assert.equal(mock1.getBody()?.code, 'INVALID_PARCEL_IDENTITY');

    const mock2 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: '   ' } } as unknown as ExpressRequest,
      mock2.res,
      { endpoint: ENDPOINT },
    );
    assert.equal(mock2.getStatus(), 400);
    assert.equal(mock2.getBody()?.code, 'INVALID_PARCEL_IDENTITY');
  });

  it('returns TIER_1_OFFICIAL_REGISTER with provenance and statutory notice without auth', async () => {
    const mock = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock.res,
      {
        fetchImpl: stubFetch([SAMPLE_ROW]),
        endpoint: ENDPOINT,
        now: () => new Date('2026-12-28T10:00:00Z'),
      },
    );

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getBody()?.data?.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(mock.getBody()?.data?.records?.length, 1);
    assert.equal(mock.getBody()?.data?.statutoryNotice, DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE);
    assert.ok(mock.getBody()?.data?.provenance?.attribution.includes('City of Cape Town'));
    assert.ok(mock.getBody()?.data?.provenance?.licence.length > 0);
    assert.ok(mock.getBody()?.data?.provenance?.registerCoverage.length > 0);
    assert.equal(mock.getHeader('cache-control'), 'public, max-age=60');
  });

  it('returns NO_RECORD_ON_REGISTER when register holds no match', async () => {
    const mock = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '1293', suburb: 'SCOTTSDENE' } } as unknown as ExpressRequest,
      mock.res,
      {
        fetchImpl: stubFetch([]),
        endpoint: ENDPOINT,
      },
    );

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getBody()?.data?.evidenceTier, 'NO_RECORD_ON_REGISTER');
    assert.equal(mock.getBody()?.data?.records?.length, 0);
    assert.equal(mock.getBody()?.data?.statutoryNotice, DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE);
  });

  it('fails closed with 502/504 on UPSTREAM_UNAVAILABLE and never caches failures', async () => {
    let calls = 0;
    const failingFetch = (async () => {
      calls++;
      return new globalThis.Response('Upstream Unavailable', { status: 503 });
    }) as unknown as typeof fetch;

    const mock1 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock1.res,
      { fetchImpl: failingFetch, endpoint: ENDPOINT },
    );
    assert.equal(mock1.getStatus(), 502);
    assert.equal(mock1.getBody()?.data?.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(mock1.getHeader('cache-control'), 'no-store');

    const mock2 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock2.res,
      { fetchImpl: failingFetch, endpoint: ENDPOINT },
    );
    assert.equal(mock2.getStatus(), 502);
    assert.equal(calls, 2, 'UPSTREAM_UNAVAILABLE responses must never be cached');
  });

  it('caches successful public screener responses within TTL and respects cache expiration', async () => {
    let calls = 0;
    const countingFetch = (async () => {
      calls++;
      return new globalThis.Response(JSON.stringify({ features: [{ attributes: SAMPLE_ROW }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    let currentMs = Date.parse('2026-12-28T10:00:00Z');
    const now = () => new Date(currentMs);

    const mock1 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488-RE', suburb: 'hunters creek' } } as unknown as ExpressRequest,
      mock1.res,
      { fetchImpl: countingFetch, endpoint: ENDPOINT, now, cacheTtlMs: 60_000 },
    );
    assert.equal(mock1.getStatus(), 200);
    assert.equal(calls, 1);

    // Same normalised erf + suburb within TTL hits cache
    const mock2 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock2.res,
      { fetchImpl: countingFetch, endpoint: ENDPOINT, now, cacheTtlMs: 60_000 },
    );
    assert.equal(mock2.getStatus(), 200);
    assert.equal(calls, 1, 'Normalised repeat query within TTL should hit cache');

    // Advance past TTL -> refetches upstream
    currentMs += 61_000;
    const mock3 = createMockRes();
    await handlePublicBuildingPlanScreenRequest(
      { query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' } } as unknown as ExpressRequest,
      mock3.res,
      { fetchImpl: countingFetch, endpoint: ENDPOINT, now, cacheTtlMs: 60_000 },
    );
    assert.equal(mock3.getStatus(), 200);
    assert.equal(calls, 2, 'Expired cache entry must re-query upstream');
  });

  it('preserves 401 UNAUTHENTICATED on authenticated handleDevelopmentPrecedentRequest for guests', async () => {
    const mock = createMockRes();
    await handleDevelopmentPrecedentRequest(
      {
        params: { sg26: 'C0670013000204880000000000' },
        query: { erfNumber: '20488', suburb: 'HUNTERS CREEK' },
      } as unknown as ExpressRequest,
      mock.res,
      { fetchImpl: stubFetch([SAMPLE_ROW]), endpoint: ENDPOINT },
    );

    assert.equal(mock.getStatus(), 401);
    assert.equal(mock.getBody()?.code, 'UNAUTHENTICATED');
  });
});
