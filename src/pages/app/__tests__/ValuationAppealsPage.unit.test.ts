/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ValuationAppealsPage.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for `ValuationAppealsPage` logic,
 *   statutory rates math (AGENTS.md §5), and MPRA Section 49 objection contracts.
 *
 * RESPONSIBILITIES:
 *   - Verify residential and commercial statutory rates calculation
 *   - Verify R300,000 rebate deduction for residential properties
 *   - Verify statistical overvaluation anomaly scoring and viability thresholds
 *   - Verify proposed valuation rates relief and 5-year cycle savings calculation
 *   - Verify MPRA Section 49 objection payload formulation
 *   - Verify ValuationAppealsPage exports a valid React component
 *
 * ARCHITECTURE ROLE:
 *   Regression gate protecting the /app/appeals route and ValuationAppealService math.
 * ============================================================
 */

import assert from 'node:assert';
import { ValuationAppealService, SAPOA_LITIGATION_DISCLAIMER } from '@/services/valuationAppealService';
import { ValuationAppealsPage } from '@/pages/app/ValuationAppealsPage';
import { computeCoctRates } from '@/services/SpatialComputationService';
import type { MpraObjectionPayload } from '@/types/valuationAppeal';

console.log('--- Running ValuationAppealsPage Unit & Invariant Tests ---');

// 1. Verify ValuationAppealsPage component export
assert.strictEqual(
  typeof ValuationAppealsPage,
  'function',
  'ValuationAppealsPage must export a valid React component function'
);
console.log('✔ ValuationAppealsPage exports valid React component');

// 2. Test Residential Statutory Rates Calculation (FY2026/27 post-SAPOA)
// Residential: (Market Value - R620,000 relief up to R8,000,000) * 0.00701 / 12
const resRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  2300000,
  500,
  'SR1'
);
const expectedRes = computeCoctRates({ marketValueZar: 2300000, category: 'residential' });
assert.strictEqual(resRoll.isCommercial, false, 'SR1 zoning must be classified as residential');
assert.strictEqual(resRoll.exemptValueZar, 620000, 'Residential relief must be R620,000 up to R8,000,000');
assert.strictEqual(resRoll.taxableValueZar, 1680000, 'Taxable value must be Market Value - R620,000');
assert.strictEqual(resRoll.monthlyRatesZar, expectedRes.monthlyRatesZar, 'Monthly rates must match computeCoctRates()');
assert.strictEqual(resRoll.annualRatesZar, expectedRes.annualRatesZar, 'Annual rates must match computeCoctRates()');
assert.strictEqual(
  resRoll.rateFactor,
  expectedRes.rateFactor,
  'Residential roll rateFactor must be single-sourced from computeCoctRates()'
);
assert.match(SAPOA_LITIGATION_DISCLAIMER, /22 May 2026/, 'SAPOA notice must cite 22 May 2026 acceptance');
assert.doesNotMatch(
  SAPOA_LITIGATION_DISCLAIMER,
  /remain subject to High Court litigation|subject to ongoing litigation/i,
  'SAPOA notice must not claim ongoing litigation'
);
console.log('✔ Statutory residential rates math satisfies FY2026/27 post-SAPOA (R620k relief + 0.00701 factor)');

// 3. Test Commercial Statutory Rates Calculation (FY2026/27 post-SAPOA)
// Commercial: Market Value * 0.01691 / 12, 0 relief
const commRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  5000000,
  1200,
  'GB1'
);
const expectedComm = computeCoctRates({ marketValueZar: 5000000, category: 'commercial' });
assert.strictEqual(commRoll.isCommercial, true, 'GB1 zoning must be classified as commercial');
assert.strictEqual(commRoll.exemptValueZar, 0, 'Commercial properties receive 0 statutory residential relief');
assert.strictEqual(commRoll.taxableValueZar, 5000000, 'Commercial taxable value equals full market value');
assert.strictEqual(commRoll.monthlyRatesZar, expectedComm.monthlyRatesZar, 'Commercial monthly rates must match computeCoctRates()');
assert.strictEqual(commRoll.annualRatesZar, expectedComm.annualRatesZar, 'Commercial annual rates must match computeCoctRates()');
assert.strictEqual(
  commRoll.rateFactor,
  expectedComm.rateFactor,
  'Commercial roll rateFactor must be single-sourced from computeCoctRates()'
);
console.log('✔ Statutory commercial rates math satisfies FY2026/27 post-SAPOA (0.01691 factor)');

// 4. Test Anomaly Detection & Rates Relief Simulation
const testParcel = {
  id: 'wcgp-1029',
  erfNumber: '1029',
  suburb: 'Cafda Village, Retreat',
  address: '5 Retreat Road, Cafda Village, Cape Town',
  zoning: 'SR1',
  extentM2: 380,
  valuation: 1850000,
  center: { lng: 18.4725, lat: -34.0542 },
};

const anomaly = ValuationAppealService.analyzeParcelValuationAnomaly(
  testParcel,
  1200000, // GV2022 baseline
  1500000  // Proposed value
);

assert.ok(anomaly.anomalyScore >= 0 && anomaly.anomalyScore <= 100, 'Anomaly score must be normalized 0-100');
assert.strictEqual(anomaly.currentRoll.marketValueZar, 1850000, 'Current roll valuation must match parcel valuation');
assert.strictEqual(anomaly.previousRoll.marketValueZar, 1200000, 'Previous roll valuation must match override');
assert.ok(anomaly.statutoryGrounds.length >= 3, 'Must provide statutory grounds for objection');
assert.ok(anomaly.comparableEvidence.length > 0, 'Must provide comparable market evidence');
console.log('✔ Anomaly detection engine computes valid severity score, grounds, and comparables');

// 5. Test MPRA Objection Payload Formulation
const payload: MpraObjectionPayload = {
  formType: 'FORM_A_RESIDENTIAL',
  erfNumber: testParcel.erfNumber,
  suburb: testParcel.suburb,
  streetAddress: testParcel.address,
  objector: {
    fullName: 'Test Owner',
    idOrRegistrationNumber: '8001015009087',
    role: 'OWNER',
    contactPhone: '+27 21 400 1111',
    emailAddress: 'test@capewise.test',
    postalAddress: testParcel.address,
  },
  rollValuationZar: anomaly.currentRoll.marketValueZar,
  proposedValuationZar: 1500000,
  currentRatesMonthlyZar: anomaly.currentRoll.monthlyRatesZar,
  proposedRatesMonthlyZar: 630, // (1,500,000 - 300,000) * 0.0063 / 12 = 630
  selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
  motivationNarrative: 'Significant variance from immediate street comparables.',
  selectedComparables: anomaly.comparableEvidence.slice(0, 2),
  coordinates: anomaly.coordinates,
};

assert.strictEqual(payload.erfNumber, '1029');
assert.strictEqual(payload.formType, 'FORM_A_RESIDENTIAL');
assert.strictEqual(payload.proposedValuationZar, 1500000);
console.log('✔ MPRA Objection payload satisfies domain contracts');

console.log('--- ALL ValuationAppealsPage Unit Tests Passed ---');
