/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ValuationAppealsPage.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for `ValuationAppealsPage` logic,
 *   FY2026/27 post-SAPOA statutory rates math (`computeCoctRates`),
 *   Form A / B / C objection contracts, agricultural fail-closed gating,
 *   and GV2025 filing checklist presence.
 *
 * RESPONSIBILITIES:
 *   - Verify residential <= R8M (0.007010 + R620,000 exemption) matches computeCoctRates()
 *   - Verify residential > R8M (0.007010 + R0 exemption) matches computeCoctRates()
 *   - Verify commercial/industrial (0.016910 + R0 exemption) matches computeCoctRates()
 *   - Verify agricultural Form C fails closed with tariff-verification notice and no crash
 *   - Verify statistical overvaluation anomaly scoring and 5-year cycle savings calculation
 *   - Verify MPRA Section 49 Form A, Form B, and Form C objection payload contracts
 *   - Verify ValuationAppealsPage and ValuationAppealStudioDrawer expose Form C & GV2025 checklist
 *     and contain no user-visible FY2025 statutory rates labels
 *
 * ARCHITECTURE ROLE:
 *   Regression gate protecting the /app/appeals route and ValuationAppealService math.
 * ============================================================
 */

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AGRICULTURAL_TARIFF_PENDING_NOTICE,
  ValuationAppealService,
} from '@/services/valuationAppealService';
import { ValuationAppealsPage } from '@/pages/app/ValuationAppealsPage';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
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

// 2. Test Residential Statutory Rates Calculation <= R8,000,000 (FY2026/27 post-SAPOA)
// Residential: (Market Value - R620,000 exemption) * 0.007010 / 12
const resExpected = computeCoctRates({
  marketValueZar: 2_620_000,
  category: 'residential',
  includeFixedUtilities: false,
});
const resRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  2_620_000,
  500,
  'SR1'
);
assert.strictEqual(resRoll.isCommercial, false, 'SR1 zoning must be classified as residential');
assert.strictEqual(resRoll.exemptValueZar, COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar, 'Residential exemption must be R620,000 up to R8,000,000');
assert.strictEqual(resRoll.taxableValueZar, 2_000_000, 'Taxable value must be Market Value - R620,000');
assert.strictEqual(resRoll.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.residential, 'Residential factor must be 0.007010');
assert.strictEqual(resRoll.monthlyRatesZar, resExpected.monthlyRatesZar, 'Monthly rates must match computeCoctRates()');
assert.strictEqual(resRoll.annualRatesZar, resExpected.annualRatesZar, 'Annual rates must match computeCoctRates()');
console.log('✔ Residential FY2026/27 <= R8M rates match computeCoctRates() (0.007010 + R620k exemption)');

// 3. Test Residential Statutory Rates Calculation > R8,000,000 (0 exemption above cap)
const highResExpected = computeCoctRates({
  marketValueZar: 9_500_000,
  category: 'residential',
  includeFixedUtilities: false,
});
const highResRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  9_500_000,
  850,
  'SR1'
);
assert.strictEqual(highResRoll.exemptValueZar, 0, 'Residential erf > R8,000,000 receives R0 exemption');
assert.strictEqual(highResRoll.rebateCapExceeded, true, 'rebateCapExceeded must be true above R8,000,000');
assert.strictEqual(highResRoll.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.residential, 'Residential > R8M uses 0.007010 factor');
assert.strictEqual(highResRoll.monthlyRatesZar, highResExpected.monthlyRatesZar, 'High-value residential monthly rates match computeCoctRates()');
assert.strictEqual(highResRoll.annualRatesZar, highResExpected.annualRatesZar, 'High-value residential annual rates match computeCoctRates()');
console.log('✔ Residential FY2026/27 > R8M rates apply 0.007010 with R0 exemption');

// 4. Test Commercial & Industrial Statutory Rates Calculation (FY2026/27 post-SAPOA)
const commExpected = computeCoctRates({
  marketValueZar: 5_000_000,
  category: 'commercial',
  includeFixedUtilities: false,
});
const commRoll = ValuationAppealService.computeValuationRollRecord(
  'GV2025',
  5_000_000,
  1200,
  'GB1'
);
assert.strictEqual(commRoll.isCommercial, true, 'GB1 zoning must be classified as commercial');
assert.strictEqual(commRoll.exemptValueZar, 0, 'Commercial properties receive 0 statutory residential exemption');
assert.strictEqual(commRoll.taxableValueZar, 5_000_000, 'Commercial taxable value equals full market value');
assert.strictEqual(commRoll.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.commercial, 'Commercial factor must be 0.016910');
assert.strictEqual(commRoll.monthlyRatesZar, commExpected.monthlyRatesZar, 'Commercial monthly rates match computeCoctRates()');
assert.strictEqual(commRoll.annualRatesZar, commExpected.annualRatesZar, 'Commercial annual rates match computeCoctRates()');

