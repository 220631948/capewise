/**
 * ============================================================
 * FILE: src/services/permitwise/permitwiseRouteAuth.ts
 * PURPOSE:
 *   Centralized Bearer authentication resolver for PermitWise HTTP route
 *   handlers, supporting both fail-closed required authentication and
 *   optional guest-fallback mode while preserving per-route response contracts.
 *
 * RESPONSIBILITIES:
 *   - Reuse verified Express middleware identity (req.auth.decodedToken.uid)
 *     without re-verifying Bearer tokens
 *   - Delegate Bearer Authorization header parsing to extractBearerToken
 *     in src/server/authGuard.ts
 *   - Verify Bearer tokens via injected deps.verifyToken or deps.adminApp
 *     and require a non-empty principal uid
 *   - Preserve exact per-handler HTTP status codes, success field presence,
 *     error codes, and error messages across all five PermitWise routes
 *
 * ARCHITECTURE ROLE:
 *   Shared route-boundary auth helper consumed by PermitFeasibilityService,
 *   DepartureDeltaService, StatutoryHardBlockerService, OpportunityScoringService,
 *   and ConsentPrerequisiteService.
 *
 * KEY ELEMENTS:
 *   - PermitwiseRouteAuthMode, PermitwiseRouteAuthRequest, PermitwiseRouteAuthResponse
 *   - PermitwiseRouteAuthDeps, PermitwiseRouteAuthMessages, PermitwiseRouteAuthOptions
 *   - PermitwiseRouteAuthResult
 *   - resolvePermitwiseRouteAuth
 *
 * DEPENDENCIES:
 *   - express (type-only Request import)
 *   - ../../server/authGuard (extractBearerToken)
 *
 * DATA FLOW:
 *   Input:  Express-like req/res objects, injected auth deps, and route contract options
 *   Output: PermitwiseRouteAuthResult ({ handled, isAuthenticated, uid }); writes
 *           401/500 JSON error response to res when handled is true
 *
 * CHANGE NOTES:
 *   - Normalizes req.headers.authorization and req.headers.Authorization before
 *     delegating to extractBearerToken so direct unit-test invocations with
 *     either header casing or omitted headers work identically.
 *   - Optional mode falls back to guest view when no token or no auth provider
 *     is configured, but still returns HTTP 401 UNAUTHENTICATED when a supplied
 *     Bearer token fails verification.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase initialization so Node unit
 *     tests can import it without credentials.
 *   - Never log raw Bearer tokens or link private parcels with principal UIDs.
 * ============================================================
 */

import type { Request } from 'express';
import { extractBearerToken } from '../../server/authGuard';

export type PermitwiseRouteAuthMode = 'required' | 'optional';

export interface PermitwiseRouteAuthRequest {
  headers?: Record<string, string | string[] | undefined>;
  auth?: { decodedToken?: { uid?: unknown }; identity?: unknown };
}

export interface PermitwiseRouteAuthResponse {
  status: (code: number) => {
    json: (body: unknown) => unknown;
  };
  json?: (body: unknown) => unknown;
}

export interface PermitwiseRouteAuthDeps {
  verifyToken?: (token: string) => Promise<{ uid?: unknown; [key: string]: unknown } | null>;
  adminApp?: {
    auth: () => {
      verifyIdToken: (token: string) => Promise<{ uid?: unknown; [key: string]: unknown } | null>;
    };
  };
}

export interface PermitwiseRouteAuthMessages {
  missingToken?: string;
  invalidPrincipal?: string;
  verificationFailed?: string;
  adminInvalidPrincipal?: string;
  adminVerificationFailed?: string;
  unconfigured?: string;
}

export interface PermitwiseRouteAuthOptions {
  mode: PermitwiseRouteAuthMode;
  includeSuccessField?: boolean;
  unconfiguredStatus?: number;
  unconfiguredCode?: string;
  unconfiguredGuestWarning?: string;
  messages?: PermitwiseRouteAuthMessages;
}

export interface PermitwiseRouteAuthResult {
  handled: boolean;
  isAuthenticated: boolean;
  uid?: string;
}

const DEFAULT_MISSING_TOKEN_ERROR =
  'Authentication required. Missing or malformed Bearer authorization token.';
