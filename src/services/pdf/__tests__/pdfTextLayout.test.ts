/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/pdfTextLayout.test.ts
 * PURPOSE:
 *   Direct unit test suite for `src/services/pdf/pdfTextLayout.ts`, covering
 *   all 16 WinAnsi fuzz inputs, every caller option preset, width-based
 *   truncation, newline preservation, overlong-token splitting, and type-only
 *   `pdf-lib` import discipline.
 *
 * RESPONSIBILITIES:
 *   - Verify all 16 WinAnsi fuzz inputs normalize cleanly and encode via
 *     pdf-lib StandardFonts.Helvetica without throwing
 *   - Verify caller presets for cartographicPrintService / default,
 *     pdfDocumentEngine, pdfLayoutPrimitives, proformaExportService, and
 *     pdfGenerator
 *   - Verify truncateText width clamping, maxWidth <= 0 handling, and ellipsis
 *     bounds
 *   - Verify wrapTextLines newline preservation, emptyFallback, overlong-token
 *     splitting vs unsplit mode, and both maxLines overflow strategies
 *   - Verify pdfTextLayout.ts keeps pdf-lib imports strictly type-only
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and CI.
 *
 * KEY ELEMENTS:
 *   - WINANSI_FUZZ_INPUTS (imported from pdfDocumentEngine.test.ts)
 *   - Direct tests against sanitizePdfText, truncateText, wrapTextLines
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - @/services/pdf/pdfTextLayout
 *
 * DATA FLOW:
 *   Input:  Raw Unicode strings, option presets, and embedded StandardFonts.Helvetica
 *   Output: Assertions on sanitized strings, truncated/wrapped lines, and PDF encoding
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created direct test suite for parameterized pdfTextLayout.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
  type SanitizePdfTextOptions,
  type WrapTextLinesOptions,
} from '@/services/pdf/pdfTextLayout';

const WINANSI_FUZZ_INPUTS: ReadonlyArray<{ name: string; input: string; expectedSubstring?: string }> = [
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

const DOCUMENT_ENGINE_SANITIZE_OPTIONS: SanitizePdfTextOptions = {
  checkmarkReplacement: 'OK',
};

const PROFORMA_SANITIZE_OPTIONS: SanitizePdfTextOptions = {
  bulletReplacement: '-',
  replaceSuperscriptTwo: true,
  stripNonWinAnsiWithSpace: false,
  collapseWhitespace: false,
  trim: false,
};

const PROFORMA_WRAP_OPTIONS: WrapTextLinesOptions = {
  emptyFallback: [''],
  splitOverlongTokens: false,
  sanitizeOptions: PROFORMA_SANITIZE_OPTIONS,
};

const COMPARISON_DOSSIER_SANITIZE_OPTIONS: SanitizePdfTextOptions = {
  bulletReplacement: '*',
  replaceSuperscriptTwo: true,
  asciiOnly: true,
};

describe('pdfTextLayout — WinAnsi fuzz suite (all 16 inputs)', () => {
  it('sanitizes all 16 WinAnsi fuzz inputs directly for StandardFonts.Helvetica (default and OK presets)', async () => {
    assert.equal(WINANSI_FUZZ_INPUTS.length, 16);

    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595.28, 841.89]);

    for (const tc of WINANSI_FUZZ_INPUTS) {
      const cleanedDefault = sanitizePdfText(tc.input);
      const cleanedEngine = sanitizePdfText(tc.input, DOCUMENT_ENGINE_SANITIZE_OPTIONS);

      if (tc.expectedSubstring) {
        assert.ok(
          cleanedEngine.includes(tc.expectedSubstring),
          `Expected OK-preset output "${cleanedEngine}" for "${tc.name}" to include "${tc.expectedSubstring}"`
        );
      }

      assert.doesNotThrow(() => {
        const wDefault = font.widthOfTextAtSize(cleanedDefault, 9);
        const wEngine = font.widthOfTextAtSize(cleanedEngine, 9);
        assert.ok(wDefault >= 0);
        assert.ok(wEngine >= 0);
        page.drawText(cleanedDefault, { x: 36, y: 740, size: 9, font, color: rgb(0, 0, 0) });
        page.drawText(cleanedEngine, { x: 36, y: 720, size: 9, font, color: rgb(0, 0, 0) });
      }, `Helvetica must encode sanitized "${tc.name}" without throwing`);
    }

    const bytes = await pdfDoc.save();
    assert.ok(bytes.byteLength > 500);
  });
});

