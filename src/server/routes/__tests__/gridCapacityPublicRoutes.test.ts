/**
 * ============================================================
 * FILE: src/server/routes/__tests__/gridCapacityPublicRoutes.test.ts
 * PURPOSE:
 *   Unit tests for the bounded public grid capacity preview endpoint
 *   (GET /api/public/infrastructure/grid-capacity), redaction mapper
 *   (deriveEnergizabilityTier & projectPublicGridCapacityPreview),
 *   strict 401 auth enforcement on GET /api/infrastructure/grid-capacity,
 *   and rate-limiter middleware wiring.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express, {
  type Request,
  type Response as ExpressResponse,
  type RequestHandler,
} from 'express';
import http from 'node:http';
import {
  clearGridCapacityCache,
  deriveEnergizabilityTier,
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_MAPPED_SUPPLY_NOTE,
  GRID_UNMAPPED_SUPPLY_NOTE,
  projectPublicGridCapacityPreview,
} from '@/services/infrastructure/gridCapacityService';
import {
  clearGridCapacitySummaryCache,
  createGridCapacityRouter,
  handleGridCapacityRequest,
  handleGridCapacitySummaryRequest,
  handlePublicGridCapacityRequest,
  redactGridCapacitySummary,
} from '@/server/routes/gridCapacityRoutes';
import type {
  GridCapacityResult,
  GridCapacityTeaserSummary,
  PublicGridCapacityPreview,
} from '@/types/gridCapacity';

const FORBIDDEN_TELEMETRY_KEYS = [
  'installedMva',
  'firmMva',
  'firmNumeric',
  'spareBreakers',
  'transformerCount',
  'existingFault3phKa',
  'futureFault3phKa',
  'transmissionZones',
  'distributionZones',
] as const;

const BASE_PROVENANCE = {
  dataset: 'Electricity Transmission & Distribution Capacity',
  datasetId: 'DATA-032' as const,
  attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
  licence: 'City of Cape Town Open Data Terms of Use',
  retrievedAt: '2026-12-30T10:00:00.000Z',
  sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
};

function makeFullResult(overrides: Partial<GridCapacityResult> = {}): GridCapacityResult {
  return {
    evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
    coordinates: [18.4241, -33.9249],
    parcelSg26: 'C0160007000204880000000000',
    transmissionZones: [
      {
        objectId: 1,
        substation: 'Maitland Switching Station',
        statusCode: 'CO',
        voltageKv: 132,
        installedMva: 120,
        spareBreakers: 2,
        assessmentYear: 2024,
      },
    ],
    distributionZones: [
      {
        objectId: 14,
        mainSubstation: 'Maitland Main',
        voltageKv: 132,
        voltageLabel: '132/11 kV',
        installedMva: 80,
        firmMva: 40,
        firmNumeric: 40,
        spareCapacityFlag: 1,
        transformerCount: 2,
        spareBreakers: 3,
        txDxClass: 'DX',
        existingFault3phKa: 18.5,
        futureFault3phKa: 21.2,
        assessmentYear: 2024,
      },
    ],
    supplyAreaNote: GRID_MAPPED_SUPPLY_NOTE,
    statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
    provenance: BASE_PROVENANCE,
    ...overrides,
  };
}

function makeMockRes() {
  const out = { statusCode: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  const res = {
    status(code: number) {
      out.statusCode = code;
      return this;
    },
    json(data: unknown) {
      out.body = data;
      return this;
    },
    setHeader(name: string, val: string) {
      out.headers[name.toLowerCase()] = val;
      return this;
    },
  };
  return { out, res: res as unknown as ExpressResponse };
}

function assertZeroRawTelemetry(payload: unknown): void {
  const serialized = JSON.stringify(payload);
  for (const forbidden of FORBIDDEN_TELEMETRY_KEYS) {
    assert.ok(
      !serialized.includes(`"${forbidden}"`),
      `Public preview must omit forbidden telemetry key "${forbidden}"`,
    );
  }
}

describe('projectPublicGridCapacityPreview & deriveEnergizabilityTier', () => {
  it('classifies >= 5 MVA distribution capacity as ENERGIZABLE and redacts all raw telemetry', () => {
    const preview = projectPublicGridCapacityPreview(makeFullResult());
    assert.equal(preview.energizabilityTier, 'ENERGIZABLE');
    assert.equal(preview.primaryMainSubstation, 'Maitland Main');
    assert.equal(preview.voltageBandLabel, '132/11 kV');
    assert.equal(preview.telemetryLocked, true);
    assert.equal(preview.provenance.datasetId, 'DATA-032');
    assert.equal(
      preview.provenance.attribution,
      'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    );
    assert.equal(preview.statutoryNotice, GRID_CAPACITY_STATUTORY_NOTICE);
    assertZeroRawTelemetry(preview);
  });

  it('classifies < 5 MVA or zero spare capacity flag as CONSTRAINED', () => {
    const lowMva = makeFullResult({
      distributionZones: [
        {
          ...makeFullResult().distributionZones[0],
          firmMva: 3.5,
          firmNumeric: 3.5,
          installedMva: 4.0,
        },
      ],
    });
    assert.equal(deriveEnergizabilityTier(lowMva), 'CONSTRAINED');

    const zeroSpare = makeFullResult({
      distributionZones: [
        {
          ...makeFullResult().distributionZones[0],
          firmMva: 40,
          spareCapacityFlag: 0,
        },
      ],
    });
    assert.equal(deriveEnergizabilityTier(zeroSpare), 'CONSTRAINED');
  });

  it('classifies NO_MAPPED_CAPACITY_ZONE as ESKOM_OR_UNMAPPED with Eskom caveat', () => {
    const unmapped = makeFullResult({
      evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
    });
    const preview = projectPublicGridCapacityPreview(unmapped);
    assert.equal(preview.energizabilityTier, 'ESKOM_OR_UNMAPPED');
    assert.equal(preview.primaryMainSubstation, null);
    assert.equal(preview.voltageBandLabel, null);
    assert.equal(preview.supplyAreaNote, GRID_UNMAPPED_SUPPLY_NOTE);
    assert.equal(preview.telemetryLocked, true);
    assertZeroRawTelemetry(preview);
  });

  it('classifies UPSTREAM_UNAVAILABLE distinctly and preserves unavailableReason', () => {
    const outage = makeFullResult({
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
      unavailableReason: 'timeout',
    });
    const preview = projectPublicGridCapacityPreview(outage);
    assert.equal(preview.energizabilityTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(preview.unavailableReason, 'timeout');
    assert.equal(preview.telemetryLocked, true);
    assertZeroRawTelemetry(preview);
  });

  it('preserves partialWarning, failedSources, and truncated in projectPublicGridCapacityPreview without leaking telemetry', () => {
    const degraded = makeFullResult({
      provenance: {
        ...BASE_PROVENANCE,
        partialWarning: 'Transmission capacity layer (132kV/66kV) was unreachable; showing distribution only.',
        failedSources: ['ODP_SPLIT_12/FeatureServer/36'],
        truncated: true,
      },
    });
    const preview = projectPublicGridCapacityPreview(degraded);
    assert.equal(
      preview.provenance.partialWarning,
      'Transmission capacity layer (132kV/66kV) was unreachable; showing distribution only.',
    );
    assert.deepEqual(preview.provenance.failedSources, ['ODP_SPLIT_12/FeatureServer/36']);
    assert.equal(preview.provenance.truncated, true);
    assertZeroRawTelemetry(preview);
  });

  it('preserves partialWarning, failedSources, and truncated in redactGridCapacitySummary without leaking telemetry', () => {
    const healthySummary = redactGridCapacitySummary(makeFullResult());
    assert.equal('partialWarning' in healthySummary, false);
    assert.equal('failedSources' in healthySummary, false);
    assert.equal('truncated' in healthySummary, false);
    assertZeroRawTelemetry(healthySummary);

    const degraded = makeFullResult({
      provenance: {
        ...BASE_PROVENANCE,
        partialWarning: 'Distribution substation layer was unreachable; showing transmission only.',
        failedSources: ['ODP_SPLIT_12/FeatureServer/37'],
        truncated: true,
      },
    });
    const summary = redactGridCapacitySummary(degraded);
    assert.equal(
      summary.partialWarning,
      'Distribution substation layer was unreachable; showing transmission only.',
    );
    assert.deepEqual(summary.failedSources, ['ODP_SPLIT_12/FeatureServer/37']);
    assert.equal(summary.truncated, true);
    assertZeroRawTelemetry(summary);
    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes('Maitland Main'), 'Substation name must not leak');
    assert.ok(!serialized.includes('Maitland Switching Station'), 'TX substation name must not leak');
  });
});

describe('handlePublicGridCapacityRequest & handleGridCapacityRequest', () => {
  it('returns HTTP 200 bounded preview without auth and strips all telemetry fields', async () => {
    clearGridCapacityCache();
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/36/query')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  Substation: 'Roggebaai',
                  Status: 'CO',
                  Voltage_kV: 132,
                  Instld_MVA: 160,
                  NumSpreBkr: 4,
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 2,
                MAINSUBSTATION: 'Roggebaai Main',
                VOLTAGE: '132/11 kV',
                Instld_MVA: 120,
                Firm_MVA: 60,
                Firm: 60,
                Spare: 1,
                Trfr: 3,
                NumSpreBkr: 5,
                TX_DX: 'DX',
                I3ph_kA1: 19.4,
                I3ph_kA2: 22.1,
                Year: 2024,
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const mock = makeMockRes();
    await handlePublicGridCapacityRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      mock.res,
      { fetchImpl: mockFetch },
    );

    assert.equal(mock.out.statusCode, 200);
    assert.equal(mock.out.headers['cache-control'], 'public, max-age=300');
    const body = mock.out.body as { data: PublicGridCapacityPreview };
    assert.equal(body.data.energizabilityTier, 'ENERGIZABLE');
    assert.equal(body.data.primaryMainSubstation, 'Roggebaai Main');
    assert.equal(body.data.voltageBandLabel, '132/11 kV');
    assert.equal(body.data.telemetryLocked, true);
    assert.equal(body.data.provenance.datasetId, 'DATA-032');
    assert.equal(body.data.statutoryNotice, GRID_CAPACITY_STATUTORY_NOTICE);
    assertZeroRawTelemetry(body);
  });

  it('keeps GET /api/infrastructure/grid-capacity strictly 401 UNAUTHENTICATED for guests', async () => {
    const unauth = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      unauth.res,
    );
    assert.equal(unauth.out.statusCode, 401);
    assert.equal((unauth.out.body as { code: string }).code, 'UNAUTHENTICATED');
  });

  it('returns HTTP 400 INVALID_GRID_QUERY for invalid or [0, 0] coordinates', async () => {
    const zero = makeMockRes();
    await handlePublicGridCapacityRequest(
      { query: { lng: '0', lat: '0' } } as unknown as Request,
      zero.res,
    );
    assert.equal(zero.out.statusCode, 400);
    assert.equal((zero.out.body as { code: string }).code, 'INVALID_GRID_QUERY');

    const missing = makeMockRes();
    await handlePublicGridCapacityRequest({ query: {} } as unknown as Request, missing.res);
    assert.equal(missing.out.statusCode, 400);
    assert.equal((missing.out.body as { code: string }).code, 'INVALID_GRID_QUERY');
  });

  it('returns HTTP 502 or 504 with UPSTREAM_UNAVAILABLE on City outages', async () => {
    clearGridCapacityCache();
    const outage = makeMockRes();
    await handlePublicGridCapacityRequest(
      { query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request,
      outage.res,
      {
        fetchImpl: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch,
      },
    );
    assert.equal(outage.out.statusCode, 502);
    const body = outage.out.body as { code: string; data: PublicGridCapacityPreview };
    assert.equal(body.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(body.data.energizabilityTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(outage.out.headers['cache-control'], undefined);
    assertZeroRawTelemetry(body);
  });

  it('emits Cache-Control: public, max-age=30 for degraded public previews and max-age=300 when healthy', async () => {
    clearGridCapacityCache();
    const partialOutageFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/36/query')) {
        return new Response('tx down', { status: 503 });
      }
      if (url.includes('/37/query')) {
        return new Response(
          JSON.stringify({
            exceededTransferLimit: true,
            features: [
              {
                attributes: {
                  OBJECTID: 2,
                  MAINSUBSTATION: 'Roggebaai Main',
                  VOLTAGE: '132/11 kV',
                  Instld_MVA: 120,
                  Firm_MVA: 60,
                  Firm: 60,
                  Spare: 1,
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const degradedRes = makeMockRes();
    await handlePublicGridCapacityRequest(
      { query: { lng: '18.4311', lat: '-33.9189' } } as unknown as Request,
      degradedRes.res,
      {
        fetchImpl: partialOutageFetch,
        hosts: ['https://stub.capetown.local/FeatureServer'],
        now: () => new Date('2027-01-01T10:00:00.000Z'),
      },
    );

    assert.equal(degradedRes.out.statusCode, 200);
    assert.equal(degradedRes.out.headers['cache-control'], 'public, max-age=30');
    const degradedBody = degradedRes.out.body as { data: PublicGridCapacityPreview };
    assert.ok(degradedBody.data.provenance.partialWarning);
    assert.deepEqual(degradedBody.data.provenance.failedSources, ['ODP_SPLIT_12/FeatureServer/36']);
    assert.equal(degradedBody.data.provenance.truncated, true);
    assertZeroRawTelemetry(degradedBody);

    // Substation-only failure sets failedSources without partialWarning; must still cap max-age=30
    clearGridCapacityCache();
    const substationOnlyFailFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/0/query')) {
        return new Response('substations down', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const subFailRes = makeMockRes();
    await handlePublicGridCapacityRequest(
      { query: { lng: '18.4322', lat: '-33.9199' } } as unknown as Request,
      subFailRes.res,
      {
        fetchImpl: substationOnlyFailFetch,
        hosts: ['https://stub.capetown.local/FeatureServer'],
        now: () => new Date('2027-01-01T10:00:00.000Z'),
      },
    );

    assert.equal(subFailRes.out.statusCode, 200);
    assert.equal(subFailRes.out.headers['cache-control'], 'public, max-age=30');
    const subFailBody = subFailRes.out.body as { data: PublicGridCapacityPreview };
    assert.equal(subFailBody.data.provenance.partialWarning, undefined);
    assert.deepEqual(subFailBody.data.provenance.failedSources, ['ODP_SPLIT_1/FeatureServer/0']);
  });

  it('expires degraded gridSummaryCache entries after 30s and emits max-age=30 on both misses and hits', async () => {
    clearGridCapacityCache();
    clearGridCapacitySummaryCache();

    let currentMs = Date.parse('2027-01-01T12:00:00.000Z');
    let upstreamHealthy = false;
    let fetchCalls = 0;

    const mockFetch = (async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      const url = String(input);
      if (!upstreamHealthy && url.includes('/36/query')) {
        return new Response('tx unavailable', { status: 503 });
      }
      if (url.includes('/37/query')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 10,
                  MAINSUBSTATION: 'Century City Main',
                  VOLTAGE: '132/11 kV',
                  Instld_MVA: 80,
                  Firm_MVA: 40,
                  Spare: 1,
                  NumSpreBkr: 2,
                  Year: 2025,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const req = { query: { lng: '18.5112', lat: '-33.8923' } } as unknown as Request;
    const deps = {
      fetchImpl: mockFetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
      now: () => new Date(currentMs),
    };

    // 1. Degraded cache miss at t=0
    const missRes = makeMockRes();
    await handleGridCapacitySummaryRequest(req, missRes.res, deps);
    assert.equal(missRes.out.statusCode, 200);
    assert.equal(missRes.out.headers['cache-control'], 'public, max-age=30');
    const missBody = missRes.out.body as { data: GridCapacityTeaserSummary };
    assert.ok(missBody.data.partialWarning);
    assert.deepEqual(missBody.data.failedSources, ['ODP_SPLIT_12/FeatureServer/36']);
    assertZeroRawTelemetry(missBody);
    const callsAfterMiss = fetchCalls;

    // 2. Degraded cache hit at t=+15s must still emit max-age=30 and not re-fetch
    currentMs += 15_000;
    const hitRes = makeMockRes();
    await handleGridCapacitySummaryRequest(req, hitRes.res, deps);
    assert.equal(hitRes.out.statusCode, 200);
    assert.equal(hitRes.out.headers['cache-control'], 'public, max-age=30');
    assert.equal(fetchCalls, callsAfterMiss, 'Degraded entry should serve from cache within 30s');
    const hitBody = hitRes.out.body as { data: GridCapacityTeaserSummary };
    assert.deepEqual(hitBody.data.failedSources, ['ODP_SPLIT_12/FeatureServer/36']);

    // 3. After 30s expiry (t=+31s), upstream recovers and summary returns healthy max-age=300
    upstreamHealthy = true;
    currentMs += 16_000; // total +31s from t=0
    const recoveredRes = makeMockRes();
    await handleGridCapacitySummaryRequest(req, recoveredRes.res, deps);
    assert.equal(recoveredRes.out.statusCode, 200);
    assert.equal(recoveredRes.out.headers['cache-control'], 'public, max-age=300');
    assert.ok(fetchCalls > callsAfterMiss, 'Expired degraded cache entry must re-query upstream');
    const recoveredBody = recoveredRes.out.body as { data: GridCapacityTeaserSummary };
    assert.equal(recoveredBody.data.partialWarning, undefined);
    assert.equal(recoveredBody.data.failedSources, undefined);
    assert.equal(recoveredBody.data.truncated, undefined);
  });

  it('treats substation-only failure (failedSources without partialWarning) as degraded in summary cache', async () => {
    clearGridCapacityCache();
    clearGridCapacitySummaryCache();

    let currentMs = Date.parse('2027-01-01T13:00:00.000Z');
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/0/query')) {
        return new Response('substations unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const req = { query: { lng: '18.5222', lat: '-33.8833' } } as unknown as Request;
    const deps = {
      fetchImpl: mockFetch,
      hosts: ['https://stub.capetown.local/FeatureServer'],
      now: () => new Date(currentMs),
    };

    const res1 = makeMockRes();
    await handleGridCapacitySummaryRequest(req, res1.res, deps);
    assert.equal(res1.out.statusCode, 200);
    assert.equal(res1.out.headers['cache-control'], 'public, max-age=30');
    const body1 = res1.out.body as { data: GridCapacityTeaserSummary };
    assert.equal(body1.data.partialWarning, undefined);
    assert.deepEqual(body1.data.failedSources, ['ODP_SPLIT_1/FeatureServer/0']);

    currentMs += 10_000;
    const res2 = makeMockRes();
    await handleGridCapacitySummaryRequest(req, res2.res, deps);
    assert.equal(res2.out.statusCode, 200);
    assert.equal(res2.out.headers['cache-control'], 'public, max-age=30');
  });
});

describe('createGridCapacityRouter rate-limit and auth wiring', () => {
  it('invokes publicRateLimiter on GET /api/public/infrastructure/grid-capacity and requireAuth on private route', async () => {
    clearGridCapacityCache();
    let limiterHits = 0;
    let authHits = 0;

    const fakeLimiter: RequestHandler = (_req, _res, next) => {
      limiterHits++;
      next();
    };
    const fakeAuth: RequestHandler = (_req, res) => {
      authHits++;
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
    };
    const mockFetch = (async () =>
      new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch;

    const app = express();
    app.use(createGridCapacityRouter(fakeAuth, { fetchImpl: mockFetch }, fakeLimiter));

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as { port: number }).port;

      const pubRes = await fetch(
        `http://127.0.0.1:${port}/api/public/infrastructure/grid-capacity?lng=18.4241&lat=-33.9249`,
      );
      assert.equal(pubRes.status, 200);
      assert.equal(limiterHits, 1, 'publicRateLimiter must run on public preview route');
      const pubJson = (await pubRes.json()) as { data: PublicGridCapacityPreview };
      assert.equal(pubJson.data.energizabilityTier, 'ESKOM_OR_UNMAPPED');
      assertZeroRawTelemetry(pubJson);

      const privRes = await fetch(
        `http://127.0.0.1:${port}/api/infrastructure/grid-capacity?lng=18.4241&lat=-33.9249`,
      );
      assert.equal(privRes.status, 401);
      assert.equal(authHits, 1, 'requireAuthMiddleware must run on private grid route');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
