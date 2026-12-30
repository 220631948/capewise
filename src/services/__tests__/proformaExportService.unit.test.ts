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
import { PDFDocument } from 'pdf-lib';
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
  resolveProformaPdfPaletteColors,
  serializeCsvRow,
  type AssemblyExportPayload,
} from '@/services/proformaExportService';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import {
  CANONICAL_CAPEWISE_BRANDING,
  computeContrastRatio,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type { BrandingResolutionInput } from '@/services/branding/types';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierPdfService';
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

  it('meets WCAG 2.1 AA contrast (>= 4.5:1) on all banner, heading, muted, and warning pairs across default, light, and dark themes', () => {
    const scenarios: Array<{ label: string; input: BrandingResolutionInput | null }> = [
      { label: 'Canonical CapeWise', input: null },
      {
        label: 'Enterprise Light Accent (#fef08a)',
        input: { agencyName: 'Sunlit Advisory', whiteLabeling: true, primaryColorHex: '#fef08a' },
      },
      {
        label: 'Enterprise Mid Cyan (#06b6d4)',
        input: { agencyName: 'Coastal Urban', whiteLabeling: true, primaryColorHex: '#06b6d4' },
      },
      {
        label: 'Enterprise Dark Accent (#1e293b)',
        input: { agencyName: 'Table Bay Capital', whiteLabeling: true, primaryColorHex: '#1e293b' },
      },
    ];

    for (const { label, input } of scenarios) {
      const resolved = resolvePdfBranding(input);
      const colors = resolveProformaPdfPaletteColors(resolved);

      const checks: Array<[string, number]> = [
        ['headerTitleInk on primaryBg', computeContrastRatio(colors.headerTitleInk, colors.primaryBg)],
        ['headerSubtitleInk on primaryBg', computeContrastRatio(colors.headerSubtitleInk, colors.primaryBg)],
        ['headingInk on white', computeContrastRatio(colors.headingInk, colors.white)],
        ['headingInk on surfaceLight', computeContrastRatio(colors.headingInk, colors.surfaceLight)],
        ['warningTitleInk on warningBg', computeContrastRatio(colors.warningTitleInk, colors.warningBg)],
        ['textDark on warningBg', computeContrastRatio(colors.textDark, colors.warningBg)],
        ['textDark on white', computeContrastRatio(colors.textDark, colors.white)],
        ['textMuted on white', computeContrastRatio(colors.textMuted, colors.white)],
        ['textMuted on surfaceLight', computeContrastRatio(colors.textMuted, colors.surfaceLight)],
      ];

      for (const [pairName, ratio] of checks) {
        assert.ok(
          ratio >= 4.5,
          `${label}: ${pairName} contrast ${ratio.toFixed(2)}:1 must be >= 4.5:1 (WCAG 2.1 AA)`
        );
      }
    }
  });

  it('applies Enterprise white-label branding (agency name, light/dark accents, PNG logo, custom disclaimer, author metadata, and branded filenames) across all three studios', async () => {
    // Valid 1x1 transparent PNG
    const tinyPngBytes = new Uint8Array(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64'
      )
    );

    const customDisclaimer =
      'Line 1: Confidential investment memorandum prepared exclusively for Harbour Realty Group clients.\n' +
      'Line 2: Subject to formal Town Planning and Deeds Office verification prior to transfer.\n' +
      'Line 3: All figures exclude transfer duty, conveyancing disbursements, and escalation contingencies.\n' +
      'Line 4: Harbour Realty Group (Pty) Ltd — Registered Property Practitioners FFC 2026/00412.';

    const enterpriseLightBranding: BrandingResolutionInput = {
      agencyName: 'Harbour Realty Group',
      whiteLabeling: true,
      primaryColorHex: '#fef08a',
      logoPngBytes: tinyPngBytes,
      customDisclaimer,
    };

    const enterpriseDarkBranding: BrandingResolutionInput = {
      agencyName: 'Table Bay Capital',
      whiteLabeling: true,
      primaryColorHex: '#1e293b',
      logoPngBytes: tinyPngBytes,
      customDisclaimer,
    };

    const assemblyPayload = makeAssemblyPayload(null);
    const ratesCalc = computeCoctRates({
      marketValueZar: 4_200_000,
      category: 'residential',
      meterSizeMm: 20,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
    });
    const udzAmort = UdzTaxService.calculateAmortization({
      capexZar: 12_000_000,
      projectType: 'new_erection',
      acquisitionMode: 'direct_cost',
      marginalTaxRatePercent: 27,
      discountRatePercent: 10,
    });

    // 1. Default CapeWise branding author metadata
    const defaultAssemblyBytes = await buildAssemblyPdf(assemblyPayload);
    const defaultAssemblyDoc = await PDFDocument.load(defaultAssemblyBytes);
    assert.strictEqual(defaultAssemblyDoc.getAuthor(), CANONICAL_CAPEWISE_BRANDING.agencyName);

    // 2. Enterprise light accent on Assembly PDF
    let assemblyRecords: readonly PdfDrawRecord[] = [];
    const brandedAssemblyBytes = await buildAssemblyPdf(
      { ...assemblyPayload, branding: enterpriseLightBranding },
      { onLayoutAudit: (r) => { assemblyRecords = r; } }
    );
    const brandedAssemblyDoc = await PDFDocument.load(brandedAssemblyBytes);
    assert.strictEqual(brandedAssemblyDoc.getAuthor(), 'Harbour Realty Group');
    assert.ok(
      assemblyRecords.some((r) => r.zone === 'header' && r.text.includes('HARBOUR REALTY GROUP')),
      'Assembly header must display Enterprise agency name'
    );
    assert.ok(
      assemblyRecords.some((r) => r.zone === 'body' && r.text.includes('FFC 2026/00412')),
      'Assembly body must include all 4 lines of Enterprise customDisclaimer without dropping line 4'
    );

    // 3. Enterprise dark accent on Rates PDF
    let ratesRecords: readonly PdfDrawRecord[] = [];
    const brandedRatesBytes = await buildRatesPdf(
      {
        calculation: ratesCalc,
        erfNumber: '4412',
        zoning: 'SR1',
        meterSizeMm: 20,
        includeFixedUtilities: true,
        annexure6FixedVerified: false,
        generatedAt: '2026-12-26T10:00:00.000Z',
        branding: enterpriseDarkBranding,
      },
      { onLayoutAudit: (r) => { ratesRecords = r; } }
    );
    const brandedRatesDoc = await PDFDocument.load(brandedRatesBytes);
    assert.strictEqual(brandedRatesDoc.getAuthor(), 'Table Bay Capital');
    assert.ok(
      ratesRecords.some((r) => r.zone === 'header' && r.text.includes('TABLE BAY CAPITAL')),
      'Rates header must display Enterprise agency name'
    );
    assert.ok(
      ratesRecords.some((r) => r.zone === 'body' && r.text.includes('FFC 2026/00412')),
      'Rates body must retain full multi-line customDisclaimer'
    );

    // 4. Enterprise light accent on UDZ PDF
    let udzRecords: readonly PdfDrawRecord[] = [];
    const brandedUdzBytes = await buildUdzPdf(
      {
        amortization: udzAmort,
        eligibility: null,
        erfNumber: '9001',
        suburb: 'Cape Town CBD',
        generatedAt: '2026-12-26T10:00:00.000Z',
        branding: enterpriseLightBranding,
      },
      { onLayoutAudit: (r) => { udzRecords = r; } }
    );
    const brandedUdzDoc = await PDFDocument.load(brandedUdzBytes);
    assert.strictEqual(brandedUdzDoc.getAuthor(), 'Harbour Realty Group');
    assert.ok(
      udzRecords.some((r) => r.zone === 'header' && r.text.includes('HARBOUR REALTY GROUP')),
      'UDZ header must display Enterprise agency name'
    );
    assert.ok(
      udzRecords.some((r) => r.zone === 'body' && r.text.includes('FFC 2026/00412')),
      'UDZ body must retain full multi-line customDisclaimer'
    );

    // 5. Verify branded vs default download filenames via export*Pdf
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const createdLinks: Array<{ download: string }> = [];
    URL.createObjectURL = () => 'blob:proforma-branding-test';
    URL.revokeObjectURL = () => {};
    (globalThis as Record<string, unknown>).document = {
      createElement: () => {
        const link = {
          href: '',
          download: '',
          style: {} as Record<string, string>,
          setAttribute: (name: string, value: string) => {
            if (name === 'download') link.download = value;
            if (name === 'href') link.href = value;
          },
          click: () => {},
          remove: () => {},
        };
        createdLinks.push(link);
        return link;
      },
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
    };
    try {
      const defaultAsmName = await exportAssemblyPdf(assemblyPayload);
      const brandedAsmName = await exportAssemblyPdf({
        ...assemblyPayload,
        branding: enterpriseLightBranding,
      });
      const defaultRatesName = await exportRatesPdf({
        calculation: ratesCalc,
        erfNumber: '4412',
        zoning: 'SR1',
        meterSizeMm: 20,
        includeFixedUtilities: true,
        annexure6FixedVerified: false,
        generatedAt: '2026-12-26T10:00:00.000Z',
      });
      const brandedRatesName = await exportRatesPdf({
        calculation: ratesCalc,
        erfNumber: '4412',
        zoning: 'SR1',
        meterSizeMm: 20,
        includeFixedUtilities: true,
        annexure6FixedVerified: false,
        generatedAt: '2026-12-26T10:00:00.000Z',
        branding: enterpriseLightBranding,
      });
      const brandedUdzName = await exportUdzPdf({
        amortization: udzAmort,
        eligibility: null,
        erfNumber: '9001',
        suburb: 'Cape Town CBD',
        generatedAt: '2026-12-26T10:00:00.000Z',
        branding: enterpriseDarkBranding,
      });

      assert.strictEqual(defaultAsmName, 'capewise-assembly-dossier-2026-12-26.pdf');
      assert.strictEqual(brandedAsmName, 'Harbour_Realty_Group_assembly-dossier-2026-12-26.pdf');
      assert.strictEqual(defaultRatesName, 'capewise-rates-fy2026-27-4412-2026-12-26.pdf');
      assert.strictEqual(brandedRatesName, 'Harbour_Realty_Group_rates-fy2026-27-4412-2026-12-26.pdf');
      assert.strictEqual(brandedUdzName, 'Table_Bay_Capital_udz-13quat-9001-2026-12-26.pdf');
      assert.strictEqual(createdLinks.length, 5);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  it('enforces PdfDocumentEngine layout invariants: zero margin overflows, zero column collisions for 6+ erven, zero premature table clipping, and zero body-to-footer collisions', async () => {
    const eightParcels: AssembledParcel[] = Array.from({ length: 8 }, (_, idx) => ({
      ...SAMPLE_PARCELS[idx % 2],
      id: `erf-${2001 + idx}`,
      erfNumber: String(2001 + idx),
      suburb: idx % 2 === 0 ? 'Woodstock Upper' : 'Salt River',
      areaSqm: 550 + idx * 25,
      currentValuationZar: 3_000_000 + idx * 250_000,
    }));

    const combinedAreaSqm = eightParcels.reduce((sum, p) => sum + p.areaSqm, 0);
    const asIsScenario = calculateBlendedAsIsBulk(eightParcels);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(eightParcels, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(
      proposedScenario.permissibleGlaSqm,
      proformaInputs
    );

    const longMitigationText =
      'Submit pre-application HPO massing envelope with heritage impact statement and facade articulation study.';
    const aiReport: StatutoryFeasibilityReport = {
      overallFeasibilityScore: 81,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary:
        'Eight-parcel consolidation unlocks significant transit-oriented MU2 bulk while requiring coordinated servitude consolidation.',
      recommendedMix: [
        { category: 'Residential Apartments', percentage: 65, allocatedGlaSqm: 6500 },
        { category: 'Active Ground-Floor Retail & Commercial', percentage: 35, allocatedGlaSqm: 3500 },
      ],
      statutoryHurdles: [
        {
          title: 'Heritage Protection Overlay Zone Review',
          severity: 'MEDIUM',
          byLawReference: 'CoCT MPBL Section 162(1)',
          description: 'Heritage character precinct.',
          mitigationStrategy: longMitigationText,
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Upgrade advised',
        electricalGridSupply: 'Substation allowance',
        trafficAndAccessScore: 76,
      },
      projectedGdvZar: 240_000_000,
      estimatedTimelineMonths: 18,
      generatedAt: '2026-12-28T10:00:00.000Z',
    };

    const multiLineDisclaimer =
      'Disclaimer line 1: Independent quantity surveyor confirmation required before committing acquisition capital.\n' +
      'Disclaimer line 2: Municipal development charges vary by bulk service zone and annual CoCT tariff updates.\n' +
      'Disclaimer line 3: Environmental, heritage, and traffic impact approvals remain subject to MPT discretion.\n' +
      'Disclaimer line 4: Issued by Meridian Development Advisors (Pty) Ltd under Enterprise white-label license.';

    let records: readonly PdfDrawRecord[] = [];
    await buildAssemblyPdf(
      {
        parcels: eightParcels,
        combinedAreaSqm,
        combinedPerimeterMeters: 412,
        asIsScenario,
        proposedScenario,
        comparison,
        proformaInputs,
        proformaSummary,
        aiReport,
        generatedAt: '2026-12-28T10:00:00.000Z',
        branding: {
          agencyName: 'Meridian Development Advisors',
          whiteLabeling: true,
          primaryColorHex: '#0f766e',
          customDisclaimer: multiLineDisclaimer,
        },
      },
      { onLayoutAudit: (r) => { records = r; } }
    );

    assert.ok(records.length > 40, 'Expected substantial draw records for 8-parcel assembly PDF');

    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;

    // 1. Zero horizontal margin overflows across all zones
    for (const rec of records) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 0.01,
        `Left margin overflow on page ${rec.pageIndex}: "${rec.text}" at x=${rec.x}`
      );
      assert.ok(
        rec.x + rec.width <= contentRight + 0.05,
        `Right margin overflow on page ${rec.pageIndex}: "${rec.text}" right=${(rec.x + rec.width).toFixed(2)} > ${contentRight.toFixed(2)}`
      );
    }

    // 2. Zero left-to-right column collisions for body text sharing a baseline
    const bodyRecords = records.filter((r) => r.zone === 'body');
    const byPage = new Map<number, PdfDrawRecord[]>();
    for (const rec of bodyRecords) {
      const list = byPage.get(rec.pageIndex) ?? [];
      list.push(rec);
      byPage.set(rec.pageIndex, list);
    }
    for (const [pageIdx, pageRecs] of byPage.entries()) {
      for (let i = 0; i < pageRecs.length; i += 1) {
        for (let j = i + 1; j < pageRecs.length; j += 1) {
          const a = pageRecs[i];
          const b = pageRecs[j];
          if (Math.abs(a.y - b.y) < 1.5) {
            const left = a.x <= b.x ? a : b;
            const right = a.x <= b.x ? b : a;
            assert.ok(
              left.x + left.width <= right.x + 0.05,
              `Horizontal column collision on page ${pageIdx} at y=${a.y.toFixed(1)}: "${left.text}" (right=${(left.x + left.width).toFixed(1)}) overlaps "${right.text}" (x=${right.x.toFixed(1)})`
            );
          }
        }
      }
    }

    // 3. Zero premature clipping of fitting table cells (mitigation text wraps instead of truncating with "...")
    const mitigationRecords = bodyRecords.filter(
      (r) =>
        r.text.includes('pre-application') ||
        r.text.includes('heritage impact') ||
        r.text.includes('articulation') ||
        r.text.includes('study.')
    );
    const combinedMitigation = mitigationRecords.map((r) => r.text).join(' ');
    assert.ok(
      combinedMitigation.includes('Submit pre-application HPO massing envelope') &&
        combinedMitigation.includes('articulation') &&
        combinedMitigation.includes('study.'),
      `Expected wrapped table cell to retain full mitigation text without premature clipping, got: "${combinedMitigation}"`
    );
    assert.ok(
      !mitigationRecords.some((r) => r.text.endsWith('...')),
      'Wrapped table cell must not truncate fitting text with ellipsis'
    );

    // 4. Zero body-to-footer collisions and all 4 lines of customDisclaimer present
    for (const rec of bodyRecords) {
      assert.ok(
        rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.5,
        `Body text collided with reserved footer band on page ${rec.pageIndex}: "${rec.text}" y=${rec.y.toFixed(1)} < ${DEFAULT_RESERVED_FOOTER_HEIGHT}`
      );
    }
    const allBodyText = bodyRecords.map((r) => r.text).join(' ');
    assert.ok(
      allBodyText.includes('Disclaimer line 4') && allBodyText.includes('Enterprise white-label license.'),
      'All 4 lines of customDisclaimer must be rendered in full'
    );
    assert.ok(
      records.some((r) => r.zone === 'footer' && /^Page 1 of \d+$/.test(r.text)),
      'Footer must stamp Page 1 of N pagination'
    );
  });
});
