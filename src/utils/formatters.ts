/**
 * ============================================================
 * FILE: src/utils/formatters.ts
 * PURPOSE:
 *   Centralized formatting utilities for CapeWise, enforcing
 *   standard South African currency (ZAR) and extent formatting.
 *
 * RESPONSIBILITIES:
 *   - formatZar: Format numbers or nullish values as standard South African ZAR currency (R X,XXX,XXX) using cached Intl.NumberFormat instances
 *   - formatZarCompact: Format large ZAR currency values concisely (R 1.2M, R 850k)
 *   - formatNumberZa: Format numbers using a cached en-ZA decimal Intl.NumberFormat instance
 *   - formatExtent: Format land/building area extents (m² and ha)
 * ============================================================
 */

export interface FormatZarOptions {
  /** Minimum fraction digits (default: 0) */
  minimumFractionDigits?: number;
  /** Maximum fraction digits (default: 0) */
  maximumFractionDigits?: number;
  /** Fallback string for null/undefined/NaN (default: '—') */
  fallback?: string;
}

const MAX_FRACTION_DIGITS = 20;

const DEFAULT_ZAR_FORMATTER = new Intl.NumberFormat('en-ZA', {
  style: 'currency',
  currency: 'ZAR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const ZAR_FORMATTER_CACHE = new Map<string, Intl.NumberFormat>([
  ['0:0', DEFAULT_ZAR_FORMATTER],
]);

const EN_ZA_DECIMAL_FORMATTER = new Intl.NumberFormat('en-ZA');

function isCacheableFractionDigits(min: number, max: number): boolean {
  return (
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min >= 0 &&
    min <= MAX_FRACTION_DIGITS &&
    max >= 0 &&
    max <= MAX_FRACTION_DIGITS &&
    min <= max
  );
}

function getZarFormatter(
  minimumFractionDigits: number,
  maximumFractionDigits: number
): Intl.NumberFormat {
  if (minimumFractionDigits === 0 && maximumFractionDigits === 0) {
    return DEFAULT_ZAR_FORMATTER;
  }

  if (!isCacheableFractionDigits(minimumFractionDigits, maximumFractionDigits)) {
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      minimumFractionDigits,
      maximumFractionDigits,
    });
  }

  const cacheKey = `${minimumFractionDigits}:${maximumFractionDigits}`;
  let formatter = ZAR_FORMATTER_CACHE.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      minimumFractionDigits,
      maximumFractionDigits,
    });
    ZAR_FORMATTER_CACHE.set(cacheKey, formatter);
  }
  return formatter;
}

/**
 * Formats a numeric value into standard South African Rand currency string.
 * Uses 'en-ZA' locale with ZAR currency formatting.
 * Example: 1234567 -> "R 1 234 567" or "R 1,234,567" depending on environment NBSP,
 * normalized to standard readable South African currency presentation.
 *
 * @param val Number, null, or undefined to format
 * @param options Custom formatting options
 */
export function formatZar(
  val: number | null | undefined,
  options: FormatZarOptions = {}
): string {
  const {
    minimumFractionDigits = 0,
    maximumFractionDigits = 0,
    fallback = '—',
  } = options;

  if (val === null || val === undefined || Number.isNaN(val)) {
    return fallback;
  }

  return getZarFormatter(minimumFractionDigits, maximumFractionDigits).format(val);
}

/**
 * Alias for formatZar to satisfy formatCurrency callers across the codebase.
 */
export const formatCurrency = formatZar;

/**
 * Formats a numeric value using the cached 'en-ZA' decimal formatter without currency symbols.
 *
 * @param val Number, null, or undefined to format
 * @param fallback String to return if value is nullish or NaN
 */
export function formatNumberZa(
  val: number | null | undefined,
  fallback: string = '—'
): string {
  if (val === null || val === undefined || Number.isNaN(val)) {
    return fallback;
  }

  return EN_ZA_DECIMAL_FORMATTER.format(val);
}

/**
 * Formats a numeric ZAR value into compact representation (e.g., R 1.2M, R 850k).
 * Useful for chart axes, dense HUDs, and badges.
 *
 * @param val Number to format
 * @param fallback String to return if value is invalid
 */
export function formatZarCompact(
  val: number | null | undefined,
  fallback: string = '—'
): string {
  if (val === null || val === undefined || Number.isNaN(val)) {
    return fallback;
  }

  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';

  if (abs >= 1_000_000) {
    return `${sign}R ${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `${sign}R ${(abs / 1_000).toFixed(0)}k`;
  }

  return formatZar(val);
}

/**
 * Formats square meter land extents, automatically converting >= 10,000 m² into hectares (ha).
 *
 * @param sqm Area in square meters
 * @param fallback String to return if sqm is nullish
 */
export function formatExtent(
  sqm: number | null | undefined,
  fallback: string = '—'
): string {
  if (sqm === null || sqm === undefined || Number.isNaN(sqm)) {
    return fallback;
  }

  const rounded = Math.round(sqm);
  const formattedSqm = EN_ZA_DECIMAL_FORMATTER.format(rounded);

  if (rounded >= 10_000) {
    const ha = (rounded / 10_000).toFixed(2);
    return `${ha} ha (${formattedSqm} m²)`;
  }

  return `${formattedSqm} m²`;
}

export {
  formatRoleLabel,
  formatWorkspaceLabel,
  formatExportToastSummary,
  AUTH_COPY,
  EXPORT_FORMAT_COPY,
  type WorkspaceLabelInput,
  type ExportToastFormat,
} from './displayCopy';

