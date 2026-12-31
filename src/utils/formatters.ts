/**
 * ============================================================
 * FILE: src/utils/formatters.ts
 * PURPOSE:
 *   Centralized formatting utilities for CapeWise, enforcing
 *   standard South African currency (ZAR) and extent formatting.
 *
 * RESPONSIBILITIES:
 *   - formatZar: Format numbers or nullish values as standard South African ZAR currency (R X,XXX,XXX) using cached Intl.NumberFormat instances
 *   - formatSignedZar: Format signed whole-Rand deltas (+R N, -R N, R 0) using cached en-ZA integer formatting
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
  /** Fallback string for null/undefined/non-finite values (default: '—') */
  fallback?: string;
  /**
   * Optional explicit space between 'R' and the formatted number.
   * When omitted, delegates to Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).
   * When true, prefixes with 'R ' (ASCII space) + en-ZA decimal formatting.
   * When false, prefixes with 'R' (no space) + en-ZA decimal formatting.
   */
  spaceAfterSymbol?: boolean;
  /**
   * When true, whole numbers omit fraction digits (minimumFractionDigits = 0) while
   * fractional numbers use minimumFractionDigits (defaulting to maximumFractionDigits or 2).
   */
  omitWholeDecimals?: boolean;
}

export interface FormatSignedZarOptions {
  /** Fallback string for null/undefined/non-finite values (default: '—') */
  fallback?: string;
}

export interface FormatZarCompactOptions {
  /** Fallback string for null/undefined/non-finite values (default: '—') */
  fallback?: string;
  /** Decimal places for million-scale values (default: 1) */
  millionDecimals?: number;
  /** Strip trailing '.0' / trailing zeros after decimal on million-scale values (default: true) */
  trimTrailingZeros?: boolean;
  /** Unit suffix for millions: 'M' or 'm' (default: 'M') */
  millionSuffix?: 'M' | 'm';
  /** Unit suffix for thousands: 'k' or 'K' (default: 'k') */
  thousandSuffix?: 'k' | 'K';
  /** Whether to compact values between 1,000 and 999,999 with thousandSuffix (default: true) */
  compactThousands?: boolean;
  /** Include a space between 'R' and the numeric value (default: true) */
  spaceAfterSymbol?: boolean;
  /**
   * Formatting mode for values below the compact threshold:
   * - 'intl': delegates to formatZar(val, { spaceAfterSymbol }) (default)
   * - 'plain': `${sign}R${space}${abs}`
   * - 'locale': `${sign}R${space}${abs.toLocaleString()}`
   */
  smallValueFormat?: 'intl' | 'plain' | 'locale';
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

const DEFAULT_EN_ZA_INTEGER_DECIMAL_FORMATTER = new Intl.NumberFormat('en-ZA', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const EN_ZA_DECIMAL_FORMATTER_CACHE = new Map<string, Intl.NumberFormat>([
  ['0:0', DEFAULT_EN_ZA_INTEGER_DECIMAL_FORMATTER],
]);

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

function getEnZaDecimalFormatter(
  minimumFractionDigits: number,
  maximumFractionDigits: number
): Intl.NumberFormat {
  if (minimumFractionDigits === 0 && maximumFractionDigits === 0) {
    return DEFAULT_EN_ZA_INTEGER_DECIMAL_FORMATTER;
  }

  if (!isCacheableFractionDigits(minimumFractionDigits, maximumFractionDigits)) {
    return new Intl.NumberFormat('en-ZA', {
      minimumFractionDigits,
      maximumFractionDigits,
    });
  }

  const cacheKey = `${minimumFractionDigits}:${maximumFractionDigits}`;
  let formatter = EN_ZA_DECIMAL_FORMATTER_CACHE.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-ZA', {
      minimumFractionDigits,
      maximumFractionDigits,
    });
    EN_ZA_DECIMAL_FORMATTER_CACHE.set(cacheKey, formatter);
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
    minimumFractionDigits,
    maximumFractionDigits,
    fallback = '—',
    spaceAfterSymbol,
    omitWholeDecimals = false,
  } = options;

  if (val === null || val === undefined || !Number.isFinite(val)) {
    return fallback;
  }

  const maxDigits = maximumFractionDigits ?? (omitWholeDecimals ? 2 : 0);
  const minDigits = omitWholeDecimals
    ? (val % 1 === 0 ? 0 : (minimumFractionDigits ?? maxDigits))
    : (minimumFractionDigits ?? 0);

  if (spaceAfterSymbol !== undefined) {
    const abs = Math.abs(val);
    const formattedAbs = getEnZaDecimalFormatter(minDigits, maxDigits).format(abs);
    const sign = val < 0 && formattedAbs !== '0' ? '-' : '';
    const space = spaceAfterSymbol ? ' ' : '';
    return `${sign}R${space}${formattedAbs}`;
  }

  return getZarFormatter(minDigits, maxDigits).format(val);
}

