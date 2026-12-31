/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/cctDatasetResult.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that proxiedFetch propagates upstream HTTP 502
 *   and error payloads into typed CctDatasetResult states across
 *   queryCctValuationSuburbs, queryCctBuildingPlanApprovalTrend, and
 *   queryCctMunicipalArrears.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 502 and ArcGIS error payloads yield state: 'UNAVAILABLE' with non-null error
 *   - Verify partial yearly outages yield state: 'PARTIAL' listing failed years
 *   - Verify healthy HTTP 200 empty/zero responses yield state: 'LIVE' with error: null
 *   - Verify municipal arrears table query returns state: 'UNAVAILABLE' on HTTP 502
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite executed by `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - queryCctValuationSuburbs, queryCctBuildingPlanApprovalTrend, queryCctMunicipalArrears
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/source_connectors/cctOpenDataClient
 *   - @/config/cctOpenDataConfig
 *
 * DATA FLOW:
 *   Input: Mocked globalThis.fetch responses (502, partial 200/502, healthy 200 empty/populated)
 *   Output: Verified CctDatasetResult state, data, note, and error fields
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for typed CctDatasetResult error propagation contract.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  queryCctBuildingPlanApprovalTrend,
  queryCctMunicipalArrears,
  queryCctValuationSuburbs,
} from '@/source_connectors/cctOpenDataClient';
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';

const originalFetch = globalThis.fetch;

describe('cctOpenDataClient typed CctDatasetResult contract', () => {
  beforeEach(() => {
    process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('queryCctValuationSuburbs returns UNAVAILABLE with non-null error on HTTP 502', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Bad Gateway' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const result = await queryCctValuationSuburbs();
    assert.equal(result.state, 'UNAVAILABLE');
    assert.equal(result.data, null);
    assert.ok(result.error && result.error.includes('502'), `Expected 502 error, got: ${result.error}`);
    assert.ok(result.note && result.note.length > 0);
  });

  it('queryCctValuationSuburbs returns UNAVAILABLE on ArcGIS JSON error payload', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 500, message: 'Service temporarily down' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const result = await queryCctValuationSuburbs();
    assert.equal(result.state, 'UNAVAILABLE');
    assert.equal(result.data, null);
    assert.ok(
      result.error && result.error.includes('Service temporarily down'),
      `Expected ArcGIS error message, got: ${result.error}`,
    );
  });

  it('queryCctValuationSuburbs returns LIVE with empty array on healthy HTTP 200 with zero features', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const result = await queryCctValuationSuburbs();
    assert.equal(result.state, 'LIVE');
    assert.deepEqual(result.data, []);
    assert.equal(result.error, null);
  });

  it('queryCctValuationSuburbs returns LIVE with mapped suburb records on healthy HTTP 200', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 42,
                OFFICIAL_SUBURB: 'CLAREMONT',
                GV2025_VAL: 3_500_000,
                GV2022_VAL: 3_100_000,
                MED_LAND_EXTENT_m2: 620,
                NUM_RES_PROP: 4120,
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      )) as typeof fetch;

    const result = await queryCctValuationSuburbs();
    assert.equal(result.state, 'LIVE');
    assert.equal(result.error, null);
    assert.equal(result.data?.length, 1);
    assert.equal(result.data?.[0].suburb, 'CLAREMONT');
    assert.equal(result.data?.[0].gv2025Val, 3_500_000);
  });

  it('queryCctBuildingPlanApprovalTrend returns UNAVAILABLE when all years fail with HTTP 502', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Bad Gateway' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const currentYear = new Date().getFullYear();
    const result = await queryCctBuildingPlanApprovalTrend(currentYear - 2);
    assert.equal(result.state, 'UNAVAILABLE');
    assert.equal(result.data, null);
    assert.ok(result.error && result.error.includes('502'));
    assert.ok(result.note && result.note.length > 0);
  });

  it('queryCctBuildingPlanApprovalTrend returns PARTIAL when some years succeed and others fail', async () => {
    const currentYear = new Date().getFullYear();
    const failYear = currentYear - 1;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = decodeURIComponent(decodeURIComponent(String(input)));
      if (urlStr.includes(`>= timestamp '${failYear}-01-01`)) {
        return new Response(JSON.stringify({ error: 'Bad Gateway' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ count: 1200 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await queryCctBuildingPlanApprovalTrend(currentYear - 2);
    assert.equal(result.state, 'PARTIAL');
    assert.ok(Array.isArray(result.data));
    assert.equal(result.data?.length, 3);
    assert.ok(result.error && result.error.includes('502'));
    assert.ok(result.note && result.note.includes(String(failYear)));

    const failedRow = result.data?.find((r) => r.year === failYear);
    assert.equal(failedRow?.available, false);
    assert.equal(failedRow?.approvalCount, null);

    const okRows = result.data?.filter((r) => r.year !== failYear) ?? [];
    assert.equal(okRows.length, 2);
    for (const row of okRows) {
      assert.equal(row.available, true);
      assert.equal(row.approvalCount, 1200);
    }
  });

  it('queryCctBuildingPlanApprovalTrend distinguishes valid zero-count years as LIVE', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ count: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const currentYear = new Date().getFullYear();
    const result = await queryCctBuildingPlanApprovalTrend(currentYear - 1);
    assert.equal(result.state, 'LIVE');
    assert.equal(result.error, null);
    assert.equal(result.data?.length, 2);
    for (const row of result.data ?? []) {
      assert.equal(row.available, true);
      assert.equal(row.approvalCount, 0);
    }
  });

  it('queryCctMunicipalArrears reports UNAVAILABLE instead of LIVE when configured endpoint returns HTTP 502', async () => {
    const dataset = CCT_OPEN_DATA_CONFIG.municipalArrearsDataset as {
      title: string;
      rightsLayerId: string;
      queryUrl?: string;
    };
    const prevQueryUrl = dataset.queryUrl;
    dataset.queryUrl = 'https://services6.arcgis.com/mock/FeatureServer/0';

    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Bad Gateway' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      const result = await queryCctMunicipalArrears();
      assert.equal(result.state, 'UNAVAILABLE');
      assert.equal(result.data, null);
      assert.ok(result.error && result.error.includes('502'));
    } finally {
      dataset.queryUrl = prevQueryUrl;
    }
  });
});
