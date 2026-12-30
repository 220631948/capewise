/**
 * ============================================================
 * FILE: src/services/__tests__/proformaExportService.unit.test.ts
 * PURPOSE:
 *   Unit tests for proformaExportService covering RFC 4180 CSV escaping,
 *   spreadsheet formula neutralization, non-empty pdf-lib PDF generation
 *   across Assembly, Rates, and UDZ studios, Annexure 6 unverified
 *   utilities exclusion retention, optional aiReport / null eligibility
 *   handling, and UDZ amortization schedule columns.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  ANNEXURE6_UNVERIFIED_NOTICE,
  PROFORMA_ESTIMATE_DISCLAIMER,
  UDZ_DEFAULT_PROVENANCE_NOTE,
  UDZ_LAND_EXCLUSION_WARNING,
  buildAssemblyCsv,
  buildAssemblyPdf,
  buildRatesCsv,
  buildRatesPdf,
  buildUdzCsv,
  buildUdzPdf,
  escapeCsvCell,
  exportAssemblyPdf,
  exportRatesPdf,
  exportUdzPdf,
  resolveProformaThemeTokens,
  serializeCsvRow,
  type AssemblyExportPayload,
} from '@/services/proformaExportService';
import { computeContrastRatio } from '@/services/branding/pdfBrandingAdapter';
import type { BrandingResolutionInput } from '@/services/branding/types';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';
import { computeCoctRates } from '@/services/SpatialComputationService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import {
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
} from '@/services/siteAssemblyService';
import type { AssembledParcel, StatutoryFeasibilityReport } from '@/types/siteAssembly';

const SAMPLE_PARCELS: AssembledParcel[] = [
  {
    id: 'erf-1001',
    erfNumber: '1001',
    suburb: 'Woodstock',
    municipality: 'City of Cape Town',
    areaSqm: 620,
    currentZoning: 'SR1',
    currentValuationZar: 3_100_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.445, -33.927],
            [18.446, -33.927],
            [18.446, -33.928],
            [18.445, -33.928],
            [18.445, -33.927],
          ],
        ],
      },
    },
  },
  {
    id: 'erf-1002',
    erfNumber: '1002',
    suburb: 'Woodstock, Upper',
    municipality: 'City of Cape Town',
    areaSqm: 580,
    currentZoning: 'SR1',
    currentValuationZar: 2_900_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.446, -33.927],
            [18.447, -33.927],
            [18.447, -33.928],
            [18.446, -33.928],
            [18.446, -33.927],
          ],
        ],
      },
    },
  },
];

function makeAssemblyPayload(aiReport?: StatutoryFeasibilityReport | null): AssemblyExportPayload {
  const combinedAreaSqm = 1200;
  const asIsScenario = calculateScenarioBulk(combinedAreaSqm, 'SR1');
  const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
  const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

  return {
    parcels: SAMPLE_PARCELS,
    combinedAreaSqm,
    combinedPerimeterMeters: 164,
    asIsScenario,
    proposedScenario,
    comparison,
    aiReport: aiReport ?? null,
    generatedAt: '2026-12-26T10:00:00.000Z',
  };
}

describe('proformaExportService unit suite', () => {
  it('escapes RFC 4180 CSV cells and neutralizes spreadsheet formula prefixes', () => {
    assert.strictEqual(escapeCsvCell('Woodstock, Upper'), '"Woodstock, Upper"');
    assert.strictEqual(escapeCsvCell('Say "Hello"'), '"Say ""Hello"""');
    assert.strictEqual(escapeCsvCell('Line1\nLine2'), '"Line1\nLine2"');

    // Formula neutralization for =, +, -, @
    assert.strictEqual(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.strictEqual(escapeCsvCell('+1+1'), "'+1+1");
    assert.strictEqual(escapeCsvCell('-cmd|calc'), "'-cmd|calc");
    assert.strictEqual(escapeCsvCell('@HYPERLINK("x")'), `"'@HYPERLINK(""x"")"`);

    // Numeric values remain plain numbers
    assert.strictEqual(escapeCsvCell(-2500), '-2500');
    assert.strictEqual(serializeCsvRow(['Erf 1001', '=2+2', 1200]), `Erf 1001,'=2+2,1200`);
  });

  it('builds valid Assembly CSV and PDF with and without aiReport, retaining statutory disclaimer', async () => {
    const payloadWithoutAi = makeAssemblyPayload(null);
    const csvNoAi = buildAssemblyCsv(payloadWithoutAi);

    assert.ok(csvNoAi.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
    assert.ok(csvNoAi.includes('"Woodstock, Upper"'), 'CSV must RFC-4180 quote suburbs with commas');
    assert.ok(csvNoAi.includes('1001') && csvNoAi.includes('1002'), 'CSV must list assembled parcels');
    assert.ok(csvNoAi.includes(DOSSIER_STATUTORY_DISCLAIMER), 'CSV must include canonical statutory disclaimer');

    const pdfBytesNoAi = await buildAssemblyPdf(payloadWithoutAi);
    assert.ok(pdfBytesNoAi instanceof Uint8Array && pdfBytesNoAi.length > 800, 'PDF without AI report must be non-empty');
    assert.ok(Buffer.from(pdfBytesNoAi).toString('latin1').startsWith('%PDF-'), 'Output must start with %PDF-');

    const aiReport: StatutoryFeasibilityReport = {
      overallFeasibilityScore: 84,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary: 'Consolidation unlocks MU2 bulk with strong transit corridor alignment.',
      recommendedMix: [
        { category: 'Residential Apartments', percentage: 70, allocatedGlaSqm: 3360 },
        { category: 'Ground Floor Retail', percentage: 30, allocatedGlaSqm: 1440 },
      ],
      statutoryHurdles: [
        {
          title: 'Heritage Overlay Review',
          severity: 'MEDIUM',
          byLawReference: 'CoCT MPBL Section 162',
          description: 'Adjacent heritage character zone requires facade sensitivity.',
          mitigationStrategy: 'Submit pre-application HPO massing envelope.',
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Adequate',
        electricalGridSupply: 'Upgrade required',
        trafficAndAccessScore: 78,
      },
      projectedGdvZar: 95_000_000,
      estimatedTimelineMonths: 14,
      generatedAt: '2026-12-26T10:00:00.000Z',
    };

    const payloadWithAi = makeAssemblyPayload(aiReport);
    const csvWithAi = buildAssemblyCsv(payloadWithAi);
    assert.ok(csvWithAi.includes('Heritage Overlay Review'), 'CSV with AI report must include hurdles');
    assert.ok(csvWithAi.includes('HIGHLY_FEASIBLE'), 'CSV with AI report must include rating');

    const pdfBytesWithAi = await buildAssemblyPdf(payloadWithAi);
    assert.ok(pdfBytesWithAi instanceof Uint8Array && pdfBytesWithAi.length > pdfBytesNoAi.length, 'PDF with AI report must render additional findings');
    assert.ok(Buffer.from(pdfBytesWithAi).toString('latin1').startsWith('%PDF-'));
  });

  it('includes blended baseline indicators, contiguity status, and proforma breakdown in Assembly CSV and PDF', async () => {
    const mixedParcels: AssembledParcel[] = [
      SAMPLE_PARCELS[0],
      {
        ...SAMPLE_PARCELS[1],
        currentZoning: 'GB1',
        geometry: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.51, -33.91],
                [18.52, -33.91],
                [18.52, -33.92],
                [18.51, -33.92],
                [18.51, -33.91],
              ],
            ],
          },
        },
      },
    ];

    const asIsScenario = calculateBlendedAsIsBulk(mixedParcels);
    const proposedScenario = calculateScenarioBulk(1200, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = {
      ...createDefaultProformaInputs(mixedParcels, 'MU2'),
      developmentChargesZar: 450_000,
    };
    const proformaSummary = calculateDevelopmentProforma(
      proposedScenario.permissibleGlaSqm,
      proformaInputs,
    );

    const payload: AssemblyExportPayload = {
      parcels: mixedParcels,
      combinedAreaSqm: 1200,
      combinedPerimeterMeters: 164,
      asIsScenario,
      proposedScenario,
      comparison,
      proformaInputs,
      proformaSummary,
      generatedAt: '2026-12-28T10:00:00.000Z',
    };

    const csv = buildAssemblyCsv(payload);
    assert.ok(csv.includes('Blended Multi-Zone Baseline'), 'CSV must include blended baseline indicator');
    assert.ok(csv.includes('Non-Contiguous (Boundary Warning)'), 'CSV must include contiguity status');
    assert.ok(csv.includes('Gross Development Value (GDV)'), 'CSV must include GDV proforma row');
    assert.ok(csv.includes('Total Development Cost'), 'CSV must include Total Development Cost row');
    assert.ok(csv.includes('Net Development Profit'), 'CSV must include Net Development Profit row');
    assert.ok(csv.includes('Profit on Cost (%)'), 'CSV must include Profit on Cost row');
    assert.ok(csv.includes('Profit on GDV (%)'), 'CSV must include Profit on GDV row');
    assert.ok(csv.includes('Residual Land Value'), 'CSV must include Residual Land Value row');
    assert.ok(csv.includes(PROFORMA_ESTIMATE_DISCLAIMER), 'CSV must include proforma estimate disclaimer');

    const pdfBytesWithProforma = await buildAssemblyPdf(payload);
    const pdfBytesWithoutProforma = await buildAssemblyPdf({
      ...payload,
      proformaInputs: null,
      proformaSummary: null,
    });
    assert.ok(Buffer.from(pdfBytesWithProforma).toString('latin1').startsWith('%PDF-'));
    assert.ok(
      pdfBytesWithProforma.length > pdfBytesWithoutProforma.length,
      'PDF with proforma breakdown must include additional proforma table content',
    );
  });

  it('builds CoCT FY2026/27 Rates CSV and PDF preserving unverified Annexure 6 exclusion notice', async () => {
    const calculation = computeCoctRates({
      marketValueZar: 2_500_000,
      category: 'residential',
      meterSizeMm: 20,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
    });

    const csv = buildRatesCsv({
      calculation,
      erfNumber: '4412',
      zoning: 'SR1',
      meterSizeMm: 20,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
      generatedAt: '2026-12-26T10:00:00.000Z',
    });

    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('2026_27_POST_SAPOA'));
    assert.ok(csv.includes('4412'));
    assert.ok(csv.includes(ANNEXURE6_UNVERIFIED_NOTICE), 'Rates CSV must retain unverified Annexure 6 exclusion notice');
    assert.ok(csv.includes('PENDING_PRIMARY_ANNEXURE6_PDF'));

    const pdfBytes = await buildRatesPdf({
      calculation,
      erfNumber: '4412',
      zoning: 'SR1',
      meterSizeMm: 20,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
      generatedAt: '2026-12-26T10:00:00.000Z',
    });

    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 800, 'Rates PDF must be non-empty');
    assert.ok(Buffer.from(pdfBytes).toString('latin1').startsWith('%PDF-'));
  });

  it('builds UDZ Section 13quat CSV and PDF with full annualSchedule rows, provenance, and null eligibility handling', async () => {
    const amortization = UdzTaxService.calculateAmortization({
      capexZar: 10_000_000,
      projectType: 'new_erection',
      acquisitionMode: 'direct_cost',
      marginalTaxRatePercent: 27,
      discountRatePercent: 10,
    });

    const csvNullEligibility = buildUdzCsv({
      amortization,
      eligibility: null,
      erfNumber: null,
      suburb: null,
      generatedAt: '2026-12-26T10:00:00.000Z',
    });

    assert.ok(csvNullEligibility.startsWith('\uFEFF'));
    assert.ok(csvNullEligibility.includes('Allowance %'));
    assert.ok(csvNullEligibility.includes('Tax Write-Off (ZAR)'));
    assert.ok(csvNullEligibility.includes('Cash Tax Savings (ZAR)'));
    assert.ok(csvNullEligibility.includes('Cumulative Savings (ZAR)'));
    assert.ok(csvNullEligibility.includes('NPV Present Value (ZAR)'));
    assert.ok(csvNullEligibility.includes(UDZ_LAND_EXCLUSION_WARNING), 'UDZ CSV must include s13quat(1) land exclusion warning');
    assert.ok(csvNullEligibility.includes(UDZ_DEFAULT_PROVENANCE_NOTE), 'UDZ CSV must include default provenance note when eligibility is null');

    // Verify all 11 years of new_erection schedule are present
    for (const row of amortization.annualSchedule) {
      assert.ok(csvNullEligibility.includes(`Year ${row.year}`), `Missing Year ${row.year} in UDZ CSV`);
    }

    const pdfBytes = await buildUdzPdf({
      amortization,
      eligibility: null,
      erfNumber: '9001',
      suburb: 'Cape Town CBD',
      pinnedScenarios: [
        {
          id: 'pin-1',
          label: 'Scenario 1: New Erection (11y)',
          projectType: 'new_erection',
          acquisitionMode: 'direct_cost',
          rawExpenditureZar: 10_000_000,
          totalQualifyingCapexZar: 10_000_000,
          marginalTaxRatePercent: 27,
          discountRatePercent: 10,
          year1TaxShelterZar: amortization.annualSchedule[0].taxSavingsZar,
          totalTaxSavingsZar: amortization.totalTaxSavingsZar,
          npvTaxSavingsZar: amortization.npvTaxSavingsZar,
          createdAt: '2026-12-26T10:00:00.000Z',
        },
      ],
      generatedAt: '2026-12-26T10:00:00.000Z',
    });

    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 900, 'UDZ PDF must be non-empty');
    assert.ok(Buffer.from(pdfBytes).toString('latin1').startsWith('%PDF-'));
  });

  it('guarantees WCAG 2.1 AA (>= 4.5:1) contrast across default and Enterprise white-label branding tokens', () => {
    const white = { r: 1, g: 1, b: 1 };
    const brandingInputs: Array<BrandingResolutionInput | null> = [
      null,
      {
        agencyName: 'Atlantic Property Partners',
        whiteLabeling: true,
        primaryColorHex: '#0284c7',
      },
      {
        agencyName: 'Table Bay Developments',
        whiteLabeling: true,
        primaryColorHex: '#0f172a',
      },
      {
        agencyName: 'Sunlit Estates',
        whiteLabeling: true,
        primaryColorHex: '#facc15',
      },
      {
        agencyName: 'Chalk White Capital',
        whiteLabeling: true,
        primaryColorHex: '#ffffff',
      },
      {
        agencyName: 'Emerald Urban Holdings',
        whiteLabeling: true,
        primaryColorHex: '#059669',
      },
    ];

    for (const input of brandingInputs) {
      const label = input?.agencyName ?? 'Default CapeWise';
      const tokens = resolveProformaThemeTokens(input);

      assert.ok(
        computeContrastRatio(tokens.headerText, tokens.primary) >= 4.5,
        `${label}: headerText on primary must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.headerSubtext, tokens.primary) >= 4.5,
        `${label}: headerSubtext on primary must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.warningText, tokens.warningBg) >= 4.5,
        `${label}: warningText on warningBg must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.successText, white) >= 4.5,
        `${label}: successText on white must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.successText, tokens.surfaceLight) >= 4.5,
        `${label}: successText on surfaceLight must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.primaryDark, tokens.surfaceLight) >= 4.5,
        `${label}: primaryDark on surfaceLight must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.primaryDark, white) >= 4.5,
        `${label}: primaryDark on white must be >= 4.5:1`
      );
      assert.ok(
        computeContrastRatio(tokens.textMuted, tokens.surfaceLight) >= 4.5,
        `${label}: textMuted on surfaceLight must be >= 4.5:1`
      );
    }
  });

  it('wraps 6+ assembled erven within colWidth - 12, avoids premature table clipping, and wraps multi-line AI hurdles', async () => {
    const sixParcels: AssembledParcel[] = Array.from({ length: 6 }, (_, idx) => ({
      ...SAMPLE_PARCELS[idx % 2],
      id: `erf-${2001 + idx}`,
      erfNumber: String(2001 + idx),
      suburb: idx % 2 === 0 ? 'Woodstock' : 'Salt River',
      areaSqm: 500 + idx * 25,
      currentValuationZar: 3_000_000 + idx * 250_000,
    }));

    const combinedAreaSqm = sixParcels.reduce((sum, p) => sum + p.areaSqm, 0);
    const asIsScenario = calculateBlendedAsIsBulk(sixParcels);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = {
      ...createDefaultProformaInputs(sixParcels, 'MU2'),
      salesRatePerSqmZar: 45_000,
    };
    const proformaSummary = calculateDevelopmentProforma(12_450, proformaInputs);

    const fittingAssumptionText = 'R 45 000/m2 x 12 450 m2 (Blended MU2 + GR4)';
    const aiReport: StatutoryFeasibilityReport = {
      overallFeasibilityScore: 81,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary: 'Six-parcel consolidation unlocks mixed-use transit-oriented bulk.',
      recommendedMix: [
        { category: 'Residential Apartments', percentage: 75, allocatedGlaSqm: 9338 },
        { category: 'Active Ground Retail', percentage: 25, allocatedGlaSqm: 3112 },
      ],
      statutoryHurdles: [
        {
          title: 'Heritage Protection Overlay Zone Massing Review',
          severity: 'HIGH',
          byLawReference: 'CoCT MPBL Section 162 & NHRA Section 38',
          description: 'Combined frontage triggers HIA and streetscape massing review.',
          mitigationStrategy:
            'Submit pre-application heritage massing envelope with stepped street podium and set-back upper storeys.',
        },
        {
          title: 'Proforma Assumption Verification',
          severity: 'LOW',
          byLawReference: 'Advisory Benchmark',
          description: 'Benchmark revenue verification.',
          mitigationStrategy: fittingAssumptionText,
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Adequate',
        electricalGridSupply: 'Upgrade required',
        trafficAndAccessScore: 76,
      },
      projectedGdvZar: proformaSummary.grossDevelopmentValueZar,
      estimatedTimelineMonths: 16,
      generatedAt: '2026-12-30T10:00:00.000Z',
    };

    const pdfBytes = await buildAssemblyPdf({
      parcels: sixParcels,
      combinedAreaSqm,
      combinedPerimeterMeters: 280,
      asIsScenario,
      proposedScenario,
      comparison,
      proformaInputs,
      proformaSummary,
      aiReport,
      generatedAt: '2026-12-30T10:00:00.000Z',
    });

    const pages = await extractPdfTextOps(pdfBytes);
    const allOps = pages.flat();
    const combinedText = allOps.map((op) => op.text).join(' ');

    // 1. All six erven appear in the left column (x === 36) wrapped across >= 2 lines,
    //    and every rendered line fits strictly within colWidth - 12 (249.64pt).
    const measureDoc = await PDFDocument.create();
    const { StandardFonts } = await import('pdf-lib');
    const boldFont = await measureDoc.embedFont(StandardFonts.HelveticaBold);
    const maxLeftColWidth = (595.28 - 72) / 2 - 12;

    const leftColParcelLines = allOps.filter(
      (op) =>
        op.x >= 35 &&
        op.x <= 37 &&
        op.fontSize === 9 &&
        (op.text.includes('6 Erven') || /200[1-6]/.test(op.text))
    );
    assert.ok(
      leftColParcelLines.length >= 2,
      `Expected 6 assembled erven to wrap across >= 2 lines in left column, got ${leftColParcelLines.length}`
    );
    for (const op of leftColParcelLines) {
      const renderedWidth = boldFont.widthOfTextAtSize(op.text, op.fontSize);
      assert.ok(
        renderedWidth <= maxLeftColWidth + 0.01,
        `Left-column line "${op.text}" width ${renderedWidth.toFixed(2)}pt exceeds colWidth - 12 (${maxLeftColWidth.toFixed(2)}pt)`
      );
    }
    const combinedLeftErven = leftColParcelLines.map((op) => op.text).join(' ');
    for (let i = 2001; i <= 2006; i += 1) {
      assert.ok(
        combinedLeftErven.includes(`Erf ${i}`),
        `Left column wrapped lines must include Erf ${i}`
      );
    }

    // 2. Fitting table string renders without ellipsis in drawTable (column width 195pt >= 180pt)
    assert.ok(
      combinedText.includes(fittingAssumptionText),
      'Fitting table string must render intact without ellipsis truncation'
    );
    assert.ok(
      !allOps.some((op) => op.text.includes('R 45 000/m2 x 12 450 m2...')),
      'Table string must not be sliced with ellipsis'
    );

    // 3. Multi-line AI hurdle wraps across multiple lines without dropping words
    const mitigationOps = allOps.filter(
      (op) =>
        op.text.includes('pre-application heritage') ||
        op.text.includes('stepped street podium') ||
        op.text.includes('upper storeys.')
    );
    assert.ok(
      mitigationOps.length >= 2,
      'Multi-line AI hurdle mitigation should wrap across multiple lines'
    );
    assert.ok(
      combinedText.includes('upper storeys.'),
      'Wrapped AI hurdle mitigation must preserve trailing words without clipping'
    );
  });

  it('embeds Enterprise white-label branding, PNG logo, author, complete custom disclaimers, and branded filenames', async () => {
    const TINY_PNG_DATA_URL =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const customDisclaimer =
      'ATLANTIC PROPERTY PARTNERS NOTICE: Prepared exclusively for Investment Committee review under NDA-2026-8841.';
    const enterpriseBranding: BrandingResolutionInput = {
      agencyName: 'Atlantic Property Partners',
      whiteLabeling: true,
      primaryColorHex: '#0f172a',
      logoUrl: TINY_PNG_DATA_URL,
      customDisclaimer,
    };

    // 1. Assembly PDF with inline Enterprise custom disclaimer
    const assemblyBytes = await buildAssemblyPdf({
      ...makeAssemblyPayload(null),
      branding: enterpriseBranding,
    });
    const assemblyDoc = await PDFDocument.load(assemblyBytes);
    assert.strictEqual(assemblyDoc.getAuthor(), 'Atlantic Property Partners');

    // Verify embedded PNG logo XObject is present on page 1
    const firstPageResources = assemblyDoc
      .getPages()[0]
      .node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const xObjects = firstPageResources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    assert.ok(
      xObjects && xObjects.entries().length > 0,
      'Enterprise PDF with PNG logo must embed an XObject image'
    );

    const assemblyPages = await extractPdfTextOps(assemblyBytes);
    const page1Ops = assemblyPages[0];
    const page1Text = page1Ops.map((op) => op.text).join(' ');
    assert.ok(
      page1Text.includes('ATLANTIC PROPERTY PARTNERS SITE ASSEMBLY DOSSIER'),
      'Header banner must display white-label agency name'
    );
    assert.ok(
      page1Text.includes('City of Cape Town Development Management Department.'),
      'Footer must preserve final words of DOSSIER_STATUTORY_DISCLAIMER without slice(0, 3) truncation'
    );
    assert.ok(
      page1Text.includes('NDA-2026-8841.'),
      'Footer must preserve complete Enterprise customDisclaimer'
    );
    // Verify all footer text ops are >= 7.0pt and do not overlap body text
    const footerOps = page1Ops.filter((op) => op.y < 110);
    assert.ok(footerOps.length >= 4, 'Footer must render all wrapped disclaimer lines');
    for (const op of footerOps) {
      assert.ok(
        op.fontSize >= 7.0,
        `Footer font size must be >= 7.0pt, got ${op.fontSize}pt for "${op.text}"`
      );
    }

    // 2. Very long Enterprise custom disclaimer triggers overflow page without body overlap or truncation
    const longCustomDisclaimer = Array.from(
      { length: 10 },
      (_, idx) =>
        `Clause ${idx + 1}: Atlantic Property Partners statutory disclosure paragraph confirming independent town planning verification is mandatory before capital commitment.`
    ).join(' ');
    const overflowBytes = await buildRatesPdf({
      calculation: computeCoctRates({
        marketValueZar: 4_500_000,
        category: 'commercial',
        meterSizeMm: 25,
        includeFixedUtilities: true,
        annexure6FixedVerified: false,
      }),
      erfNumber: '7721',
      zoning: 'GB1',
      meterSizeMm: 25,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
      generatedAt: '2026-12-30T10:00:00.000Z',
      branding: {
        ...enterpriseBranding,
        customDisclaimer: longCustomDisclaimer,
      },
    });
    const overflowDoc = await PDFDocument.load(overflowBytes);
    assert.ok(
      overflowDoc.getPageCount() >= 2,
      'Oversized statutory + custom disclaimer must append an overflow disclaimer page'
    );
    const overflowPages = await extractPdfTextOps(overflowBytes);
    const overflowCombinedText = overflowPages.flat().map((op) => op.text).join(' ');
    assert.ok(
      overflowCombinedText.includes('Clause 10:'),
      'Overflow disclaimer page must preserve every clause of a long customDisclaimer'
    );
    assert.ok(
      overflowCombinedText.includes('City of Cape Town Development Management Department.'),
      'Overflow disclaimer page must preserve complete DOSSIER_STATUTORY_DISCLAIMER'
    );

    // 3. Branded vs default filenames across all three export*Pdf functions
    const capturedDownloads: string[] = [];
    const prevDocument = globalThis.document;
    const prevCreateObjectURL = URL.createObjectURL;
    const prevRevokeObjectURL = URL.revokeObjectURL;
    const prevSetTimeout = globalThis.setTimeout;

    URL.createObjectURL = () => 'blob:mock-url';
    URL.revokeObjectURL = () => {};
    (globalThis as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((
      fn: (...args: unknown[]) => void
    ) => {
      void fn;
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        href: '',
        style: { display: '' },
        setAttribute: (name: string, val: string) => {
          if (name === 'download') capturedDownloads.push(val);
        },
        click: () => {},
      }),
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
    };

    try {
      const ratesPayload = {
        calculation: computeCoctRates({
          marketValueZar: 2_500_000,
          category: 'residential' as const,
          meterSizeMm: 20 as const,
          includeFixedUtilities: true,
          annexure6FixedVerified: false,
        }),
        erfNumber: '4412',
        zoning: 'SR1',
        meterSizeMm: 20 as const,
        includeFixedUtilities: true,
        annexure6FixedVerified: false,
        generatedAt: '2026-12-30T10:00:00.000Z',
      };
      const udzPayload = {
        amortization: UdzTaxService.calculateAmortization({
          capexZar: 10_000_000,
          projectType: 'new_erection',
          acquisitionMode: 'direct_cost',
          marginalTaxRatePercent: 27,
          discountRatePercent: 10,
        }),
        eligibility: null,
        erfNumber: '9001',
        suburb: 'Cape Town CBD',
        generatedAt: '2026-12-30T10:00:00.000Z',
      };

      // Non-Enterprise default filenames preserved verbatim
      assert.strictEqual(
        await exportAssemblyPdf(makeAssemblyPayload(null)),
        'capewise-assembly-dossier-2026-12-26.pdf'
      );
      assert.strictEqual(
        await exportRatesPdf(ratesPayload),
        'capewise-rates-fy2026-27-4412-2026-12-30.pdf'
      );
      assert.strictEqual(
        await exportUdzPdf(udzPayload),
        'capewise-udz-13quat-9001-2026-12-30.pdf'
      );

      // Enterprise white-label filenames use agency prefix
      assert.strictEqual(
        await exportAssemblyPdf({
          ...makeAssemblyPayload(null),
          branding: enterpriseBranding,
        }),
        'atlantic_property_partners_assembly-dossier-2026-12-26.pdf'
      );
      assert.strictEqual(
        await exportRatesPdf({ ...ratesPayload, branding: enterpriseBranding }),
        'atlantic_property_partners_rates-fy2026-27-4412-2026-12-30.pdf'
      );
      assert.strictEqual(
        await exportUdzPdf({ ...udzPayload, branding: enterpriseBranding }),
        'atlantic_property_partners_udz-13quat-9001-2026-12-30.pdf'
      );
      assert.strictEqual(capturedDownloads.length, 6);
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      URL.createObjectURL = prevCreateObjectURL;
      URL.revokeObjectURL = prevRevokeObjectURL;
      (globalThis as unknown as { setTimeout: typeof setTimeout }).setTimeout = prevSetTimeout;
    }
  });

  it('wires fetchActiveTenantBranding inside PDF export click handlers across all three studio components', () => {
    const studioFiles = [
      'src/components/map/SiteAssemblyStudio.tsx',
      'src/components/rates/RatesCalculatorPanel.tsx',
      'src/components/tax/UdzTaxSimulatorStudio.tsx',
    ];
    for (const relPath of studioFiles) {
      const source = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.ok(
        source.includes("from '@/services/branding/clientBranding'"),
        `${relPath} must import fetchActiveTenantBranding`
      );
      assert.ok(
        /const handleExportPdf\s*=\s*async[\s\S]*?fetchActiveTenantBranding\(\)/.test(source),
        `${relPath} must invoke fetchActiveTenantBranding() inside handleExportPdf`
      );
      assert.ok(
        /export(?:Assembly|Rates|Udz)Pdf\(\{[\s\S]*?branding/.test(source),
        `${relPath} must pass resolved branding to export*Pdf`
      );
    }
  });
});

interface PdfTextOp {
  text: string;
  x: number;
  y: number;
  fontSize: number;
}

async function extractPdfTextOps(pdfBytes: Uint8Array): Promise<PdfTextOp[][]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const result: PdfTextOp[][] = [];

  for (const page of pages) {
    const contentsRef = page.node.get(PDFName.of('Contents'));
    const rawObj = contentsRef ? doc.context.lookup(contentsRef) : undefined;
    const chunks: string[] = [];

    const decodeStream = (obj: unknown) => {
      if (obj instanceof PDFRawStream) {
        try {
          chunks.push(zlib.inflateSync(obj.contents).toString('latin1'));
        } catch {
          chunks.push(Buffer.from(obj.contents).toString('latin1'));
        }
      }
    };

    if (rawObj instanceof PDFRawStream) {
      decodeStream(rawObj);
    } else if (rawObj instanceof PDFArray) {
      for (let i = 0; i < rawObj.size(); i += 1) {
        decodeStream(doc.context.lookup(rawObj.get(i)));
      }
    }

    const stream = chunks.join('\n');
    const ops: PdfTextOp[] = [];
    const blockRe = /BT([\s\S]*?)ET/g;
    for (const blockMatch of stream.matchAll(blockRe)) {
      const block = blockMatch[1];
      const tfMatch = /\/[^\s]+\s+([\d.]+)\s+Tf/.exec(block);
      const tmMatch = /1\s+0\s+0\s+1\s+([\d.-]+)\s+([\d.-]+)\s+Tm/.exec(block);
      const fontSize = tfMatch ? Number(tfMatch[1]) : 0;
      const x = tmMatch ? Number(tmMatch[1]) : 0;
      const y = tmMatch ? Number(tmMatch[2]) : 0;

      const hexRe = /<([0-9A-Fa-f]{2,})>\s*Tj/g;
      for (const hexMatch of block.matchAll(hexRe)) {
        const decoded = Buffer.from(hexMatch[1], 'hex').toString('latin1');
        ops.push({ text: decoded, x, y, fontSize });
      }
      const litRe = /\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g;
      for (const litMatch of block.matchAll(litRe)) {
        ops.push({
          text: litMatch[1].replace(/\\([()\\])/g, '$1'),
          x,
          y,
          fontSize,
        });
      }
    }
    result.push(ops);
  }

  return result;
}
