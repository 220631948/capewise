/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/pdfDocumentEngine.test.ts
 * PURPOSE:
 *   Unit and layout-invariant test suite for the declarative block-flow
 *   PDF layout engine (`PdfDocumentEngine`), consolidated WinAnsi text
 *   sanitizer (`sanitizePdfText`), and WCAG 2.1 banner contrast resolution.
 *
 * RESPONSIBILITIES:
 *   - Verify all 16 WinAnsi fuzz inputs normalize cleanly and encode via
 *     pdf-lib StandardFonts.Helvetica without throwing
 *   - Verify Afrikaans diacritics, `§`, and `m²` are preserved intact
 *   - Verify horizontal bounds (`36 <= x`, `x + width <= 559.28`) and
 *     vertical footer clearance (`y >= 56`) across all block primitives
 *   - Verify automatic pagination and accurate `Page X of Y` numbering
 *   - Verify white-label header column gutter (40 pt logo + long agency name
 *     vs `SHORT CODE:`) and WCAG 2.1 AA >= 4.5:1 contrast across light/mid/dark hex
 *   - Verify multi-line `customDisclaimer` overflow pagination
 *   - Verify `drawMapFrame` `contain` and `cover` fit modes on `800x600` and
 *     `600x300` PNGs via decompressed PDF content streams (`Math.abs(sx - sy) < 0.01`,
 *     balanced `q ... re W n ... Do ... Q` clip sequences, and caller pipelines)
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib
 *   - pdf-lib (PDFDocument, StandardFonts, rgb, clip operators, stream types)
 *   - @/services/pdf/pdfDocumentEngine
 *   - @/services/branding/pdfBrandingAdapter
 *   - @/services/dossierPdfService
 *   - @/utils/pdfGenerator
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  clip,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from 'pdf-lib';
import type { PDFImage } from 'pdf-lib';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  PdfDocumentEngine,
  sanitizePdfText,
  wrapTextToWidth,
} from '@/services/pdf/pdfDocumentEngine';
import {
  computeContrastRatio,
  hexToRgbRatio,
  resolveContrastForegroundRgb,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import { buildDossierPdfFromPayload } from '@/services/dossierPdfService';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { buildPropertyPDFReportBytes } from '@/utils/pdfGenerator';

const TINY_PNG_BYTES = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  )
);

export const WINANSI_FUZZ_INPUTS: ReadonlyArray<{ name: string; input: string; expectedSubstring?: string }> = [
  { name: 'greater-than-or-equal (≥)', input: 'Height ≥ 15.0 m', expectedSubstring: '>=' },
  { name: 'less-than-or-equal (≤)', input: 'Coverage ≤ 60%', expectedSubstring: '<=' },
  { name: 'right arrow (→)', input: 'SR1 → GR2 rezoning', expectedSubstring: '->' },
  { name: 'left arrow (←)', input: 'Appeal ← Valuation Roll', expectedSubstring: '<-' },
  { name: 'unicode minus (−)', input: 'Delta −4.5 m', expectedSubstring: '-4.5' },
  { name: 'en/em dashes (– —)', input: 'Schedule 3 – DMS 2015 — CoCT', expectedSubstring: 'Schedule 3 - DMS 2015 - CoCT' },
  { name: 'narrow no-break space (\\u202F)', input: 'R\u202F2\u202F850\u202F000', expectedSubstring: 'R 2 850 000' },
  { name: 'no-break space (\\u00A0)', input: 'Erf\u00A01029\u00A0Claremont', expectedSubstring: 'Erf 1029 Claremont' },
  { name: 'checkmark (✓)', input: 'Compliance ✓ verified', expectedSubstring: 'OK' },
  { name: 'heavy checkmark & ballot X (✔ ✗)', input: 'Zoning ✔ / Flood ✗', expectedSubstring: 'OK / Flood X' },
  { name: 'emoji symbols', input: '🏗️ Parcel 📍 Verified ✅', expectedSubstring: 'Parcel Verified' },
  { name: 'smart quotes and ellipsis', input: '“Prime” ‘Site’…', expectedSubstring: '"Prime" \'Site\'...' },
  { name: 'bullet symbol (•)', input: 'Item A • Item B', expectedSubstring: 'Item A * Item B' },
  { name: 'Afrikaans diacritics preserved', input: 'Groot-Drakenstein, Brëerivier, Môrester, Paarl-Oos, Koeëlbaai, Suid-Afrika', expectedSubstring: 'Brëerivier, Môrester' },
  { name: 'section sign (§) preserved', input: 'NHRA §34 & MPBL §42', expectedSubstring: 'NHRA §34 & MPBL §42' },
  { name: 'square metre (m²) preserved', input: 'Extent: 1,240 m²', expectedSubstring: '1,240 m²' },
];

