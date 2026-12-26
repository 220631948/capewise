/**
 * ============================================================
 * FILE: src/server/http/checkoutUrls.ts
 * PURPOSE:
 *   Pure checkout redirect (`returnUrl`, `cancelUrl`) allowlist validator
 *   and canonical server-configured `notifyUrl` resolver for payment flows.
 *   Prevents CWE-601 (Open Redirect) and untrusted `Host` / `Origin` /
 *   `X-Forwarded-Proto` callback URL injection.
 *
 * RESPONSIBILITIES:
 *   - Build the exact allowlist of trusted checkout origins from
 *     `DEFAULT_APP_BASE_URL`, `PRODUCTION_CORS_ORIGINS`, `APP_BASE_URL`,
 *     `CORS_ORIGINS`, and non-production loopback `getDevCorsOrigins(port)`
 *   - Validate candidate `returnUrl` and `cancelUrl` values with `new URL`,
 *     enforcing `https:` (or `http:` only for loopback origins outside
 *     production), rejecting embedded credentials, and matching exact origins
 *   - Resolve canonical `APP_BASE_URL` and `notifyUrl` strictly from server
 *     configuration (`PAYFAST_NOTIFY_URL` or `${canonicalBaseUrl}<path>`)
 *
 * ARCHITECTURE ROLE:
 *   Pure zero-I/O server security utility imported by `server.ts` and
 *   `src/services/commercial/PaymentGatewayService.ts`, verified offline by
 *   `src/server/http/checkoutUrls.test.ts`.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_APP_BASE_URL, INVALID_REDIRECT_URL_CODE
 *   - resolveCanonicalAppBaseUrl, getAllowedCheckoutOrigins
 *   - validateCheckoutRedirectUrl, resolveOptionalCheckoutRedirectUrl
 *   - validateCheckoutNotifyUrl, resolveCheckoutNotifyUrl
 *
 * DEPENDENCIES:
 *   - ../corsConfig.ts (PRODUCTION_CORS_ORIGINS, getDevCorsOrigins, parseExtraCorsOrigins)
 *
 * DATA FLOW:
 *   Input:  Untrusted candidate redirect URL strings and server env config
 *   Output: Validated normalized URL string or structured rejection result
 *
 * CHANGE NOTES:
 *   - Added to enforce origin allowlisting on checkout redirects and derive
 *     `notifyUrl` strictly from server configuration across all checkout routes.
 *
 * AI AGENT NOTES:
 *   - Never accept `req.get('host')`, `req.headers['x-forwarded-proto']`, or
 *     `req.headers.origin` as inputs to `resolveCheckoutNotifyUrl` or defaults.
 *   - Never widen matching to wildcard `*`, regexes, or hostname suffix checks.
 * ============================================================
 */

import {
  PRODUCTION_CORS_ORIGINS,
  getDevCorsOrigins,
  parseExtraCorsOrigins,
} from '../corsConfig.ts';

export const DEFAULT_APP_BASE_URL = 'https://capewise.co.za';
export const INVALID_REDIRECT_URL_CODE = 'INVALID_REDIRECT_URL';

export interface CheckoutUrlConfig {
  nodeEnv?: string;
  port?: number | string;
  corsOriginsEnv?: string;
  appBaseUrl?: string;
  payfastNotifyUrl?: string;
}

export type CheckoutUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function isAllowedProtocol(parsed: URL, isProduction: boolean): boolean {
  if (parsed.protocol === 'https:') {
    return true;
  }
  if (!isProduction && parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
    return true;
  }
  return false;
}

function hasEmbeddedCredentials(parsed: URL): boolean {
  return parsed.username.length > 0 || parsed.password.length > 0;
}

function parseTrustedOrigin(raw: string, isProduction: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (hasEmbeddedCredentials(parsed)) return null;
    if (!isAllowedProtocol(parsed, isProduction)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Reads runtime checkout URL configuration from `process.env`.
 */
export function getCheckoutUrlConfigFromEnv(
  port: number | string = process.env.PORT || 3000,
): CheckoutUrlConfig {
  return {
    nodeEnv: process.env.NODE_ENV,
    port,
    corsOriginsEnv: process.env.CORS_ORIGINS,
    appBaseUrl: process.env.APP_BASE_URL,
    payfastNotifyUrl: process.env.PAYFAST_NOTIFY_URL,
  };
}

/**
 * Resolves the canonical server-configured application base URL (without
 * trailing slash) from `APP_BASE_URL`, falling back safely to
 * `https://capewise.co.za`.
 */
export function resolveCanonicalAppBaseUrl(
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): string {
  const isProduction = config.nodeEnv === 'production';
  const raw = typeof config.appBaseUrl === 'string' ? config.appBaseUrl.trim() : '';
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (!hasEmbeddedCredentials(parsed) && isAllowedProtocol(parsed, isProduction)) {
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        return `${parsed.origin}${cleanPath}`;
      }
    } catch {
      // Fall through to canonical default
    }
  }
  return DEFAULT_APP_BASE_URL;
}

/**
 * Builds the exact set of origins permitted for checkout `returnUrl` and
 * `cancelUrl` values.
 */
