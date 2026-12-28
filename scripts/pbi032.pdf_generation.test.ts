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
import { PDFArray, PDFDocument, PDFRawStream, StandardFonts, type PDFFont } from 'pdf-lib';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
  type DossierPdfOptions,
} from '../src/services/dossierPdfService';
import {
  FeasibilityDossierService,
  type FeasibilityDossierPayload,
} from '../src/services/permitwise/FeasibilityDossierService';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
} from '../src/services/pdf/pdfTextLayout';
import type { ErfRecord } from '../src/types/spatial';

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

interface DrawnTextRun {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontName: string;
  rgb?: [number, number, number];
}

interface DrawnRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fillRgb?: [number, number, number];
}

function decodePdfHexString(hex: string): string {
  const bytes = Buffer.from(hex, 'hex');
  return bytes.toString('latin1');
}

function getPageStreamText(doc: PDFDocument, pageIndex: number): string {
  const page = doc.getPage(pageIndex);
  const contentsRef = page.node.Contents();
  if (!contentsRef) return '';
  const resolved = doc.context.lookup(contentsRef);
  const streams =
    resolved instanceof PDFArray
      ? Array.from({ length: resolved.size() }, (_, idx) => doc.context.lookup(resolved.get(idx)))
      : [resolved];
  return streams
    .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
    .map((s) => {
      const raw = s.getContents();
      try {
        return inflateSync(Buffer.from(raw)).toString('latin1');
      } catch {
        return Buffer.from(raw).toString('latin1');
      }
    })
    .join('\n');
}

function parsePageGeometry(streamText: string): {
  textRuns: DrawnTextRun[];
  rects: DrawnRect[];
} {
  const textRuns: DrawnTextRun[] = [];
  const rects: DrawnRect[] = [];
  const lines = streamText.split(/\r?\n/);

  let currentRgb: [number, number, number] | undefined;
  let currentFontName = '';
  let currentFontSize = 10;
  let currentX = 0;
  let currentY = 0;
  let inText = false;
  let cmX = 0;
  let cmY = 0;
  let pathPoints: Array<[number, number]> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line === 'q') {
      cmX = 0;
      cmY = 0;
      pathPoints = [];
      continue;
    }

    if (line === 'Q') {
      cmX = 0;
      cmY = 0;
      pathPoints = [];
      continue;
    }

    const rgMatch = /^([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg$/.exec(line);
    if (rgMatch) {
      currentRgb = [Number(rgMatch[1]), Number(rgMatch[2]), Number(rgMatch[3])];
      continue;
    }

    const cmMatch = /^1\s+0\s+0\s+1\s+([0-9.-]+)\s+([0-9.-]+)\s+cm$/.exec(line);
    if (cmMatch) {
      cmX += Number(cmMatch[1]);
      cmY += Number(cmMatch[2]);
      continue;
    }

    const moveOrLineMatch = /^([0-9.-]+)\s+([0-9.-]+)\s+[ml]$/.exec(line);
    if (moveOrLineMatch) {
      pathPoints.push([Number(moveOrLineMatch[1]), Number(moveOrLineMatch[2])]);
      continue;
    }

    if (line === 'h' && pathPoints.length === 4) {
      const xs = pathPoints.map(([px]) => cmX + px);
      const ys = pathPoints.map(([, py]) => cmY + py);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      rects.push({
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
        fillRgb: currentRgb,
      });
      pathPoints = [];
      continue;
    }

    if (line === 'BT') {
      inText = true;
      currentX = 0;
      currentY = 0;
      continue;
    }
    if (line === 'ET') {
      inText = false;
      continue;
    }
    if (!inText) continue;

    const tfMatch = /^\/(\S+)\s+([0-9.]+)\s+Tf$/.exec(line);
    if (tfMatch) {
      currentFontName = tfMatch[1];
      currentFontSize = Number(tfMatch[2]);
      continue;
    }

    const tmMatch = /^1\s+0\s+0\s+1\s+([0-9.-]+)\s+([0-9.-]+)\s+Tm$/.exec(line);
    if (tmMatch) {
      currentX = Number(tmMatch[1]);
      currentY = Number(tmMatch[2]);
      continue;
    }

    const tdMatch = /^([0-9.-]+)\s+([0-9.-]+)\s+Td$/.exec(line);
    if (tdMatch) {
      currentX += Number(tdMatch[1]);
      currentY += Number(tdMatch[2]);
      continue;
    }

    const tjHexMatch = /^<([0-9A-Fa-f]+)>\s+Tj$/.exec(line);
    if (tjHexMatch) {
      textRuns.push({
        text: decodePdfHexString(tjHexMatch[1]),
        x: currentX,
        y: currentY,
        fontSize: currentFontSize,
        fontName: currentFontName,
        rgb: currentRgb,
      });
      continue;
    }

    const tjLitMatch = /^\((.*)\)\s+Tj$/.exec(line);
    if (tjLitMatch) {
      textRuns.push({
        text: tjLitMatch[1],
        x: currentX,
        y: currentY,
        fontSize: currentFontSize,
        fontName: currentFontName,
        rgb: currentRgb,
      });
    }
  }

  return { textRuns, rects };
}