describe('PdfDocumentEngine — Consolidated WinAnsi Sanitizer (16 fuzz inputs)', () => {
  it('sanitizes all 16 WinAnsi fuzz inputs so pdf-lib StandardFonts.Helvetica never throws', async () => {
    assert.equal(WINANSI_FUZZ_INPUTS.length, 16);

    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([A4_PAGE_WIDTH, 841.89]);

    for (const tc of WINANSI_FUZZ_INPUTS) {
      const cleaned = sanitizePdfText(tc.input);
      if (tc.expectedSubstring) {
        assert.ok(
          cleaned.includes(tc.expectedSubstring),
          `Expected "${tc.name}" sanitized output "${cleaned}" to include "${tc.expectedSubstring}"`
        );
      }
      assert.doesNotThrow(() => {
        const w = font.widthOfTextAtSize(cleaned, 9);
        assert.ok(w >= 0);
        page.drawText(cleaned, { x: 36, y: 700, size: 9, font, color: rgb(0, 0, 0) });
      }, `Helvetica must encode sanitized "${tc.name}" without throwing`);
    }

    const bytes = await pdfDoc.save();
    assert.ok(bytes.byteLength > 500);
  });
});

describe('PdfDocumentEngine — WCAG 2.1 Contrast Resolution', () => {
  it('guarantees >= 4.5:1 WCAG AA contrast across light, medium, and dark brand hex colors', () => {
    const testColors = ['#facc15', '#ffffff', '#fef08a', '#0284c7', '#0e98d9', '#059669', '#0f172a', '#1e3a8a', '#000000'];

    for (const hex of testColors) {
      const bg = hexToRgbRatio(hex);
      const resolved = resolveContrastForegroundRgb(bg);
      const primaryRatio = computeContrastRatio(bg, resolved.primary);
      const mutedRatio = computeContrastRatio(bg, resolved.muted);

      assert.ok(
        primaryRatio >= 4.5,
        `Primary foreground on ${hex} must meet WCAG AA 4.5:1, got ${primaryRatio.toFixed(2)}`
      );
      assert.ok(
        mutedRatio >= 4.5,
        `Muted foreground on ${hex} must meet WCAG AA 4.5:1, got ${mutedRatio.toFixed(2)}`
      );
    }

    // Specifically verify light yellow #facc15 resolves dark ink (not white)
    const yellowBranding = resolvePdfBranding({
      agencyName: 'Sunshine Coastal Realty',
      primaryColorHex: '#facc15',
      whiteLabeling: true,
    });
    assert.ok(
      yellowBranding.primaryOnColorRgb.r < 0.2 &&
        yellowBranding.primaryOnColorRgb.g < 0.2 &&
        yellowBranding.primaryOnColorRgb.b < 0.2,
      'Light yellow #facc15 header must select dark ink'
    );
    assert.ok(
      computeContrastRatio(yellowBranding.primaryRgb, yellowBranding.primaryOnColorRgb) >= 10,
      'Dark ink on #facc15 must achieve > 10:1 contrast'
    );
  });
});

