/**
 * ============================================================
 * FILE: src/services/permitwise/permitwiseRouteAuth.ts
 * PURPOSE:
 *   Shared Bearer authentication resolver for PermitWise Express route
 *   handlers, eliminating duplicated inline token-verification logic
 *   while preserving per-route HTTP response contracts.
 *
 * RESPONSIBILITIES:
 *   - Reuse verified Express middleware identity from req.auth.decodedToken.uid
 *   - Delegate Bearer token parsing to extractBearerToken in src/server/authGuard.ts
 *   - Verify Bearer tokens via injected deps.verifyToken or deps.adminApp
 *   - Support both fail-closed required mode and guest-fallback optional mode
 *   - Preserve route-specific HTTP status codes, success fields, error codes, and messages
 *
 * ARCHITECTURE ROLE:
 *   Shared route-boundary auth helper consumed by PermitFeasibilityService,
 *   DepartureDeltaService, StatutoryHardBlockerService, OpportunityScoringService,
 *   and ConsentPrerequisiteService.
 *
 * KEY ELEMENTS:
 *   - PermitwiseRouteAuthRequest, PermitwiseRouteAuthResponse, PermitwiseRouteAuthDeps
 *   - PermitwiseAuthErrorResponse, PermitwiseRouteAuthOptions, PermitwiseRouteAuthResult
 *   - resolvePermitwiseRouteAuth
 *
 * DEPENDENCIES:
 *   - express (type-only Request import)
 *   - ../../server/authGuard (extractBearerToken)
 *
 * DATA FLOW:
 *   Input: Route req/res objects, optional auth deps, and mode/response options
 *   Output: { ok, authenticated, uid? }; writes configured HTTP error response when ok is false
 *
 * CHANGE NOTES:
 *   - Normalizes both lowercase `authorization` and capitalized `Authorization`
 *     headers before delegating to `extractBearerToken` so direct handler tests work.
 *   - Checks `req.auth?.decodedToken?.uid` first so routes behind Express `requireAuth`
 *     middleware do not re-verify already-verified ID tokens.
 *   - Requires a non-empty string `uid` on verified principals in both modes.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase initialization so Node unit tests
 *     can import and exercise it without credentials.
 *   - Never log raw Bearer tokens or link private parcel identifiers to principal UIDs.
 * ============================================================
 */

import type { Request } from 'express';
import { extractBearerToken } from '../../server/authGuard';

export interface PermitwiseRouteAuthRequest {
  headers?: Record<string, string | string[] | undefined>;
  auth?: {
    decodedToken?: { uid?: unknown };
    identity?: unknown;
  };
}

export interface PermitwiseRouteAuthResponse {
  status: (code: number) => {
    json: (body: Record<string, unknown>) => unknown;
  };
  json?: (body: Record<string, unknown>) => unknown;
}

export interface PermitwiseVerifiedPrincipal {
  uid?: unknown;
  [key: string]: unknown;
}

export interface PermitwiseRouteAuthDeps {
  verifyToken?: (token: string) => Promise<PermitwiseVerifiedPrincipal | null | undefined>;
  adminAuth?: {
    verifyIdToken: (token: string) => Promise<PermitwiseVerifiedPrincipal | null | undefined>;
  } | null;
  adminApp?: {
    auth: () => {
      verifyIdToken: (token: string) => Promise<PermitwiseVerifiedPrincipal | null | undefined>;
    };
  };
}

export interface PermitwiseAuthErrorResponse {
  status?: number;
  code?: string;
  error: string;
}

export interface PermitwiseRouteAuthOptions {
  /** 'required' fails closed on missing/unconfigured auth; 'optional' falls back to guest view. */
  mode: 'required' | 'optional';
  /** Whether to include `success: false` in error JSON bodies. Defaults to true. */
  includeSuccessField?: boolean;
  /** Optional console.warn message emitted in optional mode when a token is sent without auth deps. */
  unconfiguredGuestWarning?: string;
  /** Per-branch error response overrides to preserve existing route HTTP contracts. */
  responses?: {
    missingToken?: PermitwiseAuthErrorResponse;
    invalidToken?: PermitwiseAuthErrorResponse;
    verifyTokenFailed?: PermitwiseAuthErrorResponse;
    invalidAdminToken?: PermitwiseAuthErrorResponse;
    verifyAdminTokenFailed?: PermitwiseAuthErrorResponse;
    unconfiguredProvider?: PermitwiseAuthErrorResponse;
  };
}

export interface PermitwiseRouteAuthResult {
  /** True if the handler may proceed; false if an error response has already been sent. */
  ok: boolean;
  /** True when a verified non-empty principal UID was established. */
  authenticated: boolean;
  /** Verified principal UID when authenticated; undefined in guest-fallback mode or on failure. */
  uid?: string;
}

const DEFAULT_MISSING_TOKEN: Required<PermitwiseAuthErrorResponse> = {
  status: 401,
  code: 'UNAUTHENTICATED',
  error: 'Authentication required. Missing or malformed Bearer authorization token.',
};

const DEFAULT_INVALID_TOKEN: Required<PermitwiseAuthErrorResponse> = {
  status: 401,
  code: 'UNAUTHENTICATED',
  error: 'Invalid or expired Bearer authentication token',
};

