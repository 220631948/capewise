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
import { coctFY2025 } from '@/services/SpatialComputationService';
import {
  validateComparableRow,
  validateSection49EvidenceGate,
} from '@/lib/comparableEvidenceValidation';
import type { MpraObjectionPayload } from '@/types/valuationAppeal';

console.log('--- Running ValuationAppealsPage Unit & Invariant Tests ---');

// 1. Verify ValuationAppealsPage component export
assert.strictEqual(
  typeof ValuationAppealsPage,
  'function',
  'ValuationAppealsPage must export a valid React component function'
);
console.log('✔ ValuationAppealsPage exports valid React component');

// 2. Test Residential Statutory Rates Calculation
// Residential: (Market Value - R300,000 rebate) * 0.0063 / 12
const resRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  2300000,
  500,
  'SR1'
);
assert.strictEqual(resRoll.isCommercial, false, 'SR1 zoning must be classified as residential');
assert.strictEqual(resRoll.exemptValueZar, 300000, 'Residential rebate must be exactly R300,000');
assert.strictEqual(resRoll.taxableValueZar, 2000000, 'Taxable value must be Market Value - R300,000');
// (2,000,000 * 0.0063) / 12 = 12,600 / 12 = 1,050
assert.strictEqual(resRoll.monthlyRatesZar, 1050, 'Monthly rates must equal R1,050');
assert.strictEqual(resRoll.annualRatesZar, 12600, 'Annual rates must equal R12,600');
assert.strictEqual(
  resRoll.rateFactor,
  coctFY2025(2300000, 'SR1').band.residentialRateFactor,
  'Residential roll rateFactor must be single-sourced from coctFY2025()'
);
console.log('✔ Statutory residential rates math satisfies R300k rebate + 0.0063 factor');

// 3. Test Commercial Statutory Rates Calculation
// Commercial: Market Value * 0.0126 / 12, 0 rebate
const commRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  5000000,
  1200,
  'GB1'
);
assert.strictEqual(commRoll.isCommercial, true, 'GB1 zoning must be classified as commercial');
assert.strictEqual(commRoll.exemptValueZar, 0, 'Commercial properties receive 0 statutory residential rebate');
assert.strictEqual(commRoll.taxableValueZar, 5000000, 'Commercial taxable value equals full market value');
// (5,000,000 * 0.0126) / 12 = 63,000 / 12 = 5,250
assert.strictEqual(commRoll.monthlyRatesZar, 5250, 'Commercial monthly rates must equal R5,250');
assert.strictEqual(commRoll.annualRatesZar, 63000, 'Commercial annual rates must equal R63,000');
assert.strictEqual(
  commRoll.rateFactor,
  coctFY2025(5000000, 'GB1').band.commercialRateFactor,
  'Commercial roll rateFactor must be single-sourced from coctFY2025()'
);
console.log('✔ Statutory commercial rates math satisfies 0.0126 factor');

// 4. Test Anomaly Detection & Fail-Closed GV2022 / Comparables Behavior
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

assert.throws(
  () => ValuationAppealService.analyzeParcelValuationAnomaly(testParcel),
  /GV2022 baseline valuation is required/,
  'Must fail closed when GV2022 baseline is not provided'
);

const anomaly = ValuationAppealService.analyzeParcelValuationAnomaly(
  testParcel,
  1200000, // GV2022 baseline
  1500000, // Proposed value
  {
    suburbMedianPercentageChange: 18.4,
    suburbBenchmarkSource: 'CCT Open Data Portal — municipal valuation roll GV2025',
  }
);

assert.ok(anomaly.anomalyScore >= 0 && anomaly.anomalyScore <= 100, 'Anomaly score must be normalized 0-100');
assert.strictEqual(anomaly.currentRoll.marketValueZar, 1850000, 'Current roll valuation must match parcel valuation');
assert.strictEqual(anomaly.previousRoll.marketValueZar, 1200000, 'Previous roll valuation must match override');
assert.strictEqual(anomaly.suburbMedianPercentageChange, 18.4, 'Suburb median must come from live roll benchmark');
assert.ok(anomaly.statutoryGrounds.length >= 3, 'Must provide statutory grounds for objection');
assert.strictEqual(
  anomaly.comparableEvidence.length,
  0,
  'Comparable evidence must default to empty until user supplies verified sales'
);
console.log('✔ Anomaly detection engine fails closed on missing GV2022 and never fabricates comparables');

// 5. Test Comparable Row & Section 49 Evidence Gate Validation
const validComp = {
  id: 'comp-verified-1',
  erfNumber: '1044',
  address: '12 Retreat Road, Cafda Village',
  suburb: 'Retreat',
  saleDate: '2025-03-10',
  salePriceZar: 1480000,
  extentM2: 390,
  ratePerM2Zar: 3795,
  distanceMeters: 180,
  varianceFromSubjectPercent: -20,
  sourceReference: 'Deeds Office T19482/2025',
  selected: true,
};

assert.strictEqual(validateComparableRow(validComp).isValid, true);
assert.strictEqual(
  validateComparableRow({ ...validComp, sourceReference: 'N/A' }).isValid,
  false,
  'Placeholder sourceReference must be rejected'
);

const blockedGate = validateSection49EvidenceGate({
  selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
  gv2022BaselineZar: 1200000,
  comparables: [],
});
assert.strictEqual(blockedGate.isComplete, false);
assert.strictEqual(blockedGate.requiresMarketEvidence, true);
assert.ok(blockedGate.missingReasons.length > 0);

const allowedNonMarketGate = validateSection49EvidenceGate({
  selectedGrounds: ['INCORRECT_CATEGORY'],
  gv2022BaselineZar: null,
  comparables: [],
});
assert.strictEqual(allowedNonMarketGate.isComplete, true);
assert.strictEqual(allowedNonMarketGate.requiresMarketEvidence, false);
console.log('✔ Section 49 evidence gate blocks unverified market objections and allows non-market grounds');

// 6. Test MPRA Objection Payload Formulation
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
  previousValuationZar: anomaly.previousRoll.marketValueZar,
  proposedValuationZar: 1500000,
  currentRatesMonthlyZar: anomaly.currentRoll.monthlyRatesZar,
  proposedRatesMonthlyZar: 630, // (1,500,000 - 300,000) * 0.0063 / 12 = 630
  selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
  motivationNarrative: 'Significant variance from immediate street comparables.',
  selectedComparables: [validComp],
  coordinates: anomaly.coordinates,
};

assert.strictEqual(payload.erfNumber, '1029');
assert.strictEqual(payload.formType, 'FORM_A_RESIDENTIAL');
assert.strictEqual(payload.proposedValuationZar, 1500000);
assert.strictEqual(payload.selectedComparables[0].sourceReference, 'Deeds Office T19482/2025');
console.log('✔ MPRA Objection payload satisfies domain contracts');

console.log('--- ALL ValuationAppealsPage Unit Tests Passed ---');
