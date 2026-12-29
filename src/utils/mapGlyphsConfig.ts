/**
 * ============================================================
 * FILE: src/utils/mapGlyphsConfig.ts
 * PURPOSE:
 *   Resolve and validate the managed PBF font glyph template URL for
 *   MapLibre styles from `VITE_MAP_GLYPHS_URL`, defaulting to CapeWise's
 *   Azure Blob Storage container and rejecting non-production demo hosts.
 *
 * RESPONSIBILITIES:
 *   - Provide the validated production default Azure Blob Storage glyph URL
 *   - Validate `VITE_MAP_GLYPHS_URL` overrides (HTTPS or root-relative,
 *     containing `{fontstack}` and `{range}`, excluding `demotiles.maplibre.org`)
 *   - Fall back cleanly to the managed default if unset or invalid
 *
 * ARCHITECTURE ROLE:
 *   Pure configuration helper consumed by `MapPage.tsx` (`mapStyle` and
 *   `getMapStyle`). Contains zero `maplibre-gl` imports.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_MAP_GLYPHS_URL
 *   - isValidMapGlyphsUrl(candidate)
 *   - resolveMapGlyphsUrl(envOverride)
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input:  optional VITE_MAP_GLYPHS_URL string
 *   Output: validated PBF glyph template URL string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to migrate `/app/map` labels off
 *     `demotiles.maplibre.org` onto CapeWise Azure Blob Storage.
 * ============================================================
 */

/**
 * Production default glyph URL hosted on CapeWise Azure Blob Storage
 * (covered by `https://*.blob.core.windows.net` in CSP `connect-src`).
 * Container must serve CORS GET/HEAD and `Cache-Control: public, max-age=31536000, immutable`.
 */
export const DEFAULT_MAP_GLYPHS_URL =
  'https://capewisefddev.blob.core.windows.net/map-glyphs/{fontstack}/{range}.pbf';

const BLOCKED_GLYPH_HOSTS = new Set(['demotiles.maplibre.org']);

/**
 * Validate that a glyph URL template is safe for production MapLibre styles:
 * - Contains `{fontstack}` and `{range}` placeholders
 * - Uses `https://` (or a root-relative `/...` path)
 * - Does not reference `demotiles.maplibre.org`
 */
export function isValidMapGlyphsUrl(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (!trimmed.includes('{fontstack}') || !trimmed.includes('{range}')) {
    return false;
  }

  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }

  try {
    const parsed = new URL(
      trimmed.replace('{fontstack}', 'font').replace('{range}', '0-255'),
    );
    if (parsed.protocol !== 'https:') return false;
    if (BLOCKED_GLYPH_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

function readEnvGlyphsUrl(): string | undefined {
  try {
    const env = (import.meta as { env?: Record<string, unknown> }).env;
    const value = env?.VITE_MAP_GLYPHS_URL;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the active MapLibre glyph URL template.
 * Reads `VITE_MAP_GLYPHS_URL` (or explicit `envOverride`) and falls back to
 * `DEFAULT_MAP_GLYPHS_URL` when unset or invalid.
 */
export function resolveMapGlyphsUrl(envOverride?: string): string {
  const raw = envOverride !== undefined ? envOverride : readEnvGlyphsUrl();
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (isValidMapGlyphsUrl(trimmed)) {
      return trimmed;
    }
    console.warn(
      '[MapGlyphs] Ignoring invalid VITE_MAP_GLYPHS_URL; falling back to managed Azure Blob Storage default.',
    );
  }
  return DEFAULT_MAP_GLYPHS_URL;
}
