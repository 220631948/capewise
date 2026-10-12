import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterAndRankComparables } from '../src/services/valuationService.ts';
import type { ComparableSale } from '../src/types/valuation.ts';

describe('Comparable Sales Spatial Matching & Hedonic Indexation (PBI-011)', () => {
  const subjectCoords: [number, number] = [18.4241, -33.9249];
  const subjectAreaSqm = 600;

  const sampleSales: ComparableSale[] = [
    {
      id: 'sale-1',
      price: 3600000,
      areaSqm: 600,
      date: '2026-06-15',
      distanceMeter: 120,
      zoning: 'SR1',
      coordinates: [18.4250, -33.9255],
    },
    {
      id: 'sale-2',
      price: 3800000,
      areaSqm: 620,
      date: '2025-11-10',
      distanceMeter: 240,
      zoning: 'SR1',
      coordinates: [18.4260, -33.9260],
    },
    {
      id: 'sale-3',
      price: 4200000,
      areaSqm: 650,
      date: '2025-05-05',
      distanceMeter: 480,
      zoning: 'SR1',
      coordinates: [18.4280, -33.9270],
    },
  ];

  it('computes time-adjusted price indexing and assigns Grade A or B confidence scorecard', () => {
    const analysis = filterAndRankComparables(
      subjectCoords,
      subjectAreaSqm,
      'SR1',
      3500000,
      sampleSales,
      { radiusMeters: 500, sameZoningOnly: true, maxRecencyMonths: 24 }
    );

    assert.equal(analysis.filteredCount, 3);
    assert.ok(analysis.medianPricePerSqm !== null);
    assert.ok(analysis.timeAdjustedPricePerSqm !== null);
    // Time adjusted price should be slightly higher than raw median due to 4.5% annual appreciation
    assert.ok(analysis.timeAdjustedPricePerSqm >= analysis.medianPricePerSqm);
    assert.ok(analysis.valuationRange !== undefined);
    assert.ok(analysis.valuationRange.lowZar < analysis.valuationRange.expectedZar);
    assert.ok(analysis.valuationRange.highZar > analysis.valuationRange.expectedZar);
    assert.ok(analysis.confidenceGrade === 'A' || analysis.confidenceGrade === 'B');
  });
});