describe('PdfDocumentEngine — Margin Bounds, Header Gutter & Auto-Pagination', () => {
  it('enforces header column gutter with 40 pt logo and long agency name next to SHORT CODE:', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const logoImg = await pdfDoc.embedPng(TINY_PNG_BYTES);

    const branding = resolvePdfBranding({
      agencyName: 'Atlantic Seaboard Premier Commercial Valuations & Town Planning Advisory Partners (Pty) Ltd',
      primaryColorHex: '#facc15',
      whiteLabeling: true,
    });

    const engine = new PdfDocumentEngine({ pdfDoc, fontRegular, fontBold, rgb });
    engine.drawHeaderBar({
      backgroundColor: rgb(branding.primaryRgb.r, branding.primaryRgb.g, branding.primaryRgb.b),
      titleColor: rgb(
        branding.primaryOnColorRgb.r,
        branding.primaryOnColorRgb.g,
        branding.primaryOnColorRgb.b
      ),
      subtitleColor: rgb(
        branding.primaryOnColorMutedRgb.r,
        branding.primaryOnColorMutedRgb.g,
        branding.primaryOnColorMutedRgb.b
      ),
      title: branding.displayNameUpper,
      subtitle: 'DEVELOPMENT MANAGEMENT SCHEME FEASIBILITY & ZONING DOSSIER',
      logo: { image: logoImg, width: 40, height: 40 },
      metaLines: [
        { text: 'SHORT CODE: CW-ABCD1234', bold: true, size: 9 },
        { text: 'DATE: 2026-12-27 UTC', bold: false, size: 7.5 },
      ],
    });

    const headerRecords = engine.getDrawRecords().filter((r) => r.zone === 'header');
    const shortCodeRecord = headerRecords.find((r) => r.text.includes('SHORT CODE:'));
    assert.ok(shortCodeRecord, 'SHORT CODE metadata line must be drawn');

    const leftRecords = headerRecords.filter(
      (r) => !r.text.includes('SHORT CODE:') && !r.text.includes('DATE:')
    );
    assert.ok(leftRecords.length >= 2, 'Title and subtitle must be drawn');

    for (const leftRec of leftRecords) {
      assert.ok(
        leftRec.x + leftRec.width <= shortCodeRecord.x - 10,
        `Header left text "${leftRec.text}" (right=${(leftRec.x + leftRec.width).toFixed(1)}) must not collide with SHORT CODE (x=${shortCodeRecord.x.toFixed(1)})`
      );
    }

    for (const rec of headerRecords) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.01, `x=${rec.x} below left margin`);
      assert.ok(
        rec.x + rec.width <= A4_PAGE_WIDTH - DEFAULT_MARGIN_X + 0.01,
        `right=${rec.x + rec.width} exceeds right margin`
      );
    }
  });

  it('auto-paginates when blocks exceed page height and keeps all body draws within margins and above footer', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const engine = new PdfDocumentEngine({ pdfDoc, fontRegular, fontBold, rgb });
    engine.addPage();

    // Add 18 large alert banners to force multi-page auto-pagination
    for (let i = 1; i <= 18; i += 1) {
      engine.drawAlertBanner({
        title: `HARD BLOCKER #${i}: Heritage Overlay Zone (NHRA §34) & Coastal Management Setback ≥ 25m`,
        body: `Long statutory attribution and compliance detail for parcel block ${i}: City of Cape Town Open Data Portal Creative Commons Attribution 4.0 International License (CC BY 4.0) https://odp-cctegis.opendata.arcgis.com/datasets/very-long-unbroken-identifier-segment-for-width-clamp-testing-${i}`,
        backgroundColor: rgb(0.99, 0.92, 0.92),
        borderColor: rgb(0.75, 0.15, 0.15),
        titleColor: rgb(0.75, 0.15, 0.15),
        bodyColor: rgb(0.2, 0.2, 0.2),
      });
    }

    engine.drawCustomDisclaimer(
      'Line 1: Strictly confidential advisory memorandum.\nLine 2: Not a formal s42 zoning certificate.\nLine 3: Verify all measurements on site before tender.',
      {
        backgroundColor: rgb(0.96, 0.97, 0.98),
        borderColor: rgb(0.85, 0.88, 0.92),
        textColor: rgb(0.42, 0.46, 0.52),
      }
    );

    engine.finalizeFooters({
      dividerColor: rgb(0.85, 0.88, 0.92),
      noticeText: 'STATUTORY NOTICE: Automated spatial intelligence.',
      noticeColor: rgb(0.42, 0.46, 0.52),
      verificationText: 'VERIFICATION: https://capewise.io/verify/CW-12345678',
      verificationColor: rgb(0.03, 0.4, 0.6),
      pageNumberColor: rgb(0.42, 0.46, 0.52),
    });

    assert.ok(engine.pageCount >= 2, `Expected auto-pagination to >= 2 pages, got ${engine.pageCount}`);

    const records = engine.getDrawRecords();
    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;

    for (const rec of records) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 0.01,
        `Text "${rec.text}" x=${rec.x} clipped left margin ${DEFAULT_MARGIN_X}`
      );
      assert.ok(
        rec.x + rec.width <= contentRight + 0.01,
        `Text "${rec.text}" right=${(rec.x + rec.width).toFixed(2)} exceeded right margin ${contentRight}`
      );
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
          `Body text "${rec.text}" y=${rec.y.toFixed(2)} overlapped reserved footer band (${DEFAULT_RESERVED_FOOTER_HEIGHT} pt)`
        );
      }
    }

    // Verify accurate Page X of Y on every page
    for (let p = 0; p < engine.pageCount; p += 1) {
      const expectedLabel = `Page ${p + 1} of ${engine.pageCount}`;
      const match = records.find(
        (r) => r.zone === 'footer' && r.pageIndex === p && r.text === expectedLabel
      );
      assert.ok(match, `Expected footer "${expectedLabel}" on page ${p + 1}`);
    }

    // Verify wrapTextToWidth splits long unbroken URLs cleanly
    const wrappedUrl = wrapTextToWidth(
      'https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      fontRegular,
      8,
      120
    );
    assert.ok(wrappedUrl.length >= 2, 'Long unbroken token must wrap into multiple lines');
    for (const line of wrappedUrl) {
      assert.ok(fontRegular.widthOfTextAtSize(line, 8) <= 120.01);
    }
  });

  it('renders 100/100 deterministic SHORT CODE: CW-XXXXXXXX values in drawHeaderBar without ellipsis truncation or right-edge overflow', async () => {
    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;

    for (let i = 0; i < 100; i += 1) {
      const hex = ((i * 2654435761 + 0x9e3779b9) >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const expectedText = `SHORT CODE: CW-${hex}`;

      const pdfDoc = await PDFDocument.create();
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const engine = new PdfDocumentEngine({ pdfDoc, fontRegular, fontBold, rgb });

      engine.drawHeaderBar({
        backgroundColor: rgb(0.05, 0.1, 0.2),
        titleColor: rgb(1, 1, 1),
        subtitleColor: rgb(0.8, 0.85, 0.9),
        title: 'CAPEWISE PROPERTY INTELLIGENCE',
        subtitle: 'VERIFIED PROPERTY & ZONING FACTUAL SNAPSHOT (SCHEDULE 3 DMS 2015)',
        titleSize: 14.5,
        subtitleSize: 8.2,
        minHeight: 70,
        bottomGap: 12,
        metaLines: [
          { text: expectedText, bold: true, size: 9 },
          { text: 'DATE: 2026-12-30 UTC', bold: false, size: 7.5 },
        ],
      });

      const headerRecords = engine.getDrawRecords().filter((r) => r.zone === 'header');
      const shortCodeRecord = headerRecords.find((r) => r.text.startsWith('SHORT CODE:'));
      assert.ok(shortCodeRecord, `Expected SHORT CODE draw record for index ${i}`);
      assert.equal(
        shortCodeRecord.text,
        expectedText,
        `Index ${i}: expected intact "${expectedText}", got "${shortCodeRecord.text}"`
      );
      assert.ok(
        !shortCodeRecord.text.includes('...'),
        `Index ${i}: SHORT CODE must not truncate with ellipsis`
      );

      for (const rec of headerRecords) {
        assert.ok(
          rec.x >= DEFAULT_MARGIN_X - 1e-6,
          `Index ${i}: text "${rec.text}" x=${rec.x} below left margin ${DEFAULT_MARGIN_X}`
        );
        assert.ok(
          rec.x + rec.width <= contentRight + 1e-6,
          `Index ${i}: text "${rec.text}" right=${rec.x + rec.width} exceeded contentRight ${contentRight}`
        );
      }
    }
  });
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return chunk;
}

