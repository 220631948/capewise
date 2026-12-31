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
  scoreRadarItem,
} from '../acquisitionRadarService.ts';

describe('acquisitionRadarService', () => {
  it('caps public preview strictly at 3 signals per suburb', () => {
    const publicRes = getAcquisitionRadar({ suburb: 'WOODSTOCK', authenticated: false });
    assert.equal(publicRes.maxPerSuburb, 3);
    assert.equal(publicRes.items.length, 3);
    assert.equal(publicRes.totalMatched, 4);
    assert.equal(publicRes.truncatedForPublic, true);

    const authRes = getAcquisitionRadar({ suburb: 'WOODSTOCK', authenticated: true });
    assert.equal(authRes.maxPerSuburb, null);
    assert.equal(authRes.items.length, 4);
    assert.equal(authRes.truncatedForPublic, false);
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
      provenance: 'DATA-031/032',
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
    const res = getAcquisitionRadar({ authenticated: false });
    assert.ok(res.disclaimer.includes('No Deeds Office title or ownership data is implied'));
  });
});
