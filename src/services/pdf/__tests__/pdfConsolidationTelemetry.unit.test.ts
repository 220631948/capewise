/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/pdfConsolidationTelemetry.unit.test.ts
 * PURPOSE:
 *   Automated layout telemetry, WinAnsi sanitization, WCAG AA contrast,
 *   footer clearance, and static hygiene regression suite covering all seven
 *   PDF builder modules consolidated onto PdfDocumentEngine.
 *
 * RESPONSIBILITIES:
 *   - Assert zero direct raw `page.drawText` calls remain in pdfGenerator.ts,
 *     solarDossierPdfService.ts, valuationAppealPacket.ts, pdfLayoutPrimitives.ts,
 *     planningDossierRoutes.ts, and cadastreExportService.ts
 *   - Assert strictly type-only `pdf-lib` imports in pdfDocumentEngine.ts,
 *     pdfTextLayout.ts, and pdfLayoutPrimitives.ts
 *   - Verify every rendered glyph stays within [marginX, pageWidth - marginX],
 *     zero header-to-metadata collisions, zero pill text overflows, and zero
 *     body-to-footer intrusions across all consolidated modules
 *   - Verify WinAnsi resilience on `→`, `≥`, and emoji inputs across all builders
 *   - Verify >= 4.5:1 WCAG AA contrast on `#0284c7`, `#fef08a`, `#f1f5f9`, and `#e0f2fe`
 *   - Verify Solar dossier balanced two-column stats grid and deterministic
 *     SEALED SHA-256 digests
 *   - Verify planning dossier full disclaimer wrapping and cadastre 30/31/50-parcel
 *     legend pagination + non-colliding `Page X of Y` footers + no `window.print()` fallback
 *
 * ARCHITECTURE ROLE:
 *   Unit & layout-telemetry regression test suite run via `npx tsx --test`.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added planningDossierRoutes.ts and cadastreExportService.ts
 *     static hygiene, WinAnsi fuzzing, WCAG AA contrast, disclaimer wrapping,
 *     30/31/50-parcel legend pagination, and error-path assertions.
 *   - 2026-12-28: Authored for PDF builder consolidation onto PdfDocumentEngine.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
} from '../pdfDocumentEngine.ts';
import {
  computeContrastRatio,
  resolvePdfBranding,
} from '../../branding/pdfBrandingAdapter.ts';
import {
  buildComparisonDossierPdfBytes,
  buildPropertyPDFReportBytes,
} from '../../../utils/pdfGenerator.ts';
import { generateDossierPdf } from '../../solar/solarDossierPdfService.ts';
import { buildValuationAppealPacketPdf } from '../../../server/routes/valuationAppealPacket.ts';
import {
  PLANNING_DOSSIER_STATUTORY_DISCLAIMER,
  buildPlanningDossierPdf,
  resolvePlanningCardAccentRgb,
} from '../../../server/routes/planningDossierRoutes.ts';
import {
  CADASTRE_PDF_WCAG_COLORS,
  buildCadastreGisPdfBytes,
  generateCadastreGisPdf,
  resolveCadastreRatesInkRgb,
  type CadastreExportRecord,
} from '../../cadastreExportService.ts';
import { HousingSuitabilityService } from '../../planning/HousingSuitabilityService.ts';
import {
  createPdfCursor,
  createPdfPalette,
  drawBrandedHeaderBanner,
  drawSectionHeading,
  drawStandardizedFooters,
  drawStatusPill,
  drawWrappedTable,
  getPdfDocumentDrawRecords,
} from '../pdfLayoutPrimitives.ts';
import { buildPropertyReportPdfBytes } from '../propertyReportPdfBuilder.ts';
import { buildDealMemoPdfBytes } from '../dealMemoPdfBuilder.ts';
import type { SolarScreeningDossier } from '../../../types/solarReport.ts';
import {
  assembleComparisonDossier,
  normalizeParcelToDossierEntry,
} from '../../comparisonDossierService.ts';
import type { DealRecord } from '../../../types/domain.ts';

const REPO_ROOT = process.cwd();

const WINANSI_FUZZ_SAMPLE =
  'Erf 1042 → Priority ≥ 95% ≤ 100% − Net 🏗️📍✅ Paarl ëêïôü § 49 (750 m²)';

const LONG_THREE_LINE_DISCLAIMER =
  'ADVISORY DISCLAIMER: This report is prepared for illustrative urban property analysis only → figures ≥ R1,000,000 must be independently verified against City of Cape Town Deeds Office records, SG diagrams, and municipal valuation rolls before binding commercial or legal reliance. All modelled yields and tax savings remain subject to statutory adjudication and prevailing tariff schedules.';

/**
 * Verifies core PdfDocumentEngine layout telemetry invariants:
 * 1. Every glyph stays inside [marginX, pageWidth - marginX]
 * 2. Zero horizontal overlap between colliding header text items on the same band
 * 3. Zero body-to-footer vertical intrusions (body baseline always above highest footer line)
 */
