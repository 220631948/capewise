/**
 * ============================================================
 * FILE: src/utils/areaSlug.ts
 * PURPOSE:
 *   Shared slug normalization, generation, suburb matching, hit label
 *   extraction, and route-path builders for Cape Town areas and suburbs
 *   across SuburbIndexPage, SuburbRow, AreaDetailPage, and OmniSearchPalette.
 *
 * RESPONSIBILITIES:
 *   - Convert suburb/area display names into stable URL slugs
 *   - Normalize incoming :areaId route parameters for API lookup
 *   - Match an :areaId parameter against CoCT GV2025 SuburbListItem records
 *   - Extract clean suburb names from Omni-Search parcel and area hits
 *   - Build canonical /app/areas/:slug and /app/map?allotmentArea=... paths
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module with zero runtime UI dependencies.
 *
 * KEY ELEMENTS:
 *   - toAreaSlug
 *   - normalizeAreaSlug
 *   - matchSuburbForAreaId
 *   - buildAreaDetailPath
 *   - buildAreaMapPath
 *   - extractSuburbLabelFromHit
 *
 * DEPENDENCIES:
 *   - @/types/suburb (SuburbListItem type)
 *
 * DATA FLOW:
 *   Input: suburb/area name strings, search hit objects, or route :areaId params and SuburbListItem[]
 *   Output: normalized slugs, matched SuburbListItem | null, canonical app paths
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Consolidated shared slug, matching, hit-label extraction,
 *     and canonical path builders into one module.
 *
 * AI AGENT NOTES:
 *   - Keep normalizeAreaSlug and matchSuburbForAreaId backward compatible with
 *     existing AreaDetailPage exports and unit tests.
 * ============================================================
 */

import type { SuburbListItem } from '@/types/suburb';

/**
 * Converts a suburb or area display name into a clean URL path segment
 * compatible with normalizeAreaSlug and matchSuburbForAreaId.
 */
export function toAreaSlug(name: string): string {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return '';
  return encodeURIComponent(trimmed.replace(/\s+/g, '-'));
}

/**
 * Normalizes an incoming :areaId route parameter into a space-delimited
 * lookup string suitable for GET /api/suburbs?search=...
 */
export function normalizeAreaSlug(areaId: string): string {
  try {
    return decodeURIComponent(areaId).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  } catch {
    return areaId.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

/**
 * Matches an :areaId route parameter against a list of GV2025 suburb records,
 * supporting hyphenated slugs, URI-encoded names, and case-insensitive lookups.
 */
export function matchSuburbForAreaId(
  areaId: string,
  suburbs: SuburbListItem[],
): SuburbListItem | null {
  if (!areaId || !Array.isArray(suburbs) || suburbs.length === 0) return null;
  const normalizedTarget = normalizeAreaSlug(areaId).toLowerCase();
  if (!normalizedTarget) return null;

  const exact = suburbs.find(
    (item) =>
      item.suburb.trim().toLowerCase() === normalizedTarget ||
      normalizeAreaSlug(item.suburb).toLowerCase() === normalizedTarget,
  );
  if (exact) return exact;

  if (suburbs.length === 1) {
    return suburbs[0];
  }

  return (
    suburbs.find(
      (item) =>
        item.suburb.trim().toLowerCase().startsWith(normalizedTarget) ||
        normalizeAreaSlug(item.suburb).toLowerCase().startsWith(normalizedTarget),
    ) ?? null
  );
}

/**
 * Builds the canonical Area Detail route path for a suburb or area name.
 */
export function buildAreaDetailPath(suburbName: string): string {
  const slug = toAreaSlug(suburbName);
  return slug ? `/app/areas/${slug}` : '/app/suburbs';
}

/**
 * Builds the canonical public SEO Suburb Detail route path for a suburb name.
 */
export function buildPublicSuburbPath(suburbName: string): string {
  const slug = toAreaSlug(suburbName);
  return slug ? `/suburbs/${slug}` : '/suburbs';
}

/**
 * Builds the canonical Map Workspace path centered on a suburb's extent.
 */
export function buildAreaMapPath(suburbName: string): string {
  const trimmed = suburbName.trim();
  return trimmed ? `/app/map?allotmentArea=${encodeURIComponent(trimmed)}` : '/app/map';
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