/**
 * Alias for formatZar to satisfy formatCurrency callers across the codebase.
 */
export const formatCurrency = formatZar;

/**
 * Formats a signed whole-Rand delta using the cached 'en-ZA' integer formatter.
 * Returns '+R N' for positive rounded values, '-R N' for negative rounded values,
 * 'R 0' for zero, and the configured fallback for nullish or non-finite inputs.
 *
 * @param delta Numeric delta, null, or undefined
 * @param fallbackOrOptions Fallback string or options object (default fallback: '—')
 */
export function formatSignedZar(
  delta: number | null | undefined,
  fallbackOrOptions: string | FormatSignedZarOptions = '—'
): string {
  const fallback =
    typeof fallbackOrOptions === 'string'
      ? fallbackOrOptions
      : (fallbackOrOptions.fallback ?? '—');

  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return fallback;
  }

  const rounded = Math.round(delta);
  if (rounded === 0) {
    return 'R 0';
  }

  const formattedAbs = DEFAULT_EN_ZA_INTEGER_DECIMAL_FORMATTER.format(Math.abs(rounded));
  return rounded > 0 ? `+R ${formattedAbs}` : `-R ${formattedAbs}`;
}

/**
 * Formats a numeric value using the cached 'en-ZA' decimal formatter without currency symbols.
 *
 * @param val Number, null, or undefined to format
 * @param fallback String to return if value is nullish or non-finite
 */
export function formatNumberZa(
  val: number | null | undefined,
  fallback: string = '—'
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return fallback;
  }

  return EN_ZA_DECIMAL_FORMATTER.format(val);
}

/**
 * Formats a numeric ZAR value into compact representation (e.g., R 1.2M, R 850k).
 * Useful for chart axes, dense HUDs, and badges.
 *
 * @param val Number to format
 * @param fallbackOrOptions Fallback string (legacy signature) or compact formatting options
 */
export function formatZarCompact(
  val: number | null | undefined,
  fallbackOrOptions: string | FormatZarCompactOptions = '—'
): string {
  const opts: FormatZarCompactOptions =
    typeof fallbackOrOptions === 'string'
      ? { fallback: fallbackOrOptions }
      : fallbackOrOptions;

  const {
    fallback = '—',
    millionDecimals = 1,
    trimTrailingZeros = true,
    millionSuffix = 'M',
    thousandSuffix = 'k',
    compactThousands = true,
    spaceAfterSymbol = true,
    smallValueFormat = 'intl',
  } = opts;

  if (val === null || val === undefined || !Number.isFinite(val)) {
    return fallback;
  }

  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  const space = spaceAfterSymbol ? ' ' : '';

  if (abs >= 1_000_000) {
    let scaled = (abs / 1_000_000).toFixed(millionDecimals);
    if (trimTrailingZeros && millionDecimals > 0) {
      scaled = scaled.replace(/\.?0+$/, '');
    }
    return `${sign}R${space}${scaled}${millionSuffix}`;
  }

  if (compactThousands && abs >= 1_000) {
    return `${sign}R${space}${(abs / 1_000).toFixed(0)}${thousandSuffix}`;
  }

  if (smallValueFormat === 'plain') {
    return `${sign}R${space}${abs}`;
  }

  if (smallValueFormat === 'locale') {
    return `${sign}R${space}${abs.toLocaleString()}`;
  }

  return formatZar(val, { spaceAfterSymbol });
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

