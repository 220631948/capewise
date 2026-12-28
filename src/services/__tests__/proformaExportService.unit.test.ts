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
  buildAssemblyXlsx,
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
import {
  createDefaultFeasibilityInput,
  DevelopmentFeasibilityEngine,
} from '@/services/feasibility/developmentFeasibilityEngine';
import AdmZip from 'adm-zip';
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

  it('builds Assembly CSV, PDF, and multi-sheet XLSX with cost stack, CoCT DCs, RLV, IRR, 3x3 sensitivity, and statutory disclaimer', async () => {
    const basePayload = makeAssemblyPayload(null);
    const feasibilityInput = createDefaultFeasibilityInput({
      siteAreaSqm: basePayload.combinedAreaSqm,
      permissibleGlaSqm: basePayload.proposedScenario.permissibleGlaSqm,
      existingGlaSqm: basePayload.asIsScenario.permissibleGlaSqm,
      zoningCode: basePayload.proposedScenario.zoningCode,
      estimatedUnits: basePayload.proposedScenario.estimatedResidentialUnits,
      existingMunicipalValuationZar: 6_000_000,
      parkingZone: 'PT1',
    });
    const feasibility = DevelopmentFeasibilityEngine.evaluate(feasibilityInput);
    const payload: AssemblyExportPayload = {
      ...basePayload,
      feasibility,
    };

    // 1. CSV verification
    const csv = buildAssemblyCsv(payload);
    assert.ok(csv.includes('Residual Land Value (RLV)'), 'CSV must include RLV');
    assert.ok(csv.includes('Annualized IRR (Newton-Raphson)'), 'CSV must include IRR');
    assert.ok(csv.includes('CoCT Development Charges (Total)'), 'CSV must include CoCT DCs');
    assert.ok(csv.includes('Roads & Public Transport'), 'CSV must include DC service classes');
    assert.ok(csv.includes('Sensitivity 3x3'), 'CSV must include 3x3 sensitivity section');
    assert.ok(csv.includes(DOSSIER_STATUTORY_DISCLAIMER), 'CSV must include statutory disclaimer');

    // 2. PDF verification
    const pdfWithoutFeasibility = await buildAssemblyPdf(basePayload);
    const pdfWithFeasibility = await buildAssemblyPdf(payload);
    assert.ok(Buffer.from(pdfWithFeasibility).toString('latin1').startsWith('%PDF-'));
    assert.ok(
      pdfWithFeasibility.length > pdfWithoutFeasibility.length,
      'PDF with feasibility must include additional cost stack and sensitivity tables'
    );

    // 3. Lazy-loaded XLSX multi-sheet workbook verification
    const xlsxBytes = await buildAssemblyXlsx(payload);
    assert.ok(xlsxBytes instanceof Uint8Array && xlsxBytes.length > 1000, 'XLSX must be non-empty');
    assert.equal(xlsxBytes[0], 0x50, 'XLSX must start with ZIP signature P');
    assert.equal(xlsxBytes[1], 0x4b, 'XLSX must start with ZIP signature K');

    const zip = new AdmZip(Buffer.from(xlsxBytes));
    const entryNames = zip.getEntries().map((e) => e.entryName);
    assert.ok(entryNames.includes('[Content_Types].xml'));
    assert.ok(entryNames.includes('xl/workbook.xml'));
    assert.ok(entryNames.includes('xl/worksheets/sheet1.xml'));
    assert.ok(entryNames.includes('xl/worksheets/sheet2.xml'));
    assert.ok(entryNames.includes('xl/worksheets/sheet3.xml'));
    assert.ok(entryNames.includes('xl/worksheets/sheet4.xml'));

    const sheet1Xml = zip.readAsText('xl/worksheets/sheet1.xml');
    const sheet2Xml = zip.readAsText('xl/worksheets/sheet2.xml');
    const sheet3Xml = zip.readAsText('xl/worksheets/sheet3.xml');
    assert.ok(sheet1Xml.includes('Residual Land Value (RLV)'), 'Sheet 1 must contain RLV');
    assert.ok(sheet1Xml.includes(DOSSIER_STATUTORY_DISCLAIMER), 'Sheet 1 must contain disclaimer');
    assert.ok(sheet2Xml.includes('CoCT Development Charges'), 'Sheet 2 must contain CoCT DCs');
    assert.ok(sheet2Xml.includes('PT1/PT2 Parking Capex Savings'), 'Sheet 2 must contain PT savings');
    assert.ok(sheet3Xml.includes('Construction Cost Shock (%)'), 'Sheet 3 must contain 3x3 sensitivity matrix');
  });
});
