/**
 * ============================================================
 * FILE: src/services/permitwise/zoningResolver.ts
 * PURPOSE:
 *   Unified, browser-safe, fail-closed City of Cape Town DMS 2015
 *   zoning resolver contract and 2025 MPBL alias normalizer shared
 *   across planning, massing, currency, and dossier modules.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical discriminated union (RESOLVED | UNKNOWN_ZONING | MISSING_PARCEL_AREA)
 *   - Centralize 2025 MPBL alias mapping (R1 -> SR1, R2 -> SR2) as a single source of truth
 *   - Normalize canonical CoCT DMS zoning codes with bounded in-memory caching
 *   - Fail closed on empty, undefined, unmapped, or non-canonical zoning inputs
 *   - Validate positive finite parcel area without inventing default plot sizes
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contract consumed by DmsScheduleRepository, dms2015RulesMatrix,
 *   ZoningEnvelopeMassingService, zoningLookup, DevelopmentRightsService,
 *   StatutoryCurrencyService, statutoryVersions, and dmsZoningRightsMapper.
 *
 * KEY ELEMENTS:
 *   - ZoningResolutionStatus, ResolvedZoningResult, UnknownZoningResult, MissingParcelAreaResult
 *   - MPBL_2025_ZONING_ALIASES, CANONICAL_DMS_2015_CODES, CANONICAL_DMS_BASE_CODES
 *   - resolveCanonicalZoningCode(), resolveZoning(), isValidParcelArea(), isResolvedZoning()
 *
 * DEPENDENCIES:
 *   - Pure TypeScript (zero Node-only or browser-only runtime dependencies)
 * ============================================================
 */

export type ZoningResolutionStatus = 'RESOLVED' | 'UNKNOWN_ZONING' | 'MISSING_PARCEL_AREA';

export interface ResolvedZoningMeta {
  status: 'RESOLVED';
  canonicalCode: string;
  inputCode: string;
  aliasApplied: boolean;
}

export interface ResolvedZoningResult<TData = undefined> extends ResolvedZoningMeta {
  data: TData;
}

export interface UnknownZoningResult {
  status: 'UNKNOWN_ZONING';
  canonicalCode: null;
  inputCode: string;
  reason: string;
}

export interface MissingParcelAreaResult {
  status: 'MISSING_PARCEL_AREA';
  canonicalCode: string | null;
  inputCode: string;
  reason: string;
}

export type ZoningResolutionResult<TData = undefined> =
  | ResolvedZoningResult<TData>
  | UnknownZoningResult
  | MissingParcelAreaResult;

export type CanonicalCodeResolution = ResolvedZoningMeta | UnknownZoningResult;

/**
 * 2025 CoCT MPBL Amendment (effective 2025-10-01) SR -> R rename alias map.
 * Single source of truth shared across repository, matrix, massing, rights,
 * currency, and dossier modules.
 */
export const MPBL_2025_ZONING_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  R1: 'SR1',
  R2: 'SR2',
});

/**
 * 12 canonical zones covered by DMS_2015_RULES_MATRIX.
 */
export const CANONICAL_DMS_2015_CODES: ReadonlySet<string> = new Set([
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR4',
  'GB1',
  'GB4',
  'GB7',
  'MU1',
  'MU2',
  'GI1',
  'GI2',
]);

/**
 * 20 canonical CoCT DMS base zones covered by DMS_ZONING_DATABASE.
 * Explicitly excludes unmapped/non-canonical codes such as AG, OS1, CO1, TR2, LB1.
 */
export const CANONICAL_DMS_BASE_CODES: ReadonlySet<string> = new Set([
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'GB1',
  'GB2',
  'GB3',
  'GB4',
  'GB5',
  'GB6',
  'GB7',
  'MU1',
  'MU2',
  'MU3',
  'GI1',
  'GI2',
]);

// Pre-compiled patterns for canonical DMS codes and explicit numbered descriptions.
// Intentionally excludes loose keyword heuristics (e.g. "RESIDENTIAL" -> SR1) and
// unmapped zones (AG, OS1, CO1, TR2, LB1) so resolution always fails closed.
const EXACT_TOKEN_PATTERN = /\b(SR[12]|R[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12])\b/;
const SPACED_CODE_PATTERN = /\b(SR|R|GR|GB|MU|GI)[\s-]+([1-7])\b/;

