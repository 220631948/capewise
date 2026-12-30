/**
 * ============================================================
 * FILE: scripts/strata_due_diligence_workbench.test.ts
 * PURPOSE:
 *   End-to-end unit and integration tests for the Live Strata
 *   Due-Diligence Workbench:
 *   - PostgreSQL persistence adapter & server-restart survival
 *   - Strict tenant_id isolation across async reads/writes
 *   - CSV/JSON PQ schedule parser + POPIA PII scrubbing
 *   - PQ sum tolerance validation ([0.9990, 1.0010])
 *   - Per-EUA statutoryOrigin persistence & STSMA Section 10 disclaimer
 *   - Body Corporate levy + CSOS 10-year reserve (STSMA Reg 2) + CoCT FY2025 rates
 *   - Strata Buyer Pack dossier model & A4 vector PDF export (Section 6)
 *
 * RESPONSIBILITIES:
 *   Verify every contract required for production live Strata Due-Diligence
 *   without relying on live PostgreSQL credentials in CI.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionalTitleIngestService } from '../src/services/property/SectionalTitleIngestService.ts';
import { SectionalTitleService } from '../src/services/property/SectionalTitleService.ts';
import {
  calculateUnitHoldingCosts,
  computePqIntegrity,
  STSMA_EUA_DISCLAIMER,
  STRATA_BUDGET_ADVISORY_LABEL,
} from '../src/services/property/sectionalTitleMath.ts';
import { parseSectionalScheduleInput } from '../src/services/property/sectionalTitleParser.ts';
import { coctFY2025 } from '../src/services/SpatialComputationService.ts';
import { buildStrataSection } from '../src/services/dossierModel.ts';
import { PropertyPDFReport } from '../src/components/report/PropertyPDFReport.tsx';
import { buildPropertyReportPdfBytes } from '../src/services/pdf/propertyReportPdfBuilder.ts';
import type {
  ISectionalTitleRepository,
  SchemeOwnershipRef,
  TenantQueryOptions,
} from '../src/db/sectionalTitleRepository.ts';
import type {
  SectionalSchemeRecord,
  SectionalTitleIngestPayload,
  SectionalUnitRecord,
} from '../src/types/sectionalTitle.ts';

/**
 * In-memory PostgreSQL repository simulator that persists across fresh
 * service instances (simulating a full server restart).
 */