const DEFAULT_UNCONFIGURED_PROVIDER: Required<PermitwiseAuthErrorResponse> = {
  status: 500,
  code: 'AUTH_PROVIDER_UNAVAILABLE',
  error: 'Auth provider unavailable. Verification dependencies not configured.',
};

function sendAuthError(
  res: PermitwiseRouteAuthResponse,
  spec: PermitwiseAuthErrorResponse,
  fallback: Required<PermitwiseAuthErrorResponse>,
  includeSuccessField: boolean
): PermitwiseRouteAuthResult {
  const status = spec.status ?? fallback.status;
  const code = spec.code ?? fallback.code;
  const body: Record<string, unknown> = includeSuccessField
    ? { success: false, error: spec.error, code }
    : { error: spec.error, code };
  res.status(status).json(body);
  return { ok: false, authenticated: false };
}

function extractNonEmptyUid(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

async function resolvePrincipalFromToken(
  bearerToken: string,
  res: PermitwiseRouteAuthResponse,
  deps: PermitwiseRouteAuthDeps | undefined,
  options: PermitwiseRouteAuthOptions,
  includeSuccessField: boolean
): Promise<PermitwiseRouteAuthResult> {
  const invalidTokenSpec = options.responses?.invalidToken ?? DEFAULT_INVALID_TOKEN;
  const verifyTokenFailedSpec = options.responses?.verifyTokenFailed ?? invalidTokenSpec;
  const invalidAdminTokenSpec = options.responses?.invalidAdminToken ?? invalidTokenSpec;
  const verifyAdminTokenFailedSpec =
    options.responses?.verifyAdminTokenFailed ?? verifyTokenFailedSpec;

  // 3. Verify via injected verifyToken callback
  if (deps?.verifyToken) {
    try {
      const user = await deps.verifyToken(bearerToken);
      const uid = extractNonEmptyUid(user?.uid);
      if (!uid) {
        return sendAuthError(res, invalidTokenSpec, DEFAULT_INVALID_TOKEN, includeSuccessField);
      }
      return { ok: true, authenticated: true, uid };
    } catch {
      return sendAuthError(res, verifyTokenFailedSpec, DEFAULT_INVALID_TOKEN, includeSuccessField);
    }
  }

  // 4. Verify via injected Firebase Admin Auth (modular) or legacy Admin App instance
  const adminVerifier = deps?.adminAuth ?? deps?.adminApp?.auth();
  if (adminVerifier) {
    try {
      const decoded = await adminVerifier.verifyIdToken(bearerToken);
      const uid = extractNonEmptyUid(decoded?.uid);
      if (!uid) {
        return sendAuthError(
          res,
          invalidAdminTokenSpec,
          DEFAULT_INVALID_TOKEN,
          includeSuccessField
        );
      }
      return { ok: true, authenticated: true, uid };
    } catch {
      return sendAuthError(
        res,
        verifyAdminTokenFailedSpec,
        DEFAULT_INVALID_TOKEN,
        includeSuccessField
      );
    }
  }

  // 5. Auth provider unconfigured
  if (options.mode === 'optional') {
    if (options.unconfiguredGuestWarning) {
      console.warn(options.unconfiguredGuestWarning);
    }
    return { ok: true, authenticated: false };
  }

  return sendAuthError(
    res,
    options.responses?.unconfiguredProvider ?? DEFAULT_UNCONFIGURED_PROVIDER,
    DEFAULT_UNCONFIGURED_PROVIDER,
    includeSuccessField
  );
}

/**
 * Resolves authentication for a PermitWise route handler.
 * Checks middleware-populated `req.auth.decodedToken.uid` first, then falls back
 * to Bearer token extraction via `extractBearerToken` and verification via
 * `deps.verifyToken`, `deps.adminAuth.verifyIdToken`, or `deps.adminApp.auth().verifyIdToken`.
 */
export async function resolvePermitwiseRouteAuth(
  req: PermitwiseRouteAuthRequest,
  res: PermitwiseRouteAuthResponse,
  deps: PermitwiseRouteAuthDeps | undefined,
  options: PermitwiseRouteAuthOptions
): Promise<PermitwiseRouteAuthResult> {
  const includeSuccessField = options.includeSuccessField ?? true;

  // 1. Reuse already-verified Express requireAuth middleware identity when present
  const middlewareUid = extractNonEmptyUid(req.auth?.decodedToken?.uid);
  if (middlewareUid) {
    return { ok: true, authenticated: true, uid: middlewareUid };
  }

  // 2. Extract Bearer token via shared authGuard helper (accepting Authorization or authorization)
  const rawAuthHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const bearerToken = extractBearerToken({
    headers: {
      authorization: typeof rawAuthHeader === 'string' ? rawAuthHeader : undefined,
    },
  } as Request);

  if (!bearerToken) {
    if (options.mode === 'optional') {
      return { ok: true, authenticated: false };
    }
    return sendAuthError(
      res,
      options.responses?.missingToken ?? DEFAULT_MISSING_TOKEN,
      DEFAULT_MISSING_TOKEN,
      includeSuccessField
    );
  }

  return resolvePrincipalFromToken(bearerToken, res, deps, options, includeSuccessField);
}
