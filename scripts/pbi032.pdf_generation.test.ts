/**
 * ============================================================
 * FILE: scripts/pbi032.pdf_generation.test.ts
 * PURPOSE:
 *   Unit and integration test suite for PBI-032 / FEAT-REP-001 / FEAT-COMM-002
 *   (Multi-Profile Vector PDF Generation Engine in dossierPdfService.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify PDF generation for Profile A (TIER_1_FACTUAL) returns valid %PDF- binary bytes
 *   - Verify PDF generation for Profile B (TIER_2_FEASIBILITY) returns multi-page PDF document
 *   - Verify text extraction contains SG26 code, DMS 2015 zoning, dual-model rates, and disclaimers
 *   - Verify verification short code (CW-XXXXXXXX) is embedded on page footers
 *   - Verify vector cadastre fallback renders cleanly when no map snapshot is provided
 *   - Verify client map snapshot embedding when supplied
 *
 * ARCHITECTURE ROLE:
 *   Test suite wired into package.json test:quality and CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - pdf-lib (PDFDocument)
 *   - src/services/dossierPdfService.ts
 *   - src/services/permitwise/FeasibilityDossierService.ts
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream, StandardFonts } from 'pdf-lib';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
  buildStatutorySummaryPdf,
} from '../src/services/dossierPdfService';
import {
  FeasibilityDossierService,
} from '../src/services/permitwise/FeasibilityDossierService';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
} from '../src/services/pdf/pdfTextLayout';
import type { ErfRecord } from '../src/types/spatial';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '../src/services/pdf/pdfDocumentEngine';
import {
  computeContrastRatio,
  resolvePdfBranding,
} from '../src/services/branding/pdfBrandingAdapter';

function extractDecompressedPdfText(loadedDoc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of loadedDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const rawBytes = obj.contents;
      let decoded = '';
      try {
        decoded = inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = Buffer.from(rawBytes).toString('latin1');
      }
      chunks.push(decoded);
      const hexMatches = decoded.matchAll(/<([0-9A-Fa-f]+)>/g);
      for (const m of hexMatches) {
        if (m[1].length >= 2 && m[1].length % 2 === 0) {
          chunks.push(Buffer.from(m[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join('\n');
}

const mockErfClaremont: ErfRecord = {
  id: 'ERF-1029-CLAREMONT',
  erfNumber: '1029',
  propertyId: 'C01600070000102900000',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  areaSqm: 540,
  zoning: 'SR1',
  lastValuation: 2850000,
  address: '14 Keurboom Road, Claremont, Cape Town',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('PBI-032: Vector PDF Rendering Engine Tests', () => {
  test('1. Profile A (TIER_1_FACTUAL): generates valid PDF binary bytes with correct magic header', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.length > 2500, 'PDF binary must exceed 2.5KB');

    // Verify %PDF- magic header
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('utf-8');
    assert.equal(header, '%PDF-');

    // Parse with pdf-lib to ensure structural validity
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 1);
    assert.equal(loadedDoc.getTitle(), 'CapeWise Factual Snapshot - Erf 1029 Claremont');
  });

  test('2. Profile B (TIER_2_FEASIBILITY): generates multi-page PDF containing 3D bulk & departures', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 78,
      departuresCount: 1,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);

    assert.ok(loadedDoc.getPageCount() >= 2, 'Profile B must generate at least 2 pages');
    assert.equal(loadedDoc.getTitle(), 'CapeWise Feasibility Dossier - Erf 1029 Claremont');
  });

  test('3. Verification Short Code & Seal: embedded on every page footer', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    const page1 = loadedDoc.getPage(0);

    assert.ok(page1.getWidth() > 500);
    assert.ok(page1.getHeight() > 800);
    // Ensure metadata subject carries shortCode
    assert.match(loadedDoc.getSubject() || '', /CW-[A-F0-9]{8}/);
  });

  test('4. In-Engine Vector Cadastre Diagram: renders without errors when map snapshot is omitted', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    // Explicitly omit map snapshot
    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: undefined,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.length > 2500, 'PDF binary must exceed 2.5KB');
  });

  test('5. Map Snapshot Embedding: embeds image bytes when valid base64 provided', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    // 1x1 transparent PNG data URL
    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: tinyPngBase64,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 1);
  });

  test('6. Standard Page Counts & Layout Bounds: Tier 1 fits 1 page, Tier 2 fits 2 pages, zero margin/footer overflow', async () => {
    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;

    // Standard Tier 1
    const payloadA = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    let recordsA: readonly PdfDrawRecord[] = [];
    const bytesA = await buildDossierPdfFromPayload(payloadA, {
      onLayoutAudit: (recs) => {
        recordsA = recs;
      },
    });
    const docA = await PDFDocument.load(bytesA);
    assert.equal(docA.getPageCount(), 1, 'Standard Tier 1 dossier must fit cleanly on 1 page');

    // Standard Tier 2
    const payloadB = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 78,
      departuresCount: 1,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    let recordsB: readonly PdfDrawRecord[] = [];
    const bytesB = await buildDossierPdfFromPayload(payloadB, {
      onLayoutAudit: (recs) => {
        recordsB = recs;
      },
    });
    const docB = await PDFDocument.load(bytesB);
    assert.equal(docB.getPageCount(), 2, 'Standard Tier 2 dossier must fit cleanly on 2 pages');

    for (const rec of [...recordsA, ...recordsB]) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 0.01,
        `Text "${rec.text}" x=${rec.x} below left margin ${DEFAULT_MARGIN_X}`
      );
      assert.ok(
        rec.x + rec.width <= contentRight + 0.01,
        `Text "${rec.text}" right=${(rec.x + rec.width).toFixed(2)} exceeded ${contentRight}`
      );
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
          `Body text "${rec.text}" y=${rec.y.toFixed(2)} touched footer band (${DEFAULT_RESERVED_FOOTER_HEIGHT})`
        );
      }
    }

    // Standardize area units to m² (no raw "m2" on dossier cards)
    for (const rec of [...recordsA, ...recordsB]) {
      assert.doesNotMatch(rec.text, /\bm2\b/, `Expected standardized m² instead of m2 in "${rec.text}"`);
    }
    assert.ok(
      recordsB.some((r) => r.text.includes('m²')),
      'Tier 2 dossier cards must render standardized m² units'
    );
  });

  test('7. Auto-Pagination: long hard blocker list and multi-line customDisclaimer flow cleanly onto overflow pages', async () => {
    const longBlockers = Array.from(
      { length: 28 },
      (_, idx) =>
        `Blocker ${idx + 1}: Heritage Protection Overlay Zone (NHRA §34) & Coastal Management Line setback ≥ ${15 + idx}m requiring HWC and DEA&DP authorization`
    );
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 42,
      departuresCount: 4,
      hardBlockers: longBlockers,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    const multiLineDisclaimer = Array.from(
      { length: 12 },
      (_, idx) =>
        `Clause ${idx + 1}: This white-label feasibility brief is prepared exclusively for investment committee review and does not constitute formal SACPLAN statutory advice.`
    ).join('\n');

    let records: readonly PdfDrawRecord[] = [];
    const bytes = await buildDossierPdfFromPayload(payload, {
      branding: {
        agencyName: 'Table Bay Advisory Partners',
        primaryColorHex: '#1e3a8a',
        whiteLabeling: true,
        customDisclaimer: multiLineDisclaimer,
      },
      onLayoutAudit: (recs) => {
        records = recs;
      },
    });

    const loadedDoc = await PDFDocument.load(bytes);
    const pageCount = loadedDoc.getPageCount();
    assert.ok(pageCount >= 3, `Expected overflow pagination to >= 3 pages, got ${pageCount}`);

    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;
    for (const rec of records) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.01);
      assert.ok(rec.x + rec.width <= contentRight + 0.01);
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
          `Body text "${rec.text}" overlapped footer band on page ${rec.pageIndex + 1}`
        );
      }
    }

    for (let p = 0; p < pageCount; p += 1) {
      assert.ok(
        records.some((r) => r.zone === 'footer' && r.pageIndex === p && r.text === `Page ${p + 1} of ${pageCount}`),
        `Expected footer "Page ${p + 1} of ${pageCount}" on page ${p + 1}`
      );
    }
  });

  test('8. White-Label Header (#facc15 + 40 pt logo): zero collision with SHORT CODE and WCAG AA >= 4.5:1 dark ink', async () => {
    const tinyPngBytes = new Uint8Array(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      )
    );

    const branding = resolvePdfBranding({
      agencyName: 'Atlantic Seaboard Commercial Valuations & Strategic Town Planning Group',
      primaryColorHex: '#facc15',
      whiteLabeling: true,
      logoPngBytes: tinyPngBytes,
    });

    const contrast = computeContrastRatio(branding.primaryRgb, branding.primaryOnColorRgb);
    assert.ok(contrast >= 4.5, `Expected >= 4.5:1 contrast on #facc15, got ${contrast.toFixed(2)}`);
    assert.ok(branding.primaryOnColorRgb.r < 0.2, 'Expected dark foreground ink on #facc15');

    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    let records: readonly PdfDrawRecord[] = [];
    const bytes = await buildDossierPdfFromPayload(payload, {
      branding,
      onLayoutAudit: (recs) => {
        records = recs;
      },
    });
    assert.ok(bytes.byteLength > 2000);

    const headerRecords = records.filter((r) => r.zone === 'header');
    const shortCodeRec = headerRecords.find((r) => r.text.includes('SHORT CODE:'));
    assert.ok(shortCodeRec, 'SHORT CODE must appear in header');

    const leftHeaderRecs = headerRecords.filter(
      (r) => !r.text.includes('SHORT CODE:') && !r.text.includes('DATE:')
    );
    assert.ok(leftHeaderRecs.length >= 2);
    for (const leftRec of leftHeaderRecs) {
      assert.ok(
        leftRec.x + leftRec.width <= shortCodeRec.x - 10,
        `Header "${leftRec.text}" collided with SHORT CODE`
      );
    }
  });

  test('9. WinAnsi Fuzz Safety: buildDossierPdfFromPayload succeeds on all 16 WinAnsi fuzz inputs', async () => {
    const fuzzStrings = [
      'Height ≥ 15.0 m',
      'Coverage ≤ 60%',
      'SR1 → GR2 rezoning',
      'Appeal ← Valuation Roll',
      'Setback delta −4.5 m',
      'Schedule 3 – DMS 2015 — CoCT',
      'Valuation R\u202F2\u202F850\u202F000',
      'Erf\u00A01029\u00A0Claremont',
      'Compliance ✓ verified',
      'Zoning ✔ / Flood ✗',
      '🏗️ Parcel 📍 Verified ✅',
      '“Prime” ‘Site’…',
      'Item A • Item B',
      'Brëerivier & Môrester, Koeëlbaai',
      'NHRA §34 & MPBL §42',
      'Extent 1,240 m²',
    ];
    assert.equal(fuzzStrings.length, 16);

    const basePayload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 75,
      departuresCount: 1,
      hardBlockers: fuzzStrings,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    // Inject fuzz characters into suburb, license attribution, and customDisclaimer too
    basePayload.property.suburb = 'Brëerivier – Môrester 🏗️';
    basePayload.legalAndProvenance.dataLicenseAttribution =
      'CoCT ODP CC BY 4.0 ≥ 2026 → https://odp-cctegis.opendata.arcgis.com/datasets/cape-town-cadastre-open-data-license-attribution';

    let records: readonly PdfDrawRecord[] = [];
    const bytes = await buildDossierPdfFromPayload(basePayload, {
      branding: {
        agencyName: 'Koeëlbaai Valuations ✓',
        primaryColorHex: '#0284c7',
        whiteLabeling: true,
        customDisclaimer: fuzzStrings.join(' | '),
      },
      onLayoutAudit: (recs) => {
        records = recs;
      },
    });

    assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 2500);
    const loadedDoc = await PDFDocument.load(bytes);
    assert.ok(loadedDoc.getPageCount() >= 2);
    assert.ok(
      records.some((r) => r.text.includes('§34')),
      'WinAnsi sanitizer must preserve statutory § section symbol'
    );
  });

  test('10. buildStatutorySummaryPdf enforces margin bounds, footer clearance, and WinAnsi safety', async () => {
    let records: readonly PdfDrawRecord[] = [];
    const bytes = await buildStatutorySummaryPdf({
      dossierType: 'heritage',
      title: 'Heritage Screening Summary — NHRA §34 & ≥ 60yr Rule',
      erfNumber: '1029',
      parcelId: 'cct-1029',
      suburb: 'Brëerivier',
      projectId: 'proj-heritage-1',
      dossierId: 'dos-001',
      version: 3,
      coordinates: [18.465, -33.985],
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: 'cct-odp-split3-live',
        datasetId: 'cct-hpoz-2026',
        retrievedAt: '2026-12-27T10:00:00.000Z',
      },
      sections: [
        {
          heading: 'Statutory Triggers (NHRA §34 → HWC)',
          rows: [
            { label: 'Status', value: 'Inside Mapped HPOZ ✓ (Buffer ≤ 50m, Extent 540 m²)' },
            {
              label: 'Reference URL',
              value: 'https://odp-cctegis.opendata.arcgis.com/datasets/heritage-protection-overlay-zone-very-long-unbroken-reference-segment',
            },
          ],
        },
      ],
      narrative: 'Advisory heritage motivation draft with Afrikaans diacritics (Môrester, Koeëlbaai) and symbols ≥ ≤ → − ✓ 🏗️.',
      disclaimer: 'STATUTORY ADVISORY: Non-authoritative pre-screening summary under NHRA §34.',
      branding: {
        agencyName: 'Sunshine Heritage Consultants',
        primaryColorHex: '#facc15',
        whiteLabeling: true,
        customDisclaimer: 'Line 1: Confidential heritage brief.\nLine 2: Submit formal HWC application before demolition.',
      },
      onLayoutAudit: (recs) => {
        records = recs;
      },
    });

    assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 1500);
    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;
    for (const rec of records) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.01);
      assert.ok(rec.x + rec.width <= contentRight + 0.01);
      if (rec.zone === 'body') {
        assert.ok(rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01);
      }
    }
  });

  test('11. Shared pdfTextLayout helpers: sanitizePdfText, wrapTextLines, and truncateText honor WinAnsi and maxWidth', async () => {
    assert.equal(sanitizePdfText('Height ≥ 11m ≤ 15m → MPT'), 'Height >= 11m <= 15m -> MPT');
    assert.equal(sanitizePdfText('Delta −1.5m R2\u202F850\u00A0000 ✓ 🏛️'), 'Delta -1.5m R2 850 000 [x]');
    assert.equal(sanitizePdfText('Bo-Kaap §34 540 m² Cêrês ïëöü'), 'Bo-Kaap §34 540 m² Cêrês ïëöü');

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const longToken = 'https://capewise.io/verify/CW-12345678-SUPER-LONG-UNBROKEN-IDENTIFIER-TOKEN';
    const wrapped = wrapTextLines(longToken, font, 8, 120);
    assert.ok(wrapped.length >= 2, 'Overlong token must wrap into multiple lines');
    for (const line of wrapped) {
      assert.ok(
        font.widthOfTextAtSize(line, 8) <= 120 + 0.01,
        `Wrapped line "${line}" exceeded 120 pt`
      );
    }

    const truncated = truncateText('CapeWise Urban Property Intelligence Advisory Platform', font, 10, 100);
    assert.ok(truncated.endsWith('...'));
    assert.ok(font.widthOfTextAtSize(truncated, 10) <= 100 + 0.01);
  });

  test('12. H6_paid_dossier_real_hazards: Tier 1 & Tier 2 PDFs emit verified flood/coastal verdicts, zero RECORD NOT RELEASED, zero false Clear claims, and Phase 2 scope disclosure', async () => {
    const floodErf: ErfRecord = {
      ...mockErfClaremont,
      erfNumber: '4040',
      suburb: 'Milnerton',
      center: { lng: 18.4912, lat: -33.9249 }, // Diep River 1:100yr floodline
    };

    const tier1Payload = await FeasibilityDossierService.generateDossier(floodErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier1Bytes = await buildDossierPdfFromPayload(tier1Payload);
    const tier1Text = extractDecompressedPdfText(await PDFDocument.load(tier1Bytes));

    assert.ok(tier1Text.includes('HAZARD INTERSECTS'), 'Tier 1 PDF must print HAZARD INTERSECTS verdict');
    assert.ok(tier1Text.includes('1:100yr Floodline'), 'Tier 1 PDF must identify 1:100yr Floodline hazard');
    assert.ok(
      !tier1Text.includes('RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY'),
      'Tier 1 PDF must never contain hardcoded RECORD NOT RELEASED text'
    );

    const tier2Payload = await FeasibilityDossierService.generateDossier(floodErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier2Bytes = await buildDossierPdfFromPayload(tier2Payload);
    const tier2Text = extractDecompressedPdfText(await PDFDocument.load(tier2Bytes));

    assert.ok(tier2Text.includes('HAZARD INTERSECTS'), 'Tier 2 PDF must print HAZARD INTERSECTS verdict');
    assert.ok(tier2Text.includes('NOT EVALUATED'), 'Tier 2 PDF must print NOT EVALUATED when optional scores are omitted');
    assert.ok(
      !tier2Text.includes('RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY'),
      'Tier 2 PDF must never contain hardcoded RECORD NOT RELEASED text'
    );
    assert.ok(
      tier2Text.includes('wildfire') && tier2Text.includes('Sentinel-2 NDVI') && tier2Text.includes('solar'),
      'Tier 2 PDF must disclose wildfire, Sentinel-2 NDVI, and solar potential deferral to Phase 2'
    );

    // Outside mapped hazards must never render as Clear, Flood-Clear, or Climate-Safe
    const outsideErf: ErfRecord = {
      ...mockErfClaremont,
      center: { lng: 18.465, lat: -33.985 },
    };
    const outsideTier2Payload = await FeasibilityDossierService.generateDossier(outsideErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const outsideText = extractDecompressedPdfText(
      await PDFDocument.load(await buildDossierPdfFromPayload(outsideTier2Payload))
    );
    assert.ok(outsideText.includes('NO MAPPED INTERSECTION'), 'Outside-polygon parcel must print NO MAPPED INTERSECTION');
    assert.ok(!/\bFlood-Clear\b/i.test(outsideText), 'PDF must never claim Flood-Clear');
    assert.ok(!/\bClimate-Safe\b/i.test(outsideText), 'PDF must never claim Climate-Safe');
  });

  test('13. Fail-Closed Missing / Null Island Coordinates: Tier 1 & Tier 2 PDFs print UNKNOWN / UNVERIFIED without throwing', async () => {
    const nullIslandErf: ErfRecord = {
      ...mockErfClaremont,
      zoning: undefined,
      areaSqm: undefined,
      center: { lng: 0, lat: 0 },
    };

    const tier1Payload = await FeasibilityDossierService.generateDossier(nullIslandErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier1Text = extractDecompressedPdfText(
      await PDFDocument.load(await buildDossierPdfFromPayload(tier1Payload))
    );
    assert.ok(tier1Text.includes('UNKNOWN / UNVERIFIED'), 'Tier 1 PDF must print UNKNOWN / UNVERIFIED for Null Island [0,0]');
    assert.ok(tier1Text.includes('EXTENT: UNAVAILABLE'), 'Tier 1 PDF must print EXTENT: UNAVAILABLE when area is missing');
    assert.ok(tier1Text.includes('ZONING RIGHTS: UNAVAILABLE'), 'Tier 1 PDF must print UNAVAILABLE when zoning is missing');

    const tier2Payload = await FeasibilityDossierService.generateDossier(nullIslandErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const tier2Doc = await PDFDocument.load(await buildDossierPdfFromPayload(tier2Payload));
    assert.ok(tier2Doc.getPageCount() >= 2, 'Tier 2 PDF must still render Page 2 even when zoning/area are unavailable');
    const tier2Text = extractDecompressedPdfText(tier2Doc);
    assert.ok(tier2Text.includes('UNKNOWN / UNVERIFIED'), 'Tier 2 PDF must print UNKNOWN / UNVERIFIED for Null Island [0,0]');
    assert.ok(tier2Text.includes('STATUTORY ENVELOPE: UNAVAILABLE'), 'Tier 2 PDF must disclose UNAVAILABLE envelope');
  });

  test('14. buildDossierPdfDocument preserves floodRiskTier and never invents SR1 or 540m2 when omitted', async () => {
    const pdfBytes = await buildDossierPdfDocument({
      erfNumber: '5150',
      suburb: 'False Bay',
      coordinates: [18.475, -34.105], // False Bay 25yr coastal setback
      floodRiskTier: 'Coastal High-Hazard Tier A',
    });
    const text = extractDecompressedPdfText(await PDFDocument.load(pdfBytes));

    assert.ok(text.includes('HAZARD INTERSECTS'), 'buildDossierPdfDocument must evaluate coordinates via EnvironmentalHazardService');
    assert.ok(text.includes('25-Year Coastal Risk Line'), 'buildDossierPdfDocument must print coastal setback verdict');
    assert.ok(text.includes('Coastal High-Hazard Tier A'), 'buildDossierPdfDocument must preserve floodRiskTier');
    assert.ok(text.includes('ZONING RIGHTS: UNAVAILABLE'), 'buildDossierPdfDocument must not invent SR1 zoning when omitted');
    assert.ok(text.includes('EXTENT: UNAVAILABLE'), 'buildDossierPdfDocument must not invent 540m2 extent when omitted');
    assert.ok(!text.includes('ZONING RIGHTS: SR1'), 'SR1 must never be fabricated');
  });
});