function assertDrawRecordInvariants(
  records: readonly PdfDrawRecord[],
  opts: { pageWidth: number; marginX: number; label: string }
): void {
  const { pageWidth, marginX, label } = opts;
  const contentRight = pageWidth - marginX;
  assert.ok(records.length > 0, `${label}: expected non-empty draw records`);

  for (const rec of records) {
    assert.ok(
      rec.x >= marginX - 0.5,
      `${label}: text "${rec.text}" left-overflowed marginX (${rec.x.toFixed(2)} < ${marginX})`
    );
    assert.ok(
      rec.x + rec.width <= contentRight + 0.5,
      `${label}: text "${rec.text}" right-overflowed contentRight (${(rec.x + rec.width).toFixed(2)} > ${contentRight.toFixed(2)})`
    );
  }

  // Group records by pageIndex
  const byPage = new Map<number, PdfDrawRecord[]>();
  for (const rec of records) {
    const list = byPage.get(rec.pageIndex) ?? [];
    list.push(rec);
    byPage.set(rec.pageIndex, list);
  }

  for (const [pageIndex, pageRecords] of byPage.entries()) {
    // Header collision check
    const headerRecs = pageRecords.filter((r) => r.zone === 'header');
    for (let i = 0; i < headerRecs.length; i += 1) {
      for (let j = i + 1; j < headerRecs.length; j += 1) {
        const a = headerRecs[i];
        const b = headerRecs[j];
        const verticallyOverlapping = Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.75;
        if (verticallyOverlapping) {
          const aRight = a.x + a.width;
          const bRight = b.x + b.width;
          const horizontallyOverlapping = a.x < bRight + 2 && b.x < aRight + 2;
          assert.equal(
            horizontallyOverlapping,
            false,
            `${label} (page ${pageIndex}): header collision between "${a.text}" [${a.x.toFixed(1)}, ${aRight.toFixed(1)}] and "${b.text}" [${b.x.toFixed(1)}, ${bRight.toFixed(1)}]`
          );
        }
      }
    }

    // Body-to-footer intrusion check
    const footerRecs = pageRecords.filter((r) => r.zone === 'footer');
    const bodyRecs = pageRecords.filter((r) => r.zone === 'body');
    if (footerRecs.length > 0 && bodyRecs.length > 0) {
      const highestFooterTop = Math.max(...footerRecs.map((f) => f.y + f.size));
      for (const b of bodyRecs) {
        assert.ok(
          b.y >= highestFooterTop + 1,
          `${label} (page ${pageIndex}): body text "${b.text}" (y=${b.y.toFixed(1)}) intruded into footer band (top=${highestFooterTop.toFixed(1)})`
        );
      }
    }
  }
}

function makeSampleSolarDossier(): SolarScreeningDossier {
  return {
    dossierId: 'SOL-2026-TELEMETRY-001',
    generatedAt: '2026-06-15T10:30:00.000Z',
    isSealed: true,
    manifest: {
      siteId: 'SITE-CT-1042',
      erfNumber: '1042',
      suburb: `Camps Bay ${WINANSI_FUZZ_SAMPLE}`,
      coordinates: [18.3775, -33.9508],
      projectedCrs: 'EPSG:32734',
      sha256Digest: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
      pvSystem: {
        capacityKwp: 12.5,
        azimuthDegrees: 0,
        tiltDegrees: 22,
        moduleAreaM2: 64.5,
        provenance: 'MODELLED → LiDAR Roof Plane ≥ 95% ✅',
      },
      datasetLicences: [
        {
          dataset: 'City of Cape Town Open Data Portal → Solar Irradiance',
          licenceType: 'CC-BY-4.0',
          attributionRequired: true,
        },
      ],
    },
    twoBranchComparison: {
      simulationIntervalCount: 8760,
      coctBranch: {
        tariffPlan: { tariffName: 'CoCT Home User FY2025/26 → SSEG' },
        causalSummary: {
          actualGridCostZar: 18450.25,
          totalSavingsZar: 42150.75,
          maxEnergyConservationDeltaKwh: 0.001,
          totalPvYieldKwh: 20450.5,
          totalLoadKwh: 16200.0,
          totalPvToLoadKwh: 11800.2,
          totalPvToBatteryKwh: 3200.4,
          totalPvExportKwh: 5449.9,
          totalGridImportKwh: 4399.8,
          selfConsumptionKwh: 15000.6,
          selfConsumptionPercent: 73.4,
          solarFractionPercent: 92.6,
          totalExportRevenueZar: 6120.5,
          netEnergyCostZar: 12329.75,
        },
      },
      eskomBranch: {
        tariffPlan: { tariffName: 'Eskom Homepower 4 → Direct' },
        causalSummary: {
          actualGridCostZar: 21200.0,
          totalSavingsZar: 38900.0,
          maxEnergyConservationDeltaKwh: 0.001,
          totalPvYieldKwh: 20450.5,
          totalLoadKwh: 16200.0,
          totalPvToLoadKwh: 11800.2,
          totalPvToBatteryKwh: 3200.4,
          totalPvExportKwh: 5449.9,
          totalGridImportKwh: 4399.8,
          selfConsumptionKwh: 15000.6,
          selfConsumptionPercent: 73.4,
          solarFractionPercent: 92.6,
          totalExportRevenueZar: 4100.0,
          netEnergyCostZar: 17100.0,
        },
      },
    },
    financingMetrics: {
      netPresentValueZar: 285400.5,
      internalRateOfReturnPercent: 21.45,
      simplePaybackYears: 4.65,
      discountedPaybackYears: 5.82,
      totalLifetimeSavingsZar: 985000.0,
      totalLifetimeNetBenefitZar: 745000.0,
      sensitivityScenarios: [
        {
          tariffEscalationPercent: 10.0,
          capexMultiplier: 1.0,
          adjustedCapexZar: 240000,
          npvZar: 285400,
          simplePaybackYears: 4.65,
          irrPercent: 21.45,
        },
        {
          tariffEscalationPercent: 12.5,
          capexMultiplier: 1.1,
          adjustedCapexZar: 264000,
          npvZar: 312000,
          simplePaybackYears: 4.92,
          irrPercent: 22.1,
        },
      ],
    },
    permissionsChecklist: {
      ssegApplicationRequired: true,
      ssegCategory: 'Residential ≤ 13.8 kVA → Bi-directional AMI',
      requiresCityApproval: true,
      heritageReviewTriggered: false,
      recommendedNextSteps: [
        'Submit CoCT SSEG Application Form → Energy Generation Directorate ✅',
        'Attach ECSA-registered engineer commissioning sign-off ≥ 10 kWp',
      ],
      officialReferences: [
        {
          title: 'City of Cape Town SSEG Requirements → 2025/26',
          regulatoryAuthority: 'City of Cape Town',
          url: 'https://www.capetown.gov.za/sseg',
        },
      ],
    },
  } as unknown as SolarScreeningDossier;
}

