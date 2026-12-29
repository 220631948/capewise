/**
 * ============================================================
 * FILE: src/services/planning/__tests__/nhraSection38AndInventory.unit.test.ts
 * PURPOSE:
 *   Unit tests for NHRA Section 38(1)(a)-(d) statutory trigger evaluation,
 *   dynamic heritage approval derivation, and CoCT individual-erf Heritage
 *   Inventory Grading adapter (ODP_SPLIT_3/FeatureServer/2, DATA-031) plus
 *   HeritageService / handleHeritageRequest integration.
 *
 * RESPONSIBILITIES:
 *   - Verify every NHRA Section 38(1)(a)-(d) threshold and boundary condition.
 *   - Verify dynamic approval updates for Grade I-IIIC, unavailable grading,
 *     HPOZ verdicts, Section 34, and Section 38 triggers.
 *   - Verify Grade I, II, IIIA, IIIB, IIIC normalization, TTL caching,
 *     Null-Island rejection, and honest UNAVAILABLE fallback.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluateNhraSection38,
  deriveRequiredHeritageApprovals,
} from '../nhraSection38Evaluator';
import {
  clearErfHeritageGradingCache,
  evaluateErfHeritageGradingLive,
  normalizeCoctHeritageGrade,
} from '../heritageInventoryAdapter';
import {
  HeritageService,
  handleHeritageRequest,
  type HeritageStatusResult,
} from '../HeritageService';
import { clearLiveHpozCache } from '../hpozLiveAdapter';

function makeBaseAssessment(overrides: Partial<HeritageStatusResult> = {}): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 250,
    provenanceNote: 'Outside mapped HPOZ (not heritage-clear).',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Structure age unverified.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-01-01',
    retrievedAt: '2026-12-28T00:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
    ...overrides,
  };
}

describe('NHRA Section 38(1)(a)-(d) Evaluator', () => {
  it('triggers every statutory Section 38(1)(a)-(d) criterion accurately', () => {
    const res = evaluateNhraSection38({
      linearDevelopmentMeters: 301,
      bridgeLengthMeters: 51,
      siteExtentM2: 5001,
      ervenCount: 3,
      isRezoning: true,
      rezoningExtentM2: 10001,
      involvesScheduledHeritageActivity: true,
    });

    assert.equal(res.nidRequired, true);
    assert.equal(res.triggeredClauses.length, 6);
    assert.deepEqual(
      res.triggeredClauses.map((c) => c.clause),
      ['38(1)(a)', '38(1)(b)', '38(1)(c)(i)', '38(1)(c)(ii)', '38(1)(c)(iii)', '38(1)(d)']
    );
  });

  it('does not trigger at or below statutory thresholds', () => {
    const res = evaluateNhraSection38({
      linearDevelopmentMeters: 300,
      bridgeLengthMeters: 50,
      siteExtentM2: 5000,
      ervenCount: 2,
      isRezoning: true,
      rezoningExtentM2: 10000,
      involvesScheduledHeritageActivity: false,
    });

    assert.equal(res.nidRequired, false);
    assert.equal(res.triggeredClauses.length, 0);
  });

  it('uses siteExtentM2 for Section 38(1)(c)(iii) when isRezoning is true and rezoningExtentM2 is omitted', () => {
    const res = evaluateNhraSection38({
      siteExtentM2: 12500,
      isRezoning: true,
    });
    assert.equal(res.nidRequired, true);
    const clauses = res.triggeredClauses.map((c) => c.clause);
    assert.ok(clauses.includes('38(1)(c)(i)'));
    assert.ok(clauses.includes('38(1)(c)(iii)'));
  });

  it('dynamically derives required approvals for Grade IIIA outside HPOZ + Section 38 triggers', () => {
    const section38 = evaluateNhraSection38({ linearDevelopmentMeters: 420, ervenCount: 4 });
    const assessment = makeBaseAssessment({
      erfGrading: {
        status: 'MATCHED',
        grade: 'Grade IIIA',
        rawGrade: '3A',
        siteName: 'Old Granary Warehouse',
        nhraStatus: 'Local',
        statementOfSignificance: 'Rare 1920s commercial facade.',
        datasetId: 'DATA-031',
        dataSource: 'cct-odp-split3-inventory-live',
        retrievedAt: '2026-12-28T00:00:00.000Z',
        unavailableReason: null,
        advisoryNotice: 'Matched Grade IIIA.',
      },
    });

    const approvals = deriveRequiredHeritageApprovals(assessment, section38);
    assert.ok(approvals.some((a) => a.includes('Grade IIIA')));
    assert.ok(approvals.some((a) => a.includes('38(1)(a)')));
    assert.ok(approvals.some((a) => a.includes('38(1)(c)(ii)')));
  });
});

describe('CoCT Heritage Inventory Grading Adapter (DATA-031)', () => {
  beforeEach(() => {
    clearErfHeritageGradingCache();
    clearLiveHpozCache();
  });

  it('normalizes Grade I, II, IIIA, IIIB, and IIIC variants', () => {
    assert.equal(normalizeCoctHeritageGrade('Grade 1'), 'Grade I');
    assert.equal(normalizeCoctHeritageGrade('II'), 'Grade II');
    assert.equal(normalizeCoctHeritageGrade('3A'), 'Grade IIIA');
    assert.equal(normalizeCoctHeritageGrade('Grade IIIB'), 'Grade IIIB');
    assert.equal(normalizeCoctHeritageGrade('IIIC'), 'Grade IIIC');
    assert.equal(normalizeCoctHeritageGrade('Not Graded'), null);
  });

  it('matches individual-erf Grade IIIA outside HPOZ and caches result within TTL', async () => {
    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                CITY_GRD: '3A',
                SITE_NAME: 'Woodstock Salt River Mill',
                NHRA_STTS: 'Local Grade IIIA',
                STMT_SGNF: 'Early 20th-century industrial heritage fabric.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const first = await evaluateErfHeritageGradingLive([18.455, -33.928], { fetchImpl: mockFetch });
    assert.equal(first.status, 'MATCHED');
    assert.equal(first.grade, 'Grade IIIA');
    assert.equal(first.siteName, 'Woodstock Salt River Mill');
    assert.equal(first.datasetId, 'DATA-031');
    assert.equal(first.dataSource, 'cct-odp-split3-inventory-live');

    const second = await evaluateErfHeritageGradingLive([18.455, -33.928], { fetchImpl: mockFetch });
    assert.equal(second.grade, 'Grade IIIA');
    assert.equal(calls, 1, 'bounded TTL cache must serve repeat coordinate lookup without refetching');
  });

  it('returns honest UNAVAILABLE notice when live endpoint fails and rejects Null Island', async () => {
    const failingFetch = (async () => new Response('Service Down', { status: 503 })) as unknown as typeof fetch;
    const res = await evaluateErfHeritageGradingLive([18.455, -33.928], { fetchImpl: failingFetch });
    assert.equal(res.status, 'UNAVAILABLE');
    assert.equal(res.grade, null);
    assert.equal(res.dataSource, 'unavailable');
    assert.match(res.unavailableReason ?? '', /503/);
    assert.match(res.advisoryNotice, /do not treat this parcel as heritage-clear/i);

    const nullIsland = await evaluateErfHeritageGradingLive([0, 0], { fetchImpl: failingFetch });
    assert.equal(nullIsland.status, 'UNAVAILABLE');
    assert.match(nullIsland.unavailableReason ?? '', /Null-Island/i);
  });

  it('wires erfGrading into HeritageService.checkHeritageStatusLive and GET /api/planning/heritage/:parcelId', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('FeatureServer/2')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { CITY_GRD: 'Grade IIIB', SITE_NAME: 'Victorian Terrace' } }],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const live = await HeritageService.checkHeritageStatusLive([18.46, -33.93], undefined, {
      fetchImpl: mockFetch,
    });
    assert.equal(live.erfGrading?.status, 'MATCHED');
    assert.equal(live.erfGrading?.grade, 'Grade IIIB');

    let statusCode = 0;
    let payload: { data?: { erfGrading?: { grade?: string } } } | null = null;
    const mockRes = {
      status: (c: number) => {
        statusCode = c;
        return mockRes;
      },
      json: (d: unknown) => {
        payload = d as { data?: { erfGrading?: { grade?: string } } };
        return mockRes;
      },
    };

    await handleHeritageRequest(
      {
        query: { lng: '18.46', lat: '-33.93' },
        auth: { decodedToken: { uid: 'u-heritage' } },
      },
      mockRes,
      { fetchImpl: mockFetch }
    );
    assert.equal(statusCode, 200);
    assert.equal(payload?.data?.erfGrading?.grade, 'Grade IIIB');
  });
});
