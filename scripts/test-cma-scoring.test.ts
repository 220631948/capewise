/**
 * ============================================================
 * FILE: scripts/test-cma-scoring.test.ts
 * PURPOSE:
 *   Deterministic regression test runner for Comparative Market Analysis (CMA)
 *   Studio scoring, radius filtering, date window slicing, nominal transfer outlier
 *   rejection (< R50k), Tukey's 1.5x IQR price/m² outlier trimming, and sample confidence tiers.
 *
 * RESPONSIBILITIES:
 *   - Verify spatial radius filtering (0.5km, 1km, 2km, 5km)
 *   - Verify recency window slicing (6, 12, 24 months)
 *   - Verify strict zoning match vs relaxed cross-zoning comps
 *   - Verify nominal transfer outlier rejection (< R50,000)
 *   - Verify Tukey's 1.5x IQR price/m² outlier trimming for samples >= 5
 *   - Verify sample confidence tiers ('high' >=5, 'moderate' 3-4, 'advisory' <3)
 *   - Verify valuation variance % formula vs subject price/m²
 *   - Guard against zero-division on 0 area or valuation inputs
 *
 * ARCHITECTURE ROLE:
 *   Quality gate verifying Decision D15 & D16 invariants in SpatialComputationService.
 *
 * KEY ELEMENTS:
 *   - runAllCmaTests(): Comprehensive test suite with pass/fail reporting and non-zero exit
 *
 * DEPENDENCIES:
 *   - ../src/services/SpatialComputationService
 *   - ../src/types/spatial
 *
 * DATA FLOW:
 *   Input: Synthetic candidate sale records with known distances, dates, valuations, and prices/m²
 *   Output: Console test report with detailed assertion metrics and process exit code
 *
 * CHANGE NOTES:
 *   - 2026-09-29: Initial implementation for CapeWise 2.12.2 P1-B delivery tier (Decisions D15, D16).
 *
 * AI AGENT NOTES:
 *   - Follows AGENTS.md §10 header conventions and zero direct commit invariants
 * ============================================================
 */

import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';
import { CmaCandidate } from '../src/types/spatial.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${testName}${detail ? ` - ${detail}` : ''}`);
    failed++;
  }
}