function createRestartableRepository(): ISectionalTitleRepository {
  const schemes = new Map<string, SectionalSchemeRecord>();
  const sectionsByScheme = new Map<string, SectionalUnitRecord[]>();
  const idempotencyKeys = new Map<string, string>();

  const matchesTenant = (
    scheme: SectionalSchemeRecord,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): boolean => {
    const clean = (tenantId ?? '').trim();
    if (clean) return scheme.tenantId === clean;
    if (options?.allowSuperAdmin) return scheme.tenantId !== 'system';
    return false;
  };

  return {
    async getSchemeById(
      id: string,
      tenantId?: string,
      options?: TenantQueryOptions,
    ): Promise<SectionalSchemeRecord | null> {
      const s = schemes.get(id);
      if (!s || !matchesTenant(s, tenantId, options)) return null;
      return { ...s };
    },
    async getSchemeByParentErf(
      parentErfId: string,
      tenantId?: string,
      options?: TenantQueryOptions,
    ): Promise<SectionalSchemeRecord | null> {
      const clean = parentErfId.trim().toUpperCase();
      for (const s of schemes.values()) {
        if (s.parentErfId.trim().toUpperCase() === clean && matchesTenant(s, tenantId, options)) {
          return { ...s };
        }
      }
      return null;
    },
    async getSchemeByNumber(
      schemeNumber: string,
      tenantId?: string,
      options?: TenantQueryOptions,
    ): Promise<SectionalSchemeRecord | null> {
      const clean = schemeNumber.trim().toUpperCase();
      for (const s of schemes.values()) {
        if (s.schemeNumber.trim().toUpperCase() === clean && matchesTenant(s, tenantId, options)) {
          return { ...s };
        }
      }
      return null;
    },
    async getSchemeOwnershipByNumber(schemeNumber: string): Promise<SchemeOwnershipRef | null> {
      const clean = schemeNumber.trim().toUpperCase();
      for (const s of schemes.values()) {
        if (s.schemeNumber.trim().toUpperCase() === clean) {
          return { id: s.id, tenantId: s.tenantId ?? '' };
        }
      }
      return null;
    },
    async getSchemeOwnershipByParentErf(parentErfId: string): Promise<SchemeOwnershipRef | null> {
      const clean = parentErfId.trim().toUpperCase();
      for (const s of schemes.values()) {
        if (s.parentErfId.trim().toUpperCase() === clean) {
          return { id: s.id, tenantId: s.tenantId ?? '' };
        }
      }
      return null;
    },
    async getSchemeOwnershipByIdempotencyKey(key: string): Promise<SchemeOwnershipRef | null> {
      const id = idempotencyKeys.get(key);
      if (!id) return null;
      const s = schemes.get(id);
      return s ? { id: s.id, tenantId: s.tenantId ?? '' } : null;
    },
    async getSectionsBySchemeId(
      schemeId: string,
      tenantId?: string,
      options?: TenantQueryOptions & { limit?: number; offset?: number },
    ): Promise<SectionalUnitRecord[]> {
      const s = schemes.get(schemeId);
      if (!s || !matchesTenant(s, tenantId, options)) return [];
      const rows = (sectionsByScheme.get(schemeId) ?? []).map((unit) => ({
        ...unit,
        exclusiveUseAreas: unit.exclusiveUseAreas.map((eua) => ({ ...eua })),
      }));
      if (options?.limit !== undefined && options.limit > 0) {
        const offset = options.offset && options.offset > 0 ? options.offset : 0;
        return rows.slice(offset, offset + options.limit);
      }
      return rows;
    },
    async upsertSchemeWithSections(
      scheme: SectionalSchemeRecord,
      sections: SectionalUnitRecord[],
      idempotencyKey?: string,
    ): Promise<{ schemeId: string }> {
      schemes.set(scheme.id, { ...scheme });
      sectionsByScheme.set(
        scheme.id,
        sections.map((u) => ({
          ...u,
          exclusiveUseAreas: u.exclusiveUseAreas.map((e) => ({ ...e })),
        })),
      );
      if (idempotencyKey) {
        idempotencyKeys.set(idempotencyKey, scheme.id);
      }
      return { schemeId: scheme.id };
    },
    async deleteScheme(id: string, tenantId: string): Promise<boolean> {
      const s = schemes.get(id);
      if (!s || s.tenantId !== tenantId) return false;
      schemes.delete(id);
      sectionsByScheme.delete(id);
      return true;
    },
  };
}