const DEFAULT_INVALID_TOKEN_ERROR =
  'Invalid or expired Bearer authentication token';
const DEFAULT_UNCONFIGURED_ERROR =
  'Auth provider unavailable. Verification dependencies not configured.';

function sendAuthError(
  res: PermitwiseRouteAuthResponse,
  status: number,
  code: string,
  error: string,
  includeSuccessField: boolean
): PermitwiseRouteAuthResult {
  const payload = includeSuccessField
    ? { success: false, error, code }
    : { error, code };
  res.status(status).json(payload);
  return { handled: true, isAuthenticated: false };
}

function extractVerifiedUid(principal: unknown): string | undefined {
  const uid = (principal as { uid?: unknown } | null | undefined)?.uid;
  return typeof uid === 'string' && uid.trim() ? uid : undefined;
}

/**
 * Resolves Bearer authentication for a PermitWise route handler.
 *
 * Checks `req.auth?.decodedToken?.uid` first so requests already authenticated
 * by Express `requireAuth` middleware are not re-verified. Otherwise extracts
 * the Bearer token via `extractBearerToken` and verifies it using
 * `deps?.verifyToken` or `deps?.adminApp.auth().verifyIdToken`.
 */
export async function resolvePermitwiseRouteAuth(
  req: PermitwiseRouteAuthRequest,
  res: PermitwiseRouteAuthResponse,
  deps: PermitwiseRouteAuthDeps | undefined,
  options: PermitwiseRouteAuthOptions
): Promise<PermitwiseRouteAuthResult> {
  const middlewareUid = req.auth?.decodedToken?.uid;
  if (typeof middlewareUid === 'string' && middlewareUid.trim()) {
    return {
      handled: false,
      isAuthenticated: true,
      uid: middlewareUid,
    };
  }

  const includeSuccessField = options.includeSuccessField ?? true;
  const messages = options.messages ?? {};
  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const bearerToken = extractBearerToken({
    headers: { authorization: authHeader },
  } as Request);

  if (!bearerToken) {
    if (options.mode === 'optional') {
      return { handled: false, isAuthenticated: false };
    }
    return sendAuthError(
      res,
      401,
      'UNAUTHENTICATED',
      messages.missingToken ?? DEFAULT_MISSING_TOKEN_ERROR,
      includeSuccessField
    );
  }

  const invalidPrincipalError =
    messages.invalidPrincipal ?? DEFAULT_INVALID_TOKEN_ERROR;
  const verificationFailedError =
    messages.verificationFailed ?? invalidPrincipalError;

  if (deps?.verifyToken) {
    try {
      const user = await deps.verifyToken(bearerToken);
      const uid = extractVerifiedUid(user);
      if (!uid) {
        return sendAuthError(
          res,
          401,
          'UNAUTHENTICATED',
          invalidPrincipalError,
          includeSuccessField
        );
      }
      return { handled: false, isAuthenticated: true, uid };
    } catch {
      return sendAuthError(
        res,
        401,
        'UNAUTHENTICATED',
        verificationFailedError,
        includeSuccessField
      );
    }
  }

  if (deps?.adminApp) {
    try {
      const decoded = await deps.adminApp.auth().verifyIdToken(bearerToken);
      const uid = extractVerifiedUid(decoded);
      if (!uid) {
        return sendAuthError(
          res,
          401,
          'UNAUTHENTICATED',
          messages.adminInvalidPrincipal ?? invalidPrincipalError,
          includeSuccessField
        );
      }
      return { handled: false, isAuthenticated: true, uid };
    } catch {
      return sendAuthError(
        res,
        401,
        'UNAUTHENTICATED',
        messages.adminVerificationFailed ?? verificationFailedError,
        includeSuccessField
      );
    }
  }

  if (options.mode === 'optional') {
    if (options.unconfiguredGuestWarning) {
      console.warn(options.unconfiguredGuestWarning);
    }
    return { handled: false, isAuthenticated: false };
  }

  return sendAuthError(
    res,
    options.unconfiguredStatus ?? 500,
    options.unconfiguredCode ?? 'AUTH_PROVIDER_UNAVAILABLE',
    messages.unconfigured ?? DEFAULT_UNCONFIGURED_ERROR,
    includeSuccessField
  );
}
