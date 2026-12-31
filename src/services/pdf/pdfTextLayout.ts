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
 *   Pure shared utility module imported by pdfDocumentEngine.ts,
 *   pdfLayoutPrimitives.ts, cartographicPrintService.ts,
 *   proformaExportService.ts, and pdfGenerator.ts. Uses type-only pdf-lib
 *   imports so client lazy-chunk boundaries (qa:lazy-chunks) remain intact.
 *
 * KEY ELEMENTS:
 *   - SanitizePdfTextOptions, TruncateTextOptions, WrapTextLinesOptions, WrapOverflowStrategy
 *   - sanitizePdfText
 *   - truncateText
 *   - wrapTextLines
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only: PDFFont)
 *
 * DATA FLOW:
 *   Input:
 *     Raw dynamic string, embedded PDFFont handle, fontSize, maxWidth (pt),
 *     and optional caller-specific layout/sanitization options.
 *   Output:
 *     WinAnsi-safe sanitized string or array of wrapped lines bounded by maxWidth.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted from cartographicPrintService.ts and extended with
 *     planning symbol mappings (arrows, minus signs, narrow no-break spaces,
 *     checkmarks, emoji stripping) and overlong-token splitting.
 *   - 2026-12-28: Parameterized sanitizePdfText, truncateText, and wrapTextLines
 *     so all five PDF modules delegate to this single implementation.
 *   - 2026-12-30: Added 1e-6 pt IEEE-754 floating-point epsilon tolerance in
 *     truncateText so sub-ULP rounding deltas do not trigger ellipsis truncation.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib imports strictly `import type` so vendor-pdf never leaks
 *     into eager client bundles.
 *   - Preserve valid WinAnsi Latin-1 characters (\u00a1-\u00ff excluding soft
 *     hyphen \u00ad) so Afrikaans diacritics, section sign, and m² stay intact.
 * ============================================================
 */

import type { PDFFont } from 'pdf-lib';

export interface SanitizePdfTextOptions {
  /** Preserve explicit `\n` line breaks (normalizing `\r\n` and `\r` to `\n`). Default: `false`. */
  preserveNewlines?: boolean;
  /** Replacement string for checkmarks (`✓`, `✔`). Default: `'[x]'`. */
  checkmarkReplacement?: string;
  /** Replacement string for bullet symbols (`•`). Default: `'*'`. */
  bulletReplacement?: string;
  /** Replace superscript two (`²` / `\u00b2`) with `'2'`. Default: `false`. */
  replaceSuperscriptTwo?: boolean;
  /** Strip characters outside printable ASCII (`0x20-0x7E`), removing Latin-1 diacritics too. Default: `false`. */
  asciiOnly?: boolean;
  /** Replace unsupported non-WinAnsi (or non-ASCII) characters with `' '` (`true`) or `''` (`false`). Default: `true`. */
  stripNonWinAnsiWithSpace?: boolean;
  /** Collapse consecutive whitespace runs into a single space. Default: `true`. */
  collapseWhitespace?: boolean;
  /** Trim leading and trailing whitespace. Default: `true`. */
  trim?: boolean;
}

export interface TruncateTextOptions {
  /** Minimum clamped width in points. When `<= 0`, `maxWidth <= 0` returns `''`. Default: `1`. */
  minWidth?: number;
  /** Options forwarded to `sanitizePdfText`. */
  sanitizeOptions?: SanitizePdfTextOptions;
}

export type WrapOverflowStrategy = 'truncate-last' | 'reattach-remainder';

export interface WrapTextLinesOptions {
  /** Minimum clamped width in points. When `<= 0`, `maxWidth <= 0` returns `emptyFallback`. Default: `1`. */
  minWidth?: number;
  /** Preserve explicit `\n` paragraph breaks (including blank lines). Default: `false`. */
  preserveNewlines?: boolean;
  /** Value returned when sanitized input is empty (or `maxWidth <= 0` with `minWidth <= 0`). Default: `[]`. */
  emptyFallback?: ReadonlyArray<string>;
  /** Split single tokens wider than `maxWidth` into character chunks. Default: `true`. */
  splitOverlongTokens?: boolean;
  /** How `maxLines` overflow is truncated on the final line. Default: `'truncate-last'`. */
  overflowStrategy?: WrapOverflowStrategy;
  /** Options forwarded to `sanitizePdfText`. */
  sanitizeOptions?: SanitizePdfTextOptions;
}

