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
  normaliseErfNumber,
  normaliseSuburbLabel,
  sanitiseArcGisSuburbFilter,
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

test('server-side ArcGIS where clause includes sanitised Suburb predicate and resists SQL injection', async () => {
  assert.equal(sanitiseArcGisSuburbFilter("O'Brien's Bay; DROP TABLE -- %_"), "O''BRIEN''S BAY DROP TABLE");
  assert.equal(sanitiseArcGisSuburbFilter('NYANGA (CAPE)'), 'NYANGA');

  const seenWhereClauses: string[] = [];
  const captureFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    seenWhereClauses.push(url.searchParams.get('where') ?? '');
    return new Response(JSON.stringify({ features: [{ attributes: ROW }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: "Hunters Creek' OR 1=1 --" },
    { fetchImpl: captureFetch, endpoint: ENDPOINT },
  );

  assert.equal(seenWhereClauses.length, 1);
  assert.equal(
    seenWhereClauses[0],
    "ERF_Number = 20488 AND UPPER(Suburb) LIKE 'HUNTERS CREEK'' OR 11%'",
  );
  assert.ok(!seenWhereClauses[0].includes('--'));
  assert.ok(!seenWhereClauses[0].includes('=1'));
});

test('paginates with resultOffset when exceededTransferLimit is true and returns all suburb matches', async () => {
  const seenOffsets: string[] = [];
  const page1 = [
    { ...ROW, Case_ID: 1001, Submission_Date: 1551429720000 },
    { ...ROW, Case_ID: 1002, Submission_Date: 1561429720000 },
  ];
  const page2 = [
    { ...ROW, Case_ID: 1003, Submission_Date: 1571429720000 },
  ];

  const pagedFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const offset = url.searchParams.get('resultOffset') ?? '0';
    seenOffsets.push(offset);

    if (offset === '0') {
      return new Response(
        JSON.stringify({
          features: page1.map((attributes) => ({ attributes })),
          exceededTransferLimit: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response(
      JSON.stringify({
        features: page2.map((attributes) => ({ attributes })),
        exceededTransferLimit: false,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: pagedFetch, endpoint: ENDPOINT, pageSize: 2 },
  );

  assert.deepEqual(seenOffsets, ['0', '2']);
  assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  assert.equal(result.records.length, 3);
  assert.deepEqual(
    result.records.map((r) => r.caseId),
    ['1001', '1002', '1003'],
  );
});

test('hitting the safety page limit fails closed with truncated UPSTREAM_UNAVAILABLE, never NO_RECORD_ON_REGISTER', async () => {
  const truncatedFetch = (async () =>
    new Response(
      JSON.stringify({
        features: [{ attributes: { ...ROW, Suburb: 'OTHER SUBURB' } }],
        exceededTransferLimit: true,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: truncatedFetch, endpoint: ENDPOINT, pageSize: 1, maxPages: 2 },
  );

  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.notEqual(result.evidenceTier, 'NO_RECORD_ON_REGISTER');
  assert.equal(result.unavailableReason, 'truncated');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
});
