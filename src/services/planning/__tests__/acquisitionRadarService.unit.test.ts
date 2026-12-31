/**
 * ============================================================
 * FILE: src/services/planning/__tests__/acquisitionRadarService.unit.test.ts
 * PURPOSE:
 *   Unit tests for Acquisition & Disposal Radar ("Paper Bulk vs Energizable Bulk")
 *   fail-closed upstream-unavailable contract, deterministic scoring helper, and
 *   non-deeds / SARS Section 13quat UDZ disclaimers.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Updated assertions for fail-closed upstream-unavailable response
 *     with zero hardcoded seed rows or synthetic dataset provenance.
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
  scoreRadarItem,
} from '../acquisitionRadarService.ts';

describe('acquisitionRadarService', () => {
  it('fails closed with empty items, zero locked teasers, and upstream-unavailable for public preview and authenticated requests', () => {
    const publicRes = getAcquisitionRadar({ suburb: 'WOODSTOCK', authenticated: false });
    assert.deepEqual(publicRes.items, []);
    assert.equal(publicRes.totalMatched, 0);
    assert.equal(publicRes.truncatedForPublic, false);
    assert.equal(publicRes.lockedCount, 0);
    assert.deepEqual(publicRes.lockedTeasers, []);
    assert.equal(publicRes.maxPerSuburb, 3);
    assert.equal(publicRes.dataStatus, 'upstream-unavailable');
    assert.equal(publicRes.disclaimer, ACQUISITION_RADAR_DISCLAIMER);
    assert.equal(Number.isNaN(Date.parse(publicRes.retrievedAt)), false);

    const authRes = getAcquisitionRadar({ suburb: 'WOODSTOCK', authenticated: true, limit: 50 });
    assert.deepEqual(authRes.items, []);
    assert.equal(authRes.totalMatched, 0);
    assert.equal(authRes.truncatedForPublic, false);
    assert.equal(authRes.lockedCount, 0);
    assert.deepEqual(authRes.lockedTeasers, []);
    assert.equal(authRes.maxPerSuburb, null);
    assert.equal(authRes.dataStatus, 'upstream-unavailable');
    assert.equal(authRes.disclaimer, ACQUISITION_RADAR_DISCLAIMER);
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
      provenance: 'test-fixture',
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

  it('discloses zero Deeds Office ownership claims and correct SARS Section 13quat UDZ naming in disclaimer', () => {
    const res = getAcquisitionRadar({ authenticated: false });
    assert.ok(res.disclaimer.includes('Deeds Office title or ownership data'));
    assert.ok(res.disclaimer.includes('SARS Section 13quat UDZ'));
    assert.equal(res.disclaimer.includes('13quad'), false);
  });
});
