/**
 * ============================================================
 * FILE: src/services/__tests__/valuationComparablesService.test.ts
 * PURPOSE:
 *   Unit tests for verified comparable sales CSV import (Deeds Office,
 *   Lightstone, standard exports), fail-closed row validation, date-adjusted
 *   R/m² peer metrics relative to GV2025 (2025-07-01), and max-12 selection.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GV2025_VALUATION_DATE,
  MAX_SELECTED_COMPARABLES,
  buildManualComparable,
  computeComparablePeerMetrics,
  computeDateAdjustedComparable,
  deriveAnnualizedSuburbTrendPct,
  parseComparableSalesCsv,
} from '../valuationComparablesService.ts';

describe('valuationComparablesService', () => {
  it('parses Deeds Office and Lightstone CSV headers with mandatory source provenance', () => {
    const csv = [
      'Erf Number,Street Address,Suburb,Registration Date,Purchase Price,Extent (m2),Distance (m),Title Deed',
      '1045,"12 Oak Avenue",Claremont,2025-01-15,"R 4,200,000",700,320,"T12345/2025"',
      '1048,"18 Pine Road",Claremont,15/03/2025,"R 3,950,000",680,480,"Lightstone Ref LS-9981"',
    ].join('\n');

    const result = parseComparableSalesCsv(csv, {
      defaultSuburb: 'Claremont',
      subjectValuationZar: 5200000,
      subjectExtentM2: 720,
      annualTrendPct: 6,
    });

    assert.equal(result.rejected.length, 0);
    assert.equal(result.valid.length, 2);
    assert.equal(result.valid[0].erfNumber, '1045');
    assert.equal(result.valid[0].salePriceZar, 4200000);
    assert.equal(result.valid[0].extentM2, 700);
    assert.equal(result.valid[0].sourceReference, 'T12345/2025');
    assert.equal(result.valid[1].saleDate, '2025-03-15');
    assert.ok((result.valid[0].adjustedRatePerM2Zar ?? 0) > result.valid[0].ratePerM2Zar);
  });

  it('rejects rows missing source reference, invalid dates, non-positive values, or Null Island coordinates', () => {
    const csv = [
      'erf_number,address,suburb,sale_date,sale_price_zar,extent_m2,distance_m,source_reference,lng,lat',
      '201,"1 Bad Source Rd",Retreat,2025-02-01,1500000,450,200,"",18.47,-34.05',
      '202,"2 Zero Extent Rd",Retreat,2025-02-01,1500000,0,200,"T99/2025",18.47,-34.05',
      '203,"3 Null Island Rd",Retreat,2025-02-01,1500000,450,200,"T100/2025",0,0',
      '204,"4 Valid Rd",Retreat,2025-04-01,1480000,460,250,"T101/2025",18.47,-34.05',
    ].join('\n');

    const result = parseComparableSalesCsv(csv, {
      defaultSuburb: 'Retreat',
      subjectValuationZar: 1850000,
      subjectExtentM2: 460,
      annualTrendPct: 5,
    });

    assert.equal(result.valid.length, 1);
    assert.equal(result.valid[0].erfNumber, '204');
    assert.equal(result.rejected.length, 3);
    assert.ok(result.rejected.some((r) => /source reference/i.test(r.reason)));
    assert.ok(result.rejected.some((r) => /extent/i.test(r.reason)));
    assert.ok(result.rejected.some((r) => /null island/i.test(r.reason)));
  });

  it('computes date-adjusted R/m² relative to GV2025 (2025-07-01) and peer median implied value', () => {
    const built = buildManualComparable(
      {
        erfNumber: '301',
        address: '10 Main Rd',
        suburb: 'Claremont',
        saleDate: '2024-07-01', // exactly 1 year before 2025-07-01
        salePriceZar: 4000000,
        extentM2: 800, // 5000 R/m² raw
        distanceMeters: 250,
        sourceReference: 'Deeds T1001/2024',
      },
      { subjectValuationZar: 5600000, subjectExtentM2: 800, annualTrendPct: 10 }
    );
    assert.equal(built.error, null);
    assert.ok(built.comparable);

    const adjusted = computeDateAdjustedComparable(
      built.comparable,
      5600000,
      800,
      10,
      GV2025_VALUATION_DATE
    );
    assert.equal(adjusted.ratePerM2Zar, 5000);
    // 1 year at +10% annual trend => ~5500 R/m²
    assert.ok(
      Math.abs((adjusted.adjustedRatePerM2Zar ?? 0) - 5500) <= 25,
      `Expected ~5500 R/m², got ${adjusted.adjustedRatePerM2Zar}`
    );

    const metrics = computeComparablePeerMetrics([adjusted], 5600000, 800, 10, GV2025_VALUATION_DATE);
    assert.equal(metrics.selectedCount, 1);
    assert.equal(metrics.medianRawRatePerM2Zar, 5000);
    assert.ok(metrics.impliedSubjectValueZar !== null && metrics.impliedSubjectValueZar > 4300000);
  });

  it('caps auto-selected CSV imports at MAX_SELECTED_COMPARABLES (12)', () => {
    const rows = ['erf_number,address,suburb,sale_date,sale_price_zar,extent_m2,distance_m,source_reference'];
    for (let i = 1; i <= 15; i++) {
      rows.push(`${500 + i},"${i} Test St",Claremont,2025-03-01,${3500000 + i * 50000},600,${100 + i * 20},"T${i}/2025"`);
    }
    const result = parseComparableSalesCsv(rows.join('\n'), {
      defaultSuburb: 'Claremont',
      subjectValuationZar: 4800000,
      subjectExtentM2: 600,
      annualTrendPct: deriveAnnualizedSuburbTrendPct(18),
    });

    assert.equal(result.valid.length, 15);
    assert.equal(result.valid.filter((c) => c.selected).length, MAX_SELECTED_COMPARABLES);
  });
});