describe('PDF Builder Consolidation — Static Hygiene & Lazy-Chunk Guard', () => {
  it('has zero direct raw page.drawText calls in migrated builders and layout primitives', () => {
    const guardedFiles = [
      'src/utils/pdfGenerator.ts',
      'src/services/solar/solarDossierPdfService.ts',
      'src/server/routes/valuationAppealPacket.ts',
      'src/services/pdf/pdfLayoutPrimitives.ts',
      'src/server/routes/planningDossierRoutes.ts',
      'src/services/cadastreExportService.ts',
    ];

    for (const relPath of guardedFiles) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.equal(
        /\b[a-zA-Z0-9_]+\.drawText\s*\(/.test(source),
        false,
        `${relPath} must not call .drawText() directly — route all text drawing through PdfDocumentEngine`
      );
    }
  });

  it('keeps pdf-lib imports strictly type-only in pdfDocumentEngine, pdfTextLayout, and pdfLayoutPrimitives', () => {
    const typeOnlyFiles = [
      'src/services/pdf/pdfDocumentEngine.ts',
      'src/services/pdf/pdfTextLayout.ts',
      'src/services/pdf/pdfLayoutPrimitives.ts',
    ];

    for (const relPath of typeOnlyFiles) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const runtimePdfLibImport = /^\s*import\s+(?!type\b).*from\s+['"]pdf-lib['"]/m;
      assert.equal(
        runtimePdfLibImport.test(source),
        false,
        `${relPath} must keep all pdf-lib imports strictly type-only for qa:lazy-chunks`
      );
    }
  });
});

describe('PDF Builder Consolidation — WCAG 2.1 AA Contrast on Light Hexes', () => {
  it('resolves >= 4.5:1 contrast foregrounds for #fef08a, #f1f5f9, and #e0f2fe', () => {
    const lightHexes = ['#fef08a', '#f1f5f9', '#e0f2fe'];
    for (const hex of lightHexes) {
      const branding = resolvePdfBranding(
        {
          agencyName: 'Light Banner Valuers',
          whiteLabeling: true,
          primaryColorHex: hex,
        },
        { enterpriseEligible: true }
      );

      const primaryRatio = computeContrastRatio(branding.primaryOnColorRgb, branding.primaryRgb);
      const primaryDarkRatio = computeContrastRatio(
        branding.primaryDarkOnColorRgb,
        branding.primaryDarkRgb
      );
      const headerRatio = computeContrastRatio(branding.headerTextRgb, branding.primaryRgb);

      assert.ok(
        primaryRatio >= 4.5,
        `primaryOnColorRgb on ${hex} must be >= 4.5:1 (got ${primaryRatio.toFixed(2)})`
      );
      assert.ok(
        primaryDarkRatio >= 4.5,
        `primaryDarkOnColorRgb on ${hex} must be >= 4.5:1 (got ${primaryDarkRatio.toFixed(2)})`
      );
      assert.ok(
        headerRatio >= 4.5,
        `headerTextRgb on ${hex} must be >= 4.5:1 (got ${headerRatio.toFixed(2)})`
      );
    }
  });
});