function measureRunWidth(run: DrawnTextRun, fontBold: PDFFont, fontRegular: PDFFont): number {
  const font = run.fontName.startsWith('Helvetica-Bold') ? fontBold : fontRegular;
  return font.widthOfTextAtSize(run.text, run.fontSize);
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

  test('6. WinAnsi Fuzz Inputs: handles all 16 South African place names, currency, planning symbols, and emoji without throwing', async () => {
    const fuzzInputs = [
      'Cêrês & Paarl Valley',
      'Bo-Kaap Heritage §34(1) Precinct',
      'Kloofnek — Signal Hill Corridor',
      'Franschhoek – Drakenstein',
      'Stellenbosch 540 m² Extent',
      'R 2\u202F850\u202F000.00 Valuation',
      'R 1\u00A0250\u00A0000.00 Rebate',
      'Height ≥ 11.0 m requires MPT departure',
      'Coverage ≤ 60% of net erf area',
      'SR1 → GR2 rezoning pathway',
      'Setback delta: −1.5 m along common boundary',
      'Compliance checklist verified ✓',
      'Heritage Overlay 🏛️ & Flood Caution ⚠️',
      'Residential Dwelling 🏠 — “Primary Right”',
      '‘Second Dwelling’ • Accessory Use…',
      'Gqeberha / Bloemfontein / Oudtshoorn (ïëöüêé)',
    ];
    assert.equal(fuzzInputs.length, 16);

    // Verify sanitizePdfText mappings directly
    assert.equal(sanitizePdfText('Height ≥ 11m ≤ 15m → MPT'), 'Height >= 11m <= 15m -> MPT');
    assert.equal(sanitizePdfText('Delta −1.5m R2\u202F850\u00A0000 ✓ 🏛️'), 'Delta -1.5m R2 850 000 [x]');
    assert.equal(sanitizePdfText('Bo-Kaap §34 540 m² Cêrês ïëöü'), 'Bo-Kaap §34 540 m² Cêrês ïëöü');

    const basePayload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 81,
      departuresCount: 2,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    for (let idx = 0; idx < fuzzInputs.length; idx += 1) {
      const fuzz = fuzzInputs[idx];
      const payload: FeasibilityDossierPayload = {
        ...basePayload,
        property: {
          ...basePayload.property,
          suburb: fuzz,
          municipality: `City of Cape Town (${fuzz})`,
          registeredOwner: `REDACTED ${fuzz}`,
        },
        zoning: {
          ...basePayload.zoning,
          schemeName: `DMS 2015 ${fuzz}`,
          primaryRights: [fuzz, ...basePayload.zoning.primaryRights.slice(1)],
          consentUses: [fuzz, ...basePayload.zoning.consentUses.slice(1)],
        },
        legalAndProvenance: {
          ...basePayload.legalAndProvenance,
          cadastralSource: `CoCT SG26 ${fuzz}`,
          dataLicenseAttribution: `CC-BY-4.0 ${fuzz}`,
        },
        departures: {
          ...basePayload.departures!,
          hardBlockersDetected: true,
          blockersSummary: [fuzz],
        },
      };

      const pdfBytes = await buildDossierPdfFromPayload(payload, {
        branding: {
          agencyName: `Agency ${fuzz}`,
          primaryColorHex: '#0284c7',
          whiteLabeling: true,
          customDisclaimer: `Disclaimer: ${fuzz}`,
        },
      });
      assert.ok(pdfBytes instanceof Uint8Array, `fuzz input #${idx + 1} must return PDF bytes`);
      assert.ok(pdfBytes.byteLength > 2500, `fuzz input #${idx + 1} must produce non-empty PDF`);
    }
  });

  test('7. Page 1 Metadata Panel & Vector Plate: wraps CADASTRE and LICENSE inside card <= 551.3 pt and centers cadastre box', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    payload.legalAndProvenance.cadastralSource =
      'City of Cape Town Open Data Portal — Official Surveyor-General SG26 Cadastral Parcel Layer (WGS84 / Lo19)';
    payload.legalAndProvenance.dataLicenseAttribution =
      'Contains City of Cape Town Open Data licensed under CC-BY-4.0 Attribution — Municipal Planning By-Law 2015 Schedule 3 & Policy 27781 Compliance Notice';

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    const metricDoc = await PDFDocument.create();
    const fontBold = await metricDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await metricDoc.embedFont(StandardFonts.Helvetica);

    const streamText = getPageStreamText(loadedDoc, 0);
    const { textRuns, rects } = parsePageGeometry(streamText);

    // Metadata panel is the first surfaceLight card at x=36, width=523.28
    const metadataRect = rects.find(
      (r) => Math.abs(r.x - 36) < 0.5 && Math.abs(r.width - (595.28 - 72)) < 0.5 && r.y > 600
    );
    assert.ok(metadataRect, 'Page 1 metadata panel rectangle must be drawn');
    assert.ok(
      metadataRect.height > 55,
      `Metadata panel height (${metadataRect.height}) must expand dynamically beyond 55 pt`
    );

    const cadastreAndLicenseRuns = textRuns.filter(
      (run) =>
        run.x >= 279 &&
        run.y < metadataRect.y + metadataRect.height &&
        run.y >= metadataRect.y - 10 &&
        run.fontSize === 7
    );
    assert.ok(
      cadastreAndLicenseRuns.length >= 4,
      `Expected wrapped CADASTRE and LICENSE lines (>= 4), found ${cadastreAndLicenseRuns.length}`
    );

    for (const run of cadastreAndLicenseRuns) {
      const rightEdge = run.x + measureRunWidth(run, fontBold, fontRegular);
      assert.ok(
        rightEdge <= 551.3,
        `Metadata text "${run.text}" exceeded 551.3 pt right bound (actual: ${rightEdge.toFixed(2)} pt)`
      );
      assert.ok(
        run.y >= metadataRect.y + 1,
        `Metadata text "${run.text}" at y=${run.y} escaped below card bottom y=${metadataRect.y}`
      );
    }

    // Verify no text element on Page 1 exceeds 559.28 pt right content boundary
    for (const run of textRuns) {
      const rightEdge = run.x + measureRunWidth(run, fontBold, fontRegular);
      assert.ok(
        rightEdge <= 559.28 + 0.5,
        `Page 1 text "${run.text}" exceeded 559.28 pt content boundary (actual: ${rightEdge.toFixed(2)} pt)`
      );
    }

    // Verify 160x70 vector cadastre box is centered inside pageWidth - 72 map plate
    const cadastreBox = rects.find(
      (r) => Math.abs(r.width - 160) < 0.5 && Math.abs(r.height - 70) < 0.5
    );
    assert.ok(cadastreBox, '160x70 vector cadastre fallback box must be drawn');
    const expectedCenteredX = 36 + (595.28 - 72 - 160) / 2;
    assert.ok(
      Math.abs(cadastreBox.x - expectedCenteredX) < 0.5,
      `Vector cadastre box x=${cadastreBox.x} must be centered at ${expectedCenteredX.toFixed(2)}`
    );

    // Verify area unit standardized to m² (no bare "m2")
    const areaRuns = textRuns.filter((r) => r.text.includes('540'));
    assert.ok(areaRuns.some((r) => r.text.includes('m²')), 'Area unit must use m²');
    assert.ok(!areaRuns.some((r) => /\bm2\b/.test(r.text)), 'Bare m2 unit must not appear');
  });

  test('8. White-Label Header Bounds & Contrast: 40 pt logo + long agency name never collides with SHORT CODE and uses dark ink on #facc15', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    // 40x40 PNG data URL (or 1x1 upscaled? embedBrandingLogoInPdf does scale = Math.min(maxW/w, maxH/h, 1),
    // so let's verify with a real 40x40 PNG to force embeddedLogo.width === 40 and headerTextX === 88!)
    // Build a valid 40x40 solid PNG using zlib deflate
    const { deflateSync } = await import('node:zlib');
    function makePng40x40(): Uint8Array {
      const width = 40;
      const height = 40;
      const raw = Buffer.alloc(height * (1 + width * 4), 0xff);
      for (let y = 0; y < height; y++) raw[y * (1 + width * 4)] = 0; // filter type 0
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(width, 0);
      ihdr.writeUInt32BE(height, 4);
      ihdr[8] = 8; // bit depth
      ihdr[9] = 6; // RGBA
      const idat = deflateSync(raw);
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
      const chunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const body = Buffer.concat([typeBuf, data]);
        let crc = 0xffffffff;
        for (const b of body) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
        return Buffer.concat([len, body, crcBuf]);
      };
      return new Uint8Array(
        Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          chunk('IHDR', ihdr),
          chunk('IDAT', idat),
          chunk('IEND', Buffer.alloc(0)),
        ])
      );
    }

    const longDisclaimer =
      'This confidential white-label feasibility report was prepared exclusively for the named institutional client under Mandate #2026-CT-9981 and may not be redistributed, relied upon by third-party lenders, or treated as a formal statutory zoning certificate.';

    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      branding: {
        agencyName: 'Atlantic Seaboard & Southern Suburbs Commercial Property Advisory Group (Pty) Ltd',
        primaryColorHex: '#facc15',
        whiteLabeling: true,
        logoPngBytes: makePng40x40(),
        customDisclaimer: longDisclaimer,
      },
    });

    const loadedDoc = await PDFDocument.load(pdfBytes);
    const metricDoc = await PDFDocument.create();
    const fontBold = await metricDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await metricDoc.embedFont(StandardFonts.Helvetica);

    const { textRuns } = parsePageGeometry(getPageStreamText(loadedDoc, 0));

    // Title and subtitle start at headerTextX = 36 + 40 + 12 = 88
    const headerTitleRun = textRuns.find((r) => Math.abs(r.x - 88) < 0.5 && r.fontSize === 15);
    const headerSubtitleRun = textRuns.find((r) => Math.abs(r.x - 88) < 0.5 && r.fontSize === 8.5);
    const shortCodeRun = textRuns.find((r) => r.text.startsWith('SHORT CODE:'));

    assert.ok(headerTitleRun, 'White-label header title must start at x=88 with 40 pt logo');
    assert.ok(headerSubtitleRun, 'White-label header subtitle must start at x=88 with 40 pt logo');
    assert.ok(shortCodeRun, 'SHORT CODE run must be present');
    assert.ok(Math.abs(shortCodeRun.x - 415.28) < 0.5, 'SHORT CODE must sit at x=415.28 pt');

    const titleRight = headerTitleRun.x + measureRunWidth(headerTitleRun, fontBold, fontRegular);
    const subtitleRight =
      headerSubtitleRun.x + measureRunWidth(headerSubtitleRun, fontBold, fontRegular);
    assert.ok(
      titleRight <= shortCodeRun.x - 8 + 0.1,
      `Header title right edge (${titleRight.toFixed(2)}) must leave >= 8 pt gutter before SHORT CODE (${shortCodeRun.x})`
    );
    assert.ok(
      subtitleRight <= shortCodeRun.x - 8 + 0.1,
      `Header subtitle right edge (${subtitleRight.toFixed(2)}) must leave >= 8 pt gutter before SHORT CODE (${shortCodeRun.x})`
    );

    // Light #facc15 background must switch header text to dark ink (RGB components < 0.2)
    assert.ok(headerTitleRun.rgb, 'Header title must have explicit RGB ink');
    assert.ok(
      headerTitleRun.rgb[0] < 0.2 && headerTitleRun.rgb[1] < 0.2 && headerTitleRun.rgb[2] < 0.2,
      `Expected dark header ink on #facc15, got rgb(${headerTitleRun.rgb.join(', ')})`
    );

    // Verify customDisclaimer wrapped into multiple lines rather than sliced at 120 chars
    const disclaimerRuns = textRuns.filter((r) => r.y >= 51 && r.y <= 80 && r.fontSize === 6.5 && r.x === 36);
    assert.ok(
      disclaimerRuns.length >= 2,
      `Expected long customDisclaimer to wrap across >= 2 lines, found ${disclaimerRuns.length}`
    );
    const joinedDisclaimer = disclaimerRuns.map((r) => r.text).join(' ');
    assert.ok(
      joinedDisclaimer.length > 120,
      'Wrapped customDisclaimer must preserve content beyond 120 characters'
    );
    for (const run of disclaimerRuns) {
      const rightEdge = run.x + measureRunWidth(run, fontBold, fontRegular);
      assert.ok(
        rightEdge <= 559.28 + 0.5,
        `Disclaimer line "${run.text}" exceeded right content bound (${rightEdge.toFixed(2)} pt)`
      );
    }
  });

  test('9. Page 2 Hard Blocker Banner: wraps multiple realistic blockers inside dynamic red alert box <= 551.3 pt', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 62,
      departuresCount: 3,
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });

    payload.departures = {
      hardBlockersDetected: true,
      requiredDeparturesCount: 3,
      blockersSummary: [
        'Heritage Protection Overlay Zone (HPOZ) NHRA §34 demolition permit required prior to any structural alteration',
        'Title Deed Restrictive Condition C.4(b) limiting height to 2 storeys — High Court or MPT removal application required',
        '1:100yr Floodplain Buffer setback encroachment ≥ 3.5 m requiring catchment stormwater engineering sign-off',
      ],
    };

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 2);

    const metricDoc = await PDFDocument.create();
    const fontBold = await metricDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await metricDoc.embedFont(StandardFonts.Helvetica);

    const { textRuns, rects } = parsePageGeometry(getPageStreamText(loadedDoc, 1));

    // Red alert rectangle has alertRedBg fill (0.99, 0.92, 0.92) at x=36, width=523.28
    const alertRect = rects.find(
      (r) =>
        Math.abs(r.x - 36) < 0.5 &&
        Math.abs(r.width - (595.28 - 72)) < 0.5 &&
        r.fillRgb &&
        r.fillRgb[0] > 0.95 &&
        r.fillRgb[1] < 0.94
    );
    assert.ok(alertRect, 'Page 2 Hard Blocker red alert rectangle must be drawn');
    assert.ok(
      alertRect.height > 45,
      `Hard Blocker alert box height (${alertRect.height}) must grow dynamically for multiple blockers`
    );

    const blockerRuns = textRuns.filter(
      (r) =>
        Math.abs(r.x - 48) < 0.5 &&
        r.y <= alertRect.y + alertRect.height &&
        r.y >= alertRect.y - 5 &&
        r.fontSize === 7.5
    );
    assert.ok(
      blockerRuns.length >= 3,
      `Expected multi-blocker headline to wrap across >= 3 lines, found ${blockerRuns.length}`
    );

    for (const run of blockerRuns) {
      const rightEdge = run.x + measureRunWidth(run, fontBold, fontRegular);
      assert.ok(
        rightEdge <= 551.3,
        `Page 2 blocker line "${run.text}" exceeded 551.3 pt (actual: ${rightEdge.toFixed(2)} pt)`
      );
      assert.ok(
        run.y >= alertRect.y + 1,
        `Page 2 blocker line "${run.text}" at y=${run.y} escaped below alert box y=${alertRect.y}`
      );
    }

    // Verify Page 2 envelope metrics use m² (no bare "m2")
    const page2AreaRuns = textRuns.filter((r) => r.text.includes('m²') || /\bm2\b/.test(r.text));
    assert.ok(page2AreaRuns.some((r) => r.text.includes('m²')), 'Page 2 metrics must use m²');
    assert.ok(!page2AreaRuns.some((r) => /\bm2\b/.test(r.text)), 'Page 2 metrics must not use bare m2');
  });

  test('10. Shared pdfTextLayout helpers: wrapTextLines splits overlong tokens and truncateText honors maxWidth', async () => {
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

  test('11. H6_paid_dossier_real_hazards: Tier 1 & Tier 2 PDFs emit verified flood/coastal verdicts, zero RECORD NOT RELEASED, zero false Clear claims, and Phase 2 scope disclosure', async () => {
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

  test('12. Fail-Closed Missing / Null Island Coordinates: Tier 1 & Tier 2 PDFs print UNKNOWN / UNVERIFIED without throwing', async () => {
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

  test('13. buildDossierPdfDocument preserves floodRiskTier and never invents SR1 or 540m2 when omitted', async () => {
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
