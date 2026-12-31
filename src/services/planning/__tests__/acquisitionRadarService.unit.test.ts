/**
 * ============================================================
 * FILE: src/services/planning/__tests__/acquisitionRadarService.unit.test.ts
 * PURPOSE:
 *   Unit tests for Acquisition & Disposal Radar ("Paper Bulk vs Energizable Bulk")
 *   public top-3 per suburb cap, authenticated full list, scoring, and disclaimers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAcquisitionRadar,
  getAcquisitionRadarPreview,
  getLiveAcquisitionRadar,
  resetAcquisitionRadarCache,
  scoreRadarItem,
} from '../acquisitionRadarService.ts';

describe('acquisitionRadarService', () => {
  it('caps public preview strictly at 3 signals per suburb and tags all static seeds as demo-seed', () => {
    const publicRes = getAcquisitionRadarPreview({ suburb: 'WOODSTOCK' });
    assert.equal(publicRes.maxPerSuburb, 3);
    assert.equal(publicRes.items.length, 3);
    assert.equal(publicRes.totalMatched, 4);
    assert.equal(publicRes.truncatedForPublic, true);
    assert.equal(publicRes.dataStatus, 'illustrative-preview');

    const allPreview = getAcquisitionRadar({ authenticated: false });
    assert.ok(allPreview.items.length > 0);
    for (const item of allPreview.items) {
      assert.equal(item.provenance, 'demo-seed');
      assert.ok(!item.provenance.includes('DATA-'));
    }
  });

  it('classifies Paper Bulk vs Energizable Bulk transparently from spare MVA', () => {
    const energizable = scoreRadarItem({
      id: 't1',
      suburb: 'TEST',
      label: 'Energizable Node',
      zoningBand: 'MU2',
      gvDeltaPct: 15,
      pipelineCases12m: 20,
      substationSpareMva: 12,
      paperBulkHeadroomRatio: 2.0,
      udzEligible: true,
      disposalActive: false,
      provenance: 'DATA-031/DATA-032',
    });
    assert.equal(energizable.energizableStatus, 'ENERGIZABLE');

    const constrained = scoreRadarItem({
      ...energizable,
      substationSpareMva: 1.5,
    });
    assert.equal(constrained.energizableStatus, 'CONSTRAINED');
    assert.ok(energizable.radarScore > constrained.radarScore);

    const unverified = scoreRadarItem({
      ...energizable,
      substationSpareMva: null,
    });
    assert.equal(unverified.energizableStatus, 'UNVERIFIED');
  });

  it('discloses zero Deeds Office ownership claims in disclaimer', () => {
    const res = getAcquisitionRadarPreview();
    assert.ok(res.disclaimer.includes('No Deeds Office title or ownership data is implied'));
  });

  it('joins live DATA-031, DATA-032, DATA-033, and DATA-041 feeds for authenticated radar', async () => {
    resetAcquisitionRadarCache();
    const res = await getLiveAcquisitionRadar(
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
                      OFFICIAL_SUBURB: 'PAROW',
                      NUM_RES_PROP: 3200,
                      GV2022_VAL: 1_500_000,
                      GV2025_VAL: 1_800_000,
                    },
                  },
                  {
                    attributes: {
                      OFFICIAL_SUBURB: 'FISH HOEK',
                      NUM_RES_PROP: 1900,
                      GV2022_VAL: 2_500_000,
                      GV2025_VAL: 2_750_000,
                    },
                  },
                ],
              }),
              { status: 200 },
            );
          }
          if (href.includes('ODP_SPLIT_11/FeatureServer/1')) {
            return new Response(
              JSON.stringify({
                features: [
                  { attributes: { SUBURB: 'PAROW' } },
                  { attributes: { SUBURB: 'PAROW' } },
                ],
              }),
              { status: 200 },
            );
          }
          if (href.includes('ODP_SPLIT_11/FeatureServer/2')) {
            return new Response(
              JSON.stringify({
                features: [{ attributes: { SUBURB: 'PAROW' } }],
              }),
              { status: 200 },
            );
          }
          if (href.includes('ODP_SPLIT_12/FeatureServer/37')) {
            return new Response(
              JSON.stringify({
                features: [{ attributes: { MAINSUBSTATION: 'PAROW MAIN', Spare: 14.2 } }],
              }),
              { status: 200 },
            );
          }
          if (href.includes('Property_Disposals_')) {
            return new Response(
              JSON.stringify({
                features: [{ attributes: { SUBURB: 'PAROW', ERF_NO: '1234' } }],
              }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 404 });
        },
      },
    );

    assert.equal(res.dataStatus, 'live');
    assert.equal(res.unavailableReason, null);
    assert.equal(res.maxPerSuburb, null);
    assert.equal(res.items.length, 2);
    assert.ok(res.items.every((i) => !i.id.startsWith('rad-')));

    const parow = res.items.find((i) => i.suburb === 'PAROW');
    const fishHoek = res.items.find((i) => i.suburb === 'FISH HOEK');
    assert.ok(parow);
    assert.ok(fishHoek);
    assert.equal(parow.pipelineCases12m, 3);
    assert.equal(parow.substationSpareMva, 14.2);
    assert.equal(parow.energizableStatus, 'ENERGIZABLE');
    assert.equal(parow.disposalActive, true);
    assert.equal(parow.udzEligible, true);
    assert.equal(parow.provenance, 'DATA-031/DATA-032/DATA-033/DATA-041');

    assert.equal(fishHoek.substationSpareMva, null);
    assert.equal(fishHoek.energizableStatus, 'UNVERIFIED');
    assert.equal(fishHoek.disposalActive, false);
    assert.equal(fishHoek.provenance, 'DATA-031/DATA-033');
  });

  it('fails closed on upstream outage and never returns RADAR_SEED_ITEMS', async () => {
    resetAcquisitionRadarCache();
    const res = await getLiveAcquisitionRadar(
      {},
      {
        fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
      },
    );

    assert.equal(res.dataStatus, 'upstream-unavailable');
    assert.equal(res.items.length, 0);
    assert.equal(res.unavailableReason, 'http_503');
  });
});