describe('pdfTextLayout — Caller option presets', () => {
  it('preserves default preset behavior for cartographicPrintService and pdfLayoutPrimitives', () => {
    assert.equal(sanitizePdfText('Compliance ✓ verified ✔'), 'Compliance [x] verified [x]');
    assert.equal(sanitizePdfText('Item A • Item B'), 'Item A * Item B');
    assert.equal(sanitizePdfText('Extent: 1,240 m² — NHRA §34 (Brëerivier)'), 'Extent: 1,240 m² - NHRA §34 (Brëerivier)');
    assert.equal(sanitizePdfText('Line 1\nLine 2\r\nLine 3'), 'Line 1 Line 2 Line 3');
    assert.equal(sanitizePdfText('  R\u202F2\u202F850\u202F000  '), 'R 2 850 000');
  });

  it('preserves pdfDocumentEngine preset (OK checkmarks, X crosses, left arrows, zero-width & surrogate stripping, preserveNewlines)', () => {
    assert.equal(
      sanitizePdfText('Zoning ✔ / Flood ✗ ← Roll\u200B\uFEFF', DOCUMENT_ENGINE_SANITIZE_OPTIONS),
      'Zoning OK / Flood X <- Roll'
    );
    assert.equal(
      sanitizePdfText('🏗️ Parcel 📍 Verified ✅', DOCUMENT_ENGINE_SANITIZE_OPTIONS),
      'Parcel Verified'
    );
    assert.equal(
      sanitizePdfText('  Line 1  \r\n\r\n  Line 2\t\tCol  ', {
        ...DOCUMENT_ENGINE_SANITIZE_OPTIONS,
        preserveNewlines: true,
      }),
      'Line 1\n\nLine 2 Col'
    );
  });

  it('preserves proformaExportService preset (- bullets, 2 for ², empty-string non-Latin-1 stripping, no whitespace collapse/trim)', () => {
    assert.equal(sanitizePdfText('Item A • Item B', PROFORMA_SANITIZE_OPTIONS), 'Item A - Item B');
    assert.equal(sanitizePdfText('1,200 m²', PROFORMA_SANITIZE_OPTIONS), '1,200 m2');
    assert.equal(sanitizePdfText('  padded  text  ', PROFORMA_SANITIZE_OPTIONS), '  padded  text  ');
    assert.equal(sanitizePdfText('Parcel🏗️Verified', PROFORMA_SANITIZE_OPTIONS), 'ParcelVerified');
    assert.equal(sanitizePdfText('R\u202F1\u2007200\u00A0000', PROFORMA_SANITIZE_OPTIONS), 'R 1 200 000');
  });

  it('preserves pdfGenerator comparison dossier preset (* bullets, 2 for ², asciiOnly filtering)', () => {
    assert.equal(
      sanitizePdfText('Item A • 1,240 m²', COMPARISON_DOSSIER_SANITIZE_OPTIONS),
      'Item A * 1,240 m2'
    );
    assert.equal(
      sanitizePdfText('NHRA §34 — Brëerivier, Môrester', COMPARISON_DOSSIER_SANITIZE_OPTIONS),
      'NHRA 34 - Br erivier, M rester'
    );
  });
});

describe('pdfTextLayout — truncateText', () => {
  it('truncates long strings with ellipsis within maxWidth and respects minWidth <= 0', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const longText = 'Atlantic Seaboard Premier Commercial Valuations & Town Planning Advisory Partners';
    const truncated = truncateText(longText, font, 9, 120);
    assert.ok(truncated.endsWith('...'));
    assert.ok(font.widthOfTextAtSize(truncated, 9) <= 120.01);

    // Default minWidth: 1 still returns '' when '...' exceeds 1pt
    assert.equal(truncateText('Hello world', font, 9, 0), '');
    // Explicit minWidth: 0 returns '' immediately for maxWidth <= 0 even at tiny fontSize
    assert.equal(truncateText('A', font, 0.1, 0, { minWidth: 0 }), '');
    assert.equal(truncateText('A', font, 0.1, -10, { minWidth: 0 }), '');

    // sanitizeOptions forwarded during truncation
    const checkTruncated = truncateText('✓ Status verified', font, 9, 200, {
      sanitizeOptions: DOCUMENT_ENGINE_SANITIZE_OPTIONS,
    });
    assert.equal(checkTruncated, 'OK Status verified');
  });

  it('tolerates IEEE-754 floating-point width deltas (1e-14 to 1e-6 pt) without truncating while still truncating genuine overflow', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const sample = 'SHORT CODE: CW-8B4F2C9A';
    const exactWidth = font.widthOfTextAtSize(sample, 9);

    // Sub-ULP to 1e-6 pt deficits must not trigger ellipsis truncation
    for (const delta of [1.4210854715202004e-14, 2.842170943040401e-14, 1e-12, 1e-9, 1e-6]) {
      const maxWidth = exactWidth - delta;
      assert.ok(exactWidth > maxWidth, `Expected exactWidth > maxWidth for delta=${delta}`);
      assert.equal(
        truncateText(sample, font, 9, maxWidth, { minWidth: 0 }),
        sample,
        `Expected no truncation when measured width exceeds maxWidth by ${delta} pt`
      );
    }

    // Genuine overflow beyond 1e-6 pt must still truncate with ellipsis
    for (const overflow of [1e-4, 0.05, 2]) {
      const maxWidth = exactWidth - overflow;
      const truncated = truncateText(sample, font, 9, maxWidth, { minWidth: 0 });
      assert.ok(
        truncated.endsWith('...'),
        `Expected ellipsis truncation for overflow=${overflow} pt, got "${truncated}"`
      );
      assert.ok(font.widthOfTextAtSize(truncated, 9) <= maxWidth + 1e-6);
    }
  });
});

