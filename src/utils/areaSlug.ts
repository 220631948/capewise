/**
 * ============================================================
 * FILE: src/utils/areaSlug.ts
 * PURPOSE:
 *   Shared slug normalization, generation, suburb matching, and route-path
 *   builders for Cape Town areas and suburbs across AreaIndexPage,
 *   SuburbIndexPage, SuburbRow, AreaDetailPage, and OmniSearchPalette.
 *
 * RESPONSIBILITIES:
 *   - Convert suburb/area display names into stable URL slugs
 *   - Normalize incoming :areaId route parameters for API lookup
 *   - Match an :areaId parameter against CoCT GV2025 SuburbListItem records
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
 *
 * DEPENDENCIES:
 *   - @/types/suburb (SuburbListItem type)
 *
 * DATA FLOW:
 *   Input: suburb/area name strings or route :areaId params and SuburbListItem[]
 *   Output: normalized slugs, matched SuburbListItem | null, canonical app paths
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Extracted from AreaDetailPage into shared module so
 *     AreaIndexPage, SuburbRow, OmniSearchPalette, and AreaDetailPage share
 *     one canonical slug and matching contract.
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
  return slug ? `/app/areas/${slug}` : '/app/areas';
}

/**
 * Builds the canonical Map Workspace path centered on a suburb's extent.
 */
export function buildAreaMapPath(suburbName: string): string {
  const trimmed = suburbName.trim();
  return trimmed ? `/app/map?allotmentArea=${encodeURIComponent(trimmed)}` : '/app/map';
}