describe('PDF Builder Consolidation — Dynamic Footer Clearance & Pill Clamping', () => {
  it('appends an overflow page when a 3-line final-page customDisclaimer would collide with body text', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const engine = new PdfDocumentEngine({
      pdfDoc,
      fontRegular,
      fontBold,
      rgb,
      marginX: 36,
      reservedFooterHeight: 56,
    });

    engine.addPage();
    // Push body content down near the footer divider (y ~ 64), where normal footer fits
    // but a 3-line custom disclaimer above dividerY (46) would collide.
    engine.advanceCursor(engine.cursorY - 76);
    engine.drawParagraphs({
      text: 'Final body paragraph sitting just above standard footer band.',
      color: rgb(0.1, 0.14, 0.2),
      size: 8.5,
      bottomGap: 4,
    });

    const pagesBefore = engine.pageCount;
    engine.finalizeFooters({
      dividerColor: rgb(0.85, 0.88, 0.92),
      noticeText: 'Advisory Report',
      noticeColor: rgb(0.4, 0.45, 0.52),
      verificationText: 'VERIFIED',
      verificationColor: rgb(0.1, 0.14, 0.2),
      pageNumberColor: rgb(0.4, 0.45, 0.52),
      customDisclaimer: LONG_THREE_LINE_DISCLAIMER,
      disclaimerSize: 6.8,
      disclaimerMaxLines: 4,
    });

    assert.equal(
      engine.pageCount,
      pagesBefore + 1,
      'Expected finalizeFooters to add an overflow page when 3-line customDisclaimer collides with body'
    );

    assertDrawRecordInvariants(engine.getDrawRecords(), {
      pageWidth: A4_PAGE_WIDTH,
      marginX: 36,
      label: 'DynamicFooterClearance',
    });
  });

  it('clamps overlong status pill labels cleanly within maxWidth and page margins', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const engine = new PdfDocumentEngine({
      pdfDoc,
      fontRegular,
      fontBold,
      rgb,
      marginX: 36,
    });
    engine.addPage();

    const maxPillWidth = 92;
    const drawnWidth = engine.drawStatusPill({
      label: `EXTREMELY LONG STATUS PILL LABEL THAT MUST TRUNCATE → ≥ 100% 🏗️ ${WINANSI_FUZZ_SAMPLE}`,
      colors: {
        bg: rgb(0.94, 0.98, 1),
        border: rgb(0.55, 0.78, 0.92),
        text: rgb(0.05, 0.3, 0.55),
      },
      maxWidth: maxPillWidth,
      paddingX: 6,
    });

    assert.ok(drawnWidth <= maxPillWidth + 0.01, `Pill width ${drawnWidth} exceeded ${maxPillWidth}`);
    const records = engine.getDrawRecords();
    assert.equal(records.length, 1);
    assert.ok(
      records[0].width <= maxPillWidth - 12 + 0.01,
      `Pill label text width ${records[0].width} overflowed pill inner width`
    );
    assertDrawRecordInvariants(records, {
      pageWidth: A4_PAGE_WIDTH,
      marginX: 36,
      label: 'StatusPillClamping',
    });
  });
});

