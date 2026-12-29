/**
 * ============================================================
 * FILE: src/services/planning/__tests__/CoctDevelopmentChargesService.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit and regression test suite for the canonical six-service
 *   City of Cape Town Development Charges (DC) engine, suburb-aware
 *   InfrastructureDemandService, ConsolidationYieldService DC linkage, and
 *   vector PDF Development Charges schedule rendering.
 *
 * RESPONSIBILITIES:
 *   - Verify all six statutory engineering services (Roads, Stormwater, Water,
 *     Sewerage, Solid Waste, Public Transport / Community Facilities)
 *   - Verify baseline-vs-proposed credit and zero-delta flooring
 *   - Verify residential and non-residential GLA calculations
 *   - Verify Subsidized, Affordable Housing, and SSRU exemption rules
 *   - Verify 1 July financial year tariff switching and escalation comparison
 *   - Verify zero hardcoded Retreat/Cafda baselines or bottleneck strings
 *   - Verify ConsolidationYieldService attaches six-service DC estimate
 *   - Verify vector PDF export (standalone & dossier) has zero margin/footer
 *     overflow and zero WinAnsi sanitization failures
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit/regression suite run by npm run test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  COCT_DC_SERVICE_KEYS,
  CoctDevelopmentChargesService,
} from '../CoctDevelopmentChargesService';
import { InfrastructureDemandService } from '../InfrastructureDemandService';
import { ConsolidationYieldService } from '../../permitwise/ConsolidationYieldService';
import { FeasibilityDossierService } from '../../permitwise/FeasibilityDossierService';
import {
  buildDevelopmentChargesPdf,
  buildDossierPdfFromPayload,
} from '../../dossierPdfService';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '../../pdf/pdfDocumentEngine';
import type { ErfRecord } from '../../../types/spatial';

describe('CoCT Six-Service Development Charges Engine', () => {
  it('computes itemized rand values across all six statutory services for mixed-use development', () => {
    const result = CoctDevelopmentChargesService.calculate(
      {
        financialYear: '2025/26',
        suburb: 'Claremont',
        erfNumber: '1029',
        zoningCode: 'MU1',
        baseline: {
          residential: { single_residential: 1 },
        },
        proposed: {
          residential: { flats: 12 },
          nonResidentialGlaM2: { retail: 350, office: 200 },
        },
      },
      '2026-01-15T10:00:00.000Z',
    );

    assert.equal(result.tariffVersion, 'COCT-DC-2025.07');
    assert.equal(result.effectiveDate, '2025-07-01');
    assert.equal(result.isProjectedSchedule, false);
    assert.ok(result.policyReference.includes('MPBL Item 139'));
    assert.ok(result.statutoryDisclaimer.includes('MPBL'));
    assert.equal(result.services.length, 6);

    const keys = result.services.map((s) => s.serviceKey);
    assert.deepEqual(keys, [...COCT_DC_SERVICE_KEYS]);

    for (const svc of result.services) {
      assert.ok(svc.proposedChargeZar > 0, `${svc.serviceKey} proposed charge should be positive`);
      assert.ok(svc.baselineCreditZar > 0, `${svc.serviceKey} baseline credit should be positive`);
      assert.ok(svc.netBeforeExemptionsZar > 0, `${svc.serviceKey} net charge should be positive`);
      assert.equal(
        Number((svc.proposedChargeZar - svc.baselineCreditZar).toFixed(2)),
        svc.netBeforeExemptionsZar,
      );
    }

    const sumOfServices = Number(
      result.services.reduce((acc, s) => acc + s.netBeforeExemptionsZar, 0).toFixed(2),
    );
    assert.equal(result.grossChargeZar, sumOfServices);
    assert.equal(result.netPayableZar, result.grossChargeZar);
    assert.equal(result.deltaSummary.baselineResidentialUnits, 1);
    assert.equal(result.deltaSummary.proposedResidentialUnits, 12);
    assert.equal(result.deltaSummary.netAdditionalResidentialUnits, 11);
    assert.equal(result.deltaSummary.netAdditionalNonResidentialGlaM2, 550);
  });

  it('credits existing lawful baseline rights and floors negative/zero deltas at R 0', () => {
    const result = CoctDevelopmentChargesService.calculate({
      financialYear: '2025/26',
      suburb: 'Sea Point',
      baseline: {
        residential: { flats: 10 },
        nonResidentialGlaM2: { office: 500 },
      },
      proposed: {
        residential: { flats: 6 },
        nonResidentialGlaM2: { office: 300 },
      },
    });

    assert.equal(result.grossChargeZar, 0);
    assert.equal(result.netPayableZar, 0);
    assert.equal(result.deltaSummary.zeroDeltaFloored, true);
    assert.equal(result.deltaSummary.netAdditionalResidentialUnits, 0);
    assert.equal(result.deltaSummary.netAdditionalNonResidentialGlaM2, 0);
    for (const svc of result.services) {
      assert.equal(svc.netBeforeExemptionsZar, 0);
    }
  });

  it('applies SSRU, Affordable Housing, and Subsidized Housing exemptions accurately with itemized deductions', () => {
    const baseInput = {
      financialYear: '2025/26' as const,
      suburb: 'Woodstock',
      baseline: { residential: { single_residential: 1 } },
      proposed: {
        residential: { single_residential: 1, second_third_dwelling: 2 },
        nonResidentialGlaM2: { retail: 100 },
      },
    };

    const noExemption = CoctDevelopmentChargesService.calculate(baseInput);
    const withSsru = CoctDevelopmentChargesService.calculate({
      ...baseInput,
      exemptions: { ssruExemption: true },
    });
    const withAffordable = CoctDevelopmentChargesService.calculate({
      ...baseInput,
      exemptions: { affordableHousing: true },
    });
    const withSubsidized = CoctDevelopmentChargesService.calculate({
      ...baseInput,
      exemptions: { subsidizedHousing: true },
    });

    assert.ok(withSsru.exemptions.some((e) => e.code === 'SSRU_EXEMPTION'));
    assert.ok(withSsru.totalExemptionDeductionZar > 0);
    assert.ok(withSsru.netPayableZar < noExemption.netPayableZar);

    assert.ok(withAffordable.exemptions.some((e) => e.code === 'AFFORDABLE_HOUSING_REBATE'));
    assert.ok(withAffordable.netPayableZar < noExemption.netPayableZar);

    assert.ok(withSubsidized.exemptions.some((e) => e.code === 'SUBSIDIZED_HOUSING'));
    // Non-residential retail portion remains payable even when residential is 100% subsidized
    assert.ok(withSubsidized.netPayableZar > 0);
    assert.ok(withSubsidized.netPayableZar < withAffordable.netPayableZar);
  });

  it('switches 1 July financial year schedules and computes positive annual escalation', () => {
    const input = {
      suburb: 'Bellville',
      proposed: {
        residential: { general_residential: 20 },
        nonResidentialGlaM2: { industrial: 400 },
      },
    };

    const fy2425 = CoctDevelopmentChargesService.calculate({ ...input, financialYear: '2024/25' });
    const fy2526 = CoctDevelopmentChargesService.calculate({ ...input, financialYear: '2025/26' });
    const fy2627 = CoctDevelopmentChargesService.calculate({ ...input, financialYear: '2026/27' });

    assert.equal(fy2425.effectiveDate, '2024-07-01');
    assert.equal(fy2526.effectiveDate, '2025-07-01');
    assert.equal(fy2627.effectiveDate, '2026-07-01');
    assert.equal(fy2627.isProjectedSchedule, true);

    assert.ok(fy2526.netPayableZar > fy2425.netPayableZar);
    assert.ok(fy2627.netPayableZar > fy2526.netPayableZar);

    const comparison = CoctDevelopmentChargesService.compareEscalation(
      { ...input, financialYear: '2025/26' },
      '2026/27',
    );
    assert.equal(comparison.baseFinancialYear, '2025/26');
    assert.equal(comparison.targetFinancialYear, '2026/27');
    assert.equal(comparison.baseNetPayableZar, fy2526.netPayableZar);
    assert.equal(comparison.targetNetPayableZar, fy2627.netPayableZar);
    assert.ok(comparison.increaseZar > 0);
    assert.ok(comparison.increasePct > 5 && comparison.increasePct < 8);
  });

  it('InfrastructureDemandService eliminates hardcoded Retreat/Cafda strings and embeds six-service DC output', () => {
    const sim = InfrastructureDemandService.simulateDemand({
      scenarioName: 'Claremont Corridor Mixed-Use',
      targetSuburbOrDistrict: 'Claremont',
      projectedNewUnits: 350,
      projectedNewPopulation: 1190,
      targetDensityUnitsPerHa: 85,
      retailGlaM2: 1200,
      officeGlaM2: 1800,
      financialYear: '2025/26',
      implementationYear: 2026,
    });

    const serialized = JSON.stringify(sim);
    assert.ok(!serialized.includes('Retreat'), 'Must not contain hardcoded Retreat text');
    assert.ok(!serialized.includes('Cafda'), 'Must not contain hardcoded Cafda text');
    assert.ok(sim.baseline.provenance?.includes('Cape Town Metro fallback'));
    assert.ok(sim.developmentCharges);
    assert.equal(sim.developmentCharges.services.length, 6);
    assert.ok(sim.developmentCharges.netPayableZar > 0);
    assert.ok(sim.nextYearEscalation);
    assert.ok(sim.nextYearEscalation.targetNetPayableZar > sim.developmentCharges.netPayableZar);
  });

  it('ConsolidationYieldService links net additional yield to six-service DC estimate while preserving MPBL Item 139 disclaimer', () => {
    const poly1 = {
      type: 'Feature' as const,
      properties: { erfNumber: '1001' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [18.423, -33.924],
            [18.424, -33.924],
            [18.424, -33.925],
            [18.423, -33.925],
            [18.423, -33.924],
          ],
        ],
      },
    };
    const poly2 = {
      type: 'Feature' as const,
      properties: { erfNumber: '1002' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [18.424, -33.924],
            [18.425, -33.924],
            [18.425, -33.925],
            [18.424, -33.925],
            [18.424, -33.924],
          ],
        ],
      },
    };

    const result = ConsolidationYieldService.evaluateYield({
      parcels: [
        { sg26: 'C01600010000100100000', erfNumber: '1001', allotmentArea: 'Cape Town', areaSqm: 600, zoningCode: 'SR1', geometry: poly1 },
        { sg26: 'C01600010000100200000', erfNumber: '1002', allotmentArea: 'Cape Town', areaSqm: 600, zoningCode: 'SR1', geometry: poly2 },
      ],
    });

    assert.equal(result.developmentCharges.applicable, true);
    assert.equal(result.developmentCharges.assessmentBasis.engineeringSectors.length, 6);
    assert.ok(result.developmentCharges.estimate);
    assert.equal(result.developmentCharges.estimate.services.length, 6);
    assert.ok(result.developmentCharges.estimate.netPayableZar > 0);
    assert.ok(result.developmentCharges.disclaimer.includes('MPBL'));
    assert.ok(result.developmentCharges.disclaimer.includes('Item 139'));
  });

  it('renders standalone and dossier vector PDFs with six-service DC breakdown and zero margin/footer overflow', async () => {
    const dcInput = {
      financialYear: '2025/26' as const,
      suburb: 'Claremont',
      erfNumber: '1029',
      zoningCode: 'MU1',
      erfAreaM2: 850,
      baseline: { residential: { single_residential: 1 } },
      proposed: {
        residential: { flats: 10, second_third_dwelling: 2 },
        nonResidentialGlaM2: { retail: 300, office: 250 },
      },
      exemptions: { ssruExemption: true, affordableHousing: true },
    };

    const dcResult = CoctDevelopmentChargesService.calculate(dcInput, '2026-01-15T10:00:00.000Z');
    const escalation = CoctDevelopmentChargesService.compareEscalation(
      dcInput,
      '2026/27',
      '2026-01-15T10:00:00.000Z',
    );

    const standaloneRecords: PdfDrawRecord[] = [];
    const standaloneBytes = await buildDevelopmentChargesPdf({
      erfNumber: '1029',
      suburb: 'Claremont',
      zoningCode: 'MU1',
      erfAreaM2: 850,
      coordinates: [18.465, -33.983],
      developmentCharges: dcResult,
      escalationComparison: escalation,
      onLayoutAudit: (records) => standaloneRecords.push(...records),
    });

    assert.equal(Buffer.from(standaloneBytes.slice(0, 5)).toString('utf-8'), '%PDF-');
    const standaloneDoc = await PDFDocument.load(standaloneBytes);
    assert.ok(standaloneDoc.getPageCount() >= 1);

    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;
    for (const rec of standaloneRecords) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 0.5,
        `Standalone DC PDF text left overflow: ${rec.text} at x=${rec.x}`,
      );
      assert.ok(
        rec.x + rec.width <= contentRight + 0.5,
        `Standalone DC PDF text right overflow: ${rec.text} (x+w=${rec.x + rec.width} > ${contentRight})`,
      );
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.5,
          `Standalone DC PDF body collided with footer: ${rec.text} at y=${rec.y}`,
        );
      }
    }

    // Verify all 6 services + MPBL Item 139 disclaimer appear in drawn text records
    const allStandaloneText = standaloneRecords.map((r) => r.text).join(' ');
    for (const svc of dcResult.services) {
      assert.ok(
        allStandaloneText.includes(svc.serviceLabel),
        `Expected PDF to include service label "${svc.serviceLabel}"`,
      );
    }
    assert.ok(allStandaloneText.includes('COCT-DC-2025.07'));
    assert.ok(allStandaloneText.includes('MPBL'));

    // Also verify dossier PDF with embedded developmentCharges
    const mockErf: ErfRecord = {
      id: 'ERF-1029-CLAREMONT',
      erfNumber: '1029',
      propertyId: 'C01600070000102900000',
      allotmentArea: 'Claremont',
      suburb: 'Claremont',
      areaSqm: 850,
      zoning: 'MU1',
      lastValuation: 3500000,
      address: '14 Keurboom Road, Claremont',
    };

    const payload = await FeasibilityDossierService.generateDossier(mockErf, {
      profile: 'TIER_2_FEASIBILITY',
      developmentCharges: dcResult,
      developmentChargesEscalation: escalation,
      fixedTimestamp: '2026-01-15T10:00:00.000Z',
    });

    const dossierRecords: PdfDrawRecord[] = [];
    const dossierBytes = await buildDossierPdfFromPayload(payload, {
      onLayoutAudit: (records) => dossierRecords.push(...records),
    });

    assert.equal(Buffer.from(dossierBytes.slice(0, 5)).toString('utf-8'), '%PDF-');
    const dossierDoc = await PDFDocument.load(dossierBytes);
    assert.ok(dossierDoc.getPageCount() >= 2);
    for (const rec of dossierRecords) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.5);
      assert.ok(rec.x + rec.width <= contentRight + 0.5);
      if (rec.zone === 'body') {
        assert.ok(rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.5);
      }
    }
  });
});