/**
 * Sanitizes text for pdf-lib StandardFonts (WinAnsi encoding) so Unicode
 * punctuation, planning symbols, non-breaking spaces, or emoji never throw
 * during `page.drawText`, while preserving valid WinAnsi characters such as
 * Afrikaans diacritics, `§`, and `m²` by default.
 */
export function sanitizePdfText(
  value: string,
  options?: SanitizePdfTextOptions
): string {
  const raw = String(value ?? '');
  if (!raw) return '';

  const preserveNewlines = options?.preserveNewlines ?? false;
  const checkmarkReplacement = options?.checkmarkReplacement ?? '[x]';
  const bulletReplacement = options?.bulletReplacement ?? '*';
  const replaceSuperscriptTwo = options?.replaceSuperscriptTwo ?? false;
  const asciiOnly = options?.asciiOnly ?? false;
  const stripNonWinAnsiWithSpace = options?.stripNonWinAnsiWithSpace ?? true;
  const collapseWhitespace = options?.collapseWhitespace ?? true;
  const trim = options?.trim ?? true;

  const nonWinAnsiReplacement = stripNonWinAnsiWithSpace ? ' ' : '';
  const unsupportedPattern = asciiOnly ? /[^\x20-\x7e]/g : /[^\x20-\x7e\u00a1-\u00ff]/g;

  let normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, bulletReplacement)
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2713\u2714]/g, checkmarkReplacement)
    .replace(/[\u2717\u2718]/g, 'X')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u202f\u2007]/g, ' ');

  if (replaceSuperscriptTwo) {
    normalized = normalized.replace(/\u00b2/g, '2');
  }

  normalized = normalized
    .replace(/(?:\u00ad|\u200b|\u200c|\u200d|\ufeff|\ufe0e|\ufe0f)/g, '')
    // Strip surrogate pairs (emoji and astral-plane symbols)
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, nonWinAnsiReplacement);

  if (preserveNewlines) {
    const joined = normalized
      .split('\n')
      .map((line) => {
        let cleaned = line.replace(unsupportedPattern, nonWinAnsiReplacement);
        if (collapseWhitespace) {
          cleaned = cleaned.replace(/[ \t]+/g, ' ');
        }
        return trim ? cleaned.trim() : cleaned;
      })
      .join('\n');
    return trim ? joined.trim() : joined;
  }

  let cleaned = normalized.replace(unsupportedPattern, nonWinAnsiReplacement);
  if (collapseWhitespace) {
    cleaned = cleaned.replace(/\s+/g, ' ');
  }
  return trim ? cleaned.trim() : cleaned;
}

const TEXT_WIDTH_EPSILON_PT = 1e-6;

/**
 * Truncates text with `...` so its rendered width in `font` at `fontSize`
 * never exceeds `maxWidth` points (within 1e-6 pt IEEE-754 tolerance).
 */