describe('PDF Builder Consolidation — End-to-End Telemetry Across All 5 Modules', () => {
  const lightWhiteLabelYellow = resolvePdfBranding(
    {
      agencyName: 'Seeff Atlantic Seaboard & Camps Bay Luxury Valuations Pty Ltd → ≥ 99% 🏗️',
      whiteLabeling: true,
      primaryColorHex: '#fef08a',
      customDisclaimer: LONG_THREE_LINE_DISCLAIMER,
    },
    { enterpriseEligible: true }
  );

  const lightWhiteLabelSlate = resolvePdfBranding(
    {
      agencyName: 'Seeff Atlantic Seaboard & Camps Bay Luxury Valuations Pty Ltd → ≥ 99% 🏗️',
      whiteLabeling: true,
      primaryColorHex: '#f1f5f9',
      customDisclaimer: LONG_THREE_LINE_DISCLAIMER,
    },
    { enterpriseEligible: true }
  );

  it('Module 1 (pdfGenerator.ts): buildPropertyPDFReportBytes & buildComparisonDossierPdfBytes pass WinAnsi and telemetry invariants', async () => {
    let propertyRecords: readonly PdfDrawRecord[] = [];
    const propResult = await buildPropertyPDFReportBytes({
      erfNumber: '1042',
      suburb: `Camps Bay ${WINANSI_FUZZ_SAMPLE}`,
      zoningCode: 'SR1 → Single Residential',
      areaSqm: 785,
      officialValue: 12500000,
      lngLat: [18.3775, -33.9508],
      layerName: 'CoCT Valuation Roll → GV2025 ✅',
      branding: lightWhiteLabelYellow,
      onDrawRecords: (recs) => {
        propertyRecords = recs;
      },
    });
    assert.ok(propResult.pdfBytes.length > 500);
    assertDrawRecordInvariants(propertyRecords, {
      pageWidth: A4_PAGE_WIDTH,
      marginX: 36,
      label: 'pdfGenerator.buildPropertyPDFReportBytes',
    });

    let compRecords: readonly PdfDrawRecord[] = [];
    const compEntries = [
      normalizeParcelToDossierEntry(
        { id: '1042', type: 'parcel', title: `Erf 1042 ${WINANSI_FUZZ_SAMPLE}`, projectId: null },
        {
          id: 'wcgp-1042',
          erfNumber: '1042',
          address: `12 Victoria Rd, Camps Bay ${WINANSI_FUZZ_SAMPLE}`,
          suburb: 'Camps Bay → Atlantic',
          allotmentArea: 'Cape Town',
          municipality: 'City of Cape Town',
          center: { lng: 18.3775, lat: -33.9508 },
          zoning: 'Single Residential 1 (SR1)',
          zoningCategory: 'Residential',
          marketValuation: 12_500_000,
          extentM2: 785,
        }
      ),
      normalizeParcelToDossierEntry(
        { id: '2088', type: 'parcel', title: 'Erf 2088 → Sea Point ≥ 90% 🏗️', projectId: null },
        {
          id: 'wcgp-2088',
          erfNumber: '2088',
          address: '44 Main Rd, Sea Point → ≥ 90% 🏗️',
          suburb: 'Sea Point ≥ 90%',
          allotmentArea: 'Cape Town',
          municipality: 'City of Cape Town',
          center: { lng: 18.387, lat: -33.916 },
          zoning: 'General Residential 4 (GR4)',
          zoningCategory: 'Residential',
          marketValuation: 14_800_000,
          extentM2: 620,
        }
      ),
    ];
    const compDossier = assembleComparisonDossier(
      compEntries.map((e) => ({ id: e.id, type: 'parcel' as const, title: e.title, projectId: null })),
      Object.fromEntries(compEntries.map((e) => [e.id, e])),
      { extent: 5, affordability: 3, evidence: 2 },
      '2026-06-15T10:00:00.000Z'
    );

    const compBytes = await buildComparisonDossierPdfBytes(compDossier, {
      onDrawRecords: (recs) => {
        compRecords = recs;
      },
    });
    assert.ok(compBytes.length > 500);
    assertDrawRecordInvariants(compRecords, {
      pageWidth: A4_PAGE_HEIGHT,
      marginX: 32,
      label: 'pdfGenerator.buildComparisonDossierPdfBytes',
    });
  });

  it('Module 2 (solarDossierPdfService.ts): balanced 2-column stats grid, deterministic SEALED SHA-256, and telemetry invariants', async () => {
    const dossier = makeSampleSolarDossier();
    let solarRecords: readonly PdfDrawRecord[] = [];

    const first = await generateDossierPdf(dossier, {
      tier: 'SEALED',
      assumptionsNotice: 'Demo site fixture → defaults applied ≥ 1 assumption 🏗️',
      branding: lightWhiteLabelSlate,
      onDrawRecords: (recs) => {
        solarRecords = recs;
      },
    });
    const second = await generateDossierPdf(dossier, {
      tier: 'SEALED',
      assumptionsNotice: 'Demo site fixture → defaults applied ≥ 1 assumption 🏗️',
      branding: lightWhiteLabelSlate,
    });

    assert.ok(first.pdfBytes.length > 1000);
    assert.equal(
      first.sealRecord.artifactSha256,
      second.sealRecord.artifactSha256,
      'SEALED solar dossier SHA-256 digest must be deterministic across identical runs'
    );

    assertDrawRecordInvariants(solarRecords, {
      pageWidth: A4_PAGE_WIDTH,
      marginX: 44,
      label: 'solarDossierPdfService.generateDossierPdf',
    });

    // Verify Page 1 stats grid actually populated both left and right columns
    const page0Body = solarRecords.filter((r) => r.pageIndex === 0 && r.zone === 'body');
    const hasLeftCol = page0Body.some((r) => r.x >= 44 && r.x < 100);
    const hasRightCol = page0Body.some((r) => r.x > 280);
    assert.ok(hasLeftCol && hasRightCol, 'Solar dossier stats grid must render across two balanced columns');
  });

  it('Module 3 (valuationAppealPacket.ts): passes WinAnsi fuzzing, WCAG light hex, and telemetry invariants', async () => {
    const { pdfBytes, drawRecords } = await buildValuationAppealPacketPdf({
      isCommercial: false,
      erfNumber: '1042',
      suburb: `Camps Bay ${WINANSI_FUZZ_SAMPLE}`,
      streetAddress: `12 Victoria Road → ${WINANSI_FUZZ_SAMPLE}`,
      allotmentArea: 'Cape Town',
      sg21Code: 'C0160000000000001042',
      fullName: 'Johan van der Merwe → Owner 🏗️',
      idOrReg: '8501015024088',
      role: 'OWNER',
      contactPhone: '+27 21 400 1111',
      emailAddress: 'objector@capewise.co.za',
      postalAddress: 'PO Box 1042, Camps Bay → 8040 ✅',
      coordLng: 18.3775,
      coordLat: -33.9508,
      rollValuationZar: 12500000,
      proposedValuationZar: 9800000,
      valuationReduction: 2700000,
      currentRatesMonthly: 4200,
      proposedRatesMonthly: 3250,
      monthlySavings: 950,
      fiveYearSavings: 57000,
      rateFactorLabel: 'Residential (Factor 0.006344)',
      objectionNumber: 'COCT-OB-2025-1042-777',
      timestamp: '2026-06-15T10:30:00Z',
      selectedGrounds: ['OVERSTATED_MARKET_VALUE', 'ADVERSE_ENCUMBRANCE'],
      motivationNarrative: `Objection lodged under MPRA § 49 → market evidence ≥ 3 sales confirms overvaluation. ${WINANSI_FUZZ_SAMPLE}`,
      compRows: [
        {
          erfNumber: '1050',
          address: '18 Victoria Rd → Camps Bay 🏗️',
          saleDate: '2025-03-14',
          extentM2: 760,
          salePriceZar: 9600000,
          ratePerM2Zar: 12632,
        },
      ],
      resolvedBranding: lightWhiteLabelYellow,
    });

    assert.ok(pdfBytes.length > 1000);
    assertDrawRecordInvariants(drawRecords, {
      pageWidth: 595,
      marginX: 32,
      label: 'valuationAppealPacket.buildValuationAppealPacketPdf',
    });
  });

  it('Module 4 & 5 (pdfLayoutPrimitives.ts, propertyReportPdfBuilder.ts, dealMemoPdfBuilder.ts): delegate to PdfDocumentEngine cleanly', async () => {
    // Direct pdfLayoutPrimitives telemetry check
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const palette = createPdfPalette(rgb, lightWhiteLabelYellow);
    const cursor = createPdfCursor({
      pdfDoc,
      fontRegular,
      fontBold,
      palette,
      rgb,
    });

    await drawBrandedHeaderBanner(cursor, {
      branding: lightWhiteLabelYellow,
      title: `Primitives Telemetry Test ${WINANSI_FUZZ_SAMPLE}`,
      subtitle: 'Testing PdfDocumentEngine delegation',
      rightLines: [{ text: 'SEALED → ≥ 99% ✅', bold: true }],
    });
    drawSectionHeading(cursor, `1. Section Heading ${WINANSI_FUZZ_SAMPLE}`, 'Subtitle → verified');
    const pillWidth = drawStatusPill(cursor.page, fontBold, palette, {
      x: cursor.marginX,
      y: cursor.y - 16,
      label: 'OVERLONG STATUS PILL LABEL → MUST CLAMP CLEANLY 🏗️',
      tone: 'info',
      maxWidth: 110,
    });
    assert.ok(pillWidth <= 110.01, `Status pill width ${pillWidth} exceeded maxWidth 110`);
    cursor.y -= 26;

    drawWrappedTable(
      cursor,
      [
        { header: 'Metric', width: 180 },
        { header: 'Value', width: 220 },
        { header: 'Status', width: 120 },
      ],
      [
        {
          cells: [
            `Zoning Check ${WINANSI_FUZZ_SAMPLE}`,
            'SR1 → Compliant ≥ 100%',
            {
              text: 'VERIFIED LONG PILL TEXT → OK ✅',
              pillTone: 'success',
            },
          ],
        },
      ]
    );
    drawStandardizedFooters(pdfDoc, {
      fontRegular,
      fontBold,
      palette,
      statutoryNotice: 'CapeWise Statutory Advisory Notice',
      secondaryLine: 'PRIM-TEST-001',
      customDisclaimer: LONG_THREE_LINE_DISCLAIMER,
    });

    const primRecords = getPdfDocumentDrawRecords(pdfDoc);
    assertDrawRecordInvariants(primRecords, {
      pageWidth: A4_PAGE_WIDTH,
      marginX: cursor.marginX,
      label: 'pdfLayoutPrimitives',
    });

    // End-to-end propertyReportPdfBuilder with WinAnsi fuzzing & light branding
    const propReportBytes = await buildPropertyReportPdfBytes({
      properties: {
        erfNumber: '1042',
        allotmentArea: `Camps Bay ${WINANSI_FUZZ_SAMPLE}`,
        zoning: 'SR1 → Residential',
        OFFICIAL_VALUE: 12_500_000,
        SHAPE_Area: 785,
      },
      lngLat: [18.3775, -33.9508],
      branding: lightWhiteLabelYellow,
      generatedAt: '2026-06-15T10:30:00.000Z',
    });
    assert.ok(propReportBytes.length > 1000);

    // End-to-end dealMemoPdfBuilder with WinAnsi fuzzing & light branding
    const dealMemoBytes = await buildDealMemoPdfBytes({
      deal: {
        id: 'deal-telemetry-1',
        projectName: `Atlantic Seaboard Acquisition ${WINANSI_FUZZ_SAMPLE}`,
        parcelId: 'ERF-1042',
        address: `12 Victoria Road, Camps Bay → ${WINANSI_FUZZ_SAMPLE}`,
        stage: 'due_diligence',
        priority: 'High',
        value: 18_500_000,
        zoningCode: 'GR4 → General Residential',
        ownerUid: 'user-1',
        tenantId: 'tenant-1',
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-15T10:00:00.000Z',
      } as DealRecord,
      branding: lightWhiteLabelSlate,
    });
    assert.ok(dealMemoBytes.length > 1000);
  });

  it('Module 6 (planningDossierRoutes.ts): passes WinAnsi fuzzing, WCAG AA contrast, full disclaimer wrapping, and telemetry invariants', async () => {
    const CUSTOM_DISCLAIMER_196 =
      'INSTITUTIONAL ADVISORY: Independent legal, geotechnical, and Town Planning Scheme verification under CoCT MPBL 2015/2019 is mandatory prior to binding capital commitment or statutory submission.!!';
    assert.equal(CUSTOM_DISCLAIMER_196.length, 196);

    const testThemes = [
      { label: 'default #0284c7', branding: resolvePdfBranding(null) },
      {
        label: 'Enterprise #fef08a',
        branding: resolvePdfBranding(
          {
            agencyName: 'Atlantic Seaboard Advisory → ≥ 99% 🏗️',
            whiteLabeling: true,
            primaryColorHex: '#fef08a',
            customDisclaimer: CUSTOM_DISCLAIMER_196,
          },
          { enterpriseEligible: true }
        ),
      },
      {
        label: 'Enterprise #f1f5f9',
        branding: resolvePdfBranding(
          {
            agencyName: 'Table Bay Urban Planners ≥ 400m²',
            whiteLabeling: true,
            primaryColorHex: '#f1f5f9',
            customDisclaimer: CUSTOM_DISCLAIMER_196,
          },
          { enterpriseEligible: true }
        ),
      },
    ];

    const cardBg = { r: 0.96, g: 0.97, b: 0.98 };
    const sampleScore = HousingSuitabilityService.evaluateParcelSuitability({
      id: 'erf-1042',
      erfNumber: '1042',
      suburb: 'Sea Point ≥ 400m²',
      allotmentArea: 'Sea Point ≥ 400m²',
      address: `1042 Sea Point ≥ 400m² ${WINANSI_FUZZ_SAMPLE}`,
      areaSqm: 750,
      zoning: 'GB1',
      zoningCategory: 'GB1',
      valuation: 4_500_000,
      center: { lng: 18.387, lat: -33.916 },
      coordinates: [],
    } as unknown as Parameters<typeof HousingSuitabilityService.evaluateParcelSuitability>[0]);

    // Ensure at least one long contributionNote (> 52 chars) is tested without truncation
    sampleScore.breakdown[0] = {
      ...sampleScore.breakdown[0],
      contributionNote:
        'High-density TOD corridor parcel with direct MyCiTi trunk access ≥ 400m² and full bulk infrastructure capacity.',
    };

    for (const theme of testThemes) {
      const bannerTitleCr = computeContrastRatio(
        theme.branding.primaryOnColorRgb,
        theme.branding.primaryRgb
      );
      const bannerSubCr = computeContrastRatio(
        theme.branding.primaryOnColorMutedRgb,
        theme.branding.primaryRgb
      );
      const cardAccentRgb = resolvePlanningCardAccentRgb(theme.branding.primaryRgb);
      const cardAccentCr = computeContrastRatio(cardAccentRgb, cardBg);

      assert.ok(
        bannerTitleCr >= 4.5,
        `planningDossier (${theme.label}): banner title contrast ${bannerTitleCr.toFixed(2)} < 4.5`
      );
      assert.ok(
        bannerSubCr >= 4.5,
        `planningDossier (${theme.label}): banner subtitle contrast ${bannerSubCr.toFixed(2)} < 4.5`
      );
      assert.ok(
        cardAccentCr >= 4.5,
        `planningDossier (${theme.label}): card accent contrast ${cardAccentCr.toFixed(2)} < 4.5`
      );

      const { pdfBytes, drawRecords } = await buildPlanningDossierPdf({
        erfNumber: '1042',
        suburb: `Sea Point ≥ 400m² ${WINANSI_FUZZ_SAMPLE}`,
        zoningCode: 'GB1',
        extentM2: 750,
        valuationZar: 4_500_000,
        monthlyRatesZar: 3_420,
        utilityEstimateZar: 1_850,
        coordLng: 18.387,
        coordLat: -33.916,
        tenantId: 'tenant-enterprise-test',
        timestamp: '2026-12-29T10:00:00Z',
        sha256Digest: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
        score: sampleScore,
        resolvedBranding: theme.branding,
      });

      assert.ok(pdfBytes.length > 1000, `Expected valid PDF bytes for ${theme.label}`);
      assertDrawRecordInvariants(drawRecords, {
        pageWidth: A4_PAGE_WIDTH,
        marginX: 32,
        label: `planningDossierRoutes.buildPlanningDossierPdf (${theme.label})`,
      });

      // Verify full statutoryDisclaimer and 196-char customDisclaimer rendered without dropped characters
      const joinedBody = drawRecords
        .filter((r) => r.zone === 'body')
        .map((r) => r.text)
        .join(' ')
        .replace(/\s+/g, ' ');
      assert.ok(
        joinedBody.includes('does not substitute for formal statutory council approval.'),
        `${theme.label}: full statutoryDisclaimer tail missing`
      );
      assert.ok(
        joinedBody.includes('full bulk infrastructure capacity.'),
        `${theme.label}: long contributionNote was truncated`
      );

      if (theme.branding.customDisclaimer) {
        const joinedFooter = drawRecords
          .filter((r) => r.zone === 'footer')
          .map((r) => r.text)
          .join(' ')
          .replace(/\s+/g, ' ');
        assert.ok(
          joinedFooter.includes(CUSTOM_DISCLAIMER_196),
          `${theme.label}: 196-char customDisclaimer was truncated or split mid-word`
        );
      }

      // Verify statutory disclaimer start & end are intact
      assert.ok(
        joinedBody.includes(PLANNING_DOSSIER_STATUTORY_DISCLAIMER),
        `${theme.label}: statutoryDisclaimer was not rendered completely without mid-word breaks`
      );
    }
  });

  it('Module 7 (cadastreExportService.ts): passes WinAnsi fuzzing, WCAG AA contrast, 30/31/50-parcel legend pagination, and no window.print fallback', async () => {
    const makeParcels = (count: number): CadastreExportRecord[] =>
      Array.from({ length: count }, (_, idx) => ({
        id: `erf-${1000 + idx}`,
        erfNumber: String(1000 + idx),
        address: `${idx + 1} Main Rd, Sea Point ≥ 400m²`,
        suburb: idx === 0 ? `Sea Point ≥ 400m² ${WINANSI_FUZZ_SAMPLE}` : 'Sea Point ≥ 400m²',
        municipality: 'City of Cape Town',
        allotmentArea: 'Cape Town',
        zoningCode: idx % 2 === 0 ? 'SR1' : 'GB1',
        zoningDescription: idx % 2 === 0 ? 'Single Residential 1' : 'General Business 1',
        extentM2: 450 + idx * 10,
        valuationZar: 3_200_000 + idx * 50_000,
        center: { lng: 18.387 + idx * 0.0001, lat: -33.916 - idx * 0.0001 },
      }));

    // 1. WCAG 2.1 AA contrast checks for default CapeWise and light Enterprise hexes
    const brandVariants = [
      { label: 'default #0284c7', branding: resolvePdfBranding(null) },
      {
        label: 'Enterprise #fef08a',
        branding: resolvePdfBranding(
          {
            agencyName: 'Atlantic GIS Partners → ≥ 99% 🏗️',
            whiteLabeling: true,
            primaryColorHex: '#fef08a',
          },
          { enterpriseEligible: true }
        ),
      },
      {
        label: 'Enterprise #f1f5f9',
        branding: resolvePdfBranding(
          {
            agencyName: 'Cape Cadastre Advisory',
            whiteLabeling: true,
            primaryColorHex: '#f1f5f9',
          },
          { enterpriseEligible: true }
        ),
      },
    ];

    for (const surface of [CADASTRE_PDF_WCAG_COLORS.white, CADASTRE_PDF_WCAG_COLORS.altRowBg]) {
      const commCr = computeContrastRatio(CADASTRE_PDF_WCAG_COLORS.commercialZoningInk, surface);
      const resCr = computeContrastRatio(CADASTRE_PDF_WCAG_COLORS.residentialZoningInk, surface);
      assert.ok(commCr >= 4.5, `Commercial zoning ink contrast ${commCr.toFixed(2)} < 4.5`);
      assert.ok(resCr >= 4.5, `Residential zoning ink contrast ${resCr.toFixed(2)} < 4.5`);
    }

    for (const variant of brandVariants) {
      const bannerTitleCr = computeContrastRatio(
        variant.branding.primaryOnColorRgb,
        variant.branding.primaryRgb
      );
      const bannerSubCr = computeContrastRatio(
        variant.branding.primaryOnColorMutedRgb,
        variant.branding.primaryRgb
      );
      const ratesInk = resolveCadastreRatesInkRgb(variant.branding);
      const ratesWhiteCr = computeContrastRatio(ratesInk, CADASTRE_PDF_WCAG_COLORS.white);
      const ratesAltCr = computeContrastRatio(ratesInk, CADASTRE_PDF_WCAG_COLORS.altRowBg);

      assert.ok(bannerTitleCr >= 4.5, `cadastre (${variant.label}): banner title CR ${bannerTitleCr.toFixed(2)} < 4.5`);
      assert.ok(bannerSubCr >= 4.5, `cadastre (${variant.label}): banner subtitle CR ${bannerSubCr.toFixed(2)} < 4.5`);
      assert.ok(ratesWhiteCr >= 4.5, `cadastre (${variant.label}): rates white CR ${ratesWhiteCr.toFixed(2)} < 4.5`);
      assert.ok(ratesAltCr >= 4.5, `cadastre (${variant.label}): rates altRow CR ${ratesAltCr.toFixed(2)} < 4.5`);
    }

    // 2. 30-parcel, 31-parcel, and 50-parcel pagination + legend clearance + Page X of N verification
    for (const count of [30, 31, 50]) {
      let drawRecords: readonly PdfDrawRecord[] = [];
      const bytes = await buildCadastreGisPdfBytes(makeParcels(count), {
        mode: 'filtered',
        dateStr: '2026-12-29',
        tenantId: 'tenant-gis-test',
        branding: count === 31 ? brandVariants[1].branding : count === 50 ? brandVariants[2].branding : brandVariants[0].branding,
        onDrawRecords: (recs) => {
          drawRecords = recs;
        },
      });

      assert.ok(bytes.length > 1000, `Expected valid PDF bytes for ${count}-parcel export`);
      assertDrawRecordInvariants(drawRecords, {
        pageWidth: A4_PAGE_HEIGHT,
        marginX: 28,
        label: `cadastreExportService.buildCadastreGisPdfBytes (${count} parcels)`,
      });

      const pageIndices = Array.from(new Set(drawRecords.map((r) => r.pageIndex))).sort((a, b) => a - b);
      const totalPages = pageIndices.length;
      assert.ok(totalPages >= 2, `Expected multi-page PDF for ${count} parcels (got ${totalPages})`);

      // Every page 0..N-1 must have exactly one "Page (i+1) of N" footer record
      for (let p = 0; p < totalPages; p += 1) {
        const expectedLabel = `Page ${p + 1} of ${totalPages}`;
        const pageNumRecs = drawRecords.filter(
          (r) => r.pageIndex === p && r.zone === 'footer' && /^Page \d+ of \d+$/.test(r.text)
        );
        assert.equal(
          pageNumRecs.length,
          1,
          `${count} parcels (page ${p}): expected exactly 1 page-number record, got ${pageNumRecs.length}`
        );
        assert.equal(pageNumRecs[0].text, expectedLabel);
      }

      // Legend must be drawn in the body zone cleanly above the footer band
      const legendRec = drawRecords.find(
        (r) => r.zone === 'body' && r.text.includes('LEGEND')
      );
      assert.ok(legendRec, `${count} parcels: expected LEGEND heading in body draw records`);
    }

    // 3. Error path in generateCadastreGisPdf must NOT invoke window.print()
    let printCalls = 0;
    const globalObj = globalThis as unknown as { window?: unknown };
    const prevWindow = globalObj.window;
    globalObj.window = {
      print: () => {
        printCalls += 1;
      },
    };
    try {
      await assert.rejects(
        () => generateCadastreGisPdf([], { mode: 'filtered' }),
        /No records to export/i
      );
      assert.equal(printCalls, 0, 'generateCadastreGisPdf must never call window.print() on error');
    } finally {
      if (prevWindow === undefined) {
        delete globalObj.window;
      } else {
        globalObj.window = prevWindow;
      }
    }
  });
});