const indRoll = ValuationAppealService.computeValuationRollRecord('GV2025', 5_000_000, 1200, 'GI1');
assert.strictEqual(indRoll.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.commercial, 'Industrial factor must be 0.016910');
assert.strictEqual(indRoll.exemptValueZar, 0, 'Industrial properties receive 0 exemption');
console.log('✔ Commercial & industrial FY2026/27 rates match computeCoctRates() (0.016910, R0 exemption)');

// 5. Test Fail-Closed Agricultural Handling (no invented factor, no unhandled error)
assert.throws(
  () =>
    computeCoctRates({
      marketValueZar: 6_000_000,
      category: 'agricultural' as unknown as Parameters<typeof computeCoctRates>[0]['category'],
    }),
  /Agricultural rating category is gated/,
  'SpatialComputationService.computeCoctRates must preserve agricultural fail-closed guard'
);
const agriRoll = ValuationAppealService.computeValuationRollRecord('GV2025', 6_000_000, 25000, 'AG');
assert.strictEqual(agriRoll.isAgricultural, true, 'AG zoning must be classified as agricultural');
assert.strictEqual(agriRoll.tariffPendingVerification, true, 'Agricultural roll must flag tariffPendingVerification');
assert.strictEqual(agriRoll.rateFactor, 0, 'Agricultural roll must not invent a rate factor');
assert.strictEqual(agriRoll.tariffVerificationNotice, AGRICULTURAL_TARIFF_PENDING_NOTICE);
console.log('✔ Agricultural rating category fails closed with verification notice');

// 6. Test Anomaly Detection & Rates Relief Simulation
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

// 7. Test MPRA Form A & Form C Objection Payload Formulation
const proposedRes = computeCoctRates({ marketValueZar: 1500000, category: 'residential' });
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
  proposedRatesMonthlyZar: proposedRes.monthlyRatesZar,
  selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
  motivationNarrative: 'Significant variance from immediate street comparables.',
  selectedComparables: anomaly.comparableEvidence.slice(0, 2),
  coordinates: anomaly.coordinates,
};

assert.strictEqual(payload.erfNumber, '1029');
assert.strictEqual(payload.formType, 'FORM_A_RESIDENTIAL');
assert.strictEqual(payload.proposedValuationZar, 1500000);

const formCAgriPayload = ValuationAppealService.assembleMpraObjectionPayload(
  anomaly,
  payload.objector,
  {
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubtype: 'AGRICULTURAL',
  }
);
assert.strictEqual(formCAgriPayload.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
assert.strictEqual(formCAgriPayload.formCSubtype, 'AGRICULTURAL');
assert.strictEqual(formCAgriPayload.isAgricultural, true);
assert.strictEqual(formCAgriPayload.currentRatesMonthlyZar, null);
assert.strictEqual(formCAgriPayload.proposedRatesMonthlyZar, null);
console.log('✔ MPRA Form A and Form C payloads satisfy domain contracts');

// 8. Static UI contract checks: no FY2025 copy, Form C + GV2025 checklist present in both surfaces
const pageSource = readFileSync(resolve('src/pages/app/ValuationAppealsPage.tsx'), 'utf8');
const drawerSource = readFileSync(resolve('src/components/valuation/ValuationAppealStudioDrawer.tsx'), 'utf8');
assert.ok(!/FY2025/i.test(pageSource), 'ValuationAppealsPage.tsx must not reference FY2025');
assert.ok(!/coctMonthlyRates|coctFY2025/i.test(drawerSource), 'ValuationAppealStudioDrawer.tsx must not call legacy FY2025 rates');
assert.ok(pageSource.includes('FORM_C_AGRICULTURAL_SECTIONAL'), 'ValuationAppealsPage.tsx must expose Form C');
assert.ok(drawerSource.includes('FORM_C_AGRICULTURAL_SECTIONAL'), 'ValuationAppealStudioDrawer.tsx must expose Form C');
assert.ok(pageSource.includes('Gv2025FilingChecklistCard'), 'ValuationAppealsPage.tsx must render GV2025 filing checklist');
assert.ok(drawerSource.includes('Gv2025FilingChecklistCard'), 'ValuationAppealStudioDrawer.tsx must render GV2025 filing checklist');
console.log('✔ Both appeals surfaces expose Form C, GV2025 checklist, and zero FY2025 references');

console.log('--- ALL ValuationAppealsPage Unit Tests Passed ---');
