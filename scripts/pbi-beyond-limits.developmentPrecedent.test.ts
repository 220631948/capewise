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
 *   - 2026-12-28: Add contract tests for ArcGIS payload validation, escaped
 *     Suburb SQL predicates, bounded pagination, and zero Tier-1 tool evidence
 *     on masked upstream errors.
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
  deriveStage,
  summariseRecords,
  DevelopmentPrecedentInputError,
  BUILDING_PLAN_REGISTER_ITEM_ID,
  BUILDING_PLAN_MAX_PAGES,
} from '../src/services/planning/developmentPrecedentService.ts';
import { createDevelopmentPrecedentTool } from '../src/agent-core/tools/developmentPrecedent.ts';
import type { AgentEngineDeps, AgentToolContext } from '../src/agent-core/types.ts';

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

test('HTTP 200 ArcGIS error payload fails closed as UPSTREAM_UNAVAILABLE (upstream_error)', async () => {
  const errorFetch = (async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 400,
          message: 'Unable to complete operation.',
          details: ['Invalid query parameter'],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: errorFetch, endpoint: ENDPOINT },
  );

  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'upstream_error');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
});

test('HTTP 200 payload with missing or non-array features fails closed as invalid_response', async () => {
  const malformedPayloads: unknown[] = [
    {},
    { features: null },
    { features: { invalid: true } },
    [],
  ];

  for (const body of malformedPayloads) {
    const malformedFetch = (async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const result = await queryDevelopmentPrecedent(
      { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
      { fetchImpl: malformedFetch, endpoint: ENDPOINT },
    );

    assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(result.unavailableReason, 'invalid_response');
    assert.equal(result.records.length, 0);
    assert.equal(result.summary, null);
  }
});

test('ArcGIS WHERE clause narrows by escaped Suburb LIKE prefix while preserving client-side matching', async () => {
  const seenWhereClauses: string[] = [];

  const capturingFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    seenWhereClauses.push(url.searchParams.get('where') ?? '');
    return new Response(
      JSON.stringify({
        features: [
          { attributes: { ...ROW, Case_ID: 101, Suburb: "O'CONNOR'S_100% HILL (CAPE)" } },
          { attributes: { ...ROW, Case_ID: 102, Suburb: "O'CONNOR'S_100% HILL EAST" } },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: "O'Connor's_100% Hill (Cape)" },
    { fetchImpl: capturingFetch, endpoint: ENDPOINT },
  );

  assert.equal(seenWhereClauses.length, 1);
  assert.equal(
    seenWhereClauses[0],
    "ERF_Number = 20488 AND UPPER(Suburb) LIKE 'O''CONNOR''S\\_100\\% HILL%'",
  );
  assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].caseId, '101');
});

test('multi-page resultOffset pagination collects matches across pages when exceededTransferLimit is true', async () => {
  const seenOffsets: Array<string | null> = [];
  const pages = [
    {
      exceededTransferLimit: true,
      features: [
        { attributes: { ...ROW, Case_ID: 201, Suburb: 'HUNTERS CREEK EXT', Submission_Date: 1551429720000 } },
        { attributes: { ...ROW, Case_ID: 202, Suburb: 'HUNTERS CREEK', Submission_Date: 1551429720000 } },
      ],
    },
    {
      exceededTransferLimit: false,
      features: [
        { attributes: { ...ROW, Case_ID: 203, Suburb: 'HUNTERS CREEK (CAPE)', Submission_Date: 1583020800000 } },
      ],
    },
  ];

  let pageIndex = 0;
  const pagedFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    seenOffsets.push(url.searchParams.get('resultOffset'));
    const body = pages[pageIndex];
    pageIndex += 1;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: pagedFetch, endpoint: ENDPOINT },
  );

  assert.deepEqual(seenOffsets, [null, '2']);
  assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  assert.deepEqual(
    result.records.map((r) => r.caseId),
    ['202', '203'],
  );
  assert.equal(result.summary?.approvalCount, 2);
});

test('pagination fails closed with upstream_error when exceededTransferLimit persists past the page cap', async () => {
  let requests = 0;
  const endlessFetch = (async () => {
    requests += 1;
    return new Response(
      JSON.stringify({
        exceededTransferLimit: true,
        features: [{ attributes: { ...ROW, Case_ID: 300 + requests } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: endlessFetch, endpoint: ENDPOINT },
  );

  assert.equal(requests, BUILDING_PLAN_MAX_PAGES);
  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'upstream_error');
  assert.equal(result.records.length, 0);
  assert.equal(result.summary, null);
});

test('pagination guards against infinite loops when exceededTransferLimit is true on an empty page', async () => {
  let requests = 0;
  const emptyTruncatedFetch = (async () => {
    requests += 1;
    return new Response(
      JSON.stringify({
        exceededTransferLimit: true,
        features: [],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: emptyTruncatedFetch, endpoint: ENDPOINT },
  );

  assert.equal(requests, 1);
  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'upstream_error');
});

test('pagination enforces one shared timeout budget across pages', async () => {
  let requests = 0;
  const slowPagedFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests += 1;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 20);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
      });
    });
    return new Response(
      JSON.stringify({
        exceededTransferLimit: true,
        features: [{ attributes: { ...ROW, Case_ID: 400 + requests } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const result = await queryDevelopmentPrecedent(
    { parcelSg26: 'C0670013000204880000000000', erfNumber: 20488, suburb: 'HUNTERS CREEK' },
    { fetchImpl: slowPagedFetch, endpoint: ENDPOINT, timeoutMs: 30 },
  );

  assert.ok(requests >= 1 && requests < BUILDING_PLAN_MAX_PAGES);
  assert.equal(result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
  assert.equal(result.unavailableReason, 'timeout');
});

test('createDevelopmentPrecedentTool emits zero Tier-1 evidence on masked ArcGIS errors', async () => {
  const ctx: AgentToolContext = {
    userId: 'user-1',
    tenantId: 'tenant-1',
    sessionId: 'session-1',
    traceId: 'trace-1',
    budgetRemainingCent: 1000,
  };

  const maskedResponses: Array<{ label: string; body: unknown; expectedReason: string }> = [
    {
      label: 'HTTP 200 payload.error',
      body: { error: { code: 400, message: 'Unable to perform query operation.' } },
      expectedReason: 'upstream_error',
    },
    {
      label: 'missing features array',
      body: { exceededTransferLimit: false },
      expectedReason: 'invalid_response',
    },
    {
      label: 'empty truncated page',
      body: { features: [], exceededTransferLimit: true },
      expectedReason: 'upstream_error',
    },
  ];

  for (const scenario of maskedResponses) {
    const deps: AgentEngineDeps = {
      fetch: (async () =>
        new Response(JSON.stringify(scenario.body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch,
      now: () => new Date('2026-12-28T00:00:00Z'),
    };

    const tool = createDevelopmentPrecedentTool(deps);
    const toolResult = await tool.handler(
      { erfNumber: '20488', suburb: 'HUNTERS CREEK', parcelSg26: 'C0670013000204880000000000' },
      ctx,
    );

    assert.equal(
      toolResult.evidence.length,
      0,
      `Expected zero Tier-1 evidence for ${scenario.label}`,
    );
    const jsonPart = toolResult.content.find((item) => item.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as { evidenceTier?: string; unavailableReason?: string | null };
    assert.equal(data.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(data.unavailableReason, scenario.expectedReason);
  }
});
