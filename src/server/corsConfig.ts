/**
 * ============================================================
 * FILE: src/server/corsConfig.ts
 * PURPOSE:
 *   Pure CORS options delegate builder for the Express `/api` middleware.
 *   Enforces strict production origin isolation by gating loopback
 *   development origins on non-production `NODE_ENV` and restricting
 *   `Access-Control-Allow-Credentials: true` to trusted production and
 *   explicitly configured `CORS_ORIGINS` origins.
 *
 * RESPONSIBILITIES:
 *   - Maintain the exact allowlist of production Firebase Hosting origins
 *   - Build the exact loopback development origins list (including `PORT`)
 *   - Parse optional `CORS_ORIGINS` env entries (trimmed, non-empty, no `*`)
 *   - Return a per-request `cors` options delegate that computes `credentials`
 *     per origin and rejects disallowed origins without CORS headers
 *
 * ARCHITECTURE ROLE:
 *   Pure server utility imported by `server.ts` and verified offline by
 *   `src/server/corsConfig.test.ts`. No Express app bootstrap or I/O.
 *
 * KEY ELEMENTS:
 *   - PRODUCTION_CORS_ORIGINS, CORS_ALLOWED_METHODS, CORS_ALLOWED_HEADERS,
 *     CORS_MAX_AGE_SECONDS
 *   - getDevCorsOrigins, parseExtraCorsOrigins
 *   - createApiCorsOptionsDelegate
 *
 * DEPENDENCIES:
 *   - cors (type-only import for CorsOptions, CorsOptionsDelegate, CorsRequest)
 *
 * DATA FLOW:
 *   Input:  Runtime config (`nodeEnv`, `port`, `corsOriginsEnv`) and per-request
 *           `Origin` header
 *   Output: Resolved `CorsOptions` (with per-origin `credentials`) or rejection
 *           `Error` passed to the `cors` delegate callback
 *
 * CHANGE NOTES:
 *   - Extracted from `server.ts` to fix CWE-942 (unconditional localhost
 *     allowlisting and global `credentials: true` in production).
 *
 * AI AGENT NOTES:
 *   - Never introduce wildcard `*` origins or substring/regex matching on
 *     `localhost` hostnames.
 *   - Keep `methods`, `allowedHeaders`, and `maxAge` aligned with the `/api`
 *     contract.
 * ============================================================
 */

import type { CorsOptions, CorsOptionsDelegate, CorsRequest } from 'cors';

export const PRODUCTION_CORS_ORIGINS: readonly string[] = [
  'https://capewise-fd-dev.web.app',
  'https://capewise-fd-dev.firebaseapp.com',
];

export const CORS_ALLOWED_METHODS: string[] = [
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'OPTIONS',
  'PATCH',
];

export const CORS_ALLOWED_HEADERS: string[] = [
  'Content-Type',
  'Authorization',
  'x-requested-with',
  'x-request-id',
  'traceparent',
  'sentry-trace',
  'baggage',
];

export const CORS_EXPOSED_HEADERS: string[] = [
  'x-request-id',
];

export const CORS_MAX_AGE_SECONDS = 3600;

export interface ApiCorsConfig {
  nodeEnv?: string;
  port: number | string;
  corsOriginsEnv?: string;
}

/**
 * Exact loopback origins permitted only in non-production environments
 * (never with `credentials: true` unless explicitly listed in `CORS_ORIGINS`).
 */
export function getDevCorsOrigins(port: number | string): string[] {
  const candidates = [
    'http://localhost:5173',
    'http://localhost:5000',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3001',
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:3005',
    'http://127.0.0.1:3005',
    'http://localhost:3100',
    'http://127.0.0.1:3100',
    'http://127.0.0.1:5173',
  ];
  return Array.from(new Set(candidates));
}

/**
 * Parses comma-separated `CORS_ORIGINS` opt-in overrides, trimming whitespace
 * and ignoring empty entries or wildcard `*`.
 */
export function parseExtraCorsOrigins(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry !== '*');
}

function buildAllowedCorsOptions(credentials: boolean): CorsOptions {
  return {
    origin: true,
    methods: CORS_ALLOWED_METHODS,
    allowedHeaders: CORS_ALLOWED_HEADERS,
    exposedHeaders: CORS_EXPOSED_HEADERS,
    credentials,
    maxAge: CORS_MAX_AGE_SECONDS,
  };
}

/**
 * Creates a per-request `cors` options delegate for `/api`:
 * - Requests without an `Origin` header are allowed (`credentials: false`).
 * - Exact `PRODUCTION_CORS_ORIGINS` and explicit `CORS_ORIGINS` entries are
 *   allowed with `credentials: true`.
 * - Exact loopback `devOrigins` are allowed only when `nodeEnv !== 'production'`
 *   and always with `credentials: false`.
 * - All other origins are rejected with an error so neither
 *   `Access-Control-Allow-Origin` nor `Access-Control-Allow-Credentials` is emitted.
 */
export function createApiCorsOptionsDelegate(
  config: ApiCorsConfig,
): CorsOptionsDelegate<CorsRequest> {
  const isProduction = config.nodeEnv === 'production';
  const credentialedOrigins = new Set<string>([
    ...PRODUCTION_CORS_ORIGINS,
    ...parseExtraCorsOrigins(config.corsOriginsEnv),
  ]);
  const nonCredentialedDevOrigins = isProduction
    ? new Set<string>()
    : new Set<string>(getDevCorsOrigins(config.port));

  return (req, callback) => {
    const origin = req.headers.origin;

    if (!origin) {
      // Allow non-browser clients (curl, server-to-server) with no Origin header
      callback(null, buildAllowedCorsOptions(false));
      return;
    }

    if (credentialedOrigins.has(origin)) {
      callback(null, buildAllowedCorsOptions(true));
      return;
    }

    if (nonCredentialedDevOrigins.has(origin)) {
      callback(null, buildAllowedCorsOptions(false));
      return;
    }

    callback(new Error(`CORS origin blocked: ${origin}`));
  };
}
