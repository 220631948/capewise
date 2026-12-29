/**
 * ============================================================
 * FILE: src/server/routes/publicHeritageRoute.test.ts
 * PURPOSE:
 *   Unit and integration tests for GET /api/public/heritage/screen handler:
 *   input validation, Null Island [0, 0] rejection, live HPOZ caching,
 *   static fallback provenance, StatutoryHardBlockerService heritage blocker
 *   attachment, Section 34/38 rules, 409 suburb disambiguation, and POPIA
 *   / statutory disclaimer guarantees.
 *
 * ARCHITECTURE ROLE:
 *   CI-safe Node test suite discovered by scripts/qa/run-discovered-tests.mjs.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  handlePublicHeritageScreenRequest,
  type PublicHeritageScreenResponse,
} from './publicHeritageRoute';
import { clearLiveHpozCache } from '../../services/planning/hpozLiveAdapter';
import { HERITAGE_STATUTORY_DISCLAIMER } from '../../services/planning/heritageDisclaimer';
import { CoctCadastreUnavailableError } from '../commercial/coctErfLookupService';

interface MockRes {
  statusCode: number;
  body: Record<string, unknown> | null;
  headers: Record<string, string>;
  status: (code: number) => MockRes;
  json: (data: unknown) => MockRes;
  setHeader: (name: string, value: string) => void;
}

function createMockRes(): MockRes {
  const res: MockRes = {
    statusCode: 200,
    body: null,
    headers: {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = (data ?? null) as Record<string, unknown> | null;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
  };
  return res;
}

describe('GET /api/public/heritage/screen (handlePublicHeritageScreenRequest)', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('rejects requests missing both erf and coordinates with HTTP 400', async () => {
    const res = createMockRes();
    await handlePublicHeritageScreenRequest({ query: {} }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'MISSING_QUERY_PARAMS');
  });

  it('rejects Null Island [0, 0] and out-of-range coordinates with HTTP 400', async () => {
    const nullIslandRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '0', lat: '0' } },
      nullIslandRes
    );
    assert.equal(nullIslandRes.statusCode, 400);
    assert.equal(nullIslandRes.body.code, 'INVALID_COORDINATES');

    const outOfRangeRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '190', lat: '-33.92' } },
      outOfRangeRes
    );
    assert.equal(outOfRangeRes.statusCode, 400);
    assert.equal(outOfRangeRes.body.code, 'INVALID_COORDINATES');

    const partialRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '18.42' } },
      partialRes
    );
    assert.equal(partialRes.statusCode, 400);
    assert.equal(partialRes.body.code, 'INVALID_COORDINATES');
  });

  it('rejects invalid yearBuilt and extentM2 inputs with HTTP 400', async () => {
    const badYearRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '18.4135', lat: '-33.9210', yearBuilt: '1400' } },
      badYearRes
    );
    assert.equal(badYearRes.statusCode, 400);
    assert.equal(badYearRes.body.code, 'INVALID_YEAR_BUILT');

    const badExtentRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '18.4135', lat: '-33.9210', extentM2: '-25' } },
      badExtentRes
    );
    assert.equal(badExtentRes.statusCode, 400);
    assert.equal(badExtentRes.body.code, 'INVALID_EXTENT');
  });

  it('caches live CoCT ODP_SPLIT_3 HPOZ responses server-side and returns live provenance', async () => {
    let fetchCalls = 0;
    const liveFetch: typeof fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 101,
              properties: {
                OBJECTID: 101,
                CNSR_AREA: 'Bo-Kaap HPOZ Live',
                GRD: 'Grade 1',
                GZT_NMBR: '42363',
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.41, -33.924],
                    [18.417, -33.924],
                    [18.417, -33.918],
                    [18.41, -33.918],
                    [18.41, -33.924],
                  ],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const firstRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '18.4135', lat: '-33.9210', erf: '442', suburb: 'Bo-Kaap', yearBuilt: '1920' } },
      firstRes,
      { fetchImpl: liveFetch }
    );

    assert.equal(firstRes.statusCode, 200);
    const body = firstRes.body as unknown as PublicHeritageScreenResponse;
    assert.equal(body.success, true);
    assert.equal(body.assessment.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(body.provenance.dataSource, 'cct-odp-split3-live');
    assert.equal(body.provenance.datasetId, 'DATA-022');
    assert.equal(body.blockers.hasFatalBlocker, true);
    assert.ok(
      body.blockers.findings.some((f) => f.key === 'HERITAGE_GRADE_1_OR_2' && f.active && f.severity === 'FATAL_BLOCKER')
    );
    assert.equal(body.hasRenovationRiskTrigger, true);
    assert.equal(body.disclaimer, HERITAGE_STATUTORY_DISCLAIMER);
    assert.ok(body.popiaNotice.includes('POPIA Notice'));

    // Second request should reuse 15-minute TTL cache without calling fetch again
    const secondRes = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { lng: '18.4135', lat: '-33.9210', erf: '442', suburb: 'Bo-Kaap' } },
      secondRes,
      { fetchImpl: liveFetch }
    );
    assert.equal(secondRes.statusCode, 200);
    assert.equal(fetchCalls, 1, 'Expected live HPOZ fetch to be cached across calls');
  });

  it('falls back honestly to cct-hpoz-static-seed on upstream failure and attaches Section 34 CONDITIONAL_GATE + Section 38 NID', async () => {
    const failingFetch: typeof fetch = (async () => {
      throw new Error('Upstream ODP_SPLIT_3 timeout');
    }) as typeof fetch;

    // Durbanville coordinates: outside the 5 static HPOZ precincts, with 1955 structure + 6200 m² extent
    const res = createMockRes();
    await handlePublicHeritageScreenRequest(
      {
        query: {
          lng: '18.6470',
          lat: '-33.8330',
          erf: '9001',
          suburb: 'Durbanville',
          yearBuilt: '1955',
          extentM2: '6200',
        },
      },
      res,
      { fetchImpl: failingFetch }
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as unknown as PublicHeritageScreenResponse;
    assert.equal(body.assessment.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal(body.provenance.dataSource, 'cct-hpoz-static-seed');
    assert.ok(body.provenance.liveFallbackReason, 'Fallback reason must be populated on upstream failure');
    assert.equal(body.assessment.section34.section34Triggered, true);
    assert.ok(
      body.blockers.findings.some(
        (f) => f.key === 'HERITAGE_STRUCTURE_60YR' && f.active && f.severity === 'CONDITIONAL_GATE'
      ),
      'Section 34 >= 60 years must activate HERITAGE_STRUCTURE_60YR CONDITIONAL_GATE'
    );
    assert.equal(body.section38.triggered, true);
    assert.equal(body.hasRenovationRiskTrigger, true);
    assert.ok(body.requiredApprovals.some((a) => a.includes('Section 34')));
    assert.ok(body.requiredApprovals.some((a) => a.includes('Section 38')));
    // Ensure no owner PII fields or bulk GeoJSON polygons leak into response
    assert.equal('ownerName' in body.parcel, false);
    assert.equal('features' in body, false);
  });

  it('returns HTTP 409 with suburbs list when Erf lookup is ambiguous', async () => {
    const res = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { erf: '100' } },
      res,
      {
        lookupLiveErf: async () => ({
          status: 'ambiguous',
          suburbs: ['SEA POINT', 'WYNBERG', 'GREEN POINT'],
        }),
      }
    );

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'ERF_AMBIGUOUS');
    assert.deepEqual(res.body.suburbs, ['SEA POINT', 'WYNBERG', 'GREEN POINT']);
  });

  it('resolves fixture Erf honestly with DEMO_FIXTURE_CADASTRE provenance when live cadastre is unavailable', async () => {
    const res = createMockRes();
    await handlePublicHeritageScreenRequest(
      { query: { erf: '6721', yearBuilt: '1935' } },
      res,
      {
        live: false,
        lookupLiveErf: async () => {
          throw new CoctCadastreUnavailableError('Simulated offline cadastre');
        },
        parcelsStore: [
          {
            id: 'wcgp-6721',
            erfNumber: '6721',
            suburb: 'Cape Town CBD',
            municipality: 'City of Cape Town',
            zoningCode: 'GB7',
            extentM2: 850,
            center: { lng: 18.422, lat: -33.923 },
          },
        ],
      }
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as unknown as PublicHeritageScreenResponse;
    assert.equal(body.parcel.provenance, 'DEMO_FIXTURE_CADASTRE');
    assert.equal(body.parcel.erfNumber, '6721');
    assert.equal(body.assessment.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(body.blockers.hasFatalBlocker, true);
  });
});
