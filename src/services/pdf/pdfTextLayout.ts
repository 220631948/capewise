/**
 * ============================================================
 * FILE: src/services/pdf/pdfTextLayout.ts
 * PURPOSE:
 *   Shared pure PDF text sanitization, font-metric wrapping, and truncation
 *   utilities for pdf-lib StandardFonts (WinAnsi encoding). Prevents unhandled
 *   WinAnsi encoding errors and deterministic box/margin overflows across
 *   dossier and cartographic PDF generators.
 *
 * RESPONSIBILITIES:
 *   - Normalize common Unicode planning symbols, punctuation, and non-breaking
 *     spaces to clean WinAnsi-safe equivalents while preserving Afrikaans
 *     diacritics, section signs, and square-metre notation
 *   - Strip unsupported emoji and non-WinAnsi characters cleanly
 *   - Measure and wrap text lines against pdf-lib PDFFont metrics without
 *     exceeding maxWidth (including overlong single tokens)
 *   - Truncate single-line text with an ellipsis to fit maxWidth
 *
 * ARCHITECTURE ROLE:
 *   Pure shared utility module imported by dossierPdfService.ts and
 *   cartographicPrintService.ts. Uses type-only pdf-lib imports so client
 *   lazy-chunk boundaries (qa:lazy-chunks) remain intact.
 *
 * KEY ELEMENTS:
 *   - sanitizePdfText
 *   - truncateText
 *   - wrapTextLines
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only: PDFFont)
 *
 * DATA FLOW:
 *   Input:
 *     Raw dynamic string, embedded PDFFont handle, fontSize, and maxWidth (pt).
 *   Output:
 *     WinAnsi-safe sanitized string or array of wrapped lines bounded by maxWidth.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted from cartographicPrintService.ts and extended with
 *     planning symbol mappings (arrows, minus signs, narrow no-break spaces,
 *     checkmarks, emoji stripping) and overlong-token splitting.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib imports strictly `import type` so vendor-pdf never leaks
 *     into eager client bundles.
 *   - Preserve valid WinAnsi Latin-1 characters (\u00a1-\u00ff excluding soft
 *     hyphen \u00ad) so Afrikaans diacritics, section sign, and m² stay intact.
 * ============================================================
 */

import type { PDFFont } from 'pdf-lib';

/**
 * Sanitizes text for pdf-lib StandardFonts (WinAnsi encoding) so Unicode
 * punctuation, planning symbols, non-breaking spaces, or emoji never throw
 * during `page.drawText`, while preserving valid WinAnsi characters such as
 * Afrikaans diacritics, `§`, and `m²`.
 */
export function sanitizePdfText(value: string): string {
  return String(value ?? '')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2192/g, '->')
    .replace(/[\u2713\u2714]/g, '[x]')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\u00ad/g, '')
    .replace(/[^\x20-\x7e\u00a1-\u00ff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Truncates text with `...` so its rendered width in `font` at `fontSize`
 * never exceeds `maxWidth` points.
 */
export function truncateText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string {
  const clean = sanitizePdfText(text);
  const safeMaxWidth = Math.max(1, maxWidth);
  if (!clean || font.widthOfTextAtSize(clean, fontSize) <= safeMaxWidth) {
    return clean;
  }
  const ellipsis = '...';
  if (font.widthOfTextAtSize(ellipsis, fontSize) > safeMaxWidth) {
    return '';
  }
  let end = clean.length;
  while (end > 0) {
    const candidate = `${clean.slice(0, end).trimEnd()}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxWidth) {
      return candidate;
    }
    end -= 1;
  }
  return ellipsis;
}

function splitOverlongToken(
  token: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  if (font.widthOfTextAtSize(token, fontSize) <= maxWidth) {
    return [token];
  }
  const parts: string[] = [];
  let start = 0;
  while (start < token.length) {
    let end = token.length;
    while (end > start + 1 && font.widthOfTextAtSize(token.slice(start, end), fontSize) > maxWidth) {
      end -= 1;
    }
    parts.push(token.slice(start, end));
    start = end;
  }
  return parts;
}

/**
 * Wraps sanitized text into lines that each fit within `maxWidth` points using
 * `font.widthOfTextAtSize`. When `maxLines` is specified and content overflows,
 * the final line is truncated with an ellipsis to stay within `maxWidth`.
 */
export function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  maxLines?: number
): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const safeMaxWidth = Math.max(1, maxWidth);
  const lineLimit = maxLines !== undefined ? Math.max(1, Math.floor(maxLines)) : undefined;

  const rawWords = clean.split(' ');
  const words: string[] = [];
  for (const word of rawWords) {
    if (font.widthOfTextAtSize(word, fontSize) <= safeMaxWidth) {
      words.push(word);
    } else {
      words.push(...splitOverlongToken(word, font, fontSize, safeMaxWidth));
    }
  }

  const lines: string[] = [];
  let current = '';
  let truncatedByLimit = false;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      if (lineLimit !== undefined && lines.length >= lineLimit) {
        truncatedByLimit = true;
        current = '';
        break;
      }
      current = word;
    }
  }

  if (current && (lineLimit === undefined || lines.length < lineLimit)) {
    lines.push(current);
  } else if (current && lineLimit !== undefined && lines.length >= lineLimit) {
    truncatedByLimit = true;
  }

  if (lineLimit !== undefined && lines.length === lineLimit) {
    const lastIndex = lines.length - 1;
    const last = lines[lastIndex];
    if (truncatedByLimit) {
      const withEllipsis = `${last}...`;
      lines[lastIndex] =
        font.widthOfTextAtSize(withEllipsis, fontSize) <= safeMaxWidth
          ? withEllipsis
          : truncateText(last, font, fontSize, safeMaxWidth);
    } else if (font.widthOfTextAtSize(last, fontSize) > safeMaxWidth) {
      lines[lastIndex] = truncateText(last, font, fontSize, safeMaxWidth);
    }
  }

  return lines;
}
