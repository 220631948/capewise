/**
 * ============================================================
 * FILE: src/services/solar/solarProviderKey.ts
 * PURPOSE:
 *   Single source of truth for the Google Solar API credential, request URL
 *   and cache-freshness bound. Exists because three env names previously served
 *   one provider, leaving the /api/gemini environmental block permanently
 *   unavailable in any correctly-configured deployment.
 *
 * RESPONSIBILITIES:
 *   - Resolve the credential from an injected env (documented name first)
 *   - Report legacy-name use so the caller can log a deprecation warning
 *   - Build the buildingInsights URL so both call sites cannot diverge
 *   - Encode the 30-day provider cache bound as an exact predicate
 *
 * ARCHITECTURE ROLE:
 *   Imported by server.ts (POST /api/maps/solar and the /api/gemini
 *   environmental block). Pure module: no framework, no env reads at import,
 *   no network, no Firestore.
 *
 * KEY ELEMENTS:
 *   - resolveSolarProviderKey, SolarProviderKeyResolution
 *   - buildSolarInsightsUrl
 *   - isSolarCacheFresh, SOLAR_CACHE_TTL_MS
 *
 * DEPENDENCIES:
 *   - none (standard library only)
 *
 * DATA FLOW:
 *   Input:  env record, or coordinates + key + quality
 *   Output: key resolution, provider URL, boolean freshness verdict
 *
 * CHANGE NOTES:
 *   - 2026-10-29 (PBI-045): created. GOOGLE_SOLAR_API_KEY is accepted as a
 *     deprecated fallback rather than removed, because the deployed Azure
 *     environment could not be inspected from the repository.
 *   - The 30-day window is the provider's upper bound, not a target: Google
 *     Maps Platform Service Specific Terms §20.2 permits caching Solar Data for
 *     "up to 30 consecutive calendar days" and then requires deletion.
 *   - 2026-12-29: added 'MEDIUM' to buildSolarInsightsUrl quality union so
 *     server routes can fall back from HIGH to MEDIUM on HTTP 404.
 *
 * AI AGENT NOTES:
 *   - Never add a second env name. Extend the resolver, not the call sites.
 *   - isSolarCacheFresh is the decision point for deletion; keep it pure so the
 *     boundary stays testable without Firestore.
 * ============================================================
 */

/**
 * Google Maps Platform Service Specific Terms §20.2: Solar Data may be cached
 * for "up to 30 consecutive calendar days, after which Customer must delete
 * the cached Solar Data". This is an upper bound — do not raise it.
 */
// Google Maps Platform Service Specific Terms §20.2: "up to 30 consecutive
// calendar days." Cap at 30 days to stay at the bound.
export const SOLAR_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type SolarKeySource = 'platform-env' | 'legacy-env' | 'absent';

export interface SolarProviderKeyResolution {
  key: string | null;
  source: SolarKeySource;
  deprecated: boolean;
}

/** Treat placeholders and blanks as absent, matching the existing route guard. */
function usable(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.includes('YOUR_')) return null;
  return trimmed;
}

export function resolveSolarProviderKey(
  env: Record<string, string | undefined>
): SolarProviderKeyResolution {
  const platform = usable(env.GOOGLE_MAPS_PLATFORM_KEY);
  if (platform) return { key: platform, source: 'platform-env', deprecated: false };

  const legacy = usable(env.GOOGLE_SOLAR_API_KEY);
  if (legacy) return { key: legacy, source: 'legacy-env', deprecated: true };

  return { key: null, source: 'absent', deprecated: false };
}

export type SolarImageryQuality = 'HIGH' | 'MEDIUM' | 'LOW';

export function buildSolarInsightsUrl(params: {
  lat: number;
  lng: number;
  key: string;
  quality: SolarImageryQuality;
}): string {
  const { lat, lng, key, quality } = params;
  return (
    'https://solar.googleapis.com/v1/buildingInsights:findClosest' +
    `?location.latitude=${lat.toFixed(6)}` +
    `&location.longitude=${lng.toFixed(6)}` +
    `&requiredQuality=${quality}` +
    `&key=${encodeURIComponent(key)}`
  );
}

/**
 * A record is fresh while its age is strictly below the bound. A timestamp in
 * the future (clock skew) is treated as stale so the caller refetches.
 */
export function isSolarCacheFresh(cachedAtMs: number, nowMs: number): boolean {
  const age = nowMs - cachedAtMs;
  return Number.isFinite(age) && age >= 0 && age < SOLAR_CACHE_TTL_MS;
}
