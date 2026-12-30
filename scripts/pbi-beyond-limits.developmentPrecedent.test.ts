/**
 * ============================================================
 * FILE: scripts/pbi-beyond-limits.developmentPrecedent.test.ts
 * PURPOSE: Contract tests for the statutory development-precedent service.
 * RESPONSIBILITIES:
 *   - Prove the service fails closed: an unreachable register yields
 *     UPSTREAM_UNAVAILABLE and never a fabricated empty-but-clear result.
 *   - Prove a row for the same erf number under a different suburb is never
 *     attributed to the requested parcel.
 *   - Prove the cadastral "-RE" remainder suffix and municipal suburb-label
 *     variance are normalised correctly.
 *   - Prove lifecycle stage is derived from the register's own dates only.
 *   - Prove the statutory notice and provenance are present on every result.
 * ARCHITECTURE ROLE:
 *   Focused contract suite wired into the repository's test:quality gate.
 * KEY ELEMENTS:
 *   - stubFetch() helper returning a scripted upstream response
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 * DATA FLOW:
 *   Input:  none (self-contained fixtures)
 *   Output: pass/fail assertions
 * CHANGE NOTES:
 *   - 2026-12-29: Added fail-closed bbox and explicit ERF-list building-plan query tests.
 *   - 2026-11-30: Initial release for the development-precedent vertical.
 * AI AGENT NOTES:
 *   - Every assertion here encodes a trust rule. If one fails, the product is
 *     overstating municipal evidence and the change must be reverted, not
 *     the assertion relaxed.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  queryDevelopmentPrecedent,
  queryBuildingPlanApprovalsInBbox,
  queryBuildingPlanApprovalsByErfs,
  normaliseErfNumber,
  normaliseSuburbLabel,
  deriveStage,
  summariseRecords,
  DevelopmentPrecedentInputError,
  BUILDING_PLAN_REGISTER_ITEM_ID,
} from '../src/services/planning/developmentPrecedentService.ts';

const ENDPOINT = 'https://example.test/building-plans/query';

/**
 * ArcGIS returns each row wrapped in an `attributes` envelope. The stub
 * accepts bare attribute objects and wraps them, so a fixture row and the
 * wire format cannot drift apart unnoticed.
 */
function stubFetch(rows: Record<string, unknown>[], status = 200): typeof fetch {
  const features = rows.map((attributes) => ({ attributes }));
  return (async () =>
    new Response(JSON.stringify({ features }), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
}

const ROW = {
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

test('erf normalisation strips the cadastral remainder suffix', () => {
  assert.equal(normaliseErfNumber('20459-RE'), '20459');
  assert.equal(normaliseErfNumber(20488), '20488');
  assert.equal(normaliseErfNumber('  1293 '), '1293');
  assert.equal(normaliseErfNumber(null), null);
  assert.equal(normaliseErfNumber('not-an-erf'), null);
  assert.equal(normaliseErfNumber('0'), null);
});

test('suburb normalisation collapses municipal label variance', () => {
  assert.equal(normaliseSuburbLabel('NYANGA (CAPE)'), 'NYANGA');
  assert.equal(normaliseSuburbLabel('  hunters creek '), 'HUNTERS CREEK');
  assert.equal(normaliseSuburbLabel(null), '');
});

test('stage is derived from the dates the register actually holds', () => {
  assert.equal(
    deriveStage({
      submissionDate: '2019-02-28',
      approvalDate: null,
      commencementDate: null,
      completionDate: null,
    }),
    'SUBMITTED',
  );
  assert.equal(
    deriveStage({
      submissionDate: '2019-02-28',
      approvalDate: '2019-04-01',
      commencementDate: null,
      completionDate: null,
    }),
    'APPROVED',
  );
  assert.equal(
    deriveStage({
      submissionDate: '2019-02-28',
      approvalDate: '2019-04-01',
      commencementDate: '2019-06-01',
      completionDate: null,
    }),
    'COMMENCED',
  );
  assert.equal(
    deriveStage({
      submissionDate: '2019-02-28',
      approvalDate: '2019-04-01',
      commencementDate: '2019-06-01',
      completionDate: '2020-02-01',
    }),
    'COMPLETED',
  );
  assert.equal(
    deriveStage({
      submissionDate: null,
      approvalDate: null,
      commencementDate: null,
      completionDate: null,
    }),
    'UNKNOWN_STAGE',
  );
});

test('a matching row yields official evidence with full provenance', async () => {
  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: '20488-RE', suburb: 'HUNTERS CREEK' },
    { fetchImpl: stubFetch([ROW]), endpoint: ENDPOINT, now: () => new Date('2026-11-30T00:00:00Z') },
  );

  assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].caseId, '70432035');
  assert.equal(result.records[0].areaOfNewWorkM2, 389);
  assert.equal(result.records[0].numberOfUnits, 2);
  assert.equal(result.records[0].buildingWorkValueZar, 1_450_000);
  assert.equal(result.records[0].stage, 'APPROVED');
  assert.equal(result.erfNumber, '20488');
  assert.equal(result.parcelSg26, 'C0670013000204880000000000');

  assert.equal(result.provenance.datasetItemId, BUILDING_PLAN_REGISTER_ITEM_ID);
  assert.equal(result.provenance.retrievedAt, '2026-11-30T00:00:00.000Z');
  assert.ok(result.provenance.attribution.length > 0);
  assert.ok(result.provenance.licence.length > 0);
  assert.ok(result.statutoryNotice.length > 0);
});

