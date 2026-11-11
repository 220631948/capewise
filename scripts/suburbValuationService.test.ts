/**
 * ============================================================
 * FILE: scripts/suburbValuationService.test.ts
 * PURPOSE:
 *   Unit tests for suburbValuationService.enrichSuburbStats.
 *   Verifies aggregation logic, 2+ parcels minimum, DEMO tagging,
 *   and empty results handling.
 *
 * RESPONSIBILITIES:
 *   - Test suburb median calculation from valuationZar
 *   - Test ZAR/m² calculation from valuationZar / extentM2
 *   - Test 2+ parcels minimum enforcement
 *   - Test DEMO provenance tagging
 *   - Test empty/insufficient data handling
 *
 * DEPENDENCIES:
 *   - ../src/services/suburbValuationService
 *   - ../src/source_connectors/cctOpenDataClient (CadastreParcelRecord)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 * ============================================================
 */

import { enrichSuburbStats } from '../src/services/suburbValuationService';
import { CadastreParcelRecord } from '../src/source_connectors/cctOpenDataClient';

function makeParcel(overrides: Partial<any> = {}): any {
  return {
    id: 'test-1',
    objectId: 1,
    erfNumber: '1',
    suburb: 'Test Suburb',
    allotmentArea: 'Test Area',
    municipality: 'City of Cape Town',
    address: '1 Test St',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1',
    zoningScheme: 'DMS 2015',
    valuationZar: 1000000,
    extentM2: 500,
    monthlyRatesZar: 500,
    utilityEstimateZar: 300,
    center: { lng: 18.4, lat: -33.9 },
    coordinates: [],
    ...overrides,
  };
}

describe('enrichSuburbStats', () => {
  it('computes median value and ZAR/m² for suburb with 2+ parcels', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb A', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb A', valuationZar: 2000000, extentM2: 1000 }),
      makeParcel({ suburb: 'Suburb A', valuationZar: 3000000, extentM2: 1500 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(1);
    expect(result[0].suburb).toBe('Suburb A');
    expect(result[0].medianValueZar).toBe(2000000);
    expect(result[0].zarPerSqm).toBe(2000);
    expect(result[0].propertyCount).toBe(3);
    expect(result[0].isEstimated).toBe(true);
  });

  it('skips suburbs with fewer than 2 parcels', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb B', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb C', valuationZar: 2000000, extentM2: 1000 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(0);
  });

  it('handles even number of parcels (median = average of two middle values)', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb D', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb D', valuationZar: 2000000, extentM2: 1000 }),
      makeParcel({ suburb: 'Suburb D', valuationZar: 3000000, extentM2: 1500 }),
      makeParcel({ suburb: 'Suburb D', valuationZar: 4000000, extentM2: 2000 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(1);
    expect(result[0].medianValueZar).toBe(2500000);
    expect(result[0].zarPerSqm).toBe(2000);
    expect(result[0].propertyCount).toBe(4);
  });

  it('guards against zero/null extentM2 in ZAR/m² calculation', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb E', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb E', valuationZar: 2000000, extentM2: 0 }),
      makeParcel({ suburb: 'Suburb E', valuationZar: 3000000, extentM2: null as any }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(1);
    // Only first parcel has valid extentM2, so ZAR/m² = 1M/500 = 2000
    expect(result[0].zarPerSqm).toBe(2000);
  });

  it('filters out parcels with null/zero valuationZar', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb F', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb F', valuationZar: 0, extentM2: 1000 }),
      makeParcel({ suburb: 'Suburb F', valuationZar: null as any, extentM2: 1500 }),
      makeParcel({ suburb: 'Suburb F', valuationZar: 3000000, extentM2: 2000 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(1);
    // median of 1M and 3M = 2M
    expect(result[0].medianValueZar).toBe(2000000);
  });

  it('returns empty array for empty input', () => {
    const result = enrichSuburbStats([]);
    expect(result).toEqual([]);
  });

  it('tags all results with DEMO provenance', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb G', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb G', valuationZar: 2000000, extentM2: 1000 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result[0].dataSource).toBe('DEMO_FIXTURE_CADASTRE');
    expect(result[0].isEstimated).toBe(true);
  });

  it('handles multiple suburbs independently', () => {
    const parcels = [
      makeParcel({ suburb: 'Suburb X', valuationZar: 1000000, extentM2: 500 }),
      makeParcel({ suburb: 'Suburb X', valuationZar: 2000000, extentM2: 1000 }),
      makeParcel({ suburb: 'Suburb Y', valuationZar: 3000000, extentM2: 1500 }),
      makeParcel({ suburb: 'Suburb Y', valuationZar: 4000000, extentM2: 2000 }),
    ];

    const result = enrichSuburbStats(parcels);

    expect(result).toHaveLength(2);
    const x = result.find((r) => r.suburb === 'Suburb X')!;
    const y = result.find((r) => r.suburb === 'Suburb Y')!;
    expect(x.medianValueZar).toBe(1500000);
    expect(y.medianValueZar).toBe(3500000);
  });
});