/**
 * ============================================================
 * FILE: scripts/valuation-objection-pack.test.ts
 * PURPOSE:
 *   Comprehensive TDD verification suite for FEAT-VAL-001 (PBI-010):
 *   GV2025 Statutory Rates Revaluation & Objection Evidence Pack.
 *
 * COVERAGE:
 *   - AC-010-01: Canonical coctFY2025() delegation and R300k rebate
 *   - AC-010-02: Commercial vs residential rates differentiation
 *   - AC-010-03: MPRA Section 50(1)(c) Form A / Form B payload routing and validation
 *   - AC-010-04: Anomaly scoring and 3-year CoCT cycle savings projection (4-yr MPRA s32(1)(b)(i) cap)
 *   - AC-010-05: Comparable sales normalization (distance <= 1000m, age <= 365 days)
 *   - AC-010-06: Legal & statutory disclaimers validation
 *   - AC-010-07: Dual-Model rates display and SAPOA v City of Cape Town judicial notice
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ValuationAppealService,
  SAPOA_LITIGATION_DISCLAIMER
} from '../src/services/valuationAppealService.ts';
import { validateObjectorDetails } from '../src/lib/objectorValidation.ts';
import {
  COCT_VALUATION_ROLL_REGISTRY,
  clampCycleYears,
  evaluateSection52Review,
  evaluateSection54Deadline,
  isGeneralRollWindowOpen,
  type ObjectorDetails,
  type ComparableAppealEvidence,
} from '../src/types/valuationAppeal.ts';

describe('Valuation Objection Evidence Pack (PBI-010)', () => {
  // AC-010-01: Canonical coctFY2025() delegation
  it('AC-010-01: computes CoCT statutory property rates with R300,000 rebate for residential properties', () => {
    const res = ValuationAppealService.computeValuationRollRecord('GV2025', 4850000, 750, 'SR1');

    assert.equal(res.isCommercial, false);
    assert.equal(res.exemptValueZar, 300000);
    assert.equal(res.taxableValueZar, 4550000);
    assert.equal(res.rateFactor, 0.0063);
    assert.equal(res.monthlyRatesZar, Math.round((4550000 * 0.0063) / 12));
    assert.equal(res.annualRatesZar, res.monthlyRatesZar * 12);

    // Sub-R300k exemption test
    const zeroRes = ValuationAppealService.computeValuationRollRecord('GV2025', 250000, 400, 'SR1');
    assert.equal(zeroRes.taxableValueZar, 0);
    assert.equal(zeroRes.monthlyRatesZar, 0);
  });

  // AC-010-02: Commercial vs residential differentiation
  it('AC-010-02: computes CoCT statutory property rates without rebate for commercial properties', () => {
    const comm = ValuationAppealService.computeValuationRollRecord('GV2025', 10000000, 1500, 'GB1');

    assert.equal(comm.isCommercial, true);
    assert.equal(comm.exemptValueZar, 0);
    assert.equal(comm.taxableValueZar, 10000000);
    assert.equal(comm.rateFactor, 0.0126);
    assert.equal(comm.monthlyRatesZar, Math.round((10000000 * 0.0126) / 12));
  });

  // AC-010-03: MPRA Section 50(1)(c) Form A / Form B payload routing and validation
  it('AC-010-03: routes residential to Form A and commercial to Form B in assembled objection payload', () => {
    const resAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { 'GV2022': 3400000 },
      },
      3400000,
      3950000
    );

    const validObjector: ObjectorDetails = {
      fullName: 'Jan van Riebeeck',
      idOrRegistrationNumber: '8001015009087',
      role: 'OWNER',
      contactPhone: '+27 21 400 1111',
      emailAddress: 'jan@example.co.za',
      postalAddress: 'PO Box 100, Cape Town',
    };

    const resPayload = ValuationAppealService.assembleMpraObjectionPayload(resAnalysis, validObjector);
    assert.equal(resPayload.formType, 'FORM_A_RESIDENTIAL');
    assert.equal(resPayload.erfNumber, '1042');
    assert.equal(resPayload.rollValuationZar, 4850000);
    assert.equal(resPayload.proposedValuationZar, 3950000);
    assert.ok(resPayload.selectedGrounds.length > 0);

    // Commercial parcel routing test
    const commAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '5501',
        suburb: 'Foreshore',
        zoning: 'GB5',
        areaSqm: 2000,
        currentValuationZar: 25000000,
        historicValuations: { 'GV2022': 18000000 },
      },
      18000000,
      20000000
    );

    const commPayload = ValuationAppealService.assembleMpraObjectionPayload(commAnalysis, validObjector);
    assert.equal(commPayload.formType, 'FORM_B_COMMERCIAL');
  });

  // AC-010-04: Anomaly scoring & 3-year CoCT cycle savings projection (capped at 4 years per MPRA s32(1)(b)(i))
  it('AC-010-04: detects overvaluation anomaly, cites MPRA Section 50(1)(c), and computes 3-year cycle tax relief with 4-year cap', () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { 'GV2022': 3400000 },
      },
      3400000,
      3950000
    );

    assert.equal(analysis.erfNumber, '1042');
    assert.ok(analysis.percentageChange > 40); // 3.4M -> 4.85M = +42.6%
    assert.equal(analysis.anomalySeverity, 'CRITICAL');
    assert.equal(analysis.appealViability, 'HIGH');
    assert.ok(analysis.potentialMonthlySavingsZar > 0);
    assert.equal(analysis.cycleYears, 3);
    assert.equal(analysis.potentialCycleSavingsZar, analysis.potentialAnnualSavingsZar * 3);
    assert.ok(analysis.comparableEvidence.length > 0);
    assert.ok(analysis.statutoryGrounds.length >= 3);
    for (const ground of analysis.statutoryGrounds) {
      assert.equal(ground.statutoryReference, 'MPRA Act 6 of 2004 Section 50(1)(c)');
      assert.ok(!ground.label.includes('Section 49'), 'must not cite nonexistent Section 49');
    }

    // 4-year cap validation under MPRA s32(1)(b)(i)
    const cappedAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { 'GV2022': 3400000 },
      },
      3400000,
      3950000,
      5 // requesting 5 years must be capped at 4
    );
    assert.equal(cappedAnalysis.cycleYears, 4);
    assert.equal(cappedAnalysis.potentialCycleSavingsZar, cappedAnalysis.potentialAnnualSavingsZar * 4);
    assert.equal(clampCycleYears(undefined), 3);
    assert.equal(clampCycleYears(6), 4);
    assert.equal(clampCycleYears(0), 1);

    // Roll-window registry & Section 52 / Section 54 statutory helpers
    assert.equal(COCT_VALUATION_ROLL_REGISTRY.GV2025.objectionCloseDate, '2026-04-30');
    assert.equal(COCT_VALUATION_ROLL_REGISTRY.GV2025.valuationDate, '2025-07-01');
    assert.equal(COCT_VALUATION_ROLL_REGISTRY.GV2025.billingStartDate, '2026-07-01');
    assert.equal(COCT_VALUATION_ROLL_REGISTRY.GV2025.activeSupplementaryBatch, 'SV01/GV2025');
    assert.equal(isGeneralRollWindowOpen('GV2025', '2026-03-15').isOpen, true);
    assert.equal(isGeneralRollWindowOpen('GV2025', '2026-05-01').isOpen, false);

    // Section 52 (>10% compulsory Valuation Appeal Board review)
    assert.equal(analysis.section52Review.triggered, true); // 900k / 4.85M = 18.56% > 10%
    assert.equal(evaluateSection52Review(4850000, 4400000).triggered, false); // 9.28% <= 10%

    // Section 54 (30-day Valuation Appeal Board deadline)
    const activeS54 = evaluateSection54Deadline('2026-12-10', '2026-12-28');
    assert.equal(activeS54.isValidDate, true);
    assert.equal(activeS54.deadlineDate, '2027-01-09');
    assert.equal(activeS54.isExpired, false);

    const expiredS54 = evaluateSection54Deadline('2026-11-01', '2026-12-28');
    assert.equal(expiredS54.isValidDate, true);
    assert.equal(expiredS54.deadlineDate, '2026-12-01');
    assert.equal(expiredS54.isExpired, true);
  });

  // AC-010-05: Comparable sales normalization
  it('AC-010-05: filters comparable sales exceeding 1000m radius or older than 12 months from base date', () => {
    const sampleSales: ComparableAppealEvidence[] = [
      {
        id: 'comp-1',
        erfNumber: '101',
        address: '101 Main Rd',
        suburb: 'Claremont',
        saleDate: '2025-01-15', // 5.5 months prior to 2025-07-01 -> VALID
        salePriceZar: 3800000,
        extentM2: 700,
        ratePerM2Zar: 5428,
        distanceMeters: 450, // <= 1000m -> VALID
        varianceFromSubjectPercent: -10,
        selected: true,
      },
      {
        id: 'comp-2-too-far',
        erfNumber: '102',
        address: '102 Far Rd',
        suburb: 'Claremont',
        saleDate: '2025-02-10',
        salePriceZar: 3900000,
        extentM2: 750,
        ratePerM2Zar: 5200,
        distanceMeters: 1450, // > 1000m -> INVALID
        varianceFromSubjectPercent: -8,
        selected: true,
      },
      {
        id: 'comp-3-too-old',
        erfNumber: '103',
        address: '103 Old Rd',
        suburb: 'Claremont',
        saleDate: '2024-05-01', // > 365 days before 2025-07-01 -> INVALID
        salePriceZar: 3600000,
        extentM2: 720,
        ratePerM2Zar: 5000,
        distanceMeters: 300,
        varianceFromSubjectPercent: -15,
        selected: true,
      },
    ];

    const filtered = ValuationAppealService.filterValidComparableSales(sampleSales, '2025-07-01');
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'comp-1');
  });

  // AC-010-06: Boundary & Legal Safeguards
  it('AC-010-06: enforces objector validation and statutory disclaimers in assembled payload', () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly({
      erfNumber: '1042',
      suburb: 'Claremont',
      zoning: 'SR1',
      currentValuationZar: 4500000,
    });

    // Incomplete objector missing full name
    assert.throws(
      () => {
        ValuationAppealService.assembleMpraObjectionPayload(analysis, {
          fullName: '',
          idOrRegistrationNumber: '8001015009087',
          role: 'OWNER',
          contactPhone: '0214001111',
          emailAddress: 'test@example.com',
          postalAddress: 'PO Box 1',
        });
      },
      /Objector full name is required/
    );

    // Incomplete objector missing ID
    assert.throws(
      () => {
        ValuationAppealService.assembleMpraObjectionPayload(analysis, {
          fullName: 'Test User',
          idOrRegistrationNumber: '',
          role: 'OWNER',
          contactPhone: '0214001111',
          emailAddress: 'test@example.com',
          postalAddress: 'PO Box 1',
        });
      },
      /Objector ID or registration number is required/
    );
  });

  // AC-010-07: Dual-Model Rates and SAPOA High Court Judicial Notice
  it('AC-010-07: attaches Dual-Model Rates calculation and SAPOA v City of Cape Town litigation notice', () => {
    const resRoll = ValuationAppealService.computeValuationRollRecord('GV2025', 4850000, 750, 'SR1');

    assert.ok(resRoll.uniformRateFactor === 0.0063, 'Uniform rate factor is 0.0063');
    assert.ok(resRoll.uniformMonthlyRatesZar !== undefined, 'Uniform monthly rates must be defined');
    assert.ok(resRoll.sapoaLitigationNotice?.includes('SAPOA v City of Cape Town'), 'SAPOA notice on roll record');

    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly({
      erfNumber: '1042',
      suburb: 'Claremont',
      zoning: 'SR1',
      currentValuationZar: 4850000,
      historicValuations: { 'GV2022': 3400000 },
    });

    assert.ok(analysis.dualModelComparison, 'Dual-Model comparison must be present in anomaly analysis');
    assert.ok(analysis.dualModelComparison.statutoryDisclaimer.includes('SAPOA v City of Cape Town'));
    assert.ok(analysis.dualModelComparison.bandedModelMonthlyZar > 0);
    assert.ok(analysis.dualModelComparison.uniformModelMonthlyZar > 0);
    assert.equal(
      analysis.dualModelComparison.monthlyDifferentialZar,
      analysis.dualModelComparison.bandedModelMonthlyZar - analysis.dualModelComparison.uniformModelMonthlyZar
    );

    // Check payload inclusion
    const payload = ValuationAppealService.assembleMpraObjectionPayload(analysis, {
      fullName: 'Legal Owner',
      idOrRegistrationNumber: '8501015009087',
      role: 'OWNER',
      contactPhone: '0214001111',
      emailAddress: 'owner@example.com',
      postalAddress: 'PO Box 100',
    });

    assert.ok(payload.dualModelComparison !== undefined);
    assert.ok(payload.sapoaLitigationNotice === SAPOA_LITIGATION_DISCLAIMER);
  });

  // Objector Particulars client validation (MPRA Section 50 lodgeability)
  it('validates complete owner and authorized representative objector particulars', () => {
    const ownerResult = validateObjectorDetails({
      fullName: '  Thabo Mokoena  ',
      idOrRegistrationNumber: ' 820514 5123 081 ',
      role: 'OWNER',
      contactPhone: ' +27 82 555 0192 ',
      emailAddress: ' thabo.mokoena@propertytrust.co.za ',
      postalAddress: ' 14 Kloof Street, Gardens, Cape Town, 8001 ',
    });

    assert.equal(ownerResult.isValid, true);
    assert.deepEqual(ownerResult.errors, {});
    assert.equal(ownerResult.sanitized.fullName, 'Thabo Mokoena');
    assert.equal(ownerResult.sanitized.idOrRegistrationNumber, '820514 5123 081');
    assert.equal(ownerResult.sanitized.contactPhone, '+27 82 555 0192');
    assert.equal(ownerResult.sanitized.emailAddress, 'thabo.mokoena@propertytrust.co.za');
    assert.equal(ownerResult.sanitized.postalAddress, '14 Kloof Street, Gardens, Cape Town, 8001');

    const companyRepResult = validateObjectorDetails({
      fullName: 'Naledi Jacobs',
      idOrRegistrationNumber: '2019/412890/07',
      role: 'AUTHORIZED_REPRESENTATIVE',
      contactPhone: '021 555 0144',
      emailAddress: 'naledi@atlanticval.co.za',
      postalAddress: 'PO Box 4512, Cape Town, 8000',
      representativeCapacity: 'Director',
    });

    assert.equal(companyRepResult.isValid, true);
    assert.deepEqual(companyRepResult.errors, {});
    assert.equal(companyRepResult.sanitized.representativeCapacity, 'Director');

    const trustRepResult = validateObjectorDetails({
      fullName: 'Pieter Botha',
      idOrRegistrationNumber: 'IT002415/2020',
      role: 'ASSET_MANAGER',
      contactPhone: '+27 (0)21 555 0188',
      emailAddress: 'pieter@peninsulatrust.co.za',
      postalAddress: 'Suite 4, 22 Loop Street, Cape Town',
    });

    assert.equal(trustRepResult.isValid, true);
    assert.deepEqual(trustRepResult.errors, {});
  });

  it('rejects empty and malformed objector particulars with field-level errors', () => {
    const emptyResult = validateObjectorDetails({
      fullName: '   ',
      idOrRegistrationNumber: '',
      role: 'OWNER',
      contactPhone: ' ',
      emailAddress: '',
      postalAddress: '  ',
    });

    assert.equal(emptyResult.isValid, false);
    assert.ok(emptyResult.errors.fullName);
    assert.ok(emptyResult.errors.idOrRegistrationNumber);
    assert.ok(emptyResult.errors.contactPhone);
    assert.ok(emptyResult.errors.emailAddress);
    assert.ok(emptyResult.errors.postalAddress);

    const malformedResult = validateObjectorDetails({
      fullName: 'A',
      idOrRegistrationNumber: '12345',
      role: 'OWNER',
      contactPhone: '1234',
      emailAddress: 'not-an-email',
      postalAddress: '123',
    });

    assert.equal(malformedResult.isValid, false);
    assert.ok(malformedResult.errors.fullName);
    assert.ok(malformedResult.errors.idOrRegistrationNumber);
    assert.ok(malformedResult.errors.contactPhone);
    assert.ok(malformedResult.errors.emailAddress);
    assert.ok(malformedResult.errors.postalAddress);
  });

  it('blocks legacy placeholder literals and .test email domains', () => {
    const legacyPageDefaults = validateObjectorDetails({
      fullName: 'Registered Property Owner',
      idOrRegistrationNumber: '8001015009087',
      role: 'OWNER',
      contactPhone: '+27 21 400 1111',
      emailAddress: 'owner@capewise.test',
      postalAddress: '5 Retreat Road, Cape Town',
    });

    assert.equal(legacyPageDefaults.isValid, false);
    assert.ok(legacyPageDefaults.errors.fullName);
    assert.ok(legacyPageDefaults.errors.idOrRegistrationNumber);
    assert.ok(legacyPageDefaults.errors.contactPhone);
    assert.ok(legacyPageDefaults.errors.emailAddress);
    assert.equal(legacyPageDefaults.errors.postalAddress, undefined);

    const legacyDrawerDefaults = validateObjectorDetails({
      fullName: 'Registered Property Owner',
      idOrRegistrationNumber: '8501015024088',
      role: 'OWNER',
      contactPhone: '+27 (0)21 400 1111',
      emailAddress: 'rates-appeal@capewise.co.za',
      postalAddress: '10 Main Road, Claremont',
    });

    assert.equal(legacyDrawerDefaults.isValid, false);
    assert.ok(legacyDrawerDefaults.errors.fullName);
    assert.ok(legacyDrawerDefaults.errors.idOrRegistrationNumber);
    assert.ok(legacyDrawerDefaults.errors.contactPhone);
    assert.ok(legacyDrawerDefaults.errors.emailAddress);

    const testDomainEmail = validateObjectorDetails({
      fullName: 'Amina Patel',
      idOrRegistrationNumber: '8907120145082',
      role: 'OWNER',
      contactPhone: '+27 83 555 0123',
      emailAddress: 'amina@custom.test',
      postalAddress: '18 Wale Street, Bo-Kaap, Cape Town',
    });

    assert.equal(testDomainEmail.isValid, false);
    assert.ok(testDomainEmail.errors.emailAddress);
  });
});
