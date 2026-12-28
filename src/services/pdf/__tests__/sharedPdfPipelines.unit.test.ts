/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/sharedPdfPipelines.unit.test.ts
 * PURPOSE:
 *   Unit test suite covering the shared pdf-lib vector PDF pipelines:
 *   - Property intelligence report builder (buildPropertyReportPdfBytes)
 *   - Investment Committee Deal Memo builder (buildDealMemoPdfBytes)
 *   - Feasibility dossier advisory watermarking (buildDossierPdfFromPayload)
 *   - Tenant white-label branding resolution across all three builders
 *   - Multi-page pagination and unsplit IC sign-off block verification
 *   - Static bundle hygiene (no eager pdf-lib, no react-to-print, no window.print)
 *
 * RESPONSIBILITIES:
 *   - Verify generated PDF byte validity (%PDF- magic header, A4 geometry)
 *   - Decompress PDF content streams to assert text presence/absence
 *   - Verify diagonal advisory watermark on unentitled feasibility previews
 *   - Verify IC sign-off block stays unsplit on a single page even on long memos
 *   - Verify Enterprise white-label branding resolution and PNG logo embedding
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:all` and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - extractPageStreams(pdfBytes): decodes FlateDecode page content streams
 *   - Property report, Deal Memo, Feasibility watermark, and hygiene tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url, node:zlib
 *   - pdf-lib (PDFDocument, PDFName, PDFRawStream)
 *   - @/services/pdf/propertyReportPdfBuilder
 *   - @/services/pdf/dealMemoPdfBuilder
 *   - @/services/dossierPdfService
 *   - @/services/permitwise/FeasibilityDossierService
 *   - @/services/branding/pdfBrandingAdapter
 *
 * DATA FLOW:
 *   Input:  Parcel, DealRecord, FeasibilityDossierPayload, and branding fixtures
 *   Output: Assertions on PDF bytes, A4 geometry, decompressed content streams, and source contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created regression suite for shared pdf-lib report pipelines.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { buildPropertyReportPdfBytes } from '@/services/pdf/propertyReportPdfBuilder';
import { buildDealMemoPdfBytes } from '@/services/pdf/dealMemoPdfBuilder';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
  DEFAULT_ADVISORY_WATERMARK_TEXT,
} from '@/services/dossierPdfService';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import { DataConfidenceTier } from '@/types/confidence';
import type { DealRecord } from '@/types/domain';
import type { ErfRecord } from '@/types/spatial';

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * Extracts decoded ASCII content streams per page from a pdf-lib generated PDF
 * so tests can assert exact text placement and single-page unsplit blocks.
 */
async function extractPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const texts: string[] = [];

  for (const page of pages) {
    const contentsRef = page.node.get(PDFName.of('Contents'));
    const rawObj = contentsRef ? doc.context.lookup(contentsRef) : undefined;
    const chunks: string[] = [];

    const decodeStream = (obj: unknown) => {
      if (obj instanceof PDFRawStream) {
        const bytes = obj.contents;
        try {
          chunks.push(zlib.inflateSync(bytes).toString('latin1'));
        } catch {
          chunks.push(Buffer.from(bytes).toString('latin1'));
        }
      }
    };

    if (rawObj instanceof PDFRawStream) {
      decodeStream(rawObj);
    } else if (rawObj instanceof PDFArray) {
      for (let i = 0; i < rawObj.size(); i++) {
        const item = doc.context.lookup(rawObj.get(i));
        decodeStream(item);
      }
    }

    const joined = chunks.join('\n');
    // Unescape PDF literal strings `(...)` and hex strings `<...>`
    const extractedParts: string[] = [];
    const literalRe = /\(([^)\\]*(?:\\.[^)\\]*)*)\)/g;
    for (const match of joined.matchAll(literalRe)) {
      extractedParts.push(match[1].replace(/\\([()\\])/g, '$1'));
    }
    const hexRe = /<([0-9A-Fa-f]{4,})>/g;
    for (const match of joined.matchAll(hexRe)) {
      const hex = match[1];
      if (hex.length % 2 === 0) {
        const decoded = Buffer.from(hex, 'hex').toString('latin1');
        if (/^[\x20-\x7E]+$/.test(decoded)) {
          extractedParts.push(decoded);
        }
      }
    }
    texts.push(extractedParts.join(' '));
  }

  return texts;
}

const ENTERPRISE_BRANDING = resolvePdfBranding(
  {
    agencyName: 'Table Bay Capital',
    whiteLabeling: true,
    primaryColorHex: '#0d9488',
    logoUrl: TINY_PNG_BASE64,
    customDisclaimer: 'Table Bay Capital proprietary underwriting report.',
  },
  { enterpriseEligible: true }
);

const MOCK_ERF: ErfRecord = {
  id: 'ERF-1029-CLAREMONT',
  erfNumber: '1029',
  propertyId: 'C01600070000102900000',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  areaSqm: 640,
  zoning: 'SR1',
  lastValuation: 4200000,
  center: { lng: 18.465, lat: -33.985 },
};

describe('Shared pdf-lib Vector Report Pipelines', () => {
  test('1. PropertyPDFReport builder outputs valid A4 vector PDF with valuation chart and official-data honesty', async () => {
    const pdfBytes = await buildPropertyReportPdfBytes({
      properties: {
        erfNumber: '4821',
        allotmentArea: 'Sea Point',
        zoning: 'GR4',
        OFFICIAL_VALUE: 6_500_000,
        SHAPE_Area: 720,
        distanceToCoastKm: 0.4,
        valuationHistory: [
          { year: 2021, value: 5_100_000 },
          { year: 2022, value: 5_450_000 },
          { year: 2023, value: 5_900_000 },
          { year: 2024, value: 6_200_000 },
          { year: 2025, value: 6_500_000 },
        ],
      },
      lngLat: [18.387, -33.916],
      branding: ENTERPRISE_BRANDING,
      generatedAt: '2026-12-27T10:00:00.000Z',
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('utf8'), '%PDF-');

    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 2, 'Full property report should span multiple A4 pages');
    const page1 = loaded.getPage(0);
    assert.ok(Math.abs(page1.getWidth() - 595.28) < 1, 'Expected A4 width');
    assert.ok(Math.abs(page1.getHeight() - 841.89) < 1, 'Expected A4 height');
    assert.equal(loaded.getTitle(), 'Table Bay Capital Property Intelligence Report - Erf 4821');
    assert.equal(loaded.getAuthor(), 'Table Bay Capital');

    const allText = (await extractPageTexts(pdfBytes)).join('\n');
    assert.match(allText, /TABLE BAY CAPITAL/);
    assert.match(allText, /ERF 4821/);
    assert.match(allText, /6-YEAR VALUATION MOMENTUM CHART \(VECTOR\)/);
    assert.match(allText, /R 6\.50M/);
    assert.match(allText, /Government Gazette No\. 26860/);
    assert.match(allText, /Table Bay Capital proprietary underwriting report\./);
  });

  test('2. PropertyPDFReport builder preserves Unknown labels when official records are absent', async () => {
    const pdfBytes = await buildPropertyReportPdfBytes({
      properties: { erfNumber: '9999' },
      lngLat: [0, 0],
      generatedAt: '2026-12-27T10:00:00.000Z',
    });

    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 1);
    const allText = (await extractPageTexts(pdfBytes)).join('\n');
    assert.match(allText, /Unknown - insufficient data/);
    assert.match(allText, /no valuation series to chart/);
  });

  test('3. DealMemoPDFReport builder paginates long tables cleanly and keeps IC sign-off block unsplit', async () => {
    const longDeal: DealRecord = {
      id: 'deal-ic-9001',
      projectName: 'Woodstock Lofts Redevelopment',
      parcelId: 'ERF-8842',
      address: '44 Albert Road, Woodstock, Cape Town',
      stage: 'due_diligence',
      priority: 'High',
      value: 14_500_000,
      zoningCode: 'MU2',
      ownerUid: 'user-1',
      tenantId: 'tenant-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
      evidenceDossier: {
        snapshotVersion: '1.0',
        capturedAt: '2026-12-27T09:00:00.000Z',
        capturedByUid: 'user-1',
        parcelId: 'ERF-8842',
        coordinates: [18.448, -33.927],
        statutoryUnderwriting: {
          valuationZar: 14_500_000,
          valuationTier: DataConfidenceTier.VERIFIED,
          rateFactor: 0.01213,
          taxableValuationZar: 14_500_000,
          rebateDeductionZar: 0,
          monthlyRatesZar: 14_657.08,
          fixedWaterTariffZar: 185,
          fixedElectricityServiceZar: 412,
          fixedRefuseChargeZar: 298,
          totalMonthlyMunicipalCostZar: 15_552.08,
          formulaReference: 'CoCT Commercial FY2025/26',
          fiscalYear: 'FY2025/26',
        },
        spatialFindings: Array.from({ length: 10 }, (_, idx) => ({
          id: `finding-${idx}`,
          title: `Spatial Overlay Finding ${idx + 1}`,
          source: 'CoCT Open Data Portal',
          tier: [
            DataConfidenceTier.VERIFIED,
            DataConfidenceTier.COMPUTED,
            DataConfidenceTier.ESTIMATED,
            DataConfidenceTier.UNAVAILABLE,
          ][idx % 4],
          details:
            'Buffer intersection checked against municipal cadastre and statutory development management overlay.',
          timestamp: '2026-12-27T09:00:00.000Z',
        })),
        dueDiligenceChecklist: Array.from({ length: 14 }, (_, idx) => ({
          id: `dd-${idx}`,
          category: idx % 2 === 0 ? 'cadastral' : 'statutory',
          title: `Due Diligence Verification Requirement ${idx + 1}`,
          status: idx < 8 ? 'verified' : idx === 8 ? 'waived' : 'pending',
          notes: 'Audit verification item tracked for Investment Committee review.',
        })),
      },
    };

    const pdfBytes = await buildDealMemoPdfBytes({
      deal: longDeal,
      branding: ENTERPRISE_BRANDING,
      generatedAt: '2026-12-27T10:00:00.000Z',
    });

    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('utf8'), '%PDF-');
    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 2, 'Long IC memo must paginate across multiple pages');
    assert.equal(
      loaded.getTitle(),
      'Table Bay Capital IC Acquisition Memo - Woodstock Lofts Redevelopment (ERF-8842)'
    );

    const pageTexts = await extractPageTexts(pdfBytes);
    const fullText = pageTexts.join('\n');

    // Fail-closed unverified zoning notice must appear since zoningEnvelope was omitted
    assert.match(fullText, /UNVERIFIED ZONING ENVELOPE/);
    assert.doesNotMatch(fullText, /General Residential 4/);

    // Verify Investment Committee Sign-off block is UNSPLIT on a single page
    const signOffPageIdx = pageTexts.findIndex((txt) =>
      txt.includes('INVESTMENT COMMITTEE REVIEW & FINAL ACQUISITION SIGN-OFF')
    );
    assert.ok(signOffPageIdx >= 0, 'IC sign-off heading must exist');
    const signOffPageText = pageTexts[signOffPageIdx];
    assert.ok(
      signOffPageText.includes('Acquisition Manager') &&
        signOffPageText.includes('Chief Investment Officer (CIO)') &&
        signOffPageText.includes('Legal & Conveyancing Counsel'),
      'All three IC sign-off blocks must remain together on the same page without splitting'
    );
  });

  test('4. FeasibilityDossier PDF embeds diagonal advisory watermark when unentitled and omits it when entitled', async () => {
    const payload = await FeasibilityDossierService.generateDossier(MOCK_ERF, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 82,
      departuresCount: 1,
      fixedTimestamp: '2026-12-27T10:00:00.000Z',
    });

    const unentitledPdf = await buildDossierPdfFromPayload(payload, {
      branding: ENTERPRISE_BRANDING,
      advisoryWatermark: true,
    });
    const entitledPdf = await buildDossierPdfFromPayload(payload, {
      branding: ENTERPRISE_BRANDING,
      advisoryWatermark: false,
    });

    const unentitledPages = await extractPageTexts(unentitledPdf);
    assert.ok(unentitledPages.length >= 2);
    for (let i = 0; i < unentitledPages.length; i++) {
      assert.ok(
        unentitledPages[i].includes(DEFAULT_ADVISORY_WATERMARK_TEXT),
        `Page ${i + 1} of unentitled feasibility preview must carry advisory watermark`
      );
    }

    const entitledPages = await extractPageTexts(entitledPdf);
    for (let i = 0; i < entitledPages.length; i++) {
      assert.equal(
        entitledPages[i].includes(DEFAULT_ADVISORY_WATERMARK_TEXT),
        false,
        `Page ${i + 1} of entitled feasibility PDF must not carry advisory watermark`
      );
    }
  });

  test('5. Bundle & Print Hygiene: zero eager pdf-lib imports, zero react-to-print, zero window.print in report workflows', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(here, '../../../..');
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    const pdfModules = [
      'src/services/pdf/pdfLayoutPrimitives.ts',
      'src/services/pdf/propertyReportPdfBuilder.ts',
      'src/services/pdf/dealMemoPdfBuilder.ts',
      'src/services/dossierPdfService.ts',
    ];
    for (const relPath of pdfModules) {
      const src = stripComments(fs.readFileSync(path.join(repoRoot, relPath), 'utf8'));
      assert.doesNotMatch(
        src,
        /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"]pdf-lib['"]/m,
        `${relPath} must not statically runtime-import pdf-lib`
      );
    }

    const workflowFiles = [
      'src/components/report/ParcelPrintReportController.tsx',
      'src/components/deals/dossier/DealDossierDrawer.tsx',
      'src/components/planning/permitwise/FeasibilityDossierExportModal.tsx',
    ];
    for (const relPath of workflowFiles) {
      const src = stripComments(fs.readFileSync(path.join(repoRoot, relPath), 'utf8'));
      assert.doesNotMatch(src, /react-to-print/, `${relPath} must not import react-to-print`);
      assert.doesNotMatch(src, /window\.print\s*\(/, `${relPath} must not invoke window.print()`);
    }
  });

  test('6. Tier 2 R450 dossier renders R 0 / month for zero-rated SR1 parcel, omits ADR-0025, and lays out advisory notes above footer', async () => {
    const lowValueResidentialErf: ErfRecord = {
      ...MOCK_ERF,
      id: 'ERF-450-OBSERVATORY',
      erfNumber: '450',
      allotmentArea: 'Observatory',
      suburb: 'Observatory',
      zoning: 'SR1',
      lastValuation: 450_000,
    };

    const payload = await FeasibilityDossierService.generateDossier(lowValueResidentialErf, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 76,
      departuresCount: 0,
      fixedTimestamp: '2026-12-28T09:00:00.000Z',
    });

    assert.equal(payload.municipalRates.valuationStatus, 'VALUED');
    assert.equal(payload.municipalRates.promulgatedModel.monthlyRatesZar, 0);
    assert.equal(
      typeof payload.municipalRates.interimUniformModel.monthlyRatesZar === 'number' &&
        Number.isFinite(payload.municipalRates.interimUniformModel.monthlyRatesZar),
      true
    );

    const lightBrand = resolvePdfBranding(
      {
        agencyName: 'Sunshine Coast Advisory',
        whiteLabeling: true,
        primaryColorHex: '#fef08a',
        customDisclaimer: 'Prepared for private client acquisition review.',
      },
      { enterpriseEligible: true }
    );

    const advisoryNotes =
      'Confirm Title Deed restrictive conditions prior to lodging plans.\nVerify municipal sewer servitude width along eastern boundary.';
    let drawRecords: readonly PdfDrawRecord[] = [];

    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      branding: lightBrand,
      notes: advisoryNotes,
      onLayoutAudit: (records) => {
        drawRecords = records;
      },
    });

    const pageTexts = await extractPageTexts(pdfBytes);
    const fullText = pageTexts.join('\n');

    // Zero-rated valued SR1 parcel must show "R 0 / month" for Model A rather than "N/A"
    assert.ok(
      fullText.includes('R 0 / month'),
      'Expected Model A to display "R 0 / month" for R450,000 SR1 parcel'
    );
    assert.equal(
      fullText.includes('N/A'),
      false,
      'Valued zero-rated SR1 parcel must not display N/A for monthly rates'
    );

    // Internal governance ID must not appear in customer-facing R450 PDF
    assert.equal(
      fullText.includes('ADR-0025'),
      false,
      'Tier 2 dossier PDF must not contain internal ADR-0025 jargon'
    );
    assert.ok(
      fullText.includes('DEVELOPMENT OPPORTUNITY SCORING (WEIGHTED MULTI-CRITERIA ANALYSIS)'),
      'Expected customer-facing Opportunity Scoring heading'
    );

    // Advisory notes rendered cleanly under ADVISORY NOTES above the footer and within page margins
    assert.ok(fullText.includes('ADVISORY NOTES'), 'Expected ADVISORY NOTES heading');
    assert.ok(
      fullText.includes('Confirm Title Deed restrictive conditions prior to lodging plans.'),
      'Expected first line of options.notes in PDF'
    );
    assert.ok(
      fullText.includes('Verify municipal sewer servitude width along eastern boundary.'),
      'Expected second line of options.notes in PDF'
    );

    assert.ok(drawRecords.length > 0, 'Expected layout audit draw records');
    const bodyRecords = drawRecords.filter((r) => r.zone === 'body');
    const notesHeadingRecord = bodyRecords.find((r) => r.text === 'ADVISORY NOTES');
    const notesBodyRecord = bodyRecords.find((r) =>
      r.text.includes('Confirm Title Deed restrictive conditions')
    );
    assert.ok(notesHeadingRecord, 'Expected ADVISORY NOTES heading draw record');
    assert.ok(notesBodyRecord, 'Expected advisory notes body draw record');

    for (const rec of bodyRecords) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 0.01,
        `Body text "${rec.text}" overflows left margin: x=${rec.x}`
      );
      assert.ok(
        rec.x + rec.width <= A4_PAGE_WIDTH - DEFAULT_MARGIN_X + 0.5,
        `Body text "${rec.text}" overflows right margin: right=${rec.x + rec.width}`
      );
      assert.ok(
        rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
        `Body text "${rec.text}" overlaps reserved footer band: y=${rec.y}`
      );
    }
  });

  test('7. buildDossierPdfDocument forwards options.notes into generated PDF', async () => {
    const docBytes = await buildDossierPdfDocument({
      erfNumber: '450',
      suburb: 'Observatory',
      coordinates: [18.472, -33.938],
      zoningCode: 'SR1',
      extentM2: 320,
      municipalValuationZar: 450_000,
      notes: 'Forwarded advisor note: confirm heritage exemption before submission.',
    });

    const fullText = (await extractPageTexts(docBytes)).join('\n');
    assert.ok(fullText.includes('ADVISORY NOTES'));
    assert.ok(
      fullText.includes('Forwarded advisor note: confirm heritage exemption before submission.')
    );
    assert.ok(fullText.includes('R 0 / month'));
  });
});
