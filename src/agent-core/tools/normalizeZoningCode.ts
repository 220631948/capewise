/**
 * ============================================================
 * FILE: src/agent-core/tools/normalizeZoningCode.ts
 * PURPOSE:
 *   Shared pure TypeScript helper for normalizing CoCT DMS zoning codes
 *   across agent-core planning and analytics tools. Accepts raw string
 *   inputs or $step zoning payload objects ({ zoneCode, CODE, ZONING_CODE })
 *   and trims/validates the extracted code.
 *
 * RESPONSIBILITIES:
 *   - Extract candidate zoning codes from string inputs or object sources
 *     using nullish-coalescing precedence (zoneCode ?? CODE ?? ZONING_CODE).
 *   - Trim whitespace and return null for blank or non-string candidates.
 *   - Filter case-insensitive 'unknown' values by default, with an opt-out
 *     (rejectUnknown: false) for fail-closed classifiers such as
 *     coct_municipal_rates.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility inside src/agent-core/tools/ consumed by
 *   valuationEstimate, coctDevelopmentCharges, siteAssemblyEvaluate,
 *   parcelPotentialScore, permitwisePrescreen, and coctMunicipalRates.
 *   Pure TypeScript with zero framework or @turf/* imports.
 *
 * KEY ELEMENTS:
 *   - ZoningCodeSource
 *   - NormalizeZoningCodeOptions
 *   - normalizeZoningCode(raw, options?)
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: unknown zoning code string or object source + optional flags.
 *   Output: Trimmed zoning code string or null.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted shared zoning code normalizer from six
 *     agent-core tool modules.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express, Firebase, and @turf/* imports.
 *   - Preserve nullish-coalescing precedence (zoneCode ?? CODE ?? ZONING_CODE)
 *     so non-string first candidates return null rather than falling through.
 * ============================================================
 */

export interface ZoningCodeSource {
  zoneCode?: unknown;
  CODE?: unknown;
  ZONING_CODE?: unknown;
}

export interface NormalizeZoningCodeOptions {
  /**
   * When true (default), case-insensitive 'unknown' values normalize to null.
   * Set to false when downstream fail-closed classifiers must inspect 'unknown'.
   */
  rejectUnknown?: boolean;
}

/**
 * Normalizes a raw zoning code string or upstream $step zoning object
 * ({ zoneCode, CODE, ZONING_CODE }) into a trimmed string or null.
 */
export function normalizeZoningCode(
  raw: unknown,
  options?: NormalizeZoningCodeOptions
): string | null {
  const rejectUnknown = options?.rejectUnknown ?? true;
  let candidate: unknown;

  if (typeof raw === 'string') {
    candidate = raw;
  } else if (raw && typeof raw === 'object') {
    const record = raw as ZoningCodeSource;
    candidate = record.zoneCode ?? record.CODE ?? record.ZONING_CODE;
  }

  if (typeof candidate !== 'string') {
    return null;
  }

  const trimmed = candidate.trim();
  if (!trimmed) {
    return null;
  }
  if (rejectUnknown && trimmed.toLowerCase() === 'unknown') {
    return null;
  }
  return trimmed;
}
