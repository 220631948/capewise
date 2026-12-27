/**
 * ============================================================
 * FILE: src/components/deals/__tests__/dealDossierDerivations.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared deal dossier derivation helpers consumed by
 *   DealDossierDrawer and DealMemoPDFReport.
 *
 * RESPONSIBILITIES:
 *   - Verify frozen evidenceDossier.statutoryUnderwriting mapping
 *   - Verify coctFY2025 fallback math for residential, commercial, and zero values
 *   - Verify DMS 2015 zoning envelope preservation and GR4 / permitted-use defaults
 *   - Verify due-diligence checklist counts and isAllVerified edge cases
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/deals/dossier/dealDossierDerivations.ts.
 *
 * KEY ELEMENTS:
 *   - Unit assertions on DEAL_DOSSIER_ZAR_OPTIONS, deriveDealRatesData,
 *     deriveDealZoningInfo, and deriveDueDiligenceSummary
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../dossier/dealDossierDerivations
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/utils/formatters (formatZar)
 *   - @/types/domain (DealEvidenceDossier)
 *
 * DATA FLOW:
 *   Input: DossierDealRecord and DealEvidenceDossier fixtures
 *   Output: assertions verifying deterministic underwriting, zoning, and checklist outputs
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests covering frozen dossiers, coctFY2025 fallbacks,
 *     GR4 zoning defaults, and empty/partial/complete checklists.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/dealDossierDerivations.unit.test.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEAL_DOSSIER_ZAR_OPTIONS,
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  type DossierDealRecord,
} from '../dossier/dealDossierDerivations';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { formatZar } from '@/utils/formatters';
import { DataConfidenceTier } from '@/types/confidence';
import type { DealEvidenceDossier } from '@/types/domain';

function makeBaseDeal(overrides: Partial<DossierDealRecord> = {}): DossierDealRecord {
  return {
    id: 'deal-001',
    parcelId: 'ERF-1042',
    projectName: 'Gardens Infill',
    address: '42 Kloof Street, Gardens',
    stage: 'site_analysis',
    priority: 'High',
    value: 6_500_000,
    ownerUid: 'analyst-1',
    tenantId: 'tenant_companya',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeFrozenDossier(overrides: Partial<DealEvidenceDossier> = {}): DealEvidenceDossier {
  return {
    snapshotVersion: '1.0',
    capturedAt: '2026-12-21T10:00:00.000Z',
    capturedByUid: 'analyst-1',
    parcelId: 'ERF-1042',
    statutoryUnderwriting: {
      valuationZar: 12_000_000,
      valuationTier: DataConfidenceTier.VERIFIED,
      rateFactor: 0.007154,
      taxableValuationZar: 11_550_000,
      rebateDeductionZar: 450_000,
      monthlyRatesZar: 6_885.73,
      fixedWaterTariffZar: 310,
      fixedElectricityServiceZar: 495,
      fixedRefuseChargeZar: 225,
      totalMonthlyMunicipalCostZar: 7_915.73,
      formulaReference: 'CoCT MPRA FY2025 Frozen Audit Snapshot',
      fiscalYear: 'FY2025',
    },
    zoningEnvelope: {
      zoningCode: 'MU2',
      category: 'Mixed Use 2',
      floorFactor: 4.0,
      maxHeightMeters: 25,
      maxCoveragePercent: 100,
      primaryPermittedUses: ['Business premises', 'Flats', 'Place of instruction'],
    },
    spatialFindings: [
      {
        id: 'finding-1',
        title: 'Heritage Protection Overlay Zone',
        tier: DataConfidenceTier.VERIFIED,
        source: 'CoCT Heritage HPOZ',
        details: 'Located within Gardens HPOZ; HWC consultation required.',
        timestamp: '2026-12-21T10:00:00.000Z',
      },
    ],
    dueDiligenceChecklist: [
      {
        id: 'dd-1',
        title: 'Title deed & servitudes check',
        category: 'legal',
        status: 'verified',
        verifiedAt: '2026-12-21T10:05:00.000Z',
      },
      {
        id: 'dd-2',
        title: 'Zoning certificate confirmation',
        category: 'statutory',
        status: 'pending',
      },
    ],
    ...overrides,
  };
}

test('DEAL_DOSSIER_ZAR_OPTIONS provides R 0 fallback for missing currency values', () => {
  assert.deepEqual(DEAL_DOSSIER_ZAR_OPTIONS, { fallback: 'R 0' });
  assert.equal(formatZar(null, DEAL_DOSSIER_ZAR_OPTIONS), 'R 0');
});

test('deriveDealRatesData maps frozen statutoryUnderwriting snapshot verbatim', () => {
  const dossier = makeFrozenDossier();
  const deal = makeBaseDeal({ value: 1_000_000, evidenceDossier: dossier });

  const rates = deriveDealRatesData(deal);

  assert.deepEqual(rates, {
    valuationZar: 12_000_000,
    taxableValuationZar: 11_550_000,
    rebateDeductionZar: 450_000,
    rateFactor: 0.007154,
    monthlyRatesZar: 6_885.73,
    waterCharge: 310,
    electricityCharge: 495,
    refuseCharge: 225,
    totalMonthlyOverhead: 7_915.73,
    formulaRef: 'CoCT MPRA FY2025 Frozen Audit Snapshot',
    fiscalYear: 'FY2025',
  });
});

test('deriveDealRatesData falls back to coctFY2025 for residential and commercial zoning', () => {
  const residentialDeal = makeBaseDeal({ value: 4_200_000 });
  const residentialMatrix = coctFY2025(4_200_000, 'Single Residential 1');
  const residentialRates = deriveDealRatesData(residentialDeal);

  assert.equal(residentialRates.valuationZar, 4_200_000);
  assert.equal(residentialRates.taxableValuationZar, residentialMatrix.taxableValueZar);
  assert.equal(residentialRates.rebateDeductionZar, residentialMatrix.exemptValueZar);
  assert.equal(residentialRates.rateFactor, residentialMatrix.band.residentialRateFactor);
  assert.equal(residentialRates.monthlyRatesZar, residentialMatrix.monthlyPropertyRatesZar);
  assert.equal(residentialRates.waterCharge, residentialMatrix.monthlyWaterBaseZar);
  assert.equal(residentialRates.electricityCharge, residentialMatrix.monthlyElectricityBaseZar);
  assert.equal(residentialRates.refuseCharge, residentialMatrix.monthlyRefuseBaseZar);
  assert.equal(residentialRates.totalMonthlyOverhead, residentialMatrix.totalMonthlyUtilityEstimateZar);
  assert.equal(residentialRates.formulaRef, `CoCT MPRA FY2025 (${residentialMatrix.band.tier})`);
  assert.equal(residentialRates.fiscalYear, 'FY2025');

  const commercialDeal = makeBaseDeal({ value: 14_500_000, zoning: 'GB1' });
  const commercialMatrix = coctFY2025(14_500_000, 'GB1');
  const commercialRates = deriveDealRatesData(commercialDeal);

  assert.equal(commercialMatrix.isCommercial, true);
  assert.equal(commercialRates.rateFactor, commercialMatrix.band.commercialRateFactor);
  assert.equal(commercialRates.monthlyRatesZar, commercialMatrix.monthlyPropertyRatesZar);
  assert.equal(commercialRates.totalMonthlyOverhead, commercialMatrix.totalMonthlyUtilityEstimateZar);
});

test('deriveDealRatesData preserves 0 fallback when deal.value is missing or 0', () => {
  const zeroDeal = makeBaseDeal({ value: 0 });
  const missingValueDeal = makeBaseDeal({ value: undefined as unknown as number });
  const zeroMatrix = coctFY2025(0, 'Single Residential 1');

  for (const deal of [zeroDeal, missingValueDeal]) {
    const rates = deriveDealRatesData(deal);
    assert.equal(rates.valuationZar, 0);
    assert.equal(rates.taxableValuationZar, zeroMatrix.taxableValueZar);
    assert.equal(rates.monthlyRatesZar, zeroMatrix.monthlyPropertyRatesZar);
    assert.equal(rates.totalMonthlyOverhead, zeroMatrix.totalMonthlyUtilityEstimateZar);
  }
});

test('deriveDealZoningInfo preserves frozen zoningEnvelope and defaults omitted primaryPermittedUses', () => {
  const fullDossier = makeFrozenDossier();
  const withUses = deriveDealZoningInfo(makeBaseDeal({ evidenceDossier: fullDossier }));
  assert.equal(withUses.zoningCode, 'MU2');
  assert.equal(withUses.category, 'Mixed Use 2');
  assert.equal(withUses.floorFactor, 4.0);
  assert.equal(withUses.maxHeightMeters, 25);
  assert.equal(withUses.maxCoveragePercent, 100);
  assert.deepEqual(withUses.primaryPermittedUses, ['Business premises', 'Flats', 'Place of instruction']);

  const dossierWithoutUses = makeFrozenDossier({
    zoningEnvelope: {
      zoningCode: 'GR2',
      category: 'General Residential 2',
      floorFactor: 1.0,
      maxHeightMeters: 15,
      maxCoveragePercent: 60,
    },
  });
  const withFallbackUses = deriveDealZoningInfo(makeBaseDeal({ evidenceDossier: dossierWithoutUses }));
  assert.equal(withFallbackUses.zoningCode, 'GR2');
  assert.deepEqual(withFallbackUses.primaryPermittedUses, [
    'Dwelling house',
    'Second dwelling',
    'Boarding house',
    'Flats',
  ]);
});

test('deriveDealZoningInfo applies GR4 defaults and respects deal.zoning and floorFactor', () => {
  const defaultZoning = deriveDealZoningInfo(makeBaseDeal());
  assert.deepEqual(defaultZoning, {
    zoningCode: 'GR4',
    category: 'General Residential 4',
    floorFactor: 1.5,
    maxHeightMeters: 15,
    maxCoveragePercent: 60,
    primaryPermittedUses: ['Dwelling house', 'Second dwelling', 'Boarding house', 'Flats'],
  });

  const customZoning = deriveDealZoningInfo(makeBaseDeal({ zoning: 'GB7', floorFactor: 0 }));
  assert.equal(customZoning.zoningCode, 'GB7');
  assert.equal(customZoning.floorFactor, 0);
});

test('deriveDueDiligenceSummary handles missing dossiers, empty checklists, partial, and fully verified states', () => {
  assert.deepEqual(deriveDueDiligenceSummary(null), {
    spatialFindings: [],
    dueDiligenceList: [],
    verifiedCount: 0,
    isAllVerified: false,
  });

  const emptyChecklistDossier = makeFrozenDossier({
    spatialFindings: [],
    dueDiligenceChecklist: [],
  });
  assert.deepEqual(deriveDueDiligenceSummary(emptyChecklistDossier), {
    spatialFindings: [],
    dueDiligenceList: [],
    verifiedCount: 0,
    isAllVerified: false,
  });

  const partialDossier = makeFrozenDossier();
  const partialSummary = deriveDueDiligenceSummary(partialDossier);
  assert.equal(partialSummary.spatialFindings.length, 1);
  assert.equal(partialSummary.dueDiligenceList.length, 2);
  assert.equal(partialSummary.verifiedCount, 1);
  assert.equal(partialSummary.isAllVerified, false);

  const allVerifiedDossier = makeFrozenDossier({
    dueDiligenceChecklist: [
      { id: 'dd-1', title: 'Title deed', category: 'legal', status: 'verified' },
      { id: 'dd-2', title: 'Zoning cert', category: 'statutory', status: 'verified' },
    ],
  });
  const verifiedSummary = deriveDueDiligenceSummary(allVerifiedDossier);
  assert.equal(verifiedSummary.verifiedCount, 2);
  assert.equal(verifiedSummary.isAllVerified, true);

  const waivedDossier = makeFrozenDossier({
    dueDiligenceChecklist: [
      { id: 'dd-1', title: 'Title deed', category: 'legal', status: 'verified' },
      { id: 'dd-2', title: 'Heritage', category: 'environmental', status: 'waived' },
    ],
  });
  const waivedSummary = deriveDueDiligenceSummary(waivedDossier);
  assert.equal(waivedSummary.verifiedCount, 1);
  assert.equal(waivedSummary.isAllVerified, false);
});