async function runAllCmaTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE 2.12.2 — CMA SCORING & OUTLIER TEST SUITE');
  console.log('======================================================\n');

  const baseSubject = {
    areaSqm: 500,
    valuationZar: 2000000 // R4,000 / m²
  };

  // Group 1: Radius & Distance Filtering
  console.log('[1] Radius Filtering Invariants');
  const distanceCandidates: CmaCandidate[] = [
    { id: 'c-300m', distanceKm: 0.3, zoning: 'SR1', zoningMatch: true, monthsAgo: 4, areaSqm: 480, valuation: 1900000, pricePerM2: 3958, score: 95 },
    { id: 'c-800m', distanceKm: 0.8, zoning: 'SR1', zoningMatch: true, monthsAgo: 4, areaSqm: 510, valuation: 2050000, pricePerM2: 4020, score: 90 },
    { id: 'c-1500m', distanceKm: 1.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 4, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 80 },
    { id: 'c-3500m', distanceKm: 3.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 4, areaSqm: 520, valuation: 2100000, pricePerM2: 4038, score: 70 },
  ];

  const r500m = SpatialComputationService.filterComparableSales(distanceCandidates, { radiusKm: 0.5 }, baseSubject);
  assert(r500m.filtered.length === 1 && r500m.filtered[0].id === 'c-300m', 'Radius 0.5km isolates only comps within 500m');

  const r1km = SpatialComputationService.filterComparableSales(distanceCandidates, { radiusKm: 1.0 }, baseSubject);
  assert(r1km.filtered.length === 2, 'Radius 1.0km returns comps within 1km (300m + 800m)');

  const r2km = SpatialComputationService.filterComparableSales(distanceCandidates, { radiusKm: 2.0 }, baseSubject);
  assert(r2km.filtered.length === 3, 'Radius 2.0km returns comps within 2km');

  const r5km = SpatialComputationService.filterComparableSales(distanceCandidates, { radiusKm: 5.0 }, baseSubject);
  assert(r5km.filtered.length === 4, 'Radius 5.0km includes all comps up to 5km');

  // Group 2: Sale Recency Window Slicing
  console.log('\n[2] Sale Recency Window Slicing');
  const recencyCandidates: CmaCandidate[] = [
    { id: 'c-3mo', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 90 },
    { id: 'c-9mo', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 9, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 85 },
    { id: 'c-18mo', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 18, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 75 },
    { id: 'c-30mo', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 30, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 60 },
  ];

  const w6mo = SpatialComputationService.filterComparableSales(recencyCandidates, { maxMonths: 6 }, baseSubject);
  assert(w6mo.filtered.length === 1 && w6mo.filtered[0].id === 'c-3mo', '6 month window includes only 3mo sale');

  const w12mo = SpatialComputationService.filterComparableSales(recencyCandidates, { maxMonths: 12 }, baseSubject);
  assert(w12mo.filtered.length === 2, '12 month window includes 3mo and 9mo sales');

  const w24mo = SpatialComputationService.filterComparableSales(recencyCandidates, { maxMonths: 24 }, baseSubject);
  assert(w24mo.filtered.length === 3, '24 month window includes sales up to 18mo, excludes 30mo');

  // Group 3: Strict Zoning Match Invariants
  console.log('\n[3] Strict Zoning Match Invariants');
  const zoningCandidates: CmaCandidate[] = [
    { id: 'c-sr1', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 4, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 90 },
    { id: 'c-gb1', distanceKm: 0.5, zoning: 'GB1', zoningMatch: false, monthsAgo: 4, areaSqm: 500, valuation: 2200000, pricePerM2: 4400, score: 65 },
  ];

  const strictZoningRes = SpatialComputationService.filterComparableSales(zoningCandidates, { strictZoning: true }, baseSubject);
  assert(strictZoningRes.filtered.length === 1 && strictZoningRes.filtered[0].id === 'c-sr1', 'Strict zoning matches only same zoning (zoningMatch=true)');

  const relaxedZoningRes = SpatialComputationService.filterComparableSales(zoningCandidates, { strictZoning: false }, baseSubject);
  assert(relaxedZoningRes.filtered.length === 2, 'Relaxed zoning includes both SR1 and GB1 comps');

  // Group 4: Nominal Transfer Outlier Clamping (< R50k)
  console.log('\n[4] Nominal Transfer Outlier Clamping (< R50k)');
  const nominalCandidates: CmaCandidate[] = [
    { id: 'c-nominal-1', distanceKm: 0.4, zoning: 'SR1', zoningMatch: true, monthsAgo: 2, areaSqm: 500, valuation: 100, pricePerM2: 0.2, score: 90 },
    { id: 'c-nominal-10k', distanceKm: 0.4, zoning: 'SR1', zoningMatch: true, monthsAgo: 2, areaSqm: 500, valuation: 10000, pricePerM2: 20, score: 90 },
    { id: 'c-valid-market', distanceKm: 0.4, zoning: 'SR1', zoningMatch: true, monthsAgo: 2, areaSqm: 500, valuation: 2100000, pricePerM2: 4200, score: 90 },
  ];

  const nominalRes = SpatialComputationService.filterComparableSales(nominalCandidates, {}, baseSubject);
  assert(nominalRes.filtered.length === 1 && nominalRes.filtered[0].id === 'c-valid-market', 'Excludes nominal transfers (< R50k)');
  assert(nominalRes.outliersExcludedCount === 2, 'outliersExcludedCount accurately records 2 nominal transfers removed');

  // Group 5: Tukey\'s 1.5x IQR Outlier Trimming (for n >= 5)
  console.log('\n[5] Tukey\'s 1.5x IQR Price/m² Trimming');
  const iqrCandidates: CmaCandidate[] = [
    { id: 'c-iqr-1', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 1900000, pricePerM2: 3800, score: 85 },
    { id: 'c-iqr-2', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 1950000, pricePerM2: 3900, score: 86 },
    { id: 'c-iqr-3', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 2000000, pricePerM2: 4000, score: 87 },
    { id: 'c-iqr-4', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 2050000, pricePerM2: 4100, score: 88 },
    { id: 'c-iqr-5', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 2100000, pricePerM2: 4200, score: 89 },
    // Extreme high outlier: R12,000 / m²
    { id: 'c-iqr-high-outlier', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 6000000, pricePerM2: 12000, score: 50 },
    // Extreme low outlier: R1,000 / m²
    { id: 'c-iqr-low-outlier', distanceKm: 0.5, zoning: 'SR1', zoningMatch: true, monthsAgo: 3, areaSqm: 500, valuation: 500000, pricePerM2: 1000, score: 50 },
  ];

  const iqrRes = SpatialComputationService.filterComparableSales(iqrCandidates, {}, baseSubject);
  assert(iqrRes.iqrTrimmedCount === 2, `Tukey IQR trims exactly 2 extreme price/m² outliers (got ${iqrRes.iqrTrimmedCount})`);
  assert(iqrRes.filtered.length === 5, 'Clean core distribution of 5 comps remains');
  assert(!iqrRes.filtered.some(c => c.id === 'c-iqr-high-outlier' || c.id === 'c-iqr-low-outlier'), 'Outliers c-iqr-high-outlier and c-iqr-low-outlier were excluded');

  // Group 6: Sample Size Confidence Tiers
  console.log('\n[6] Sample Size Confidence Tiers');
  const singleComp = [iqrCandidates[0]];
  const resAdvisory = SpatialComputationService.filterComparableSales(singleComp, {}, baseSubject);
  assert(resAdvisory.confidenceTier === 'advisory', '< 3 comps yields "advisory" confidence');

  const threeComps = [iqrCandidates[0], iqrCandidates[1], iqrCandidates[2]];
  const resModerate = SpatialComputationService.filterComparableSales(threeComps, {}, baseSubject);
  assert(resModerate.confidenceTier === 'moderate', '3 comps yields "moderate" confidence');

  const fiveComps = [iqrCandidates[0], iqrCandidates[1], iqrCandidates[2], iqrCandidates[3], iqrCandidates[4]];
  const resHigh = SpatialComputationService.filterComparableSales(fiveComps, {}, baseSubject);
  assert(resHigh.confidenceTier === 'high', '>= 5 comps yields "high" confidence');

  // Group 7: Valuation Variance % Math
  console.log('\n[7] Valuation Variance % Math');
  // Subject = R4,000/m²; 5 comps average = (3800 + 3900 + 4000 + 4100 + 4200) / 5 = 4000/m²
  assert(resHigh.subjectPricePerM2 === 4000, 'Subject price/m² = R4,000/m²');
  assert(resHigh.avgPricePerM2 === 4000, 'Comps average price/m² = R4,000/m²');
  assert(resHigh.valuationVariancePercent === 0, 'Variance is 0% when subject equals comps avg');

  // Subject = R2,000/m² (R1,000,000 valuation / 500m²)
  const underValuedSubject = { areaSqm: 500, valuationZar: 1000000 };
  const resVariance = SpatialComputationService.filterComparableSales(fiveComps, {}, underValuedSubject);
  // (4000 - 2000) / 2000 * 100 = +100%
  assert(resVariance.valuationVariancePercent === 100, `Variance computes +100% when comps are double subject (got ${resVariance.valuationVariancePercent}%)`);

  // Group 8: Edge Cases and Zero Guards
  console.log('\n[8] Edge Cases & Zero Guards');
  const emptyRes = SpatialComputationService.filterComparableSales([], {}, baseSubject);
  assert(emptyRes.filtered.length === 0, 'Empty candidate list returns empty array');
  assert(emptyRes.avgPricePerM2 === 0, 'Empty candidate list returns 0 avg price/m²');
  assert(emptyRes.confidenceTier === 'advisory', 'Empty candidate list returns advisory confidence');

  const zeroSubject = { areaSqm: 0, valuationZar: 0 };
  const zeroRes = SpatialComputationService.filterComparableSales(threeComps, {}, zeroSubject);
  assert(zeroRes.valuationVariancePercent === 0, 'Zero area/valuation subject does not divide by zero');

  console.log('\n------------------------------------------------------');
  console.log(`TOTAL: ${passed + failed} assertions | PASSED: ${passed} | FAILED: ${failed}`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllCmaTests().catch(err => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
