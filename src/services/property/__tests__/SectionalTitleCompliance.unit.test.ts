/**
 * ============================================================
 * FILE: src/services/property/__tests__/SectionalTitleCompliance.unit.test.ts
 * PURPOSE:
 *   Statutory compliance unit tests for MPRA Act 6 of 2004 s10(1)/s46
 *   fail-closed unit valuation, STA 95 of 1986 s32 PQ sum alignment
 *   ([0.9999, 1.0001]), STSMA Act 8 of 2011 s10(7)(a)/(b) EUA origin &
 *   disclaimer, and zero runtime demo seeding in production AuthContext.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  SectionalTitleService,
  STSMA_EUA_DISCLAIMER,
} from '@/services/property/SectionalTitleService';
import { SectionalTitleIngestService } from '@/services/property/SectionalTitleIngestService';
import type {
  ISectionalTitleRepository,
  SchemeOwnershipRef,
  TenantQueryOptions,
} from '@/db/sectionalTitleRepository';
import type {
  SectionalSchemeRecord,
  SectionalTitleIngestPayload,
  SectionalUnitRecord,
} from '@/types/sectionalTitle';
import { buildTheVergeDevFixture } from '../../../../scripts/seed-sectional-title-demo';

class InMemorySectionalTitleRepository implements ISectionalTitleRepository {
  private schemes = new Map<string, SectionalSchemeRecord>();
  private sectionsByScheme = new Map<string, SectionalUnitRecord[]>();
  private idempotencyIndex = new Map<string, string>();

  async getSchemeById(
    id: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const scheme = this.schemes.get(id) ?? null;
    if (!scheme) return null;
    if (tenantId) return scheme.tenantId === tenantId ? scheme : null;
    if (options?.allowSuperAdmin) return scheme.tenantId === 'system' ? null : scheme;
    return null;
  }

  async getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const target = parentErfId.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.parentErfId.toUpperCase() !== target) continue;
      if (tenantId && scheme.tenantId === tenantId) return scheme;
      if (!tenantId && options?.allowSuperAdmin && scheme.tenantId !== 'system') return scheme;
    }
    return null;
  }

  async getSchemeByNumber(
    schemeNumber: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const target = schemeNumber.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.schemeNumber.toUpperCase() !== target) continue;
      if (tenantId && scheme.tenantId === tenantId) return scheme;
      if (!tenantId && options?.allowSuperAdmin && scheme.tenantId !== 'system') return scheme;
    }
    return null;
  }

  async getSchemeOwnershipByNumber(schemeNumber: string): Promise<SchemeOwnershipRef | null> {
    const target = schemeNumber.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.schemeNumber.toUpperCase() === target) {
        return { id: scheme.id, tenantId: scheme.tenantId ?? '' };
      }
    }
    return null;
  }

  async getSchemeOwnershipByParentErf(parentErfId: string): Promise<SchemeOwnershipRef | null> {
    const target = parentErfId.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.parentErfId.toUpperCase() === target) {
        return { id: scheme.id, tenantId: scheme.tenantId ?? '' };
      }
    }
    return null;
  }

  async getSchemeOwnershipByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<SchemeOwnershipRef | null> {
    const schemeId = this.idempotencyIndex.get(idempotencyKey);
    if (!schemeId) return null;
    const scheme = this.schemes.get(schemeId);
    return scheme ? { id: scheme.id, tenantId: scheme.tenantId ?? '' } : null;
  }

  async getSectionsBySchemeId(
    schemeId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalUnitRecord[]> {
    const scheme = await this.getSchemeById(schemeId, tenantId, options);
    if (!scheme) return [];
    return this.sectionsByScheme.get(schemeId) ?? [];
  }

  async upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    units: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<{ schemeId: string; sectionsCount: number }> {
    this.schemes.set(scheme.id, scheme);
    this.sectionsByScheme.set(scheme.id, units);
    if (idempotencyKey) {
      this.idempotencyIndex.set(idempotencyKey, scheme.id);
    }
    return { schemeId: scheme.id, sectionsCount: units.length };
  }

  async deleteScheme(id: string, tenantId: string): Promise<boolean> {
    const existing = this.schemes.get(id);
    if (!existing || existing.tenantId !== tenantId) return false;
    this.schemes.delete(id);
    this.sectionsByScheme.delete(id);
    return true;
  }
}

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
          municipalRollYear: 2025,
          valuationSource: 'COCT_GV2025_ROLL',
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
  let repo: InMemorySectionalTitleRepository;
  let service: SectionalTitleService;
  let ingestService: SectionalTitleIngestService;

  beforeEach(() => {
    repo = new InMemorySectionalTitleRepository();
    service = new SectionalTitleService(repo);
    ingestService = new SectionalTitleIngestService(repo);
  });

  it('MPRA s10(1)/s46: getUnitsByScheme returns PENDING and null rates when unit lacks municipal valuation', async () => {
    const res = await ingestService.ingestScheme(makePayload());
    const detail = await service.getUnitsByScheme(res.schemeId, {
      tenantId: 'tenant-compliance-test',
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
    const pending = service.calculateUnitRates(null, 'Single Residential 1');
    assert.equal(pending.ratesProvenance, 'PENDING');
    assert.equal(pending.valuationZar, null);
    assert.equal(pending.monthlyRatesZar, null);
    assert.equal(pending.statutoryExemptionZar, null);
    assert.equal(pending.ratesEstimate, null);

    const zeroExplicit = service.calculateUnitRates(0, 'Single Residential 1');
    assert.equal(zeroExplicit.ratesProvenance, 'PENDING');
    assert.equal(zeroExplicit.valuationZar, null);

    const explicit = service.calculateUnitRates(2_500_000, 'Single Residential 1');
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
      (err: Error & { code?: string; pqSum?: number }) => {
        assert.equal(err.code, 'PQ_SUM_INTEGRITY_VIOLATION');
        assert.equal(err.pqSum, 1.0005);
        assert.ok(!String(err.message).includes('0.9990'), 'must not cite removed [0.9990, 1.0010] window');
        assert.ok(String(err.message).includes('[0.9999, 1.0001]'));
        return true;
      },
    );
  });

  it('STA s32 / PostgreSQL parity: ingestScheme flags draft scheme outside [0.9999, 1.0001] as PQ_SUM_INTEGRITY_VIOLATION', async () => {
    const draftPayload = makePayload(
      {},
      [
        { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.6, useType: 'residential' },
        { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
      ],
      'DRAFT',
    );

    const res = await ingestService.ingestScheme(draftPayload);
    assert.equal(res.success, true);
    assert.equal(res.pqIntegrityStatus, 'PQ_SUM_INTEGRITY_VIOLATION');
  });

  it('STA s32 / PostgreSQL parity: ingestScheme accepts pqSum 1.00008 within [0.9999, 1.0001] as PQ_ROUNDING_DISCREPANCY', async () => {
    const roundingPayload = makePayload({}, [
      { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.50004, useType: 'residential' },
      { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.50004, useType: 'residential' },
    ]);

    const res = await ingestService.ingestScheme(roundingPayload);
    assert.equal(res.success, true);
    assert.equal(res.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');

    const detail = await service.getUnitsByScheme(res.schemeId, { tenantId: 'tenant-compliance-test' });
    assert.ok(detail);
    assert.equal(detail.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');
  });

  it('STSMA s10(7): ingestScheme defaults unspecified EUA statutoryOrigin to BODY_CORPORATE_RULE_UNRECORDED and preserves NOTARIAL_DEED_OF_CESSION', async () => {
    const res = await ingestService.ingestScheme(makePayload());
    const sections = await repo.getSectionsBySchemeId(res.schemeId, 'tenant-compliance-test');
    assert.equal(sections[0].exclusiveUseAreas[0].statutoryOrigin, 'BODY_CORPORATE_RULE_UNRECORDED');
    assert.equal(sections[1].exclusiveUseAreas[0].statutoryOrigin, 'NOTARIAL_DEED_OF_CESSION');
  });

  it('STSMA s10(7)(a) & s10(7)(b): STSMA_EUA_DISCLAIMER cites both Management Rules and Conduct Rules', () => {
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Management Rules'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(a)'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Conduct Rules'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(b)'));
  });

  it('THE VERGE dev CLI fixture: sums to 3605.0 m2 and follows STA s32(1) PQs', () => {
    const fixture = buildTheVergeDevFixture('tenant-demo-check');
    assert.equal(fixture.dataPayload.scheme.totalFloorAreaSqm, 3605.0);
    const sections = fixture.dataPayload.sections;
    assert.equal(sections.reduce((acc, s) => acc + s.floorAreaM2, 0), 3605.0);
    assert.equal(sections[41].participationQuota, 0.0333);
    assert.equal(Number(sections.reduce((acc, s) => acc + s.participationQuota, 0).toFixed(6)), 1.0);
  });

  it('Demo seeding removal: AuthContext never seeds synthetic sectional-title data and SectionalTitleStore is removed', () => {
    assert.equal(
      existsSync(new URL('../SectionalTitleStore.ts', import.meta.url)),
      false,
      'legacy in-memory SectionalTitleStore.ts must remain removed',
    );
    const authSrc = readFileSync(new URL('../../../contexts/AuthContext.tsx', import.meta.url), 'utf8');
    assert.ok(!authSrc.includes('seedDemoForTenant'), 'AuthContext must not call seedDemoForTenant');
  });
});