const DESCRIPTIVE_PATTERNS: ReadonlyArray<{ pattern: RegExp; code: string }> = [
  { pattern: /\bSINGLE\s+RESIDENTIAL\s+2\b/, code: 'SR2' },
  { pattern: /\bSINGLE\s+RESIDENTIAL\s+1\b/, code: 'SR1' },
  { pattern: /\bGENERAL\s+RESIDENTIAL\s+([1-6])\b/, code: 'GR$1' },
  { pattern: /\bGENERAL\s+BUSINESS\s+([1-7])\b/, code: 'GB$1' },
  { pattern: /\bMIXED[\s-]+USE\s+([1-3])\b/, code: 'MU$1' },
  { pattern: /\bGENERAL\s+INDUSTRIAL\s+([12])\b/, code: 'GI$1' },
];

// Bounded in-memory cache for O(1) repeated spatial/map lookups
const MAX_RESOLVER_CACHE_SIZE = 500;
const canonicalExtractionCache = new Map<string, { code: string; aliasApplied: boolean } | null>();

function cacheSet(key: string, value: { code: string; aliasApplied: boolean } | null): void {
  if (canonicalExtractionCache.size >= MAX_RESOLVER_CACHE_SIZE) {
    const oldestKey = canonicalExtractionCache.keys().next().value;
    if (oldestKey !== undefined) {
      canonicalExtractionCache.delete(oldestKey);
    }
  }
  canonicalExtractionCache.set(key, value);
}

function extractCanonicalToken(cleaned: string): { code: string; aliasApplied: boolean } | null {
  if (canonicalExtractionCache.has(cleaned)) {
    return canonicalExtractionCache.get(cleaned) ?? null;
  }

  let candidate: string | null = null;
  let aliasApplied = false;

  // 1. Direct MPBL 2025 alias match (e.g. "R1", "R2")
  if (Object.prototype.hasOwnProperty.call(MPBL_2025_ZONING_ALIASES, cleaned)) {
    candidate = MPBL_2025_ZONING_ALIASES[cleaned];
    aliasApplied = true;
  } else if (CANONICAL_DMS_BASE_CODES.has(cleaned)) {
    // 2. Direct canonical code match
    candidate = cleaned;
  } else {
    // 3. Exact word-boundary token match (e.g. "Single Residential (SR1)", "R1 - Conventional")
    const tokenMatch = cleaned.match(EXACT_TOKEN_PATTERN);
    if (tokenMatch) {
      const token = tokenMatch[1];
      if (Object.prototype.hasOwnProperty.call(MPBL_2025_ZONING_ALIASES, token)) {
        candidate = MPBL_2025_ZONING_ALIASES[token];
        aliasApplied = true;
      } else if (CANONICAL_DMS_BASE_CODES.has(token)) {
        candidate = token;
      }
    }

    // 4. Hyphenated/spaced code match (e.g. "SR 1", "SR-2", "R-1", "GB 5", "MU-2")
    if (!candidate) {
      const spacedMatch = cleaned.match(SPACED_CODE_PATTERN);
      if (spacedMatch) {
        const joined = `${spacedMatch[1]}${spacedMatch[2]}`;
        if (Object.prototype.hasOwnProperty.call(MPBL_2025_ZONING_ALIASES, joined)) {
          candidate = MPBL_2025_ZONING_ALIASES[joined];
          aliasApplied = true;
        } else if (CANONICAL_DMS_BASE_CODES.has(joined)) {
          candidate = joined;
        }
      }
    }

    // 5. Explicit numbered descriptive DMS names (e.g. "General Business 5", "Mixed-Use 3")
    if (!candidate) {
      for (const { pattern, code } of DESCRIPTIVE_PATTERNS) {
        const descMatch = cleaned.match(pattern);
        if (descMatch) {
          const resolved = descMatch[1] ? code.replace('$1', descMatch[1]) : code;
          if (CANONICAL_DMS_BASE_CODES.has(resolved)) {
            candidate = resolved;
            break;
          }
        }
      }
    }
  }

  const entry = candidate ? { code: candidate, aliasApplied } : null;
  cacheSet(cleaned, entry);
  return entry;
}

