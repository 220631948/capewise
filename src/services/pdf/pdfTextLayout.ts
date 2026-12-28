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
 *   pdfLayoutPrimitives.ts, and cartographicPrintService.ts. Uses type-only
 *   pdf-lib imports so client lazy-chunk boundaries (qa:lazy-chunks) remain
 *   intact.
 *
 * KEY ELEMENTS:
 *   - SanitizePdfTextOptions, sanitizePdfText
 *   - TruncateTextOptions, truncateText
 *   - WrapOverflowStrategy, WrapTextLinesOptions, wrapTextLines
 *
 * DEPENDENCIES:
 *   - pdf-lib (type-only: PDFFont)
 *
 * DATA FLOW:
 *   Input:
 *     Raw dynamic string, embedded PDFFont handle, fontSize, maxWidth (pt),
 *     and optional sanitization/wrapping options.
 *   Output:
 *     WinAnsi-safe sanitized string or array of wrapped lines bounded by maxWidth.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted from cartographicPrintService.ts and extended with
 *     planning symbol mappings (arrows, minus signs, narrow no-break spaces,
 *     checkmarks, emoji stripping) and overlong-token splitting.
 *   - 2026-12-28: Extended sanitizePdfText, truncateText, and wrapTextLines
 *     with options so pdfDocumentEngine.ts and pdfLayoutPrimitives.ts delegate
 *     to this single canonical implementation inside src/services/pdf/.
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
  /** Preserve explicit `\n` line breaks (normalizing `\r\n`/`\r` to `\n`). Defaults to `false`. */
  preserveNewlines?: boolean;
  /** Replacement string for checkmarks (`✓`, `✔`). Defaults to `'[x]'`. */
  checkmarkReplacement?: string;
  /** Strip zero-width/variation-selector code points and surrogate pairs before WinAnsi filtering. Defaults to `false`. */
  stripZeroWidthAndSurrogates?: boolean;
  /** Map left arrow (`←` → `<-`) and ballot crosses (`✗`, `✘` → `X`). Defaults to `false`. */
  mapLeftArrowAndBallotX?: boolean;
}

export interface TruncateTextOptions {
  /** Minimum clamped width in points. Defaults to `1`; pass `0` to return `''` when `maxWidth <= 0`. */
  minWidth?: number;
  /** Options forwarded to `sanitizePdfText`. */
  sanitizeOptions?: SanitizePdfTextOptions;
}

export type WrapOverflowStrategy = 'append-ellipsis' | 'truncate-remainder';

export interface WrapTextLinesOptions {
  /** Minimum clamped width in points. Defaults to `1`; pass `0` to return `emptyFallback` when `maxWidth <= 0`. */
  minWidth?: number;
  /** Preserve explicit newline paragraph breaks (including blank lines). Defaults to `false`. */
  preserveNewlines?: boolean;
  /** Returned (as a fresh copy) when input is empty or `maxWidth <= 0` with `minWidth <= 0`. Defaults to `[]`. */
  emptyFallback?: readonly string[];
  /** How `maxLines` overflow is truncated: `'append-ellipsis'` (default) or `'truncate-remainder'`. */
  overflowStrategy?: WrapOverflowStrategy;
  /** Options forwarded to `sanitizePdfText`. */
  sanitizeOptions?: SanitizePdfTextOptions;
}

/**
 * Sanitizes text for pdf-lib StandardFonts (WinAnsi encoding) so Unicode
 * punctuation, planning symbols, non-breaking spaces, or emoji never throw
 * during `page.drawText`, while preserving valid WinAnsi characters such as
 * Afrikaans diacritics, `§`, and `m²`.
 */
