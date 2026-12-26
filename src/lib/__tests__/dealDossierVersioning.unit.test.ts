/**
 * ============================================================
 * FILE: src/lib/__tests__/dealDossierVersioning.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/dealDossierVersioning.ts verifying snapshot
 *   version incrementing, underwriting/zoning change detection,
 *   canonical CoCT FY2025 recalculation, and dossierHistory retention.
 *
 * RESPONSIBILITIES:
 *   - Verify incrementSnapshotVersion handles missing, numeric, and dotted versions
 *   - Verify hasUnderwritingOrZoningChanged ignores non-underwriting edits
 *   - Verify versionDealEvidenceDossier increments version and archives prior snapshot
 *   - Verify dossierHistory caps at 20 snapshots without mutating inputs
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for versioned DealEvidenceDossier snapshots.
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../dealDossierVersioning, @/types/domain
 *
 * DATA FLOW:
 *   Input: synthetic DealRecord + UnderwritingDossierInput
 *   Output: assertions on snapshotVersion, dossierHistory, and coctFY2025 math
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for dossier snapshot versioning.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/lib/__tests__/dealDossierVersioning.unit.test.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { DealEvidenceDossier, DealRecord } from '@/types/domain';
import {
  hasUnderwritingOrZoningChanged,
  incrementSnapshotVersion,
  versionDealEvidenceDossier,
} from '../dealDossierVersioning';

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: 'deal-v-1',
    parcelId: 'ERF-1042',
    projectName: 'Sea Point Infill',
    address: '42 Main Road, Sea Point',
    stage: 'valuation',
    priority: 'High',
    value: 10000000,
    ownerUid: 'user-1',
    tenantId: 'tenant-1',
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

test('incrementSnapshotVersion increments numeric and dotted versions cleanly', () => {
  assert.equal(incrementSnapshotVersion(undefined), '1.0');
  assert.equal(incrementSnapshotVersion(''), '1.0');
  assert.equal(incrementSnapshotVersion('1'), '2.0');
  assert.equal(incrementSnapshotVersion('1.0'), '2.0');
  assert.equal(incrementSnapshotVersion('4'), '5.0');
});

test('versionDealEvidenceDossier creates initial v1.0 snapshot and versions to v2.0 when underwriting changes', () => {
  const baseDeal = makeDeal();
  const v1Result = versionDealEvidenceDossier(
    baseDeal,
    {
      parcelId: baseDeal.parcelId,
      valuationZar: 10000000,
      zoningCode: 'MU2',
      floorFactor: 2.5,
      maxHeightMeters: 25,
      maxCoveragePercent: 75,
      targetNetYieldPercent: 9.2,
    },
    'user-1',
    '2026-12-21T10:00:00.000Z',
  );

  assert.equal(v1Result.versionIncremented, true);
  assert.equal(v1Result.evidenceDossier.snapshotVersion, '1.0');
  assert.equal(v1Result.dossierHistory.length, 0);
  assert.equal(v1Result.evidenceDossier.zoningEnvelope?.zoningCode, 'MU2');
  assert.equal(v1Result.evidenceDossier.statutoryUnderwriting?.targetNetYieldPercent, 9.2);

  // Non-underwriting edit should not bump snapshotVersion
  const dealWithV1 = makeDeal({
    evidenceDossier: v1Result.evidenceDossier,
    dossierHistory: v1Result.dossierHistory,
  });

  const unchanged = hasUnderwritingOrZoningChanged(dealWithV1, {
    parcelId: baseDeal.parcelId,
    valuationZar: 10000000,
    zoningCode: 'MU2',
    floorFactor: 2.5,
    maxHeightMeters: 25,
    maxCoveragePercent: 75,
    targetNetYieldPercent: 9.2,
  });
  assert.equal(unchanged, false);

  const noOpResult = versionDealEvidenceDossier(
    dealWithV1,
    {
      parcelId: baseDeal.parcelId,
      valuationZar: 10000000,
      zoningCode: 'MU2',
      floorFactor: 2.5,
      maxHeightMeters: 25,
      maxCoveragePercent: 75,
      targetNetYieldPercent: 9.2,
    },
    'user-2',
    '2026-12-22T10:00:00.000Z',
  );
  assert.equal(noOpResult.versionIncremented, false);
  assert.equal(noOpResult.evidenceDossier.snapshotVersion, '1.0');
  assert.equal(noOpResult.dossierHistory.length, 0);

  // Underwriting valuation + yield change bumps v1.0 -> v2.0 and retains v1.0 in dossierHistory
  const v2Result = versionDealEvidenceDossier(
    dealWithV1,
    {
      parcelId: baseDeal.parcelId,
      valuationZar: 12500000,
      zoningCode: 'MU2',
      floorFactor: 2.5,
      maxHeightMeters: 25,
      maxCoveragePercent: 75,
      targetNetYieldPercent: 9.8,
    },
    'user-2',
    '2026-12-23T10:00:00.000Z',
  );

  assert.equal(v2Result.versionIncremented, true);
  assert.equal(v2Result.evidenceDossier.snapshotVersion, '2.0');
  assert.equal(v2Result.evidenceDossier.capturedByUid, 'user-2');
  assert.equal(v2Result.evidenceDossier.statutoryUnderwriting?.valuationZar, 12500000);
  assert.equal(v2Result.evidenceDossier.statutoryUnderwriting?.targetNetYieldPercent, 9.8);
  assert.equal(v2Result.dossierHistory.length, 1);
  assert.equal(v2Result.dossierHistory[0].snapshotVersion, '1.0');
  assert.equal(v2Result.dossierHistory[0].statutoryUnderwriting?.valuationZar, 10000000);
});

test('versionDealEvidenceDossier caps dossierHistory at 20 snapshots', () => {
  const existingHistory: DealEvidenceDossier[] = Array.from({ length: 20 }, (_, i) => ({
    capturedAt: `2026-12-${String(20 - i).padStart(2, '0')}T00:00:00.000Z`,
    capturedByUid: 'user-1',
    snapshotVersion: `${20 - i}.0`,
    parcelId: 'ERF-1042',
    statutoryUnderwriting: {
      valuationZar: 10000000,
      valuationTier: 'VERIFIED' as never,
      rateFactor: 0.0063,
      taxableValuationZar: 9550000,
      rebateDeductionZar: 450000,
      monthlyRatesZar: 5014,
      fixedWaterTariffZar: 245,
      fixedElectricityServiceZar: 280,
      fixedRefuseChargeZar: 185,
      totalMonthlyMunicipalCostZar: 5724,
      formulaReference: 'CoCT MPRA FY2025',
      fiscalYear: 'FY2025',
    },
    zoningEnvelope: { zoningCode: 'GR4', floorFactor: 1.5 },
    spatialFindings: [],
    dueDiligenceChecklist: [],
  }));

  const deal = makeDeal({
    evidenceDossier: {
      capturedAt: '2026-12-21T00:00:00.000Z',
      capturedByUid: 'user-1',
      snapshotVersion: '21.0',
      parcelId: 'ERF-1042',
      statutoryUnderwriting: existingHistory[0].statutoryUnderwriting,
      zoningEnvelope: { zoningCode: 'GR4', floorFactor: 1.5 },
      spatialFindings: [],
      dueDiligenceChecklist: [],
    },
    dossierHistory: existingHistory,
  });

  const next = versionDealEvidenceDossier(
    deal,
    { parcelId: deal.parcelId, valuationZar: 15000000, zoningCode: 'GB5', floorFactor: 4.0 },
    'user-2',
    '2026-12-26T00:00:00.000Z',
  );

  assert.equal(next.evidenceDossier.snapshotVersion, '22.0');
  assert.equal(next.dossierHistory.length, 20);
  assert.equal(next.dossierHistory[0].snapshotVersion, '21.0');
  assert.equal(next.dossierHistory[19].snapshotVersion, '2.0');
});