test('a row for the same erf number in another suburb is never attributed', async () => {
  const foreign = { ...ROW, Case_ID: 999, Suburb: 'WOODLANDS' };
  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: stubFetch([foreign]), endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'NO_RECORD_ON_REGISTER');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
});

test('suburb-label variance still resolves to the right parcel', async () => {
  const variant = { ...ROW, Suburb: 'NYANGA (CAPE)' };
  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000112580000000000', erfNumber: 11258, suburb: 'NYANGA' },
    { fetchImpl: stubFetch([variant]), endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  assert.equal(result.records.length, 1);
});

test('an empty register yields NO_RECORD_ON_REGISTER, never a clearance', async () => {
  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
    { fetchImpl: stubFetch([]), endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'NO_RECORD_ON_REGISTER');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
  assert.equal(result.unavailableReason, null);
  assert.ok(result.statutoryNotice.length > 0);
});

test('an upstream HTTP failure yields UPSTREAM_UNAVAILABLE and no records', async () => {
  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
    { fetchImpl: stubFetch([], 503), endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
  assert.equal(result.unavailableReason, 'upstream_error');
});

test('a thrown transport error yields UPSTREAM_UNAVAILABLE, never a throw', async () => {
  const failingFetch = (async () => {
    throw new Error('socket hang up');
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
    { fetchImpl: failingFetch, endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'upstream_error');
});

test('TimeoutError and AbortError both yield UPSTREAM_UNAVAILABLE with timeout reason', async () => {
  for (const errorName of ['TimeoutError', 'AbortError'] as const) {
    const abortingFetch = (async () => {
      throw new DOMException(`Simulated ${errorName}`, errorName);
    }) as unknown as typeof fetch;

    const result = await queryDevelopmentPrecedent(
      { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
      { fetchImpl: abortingFetch, endpoint: ENDPOINT },
    );

    assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(result.unavailableReason, 'timeout');
  }

  const slowFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
      });
    })) as unknown as typeof fetch;

  const timedOut = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
    { fetchImpl: slowFetch, endpoint: ENDPOINT, timeoutMs: 10 },
  );

  assert.equal(timedOut.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(timedOut.unavailableReason, 'timeout');
});

