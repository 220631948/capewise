/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/pdfTextLayout.test.ts
 * PURPOSE:
 *   Direct unit test suite for the canonical shared PDF text layout module
 *   (`src/services/pdf/pdfTextLayout.ts`), verifying WinAnsi sanitization
 *   (default and engine presets across all 16 fuzz inputs), width-bounded
 *   truncation, font-metric wrapping, overlong-token splitting, and type-only
 *   `pdf-lib` import hygiene.
 *
 * RESPONSIBILITIES:
 *   - Verify all 16 WinAnsi fuzz inputs encode cleanly in pdf-lib Helvetica
 *     under both the default preset and the engine preset
 *   - Verify `sanitizePdfText` options (`preserveNewlines`, `checkmarkReplacement`,
 *     `stripZeroWidthAndSurrogates`, `mapLeftArrowAndBallotX`) and default invariance
 *   - Verify `truncateText` width clamping (`minWidth: 1` default vs `minWidth: 0`),
 *     narrow-width empty fallback, and `sanitizeOptions`
 *   - Verify `wrapTextLines` across default `'append-ellipsis'` and engine
 *     `'truncate-remainder'` overflow strategies, `preserveNewlines`,
 *     `emptyFallback`, `minWidth: 24`, and overlong-token splitting
 *   - Verify `pdfTextLayout.ts` keeps `pdf-lib` imports strictly type-only
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and CI.
 *
 * KEY ELEMENTS:
 *   - WinAnsi fuzz suite (16 cases) for default and engine presets
 *   - Truncation, wrapping, overlong-token, and bundle-hygiene assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - pdf-lib (PDFDocument, StandardFonts, rgb)
 *   - @/services/pdf/pdfTextLayout
 *   - @/services/pdf/pdfLayoutPrimitives (wrapPdfTextByWidth)
 *
 * DATA FLOW:
 *   Input:  Dynamic Unicode/WinAnsi strings and embedded StandardFonts.Helvetica
 *   Output: Assertions on sanitized strings, wrapped line arrays, and font metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created direct unit test suite for unified pdfTextLayout.ts.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  sanitizePdfText,
  truncateText,
  wrapTextLines,
  type SanitizePdfTextOptions,
} from '@/services/pdf/pdfTextLayout';
import { wrapPdfTextByWidth } from '@/services/pdf/pdfLayoutPrimitives';

const ENGINE_SANITIZE_PRESET: SanitizePdfTextOptions = {
  checkmarkReplacement: 'OK',
  stripZeroWidthAndSurrogates: true,
  mapLeftArrowAndBallotX: true,
};

