/**
 * ============================================================
 * FILE: scripts/site-assembly-feasibility.test.ts
 * PURPOSE:
 *   Verify deterministic site assembly bulk calculation and
 *   offline statutory feasibility citations against the canonical
 *   CoCT DMS 2015 Schedule 3 and MPBL citation registry.
 * ============================================================
 */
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

  it('uses canonical area-banded SR1 rules with unbounded coverage', () => {
    const sr1_700 = calculateScenarioBulk(700, 'SR1');
    assert.equal(sr1_700.permissibleGlaSqm, 1500);
    assert.equal(sr1_700.wallplateHeightMeters, 9.0);
    assert.equal(sr1_700.maxHeightMeters, 11.0);
    assert.equal(sr1_700.maxCoveragePercent, null);
    assert.equal(sr1_700.isCoverageUnbounded, true);
    assert.equal(sr1_700.setbacks.street, '3.5m');
    assert.equal(sr1_700.setbacks.side, '3.0m');

    const sr1_2500 = calculateScenarioBulk(2500, 'SR1');
    assert.equal(sr1_2500.permissibleGlaSqm, 1500);
    assert.equal(sr1_2500.setbacks.street, '6.0m');
    assert.equal(sr1_2500.setbacks.side, '6.0m');
  });

  it('offline feasibility fallback cites CoCT MPBL Section 42(a) instead of DMS Section 141', async () => {
    const asIs = calculateScenarioBulk(700, 'SR1');
    const proposed = calculateScenarioBulk(700, 'GR2');
    const comparison = computeScenarioComparison(asIs, proposed);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline test');
    }) as typeof fetch;

    try {
      const report = await generateStatutoryFeasibility([mockParcel1], asIs, proposed, comparison);
      assert.equal(report.isOfflineFallback, true);
      assert.equal(report.statutoryHurdles[0]?.byLawReference, 'CoCT MPBL Section 42(a)');
      assert.ok(!report.statutoryHurdles[0]?.byLawReference.includes('DMS Section 141'));
      assert.ok(report.statutoryHurdles[1]?.byLawReference.includes('SPLUMA Section 49'));
      assert.ok(report.statutoryHurdles[1]?.byLawReference.includes('MPBL Section 66'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
