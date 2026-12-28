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
import { PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts, rgb } from 'pdf-lib';
import { buildPropertyReportPdfBytes } from '@/services/pdf/propertyReportPdfBuilder';
import { buildDealMemoPdfBytes } from '@/services/pdf/dealMemoPdfBuilder';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
  buildStatutorySummaryPdf,
  DEFAULT_ADVISORY_WATERMARK_TEXT,
} from '@/services/dossierPdfService';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '@/services/pdf/pdfDocumentEngine';
import {
  createPdfCursor,
  createPdfPalette,
  drawSectionHeading,
  drawStandardizedFooters,
} from '@/services/pdf/pdfLayoutPrimitives';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { computeContrastRatio, resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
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

  test('6. Tier 2 R450 dossier for valued R450,000 SR1 parcel renders R 0 / month, omits ADR-0025, and renders bounded options.notes', async () => {
    const lowValueSr1Erf: ErfRecord = {
      id: 'ERF-4501-MITCHELLS-PLAIN',
      erfNumber: '4501',
      propertyId: 'C01600070000450100000',
      allotmentArea: 'Mitchells Plain',
      suburb: 'Mitchells Plain',
      areaSqm: 310,
      zoning: 'SR1',
      lastValuation: 450_000,
      center: { lng: 18.618, lat: -34.048 },
    };

    const payload = await FeasibilityDossierService.generateDossier(lowValueSr1Erf, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 76,
      departuresCount: 0,
      fixedTimestamp: '2026-12-28T10:00:00.000Z',
    });

    const longAdvisoryNotes = [
      'Client Advisory Note: Parcel valuation (R450,000) falls below the R620,000 residential rates-free threshold.',
      'Confirm Title Deed restrictive conditions and building line encroachments prior to transfer.',
      ...Array.from(
        { length: 12 },
        (_, i) =>
          `Additional due-diligence note paragraph ${i + 1}: Verify municipal sewer servitude clearance and stormwater connection availability before lodging plan submissions.`
      ),
    ].join('\n');

    let auditRecords: readonly PdfDrawRecord[] = [];
    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      branding: ENTERPRISE_BRANDING,
      notes: longAdvisoryNotes,
      onLayoutAudit: (records) => {
        auditRecords = records;
      },
    });

    const allText = (await extractPageTexts(pdfBytes)).join('\n');
    assert.match(allText, /R 0 \/ month/, 'Valued zero-rated residential parcel must render R 0 / month');
    assert.doesNotMatch(
      allText,
      /MODEL A: PROMULGATED SLIDING TARIFF[\s\S]{0,60}N\/A/,
      'Model A must not turn valid R 0 / month into N/A'
    );
    assert.doesNotMatch(allText, /ADR-0025/, 'Paid Tier 2 dossier must not print internal ADR-0025 jargon');
    assert.match(allText, /DEVELOPMENT OPPORTUNITY SCORING \(MULTI-CRITERIA WEIGHTING\)/);
    assert.match(allText, /ADVISORY NOTES/);
    assert.match(allText, /falls below the R620,000 residential rates-free threshold/);

    // Verify all body draws (including long notes) stay within margins and above footer band
    assert.ok(auditRecords.length > 0, 'Expected layout audit records');
    for (const rec of auditRecords) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.01, `Draw "${rec.text}" clipped left margin`);
      assert.ok(
        rec.x + rec.width <= A4_PAGE_WIDTH - DEFAULT_MARGIN_X + 0.01,
        `Draw "${rec.text}" exceeded right margin`
      );
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
          `Body text "${rec.text}" overlapped reserved footer band (y=${rec.y})`
        );
      }
    }

    // Verify buildDossierPdfDocument forwards options.notes
    const forwardedBytes = await buildDossierPdfDocument({
      erfNumber: '4501',
      suburb: 'Mitchells Plain',
      coordinates: [18.618, -34.048],
      zoningCode: 'SR1',
      extentM2: 310,
      municipalValuationZar: 450_000,
      notes: 'Forwarded legacy advisor note for Erf 4501.',
    });
    const forwardedText = (await extractPageTexts(forwardedBytes)).join('\n');
    assert.match(forwardedText, /ADVISORY NOTES/);
    assert.match(forwardedText, /Forwarded legacy advisor note for Erf 4501\./);
  });

  test('7. Pale white-label branding uses contrast-safe onPaperAccent for headings, footers, provenance, and map labels', async () => {
    const paleBrand = resolvePdfBranding(
      {
        agencyName: 'Sunshine Coast Realty',
        primaryColorHex: '#fef08a',
        whiteLabeling: true,
      },
      { enterpriseEligible: true }
    );
    const expectedOnPaper = paleBrand.onPaperAccentRgb;
    const rawPrimaryDark = paleBrand.primaryDarkRgb;
    assert.ok(
      computeContrastRatio(rawPrimaryDark, { r: 1, g: 1, b: 1 }) < 4.5,
      'Sanity check: #fef08a primaryDarkRgb is below 4.5:1 on white'
    );
    assert.ok(
      computeContrastRatio(expectedOnPaper, { r: 1, g: 1, b: 1 }) >= 4.5 &&
        computeContrastRatio(expectedOnPaper, { r: 0.97, g: 0.98, b: 0.99 }) >= 4.5
    );

    const extractRawStreams = async (pdfBytes: Uint8Array): Promise<string[]> => {
      const doc = await PDFDocument.load(pdfBytes);
      const streams: string[] = [];
      for (const page of doc.getPages()) {
        const ref = page.node.get(PDFName.of('Contents'));
        const obj = ref ? doc.context.lookup(ref) : undefined;
        const parts: string[] = [];
        const add = (item: unknown) => {
          if (item instanceof PDFRawStream) {
            try {
              parts.push(zlib.inflateSync(item.contents).toString('latin1'));
            } catch {
              parts.push(Buffer.from(item.contents).toString('latin1'));
            }
          }
        };
        if (obj instanceof PDFRawStream) add(obj);
        else if (obj instanceof PDFArray) {
          for (let i = 0; i < obj.size(); i++) add(doc.context.lookup(obj.get(i)));
        }
        streams.push(parts.join('\n'));
      }
      return streams;
    };

    const hasRgbFillOperator = (
      stream: string,
      target: { r: number; g: number; b: number }
    ): boolean => {
      const re = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg/g;
      for (const m of stream.matchAll(re)) {
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        if (
          Math.abs(r - target.r) < 0.01 &&
          Math.abs(g - target.g) < 0.01 &&
          Math.abs(b - target.b) < 0.01
        ) {
          return true;
        }
      }
      return false;
    };

    // A) pdfLayoutPrimitives: drawSectionHeading and drawStandardizedFooters consume onPaperAccent
    const primDoc = await PDFDocument.create();
    const primReg = await primDoc.embedFont(StandardFonts.Helvetica);
    const primBold = await primDoc.embedFont(StandardFonts.HelveticaBold);
    const primPalette = createPdfPalette(rgb, paleBrand);
    const cursor = createPdfCursor({
      pdfDoc: primDoc,
      fontRegular: primReg,
      fontBold: primBold,
      palette: primPalette,
      rgb,
    });
    drawSectionHeading(cursor, 'ON-PAPER HEADING');
    drawStandardizedFooters(primDoc, {
      fontRegular: primReg,
      fontBold: primBold,
      palette: primPalette,
      statutoryNotice: 'Statutory notice line',
      secondaryLine: 'VERIFICATION FOOTER LINE',
    });
    const primStreams = await extractRawStreams(await primDoc.save());
    assert.ok(
      hasRgbFillOperator(primStreams[0], expectedOnPaper),
      'pdfLayoutPrimitives heading & footer must paint with onPaperAccentRgb'
    );
    assert.equal(
      hasRgbFillOperator(primStreams[0], rawPrimaryDark),
      false,
      'pdfLayoutPrimitives heading & footer must not paint with low-contrast primaryDarkRgb'
    );

    // B) dossierPdfService: Page 1 headings/map/footer use onPaperAccent; Page 2 banner keeps primaryDark
    const payload = await FeasibilityDossierService.generateDossier(MOCK_ERF, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-12-28T10:00:00.000Z',
    });
    const dossierBytes = await buildDossierPdfFromPayload(payload, { branding: paleBrand });
    const dossierStreams = await extractRawStreams(dossierBytes);
    assert.ok(
      hasRgbFillOperator(dossierStreams[0], expectedOnPaper),
      'Dossier Page 1 headings, map labels, and verification footer must use onPaperAccentRgb'
    );
    assert.equal(
      hasRgbFillOperator(dossierStreams[0], rawPrimaryDark),
      false,
      'Dossier Page 1 must not paint on-paper text with low-contrast primaryDarkRgb'
    );
    assert.ok(
      hasRgbFillOperator(dossierStreams[1], rawPrimaryDark),
      'Dossier Page 2 header banner must preserve primaryDarkRgb fill'
    );

    // C) buildStatutorySummaryPdf: provenance, headings, and footer use onPaperAccent
    const statutoryBytes = await buildStatutorySummaryPdf({
      dossierType: 'rezoning',
      title: 'Rezoning Screening Brief',
      erfNumber: '1029',
      parcelId: 'ERF-1029',
      suburb: 'Claremont',
      projectId: 'proj-1',
      dossierId: 'dos-1',
      version: 1,
      coordinates: [18.465, -33.985],
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: 'cct-odp-split3-live',
        datasetId: 'ds-1',
        retrievedAt: '2026-12-28T10:00:00.000Z',
      },
      sections: [{ heading: 'Zoning Summary', rows: [{ label: 'Base', value: 'SR1' }] }],
      narrative: 'Advisory planning motivation text.',
      disclaimer: 'Advisory disclaimer.',
      branding: paleBrand,
    });
    const statutoryStreams = await extractRawStreams(statutoryBytes);
    assert.ok(
      hasRgbFillOperator(statutoryStreams[0], expectedOnPaper),
      'Statutory summary headings, provenance, and footer must use onPaperAccentRgb'
    );
    assert.equal(
      hasRgbFillOperator(statutoryStreams[0], rawPrimaryDark),
      false,
      'Statutory summary must not paint on-paper text with low-contrast primaryDarkRgb'
    );
  });
});
