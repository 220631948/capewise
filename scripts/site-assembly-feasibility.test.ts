import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBlendedAsIsBulk,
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
});
