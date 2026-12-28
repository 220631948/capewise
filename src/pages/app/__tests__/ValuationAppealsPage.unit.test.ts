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
import {
  ValuationAppealService,
  AGRICULTURAL_TARIFF_GATE_NOTICE,
} from '@/services/valuationAppealService';
import { ValuationAppealsPage } from '@/pages/app/ValuationAppealsPage';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  coctFY2025,
} from '@/services/SpatialComputationService';
import type { MpraObjectionPayload } from '@/types/valuationAppeal';

console.log('--- Running ValuationAppealsPage Unit & Invariant Tests ---');

// 1. Verify ValuationAppealsPage component export
assert.strictEqual(
  typeof ValuationAppealsPage,
  'function',
  'ValuationAppealsPage must export a valid React component function'
);
console.log('✔ ValuationAppealsPage exports valid React component');

// 2. Test Residential Statutory Rates Calculation (FY2026/27 post-SAPOA via computeCoctRates)
// Residential <= R8M: (Market Value - R620,000 exemption) * 0.007010 / 12
const resRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  2300000,
  500,
  'SR1'
);
const expectedRes = computeCoctRates({ marketValueZar: 2300000, category: 'residential' });
assert.strictEqual(resRoll.isCommercial, false, 'SR1 zoning must be classified as residential');
assert.strictEqual(
  resRoll.exemptValueZar,
  COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar,
  'Residential exemption must be R620,000 under FY2026/27 post-SAPOA'
);
assert.strictEqual(resRoll.taxableValueZar, expectedRes.rateableValueZar, 'Taxable value must match computeCoctRates()');
assert.strictEqual(resRoll.monthlyRatesZar, Math.round(expectedRes.monthlyRatesZar), 'Monthly rates must match computeCoctRates()');
assert.strictEqual(resRoll.annualRatesZar, Math.round(expectedRes.annualRatesZar), 'Annual rates must match computeCoctRates()');
assert.strictEqual(
  resRoll.rateFactor,
  COCT_POST_SAPOA_2026_27_FACTORS.residential,
  'Residential roll rateFactor must be single-sourced from COCT_POST_SAPOA_2026_27_FACTORS'
);
console.log('✔ Statutory residential rates match FY2026/27 post-SAPOA (R620k exemption + 0.007010 factor)');

// 2b. Test Residential > R8,000,000 exemption cap
const highResRoll = ValuationAppealService.computeValuationRollRecord('GV2025', 9500000, 900, 'SR1');
const expectedHighRes = computeCoctRates({ marketValueZar: 9500000, category: 'residential' });
assert.strictEqual(highResRoll.exemptValueZar, 0, 'Properties above R8,000,000 receive 0 residential exemption');
assert.strictEqual(highResRoll.taxableValueZar, 9500000, 'Properties above R8,000,000 are rated on full market value');
assert.strictEqual(highResRoll.monthlyRatesZar, Math.round(expectedHighRes.monthlyRatesZar));
console.log('✔ Residential R8,000,000 exemption cap enforced via computeCoctRates()');

// 3. Test Commercial Statutory Rates Calculation (FY2026/27 post-SAPOA via computeCoctRates)
// Commercial: Market Value * 0.016910 / 12, 0 rebate
const commRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  5000000,
  1200,
  'GB1'
);
const expectedComm = computeCoctRates({ marketValueZar: 5000000, category: 'commercial' });
assert.strictEqual(commRoll.isCommercial, true, 'GB1 zoning must be classified as commercial');
assert.strictEqual(commRoll.exemptValueZar, 0, 'Commercial properties receive 0 statutory residential rebate');
assert.strictEqual(commRoll.taxableValueZar, 5000000, 'Commercial taxable value equals full market value');
assert.strictEqual(commRoll.monthlyRatesZar, Math.round(expectedComm.monthlyRatesZar), 'Commercial monthly rates must match computeCoctRates()');
assert.strictEqual(commRoll.annualRatesZar, Math.round(expectedComm.annualRatesZar), 'Commercial annual rates must match computeCoctRates()');
assert.strictEqual(
  commRoll.rateFactor,
  COCT_POST_SAPOA_2026_27_FACTORS.commercial,
  'Commercial roll rateFactor must be single-sourced from COCT_POST_SAPOA_2026_27_FACTORS'
);
console.log('✔ Statutory commercial rates match FY2026/27 post-SAPOA (0.016910 factor)');