export function sanitizePdfText(value: string, options?: SanitizePdfTextOptions): string {
  const raw = String(value ?? '');
  if (!raw) return '';

  const checkmarkReplacement = options?.checkmarkReplacement ?? '[x]';

  let normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2192/g, '->');

  if (options?.mapLeftArrowAndBallotX) {
    normalized = normalized
      .replace(/\u2190/g, '<-')
      .replace(/[\u2717\u2718]/g, 'X');
  }

  normalized = normalized
    .replace(/[\u2713\u2714]/g, checkmarkReplacement)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u202f]/g, ' ');

  if (options?.stripZeroWidthAndSurrogates) {
    normalized = normalized
      .replace(/(?:\u00ad|\u200b|\u200c|\u200d|\ufeff|\ufe0e|\ufe0f)/g, '')
      // Strip surrogate pairs (emoji and astral-plane symbols)
      .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ' ');
  } else {
    normalized = normalized.replace(/\u00ad/g, '');
  }

  if (options?.preserveNewlines) {
    return normalized
      .split('\n')
      .map((line) =>
        line
          .replace(/[^\x20-\x7e\u00a1-\u00ff]/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .trim()
      )
      .join('\n')
      .trim();
  }

  return normalized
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
  maxWidth: number,
  options?: TruncateTextOptions
): string {
  const clean = sanitizePdfText(text, options?.sanitizeOptions);
  if (!clean) return '';

  const minWidth = options?.minWidth ?? 1;
  if (minWidth <= 0 && maxWidth <= 0) {
    return '';
  }

  const safeMaxWidth = Math.max(minWidth, maxWidth);
  if (font.widthOfTextAtSize(clean, fontSize) <= safeMaxWidth) {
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
 * the final line is truncated with an ellipsis according to `overflowStrategy`.
 */
export function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  maxLines?: number,
  options?: WrapTextLinesOptions
): string[] {
  const emptyFallback = options?.emptyFallback ? [...options.emptyFallback] : [];
  const minWidth = options?.minWidth ?? 1;
  const preserveNewlines =
    options?.preserveNewlines ?? options?.sanitizeOptions?.preserveNewlines ?? false;
  const overflowStrategy: WrapOverflowStrategy = options?.overflowStrategy ?? 'append-ellipsis';

  const sanitizeOptions: SanitizePdfTextOptions | undefined = preserveNewlines
    ? { ...options?.sanitizeOptions, preserveNewlines: true }
    : options?.sanitizeOptions;

  const clean = sanitizePdfText(text, sanitizeOptions);
  if (!clean || (minWidth <= 0 && maxWidth <= 0)) {
    return emptyFallback;
  }

  const safeMaxWidth = Math.max(minWidth, maxWidth);
  const lineLimit = maxLines !== undefined ? Math.max(1, Math.floor(maxLines)) : undefined;
  const truncateOpts: TruncateTextOptions = options?.sanitizeOptions
    ? { minWidth, sanitizeOptions: options.sanitizeOptions }
    : { minWidth };

  const paragraphs = preserveNewlines ? clean.split('\n') : [clean];
  const lines: string[] = [];
  let truncatedByLimit = false;

  for (let p = 0; p < paragraphs.length; p += 1) {
    const para = paragraphs[p];
    if (!para) {
      lines.push('');
      if (lineLimit !== undefined && lines.length >= lineLimit) {
        if (p < paragraphs.length - 1) {
          truncatedByLimit = true;
        }
        break;
      }
      continue;
    }

    const rawWords = para.split(' ');
    const words: string[] = [];
    for (const word of rawWords) {
      if (font.widthOfTextAtSize(word, fontSize) <= safeMaxWidth) {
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
          if (lineLimit !== undefined && lines.length >= lineLimit) {
            if (overflowStrategy === 'truncate-remainder') {
              const remainder = [lines.pop()!, word, ...words.slice(i + 1)].join(' ');
              lines.push(truncateText(remainder, font, fontSize, safeMaxWidth, truncateOpts));
              return lines;
            }
            truncatedByLimit = true;
            current = '';
            break;
          }
        }
        current = word;
      }
    }

    if (current) {
      if (lineLimit === undefined || lines.length < lineLimit) {
        lines.push(current);
      } else {
        truncatedByLimit = true;
      }
    }

    if (lineLimit !== undefined && lines.length >= lineLimit) {
      if (p < paragraphs.length - 1) {
        truncatedByLimit = true;
      }
      break;
    }
  }

  if (lines.length === 0) {
    return emptyFallback;
  }

  if (overflowStrategy === 'truncate-remainder') {
    if (lineLimit !== undefined && lines.length > lineLimit) {
      const kept = lines.slice(0, lineLimit);
      kept[lineLimit - 1] = truncateText(
        kept[lineLimit - 1],
        font,
        fontSize,
        safeMaxWidth,
        truncateOpts
      );
      return kept;
    }
    return lines;
  }

  if (lineLimit !== undefined && lines.length === lineLimit) {
    const lastIndex = lines.length - 1;
    const last = lines[lastIndex];
    if (truncatedByLimit) {
      const withEllipsis = `${last}...`;
      lines[lastIndex] =
        font.widthOfTextAtSize(withEllipsis, fontSize) <= safeMaxWidth
          ? withEllipsis
          : truncateText(last, font, fontSize, safeMaxWidth, truncateOpts);
    } else if (font.widthOfTextAtSize(last, fontSize) > safeMaxWidth) {
      lines[lastIndex] = truncateText(last, font, fontSize, safeMaxWidth, truncateOpts);
    }
  }

  return lines;
}
