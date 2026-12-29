/**
 * ============================================================
 * FILE: src/utils/nominatimPolicy.ts
 * PURPOSE:
 *   Shared OSM Foundation Nominatim Usage Policy enforcement for
 *   single-query interactive geocoding callers (Express geocode routes
 *   and agent-core osm_geocoder tool). Enforces a configured routable
 *   contact User-Agent (fail-closed on unset or .example placeholders)
 *   and a shared 1 req/s pacing queue.
 *
 * RESPONSIBILITIES:
 *   - Read NOMINATIM_USER_AGENT (fallback OSM_NOMINATIM_USER_AGENT) from env.
 *   - Reject unset, blank, .example / example.* placeholder, or contact-free
 *     User-Agent strings (fail closed).
 *   - Provide a shared serialized 1 req/s PacingRateLimiter across all
 *     single-query Nominatim callers in the process.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript utility under src/utils/ with zero framework imports so
 *   both src/server/routes/geocodeRoutes.ts and src/agent-core/tools/osmGeocoder.ts
 *   can share the exact same pacer and policy validation.
 *
 * KEY ELEMENTS:
 *   - NOMINATIM_MIN_INTERVAL_MS (1000ms)
 *   - NominatimConfigError
 *   - getNominatimUserAgent(env?)
 *   - PacingRateLimiter, sharedNominatimRateLimiter, scheduleNominatimRequest
 *   - configureSharedNominatimRateLimitForTesting, resetSharedNominatimRateLimitForTesting
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: Process environment variables and async Nominatim request thunk.
 *   Output: Validated User-Agent string; rate-limited promise result.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted shared Nominatim pacer and fail-closed User-Agent
 *     validation for geocodeRoutes.ts and agent-core/tools/osmGeocoder.ts.
 *
 * AI AGENT NOTES:
 *   - Never use public Nominatim for bulk CSV geocoding; this policy applies
 *     strictly to single-query interactive fallback and agent tool lookups.
 *   - Keep framework-free (no Express, no Firebase imports).
 * ============================================================
 */

export const NOMINATIM_MIN_INTERVAL_MS = 1000;

export class NominatimConfigError extends Error {
  readonly code = 'NOMINATIM_USER_AGENT_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'NominatimConfigError';
  }
}

const EXAMPLE_DOMAIN_RE = /(?:^|[\s(@./:])example\.(?:com|org|net|edu|gov)\b|\.example\b/i;
const CONTACT_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const CONTACT_URL_RE = /https?:\/\/[A-Z0-9.-]+\.[A-Z]{2,}/i;

/**
 * Resolves and validates the configured Nominatim User-Agent header.
 * Fails closed by throwing NominatimConfigError if:
 *  - NOMINATIM_USER_AGENT (and OSM_NOMINATIM_USER_AGENT) is unset or empty,
 *  - the value contains a non-routable `.example` or `example.{com,org,net}` domain, or
 *  - the value lacks a routable contact email or https?:// URL.
 */
export function getNominatimUserAgent(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): string {
  const raw = env.NOMINATIM_USER_AGENT ?? env.OSM_NOMINATIM_USER_AGENT;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';

  if (!trimmed) {
    throw new NominatimConfigError(
      'NOMINATIM_USER_AGENT is not configured. Set NOMINATIM_USER_AGENT with a valid application name and routable contact email or URL before calling OSM Nominatim.',
    );
  }

  if (EXAMPLE_DOMAIN_RE.test(trimmed)) {
    throw new NominatimConfigError(
      'NOMINATIM_USER_AGENT must not use a placeholder .example or example.* domain; provide a real routable contact email or URL.',
    );
  }

  if (!CONTACT_EMAIL_RE.test(trimmed) && !CONTACT_URL_RE.test(trimmed)) {
    throw new NominatimConfigError(
      'NOMINATIM_USER_AGENT must include a routable contact email address or URL per the OSM Nominatim Usage Policy.',
    );
  }

  return trimmed;
}

/**
 * Serialized rate limiter ensuring at most 1 request per `minIntervalMs`
 * across all callers sharing the limiter instance.
 */
export class PacingRateLimiter {
  private nextAllowedAt = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(private minIntervalMs: number = NOMINATIM_MIN_INTERVAL_MS) {}

  getMinIntervalMs(): number {
    return this.minIntervalMs;
  }

  setMinIntervalMs(ms: number): void {
    this.minIntervalMs = Math.max(0, ms);
  }

  reset(): void {
    this.nextAllowedAt = 0;
    this.tail = Promise.resolve();
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    const turn = this.tail.then(async () => {
      const now = Date.now();
      const waitMs = Math.max(0, this.nextAllowedAt - now);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.nextAllowedAt = Date.now() + this.minIntervalMs;
    });
    this.tail = turn.catch(() => undefined);
    await turn;
    return fn();
  }
}

export const sharedNominatimRateLimiter = new PacingRateLimiter(NOMINATIM_MIN_INTERVAL_MS);

export function scheduleNominatimRequest<T>(fn: () => Promise<T>): Promise<T> {
  return sharedNominatimRateLimiter.schedule(fn);
}

/** Test helper: overrides the shared Nominatim pacing interval (default 1000ms). */
export function configureSharedNominatimRateLimitForTesting(minIntervalMs: number): void {
  sharedNominatimRateLimiter.setMinIntervalMs(minIntervalMs);
  sharedNominatimRateLimiter.reset();
}

/** Test helper: resets the shared Nominatim pacer queue and restores default 1000ms interval. */
export function resetSharedNominatimRateLimitForTesting(): void {
  sharedNominatimRateLimiter.setMinIntervalMs(NOMINATIM_MIN_INTERVAL_MS);
  sharedNominatimRateLimiter.reset();
}
