import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  generateStatutoryFeasibility,
  mergeParcelGeometries,
} from '../src/services/siteAssemblyService.ts';
import type { AssembledParcel } from '../src/types/siteAssembly.ts';

describe('Multi-Parcel Site Assembly Feasibility (PBI-009)', () => {
  const mockParcel1: AssembledParcel = {
    id: 'p1',
    erfNumber: '1001',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 2500000,
    geometry: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.46, -33.98],
            [18.47, -33.98],
            [18.47, -33.99],
            [18.46, -33.99],
            [18.46, -33.98],
          ],
        ],
      },
      properties: {},
    },
  };

  const mockParcel2: AssembledParcel = {
    id: 'p2',
    erfNumber: '1002',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'GB1',
    currentValuationZar: 4500000,
    geometry: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.47, -33.98],
            [18.48, -33.98],
            [18.48, -33.99],
            [18.47, -33.99],
            [18.47, -33.98],
          ],
        ],
      },
      properties: {},
    },
  };

  it('calculates weighted blended FAR across parcels with differing zonings', () => {
    const result = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);

    assert.equal(result.zoningCode, 'BLENDED');
    // SR1 (500m² * 1.0 FAR = 500m²) + GB1 (500m² * 1.5 FAR = 750m²) = 1,250m² total GLA
    assert.equal(result.permissibleGlaSqm, 1250);
    // 1250 / 1000 = 1.25 blended FAR
    assert.equal(result.blendedFar, 1.25);
    assert.equal(result.far, 1.25);
    assert.ok(result.permissibleGlaSqm > 0);
    assert.ok(result.monthlyRatesZar > 0);
  });

  it('determines topological contiguity correctly for touching parcels', () => {
    const { mergedGeometry } = mergeParcelGeometries([mockParcel1, mockParcel2]);
    assert.ok(mergedGeometry !== null);

    const blended = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    assert.equal(blended.isContiguous, true);
  });

  it('offline feasibility fallback cites CoCT MPBL Section 42(a) without Item 42(a) or DMS Section 141', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('Gemini API unavailable');
    }) as typeof fetch;

    try {
      const asIs = calculateScenarioBulk(1000, 'SR1');
      const proposed = calculateScenarioBulk(1000, 'GR4');
      const comparison = computeScenarioComparison(asIs, proposed);

      const multiParcelReport = await generateStatutoryFeasibility(
        [mockParcel1, mockParcel2],
        asIs,
        proposed,
        comparison,
      );
      assert.equal(multiParcelReport.isOfflineFallback, true);
      const multiRezoningHurdle = multiParcelReport.statutoryHurdles[0];
      assert.ok(multiRezoningHurdle);
      assert.ok(multiRezoningHurdle.byLawReference.includes('CoCT MPBL Section 42(a)'));
      assert.ok(multiRezoningHurdle.byLawReference.includes('Section 42(f)'));
      assert.equal(multiRezoningHurdle.byLawReference.includes('Item 42(a)'), false);
      assert.equal(multiRezoningHurdle.byLawReference.includes('DMS Section 141'), false);

      const singleParcelReport = await generateStatutoryFeasibility(
        [mockParcel1],
        asIs,
        proposed,
        comparison,
      );
      assert.equal(singleParcelReport.isOfflineFallback, true);
      assert.equal(singleParcelReport.statutoryHurdles[0].byLawReference, 'CoCT MPBL Section 42(a)');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