describe('Strata Due-Diligence Workbench', () => {
  it('1. Persists ingested scheme, sections, and per-EUA statutoryOrigin across simulated server restart with strict tenant isolation', async () => {
    const sharedRepo = createRestartableRepository();

    // Server instance 1: ingest scheme for tenant-alpha
    const ingest1 = new SectionalTitleIngestService(sharedRepo);

    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 402/2024',
      parentErfId: '1842',
      tenantId: 'tenant-alpha',
      idempotencyKey: 'workbench-test-clifton-ridge-2024',
      provenance: 'DEEDS_OFFICE_OFFICIAL',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 402/2024',
          name: 'Clifton Ridge Sectional Scheme',
          parentErfId: '1842',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2024-06-01',
          status: 'REGISTERED',
        },
        sections: [
          {
            sectionNumber: 1,
            doorNumber: '101',
            floorAreaM2: 110,
            participationQuota: 0.55,
            useType: 'residential',
            valuationZar: 4_500_000,
            exclusiveUseAreas: [
              {
                euaType: 'parking',
                euaIdentifier: 'P01',
                floorAreaM2: 18,
                statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
              },
              {
                euaType: 'balcony',
                euaIdentifier: 'B01',
                floorAreaM2: 24,
                statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED',
              },
            ],
          },
          {
            sectionNumber: 2,
            doorNumber: '102',
            floorAreaM2: 90,
            participationQuota: 0.45,
            useType: 'residential',
            valuationZar: 3_600_000,
            exclusiveUseAreas: [
              {
                euaType: 'parking',
                euaIdentifier: 'P02',
                floorAreaM2: 16,
              },
            ],
          },
        ],
      },
    };

    const result = await ingest1.ingestScheme(payload);
    assert.equal(result.pqIntegrityStatus, 'BALANCED');
    assert.equal(result.sectionsCount, 2);

    // Server instance 2 (fresh service instance backed by same repository = restart)
    const service2 = new SectionalTitleService(sharedRepo);

    const schemeAlpha = await service2.getSchemeByParentErf('1842', 'tenant-alpha');
    assert.equal(schemeAlpha.hasSectionalScheme, true, 'ingested scheme must survive server restart');
    assert.ok(schemeAlpha.scheme);
    assert.equal(schemeAlpha.scheme.schemeNumber, 'SS 402/2024');

    const crossTenant = await service2.getSchemeByParentErf('1842', 'tenant-beta');
    assert.equal(crossTenant.hasSectionalScheme, false, 'tenant-beta must never see tenant-alpha scheme');

    const detail = await service2.getUnitsByScheme(schemeAlpha.scheme.id, {
      tenantId: 'tenant-alpha',
    });
    assert.ok(detail);
    assert.equal(detail.units.length, 2);
    assert.equal(detail.pqIntegrityStatus, 'BALANCED');
    assert.equal(detail.euaDisclaimer, STSMA_EUA_DISCLAIMER);

    const sec1 = detail.units.find((s) => s.sectionNumber === 1);
    assert.ok(sec1);
    const deedEua = sec1.exclusiveUseAreas.find((e) => e.euaIdentifier === 'P01');
    const ruleEua = sec1.exclusiveUseAreas.find((e) => e.euaIdentifier === 'B01');
    assert.equal(deedEua?.statutoryOrigin, 'NOTARIAL_DEED_OF_CESSION');
    assert.equal(ruleEua?.statutoryOrigin, 'BODY_CORPORATE_RULE_UNRECORDED');

    // Cross-tenant unit read must return null
    const crossUnits = await service2.getUnitsByScheme(schemeAlpha.scheme.id, {
      tenantId: 'tenant-beta',
    });
    assert.equal(crossUnits, null);
  });

  it('2. CSV and JSON PQ schedule parser scrubs POPIA PII and validates PQ sum tolerance', () => {
    const csvWithPii = [
      'sectionNumber,doorNumber,floorAreaM2,participationQuota,useType,valuationZar,euaIdentifier,euaType,euaFloorAreaM2,euaStatutoryOrigin,ownerName,idNumber,email,cellPhone',
      '1,101,100,0.6000,residential,2500000,P01,parking,15,NOTARIAL_DEED_OF_CESSION,Jane Doe,8501015009087,jane@example.com,0821234567',
      '2,102,67,0.40008,residential,1800000,B02,balcony,10,BODY_CORPORATE_RULE_UNRECORDED,John Smith,9002025009088,john@example.com,0839876543',
    ].join('\n');

    const parsed = parseSectionalScheduleInput(csvWithPii, {
      schemeNumber: 'SS 118/2023',
      name: 'Sea Point Palms',
      parentErfId: '1029',
      registrationDate: '2023-09-12',
    }, 'csv');

    assert.equal(parsed.valid, true);
    assert.ok(parsed.payload);
    assert.equal(parsed.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');
    assert.ok(parsed.scrubbedPiiFieldCount >= 4, 'must scrub POPIA PII fields');

    const serialized = JSON.stringify(parsed.payload);
    assert.ok(!serialized.includes('Jane Doe'), 'ownerName must be stripped');
    assert.ok(!serialized.includes('8501015009087'), 'idNumber must be stripped');
    assert.ok(!serialized.includes('jane@example.com'), 'email must be stripped');
    assert.ok(!serialized.includes('0821234567'), 'cellPhone must be stripped');
    assert.equal(
      parsed.payload.dataPayload.sections[1].exclusiveUseAreas?.[0]?.statutoryOrigin,
      'BODY_CORPORATE_RULE_UNRECORDED',
    );

    // Out-of-tolerance PQ sum must fail validation
    const invalidJson = JSON.stringify({
      sections: [
        { sectionNumber: 1, floorAreaM2: 80, participationQuota: 0.4, useType: 'residential' },
        { sectionNumber: 2, floorAreaM2: 80, participationQuota: 0.4, useType: 'residential' },
      ],
    });
    const invalidParsed = parseSectionalScheduleInput(invalidJson, {
      schemeNumber: 'SS 118/2023',
      name: 'Broken PQ Scheme',
      parentErfId: '1029',
    }, 'json');
    assert.equal(invalidParsed.valid, false);
    assert.equal(invalidParsed.pqIntegrityStatus, 'PQ_SUM_INTEGRITY_VIOLATION');
    assert.ok(
      invalidParsed.errors.some(
        (e) => e.toLowerCase().includes('participation quota') || e.toLowerCase().includes('pq'),
      ),
      `must surface actionable PQ sum error, got: ${invalidParsed.errors.join('; ')}`,
    );
  });

  it('3. Body Corporate levy + CSOS 10-year reserve + special levy combines accurately with canonical coctFY2025() rates', () => {
    const pq = 0.05; // 5% PQ
    const unitValuationZar = 2_400_000;
    const expectedMonthlyRates = Math.round(coctFY2025(unitValuationZar, 'Single Residential 1').monthlyPropertyRatesZar * 100) / 100;

    const breakdown = calculateUnitHoldingCosts(
      pq,
      {
        annualAdminBudgetZar: 1_200_000, // R 5,000 / mo at 5% PQ
        annualReserveTargetZar: 360_000, // R 1,500 / mo at 5% PQ
        specialLevyTotalZar: 240_000, // R 1,000 / mo over 12 months at 5% PQ
        specialLevyMonths: 12,
      },
      {
        explicitUnitValuationZar: unitValuationZar,
        zoning: 'Single Residential 1',
      },
    );

    assert.equal(breakdown.monthlyAdminLevyZar, 5000);
    assert.equal(breakdown.monthlyReserveContributionZar, 1500);
    assert.equal(breakdown.monthlySpecialLevyZar, 1000);
    assert.equal(breakdown.totalMonthlyLevyZar, 7500);
    assert.equal(breakdown.monthlyMunicipalRatesZar, expectedMonthlyRates);
    assert.equal(
      breakdown.combinedMonthlyHoldingCostZar,
      Math.round((7500 + expectedMonthlyRates) * 100) / 100,
    );
    assert.equal(breakdown.advisoryLabel, STRATA_BUDGET_ADVISORY_LABEL);

    // When municipal valuation is absent, combinedMonthlyHoldingCostZar must be null (no invented rates)
    const noValBreakdown = calculateUnitHoldingCosts(
      pq,
      {
        annualAdminBudgetZar: 1_200_000,
        annualReserveTargetZar: 0,
      },
      {
        explicitUnitValuationZar: null,
        parentValuationZar: null,
        zoning: 'Single Residential 1',
      },
    );
    assert.equal(noValBreakdown.monthlyMunicipalRatesZar, null);
    assert.equal(noValBreakdown.combinedMonthlyHoldingCostZar, null);
  });

  it('4. computePqIntegrity classifies BALANCED, PQ_ROUNDING_DISCREPANCY, and PQ_SUM_INTEGRITY_VIOLATION accurately', () => {
    assert.equal(
      computePqIntegrity([{ participationQuota: 0.5 }, { participationQuota: 0.5 }]).pqIntegrityStatus,
      'BALANCED',
    );
    assert.equal(
      computePqIntegrity([{ participationQuota: 0.5 }, { participationQuota: 0.50008 }]).pqIntegrityStatus,
      'PQ_ROUNDING_DISCREPANCY',
    );
    assert.equal(
      computePqIntegrity([{ participationQuota: 0.5 }, { participationQuota: 0.45 }]).pqIntegrityStatus,
      'PQ_SUM_INTEGRITY_VIOLATION',
    );
  });

  it('5. Strata Buyer Pack dossier model, PropertyPDFReport Section 6, and A4 PDF builder produce valid output without inventing missing values', async () => {
    const properties: Record<string, unknown> = {
      erfNumber: '1029',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      extentSqm: 1250,
      lastValuation: 25_000_000,
      sectionalScheme: {
        id: 'scheme-bp-1',
        schemeNumber: 'SS 124/2018',
        name: 'Sea Point Promenade Court',
        parentErfId: '1029',
        totalSections: 2,
        totalFloorAreaSqm: 200,
        registrationDate: '2018-04-10',
        status: 'REGISTERED',
        provenance: 'TENANT_INGESTED_PLAN',
        pqSum: 1.0,
        pqIntegrityStatus: 'BALANCED',
        sections: [
          {
            id: 'unit-bp-1',
            schemeId: 'scheme-bp-1',
            sectionNumber: 1,
            doorNumber: '101',
            floorAreaM2: 120,
            participationQuota: 0.6,
            floorLevel: '1',
            useType: 'residential',
            valuationZar: 3_200_000,
            exclusiveUseAreas: [
              {
                id: 'eua-1',
                euaType: 'parking',
                euaIdentifier: 'P01',
                floorAreaM2: 15,
                statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
              },
              {
                id: 'eua-2',
                euaType: 'balcony',
                euaIdentifier: 'B01',
                floorAreaM2: 18,
                statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED',
              },
            ],
          },
        ],
      },
    };

    const strata = buildStrataSection(properties, {
      selectedUnitId: 'unit-bp-1',
      budgetInputs: {
        annualAdminBudgetZar: 600_000,
        annualReserveTargetZar: 180_000,
      },
    });
    assert.ok(strata);
    assert.equal(strata.schemeNumber, 'SS 124/2018');
    assert.equal(strata.pqIntegrityStatus, 'BALANCED');
    assert.equal(strata.selectedUnit?.holdingCosts.monthlyAdminLevyZar, 30000);
    assert.equal(strata.selectedUnit?.holdingCosts.monthlyReserveContributionZar, 9000);
    assert.equal(strata.selectedUnit?.exclusiveUseAreas[1].isUnrecordedRule, true);

    // SSR markup of PropertyPDFReport must include Section 6 and STSMA Section 10 disclaimer
    const html = renderToStaticMarkup(
      React.createElement(PropertyPDFReport, {
        properties,
        lngLat: [18.387, -33.916],
        strataUnitId: 'unit-bp-1',
        strataBudgetInputs: {
          annualAdminBudgetZar: 600_000,
          annualReserveTargetZar: 180_000,
        },
      }),
    );
    assert.ok(html.includes('6. Sectional Title'), 'PropertyPDFReport must render Section 6');
    assert.ok(html.includes('SS 124/2018'), 'PropertyPDFReport must include scheme number');
    assert.ok(
      html.includes('BODY_CORPORATE_RULE_UNRECORDED'),
      'PropertyPDFReport must flag unrecorded EUA rules',
    );
    assert.ok(
      html.includes('Section 10(7)(a) of the Sectional Titles Schemes Management Act'),
      'PropertyPDFReport must include STSMA Section 10 disclaimer',
    );

    // Vector A4 PDF bytes generation must succeed and start with %PDF-
    const pdfBytes = await buildPropertyReportPdfBytes({
      properties,
      lngLat: [18.387, -33.916],
      strataUnitId: 'unit-bp-1',
      strataBudgetInputs: {
        annualAdminBudgetZar: 600_000,
        annualReserveTargetZar: 180_000,
      },
    });
    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 2000, 'PDF must contain substantial rendered vector content');
    const header = new TextDecoder('ascii').decode(pdfBytes.slice(0, 5));
    assert.equal(header, '%PDF-', 'output must be valid PDF bytes');
  });
});