test('a non-JSON upstream body is treated as an unusable response', async () => {
  const htmlFetch = (async () =>
    new Response('<html>gateway error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670020000012930000000000', erfNumber: 1293, suburb: 'SCOTTSDENE' },
    { fetchImpl: htmlFetch, endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'invalid_response');
});

test('a missing erf or suburb is a caller error, not an empty result', async () => {
  await assert.rejects(
    () => queryDevelopmentPrecedent({ erfNumber: null, suburb: 'SCOTTSDENE' }, { fetchImpl: stubFetch([]) }),
    DevelopmentPrecedentInputError,
  );
  await assert.rejects(
    () => queryDevelopmentPrecedent({ erfNumber: 1293, suburb: null }, { fetchImpl: stubFetch([]) }),
    DevelopmentPrecedentInputError,
  );
});

test('the summary aggregates only what the register recorded', () => {
  const summary = summariseRecords([
    {
      caseId: '1',
      caseType: null,
      typeOfWorkDescription: null,
      submissionDate: '2019-02-28',
      approvalDate: '2019-04-01',
      commencementDate: null,
      completionDate: null,
      areaOfNewWorkM2: 100,
      numberOfUnits: 1,
      buildingWorkValueZar: 500_000,
      financialYear: '19-20',
      districtOffice: null,
      stage: 'APPROVED',
    },
    {
      caseId: '2',
      caseType: null,
      typeOfWorkDescription: null,
      submissionDate: '2021-06-01',
      approvalDate: '2021-08-01',
      commencementDate: '2021-09-01',
      completionDate: '2022-01-01',
      areaOfNewWorkM2: 250,
      numberOfUnits: 3,
      buildingWorkValueZar: 900_000,
      financialYear: '21-22',
      districtOffice: null,
      stage: 'COMPLETED',
    },
  ]);

  assert.equal(summary.approvalCount, 2);
  assert.equal(summary.approvedCount, 2);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.totalRecordedAreaM2, 350);
  assert.equal(summary.totalRecordedValueZar, 1_400_000);
  assert.equal(summary.earliestSubmissionDate, '2019-02-28');
  assert.equal(summary.latestSubmissionDate, '2021-06-01');
});

test('the summary reports null totals when nothing was recorded', () => {
  const summary = summariseRecords([]);
  assert.equal(summary.approvalCount, 0);
  assert.equal(summary.totalRecordedAreaM2, null);
  assert.equal(summary.totalRecordedValueZar, null);
  assert.equal(summary.earliestSubmissionDate, null);
});

test('queryBuildingPlanApprovalsInBbox fails closed with unsupported_spatial_filter and zero HTTP calls when no ERF targets are supplied', async () => {
  let fetchCalls = 0;
  const result = await queryBuildingPlanApprovalsInBbox([18.36, -33.97, 18.4, -33.93], {
    endpoint: ENDPOINT,
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(fetchCalls, 0);
  assert.equal(result.unavailableReason, 'unsupported_spatial_filter');
  assert.deepEqual(result.records, []);
});

test('queryBuildingPlanApprovalsByErfs queries ERF_Number IN (...) with returnGeometry=false, binds exact (erf, suburb) pairs, and chunks/caps at 100 ERFs', async () => {
  const capturedUrls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    capturedUrls.push(urlStr);
    const parsed = new URL(urlStr);
    assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
    assert.equal(parsed.searchParams.get('geometry'), null);
    assert.equal(parsed.searchParams.get('geometryType'), null);
    assert.equal(parsed.searchParams.get('spatialRel'), null);
    assert.equal(parsed.searchParams.get('inSR'), null);
    assert.equal(parsed.searchParams.get('outSR'), null);

    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              ...ROW,
              Case_ID: 1001,
              ERF_Number: 20488,
              Suburb: 'HUNTERS CREEK (CAPE)',
            },
          },
          {
            attributes: {
              ...ROW,
              Case_ID: 1002,
              ERF_Number: 20488,
              Suburb: 'WOODLANDS',
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  const result = await queryBuildingPlanApprovalsByErfs(
    [{ erfNumber: '20488-RE', suburb: 'Hunters Creek' }],
    { endpoint: ENDPOINT, fetchImpl },
  );

  assert.equal(result.unavailableReason, null);
  assert.equal(capturedUrls.length, 1);
  assert.equal(new URL(capturedUrls[0]).searchParams.get('where'), 'ERF_Number IN (20488)');
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].caseId, '1001');

  // Verify chunking by 25 and capping at 100
  const chunkWheres: string[] = [];
  const manyTargets = Array.from({ length: 105 }, (_, i) => ({
    erfNumber: String(5000 + i),
    suburb: 'CAMPS BAY',
  }));
  const chunkedResult = await queryBuildingPlanApprovalsByErfs(manyTargets, {
    endpoint: ENDPOINT,
    fetchImpl: (async (input: RequestInfo | URL) => {
      chunkWheres.push(new URL(String(input)).searchParams.get('where') ?? '');
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(chunkedResult.unavailableReason, null);
  assert.equal(chunkWheres.length, 4);
  assert.ok(!chunkWheres.join(',').includes('5100'));
});
