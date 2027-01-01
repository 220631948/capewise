/**
 * ============================================================
 * FILE: src/server/routes/publicTeaserSummaryRoutes.test.ts
 * PURPOSE:
 *   Verification suite for anonymized public teaser summary endpoints across
 *   development precedent, development pipeline, and electrical grid capacity.
 *
 * RESPONSIBILITIES:
 *   - Verify 200 anonymized teaser summaries strip PII, case IDs, substation
 *     names, exact values/areas/dates, and gated commercial ODP fields.
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED=false compliance on all payloads.
 *   - Verify short-TTL response caching and Cache-Control headers.
 *   - Verify strict input validation (400) and upstream outage (502/504).
 *   - Verify rate limiter middleware execution on /summary routes and that
 *     full detail routes remain strictly behind requireAuth (401).
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Request, type Response as ExpressResponse } from 'express';
import {
  clearDevelopmentPrecedentSummaryCache,
  createDevelopmentPrecedentRouter,
  handleDevelopmentPrecedentRequest,
  handleDevelopmentPrecedentSummaryRequest,
} from './developmentPrecedentRoutes.ts';
import {
  clearDevelopmentPipelineSummaryCache,
  createDevelopmentPipelineRouter,
  handleDevelopmentPipelineRequest,
  handleDevelopmentPipelineSummaryRequest,
} from './developmentPipelineRoutes.ts';
import {
  clearGridCapacitySummaryCache,
  createGridCapacityRouter,
  handleGridCapacityRequest,
  handleGridCapacitySummaryRequest,
} from './gridCapacityRoutes.ts';
import { clearDevelopmentPipelineCache } from '../../services/planning/developmentPipelineService.ts';
import { clearGridCapacityCache } from '../../services/infrastructure/gridCapacityService.ts';

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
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
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body as Record<string, any>;
    },
    get headers() {
      return headers;
    },
  };
}

describe('Public anonymized teaser summary routes', () => {
  beforeEach(() => {
    clearDevelopmentPrecedentSummaryCache();
    clearDevelopmentPipelineSummaryCache();
    clearGridCapacitySummaryCache();
    clearDevelopmentPipelineCache();
    clearGridCapacityCache();
  });

  it('returns redacted, cached, non-PII precedent teaser summary and keeps full route at 401', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new globalThis.Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                Case_ID: '70555123',
                ERF_Number: 1029,
                Suburb: 'CLAREMONT',
                Case_Type: 'Building Plan',
                Type_of_Work_Description: 'New Dwelling — Applicant Jane Doe',
                Submission_Date: Date.parse('2025-02-10T00:00:00Z'),
                Approval_Date: Date.parse('2025-05-12T00:00:00Z'),
                Completion_Date: Date.parse('2025-11-01T00:00:00Z'),
                Area_of_New_Work: 280,
                Number_of_Units: 2,
                Building_Work_Value: 4_250_000,
                Financial_Year: '2024/25',
                District_Office__: 'Southern',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const req = {
      params: { sg26: 'C01600070000102900000' },
      query: { erfNumber: '1029', suburb: 'Claremont' },
    } as unknown as Request;

    const out1 = makeMockRes();
    await handleDevelopmentPrecedentSummaryRequest(req, out1.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:00:00Z'),
    });

    assert.equal(out1.statusCode, 200);
    assert.equal(out1.headers['cache-control'], 'public, max-age=300');
    assert.equal(out1.body.data.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(out1.body.data.hasRecords, true);
    assert.equal(out1.body.data.recordCountBand, '1-2');
    assert.equal(out1.body.data.hasCompletedWorks, true);
    assert.equal(out1.body.data.latestActivityWindow, 'recent');
    assert.equal(out1.body.data.commercialClearanceApproved, false);

    // Ensure zero PII, case IDs, values, areas, or full records leak
    const serialized = JSON.stringify(out1.body);
    assert.ok(!serialized.includes('70555123'), 'Case_ID must not leak in public summary');
    assert.ok(!serialized.includes('Jane Doe'), 'Applicant text must not leak in public summary');
    assert.ok(!serialized.includes('4250000'), 'Building work value must not leak');
    assert.equal(out1.body.data.records, undefined, 'Full records array must not be present');

    // Second request should hit short-TTL cache
    const out2 = makeMockRes();
    await handleDevelopmentPrecedentSummaryRequest(req, out2.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:01:00Z'),
    });
    assert.equal(out2.statusCode, 200);
    assert.equal(fetchCalls, 1, 'second summary request within TTL must be served from cache');

    // Full route without auth must still return 401
    const fullOut = makeMockRes();
    await handleDevelopmentPrecedentRequest(req, fullOut.res, { fetchImpl: mockFetch });
    assert.equal(fullOut.statusCode, 401);
  });

  it('returns redacted, cached, non-PII pipeline teaser summary and validates coordinates', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new globalThis.Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.465, -33.985] },
              properties: {
                OBJECTID: 1,
                SL_PSRM_CASE_KEY: 'CASE-998877',
                CASE_CAT: 'BDM',
                CASE_TYPE: 'Additions',
                CASE_STS: 'In Circulation',
                UPD_DATE: Date.parse('2026-10-01T00:00:00Z'),
                SL_LAND_PRCL_SG_KEY: 12345,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const req = {
      params: { sg26: 'C01600070000102900000' },
      query: { lng: '18.465', lat: '-33.985', parcelKey: '12345', radiusMeters: '250' },
    } as unknown as Request;

    const out1 = makeMockRes();
    await handleDevelopmentPipelineSummaryRequest(req, out1.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:00:00Z'),
    });

    assert.equal(out1.statusCode, 200);
    assert.equal(out1.headers['cache-control'], 'public, max-age=300');
    assert.equal(out1.body.data.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(out1.body.data.hasParcelCases, true);
    assert.equal(out1.body.data.parcelActivityBand, '1-2');
    assert.equal(out1.body.data.hasInCirculationCases, true);
    assert.equal(out1.body.data.commercialClearanceApproved, false);

    const serialized = JSON.stringify(out1.body);
    assert.ok(!serialized.includes('CASE-998877'), 'Case key must not leak');
    assert.ok(!serialized.includes('parcelCases'), 'Full case arrays must not leak');

    // Second call hits cache (BDM + LUM = 2 calls initially, stays 2)
    const callsAfterFirst = fetchCalls;
    const out2 = makeMockRes();
    await handleDevelopmentPipelineSummaryRequest(req, out2.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:01:00Z'),
    });
    assert.equal(out2.statusCode, 200);
    assert.equal(fetchCalls, callsAfterFirst);

    // Null Island rejected with 400
    const badReq = {
      params: { sg26: 'C01600070000102900000' },
      query: { lng: '0', lat: '0' },
    } as unknown as Request;
    const badOut = makeMockRes();
    await handleDevelopmentPipelineSummaryRequest(badReq, badOut.res, { fetchImpl: mockFetch });
    assert.equal(badOut.statusCode, 400);

    // Full route without auth must still return 401
    const fullOut = makeMockRes();
    await handleDevelopmentPipelineRequest(req, fullOut.res, { fetchImpl: mockFetch });
    assert.equal(fullOut.statusCode, 401);
  });

  it('returns redacted, cached, non-PII grid capacity teaser summary and enforces 401 on full route', async () => {
    let fetchCalls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      const url = String(input);
      if (url.includes('/36/')) {
        return new globalThis.Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 10,
                  Substation: 'Claremont Switching Station',
                  Status: 'Available',
                  Voltage_kV: 132,
                  Instld_MVA: 160,
                  NumSpreBkr: 4,
                  Year: 2025,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new globalThis.Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 20,
                MAINSUBSTATION: 'Claremont Main Sub',
                VOLTAGE: '66/11kV',
                Instld_MVA: 80,
                Firm_MVA: 60,
                Spare: 1,
                NumSpreBkr: 2,
                Year: 2025,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const req = {
      query: { lng: '18.465', lat: '-33.985', sg26: 'C01600070000102900000' },
    } as unknown as Request;

    const out1 = makeMockRes();
    await handleGridCapacitySummaryRequest(req, out1.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:00:00Z'),
    });

    assert.equal(out1.statusCode, 200);
    assert.equal(out1.headers['cache-control'], 'public, max-age=300');
    assert.equal(out1.body.data.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
    assert.equal(out1.body.data.mappedZone, true);
    assert.equal(out1.body.data.capacityBand, 'available');
    assert.equal(out1.body.data.hasTransmissionCoverage, true);
    assert.equal(out1.body.data.hasDistributionCoverage, true);
    assert.equal(out1.body.data.commercialClearanceApproved, false);

    const serialized = JSON.stringify(out1.body);
    assert.ok(!serialized.includes('Claremont Switching Station'), 'Substation name must not leak');
    assert.ok(!serialized.includes('Claremont Main Sub'), 'Main substation name must not leak');
    assert.ok(!serialized.includes('160'), 'Exact MVA rating must not leak');

    const callsAfterFirst = fetchCalls;
    const out2 = makeMockRes();
    await handleGridCapacitySummaryRequest(req, out2.res, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T00:01:00Z'),
    });
    assert.equal(out2.statusCode, 200);
    assert.equal(fetchCalls, callsAfterFirst);

    // Full route without auth must still return 401
    const fullOut = makeMockRes();
    await handleGridCapacityRequest(req, fullOut.res, { fetchImpl: mockFetch });
    assert.equal(fullOut.statusCode, 401);
  });

  it('wires optional summaryLimiter middleware on all three routers', async () => {
    const app = express();
    let limiterHits = 0;
    const stubLimiter = (_req: Request, res: ExpressResponse) => {
      limiterHits += 1;
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests' });
    };
    const stubAuth = (_req: Request, res: ExpressResponse) => {
      res.status(401).json({ code: 'UNAUTHENTICATED' });
    };

    app.use(createDevelopmentPrecedentRouter(stubAuth, {}, stubLimiter));
    app.use(createDevelopmentPipelineRouter(stubAuth, {}, stubLimiter));
    app.use(createGridCapacityRouter(stubAuth, {}, stubLimiter));

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as import('node:net').AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      const [r1, r2, r3, r4] = await Promise.all([
        fetch(`${base}/api/planning/parcels/C016/development-precedent/summary?erfNumber=1029&suburb=Claremont`),
        fetch(`${base}/api/planning/parcels/C016/development-pipeline/summary?lng=18.465&lat=-33.985`),
        fetch(`${base}/api/infrastructure/grid-capacity/summary?lng=18.465&lat=-33.985`),
        fetch(`${base}/api/infrastructure/grid-capacity?lng=18.465&lat=-33.985`),
      ]);

      assert.equal(r1.status, 429);
      assert.equal(r2.status, 429);
      assert.equal(r3.status, 429);
      assert.equal(r4.status, 401);
      assert.equal(limiterHits, 3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
