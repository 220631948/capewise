/**
 * ============================================================
 * FILE: src/utils/areaSlug.ts
 * PURPOSE:
 *   Canonical slug formatting and suburb label extraction helpers for
 *   `/app/areas/:areaId` profile URLs.
 *
 * RESPONSIBILITIES:
 *   - Format CoCT suburb names into URL-safe slugs compatible with
 *     AreaDetailPage's normalizeAreaSlug and matchSuburbForAreaId
 *   - Extract clean suburb names from Omni-Search parcel and area hits
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility imported by SuburbRow, OmniSearchPalette, and
 *   AreaDetailPage so profile URLs remain consistent across entry points.
 *
 * KEY ELEMENTS:
 *   - toAreaSlug(suburbName)
 *   - extractSuburbLabelFromHit(hit)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: Raw suburb string or search hit object
 *   Output: URL-safe area slug or normalized suburb label
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation for suburb-to-area profile linking.
 * ============================================================
 */

/**
 * Formats a suburb or area display name into a URL-safe `/app/areas/:slug` segment
 * that round-trips cleanly through `normalizeAreaSlug` and `matchSuburbForAreaId`.
 */
export function toAreaSlug(suburbName: string): string {
  const cleaned = suburbName.trim().toLowerCase().replace(/\s+/g, '-');
  return encodeURIComponent(cleaned);
}

/**
 * Extracts a clean suburb name suitable for `/app/areas/:slug` and
 * `/app/map?allotmentArea=` navigation from an Omni-Search hit.
 */
export function extractSuburbLabelFromHit(hit: {
  suburb?: string | null;
  allotmentArea?: string | null;
  properties?: { Town_name?: string | null; isMunicipalArea?: boolean } | null;
}): string | null {
  const raw =
    hit.suburb ||
    hit.allotmentArea ||
    hit.properties?.Town_name ||
    null;

  if (!raw || typeof raw !== 'string') return null;

  // Strip trailing "(Region)" suffixes on municipal area records such as
  // "Sea Point & Camps Bay (Atlantic Seaboard)".
  const withoutRegion = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (!withoutRegion) return null;

  // Ignore generic city-wide fallback labels when no specific suburb is known.
  if (withoutRegion.toLowerCase() === 'cape town' || withoutRegion.toLowerCase() === 'city of cape town') {
    return null;
  }

  return withoutRegion;
}