const WINANSI_FUZZ_CASES: ReadonlyArray<{
  name: string;
  input: string;
  defaultExpected: string;
  engineExpected: string;
}> = [
  {
    name: 'greater-than-or-equal (≥)',
    input: 'Height ≥ 15.0 m',
    defaultExpected: 'Height >= 15.0 m',
    engineExpected: 'Height >= 15.0 m',
  },
  {
    name: 'less-than-or-equal (≤)',
    input: 'Coverage ≤ 60%',
    defaultExpected: 'Coverage <= 60%',
    engineExpected: 'Coverage <= 60%',
  },
  {
    name: 'right arrow (→)',
    input: 'SR1 → GR2 rezoning',
    defaultExpected: 'SR1 -> GR2 rezoning',
    engineExpected: 'SR1 -> GR2 rezoning',
  },
  {
    name: 'left arrow (←)',
    input: 'Appeal ← Valuation Roll',
    defaultExpected: 'Appeal Valuation Roll',
    engineExpected: 'Appeal <- Valuation Roll',
  },
  {
    name: 'unicode minus (−)',
    input: 'Delta −4.5 m',
    defaultExpected: 'Delta -4.5 m',
    engineExpected: 'Delta -4.5 m',
  },
  {
    name: 'en/em dashes (– —)',
    input: 'Schedule 3 – DMS 2015 — CoCT',
    defaultExpected: 'Schedule 3 - DMS 2015 - CoCT',
    engineExpected: 'Schedule 3 - DMS 2015 - CoCT',
  },
  {
    name: 'narrow no-break space (\\u202F)',
    input: 'R\u202F2\u202F850\u202F000',
    defaultExpected: 'R 2 850 000',
    engineExpected: 'R 2 850 000',
  },
  {
    name: 'no-break space (\\u00A0)',
    input: 'Erf\u00A01029\u00A0Claremont',
    defaultExpected: 'Erf 1029 Claremont',
    engineExpected: 'Erf 1029 Claremont',
  },
  {
    name: 'checkmark (✓)',
    input: 'Compliance ✓ verified',
    defaultExpected: 'Compliance [x] verified',
    engineExpected: 'Compliance OK verified',
  },
  {
    name: 'heavy checkmark & ballot X (✔ ✗)',
    input: 'Zoning ✔ / Flood ✗',
    defaultExpected: 'Zoning [x] / Flood',
    engineExpected: 'Zoning OK / Flood X',
  },
  {
    name: 'emoji symbols',
    input: '🏗️ Parcel 📍 Verified ✅',
    defaultExpected: 'Parcel Verified',
    engineExpected: 'Parcel Verified',
  },
  {
    name: 'smart quotes and ellipsis',
    input: '“Prime” ‘Site’…',
    defaultExpected: '"Prime" \'Site\'...',
    engineExpected: '"Prime" \'Site\'...',
  },
  {
    name: 'bullet symbol (•)',
    input: 'Item A • Item B',
    defaultExpected: 'Item A * Item B',
    engineExpected: 'Item A * Item B',
  },
  {
    name: 'Afrikaans diacritics preserved',
    input: 'Groot-Drakenstein, Brëerivier, Môrester, Paarl-Oos, Koeëlbaai, Suid-Afrika',
    defaultExpected: 'Groot-Drakenstein, Brëerivier, Môrester, Paarl-Oos, Koeëlbaai, Suid-Afrika',
    engineExpected: 'Groot-Drakenstein, Brëerivier, Môrester, Paarl-Oos, Koeëlbaai, Suid-Afrika',
  },
  {
    name: 'section sign (§) preserved',
    input: 'NHRA §34 & MPBL §42',
    defaultExpected: 'NHRA §34 & MPBL §42',
    engineExpected: 'NHRA §34 & MPBL §42',
  },
  {
    name: 'square metre (m²) preserved',
    input: 'Extent: 1,240 m²',
    defaultExpected: 'Extent: 1,240 m²',
    engineExpected: 'Extent: 1,240 m²',
  },
];

describe('pdfTextLayout — sanitizePdfText (16 WinAnsi fuzz inputs & presets)', () => {
  it('sanitizes all 16 WinAnsi fuzz cases for both default and engine presets and encodes via Helvetica without throwing', async () => {
    assert.equal(WINANSI_FUZZ_CASES.length, 16);

    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595.28, 841.89]);

    for (const tc of WINANSI_FUZZ_CASES) {
      const defaultOut = sanitizePdfText(tc.input);
      assert.equal(
        defaultOut,
        tc.defaultExpected,
        `Default preset mismatch for "${tc.name}"`
      );

      const engineOut = sanitizePdfText(tc.input, ENGINE_SANITIZE_PRESET);
      assert.equal(
        engineOut,
        tc.engineExpected,
        `Engine preset mismatch for "${tc.name}"`
      );

      for (const output of [defaultOut, engineOut]) {
        assert.doesNotThrow(() => {
          const width = font.widthOfTextAtSize(output, 9);
          assert.ok(width >= 0);
          page.drawText(output, { x: 36, y: 700, size: 9, font, color: rgb(0, 0, 0) });
        }, `Helvetica must encode "${tc.name}" output "${output}"`);
      }
    }

    const bytes = await pdfDoc.save();
    assert.ok(bytes.byteLength > 500);
  });

  it('supports preserveNewlines, stripZeroWidthAndSurrogates, and empty input handling', () => {
    assert.equal(sanitizePdfText(''), '');
    assert.equal(
      sanitizePdfText('  Line 1\r\n\r\n  Line 2\t\tCol  \nLine 3  ', { preserveNewlines: true }),
      'Line 1\n\nLine 2 Col\nLine 3'
    );
    assert.equal(
      sanitizePdfText('Line 1\nLine 2'),
      'Line 1 Line 2'
    );
    assert.equal(
      sanitizePdfText('Zero\u200bWidth\u200dJoin\ufeffMark\ufe0fEnd', {
        stripZeroWidthAndSurrogates: true,
      }),
      'ZeroWidthJoinMarkEnd'
    );
    assert.equal(
      sanitizePdfText('Zero\u200bWidth'),
      'Zero Width'
    );
  });
});

