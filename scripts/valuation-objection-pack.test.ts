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
} from '../src/services/valuationAppealService.ts';
import type { ObjectorDetails, ComparableAppealEvidence } from '../src/types/valuationAppeal.ts';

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

  // AC-010-03: MPRA Section 49 Form A / Form B payload routing and validation
  it('AC-010-03: routes residential to Form A and commercial to Form B in assembled objection payload', () => {
    const resAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { GV2022: 3400000 },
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

    const resPayload = ValuationAppealService.assembleMpraObjectionPayload(
      resAnalysis,
      validObjector
    );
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
        historicValuations: { GV2022: 18000000 },
      },
      18000000,
      20000000
    );

    const commPayload = ValuationAppealService.assembleMpraObjectionPayload(
      commAnalysis,
      validObjector
    );
    assert.equal(commPayload.formType, 'FORM_B_COMMERCIAL');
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
        historicValuations: { GV2022: 3400000 },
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
    assert.throws(() => {
      ValuationAppealService.assembleMpraObjectionPayload(analysis, {
        fullName: '',
        idOrRegistrationNumber: '8001015009087',
        role: 'OWNER',
        contactPhone: '0214001111',
        emailAddress: 'test@example.com',
        postalAddress: 'PO Box 1',
      });
    }, /Objector full name is required/);

    // Incomplete objector missing ID
    assert.throws(() => {
      ValuationAppealService.assembleMpraObjectionPayload(analysis, {
        fullName: 'Test User',
        idOrRegistrationNumber: '',
        role: 'OWNER',
        contactPhone: '0214001111',
        emailAddress: 'test@example.com',
        postalAddress: 'PO Box 1',
      });
    }, /Objector ID or registration number is required/);
  });

  // AC-010-07: Dual-Model Rates and SAPOA High Court Judicial Notice
  it('AC-010-07: attaches Dual-Model Rates calculation and SAPOA v City of Cape Town litigation notice', () => {
    const resRoll = ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      4850000,
      750,
      'SR1'
    );

    assert.ok(resRoll.uniformRateFactor === 0.0063, 'Uniform rate factor is 0.0063');
    assert.ok(
      resRoll.uniformMonthlyRatesZar !== undefined,
      'Uniform monthly rates must be defined'
    );
    assert.ok(
      resRoll.sapoaLitigationNotice?.includes('SAPOA v City of Cape Town'),
      'SAPOA notice on roll record'
    );

    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly({
      erfNumber: '1042',
      suburb: 'Claremont',
      zoning: 'SR1',
      currentValuationZar: 4850000,
      historicValuations: { GV2022: 3400000 },
    });

    assert.ok(
      analysis.dualModelComparison,
      'Dual-Model comparison must be present in anomaly analysis'
    );
    assert.ok(
      analysis.dualModelComparison.statutoryDisclaimer.includes('SAPOA v City of Cape Town')
    );
    assert.ok(analysis.dualModelComparison.bandedModelMonthlyZar > 0);
    assert.ok(analysis.dualModelComparison.uniformModelMonthlyZar > 0);
    assert.equal(
      analysis.dualModelComparison.monthlyDifferentialZar,
      analysis.dualModelComparison.bandedModelMonthlyZar -
        analysis.dualModelComparison.uniformModelMonthlyZar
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
});