describe('pdfTextLayout — wrapTextLines', () => {
  it('splits overlong tokens by default and keeps them unsplit when splitOverlongTokens is false', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const longUrl = 'https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    const splitLines = wrapTextLines(longUrl, font, 8, 120);
    assert.ok(splitLines.length >= 2, 'Overlong token must split across lines by default');
    for (const line of splitLines) {
      assert.ok(font.widthOfTextAtSize(line, 8) <= 120.01);
    }

    const unsplitLines = wrapTextLines(longUrl, font, 8, 120, undefined, PROFORMA_WRAP_OPTIONS);
    assert.deepEqual(unsplitLines, [longUrl]);
  });

  it('respects emptyFallback and minWidth presets (pdfLayoutPrimitives & proformaExportService)', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    assert.deepEqual(wrapTextLines('   ', font, 9, 100), []);
    assert.deepEqual(
      wrapTextLines('   ', font, 9, 100, undefined, { minWidth: 24, emptyFallback: [''] }),
      ['']
    );
    assert.deepEqual(wrapTextLines('   ', font, 9, 100, undefined, PROFORMA_WRAP_OPTIONS), ['']);

    // minWidth: 24 prevents extreme narrow clamping below 24pt
    const min24Lines = wrapTextLines('ABCD EFGH', font, 8, 4, undefined, {
      minWidth: 24,
      emptyFallback: [''],
    });
    assert.ok(min24Lines.length >= 2);
    for (const line of min24Lines) {
      assert.ok(font.widthOfTextAtSize(line, 8) <= 24.01);
    }

    // minWidth: 0 returns emptyFallback on maxWidth <= 0
    assert.deepEqual(
      wrapTextLines('Hello world', font, 9, 0, undefined, { minWidth: 0 }),
      []
    );
  });

  it('preserves explicit newlines including blank paragraphs and handles both overflow strategies', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const multiPara = wrapTextLines('Paragraph one\n\nParagraph three', font, 9, 240, undefined, {
      preserveNewlines: true,
    });
    assert.deepEqual(multiPara, ['Paragraph one', '', 'Paragraph three']);

    const longBody =
      'Development management scheme feasibility analysis covering heritage overlays, coastal setbacks, bulk envelope yield, and statutory compliance requirements.';

    const truncateLastLines = wrapTextLines(longBody, font, 9, 140, 2, {
      overflowStrategy: 'truncate-last',
    });
    assert.equal(truncateLastLines.length, 2);
    assert.ok(truncateLastLines[1].endsWith('...'));
    assert.ok(font.widthOfTextAtSize(truncateLastLines[1], 9) <= 140.01);

    const reattachLines = wrapTextLines(longBody, font, 9, 140, 2, {
      overflowStrategy: 'reattach-remainder',
      minWidth: 0,
      preserveNewlines: true,
      sanitizeOptions: {
        ...DOCUMENT_ENGINE_SANITIZE_OPTIONS,
        preserveNewlines: true,
      },
    });
    assert.equal(reattachLines.length, 2);
    assert.ok(reattachLines[1].endsWith('...'));
    assert.ok(font.widthOfTextAtSize(reattachLines[1], 9) <= 140.01);
  });
});

describe('pdfTextLayout — Lazy-chunk import hygiene', () => {
  it('keeps pdf-lib imports strictly type-only in pdfTextLayout.ts', () => {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const sourcePath = path.resolve(currentDir, '../pdfTextLayout.ts');
    const source = fs.readFileSync(sourcePath, 'utf8');

    const runtimePdfLibImport = /^\s*import\s+(?!type\b).*from\s+['"]pdf-lib['"]/m;
    assert.equal(
      runtimePdfLibImport.test(source),
      false,
      'pdfTextLayout.ts must never introduce a runtime import from pdf-lib'
    );
  });
});
