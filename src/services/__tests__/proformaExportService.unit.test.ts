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
import {
  ANNEXURE6_UNVERIFIED_NOTICE,
  UDZ_DEFAULT_PROVENANCE_NOTE,
  UDZ_LAND_EXCLUSION_WARNING,
  buildAssemblyCsv,
  buildAssemblyPdf,
  buildRatesCsv,
  buildRatesPdf,
  buildUdzCsv,
  buildUdzPdf,
  escapeCsvCell,
  serializeCsvRow,
  type AssemblyExportPayload,
} from '@/services/proformaExportService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierPdfService';
import { computeCoctRates } from '@/services/SpatialComputationService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import {
  calculateScenarioBulk,
  computeScenarioComparison,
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

  it('includes blended baseline, Rook-contiguity advisories, and proforma metrics in Assembly CSV and PDF', async () => {
    const basePayload = makeAssemblyPayload(null);
    const enrichedPayload: AssemblyExportPayload = {
      ...basePayload,
      asIsScenario: {
        ...basePayload.asIsScenario,
        zoningCode: 'BLENDED',
        blendedFar: 1.25,
        far: 1.25,
      },
      contiguitySource: 'server_rook',
      contiguityEvaluation: {
        isContiguous: true,
        totalParcelsSubmitted: 2,
        clusterCount: 1,
        clusters: [],
        primaryCluster: null,
        disconnectedParcels: [],
        totalAssembledAreaSqm: 1200,
        internalCommonBoundaryLengthMeters: 42.5,
        advisories: [
          {
            code: 'CADASTRAL_SLIVER_GAP_HEALED',
            severity: 'INFO',
            title: 'Digitised survey sliver treated as a shared boundary',
            message: '30 mm gap healed.',
          },
          {
            code: 'SPLIT_ZONING_APPLICATION_REQUIRED',
            severity: 'WARNING',
            title: 'Split zoning across the assemblage',
            message: 'Rezoning required.',
          },
        ],
        evaluatedAt: '2026-12-28T10:00:00.000Z',
        versionPinned: { engineVersion: 'pbi030-1.0.0', dmsVersion: 'DMS 2015' },
      },
      proforma: {
        inputs: {
          landAcquisitionCostZar: 6_000_000,
          constructionCostPerSqmZar: 19_500,
          professionalFeesPercent: 12,
          coctDevelopmentChargesZar: 500_000,
          contingencyPercent: 5,
          financeCarryPercent: 8,
          salesRatePerSqmZar: 28_500,
          targetProfitOnCostPercent: 20,
        },
        permissibleGlaSqm: 4800,
        grossDevelopmentValueZar: 136_800_000,
        constructionCostZar: 93_600_000,
        professionalFeesZar: 11_232_000,
        coctDevelopmentChargesZar: 500_000,
        contingencyZar: 5_241_600,
        financeCarryZar: 9_325_888,
        totalDevelopmentCostZar: 125_899_488,
        netProfitZar: 10_900_512,
        profitOnCostPercent: 8.66,
        profitOnGdvPercent: 7.97,
        residualLandValueZar: -5_018_044,
      },
    };

    const csv = buildAssemblyCsv(enrichedPayload);
    assert.ok(csv.includes('Blended FAR 1.25'), 'CSV must include blended baseline FAR');
    assert.ok(csv.includes('Authoritative Rook-Contiguity Engine'), 'CSV must include contiguity source');
    assert.ok(csv.includes('CADASTRAL_SLIVER_GAP_HEALED'), 'CSV must include sliver gap advisory');
    assert.ok(csv.includes('SPLIT_ZONING_APPLICATION_REQUIRED'), 'CSV must include split zoning advisory');
    assert.ok(csv.includes('Total Development Cost (ZAR)'), 'CSV must include proforma total cost');
    assert.ok(csv.includes('Net Profit (ZAR)'), 'CSV must include proforma net profit');
    assert.ok(csv.includes('Residual Land Value (ZAR)'), 'CSV must include residual land value');

    const basePdf = await buildAssemblyPdf(basePayload);
    const enrichedPdf = await buildAssemblyPdf(enrichedPayload);
    assert.ok(Buffer.from(enrichedPdf).toString('latin1').startsWith('%PDF-'));
    assert.ok(
      enrichedPdf.length > basePdf.length,
      'Enriched assembly PDF must render contiguity and proforma sections',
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
});