/**
 * Builds a valid solid-color RGBA PNG of arbitrary dimensions for PDF embedding tests.
 */
function createSolidPng(width: number, height: number): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const rowBytes = 1 + width * 3;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = 14;
      raw[px + 1] = 152;
      raw[px + 2] = 217;
    }
  }
  const compressed = deflateSync(raw);

  const chunks = [
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(compressed)),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function extractPageContentStream(pdfBytes: Uint8Array, pageIndex = 0): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const page = doc.getPage(pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const streams: PDFRawStream[] = [];

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const resolved = doc.context.lookup(contents.get(i));
      if (resolved instanceof PDFRawStream) {
        streams.push(resolved);
      }
    }
  } else if (contents) {
    const resolved = doc.context.lookup(contents);
    if (resolved instanceof PDFRawStream) {
      streams.push(resolved);
    }
  }

  return streams
    .map((stream) => {
      const rawBytes = stream.getContents();
      const filter = stream.dict.get(PDFName.of('Filter'));
      if (filter && filter.toString().includes('FlateDecode')) {
        return inflateSync(Buffer.from(rawBytes)).toString('latin1');
      }
      return Buffer.from(rawBytes).toString('latin1');
    })
    .join('\n');
}

interface ParsedImageDraw {
  tx: number;
  ty: number;
  drawWidth: number;
  drawHeight: number;
  xObjectName: string;
}

