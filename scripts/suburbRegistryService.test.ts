/**
 * ============================================================
 * FILE: scripts/suburbRegistryService.test.ts
 * PURPOSE:
 *   Unit tests for suburbRegistryService.getSuburbList — the live CoCT
 *   Open Data Portal valuation-roll reader behind GET /api/suburbs.
 *   No network: global fetch is stubbed with a recorded roll response.
 *
 * RESPONSIBILITIES:
 *   - Fetch from the valuation FeatureServer and map attributes
 *   - Delegate field derivation to enrichSuburbStats
 *   - Drop blank suburb names
 *   - Surface a non-OK upstream response as a thrown error (route maps to 5xx)
 *   - Honour the 8s AbortSignal timeout contract
 *
 * DEPENDENCIES:
 *   - ../src/services/suburbRegistryService
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md.
 *   - 2026-11-27: Rewritten to the live CoCT roll contract. The original suite asserted a
 *     fixture-aggregation contract (CADASTRE_PARCELS_STORE aggregation, 2-parcel minimum,
 *     DEMO_FIXTURE_CADASTRE provenance) that this service never implemented and never called;
 *     it failed 8/8 on import. node:test imports added; fetch stubbed so the suite is hermetic.
 * ============================================================
 */

import { describe, it, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSuburbList,
  resetSuburbListCache,
  VALUATION_ORDER_BY_FIELDS,
  VALUATION_OUT_FIELDS,
  VALUATION_PAGE_SIZE,
} from '../src/services/suburbRegistryService';

const VALUATION_URL = /Valuations_Suburbs_for_2022_and_2025/;

function rollFeature(attributes: Record<string, unknown>) {
  return { attributes };
}

const REALISTIC_ROLL = {
  features: [
    rollFeature({
      OFFICIAL_SUBURB: 'Sea Point',
      GV2022_VAL: 3000000,
      GV2025_VAL: 3400000,
      MED_LAND_EXTENT_m2: 400,
      MED_TOT_BLD_AREA_m2: 260,
      NUM_RES_PROP: 1800,
    }),
    rollFeature({
      OFFICIAL_SUBURB: 'Athlone',
      GV2022_VAL: 900000,
      GV2025_VAL: 950000,
      MED_LAND_EXTENT_m2: 350,
      MED_TOT_BLD_AREA_m2: 160,
      NUM_RES_PROP: 4200,
    }),
    // A row with no valuation at all must still render, with null figures
    rollFeature({
      OFFICIAL_SUBURB: 'New Suburb',
      GV2022_VAL: null,
      GV2025_VAL: null,
      MED_LAND_EXTENT_m2: null,
      MED_TOT_BLD_AREA_m2: null,
      NUM_RES_PROP: null,
    }),
    // Blank suburb names must be dropped
    rollFeature({ OFFICIAL_SUBURB: '   ', GV2025_VAL: 1, NUM_RES_PROP: 1 }),
    rollFeature({ OFFICIAL_SUBURB: null, GV2025_VAL: 1, NUM_RES_PROP: 1 }),
  ],
};

let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  resetSuburbListCache();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetSuburbListCache();
});

function stubFetchOk(body: unknown): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  globalThis.fetch = mock.fn(async (input: any) => {
    const url = String(input?.url ?? input);
    assert.match(url, VALUATION_URL);
    return {
      ok: true,
      status: 200,
      json: async () => body,
    } as unknown as Response;
  }) as unknown as typeof globalThis.fetch;
}

function stubFetchStatus(status: number): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  globalThis.fetch = mock.fn(async () => ({
    ok: false,
    status,
    statusText: 'Upstream',
    json: async () => ({}),
  }) as unknown as Response) as unknown as typeof globalThis.fetch;
}