export function getAllowedCheckoutOrigins(
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): Set<string> {
  const isProduction = config.nodeEnv === 'production';
  const allowed = new Set<string>();

  const defaultOrigin = parseTrustedOrigin(DEFAULT_APP_BASE_URL, false);
  if (defaultOrigin) {
    allowed.add(defaultOrigin);
  }

  for (const origin of PRODUCTION_CORS_ORIGINS) {
    const parsedOrigin = parseTrustedOrigin(origin, isProduction);
    if (parsedOrigin) {
      allowed.add(parsedOrigin);
    }
  }

  const canonicalBaseOrigin = parseTrustedOrigin(
    resolveCanonicalAppBaseUrl(config),
    isProduction,
  );
  if (canonicalBaseOrigin) {
    allowed.add(canonicalBaseOrigin);
  }

  for (const extra of parseExtraCorsOrigins(config.corsOriginsEnv)) {
    const parsedOrigin = parseTrustedOrigin(extra, isProduction);
    if (parsedOrigin) {
      allowed.add(parsedOrigin);
    }
  }

  if (!isProduction) {
    for (const devOrigin of getDevCorsOrigins(config.port ?? 3000)) {
      const parsedOrigin = parseTrustedOrigin(devOrigin, false);
      if (parsedOrigin) {
        allowed.add(parsedOrigin);
      }
    }
  }

  return allowed;
}

/**
 * Validates a client-supplied checkout redirect URL (`returnUrl` or
 * `cancelUrl`) against the exact application origin allowlist.
 * Preserves path, query string, and fragment on allowlisted origins.
 */
export function validateCheckoutRedirectUrl(
  candidate: unknown,
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): CheckoutUrlValidationResult {
  if (typeof candidate !== 'string') {
    return { ok: false, reason: 'Redirect URL must be a string' };
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Redirect URL must not be empty' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Redirect URL is not a valid absolute URL' };
  }

  if (hasEmbeddedCredentials(parsed)) {
    return { ok: false, reason: 'Redirect URL must not contain embedded credentials' };
  }

  const isProduction = config.nodeEnv === 'production';
  if (!isAllowedProtocol(parsed, isProduction)) {
    return { ok: false, reason: `Disallowed redirect URL protocol: ${parsed.protocol}` };
  }

  const allowedOrigins = getAllowedCheckoutOrigins(config);
  if (!allowedOrigins.has(parsed.origin)) {
    return { ok: false, reason: `Redirect URL origin is not allowlisted: ${parsed.origin}` };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Resolves an optional client-supplied redirect URL: if omitted or empty,
 * returns `${canonicalBaseUrl}${fallbackPath}`; otherwise validates the
 * provided value strictly via `validateCheckoutRedirectUrl`.
 */
export function resolveOptionalCheckoutRedirectUrl(
  candidate: unknown,
  fallbackPath: string,
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): CheckoutUrlValidationResult {
  if (candidate === undefined || candidate === null) {
    const normalizedPath = fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`;
    return { ok: true, url: `${resolveCanonicalAppBaseUrl(config)}${normalizedPath}` };
  }
  if (typeof candidate === 'string' && candidate.trim() === '') {
    const normalizedPath = fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`;
    return { ok: true, url: `${resolveCanonicalAppBaseUrl(config)}${normalizedPath}` };
  }
  return validateCheckoutRedirectUrl(candidate, config);
}

/**
 * Validates a server-configured `notifyUrl` (must be `https:` or non-production
 * loopback `http:` and must not contain embedded credentials).
 */
export function validateCheckoutNotifyUrl(
  candidate: unknown,
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): CheckoutUrlValidationResult {
  if (typeof candidate !== 'string') {
    return { ok: false, reason: 'Notify URL must be a string' };
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Notify URL must not be empty' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Notify URL is not a valid absolute URL' };
  }

  if (hasEmbeddedCredentials(parsed)) {
    return { ok: false, reason: 'Notify URL must not contain embedded credentials' };
  }

  const isProduction = config.nodeEnv === 'production';
  if (!isAllowedProtocol(parsed, isProduction)) {
    return { ok: false, reason: `Disallowed notify URL protocol: ${parsed.protocol}` };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Derives the server-to-server payment webhook `notifyUrl` strictly from
 * `PAYFAST_NOTIFY_URL` (if configured and valid) or
 * `${resolveCanonicalAppBaseUrl(config)}${webhookPath}`.
 */
export function resolveCheckoutNotifyUrl(
  webhookPath: string,
  config: CheckoutUrlConfig = getCheckoutUrlConfigFromEnv(),
): string {
  const configured =
    typeof config.payfastNotifyUrl === 'string' ? config.payfastNotifyUrl.trim() : '';
  if (configured) {
    const validated = validateCheckoutNotifyUrl(configured, config);
    if (validated.ok) {
      return validated.url;
    }
  }
  const normalizedPath = webhookPath.startsWith('/') ? webhookPath : `/${webhookPath}`;
  return `${resolveCanonicalAppBaseUrl(config)}${normalizedPath}`;
}
