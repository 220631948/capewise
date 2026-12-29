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
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - @/services/pdf/pdfDocumentEngine
 *   - @/services/branding/pdfBrandingAdapter
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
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

  it('drawHeatmapGrid enforces margin clamping, footer clearance, WinAnsi sanitization, and numeric legend', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const engine = new PdfDocumentEngine({ pdfDoc, fontRegular, fontBold, rgb });
    engine.addPage();
    // Move cursor near footer so drawHeatmapGrid must auto-paginate to preserve footer clearance
    engine.advanceCursor(engine.cursorY - 120);

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
    const values = months.map((_, m) =>
      hours.map((__, h) => (h >= 6 && h <= 18 ? Number((Math.sin(((h - 6) / 12) * Math.PI) * (3 + m * 0.1)).toFixed(2)) : 0))
    );

    engine.drawHeatmapGrid({
      title: 'Diurnal Dispatch Heatmap → Mean Net PV ≥ 0 kWh/h 🏗️',
      subtitle: '12-month × 24-hour causal dispatch intensity',
      values,
      rowLabels: months,
      columnLabels: hours,
      columnLabelStep: 3,
      unit: 'kWh/h',
      colorScale: [
        { r: 0.95, g: 0.97, b: 0.99 },
        { r: 0.99, g: 0.85, b: 0.35 },
        { r: 0.82, g: 0.22, b: 0.16 },
      ],
      borderColor: rgb(0.85, 0.88, 0.92),
      labelColor: rgb(0.42, 0.46, 0.52),
      titleColor: rgb(0.1, 0.14, 0.18),
      cellHeight: 11,
    });

    assert.equal(engine.pageCount, 2, 'Heatmap must auto-paginate when remaining height is insufficient');

    const records = engine.getDrawRecords();
    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;
    assert.ok(records.some((r) => r.text.includes('Jan')), 'Row label Jan must be recorded');
    assert.ok(records.some((r) => r.text.includes('Dec')), 'Row label Dec must be recorded');
    assert.ok(records.some((r) => r.text === '00'), 'Column label 00 must be recorded');
    assert.ok(records.some((r) => r.text === '21'), 'Column label 21 must be recorded');
    assert.ok(records.some((r) => r.text.includes('Intensity (kWh/h):')), 'Legend label must be recorded');
    assert.ok(records.some((r) => r.text.includes('kWh/h') && r.text !== 'Intensity (kWh/h):'), 'Legend max tick with unit must be recorded');

    for (const rec of records) {
      assert.ok(rec.x >= DEFAULT_MARGIN_X - 0.01, `Heatmap text "${rec.text}" clipped left margin`);
      assert.ok(
        rec.x + rec.width <= contentRight + 0.01,
        `Heatmap text "${rec.text}" right=${(rec.x + rec.width).toFixed(2)} exceeded right margin ${contentRight}`
      );
      if (rec.zone === 'body') {
        assert.ok(
          rec.y >= DEFAULT_RESERVED_FOOTER_HEIGHT - 0.01,
          `Heatmap text "${rec.text}" y=${rec.y.toFixed(2)} intruded into footer band`
        );
      }
    }

    const bytes = await pdfDoc.save();
    assert.ok(bytes.byteLength > 1000);
  });
});
