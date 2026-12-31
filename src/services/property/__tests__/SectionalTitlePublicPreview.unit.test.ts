/**
 * ============================================================
 * FILE: src/services/property/__tests__/SectionalTitlePublicPreview.unit.test.ts
 * PURPOSE:
 *   Unit tests for SectionalTitleService.getPublicSchemePreview() and
 *   calculateSectionalUnitRates() verifying sanitized guest preview output,
 *   statutory PQ sum integrity bands [0.9999, 1.0001], zero raw Deeds unit
 *   roster leakage, and MPRA Act 6 of 2004 s10(1)/s46 independent unit rates.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SectionalTitleService,
  STSMA_EUA_DISCLAIMER,
  PUBLIC_ROSTER_ACCESS_NOTICE,
} from '@/services/property/SectionalTitleService';
import { calculateSectionalUnitRates } from '@/services/property/sectionalUnitRates';
import type { ISectionalTitleRepository } from '@/db/sectionalTitleRepository';
import type { SectionalSchemeRecord, SectionalUnitRecord } from '@/types/sectionalTitle';

function createStubRepository(
  scheme: SectionalSchemeRecord | null,
  sections: SectionalUnitRecord[] = [],
): ISectionalTitleRepository {
  return {
    async getSchemeById() {
      return scheme;
    },
    async getSchemeByParentErf(parentErfId) {
      if (!scheme) return null;
      return parentErfId.toUpperCase() === scheme.parentErfId.toUpperCase() ? scheme : null;
    },
    async getSchemeByNumber(schemeNumber) {
      if (!scheme) return null;
      return schemeNumber.toUpperCase() === scheme.schemeNumber.toUpperCase() ? scheme : null;
    },
    async getSchemeOwnershipByNumber() {
      return null;
    },
    async getSchemeOwnershipByParentErf() {
      return null;
    },
    async getSchemeOwnershipByIdempotencyKey() {
      return null;
    },
    async getSectionsBySchemeId() {
      return sections;
    },
    async upsertSchemeWithSections() {
      return { schemeId: scheme?.id ?? 'stub' };
    },
    async deleteScheme() {
      return false;
    },
  };
}

const SAMPLE_SCHEME: SectionalSchemeRecord = {
  id: 'scheme-internal-uuid-1',
  schemeNumber: 'SS 124/2018',
  name: 'THE VERGE',
  parentErfId: 'WCPTC016000000000930000111',
  totalSections: 2,
  totalFloorAreaSqm: 180,
  registrationDate: '2018-06-15',
  status: 'REGISTERED',
  staS32_4AlteredQuota: false,
  tenantId: 'tenant-private-123',
  metadata: { internalDeedsRef: 'PRIVATE-DO-NOT-EXPOSE' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const BALANCED_SECTIONS: SectionalUnitRecord[] = [
  {
    id: 'sec-1',
    schemeId: 'scheme-internal-uuid-1',
    sectionNumber: 1,
    doorNumber: 'Unit 101',
    floorAreaM2: 90,
    participationQuota: 0.5,
    floorLevel: '1',
    useType: 'residential',
    exclusiveUseAreas: [
      {
        id: 'eua-1',
        sectionId: 'sec-1',
        euaType: 'parking',
        euaIdentifier: 'P1',
        floorAreaM2: 14,
        statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
      },
    ],
  },
  {
    id: 'sec-2',
    schemeId: 'scheme-internal-uuid-1',
    sectionNumber: 2,
    doorNumber: 'Unit 102',
    floorAreaM2: 90,
    participationQuota: 0.5,
    floorLevel: '2',
    useType: 'residential',
    exclusiveUseAreas: [],
  },
];

describe('SectionalTitleService.getPublicSchemePreview', () => {
  it('returns sanitized scheme summary with BALANCED PQ status and zero unit roster rows or tenant PII', async () => {
    const service = new SectionalTitleService(createStubRepository(SAMPLE_SCHEME, BALANCED_SECTIONS));
    const result = await service.getPublicSchemePreview({
      parentErfId: 'WCPTC016000000000930000111',
      unitValuationZar: 2_400_000,
    });

    assert.equal(result.hasSectionalScheme, true);
    assert.ok(result.scheme);
    assert.equal(result.scheme.schemeNumber, 'SS 124/2018');
    assert.equal(result.scheme.name, 'THE VERGE');
    assert.equal(result.scheme.status, 'REGISTERED');
    assert.equal(result.scheme.totalSections, 2);
    assert.equal(result.scheme.pqSum, 1);
    assert.equal(result.scheme.pqIntegrityStatus, 'BALANCED');
    assert.equal(result.euaDisclaimer, STSMA_EUA_DISCLAIMER);
    assert.equal(result.rosterAccessNotice, PUBLIC_ROSTER_ACCESS_NOTICE);
    assert.ok(result.ratesEstimate);
    assert.equal(result.ratesEstimate.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.ok(typeof result.ratesEstimate.monthlyRatesZar === 'number' && result.ratesEstimate.monthlyRatesZar > 0);

    // Strictly verify zero raw unit roster fields, tenantId, internal IDs, or metadata leak
    const serialized = JSON.stringify(result);
    assert.equal('units' in result, false);
    assert.equal('sections' in result, false);
    assert.equal('tenantId' in result.scheme, false);
    assert.equal('id' in result.scheme, false);
    assert.equal('metadata' in result.scheme, false);
    assert.equal(serialized.includes('Unit 101'), false);
    assert.equal(serialized.includes('tenant-private-123'), false);
    assert.equal(serialized.includes('PRIVATE-DO-NOT-EXPOSE'), false);
  });

  it('flags PQ_SUM_INTEGRITY_VIOLATION when PQ sum falls outside [0.9999, 1.0001]', async () => {
    const unbalancedSections: SectionalUnitRecord[] = [
      { ...BALANCED_SECTIONS[0], participationQuota: 0.45 },
      { ...BALANCED_SECTIONS[1], participationQuota: 0.45 },
    ];
    const service = new SectionalTitleService(createStubRepository(SAMPLE_SCHEME, unbalancedSections));
    const result = await service.getPublicSchemePreview({ schemeNumber: 'SS 124/2018' });

    assert.equal(result.hasSectionalScheme, true);
    assert.ok(result.scheme);
    assert.equal(result.scheme.pqSum, 0.9);
    assert.equal(result.scheme.pqIntegrityStatus, 'PQ_SUM_INTEGRITY_VIOLATION');
  });

  it('returns hasSectionalScheme=false with STSMA disclaimer when no scheme matches', async () => {
    const service = new SectionalTitleService(createStubRepository(null, []));
    const result = await service.getPublicSchemePreview({ parentErfId: '99999' });

    assert.equal(result.hasSectionalScheme, false);
    assert.equal(result.scheme, null);
    assert.equal(result.euaDisclaimer, STSMA_EUA_DISCLAIMER);
  });
});

describe('calculateSectionalUnitRates (MPRA s10(1) & s46)', () => {
  it('returns PENDING with null rates when no independent unit valuation is supplied', () => {
    const res = calculateSectionalUnitRates(null);
    assert.equal(res.ratesProvenance, 'PENDING');
    assert.equal(res.monthlyRatesZar, null);
    assert.equal(res.statutoryExemptionZar, null);
    assert.equal(res.ratesEstimate, null);
  });

  it('computes positive monthly rates via coctFY2025 for a valid independent residential unit valuation', () => {
    const res = calculateSectionalUnitRates(2_400_000, 'Single Residential 1');
    assert.equal(res.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.equal(res.valuationZar, 2_400_000);
    assert.ok(typeof res.monthlyRatesZar === 'number' && res.monthlyRatesZar > 0);
    assert.ok(typeof res.statutoryExemptionZar === 'number' && res.statutoryExemptionZar > 0);
  });
});
