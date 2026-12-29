/**
 * ============================================================
 * FILE: src/utils/heritageScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for
 *   the public Cape Town Heritage Overlay & NHRA Section 34 Screener (/heritage).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate erf, suburb, yearBuilt, and extent query parameters
 *   - Build clean /heritage?... paths for deep links and shareable URLs
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by PublicHeritageScreenerPage and RatesCalculatorPage.
 *
 * KEY ELEMENTS:
 *   - HeritageScreenerQueryInput
 *   - parseHeritageYearBuilt
 *   - parseHeritageExtentM2
 *   - buildHeritageScreenerSearchParams
 *   - buildHeritageScreenerPath
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript, SSR-safe, zero DOM or GIS imports)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or parcel screening fields
 *   Output: validated inputs or canonical /heritage URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /heritage screener URL hydration and sharing.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

export interface HeritageScreenerQueryInput {
  erf?: string | null;
  suburb?: string | null;
  yearBuilt?: number | string | null;
  extent?: number | string | null;
}

const MIN_YEAR_BUILT = 1600;

export function parseHeritageYearBuilt(
  raw: string | number | null | undefined,
  currentYear: number = new Date().getFullYear()
): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return undefined;
  if (parsed < MIN_YEAR_BUILT || parsed > currentYear + 1) return undefined;
  return parsed;
}

export function parseHeritageExtentM2(
  raw: string | number | null | undefined
): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10_000_000) return undefined;
  return Math.round(parsed);
}

export function buildHeritageScreenerSearchParams(
  input: HeritageScreenerQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  const yearBuilt = parseHeritageYearBuilt(input.yearBuilt);
  if (yearBuilt !== undefined) {
    params.set('yearBuilt', String(yearBuilt));
  }
  const extent = parseHeritageExtentM2(input.extent);
  if (extent !== undefined) {
    params.set('extent', String(extent));
  }
  return params;
}

export function buildHeritageScreenerPath(input: HeritageScreenerQueryInput): string {
  const query = buildHeritageScreenerSearchParams(input).toString();
  return query ? `/heritage?${query}` : '/heritage';
}