describe('suburbRegistryService.getSuburbList', () => {
  it('fetches the valuation roll and enriches each row', async () => {
    stubFetchOk(REALISTIC_ROLL);
    const result = await getSuburbList();

    assert.strictEqual(result.length, 3);
    assert.deepStrictEqual(
      result.map((r) => r.suburb),
      ['Sea Point', 'Athlone', 'New Suburb'],
    );
  });

  it('derives ZAR/m² from valuation ÷ land extent (not a coverage ratio)', async () => {
    stubFetchOk(REALISTIC_ROLL);
    const [seaPoint] = await getSuburbList();

    // R3,400,000 / 400 m² = R8,500 per m²
    assert.strictEqual(seaPoint.zarPerSqm, 8500);
  });

  it('drops rows with a blank or missing suburb name', async () => {
    stubFetchOk(REALISTIC_ROLL);
    const result = await getSuburbList();

    for (const row of result) {
      assert.ok(row.suburb.trim().length > 0);
    }
  });

  it('renders a row with no valuation as null figures rather than NaN or a number', async () => {
    stubFetchOk(REALISTIC_ROLL);
    const [newSuburb] = (await getSuburbList()).filter((r) => r.suburb === 'New Suburb');

    assert.strictEqual(newSuburb.medianValueZar, null);
    assert.strictEqual(newSuburb.zarPerSqm, null);
    assert.strictEqual(newSuburb.valueChangePct, null);
    assert.strictEqual(newSuburb.propertyCount, 0);
  });

  it('carries the CoCT GV2025 provenance badge on every row', async () => {
    stubFetchOk(REALISTIC_ROLL);
    const result = await getSuburbList();

    for (const row of result) {
      assert.match(row.provenanceBadge, /CCT Open Data Portal/);
      assert.match(row.provenanceBadge, /GV2025/);
    }
  });

  it('throws on a non-OK upstream response so the route can map it to a 5xx', async () => {
    stubFetchStatus(502);
    await assert.rejects(() => getSuburbList(), /HTTP 502/);
  });

  it('passes an AbortSignal so a hung upstream cannot hang the route', async () => {
    let sawSignal = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async (_input: any, init?: RequestInit) => {
      sawSignal = init?.signal instanceof AbortSignal;
      return { ok: true, status: 200, json: async () => ({ features: [] }) } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    await getSuburbList();
    assert.strictEqual(sawSignal, true);
  });

  it('returns an empty array when the roll has no features', async () => {
    stubFetchOk({ features: [] });
    assert.deepStrictEqual(await getSuburbList(), []);
  });

  it('sends returnGeometry=false and explicit 5-field outFields (never outFields=*)', async () => {
    let capturedUrl = '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async (input: any) => {
      capturedUrl = String(input?.url ?? input);
      return { ok: true, status: 200, json: async () => REALISTIC_ROLL } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    await getSuburbList();
    const parsed = new URL(capturedUrl);
    assert.strictEqual(parsed.searchParams.get('returnGeometry'), 'false');
    assert.strictEqual(parsed.searchParams.get('outFields'), VALUATION_OUT_FIELDS);
    assert.notStrictEqual(parsed.searchParams.get('outFields'), '*');
    assert.strictEqual(capturedUrl.includes('outFields=*'), false);
  });

  it('serves repeated calls within the TTL window from cache with only one upstream fetch', async () => {
    let fetchCalls = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => REALISTIC_ROLL } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    const first = await getSuburbList();
    const second = await getSuburbList();
    assert.strictEqual(fetchCalls, 1);
    assert.deepStrictEqual(second, first);
  });

  it('deduplicates concurrent in-flight requests to a single upstream fetch', async () => {
    let fetchCalls = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async () => {
      fetchCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return { ok: true, status: 200, json: async () => REALISTIC_ROLL } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    const [a, b, c] = await Promise.all([getSuburbList(), getSuburbList(), getSuburbList()]);
    assert.strictEqual(fetchCalls, 1);
    assert.deepStrictEqual(a, b);
    assert.deepStrictEqual(b, c);
  });

  it('does not cache failed upstream responses so subsequent retries can succeed', async () => {
    let fetchCalls = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => REALISTIC_ROLL } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    await assert.rejects(() => getSuburbList(), /HTTP 503/);
    const recovered = await getSuburbList();
    assert.strictEqual(fetchCalls, 2);
    assert.strictEqual(recovered.length, 3);
  });

  it('sends deterministic orderByFields, resultOffset, and resultRecordCount pagination params', async () => {
    let capturedUrl = '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async (input: any) => {
      capturedUrl = String(input?.url ?? input);
      return { ok: true, status: 200, json: async () => REALISTIC_ROLL } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;

    await getSuburbList();
    const parsed = new URL(capturedUrl);
    assert.strictEqual(parsed.searchParams.get('orderByFields'), VALUATION_ORDER_BY_FIELDS);
    assert.strictEqual(parsed.searchParams.get('resultOffset'), '0');
    assert.strictEqual(parsed.searchParams.get('resultRecordCount'), String(VALUATION_PAGE_SIZE));
  });

  it('paginates through all pages while exceededTransferLimit is true and stops when false', async () => {
    const requestedOffsets: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    globalThis.fetch = mock.fn(async (input: any) => {
      const parsed = new URL(String(input?.url ?? input));
      const offset = parsed.searchParams.get('resultOffset') ?? '';
      requestedOffsets.push(offset);

      if (offset === '0') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            exceededTransferLimit: true,
            features: [
              rollFeature({
                OFFICIAL_SUBURB: 'Parow',
                SL_OFC_SBRB_KEY: 101,
                GV2022_VAL: 1800000,
                GV2025_VAL: 2000000,
                MED_LAND_EXTENT_m2: 500,
                NUM_RES_PROP: 900,
              }),
              rollFeature({
                OFFICIAL_SUBURB: 'Parow Industria',
                SL_OFC_SBRB_KEY: 102,
                GV2022_VAL: 3000000,
                GV2025_VAL: 3500000,
                MED_LAND_EXTENT_m2: 1000,
                NUM_RES_PROP: 120,
              }),
            ],
          }),
        } as unknown as Response;
      }

      if (offset === '2') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            exceededTransferLimit: false,
            features: [
              rollFeature({
                OFFICIAL_SUBURB: 'Montana Extension',
                SL_OFC_SBRB_KEY: 205,
                GV2022_VAL: 1200000,
                GV2025_VAL: 1350000,
                MED_LAND_EXTENT_m2: 450,
                NUM_RES_PROP: 410,
              }),
            ],
          }),
        } as unknown as Response;
      }

      throw new Error(`unexpected resultOffset ${offset}`);
    }) as unknown as typeof globalThis.fetch;

    const result = await getSuburbList();
    assert.deepStrictEqual(requestedOffsets, ['0', '2']);
    assert.deepStrictEqual(
      result.map((r) => [r.suburb, r.suburbKey]),
      [
        ['Parow', 101],
        ['Parow Industria', 102],
        ['Montana Extension', 205],
      ],
    );
  });

  it('throws on an ArcGIS payload.error even when HTTP status is 200', async () => {
    stubFetchOk({
      error: { code: 400, message: 'Invalid query parameters' },
    });
    await assert.rejects(() => getSuburbList(), /CoCT valuation roll error 400: Invalid query parameters/);
  });

  it('throws on an empty page when exceededTransferLimit is true', async () => {
    stubFetchOk({
      features: [],
      exceededTransferLimit: true,
    });
    await assert.rejects(() => getSuburbList(), /empty page at offset 0 with exceededTransferLimit=true/);
  });
});