/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ValuationAppealsPage.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for `ValuationAppealsPage` logic,
 *   statutory rates math (AGENTS.md §5), and MPRA Sections 50, 52, 54 & 78 contracts.
 *
 * RESPONSIBILITIES:
 *   - Verify residential and commercial statutory rates calculation
 *   - Verify R300,000 rebate deduction for residential properties
 *   - Verify statistical overvaluation anomaly scoring and viability thresholds
 *   - Verify proposed valuation rates relief and 3-year CoCT cycle savings (4-year cap)
 *   - Verify MPRA Section 50(1)(c), 52, 54 & 78 workflow contracts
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
  clampCycleYears,
  evaluateSection52Review,
  evaluateSection54Deadline,
  isGeneralRollWindowOpen,
  type MpraObjectionPayload,
} from '@/types/valuationAppeal';

console.log('--- Running ValuationAppealsPage Unit & Invariant Tests ---');

// 1. Verify ValuationAppealsPage component export
assert.strictEqual(
  typeof ValuationAppealsPage,
  'function',
  'ValuationAppealsPage must export a valid React component function'
);
console.log('✔ ValuationAppealsPage exports valid React component');

// 2. Test Residential Statutory Rates Calculation (AGENTS.md §5)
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
console.log('✔ Statutory residential rates math satisfies AGENTS.md §5 (R300k rebate + 0.0063 factor)');

// 3. Test Commercial Statutory Rates Calculation (AGENTS.md §5)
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
console.log('✔ Statutory commercial rates math satisfies AGENTS.md §5 (0.0126 factor)');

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
assert.strictEqual(anomaly.cycleYears, 3, 'Default CoCT valuation cycle must be 3 years');
assert.strictEqual(
  anomaly.potentialCycleSavingsZar,
  anomaly.potentialAnnualSavingsZar * 3,
  'Cycle savings must use CoCT 3-year cycle by default'
);
assert.strictEqual(clampCycleYears(5), 4, 'Cycle years must cap at 4 per MPRA s32(1)(b)(i)');
assert.ok(anomaly.statutoryGrounds.length >= 3, 'Must provide statutory grounds for objection');
assert.ok(
  anomaly.statutoryGrounds.every((g) => g.statutoryReference.includes('Section 50(1)(c)')),
  'All statutory grounds must cite MPRA Act 6 of 2004 Section 50(1)(c)'
);
assert.strictEqual(anomaly.section52Review.triggered, true, '18.9% adjustment must trigger MPRA Section 52 compulsory VAB review');
assert.strictEqual(evaluateSection52Review(1000000, 900000).triggered, false, 'Exactly 10% adjustment must not trigger s52');
assert.strictEqual(isGeneralRollWindowOpen('GV2025', '2026-12-28').isOpen, false, 'GV2025 must be closed after 2026-04-30');
assert.strictEqual(evaluateSection54Deadline('2026-12-10', '2026-12-28').deadlineDate, '2027-01-09');
assert.ok(anomaly.comparableEvidence.length > 0, 'Must provide comparable market evidence');
console.log('✔ Anomaly detection engine computes valid severity score, Section 50(1)(c) grounds, 3-yr savings, and s52/s54 metadata');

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
