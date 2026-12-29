/**
 * ============================================================
 * FILE: src/services/property/__tests__/SectionalTitleCompliance.unit.test.ts
 * PURPOSE:
 *   Statutory compliance unit tests for MPRA Act 6 of 2004 s10(1)/s46
 *   fail-closed unit valuation, STA 95 of 1986 s32 PQ sum alignment
 *   ([0.9999, 1.0001]), STSMA Act 8 of 2011 s10(7)(a)/(b) EUA origin &
 *   disclaimer, and non-production demo seeding gating.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  SectionalTitleService,
  STSMA_EUA_DISCLAIMER,
} from '@/services/property/SectionalTitleService';
import { SectionalTitleIngestService } from '@/services/property/SectionalTitleIngestService';
import { SectionalTitleStore } from '@/services/property/SectionalTitleStore';
import { isSectionalDemoSeedingEnabled } from '@/contexts/AuthContext';
import type { SectionalTitleIngestPayload } from '@/types/sectionalTitle';

function makePayload(
  overrides: Partial<SectionalTitleIngestPayload> = {},
  sectionsOverride?: SectionalTitleIngestPayload['dataPayload']['sections'],
  schemeStatus: 'DRAFT' | 'REGISTERED' = 'REGISTERED',
): SectionalTitleIngestPayload {
  return {
    schemeNumber: 'SS 500/2025',
    parentErfId: 'WCPTC016000000000500000001',
    tenantId: 'tenant-compliance-test',
    idempotencyKey: `idem-${Math.random().toString(36).slice(2)}`,
    provenance: 'DEEDS_OFFICE_OFFICIAL',
    dataPayload: {
      scheme: {
        schemeNumber: 'SS 500/2025',
        name: 'COMPLIANCE COURT',
        parentErfId: 'WCPTC016000000000500000001',
        totalSections: (sectionsOverride ?? []).length || 2,
        totalFloorAreaSqm: 200,
        registrationDate: '2025-01-15',
        status: schemeStatus,
      },
      sections: sectionsOverride ?? [
        {
          sectionNumber: 1,
          doorNumber: 'Unit 1',
          floorAreaM2: 100,
          participationQuota: 0.5,
          useType: 'residential',
          valuationZar: 2_000_000,
          exclusiveUseAreas: [
            { euaType: 'parking', euaIdentifier: 'P1', floorAreaM2: 15 },
          ],
        },
        {
          sectionNumber: 2,
          doorNumber: 'Unit 2',
          floorAreaM2: 100,
          participationQuota: 0.5,
          useType: 'residential',
          // No valuationZar -> must fail closed to PENDING
          exclusiveUseAreas: [
            {
              euaType: 'storeroom',
              euaIdentifier: 'S1',
              floorAreaM2: 8,
              statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
            },
          ],
        },
      ],
    },
    ...overrides,
  };
}

describe('SectionalTitle statutory compliance', () => {
  let store: SectionalTitleStore;
  let service: SectionalTitleService;
  let ingestService: SectionalTitleIngestService;

  beforeEach(() => {
    store = new SectionalTitleStore();
    service = new SectionalTitleService(store);
    ingestService = new SectionalTitleIngestService(store);
  });

  it('MPRA s10(1)/s46: getUnitsByScheme returns PENDING and null rates when unit lacks municipal valuation, never parentValuation * PQ', async () => {
    const res = await ingestService.ingestScheme(makePayload());
    const detail = service.getUnitsByScheme(res.schemeId, {
      tenantId: 'tenant-compliance-test',
      parentValuationZar: 50_000_000,
      zoning: 'Single Residential 1',
    });

    assert.ok(detail);
    assert.equal(detail.units.length, 2);

    const valuedUnit = detail.units[0];
    assert.equal(valuedUnit.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.equal(valuedUnit.derivedValuationZar, 2_000_000);
    assert.ok(valuedUnit.monthlyRatesZar !== null && valuedUnit.monthlyRatesZar > 0);
    assert.ok(valuedUnit.ratesEstimate !== null);

    const unvaluedUnit = detail.units[1];
    assert.equal(unvaluedUnit.ratesProvenance, 'PENDING');
    assert.equal(unvaluedUnit.derivedValuationZar, null);
    assert.equal(unvaluedUnit.monthlyRatesZar, null);
    assert.equal(unvaluedUnit.ratesEstimate, null);
  });

  it('MPRA s10(1)/s46: calculateUnitRates returns PENDING and null rates without explicit unit valuation', () => {
    const pending = service.calculateUnitRates(100_000_000, 0.05, 'Single Residential 1', null);
    assert.equal(pending.ratesProvenance, 'PENDING');
    assert.equal(pending.valuationZar, null);
    assert.equal(pending.monthlyRatesZar, null);
    assert.equal(pending.statutoryExemptionZar, null);
    assert.equal(pending.ratesEstimate, null);

    const zeroExplicit = service.calculateUnitRates(100_000_000, 0.05, 'Single Residential 1', 0);
    assert.equal(zeroExplicit.ratesProvenance, 'PENDING');
    assert.equal(zeroExplicit.valuationZar, null);

    const explicit = service.calculateUnitRates(0, 0.05, 'Single Residential 1', 2_500_000);
    assert.equal(explicit.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.equal(explicit.valuationZar, 2_500_000);
    assert.ok(explicit.monthlyRatesZar !== null && explicit.monthlyRatesZar > 0);
  });

  it('STA s32 / PostgreSQL parity: ingestScheme rejects non-draft scheme with pqSum 1.0005 with PQ_SUM_INTEGRITY_VIOLATION', async () => {
    const badPayload = makePayload({}, [
      { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.50025, useType: 'residential' },
      { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.50025, useType: 'residential' },
    ]);

    await assert.rejects(
      () => ingestService.ingestScheme(badPayload),
      (err: any) => {
        assert.equal(err.code, 'PQ_SUM_INTEGRITY_VIOLATION');
        assert.equal(err.pqSum, 1.0005);
        assert.ok(!String(err.message).includes('0.9990'), 'must not cite removed [0.9990, 1.0010] window');
        assert.ok(String(err.message).includes('[0.9999, 1.0001]'));
        return true;
      },
    );
  });

  it('STA s32 / PostgreSQL parity: ingestScheme accepts pqSum 1.00008 within [0.9999, 1.0001] as PQ_ROUNDING_DISCREPANCY', async () => {
    const roundingPayload = makePayload({}, [
      { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.50004, useType: 'residential' },
      { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.50004, useType: 'residential' },
    ]);

    const res = await ingestService.ingestScheme(roundingPayload);
    assert.equal(res.success, true);
    assert.equal(res.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');

    const detail = service.getUnitsByScheme(res.schemeId, { tenantId: 'tenant-compliance-test' });
    assert.ok(detail);
    assert.equal(detail.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');
  });

  it('STSMA s10(7): ingestScheme defaults unspecified EUA statutoryOrigin to BODY_CORPORATE_RULE_UNRECORDED and preserves NOTARIAL_DEED_OF_CESSION', async () => {
    const res = await ingestService.ingestScheme(makePayload());
    const sections = store.getSectionsBySchemeId(res.schemeId);
    assert.equal(sections[0].exclusiveUseAreas[0].statutoryOrigin, 'BODY_CORPORATE_RULE_UNRECORDED');
    assert.equal(sections[1].exclusiveUseAreas[0].statutoryOrigin, 'NOTARIAL_DEED_OF_CESSION');
  });

  it('STSMA s10(7)(a) & s10(7)(b): STSMA_EUA_DISCLAIMER cites both Management Rules and Conduct Rules', () => {
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Management Rules'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(a)'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Conduct Rules'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(b)'));
  });

  it('THE VERGE fixture: both system and tenant demo fixtures sum to 3605.0 m2 and follow STA s32(1) PQs', () => {
    const sysScheme = store.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(sysScheme);
    assert.equal(sysScheme.totalFloorAreaSqm, 3605.0);
    const sysSections = store.getSectionsBySchemeId(sysScheme.id);
    assert.equal(sysSections.reduce((acc, s) => acc + s.floorAreaM2, 0), 3605.0);
    assert.equal(sysSections[41].participationQuota, 0.033287);
    assert.equal(Number(sysSections.reduce((acc, s) => acc + s.participationQuota, 0).toFixed(6)), 1.0);

    const tenantScheme = store.seedDemoForTenant('tenant-demo-check');
    assert.ok(tenantScheme);
    assert.equal(tenantScheme.totalFloorAreaSqm, 3605.0);
    const tenantSections = store.getSectionsBySchemeId(tenantScheme.id);
    assert.equal(tenantSections.reduce((acc, s) => acc + s.floorAreaM2, 0), 3605.0);
    assert.equal(tenantSections[41].participationQuota, 0.033287);
    assert.equal(Number(tenantSections.reduce((acc, s) => acc + s.participationQuota, 0).toFixed(6)), 1.0);
  });

  it('Demo seeding gate: disabled in production builds even if demo flag is set, enabled only with explicit non-production flag', () => {
    // Production builds must never seed
    assert.equal(isSectionalDemoSeedingEnabled({ PROD: true, VITE_ENABLE_DEMO_SEEDS: 'true' }, 'development'), false);
    assert.equal(isSectionalDemoSeedingEnabled({ MODE: 'production', VITE_DEMO_MODE: 'true' }, 'development'), false);
    assert.equal(isSectionalDemoSeedingEnabled({ VITE_ENABLE_DEMO_SEEDS: 'true' }, 'production'), false);

    // Non-production without explicit flag must not seed
    assert.equal(isSectionalDemoSeedingEnabled({ PROD: false, MODE: 'development' }, 'development'), false);

    // Non-production with explicit flag seeds
    assert.equal(
      isSectionalDemoSeedingEnabled({ PROD: false, MODE: 'development', VITE_ENABLE_DEMO_SEEDS: 'true' }, 'development'),
      true,
    );
    assert.equal(
      isSectionalDemoSeedingEnabled({ PROD: false, MODE: 'development', VITE_DEMO_MODE: 'true' }, 'development'),
      true,
    );
  });
});