/**
 * Validates that a parcel area value is a finite positive number (> 0 m²).
 */
export function isValidParcelArea(areaSqm: unknown): areaSqm is number {
  return typeof areaSqm === 'number' && Number.isFinite(areaSqm) && areaSqm > 0;
}

/**
 * Resolves a raw zoning code or numbered DMS description into a canonical DMS code.
 * Fails closed with UNKNOWN_ZONING when input is empty, unmapped, or outside supportedCodes.
 */
export function resolveCanonicalZoningCode(
  raw?: string | null,
  supportedCodes: ReadonlySet<string> = CANONICAL_DMS_BASE_CODES,
): CanonicalCodeResolution {
  const inputCode = typeof raw === 'string' ? raw.trim() : '';
  if (!inputCode) {
    return {
      status: 'UNKNOWN_ZONING',
      canonicalCode: null,
      inputCode,
      reason: 'Zoning code is missing or empty; statutory parameters cannot be inferred.',
    };
  }

  const cleaned = inputCode.toUpperCase();
  const extracted = extractCanonicalToken(cleaned);

  if (!extracted || !supportedCodes.has(extracted.code)) {
    return {
      status: 'UNKNOWN_ZONING',
      canonicalCode: null,
      inputCode,
      reason: `Zoning code "${inputCode}" is not mapped in the authoritative CoCT DMS 2015 schedule.`,
    };
  }

  return {
    status: 'RESOLVED',
    canonicalCode: extracted.code,
    inputCode,
    aliasApplied: extracted.aliasApplied,
  };
}

export interface ResolveZoningOptions {
  supportedCodes?: ReadonlySet<string>;
  /**
   * When provided (including `undefined` or `null` when `requireParcelArea` is true),
   * enforces a verified positive parcel area and returns `MISSING_PARCEL_AREA` otherwise.
   */
  requireParcelArea?: boolean;
  parcelAreaSqm?: number | null;
}

/**
 * Shared fail-closed zoning resolver returning the canonical discriminated union:
 * `RESOLVED` | `UNKNOWN_ZONING` | `MISSING_PARCEL_AREA`.
 */
export function resolveZoning<TData>(
  raw: string | undefined | null,
  lookup: (canonicalCode: string) => TData | undefined | null,
  options?: ResolveZoningOptions,
): ZoningResolutionResult<TData> {
  const codeResolution = resolveCanonicalZoningCode(
    raw,
    options?.supportedCodes ?? CANONICAL_DMS_BASE_CODES,
  );

  if (options?.requireParcelArea && !isValidParcelArea(options.parcelAreaSqm)) {
    return {
      status: 'MISSING_PARCEL_AREA',
      canonicalCode: codeResolution.status === 'RESOLVED' ? codeResolution.canonicalCode : null,
      inputCode: codeResolution.inputCode,
      reason: 'Verified parcel area (areaSqm > 0) is required to compute statutory bulk and 3D massing.',
    };
  }

  if (codeResolution.status !== 'RESOLVED') {
    return codeResolution;
  }

  const data = lookup(codeResolution.canonicalCode);
  if (data === undefined || data === null) {
    return {
      status: 'UNKNOWN_ZONING',
      canonicalCode: null,
      inputCode: codeResolution.inputCode,
      reason: `Zoning code "${codeResolution.inputCode}" (${codeResolution.canonicalCode}) has no authoritative parameters in this module.`,
    };
  }

  return {
    status: 'RESOLVED',
    canonicalCode: codeResolution.canonicalCode,
    inputCode: codeResolution.inputCode,
    aliasApplied: codeResolution.aliasApplied,
    data,
  };
}

/**
 * Type guard for narrowing any discriminated union result with `status: 'RESOLVED'`.
 */
export function isResolvedZoning<T extends { status: ZoningResolutionStatus }>(
  result: T,
): result is Extract<T, { status: 'RESOLVED' }> {
  return result.status === 'RESOLVED';
}

/**
 * Exposes current cache size for performance and bounded-memory verification tests.
 */
export function getZoningResolverCacheSize(): number {
  return canonicalExtractionCache.size;
}
