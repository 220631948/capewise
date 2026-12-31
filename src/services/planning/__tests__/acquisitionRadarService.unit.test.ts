/**
 * ============================================================
 * FILE: src/services/planning/__tests__/acquisitionRadarService.unit.test.ts
 * PURPOSE:
 *   Unit tests for live cross-layer Acquisition & Disposal Radar service:
 *   - Live join across CoCT valuation roll, municipal disposals, building plan
 *     pipeline counts, and indicative SARS Section 13quat UDZ boundaries
 *   - Public top-3-per-suburb cap vs authenticated full ranked set
 *   - Explicit dataStatus ('live' | 'partial' | 'upstream-unavailable') and
 *     per-source provenance
 *   - Substation spare MVA kept null and energizableStatus 'UNVERIFIED' when absent
 *   - Preservation of n >= 200 floor, n < 5 suppression, and industrial quarantine
 *   - Zero hardcoded RADAR_SEED_ITEMS, synthetic DATA-031/032/033/041 provenance,
 *     misspelled 13quad typos, or Deeds Office ownership claims
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACQUISITION_RADAR_DISCLAIMER,
  applyPublicPreviewCap,
  getAcquisitionRadar,
  resetAcquisitionRadarCache,
  scoreRadarItem,
} from '../acquisitionRadarService.ts';
import { resetSuburbStressCache } from '../../suburbStressService.ts';

function createMockCoctFetch(options: {
  valuationFail?: boolean;
  disposalsFail?: boolean;
  pipelineFail?: boolean;
} = {}): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.includes('arcgis.com/sharing/rest/content/items')) {
      return new Response('{}', { status: 404 });
    }

    if (url.includes('Valuations_Suburbs_for_2022_and_2025')) {
      if (options.valuationFail) {
        return new Response('Service Unavailable', { status: 503 });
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
            {
              attributes: {
                OFFICIAL_SUBURB: 'BELLVILLE',
                NUM_RES_PROP: 5200,
                GV2022_VAL: 1_800_000,
                GV2025_VAL: 2_070_000,
              },
            },
            {
              attributes: {
                OFFICIAL_SUBURB: 'CLAREMONT',
                NUM_RES_PROP: 3800,
                GV2022_VAL: 4_000_000,
                GV2025_VAL: 4_480_000,
              },
            },
            // Below n >= 200 floor — must be excluded
            {
              attributes: {
                OFFICIAL_SUBURB: 'SMALL POCKET',
                NUM_RES_PROP: 120,
                GV2022_VAL: 1_000_000,
                GV2025_VAL: 1_200_000,
              },
            },
            // Suppressed n < 5 — must be excluded
            {
              attributes: {
                OFFICIAL_SUBURB: 'TINY POCKET',
                NUM_RES_PROP: 3,
                GV2022_VAL: 900_000,
                GV2025_VAL: 1_100_000,
              },
            },
            // Industrial quarantined — must be excluded
            {
              attributes: {
                OFFICIAL_SUBURB: 'EPPING INDUSTRIAL',
                NUM_RES_PROP: 610,
                GV2022_VAL: 8_400_000,
                GV2025_VAL: 9_650_000,
              },
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.includes('Property_Disposals_Jan_2025_to_June_2026')) {
      if (options.disposalsFail) {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'Disposals layer error' } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            { attributes: { OBJECTID: 101, SUBURB: 'Woodstock', ERF_NO: '1001', DISPOSAL_METHOD: 'Auction', ZONING: 'MU2' } },
            { attributes: { OBJECTID: 102, SUBURB: 'Woodstock', ERF_NO: '1002', DISPOSAL_METHOD: 'Tender', ZONING: 'GB3' } },
            { attributes: { OBJECTID: 103, SUBURB: 'Woodstock', ERF_NO: '1003', DISPOSAL_METHOD: 'Auction', ZONING: 'MU1' } },
            { attributes: { OBJECTID: 104, SUBURB: 'Woodstock', ERF_NO: '1004', DISPOSAL_METHOD: 'Lease', ZONING: 'GR4' } },
            { attributes: { OBJECTID: 201, SUBURB: 'Bellville', ERF_NO: '2001', DISPOSAL_METHOD: 'Tender', ZONING: 'GB5' } },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.includes('Building_Plan_Approvals_2014_to_2025')) {
      if (options.pipelineFail) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return new Response(
        JSON.stringify({
          features: [
            { attributes: { OFFICIAL_SUBURB: 'WOODSTOCK' } },
            { attributes: { OFFICIAL_SUBURB: 'WOODSTOCK' } },
            { attributes: { OFFICIAL_SUBURB: 'WOODSTOCK' } },
            { attributes: { OFFICIAL_SUBURB: 'BELLVILLE' } },
            { attributes: { OFFICIAL_SUBURB: 'CLAREMONT' } },
          ],
        }),
        { status: 200 },
      );
    }

    return new Response('{}', { status: 404 });
  };
}

describe('acquisitionRadarService (live cross-layer join)', () => {
  it('joins live CoCT datasets, caps public preview at top 3 per suburb with locked teasers, and serves full set to authenticated callers', async () => {
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
    const fetchImpl = createMockCoctFetch();

    const publicRes = await getAcquisitionRadar(
      { suburb: 'WOODSTOCK', authenticated: false },
      { fetchImpl },
    );
    assert.equal(publicRes.dataStatus, 'live');
    assert.equal(publicRes.lockedCount, 1);
    assert.equal(publicRes.lockedTeasers.length, 1);
    assert.equal(publicRes.lockedTeasers[0]?.suburb, 'WOODSTOCK');
    assert.equal(publicRes.maxPerSuburb, 3);
    assert.equal(publicRes.items.length, 3);
    assert.equal(publicRes.totalMatched, 4);
    assert.equal(publicRes.truncatedForPublic, true);
    assert.equal(publicRes.sources.valuationRoll.status, 'live');
    assert.equal(publicRes.sources.municipalDisposals.status, 'live');
    assert.equal(publicRes.sources.developmentPipeline.status, 'live');
    assert.equal(publicRes.sources.substationCapacity.status, 'unverified');

    for (const item of publicRes.items) {
      assert.equal(item.substationSpareMva, null);
      assert.equal(item.energizableStatus, 'UNVERIFIED');
      assert.equal(item.udzEligible, true);
      assert.equal(item.disposalActive, true);
      assert.equal(item.pipelineCases12m, 3);
    }

    const authRes = await getAcquisitionRadar(
      { suburb: 'WOODSTOCK', authenticated: true },
      { fetchImpl },
    );
    assert.equal(authRes.dataStatus, 'live');
    assert.equal(authRes.lockedCount, 0);
    assert.deepEqual(authRes.lockedTeasers, []);
    assert.equal(authRes.maxPerSuburb, null);
    assert.equal(authRes.items.length, 4);
    assert.equal(authRes.truncatedForPublic, false);
    assert.equal(authRes.disclaimer, ACQUISITION_RADAR_DISCLAIMER);
    assert.equal(Number.isNaN(Date.parse(authRes.retrievedAt)), false);
  });

  it('caps public preview strictly at 3 signals per suburb via applyPublicPreviewCap and returns sanitized lockedTeasers', () => {
    const makeItem = (id: string, suburb: string, zoningBand: string) =>
      scoreRadarItem({
        id,
        suburb,
        label: `${suburb} Precinct ${id}`,
        zoningBand,
        gvDeltaPct: 16,
        pipelineCases12m: 24,
        substationSpareMva: 10,
        paperBulkHeadroomRatio: 2.1,
        udzEligible: true,
        disposalActive: true,
        provenance: 'test-fixture',
      });

    const fourInWoodstock = [
      makeItem('w1', 'WOODSTOCK', 'MU2'),
      makeItem('w2', 'WOODSTOCK', 'MU3'),
      makeItem('w3', 'WOODSTOCK', 'GB5'),
      makeItem('w4', 'WOODSTOCK', 'GR4'),
    ];

    const capped = applyPublicPreviewCap(fourInWoodstock, 3);
    assert.equal(capped.items.length, 3);
    assert.equal(capped.truncatedForPublic, true);
    assert.equal(capped.lockedCount, 1);
    assert.deepEqual(capped.lockedTeasers, [{ suburb: 'WOODSTOCK', zoningBand: 'GR4' }]);

    for (const teaser of capped.lockedTeasers) {
      assert.deepEqual(Object.keys(teaser).sort(), ['suburb', 'zoningBand']);
      const raw = teaser as unknown as Record<string, unknown>;
      assert.equal(raw.label, undefined);
      assert.equal(raw.radarScore, undefined);
      assert.equal(raw.pipelineCases12m, undefined);
      assert.equal(raw.substationSpareMva, undefined);
      assert.equal(raw.disposalActive, undefined);
      assert.equal(raw.gvDeltaPct, undefined);
    }

    const singleInClaremont = applyPublicPreviewCap([makeItem('c1', 'CLAREMONT', 'GB5')], 3);
    assert.equal(singleInClaremont.items.length, 1);
    assert.equal(singleInClaremont.truncatedForPublic, false);
    assert.equal(singleInClaremont.lockedCount, 0);
    assert.deepEqual(singleInClaremont.lockedTeasers, []);
  });

  it('contains zero hardcoded seed rows, synthetic DATA-031/032/033/041 provenance, or 13quad typos', () => {
    const serviceSource = fs.readFileSync(
      path.join(process.cwd(), 'src/services/planning/acquisitionRadarService.ts'),
      'utf8',
    );
    assert.equal(serviceSource.includes('RADAR_SEED_ITEMS'), false);
    assert.equal(/DATA-03[123]|DATA-041/.test(serviceSource), false);
    assert.equal(serviceSource.includes('13quad'), false);
    assert.equal(serviceSource.includes('13quat'), true);
  });

  it('preserves n >= 200 floor, n < 5 suppression, and industrial quarantine from suburbStressService', async () => {
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
    const fetchImpl = createMockCoctFetch();

    const res = await getAcquisitionRadar({ authenticated: true }, { fetchImpl });
    const suburbs = new Set(res.items.map((i) => i.suburb));
    assert.ok(suburbs.has('WOODSTOCK'));
    assert.ok(suburbs.has('BELLVILLE'));
    assert.ok(suburbs.has('CLAREMONT'));
    assert.equal(suburbs.has('SMALL POCKET'), false);
    assert.equal(suburbs.has('TINY POCKET'), false);
    assert.equal(suburbs.has('EPPING INDUSTRIAL'), false);
  });

  it('returns partial status with explicit provenance and no invented figures when an enrichment layer fails', async () => {
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
    const fetchImpl = createMockCoctFetch({ pipelineFail: true, disposalsFail: true });

    const res = await getAcquisitionRadar({ authenticated: true }, { fetchImpl });
    assert.equal(res.dataStatus, 'partial');
    assert.equal(res.sources.valuationRoll.status, 'live');
    assert.equal(res.sources.municipalDisposals.status, 'unavailable');
    assert.equal(res.sources.developmentPipeline.status, 'unavailable');
    assert.equal(res.items.length, 3);
    for (const item of res.items) {
      assert.equal(item.pipelineCases12m, null);
      assert.equal(item.disposalActive, false);
      assert.equal(item.substationSpareMva, null);
      assert.equal(item.energizableStatus, 'UNVERIFIED');
    }
  });

  it('fails closed with upstream-unavailable and empty items when valuation roll is down', async () => {
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
    const fetchImpl = createMockCoctFetch({ valuationFail: true });

    const res = await getAcquisitionRadar({ authenticated: true }, { fetchImpl });
    assert.equal(res.dataStatus, 'upstream-unavailable');
    assert.equal(res.items.length, 0);
    assert.equal(res.totalMatched, 0);
    assert.equal(res.lockedCount, 0);
    assert.deepEqual(res.lockedTeasers, []);
    assert.equal(res.sources.valuationRoll.status, 'unavailable');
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
      provenance: 'CoCT GV2022-GV2025',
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

  it('discloses zero Deeds Office ownership claims and correct SARS Section 13quat UDZ naming in disclaimer', async () => {
    const res = await getAcquisitionRadar(
      { authenticated: false },
      { fetchImpl: createMockCoctFetch() },
    );
    assert.ok(res.disclaimer.includes('No Deeds Office title or ownership data is implied'));
    assert.ok(res.disclaimer.includes('SARS Section 13quat UDZ'));
    assert.equal(res.disclaimer.includes('13quad'), false);
  });
});
