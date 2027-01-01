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
  serializeCsvRow,
  type AssemblyExportPayload,
} from '@/services/proformaExportService';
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

  it('exports FY 2025/26 MPBL Item 139 DC basis and fail-closed unverified notices when AI report is offline', async () => {
    const asIsScenario = calculateBlendedAsIsBulk(SAMPLE_PARCELS);
    const proposedScenario = calculateScenarioBulk(1200, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(SAMPLE_PARCELS, 'MU2', {
      asIsScenario,
      proposedScenario,
    });
    assert.ok(proformaInputs.developmentChargesZar > 0, 'Default DC must be non-zero for MU2 rezoning lift');

    const proformaSummary = calculateDevelopmentProforma(
      proposedScenario.permissibleGlaSqm,
      proformaInputs,
    );

    const offlineReport: StatutoryFeasibilityReport = {
      overallFeasibilityScore: null,
      recommendationRating: 'UNVERIFIED_OFFLINE',
      summaryCommentary:
        'AI statutory feasibility review is currently unavailable (HTTP 500). Deterministic CoCT DMS 2015 summary only.',
      recommendedMix: [],
      statutoryHurdles: [
        {
          title: 'CoCT Municipal Planning By-Law Section 42(a) Rezoning Application',
          severity: 'MEDIUM',
          byLawReference: 'CoCT MPBL Section 42(a)',
          description: 'Formal rezoning required under CoCT MPBL Section 42(a).',
          mitigationStrategy: 'Request pre-application consultation under CoCT MPBL Section 70.',
        },
        {
          title: 'Bulk Engineering Services & Development Charges (MPBL Item 139)',
          severity: 'MEDIUM',
          byLawReference: 'CoCT MPBL Item 139 (FY 2025/26 Tariff Schedule)',
          description: 'Advisory FY 2025/26 DC estimate.',
          mitigationStrategy: 'Confirm bulk services capacity with CoCT.',
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Unverified — manual City of Cape Town Water & Sanitation verification required.',
        electricalGridSupply: 'Unverified — manual City of Cape Town / Eskom substation verification required.',
        trafficAndAccessScore: null,
      },
      projectedGdvZar: proposedScenario.estimatedGdvZar,
      estimatedTimelineMonths: null,
      generatedAt: '2026-12-30T10:00:00.000Z',
      isOfflineFallback: true,
      aiUnavailableReason: 'HTTP 500',
    };

    const payload: AssemblyExportPayload = {
      parcels: SAMPLE_PARCELS,
      combinedAreaSqm: 1200,
      combinedPerimeterMeters: 164,
      asIsScenario,
      proposedScenario,
      comparison,
      proformaInputs,
      proformaSummary,
      aiReport: offlineReport,
      generatedAt: '2026-12-30T10:00:00.000Z',
    };

    const csv = buildAssemblyCsv(payload);
    assert.ok(csv.includes(String(proformaInputs.developmentChargesZar)), 'CSV must export non-zero DC figure');
    assert.ok(csv.includes('FY 2025/26'), 'CSV must state FY 2025/26 DC tariff basis');
    assert.ok(csv.includes('MPBL Item 139'), 'CSV must cite MPBL Item 139');
    assert.ok(csv.includes('UNVERIFIED'), 'CSV must mark offline AI review as UNVERIFIED');
    assert.ok(csv.includes('AI Unavailable (Offline)'), 'CSV must indicate AI is unavailable offline');
    assert.ok(!csv.includes('CoCT Heuristic Model'), 'CSV must not emit CoCT Heuristic Model label');
    assert.ok(!csv.includes('450m'), 'CSV must not include fabricated substation claims');
    assert.ok(!csv.includes('MPBL Item 42(a) & DMS Section 141'), 'CSV must not include invalid MPBL citation');

    const pdfBytes = await buildAssemblyPdf(payload);
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 900, 'Offline fail-closed PDF must be non-empty');
    assert.ok(Buffer.from(pdfBytes).toString('latin1').startsWith('%PDF-'));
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