function parseImageDrawsFromStream(streamText: string): ParsedImageDraw[] {
  const draws: ParsedImageDraw[] = [];
  const regex =
    /q\s+1\s+0\s+0\s+1\s+([-\d.]+)\s+([-\d.]+)\s+cm\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+([-\d.]+)\s+0\s+0\s+([-\d.]+)\s+0\s+0\s+cm\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+\/(\S+)\s+Do\s+Q/g;
  let match: RegExpExecArray | null = regex.exec(streamText);
  while (match !== null) {
    draws.push({
      tx: Number(match[1]),
      ty: Number(match[2]),
      drawWidth: Number(match[3]),
      drawHeight: Number(match[4]),
      xObjectName: match[5],
    });
    match = regex.exec(streamText);
  }
  return draws;
}

const PDF_CLIP_OPERATORS = {
  pushGraphicsState,
  rectangle,
  clip,
  endPath,
  popGraphicsState,
};

function makeBaseMapFrameSpec(
  embeddedImage: PDFImage | null,
  height: number,
  fit?: 'contain' | 'cover'
) {
  return {
    height,
    embeddedImage,
    fit,
    fallbackTitle: 'CADASTRAL SPATIAL BOUNDARY',
    fallbackPrimaryLabel: 'ERF 1029',
    fallbackSecondaryLabel: '500 m²',
    backgroundColor: rgb(0.95, 0.96, 0.98),
    borderColor: rgb(0.8, 0.84, 0.88),
    parcelFillColor: rgb(0.9, 0.95, 1),
    parcelBorderColor: rgb(0.05, 0.4, 0.7),
    titleColor: rgb(0.2, 0.25, 0.3),
    primaryLabelColor: rgb(0.05, 0.3, 0.55),
    secondaryLabelColor: rgb(0.35, 0.4, 0.45),
    compassColor: rgb(0.05, 0.4, 0.7),
  };
}

