/**
 * ============================================================
 * FILE: src/server/services/openCageConfig.ts
 * PURPOSE:
 *   Server-only OpenCage geocoding API key resolution and placeholder
 *   filtering helper shared across Express geocoding routes and batch
 *   CSV enrichment services.
 *
 * RESPONSIBILITIES:
 *   - Read OPENCAGE_API_KEY (fallback GEOCODING_API_KEY) from process.env.
 *   - Trim whitespace and reject short or placeholder/dummy keys.
 *   - Expose boolean availability check and nullable key accessor.
 *
 * ARCHITECTURE ROLE:
 *   Server-only configuration helper under src/server/services/. Consumed by
 *   src/server/routes/geocodeRoutes.ts and src/server/services/csvEnrichmentService.ts.
 *
 * KEY ELEMENTS:
 *   - getOpenCageKey(): string | null
 *   - isOpenCageKeyValid(): boolean
 *
 * DEPENDENCIES:
 *   - process.env.OPENCAGE_API_KEY, process.env.GEOCODING_API_KEY (Node runtime)
 *
 * DATA FLOW:
 *   Input:
 *     Server environment variables (OPENCAGE_API_KEY / GEOCODING_API_KEY).
 *   Output:
 *     Trimmed API key string or null when unset/placeholder; boolean validity flag.
 *
 * CHANGE NOTES:
 *   - Both geocodeRoutes and csvEnrichmentService share identical trim and
 *     placeholder checks (> 10 chars, excluding 'your_', 'placeholder', 'dummy').
 *
 * AI AGENT NOTES:
 *   - Never import this file from client/browser/worker code; keep env parsing
 *     strictly inside src/server/.
 * ============================================================
 */

/**
 * Returns the trimmed OpenCage API key from server environment variables,
 * or `null` when unset, too short, or matching a known placeholder token.
 */
export function getOpenCageKey(): string | null {
  const key = process.env.OPENCAGE_API_KEY || process.env.GEOCODING_API_KEY;
  if (!key) return null;
  const trimmed = key.trim();
  const normalized = trimmed.toLowerCase();
  if (
    normalized.length <= 10 ||
    normalized.includes('your_') ||
    normalized.includes('placeholder') ||
    normalized.includes('dummy')
  ) {
    return null;
  }
  return trimmed;
}

/** True when a non-placeholder OpenCage API key is configured on the server. */
export function isOpenCageKeyValid(): boolean {
  return getOpenCageKey() !== null;
}
