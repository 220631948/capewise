/**
 * ============================================================
 * FILE: src/components/deals/__tests__/dealDossierDerivations.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared deal dossier derivation helpers consumed by
 *   DealDossierDrawer and DealMemoPDFReport.
 *
 * RESPONSIBILITIES:
 *   - Verify frozen evidenceDossier.statutoryUnderwriting mapping
 *   - Verify computeCoctRates fallback math for unverified, residential, commercial, and zero values
 *   - Verify fail-closed DMS 2015 zoning resolution (no fabricated GR4 defaults)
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
 *   - @/services/SpatialComputationService (classifyZoningToRatesCategory, computeCoctRates)
 *   - @/utils/formatters (formatZar)
 *   - @/types/domain (DealEvidenceDossier)
 *
 * DATA FLOW:
 *   Input: DossierDealRecord and DealEvidenceDossier fixtures
 *   Output: assertions verifying deterministic underwriting, zoning, and checklist outputs
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests covering frozen dossiers, coctFY2025 fallbacks,
 *     zoning resolution, and empty/partial/complete checklists.
 *   - 2026-12-27: Updated zoning and rates fallback assertions for fail-closed
 *     dealZoningUtils (UNVERIFIED_ZONING_CODE, no fabricated GR4 defaults).
 *   - 2026-12-28: Updated fallback assertions to canonical FY2026/27 post-SAPOA
 *     computeCoctRates() + classifyZoningToRatesCategory().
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
import {
  classifyZoningToRatesCategory,
  computeCoctRates,
} from '@/services/SpatialComputationService';
import { UNVERIFIED_ZONING_CODE } from '../dealZoningUtils';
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

test('deriveDealRatesData falls back to computeCoctRates using structured zoning or UNVERIFIED', () => {
  const unverifiedDeal = makeBaseDeal({ value: 4_200_000 });
  const unverifiedExpected = computeCoctRates({
    marketValueZar: 4_200_000,
    category: classifyZoningToRatesCategory(UNVERIFIED_ZONING_CODE),
    includeFixedUtilities: true,
  });
  const unverifiedRates = deriveDealRatesData(unverifiedDeal);

  assert.equal(unverifiedRates.valuationZar, 4_200_000);
  assert.equal(unverifiedRates.taxableValuationZar, unverifiedExpected.rateableValueZar);
  assert.equal(unverifiedRates.rebateDeductionZar, unverifiedExpected.exemptValueZar);
  assert.equal(unverifiedRates.rateFactor, unverifiedExpected.rateFactor);
  assert.equal(unverifiedRates.monthlyRatesZar, unverifiedExpected.monthlyRatesZar);
  assert.equal(unverifiedRates.waterCharge, unverifiedExpected.utilities.waterFixedInclVatZar ?? 0);
  assert.equal(unverifiedRates.electricityCharge, 0);
  assert.equal(unverifiedRates.refuseCharge, unverifiedExpected.utilities.refuseInclVatZar ?? 0);
  assert.equal(unverifiedRates.totalMonthlyOverhead, unverifiedExpected.totalMonthlyInclVatZar);
  assert.equal(unverifiedRates.formulaRef, 'CoCT MPRA FY2026/27 Post-SAPOA Uniform');
  assert.equal(unverifiedRates.fiscalYear, 'FY2026/27');

  const commercialDeal = makeBaseDeal({ value: 14_500_000, zoningCode: 'GB1' });
  const commercialExpected = computeCoctRates({
    marketValueZar: 14_500_000,
    category: classifyZoningToRatesCategory('GB1'),
    includeFixedUtilities: true,
  });
  const commercialRates = deriveDealRatesData(commercialDeal);

  assert.equal(commercialExpected.category, 'commercial');
  assert.equal(commercialRates.rateFactor, commercialExpected.rateFactor);
  assert.equal(commercialRates.rebateDeductionZar, 0);
  assert.equal(commercialRates.monthlyRatesZar, commercialExpected.monthlyRatesZar);
  assert.equal(commercialRates.totalMonthlyOverhead, commercialExpected.totalMonthlyInclVatZar);
});

test('deriveDealRatesData preserves 0 fallback when deal.value is missing or 0', () => {
  const zeroDeal = makeBaseDeal({ value: 0 });
  const missingValueDeal = makeBaseDeal({ value: undefined as unknown as number });
  const zeroExpected = computeCoctRates({
    marketValueZar: 0,
    category: classifyZoningToRatesCategory(UNVERIFIED_ZONING_CODE),
    includeFixedUtilities: true,
  });

  for (const deal of [zeroDeal, missingValueDeal]) {
    const rates = deriveDealRatesData(deal);
    assert.equal(rates.valuationZar, 0);
    assert.equal(rates.taxableValuationZar, zeroExpected.rateableValueZar);
    assert.equal(rates.monthlyRatesZar, zeroExpected.monthlyRatesZar);
    assert.equal(rates.totalMonthlyOverhead, zeroExpected.totalMonthlyInclVatZar);
  }
});

test('deriveDealZoningInfo preserves frozen zoningEnvelope and keeps omitted primaryPermittedUses empty', () => {
  const fullDossier = makeFrozenDossier();
  const withUses = deriveDealZoningInfo(makeBaseDeal({ evidenceDossier: fullDossier }));
  assert.equal(withUses.isVerified, true);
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
  const withoutFallbackUses = deriveDealZoningInfo(makeBaseDeal({ evidenceDossier: dossierWithoutUses }));
  assert.equal(withoutFallbackUses.isVerified, true);
  assert.equal(withoutFallbackUses.zoningCode, 'GR2');
  assert.deepEqual(withoutFallbackUses.primaryPermittedUses, []);
});

test('deriveDealZoningInfo fails closed without fabricating GR4 defaults when zoningEnvelope is absent', () => {
  const unverifiedZoning = deriveDealZoningInfo(makeBaseDeal());
  assert.deepEqual(unverifiedZoning, {
    isVerified: false,
    zoningCode: UNVERIFIED_ZONING_CODE,
    category: null,
    floorFactor: null,
    maxHeightMeters: null,
    maxCoveragePercent: null,
    primaryPermittedUses: [],
  });

  const structuredCodeOnly = deriveDealZoningInfo(makeBaseDeal({ zoningCode: 'GB7', floorFactor: 2.5 }));
  assert.deepEqual(structuredCodeOnly, {
    isVerified: false,
    zoningCode: 'GB7',
    category: null,
    floorFactor: null,
    maxHeightMeters: null,
    maxCoveragePercent: null,
    primaryPermittedUses: [],
  });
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