describe('PdfDocumentEngine — drawMapFrame Contain & Cover Fit Modes', () => {
  const cases: ReadonlyArray<{ label: string; imgW: number; imgH: number; frameH: number }> = [
    { label: '800x600 snapshot in 104 pt frame', imgW: 800, imgH: 600, frameH: 104 },
    { label: '600x300 thumbnail in 136 pt frame', imgW: 600, imgH: 300, frameH: 136 },
  ];

  for (const tc of cases) {
    it(`preserves uniform aspect ratio (sx === sy) in contain mode for ${tc.label}`, async () => {
      const pdfDoc = await PDFDocument.create();
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const png = await pdfDoc.embedPng(createSolidPng(tc.imgW, tc.imgH));

      const engine = new PdfDocumentEngine({
        pdfDoc,
        fontRegular,
        fontBold,
        rgb,
        clipOperators: PDF_CLIP_OPERATORS,
      });
      engine.addPage();
      const frameTopY = engine.cursorY;
      const frameBottomY = frameTopY - tc.frameH;

      engine.drawMapFrame(makeBaseMapFrameSpec(png, tc.frameH, 'contain'));

      const bytes = await pdfDoc.save();
      const stream = await extractPageContentStream(bytes, 0);
      const imageDraws = parseImageDrawsFromStream(stream);
      assert.equal(imageDraws.length, 1, 'Expected exactly one embedded image Do draw');

      const draw = imageDraws[0];
      const sx = draw.drawWidth / tc.imgW;
      const sy = draw.drawHeight / tc.imgH;
      assert.ok(
        Math.abs(sx - sy) < 0.01,
        `Expected uniform scale in contain mode (sx=${sx.toFixed(4)}, sy=${sy.toFixed(4)})`
      );

      // Verify image stays strictly inside the map frame and is centered
      assert.ok(draw.tx >= engine.marginX - 0.01, `draw.tx=${draw.tx} left of marginX`);
      assert.ok(
        draw.tx + draw.drawWidth <= engine.marginX + engine.contentWidth + 0.01,
        `draw right=${draw.tx + draw.drawWidth} exceeds frame right`
      );
      assert.ok(draw.ty >= frameBottomY - 0.01, `draw.ty=${draw.ty} below frameBottomY`);
      assert.ok(
        draw.ty + draw.drawHeight <= frameTopY + 0.01,
        `draw top=${draw.ty + draw.drawHeight} above frameTopY`
      );

      const expectedCenterX = engine.marginX + engine.contentWidth / 2;
      const actualCenterX = draw.tx + draw.drawWidth / 2;
      assert.ok(Math.abs(actualCenterX - expectedCenterX) < 0.05, 'Image must be horizontally centered');
    });

    it(`preserves uniform aspect ratio (sx === sy) and emits balanced clip path in cover mode for ${tc.label}`, async () => {
      const pdfDoc = await PDFDocument.create();
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const png = await pdfDoc.embedPng(createSolidPng(tc.imgW, tc.imgH));

      const engine = new PdfDocumentEngine({
        pdfDoc,
        fontRegular,
        fontBold,
        rgb,
        clipOperators: PDF_CLIP_OPERATORS,
      });
      engine.addPage();
      const frameTopY = engine.cursorY;
      const frameBottomY = frameTopY - tc.frameH;

      engine.drawMapFrame(makeBaseMapFrameSpec(png, tc.frameH, 'cover'));

      const bytes = await pdfDoc.save();
      const stream = await extractPageContentStream(bytes, 0);
      const imageDraws = parseImageDrawsFromStream(stream);
      assert.equal(imageDraws.length, 1, 'Expected exactly one embedded image Do draw');

      const draw = imageDraws[0];
      const sx = draw.drawWidth / tc.imgW;
      const sy = draw.drawHeight / tc.imgH;
      assert.ok(
        Math.abs(sx - sy) < 0.01,
        `Expected uniform scale in cover mode (sx=${sx.toFixed(4)}, sy=${sy.toFixed(4)})`
      );
      assert.ok(
        draw.drawWidth >= engine.contentWidth - 0.01 && draw.drawHeight >= tc.frameH - 0.01,
        'Cover mode image must fill or exceed both frame dimensions'
      );

      // Verify balanced q ... <marginX> <frameBottomY> <contentWidth> <frameH> re W n ... Do ... Q
      const clipPattern =
        /q\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+re\s+W\s+n[\s\S]*?\/\S+\s+Do[\s\S]*?Q\s+Q/;
      const clipMatch = clipPattern.exec(stream);
      assert.ok(clipMatch, `Expected balanced q ... re W n ... Do ... Q Q clip sequence in stream:\n${stream}`);
      assert.ok(Math.abs(Number(clipMatch[1]) - engine.marginX) < 0.05, 'Clip rect x must match marginX');
      assert.ok(Math.abs(Number(clipMatch[2]) - frameBottomY) < 0.05, 'Clip rect y must match frameBottomY');
      assert.ok(Math.abs(Number(clipMatch[3]) - engine.contentWidth) < 0.05, 'Clip rect width must match contentWidth');
      assert.ok(Math.abs(Number(clipMatch[4]) - tc.frameH) < 0.05, 'Clip rect height must match frame height');
    });
  }

  it('falls back cleanly to contain mode when cover is requested without clipOperators', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const png = await pdfDoc.embedPng(createSolidPng(800, 600));

    // Construct PdfDocumentEngine WITHOUT clipOperators
    const engine = new PdfDocumentEngine({ pdfDoc, fontRegular, fontBold, rgb });
    engine.addPage();
    const frameTopY = engine.cursorY;
    const frameBottomY = frameTopY - 104;

    engine.drawMapFrame(makeBaseMapFrameSpec(png, 104, 'cover'));

    const bytes = await pdfDoc.save();
    const stream = await extractPageContentStream(bytes, 0);
    const imageDraws = parseImageDrawsFromStream(stream);
    assert.equal(imageDraws.length, 1);

    const draw = imageDraws[0];
    const sx = draw.drawWidth / 800;
    const sy = draw.drawHeight / 600;
    assert.ok(Math.abs(sx - sy) < 0.01, 'Fallback contain mode must preserve uniform scale');
    assert.ok(draw.tx >= engine.marginX - 0.01 && draw.tx + draw.drawWidth <= engine.contentRight + 0.01);
    assert.ok(draw.ty >= frameBottomY - 0.01 && draw.ty + draw.drawHeight <= frameTopY + 0.01);
    assert.ok(!/\bW\s+n\b/.test(stream), 'Fallback contain mode must not emit clip operators');
  });

  it('guards against zero or non-finite embeddedImage dimensions without throwing or emitting NaN', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const engine = new PdfDocumentEngine({
      pdfDoc,
      fontRegular,
      fontBold,
      rgb,
      clipOperators: PDF_CLIP_OPERATORS,
    });
    engine.addPage();

    const invalidImg = { width: 0, height: 600 } as unknown as PDFImage;
    assert.doesNotThrow(() => {
      engine.drawMapFrame(makeBaseMapFrameSpec(invalidImg, 104, 'cover'));
    });

    const bytes = await pdfDoc.save();
    const stream = await extractPageContentStream(bytes, 0);
    assert.ok(!stream.includes('NaN') && !stream.includes('Infinity'), 'Stream must not contain NaN/Infinity');
  });

  it('emits uniform scale matrices in buildDossierPdfFromPayload (800x600) and buildPropertyPDFReportBytes (600x300)', async () => {
    // 1. Dossier PDF with 800x600 mapSnapshotBase64 (frame height 104)
    const png800x600 = createSolidPng(800, 600);
    const snapshotDataUrl = `data:image/png;base64,${Buffer.from(png800x600).toString('base64')}`;
    const payload = await FeasibilityDossierService.generateDossier(
      {
        id: 'ERF-1029-CLAREMONT',
        erfNumber: '1029',
        propertyId: 'C01600070000102900000',
        allotmentArea: 'Claremont',
        suburb: 'Claremont',
        areaSqm: 650,
        zoning: 'GR2',
        lastValuation: 4_200_000,
        address: '12 Main Rd, Claremont',
      },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp: '2026-12-30T12:00:00.000Z' }
    );
    const dossierBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: snapshotDataUrl,
    });
    const dossierStream = await extractPageContentStream(dossierBytes, 0);
    const dossierDraws = parseImageDrawsFromStream(dossierStream);
    assert.ok(dossierDraws.length >= 1, 'Expected embedded map image in dossier PDF');
    const dossierMapDraw = dossierDraws[dossierDraws.length - 1];
    const dossierSx = dossierMapDraw.drawWidth / 800;
    const dossierSy = dossierMapDraw.drawHeight / 600;
    assert.ok(
      Math.abs(dossierSx - dossierSy) < 0.01,
      `Dossier map snapshot must scale uniformly (sx=${dossierSx.toFixed(4)}, sy=${dossierSy.toFixed(4)})`
    );

    // 2. Property report PDF with 600x300 static thumbnail (frame height 136)
    const png600x300 = createSolidPng(600, 300);
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevFetch = globalThis.fetch;
    (globalThis as Record<string, unknown>).window = { location: { origin: 'http://localhost' } };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/map/static-thumbnail')) {
        return new Response(png600x300, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    try {
      const { pdfBytes } = await buildPropertyPDFReportBytes({
        erfNumber: '1029',
        suburb: 'Claremont',
        zoningCode: 'GR2',
        officialValue: 4_200_000,
        lngLat: [18.464, -33.982],
        branding: null,
      });
      const propStream = await extractPageContentStream(pdfBytes, 0);
      const propDraws = parseImageDrawsFromStream(propStream);
      assert.ok(propDraws.length >= 1, 'Expected embedded 600x300 thumbnail in property report PDF');
      const propMapDraw = propDraws[propDraws.length - 1];
      const propSx = propMapDraw.drawWidth / 600;
      const propSy = propMapDraw.drawHeight / 300;
      assert.ok(
        Math.abs(propSx - propSy) < 0.01,
        `Property report thumbnail must scale uniformly (sx=${propSx.toFixed(4)}, sy=${propSy.toFixed(4)})`
      );
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      globalThis.fetch = prevFetch;
    }
  });
});