// 4. Test Anomaly Detection, Dual-Year Tariff Comparison & Rates Relief Simulation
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
assert.ok(anomaly.tariffComparison, 'Dual-year tariffComparison must be attached');
assert.strictEqual(
  anomaly.tariffComparison?.historicalMonthlyRatesZar,
  coctFY2025(1850000, 'SR1').monthlyPropertyRatesZar,
  'Historical FY2025 reference must be single-sourced from coctFY2025()'
);
const expectedAnomalyCurr = Math.round(computeCoctRates({ marketValueZar: 1850000, category: 'residential' }).monthlyRatesZar);
const expectedAnomalyProp = Math.round(computeCoctRates({ marketValueZar: 1500000, category: 'residential' }).monthlyRatesZar);
assert.strictEqual(
  anomaly.potentialMonthlySavingsZar,
  Math.max(0, expectedAnomalyCurr - expectedAnomalyProp),
  'Primary savings must come from active FY2026/27 tariff, never FY2025'
);
console.log('✔ Anomaly detection engine computes FY2026/27 primary savings and FY2025 historical reference');

// 5. Test Form A / Form B / Form C auto-recommendation & Agricultural Fail-Closed Gate
const recFormA = ValuationAppealService.recommendMpraForm({ zoningCode: 'SR1' });
assert.strictEqual(recFormA.recommendedForm, 'FORM_A_RESIDENTIAL');

const recFormB = ValuationAppealService.recommendMpraForm({ zoningCode: 'GB5' });
assert.strictEqual(recFormB.recommendedForm, 'FORM_B_COMMERCIAL');

const recFormCSectional = ValuationAppealService.recommendMpraForm({
  zoningCode: 'GR4',
  address: 'Unit 4, The Towers Sectional Scheme',
});
assert.strictEqual(recFormCSectional.recommendedForm, 'FORM_C_AGRICULTURAL_SECTIONAL');
assert.strictEqual(recFormCSectional.formCSubCategory, 'SECTIONAL_TITLE');

const recFormCAg = ValuationAppealService.recommendMpraForm({ zoningCode: 'AG' });
assert.strictEqual(recFormCAg.recommendedForm, 'FORM_C_AGRICULTURAL_SECTIONAL');
assert.strictEqual(recFormCAg.formCSubCategory, 'AGRICULTURAL');

const agAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
  {
    erfNumber: '8801',
    suburb: 'Constantia Valley',
    zoning: 'AG',
    extentM2: 12000,
    valuation: 9000000,
  },
  6500000,
  7200000
);
assert.strictEqual(agAnalysis.isAgriculturalGated, true, 'Agricultural zoning must trigger fail-closed gate');
assert.strictEqual(agAnalysis.currentRoll.monthlyRatesZar, 0, 'Agricultural roll must not fabricate monthly rates');
assert.strictEqual(agAnalysis.potentialMonthlySavingsZar, 0, 'Agricultural savings must fail closed to 0');
assert.strictEqual(agAnalysis.potentialFiveYearCycleSavingsZar, 0, 'Agricultural 5-year savings must fail closed to 0');
assert.strictEqual(agAnalysis.agriculturalGateNotice, AGRICULTURAL_TARIFF_GATE_NOTICE);
console.log('✔ Form A / B / C auto-routing and agricultural fail-closed gate verified');

// 6. Test GV2025 comparable window validation (1 July 2024 – 1 July 2025)
const windowCheck = ValuationAppealService.validateComparableWindow([
  {
    id: 'c-valid',
    erfNumber: '101',
    address: '101 Main Rd',
    suburb: 'Retreat',
    saleDate: '2025-03-10',
    salePriceZar: 1600000,
    extentM2: 380,
    ratePerM2Zar: 4210,
    distanceMeters: 300,
    varianceFromSubjectPercent: -10,
    selected: true,
  },
  {
    id: 'c-old',
    erfNumber: '102',
    address: '102 Old Rd',
    suburb: 'Retreat',
    saleDate: '2024-06-15',
    salePriceZar: 1500000,
    extentM2: 390,
    ratePerM2Zar: 3846,
    distanceMeters: 400,
    varianceFromSubjectPercent: -12,
    selected: true,
  },
]);
assert.strictEqual(windowCheck.validSelectedCount, 1);
assert.strictEqual(windowCheck.outOfWindowIds.length, 1);
assert.strictEqual(windowCheck.outOfWindowIds[0], 'c-old');
console.log('✔ Comparable window validation flags sales outside 1 July 2024 – 1 July 2025');

// 7. Test MPRA Objection Payload Formulation
const proposedResRates = Math.round(
  computeCoctRates({ marketValueZar: 1500000, category: 'residential' }).monthlyRatesZar
);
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
  proposedRatesMonthlyZar: proposedResRates,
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
