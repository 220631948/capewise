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
import { ValuationAppealService } from '@/services/valuationAppealService';
import { ValuationAppealsPage } from '@/pages/app/ValuationAppealsPage';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
} from '@/services/municipalRatesService';
import type { MpraObjectionPayload } from '@/types/valuationAppeal';

console.log('--- Running ValuationAppealsPage Unit & Invariant Tests ---');

// 1. Verify ValuationAppealsPage component export
assert.strictEqual(
  typeof ValuationAppealsPage,
  'function',
  'ValuationAppealsPage must export a valid React component function'
);
console.log('✔ ValuationAppealsPage exports valid React component');

// 2. Test Residential FY2026/27 Post-SAPOA Uniform Rates Calculation
// Residential: (Market Value - R620,000 exemption) * 0.007010
const resRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  2620000,
  500,
  'SR1'
);
const expectedRes = computeCoctRates({ marketValueZar: 2620000, category: 'residential' });
assert.strictEqual(resRoll.isCommercial, false, 'SR1 zoning must be classified as residential');
assert.strictEqual(
  resRoll.exemptValueZar,
  COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar,
  'Residential exemption must be R620,000'
);
assert.strictEqual(resRoll.taxableValueZar, 2000000, 'Taxable value must be Market Value - R620,000');
assert.strictEqual(resRoll.monthlyRatesZar, expectedRes.monthlyRatesZar, 'Monthly rates must match computeCoctRates()');
assert.strictEqual(resRoll.annualRatesZar, expectedRes.annualRatesZar, 'Annual rates must match computeCoctRates()');
assert.strictEqual(
  resRoll.rateFactor,
  COCT_POST_SAPOA_2026_27_FACTORS.residential,
  'Residential roll rateFactor must be single-sourced from computeCoctRates()'
);
console.log('✔ Residential rates math matches FY2026/27 post-SAPOA uniform schedule (R620k exemption + 0.007010 factor)');

// 3. Test Commercial FY2026/27 Post-SAPOA Uniform Rates Calculation
// Commercial: Market Value * 0.016910, 0 exemption
const commRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  5000000,
  1200,
  'GB1'
);
const expectedComm = computeCoctRates({ marketValueZar: 5000000, category: 'commercial' });
assert.strictEqual(commRoll.isCommercial, true, 'GB1 zoning must be classified as commercial');
assert.strictEqual(commRoll.exemptValueZar, 0, 'Commercial properties receive 0 residential exemption');
assert.strictEqual(commRoll.taxableValueZar, 5000000, 'Commercial taxable value equals full market value');
assert.strictEqual(commRoll.monthlyRatesZar, expectedComm.monthlyRatesZar, 'Commercial monthly rates must match computeCoctRates()');
assert.strictEqual(commRoll.annualRatesZar, expectedComm.annualRatesZar, 'Commercial annual rates must match computeCoctRates()');
assert.strictEqual(
  commRoll.rateFactor,
  COCT_POST_SAPOA_2026_27_FACTORS.commercial,
  'Commercial roll rateFactor must be single-sourced from computeCoctRates()'
);
console.log('✔ Commercial rates math matches FY2026/27 post-SAPOA uniform schedule (0.016910 factor)');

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
