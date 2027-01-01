/**
 * ============================================================
 * FILE: src/services/__tests__/suburbStressService.unit.test.ts
 * PURPOSE:
 *   Unit tests for Suburb & Infrastructure Stress 360° statistical guardrails:
 *   - n >= 200 default leaderboard floor
 *   - n < 5 suppression (Hanover Park rule)
 *   - Industrial bulk denominator quarantine
 *   - Live OFFICIAL_SUBURB / NUM_RES_PROP / GV2022_VAL / GV2025_VAL parsing
 *   - Fail-closed empty rows on upstream HTTP 503 or ArcGIS HTTP 200 error
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuburbStressRow,
  filterSuburbStressRows,
  getSuburbStressSnapshot,
  isIndustrialQuarantined,
  resetSuburbStressCache,
} from '../suburbStressService.ts';

describe('suburbStressService statistical guardrails', () => {
  it('suppresses all derived rates and scores when n < 5 (Hanover Park Rule)', () => {
    const row = buildSuburbStressRow({
      suburb: 'Hanover Park Pocket',
      propertyCount: 3,
      gv2022MedianZar: 500_000,
      gv2025MedianZar: 900_000,
      c3OpenCount: 15,
      waterUsageIndex: 120,
      arrearsSharePct: 30,
      provenance: 'live-arcgis-valuation-roll',
    });

    assert.equal(row.suppressed, true);
    assert.equal(row.suppressionReason, 'sample_below_5_suppressed');
    assert.equal(row.stressTier, 'SUPPRESSED');
    assert.equal(row.stressScore, null);
    assert.equal(row.gvDeltaPct, null);
    assert.equal(row.c3Per100Properties, null);
    assert.equal(row.arrearsSharePct, null);
  });

  it('quarantines industrial bulk suburbs from residential stress scoring', () => {
    assert.equal(isIndustrialQuarantined('Epping Industrial'), true);
    const row = buildSuburbStressRow({
      suburb: 'EPPING INDUSTRIAL',
      propertyCount: 610,
      gv2022MedianZar: 8_400_000,
      gv2025MedianZar: 9_650_000,
      c3OpenCount: 290,
      waterUsageIndex: 285,
      arrearsSharePct: 5.5,
      provenance: 'live-arcgis-valuation-roll',
    });
    assert.equal(row.industrialQuarantined, true);
    assert.equal(row.stressTier, 'QUARANTINED');
    assert.equal(row.stressScore, null);
  });

  it('enforces n >= 200 floor and hides industrial/suppressed rows by default', () => {
    const rows = [
      buildSuburbStressRow({ suburb: 'SMALL SUBURB', propertyCount: 120, gv2022MedianZar: 1_000_000, gv2025MedianZar: 1_100_000, c3OpenCount: 10, waterUsageIndex: 90, arrearsSharePct: 5, provenance: 'live-arcgis-valuation-roll' }),
      buildSuburbStressRow({ suburb: 'TINY SUBURB', propertyCount: 2, gv2022MedianZar: 1_000_000, gv2025MedianZar: 1_100_000, c3OpenCount: 1, waterUsageIndex: 90, arrearsSharePct: 5, provenance: 'live-arcgis-valuation-roll' }),
      buildSuburbStressRow({ suburb: 'EPPING INDUSTRIAL', propertyCount: 600, gv2022MedianZar: 8_000_000, gv2025MedianZar: 9_000_000, c3OpenCount: 100, waterUsageIndex: 250, arrearsSharePct: 4, provenance: 'live-arcgis-valuation-roll' }),
      buildSuburbStressRow({ suburb: 'WOODSTOCK', propertyCount: 4120, gv2022MedianZar: 2_100_000, gv2025MedianZar: 2_480_000, c3OpenCount: 940, waterUsageIndex: 98, arrearsSharePct: 6.4, provenance: 'live-arcgis-valuation-roll' }),
    ];

    const defaultSnap = filterSuburbStressRows(rows);
    assert.deepEqual(defaultSnap.rows.map((r) => r.suburb), ['WOODSTOCK']);
    assert.equal(defaultSnap.quarantinedCount, 1);
    assert.equal(defaultSnap.suppressedCount, 1);
    assert.equal(defaultSnap.minSampleFloor, 200);

    const withIndustrial = filterSuburbStressRows(rows, { includeIndustrial: true, includeSuppressed: true, minSample: 0 });
    assert.equal(withIndustrial.rows.length, 4);
  });

  it('fails closed with empty rows on upstream HTTP 503 or ArcGIS HTTP 200 error', async () => {
    resetSuburbStressCache();
    const snap503 = await getSuburbStressSnapshot(
      { includeIndustrial: false },
      {
        fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
      },
    );
    assert.equal(snap503.provenance, 'upstream-unavailable');
    assert.equal(snap503.rows.length, 0);
    assert.equal(snap503.unavailableReason, 'http_503');

    const snapArcErr = await getSuburbStressSnapshot(
      { includeIndustrial: false },
      {
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { code: 400, message: 'Invalid field' } }), { status: 200 }),
      },
    );
    assert.equal(snapArcErr.provenance, 'upstream-unavailable');
    assert.equal(snapArcErr.unavailableReason, 'arcgis_error_400');
  });

  it('parses live OFFICIAL_SUBURB / NUM_RES_PROP / GV2022_VAL / GV2025_VAL records', async () => {
    resetSuburbStressCache();
    const snap = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          if (String(url).includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          return new Response(
            JSON.stringify({
              features: [
                {
                  attributes: {
                    OFFICIAL_SUBURB: 'WOODSTOCK',
                    NUM_RES_PROP: 4120,
                    GV2022_VAL: 2_000_000,
                    GV2025_VAL: 2_400_000,
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      },
    );
    assert.equal(snap.provenance, 'live-arcgis-valuation-roll');
    assert.equal(snap.rows.length, 1);
    assert.equal(snap.rows[0].suburb, 'WOODSTOCK');
    assert.equal(snap.rows[0].propertyCount, 4120);
    assert.equal(snap.rows[0].gvDeltaPct, 20.0);
    assert.equal(snap.rows[0].stressScore, null);
    assert.equal(snap.rows[0].stressTier, 'UNSCORED');
    assert.equal(snap.dimensionProvenance.valuations.status, 'live');
    assert.equal(snap.dimensionProvenance.c3ServiceRequests.status, 'unavailable');
    assert.equal(snap.dimensionProvenance.waterBilling.status, 'unavailable');
  });

  it('returns UNSCORED and null stressScore when C3 and arrears are null regardless of high GV growth', () => {
    const highGrowth = buildSuburbStressRow({
      suburb: 'CAMPS BAY',
      propertyCount: 1850,
      gv2022MedianZar: 10_000_000,
      gv2025MedianZar: 13_500_000,
      c3OpenCount: null,
      waterUsageIndex: 105,
      arrearsSharePct: null,
      provenance: 'live-arcgis-valuation-roll',
    });

    assert.equal(highGrowth.gvDeltaPct, 35.0);
    assert.equal(highGrowth.c3Per100Properties, null);
    assert.equal(highGrowth.stressScore, null);
    assert.equal(highGrowth.stressTier, 'UNSCORED');

    const row = buildSuburbStressRow({
      suburb: 'CLAREMONT',
      propertyCount: 2_500,
      gv2022MedianZar: 2_000_000,
      gv2025MedianZar: 2_500_000,
      c3OpenCount: null,
      waterUsageIndex: null,
      arrearsSharePct: null,
      provenance: 'live-arcgis-valuation-roll',
    });

    assert.equal(row.gvDeltaPct, 25.0);
    assert.equal(row.c3Per100Properties, null);
    assert.equal(row.arrearsSharePct, null);
    assert.equal(row.stressScore, null);
    assert.equal(row.stressTier, 'UNSCORED');
  });

  it('computes scored stress tiers when C3 or arrears inputs are present', () => {
    const row = buildSuburbStressRow({
      suburb: 'WOODSTOCK',
      propertyCount: 4_000,
      gv2022MedianZar: 2_000_000,
      gv2025MedianZar: 2_400_000,
      c3OpenCount: 1_200,
      waterUsageIndex: null,
      arrearsSharePct: 18.0,
      provenance: 'live-arcgis-valuation-roll',
    });

    assert.equal(row.c3Per100Properties, 30.0);
    assert.equal(row.stressScore, 76);
    assert.equal(row.stressTier, 'HIGH');
  });

  it('joins live DATA-038 service requests and DATA-034 water billing when reachable', async () => {
    resetSuburbStressCache();
    const snap = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          const href = String(url);
          if (href.includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          if (href.includes('Valuations_Suburbs_for_2022_and_2025')) {
            return new Response(
              JSON.stringify({
                features: [
                  {
                    attributes: {
                      OFFICIAL_SUBURB: 'WOODSTOCK',
                      NUM_RES_PROP: 2000,
                      GV2022_VAL: 2_000_000,
                      GV2025_VAL: 2_500_000,
                    },
                  },
                  {
                    attributes: {
                      OFFICIAL_SUBURB: 'CLAREMONT',
                      NUM_RES_PROP: 3000,
                      GV2022_VAL: 4_000_000,
                      GV2025_VAL: 4_400_000,
                    },
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (href.includes('Service_Requests_')) {
            return new Response(
              JSON.stringify({
                features: [
                  { attributes: { SUBURB: 'Woodstock', c3_count: 600 } },
                  { attributes: { SUBURB: 'Claremont', c3_count: 150 } },
                ],
              }),
              { status: 200 },
            );
          }
          if (href.includes('Suburb_Level_Water_Billing_')) {
            return new Response(
              JSON.stringify({
                features: [
                  { attributes: { SUBURB: 'Woodstock', avg_consumption_kl: 15 } },
                  { attributes: { SUBURB: 'Claremont', avg_consumption_kl: 25 } },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 404 });
        },
      },
    );

    assert.equal(snap.provenance, 'live-arcgis-valuation-roll');
    assert.equal(snap.dimensionProvenance.valuations.status, 'live');
    assert.equal(snap.dimensionProvenance.c3ServiceRequests.status, 'live');
    assert.equal(snap.dimensionProvenance.waterBilling.status, 'live');
    assert.equal(snap.dimensionProvenance.arrears.status, 'unavailable');

    const woodstock = snap.rows.find((r) => r.suburb === 'WOODSTOCK');
    const claremont = snap.rows.find((r) => r.suburb === 'CLAREMONT');
    assert.ok(woodstock);
    assert.ok(claremont);
    assert.equal(woodstock.c3OpenCount, 600);
    assert.equal(woodstock.c3Per100Properties, 30.0);
    assert.equal(woodstock.waterUsageIndex, 75);
    assert.equal(woodstock.stressTier, 'ELEVATED');
    assert.equal(woodstock.stressScore, 53);

    assert.equal(claremont.c3OpenCount, 150);
    assert.equal(claremont.c3Per100Properties, 5.0);
    assert.equal(claremont.waterUsageIndex, 125);
    assert.equal(claremont.stressTier, 'LOW');
  });

  it('preserves explicit nulls and dimension provenance when secondary feeds fail', async () => {
    resetSuburbStressCache();
    const snap = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          const href = String(url);
          if (href.includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          if (href.includes('Valuations_Suburbs_for_2022_and_2025')) {
            return new Response(
              JSON.stringify({
                features: [
                  {
                    attributes: {
                      OFFICIAL_SUBURB: 'NEWLANDS',
                      NUM_RES_PROP: 1500,
                      GV2022_VAL: 5_000_000,
                      GV2025_VAL: 6_500_000,
                    },
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (href.includes('Service_Requests_')) {
            return new Response('Service Unavailable', { status: 503 });
          }
          if (href.includes('Suburb_Level_Water_Billing_')) {
            return new Response(
              JSON.stringify({ error: { code: 500, message: 'Query failed' } }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 404 });
        },
      },
    );

    assert.equal(snap.provenance, 'live-arcgis-valuation-roll');
    assert.equal(snap.dimensionProvenance.valuations.status, 'live');
    assert.equal(snap.dimensionProvenance.c3ServiceRequests.status, 'unavailable');
    assert.equal(snap.dimensionProvenance.c3ServiceRequests.reason, 'http_503');
    assert.equal(snap.dimensionProvenance.waterBilling.status, 'unavailable');
    assert.equal(snap.dimensionProvenance.waterBilling.reason, 'arcgis_error_500');
    assert.equal(snap.rows[0].gvDeltaPct, 30.0);
    assert.equal(snap.rows[0].c3OpenCount, null);
    assert.equal(snap.rows[0].c3Per100Properties, null);
    assert.equal(snap.rows[0].waterUsageIndex, null);
    assert.equal(snap.rows[0].stressScore, null);
    assert.equal(snap.rows[0].stressTier, 'UNSCORED');
  });

  it('classifies DOMException TimeoutError and AbortError as unavailableReason timeout', async () => {
    resetSuburbStressCache();
    const snapTimeout = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          if (String(url).includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
      },
    );
    assert.equal(snapTimeout.provenance, 'upstream-unavailable');
    assert.equal(snapTimeout.rows.length, 0);
    assert.equal(snapTimeout.unavailableReason, 'timeout');

    const snapAbort = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          if (String(url).includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          throw new DOMException('The operation was aborted', 'AbortError');
        },
      },
    );
    assert.equal(snapAbort.provenance, 'upstream-unavailable');
    assert.equal(snapAbort.rows.length, 0);
    assert.equal(snapAbort.unavailableReason, 'timeout');

    const snapNetworkErr = await getSuburbStressSnapshot(
      {},
      {
        fetchImpl: async (url) => {
          if (String(url).includes('arcgis.com/sharing/rest/content/items')) {
            return new Response('{}', { status: 404 });
          }
          throw new TypeError('fetch failed');
        },
      },
    );
    assert.equal(snapNetworkErr.provenance, 'upstream-unavailable');
    assert.equal(snapNetworkErr.rows.length, 0);
    assert.equal(snapNetworkErr.unavailableReason, 'upstream_error');
  });
});