describe('pdfTextLayout — truncateText', () => {
  it('truncates long text within maxWidth and honors minWidth and sanitizeOptions', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const truncated = truncateText(
      'CapeWise Urban Property Intelligence Advisory Platform',
      font,
      10,
      100
    );
    assert.ok(truncated.endsWith('...'));
    assert.ok(font.widthOfTextAtSize(truncated, 10) <= 100.01);

    // Default minWidth: 1 still returns '' when even ellipsis cannot fit
    assert.equal(truncateText('Long label', font, 10, 0), '');
    // Engine minWidth: 0 returns '' immediately for maxWidth <= 0 even on short text
    assert.equal(truncateText('A', font, 10, 0, { minWidth: 0 }), '');
    assert.equal(truncateText('A', font, 10, -10, { minWidth: 0 }), '');

    // sanitizeOptions forwarded cleanly
    assert.equal(
      truncateText('Check ✓ / Cross ✗', font, 10, 200, { sanitizeOptions: ENGINE_SANITIZE_PRESET }),
      'Check OK / Cross X'
    );
    assert.equal(truncateText('Check ✓', font, 10, 200), 'Check [x]');
  });
});

describe('pdfTextLayout — wrapTextLines & overlong-token splitting', () => {
  it('splits overlong unbroken tokens within maxWidth and handles default vs truncate-remainder overflow', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const longUrl =
      'https://capewise.io/verify/CW-12345678-SUPER-LONG-UNBROKEN-IDENTIFIER-TOKEN-FOR-WRAPPING';
    const wrapped = wrapTextLines(longUrl, font, 8, 120);
    assert.ok(wrapped.length >= 2, 'Overlong token must split across multiple lines');
    assert.equal(wrapped.join(''), longUrl, 'Token characters must be preserved without loss');
    for (const line of wrapped) {
      assert.ok(
        font.widthOfTextAtSize(line, 8) <= 120.01,
        `Line "${line}" exceeded 120 pt`
      );
    }

    const prose =
      'Development Management Scheme statutory feasibility assessment for consolidated residential erf in Claremont Cape Town';

    const appendEllipsisLines = wrapTextLines(prose, font, 9, 140, 2);
    assert.equal(appendEllipsisLines.length, 2);
    assert.ok(appendEllipsisLines[1].endsWith('...'));
    for (const line of appendEllipsisLines) {
      assert.ok(font.widthOfTextAtSize(line, 9) <= 140.01);
    }

    const truncateRemainderLines = wrapTextLines(prose, font, 9, 140, 2, {
      minWidth: 0,
      preserveNewlines: true,
      overflowStrategy: 'truncate-remainder',
      sanitizeOptions: ENGINE_SANITIZE_PRESET,
    });
    assert.equal(truncateRemainderLines.length, 2);
    assert.ok(truncateRemainderLines[1].endsWith('...'));
    for (const line of truncateRemainderLines) {
      assert.ok(font.widthOfTextAtSize(line, 9) <= 140.01);
    }
  });

  it('supports preserveNewlines, minWidth, and emptyFallback (including pdfLayoutPrimitives delegation)', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const multiParagraph = wrapTextLines(
      'Paragraph one ✓\n\nParagraph two ← ✗',
      font,
      9,
      200,
      undefined,
      {
        minWidth: 0,
        preserveNewlines: true,
        overflowStrategy: 'truncate-remainder',
        sanitizeOptions: ENGINE_SANITIZE_PRESET,
      }
    );
    assert.deepEqual(multiParagraph, ['Paragraph one OK', '', 'Paragraph two <- X']);

    // minWidth: 0 returns [] when maxWidth <= 0
    assert.deepEqual(
      wrapTextLines('Non-empty text', font, 9, 0, undefined, { minWidth: 0 }),
      []
    );

    // emptyFallback returns a fresh copy
    const fallback = [''];
    const emptyRes = wrapTextLines('   ', font, 9, 120, undefined, {
      minWidth: 24,
      emptyFallback: fallback,
    });
    assert.deepEqual(emptyRes, ['']);
    assert.notEqual(emptyRes, fallback);

    // wrapPdfTextByWidth delegates with minWidth: 24 and emptyFallback: ['']
    assert.deepEqual(wrapPdfTextByWidth('   ', font, 9, 10), ['']);
    const clampedLines = wrapPdfTextByWidth('ABCDEFGH', font, 8, 4);
    assert.ok(clampedLines.length >= 1);
    for (const line of clampedLines) {
      assert.ok(font.widthOfTextAtSize(line, 8) <= 24.01);
    }
  });

  it('keeps pdf-lib imports strictly type-only in pdfTextLayout.ts', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const layoutPath = path.resolve(here, '../pdfTextLayout.ts');
    const src = fs
      .readFileSync(layoutPath, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"]pdf-lib['"]/m,
      'pdfTextLayout.ts must only use type-only imports from pdf-lib'
    );
  });
});