export function truncateText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  options?: TruncateTextOptions
): string {
  const clean = sanitizePdfText(text, options?.sanitizeOptions);
  const minWidth = options?.minWidth ?? 1;
  if (!clean) return '';
  if (minWidth <= 0 && maxWidth <= 0) return '';
  const safeMaxWidth = minWidth <= 0 ? maxWidth : Math.max(minWidth, maxWidth);
  const effectiveLimit = safeMaxWidth + TEXT_WIDTH_EPSILON_PT;
  if (font.widthOfTextAtSize(clean, fontSize) <= effectiveLimit) {
    return clean;
  }
  const ellipsis = '...';
  if (font.widthOfTextAtSize(ellipsis, fontSize) > effectiveLimit) {
    return '';
  }
  let end = clean.length;
  while (end > 0) {
    const candidate = `${clean.slice(0, end).trimEnd()}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= effectiveLimit) {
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
  maxLines?: number,
  options?: WrapTextLinesOptions
): string[] {
  const minWidth = options?.minWidth ?? 1;
  const preserveNewlines = options?.preserveNewlines ?? false;
  const emptyFallback = options?.emptyFallback ?? [];
  const splitOverlongTokens = options?.splitOverlongTokens ?? true;
  const overflowStrategy = options?.overflowStrategy ?? 'truncate-last';

  const sanitizeOptions: SanitizePdfTextOptions | undefined =
    options?.sanitizeOptions || preserveNewlines
      ? {
          ...options?.sanitizeOptions,
          ...(preserveNewlines ? { preserveNewlines: true } : {}),
        }
      : undefined;

  const clean = sanitizePdfText(text, sanitizeOptions);
  if (!clean.trim()) return [...emptyFallback];
  if (minWidth <= 0 && maxWidth <= 0) return [...emptyFallback];

  const safeMaxWidth = minWidth <= 0 ? maxWidth : Math.max(minWidth, maxWidth);
  const lineLimit = maxLines !== undefined ? Math.max(1, Math.floor(maxLines)) : undefined;
  const truncateOptions: TruncateTextOptions = {
    minWidth,
    ...(sanitizeOptions ? { sanitizeOptions } : {}),
  };

  const paragraphs = preserveNewlines ? clean.split('\n') : [clean];
  const lines: string[] = [];
  let truncatedByLimit = false;

  for (let p = 0; p < paragraphs.length; p += 1) {
    const para = paragraphs[p];
    if (!para.trim()) {
      if (preserveNewlines) {
        lines.push('');
        if (lineLimit !== undefined && lines.length >= lineLimit) {
          if (p < paragraphs.length - 1) {
            truncatedByLimit = true;
          }
          break;
        }
      }
      continue;
    }

    const rawWords = para.trim().split(/\s+/);
    const words: string[] = [];
    for (const word of rawWords) {
      if (!splitOverlongTokens || font.widthOfTextAtSize(word, fontSize) <= safeMaxWidth) {
        words.push(word);
      } else {
        words.push(...splitOverlongToken(word, font, fontSize, safeMaxWidth));
      }
    }

    let current = '';
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (
            overflowStrategy === 'reattach-remainder' &&
            lineLimit !== undefined &&
            lines.length >= lineLimit
          ) {
            const remainder = [lines.pop()!, word, ...words.slice(i + 1)].join(' ');
            lines.push(truncateText(remainder, font, fontSize, safeMaxWidth, truncateOptions));
            return lines;
          }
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
      if (lineLimit !== undefined && lines.length >= lineLimit) {
        if (p < paragraphs.length - 1) {
          truncatedByLimit = true;
        }
        break;
      }
    } else if (current && lineLimit !== undefined && lines.length >= lineLimit) {
      truncatedByLimit = true;
      break;
    }
  }

  if (overflowStrategy === 'reattach-remainder') {
    if (lineLimit !== undefined && lines.length > lineLimit) {
      const kept = lines.slice(0, lineLimit);
      kept[lineLimit - 1] = truncateText(
        kept[lineLimit - 1],
        font,
        fontSize,
        safeMaxWidth,
        truncateOptions
      );
      return kept;
    }
    return lines.length > 0 ? lines : [...emptyFallback];
  }

  if (lineLimit !== undefined && lines.length === lineLimit) {
    const lastIndex = lines.length - 1;
    const last = lines[lastIndex];
    if (truncatedByLimit) {
      const withEllipsis = `${last}...`;
      lines[lastIndex] =
        font.widthOfTextAtSize(withEllipsis, fontSize) <= safeMaxWidth
          ? withEllipsis
          : truncateText(last, font, fontSize, safeMaxWidth, truncateOptions);
    } else if (font.widthOfTextAtSize(last, fontSize) > safeMaxWidth) {
      lines[lastIndex] = truncateText(last, font, fontSize, safeMaxWidth, truncateOptions);
    }
  }

  return lines.length > 0 ? lines : [...emptyFallback];
}
