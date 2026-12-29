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
 *   - AC-010-03: MPRA Section 49 Form A / Form B payload routing and validation
 *   - AC-010-04: Anomaly scoring and 5-year cycle savings projection
 *   - AC-010-05: Comparable sales normalization (distance <= 1000m, age <= 365 days)
 *   - AC-010-06: Legal & statutory disclaimers validation
 *   - AC-010-07: Dual-Model rates display and SAPOA v City of Cape Town judicial notice
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ValuationAppealService,
  SAPOA_LITIGATION_DISCLAIMER,
  AGRICULTURAL_TARIFF_GATE_NOTICE,
} from '../src/services/valuationAppealService.ts';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  coctFY2025,
} from '../src/services/SpatialComputationService.ts';
import { validateObjectorDetails } from '../src/lib/objectorValidation.ts';
import type {
  ObjectorDetails,
  ComparableAppealEvidence
} from '../src/types/valuationAppeal.ts';

describe('Valuation Objection Evidence Pack (PBI-010)', () => {
  // AC-010-01: Canonical computeCoctRates() delegation for FY2026/27 post-SAPOA residential rates
  it('AC-010-01: computes CoCT FY2026/27 post-SAPOA residential rates with R620,000 exemption up to R8M cap', () => {
    const res = ValuationAppealService.computeValuationRollRecord('GV2025', 4850000, 750, 'SR1');
    const canonical = computeCoctRates({ marketValueZar: 4850000, category: 'residential' });

    assert.equal(res.isCommercial, false);
    assert.equal(res.exemptValueZar, COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar);
    assert.equal(res.taxableValueZar, canonical.rateableValueZar);
    assert.equal(res.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.residential);
    assert.equal(res.monthlyRatesZar, Math.round(canonical.monthlyRatesZar));
    assert.equal(res.annualRatesZar, Math.round(canonical.annualRatesZar));

    // Sub-R620k exemption test
    const zeroRes = ValuationAppealService.computeValuationRollRecord('GV2025', 550000, 400, 'SR1');
    assert.equal(zeroRes.taxableValueZar, 0);
    assert.equal(zeroRes.monthlyRatesZar, 0);

    // Above-R8M cap removes residential exemption
    const cappedRes = ValuationAppealService.computeValuationRollRecord('GV2025', 9200000, 900, 'SR1');
    const canonicalCapped = computeCoctRates({ marketValueZar: 9200000, category: 'residential' });
    assert.equal(cappedRes.exemptValueZar, 0);
    assert.equal(cappedRes.taxableValueZar, 9200000);
    assert.equal(cappedRes.monthlyRatesZar, Math.round(canonicalCapped.monthlyRatesZar));
  });

  // AC-010-02: Commercial vs residential differentiation under FY2026/27 post-SAPOA
  it('AC-010-02: computes CoCT FY2026/27 post-SAPOA rates without rebate for commercial properties', () => {
    const comm = ValuationAppealService.computeValuationRollRecord('GV2025', 10000000, 1500, 'GB1');
    const canonical = computeCoctRates({ marketValueZar: 10000000, category: 'commercial' });

    assert.equal(comm.isCommercial, true);
    assert.equal(comm.exemptValueZar, 0);
    assert.equal(comm.taxableValueZar, 10000000);
    assert.equal(comm.rateFactor, COCT_POST_SAPOA_2026_27_FACTORS.commercial);
    assert.equal(comm.monthlyRatesZar, Math.round(canonical.monthlyRatesZar));
  });

  // AC-010-03: MPRA Section 49 Form A / Form B / Form C payload routing and manual override
  it('AC-010-03: routes residential to Form A, commercial to Form B, sectional/agricultural to Form C, and supports manual override', () => {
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

    // Manual override to Form C (Sectional Title)
    const manualOverridePayload = ValuationAppealService.assembleMpraObjectionPayload(
      resAnalysis,
      validObjector,
      { formTypeOverride: 'FORM_C_AGRICULTURAL_SECTIONAL', formCSubCategory: 'SECTIONAL_TITLE' }
    );
    assert.equal(manualOverridePayload.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
    assert.equal(manualOverridePayload.formCSubCategory, 'SECTIONAL_TITLE');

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

    // Sectional title auto-routing to Form C
    const sectionalAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '2204',
        suburb: 'Sea Point',
        address: 'Unit 12, Ocean View Sectional Title Scheme',
        zoning: 'GR4',
        areaSqm: 120,
        currentValuationZar: 3800000,
      },
      2900000,
      3200000
    );
    const sectionalPayload = ValuationAppealService.assembleMpraObjectionPayload(sectionalAnalysis, validObjector);
    assert.equal(sectionalPayload.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
    assert.equal(sectionalPayload.formCSubCategory, 'SECTIONAL_TITLE');
    assert.equal(sectionalPayload.tariffComparison?.isAgriculturalGated, false);

    // Agricultural auto-routing to Form C + fail-closed gate
    const agAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '9001',
        suburb: 'Philippi',
        zoning: 'AG',
        areaSqm: 25000,
        currentValuationZar: 12000000,
      },
      8500000,
      9500000
    );
    assert.equal(agAnalysis.isAgriculturalGated, true);
    assert.equal(agAnalysis.potentialMonthlySavingsZar, 0);
    assert.equal(agAnalysis.potentialFiveYearCycleSavingsZar, 0);
    assert.equal(agAnalysis.agriculturalGateNotice, AGRICULTURAL_TARIFF_GATE_NOTICE);

    const agPayload = ValuationAppealService.assembleMpraObjectionPayload(agAnalysis, validObjector);
    assert.equal(agPayload.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
    assert.equal(agPayload.formCSubCategory, 'AGRICULTURAL');
    assert.equal(agPayload.tariffComparison?.isAgriculturalGated, true);
    assert.equal(agPayload.currentRatesMonthlyZar, 0);
    assert.equal(agPayload.proposedRatesMonthlyZar, 0);
  });

  // AC-010-04: Anomaly scoring & potential savings projection
  it('AC-010-04: detects overvaluation anomaly and computes 5-year cycle tax relief', () => {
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
    assert.equal(analysis.potentialFiveYearCycleSavingsZar, analysis.potentialAnnualSavingsZar * 5);
    assert.ok(analysis.comparableEvidence.length > 0);
    assert.ok(analysis.statutoryGrounds.length >= 3);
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

  // AC-010-07: Dual-Year Tariff Comparison (FY2026/27 primary vs FY2025 historical reference) and SAPOA Notice
  it('AC-010-07: attaches FY2026/27 post-SAPOA primary rates, FY2025 historical comparison, and SAPOA notice', () => {
    const resRoll = ValuationAppealService.computeValuationRollRecord('GV2025', 4850000, 750, 'SR1');

    assert.equal(resRoll.uniformRateFactor, COCT_POST_SAPOA_2026_27_FACTORS.residential);
    assert.ok(resRoll.uniformMonthlyRatesZar !== undefined, 'Uniform monthly rates must be defined');
    assert.ok(resRoll.sapoaLitigationNotice?.includes('SAPOA v City of Cape Town'), 'SAPOA notice on roll record');

    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        currentValuationZar: 4850000,
        historicValuations: { 'GV2022': 3400000 },
      },
      3400000,
      3950000
    );

    assert.ok(analysis.tariffComparison, 'Dual-year tariffComparison must be present in anomaly analysis');
    assert.equal(analysis.tariffComparison.isAgriculturalGated, false);
    assert.equal(
      analysis.tariffComparison.historicalMonthlyRatesZar,
      coctFY2025(4850000, 'SR1').monthlyPropertyRatesZar
    );
    const expectedActiveCurr = Math.round(computeCoctRates({ marketValueZar: 4850000, category: 'residential' }).monthlyRatesZar);
    const expectedActiveProp = Math.round(computeCoctRates({ marketValueZar: 3950000, category: 'residential' }).monthlyRatesZar);
    assert.equal(
      analysis.potentialMonthlySavingsZar,
      Math.max(0, expectedActiveCurr - expectedActiveProp),
      'Headline monthly savings must come from active FY2026/27 regime'
    );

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
    assert.ok(payload.tariffComparison !== undefined);
    assert.ok(payload.sapoaLitigationNotice === SAPOA_LITIGATION_DISCLAIMER);
  });

  // GV2025 comparable window validation
  it('validates comparable sales against the GV2025 1 July 2024 – 1 July 2025 window and 1000m radius', () => {
    const summary = ValuationAppealService.validateComparableWindow([
      {
        id: 'in-window',
        erfNumber: '101',
        address: '101 Main Rd',
        suburb: 'Claremont',
        saleDate: '2024-07-01',
        salePriceZar: 3800000,
        extentM2: 700,
        ratePerM2Zar: 5428,
        distanceMeters: 450,
        varianceFromSubjectPercent: -10,
        selected: true,
      },
      {
        id: 'post-valuation-date',
        erfNumber: '102',
        address: '102 Late Rd',
        suburb: 'Claremont',
        saleDate: '2025-08-15',
        salePriceZar: 4100000,
        extentM2: 720,
        ratePerM2Zar: 5694,
        distanceMeters: 500,
        varianceFromSubjectPercent: -5,
        selected: true,
      },
      {
        id: 'outside-radius',
        erfNumber: '103',
        address: '103 Far Rd',
        suburb: 'Claremont',
        saleDate: '2025-01-20',
        salePriceZar: 3900000,
        extentM2: 710,
        ratePerM2Zar: 5492,
        distanceMeters: 1250,
        varianceFromSubjectPercent: -8,
        selected: true,
      },
    ]);

    assert.equal(summary.validSelectedCount, 1);
    assert.equal(summary.outOfWindowIds.length, 1);
    assert.equal(summary.overDistanceIds.length, 1);
    assert.deepEqual(summary.outOfWindowIds, ['post-valuation-date']);
    assert.deepEqual(summary.overDistanceIds, ['outside-radius']);
  });

  // Objector Particulars client validation (MPRA Section 49 lodgeability)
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
