/**
 * ============================================================
 * FILE: src/server/middleware/requireAuthorizedTenant.ts
 * PURPOSE:
 *   Centralized Express middleware factory and shared resolution core
 *   for tenant authorization on authenticated API routes.
 *
 * RESPONSIBILITIES:
 *   - Validate tenant path segments via shared isValidTenantSegment
 *   - Resolve and authorize the target tenantId from verified req.auth.identity
 *     and a route-configured requested tenant source (query, body, header)
 *   - Enforce strict cross-tenant isolation for non-super-admin callers
 *   - Support explicit per-route validator, super-admin fallback tenant,
 *     claim trimming, pre-cross-tenant requested-tenant validation, and
 *     custom HTTP error envelope formatting
 *   - Attach the verified tenantId to res.locals.authorizedTenantId on success
 *
 * ARCHITECTURE ROLE:
 *   Mounted after requireAuth() / adminRequireRole() in server.ts and
 *   src/server/routes/surveyRoutes.ts, and invoked via its shared resolution
 *   core by factory-exported handlers in apiKeysRoutes.ts, quotaUsageRoutes.ts,
 *   and tenantOverlayRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - isValidTenantSegment
 *   - resolveAuthorizedTenantCore
 *   - createRequireAuthorizedTenant
 *   - getAuthorizedTenantId
 *
 * DEPENDENCIES:
 *   - express (type imports only; erased at runtime)
 *   - ../authGuard.ts (type imports only)
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';

export type TenantAuthFailureReason =
  | 'unauthenticated'
  | 'missing_tenant'
  | 'invalid_tenant'
  | 'cross_tenant';

export interface TenantAuthFailureContext {
  reason: TenantAuthFailureReason;
  isSuperAdmin: boolean;
  requestedTenant: string | null;
  claimTenant: string | null;
  candidateTenant: string | null;
}

export interface TenantAuthErrorResponse {
  status: number;
  body: Record<string, unknown>;
}

export type TenantResolutionResult =
  | { ok: true; tenantId: string; identity: RequesterIdentity }
  | { ok: false; failure: TenantAuthFailureContext };

export interface ResolveAuthorizedTenantOptions {
  validator?: (tenantId: string) => boolean;
  superAdminFallbackTenantId?: string;
  trimClaimTenant?: boolean;
  trimRequestedTenant?: boolean;
  validateRequestedBeforeCrossTenant?: boolean;
}

export interface RequireAuthorizedTenantOptions extends ResolveAuthorizedTenantOptions {
  extractRequestedTenant: (req: Request) => unknown;
  formatError: (context: TenantAuthFailureContext) => TenantAuthErrorResponse;
}

/**
 * Shared Firestore / path segment validator for tenant IDs used by
 * API key and quota usage routes.
 */
export function isValidTenantSegment(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !value.includes('/');
}

/**
 * Shared pure tenant authorization resolution core.
 * Evaluates verified identity claims against an optional requested tenant ID
 * according to explicit per-route options.
 */
export function resolveAuthorizedTenantCore(
  identity: RequesterIdentity | null | undefined,
  requestedTenantRaw: unknown,
  options: ResolveAuthorizedTenantOptions = {},
): TenantResolutionResult {
  const {
    validator,
    superAdminFallbackTenantId,
    trimClaimTenant = false,
    trimRequestedTenant = true,
    validateRequestedBeforeCrossTenant = false,
  } = options;

  if (!identity) {
    return {
      ok: false,
      failure: {
        reason: 'unauthenticated',
        isSuperAdmin: false,
        requestedTenant: null,
        claimTenant: null,
        candidateTenant: null,
      },
    };
  }

  const rawRequested = typeof requestedTenantRaw === 'string' ? requestedTenantRaw : '';
  const requestedTenant = trimRequestedTenant ? rawRequested.trim() : rawRequested;
  const rawClaim = typeof identity.tenantId === 'string' ? identity.tenantId : '';
  const claimTenant = trimClaimTenant ? rawClaim.trim() : rawClaim;

  if (validateRequestedBeforeCrossTenant) {
    if (requestedTenant) {
      if (validator && !validator(requestedTenant)) {
        return {
          ok: false,
          failure: {
            reason: 'invalid_tenant',
            isSuperAdmin: identity.isSuperAdmin,
            requestedTenant,
            claimTenant: claimTenant || null,
            candidateTenant: requestedTenant,
          },
        };
      }
      if (!identity.isSuperAdmin && requestedTenant !== claimTenant) {
        return {
          ok: false,
          failure: {
            reason: 'cross_tenant',
            isSuperAdmin: false,
            requestedTenant,
            claimTenant: claimTenant || null,
            candidateTenant: requestedTenant,
          },
        };
      }
      return { ok: true, tenantId: requestedTenant, identity };
    }

    const candidate = identity.isSuperAdmin
      ? (claimTenant || superAdminFallbackTenantId || '')
      : claimTenant;
    if (!candidate) {
      return {
        ok: false,
        failure: {
          reason: 'missing_tenant',
          isSuperAdmin: identity.isSuperAdmin,
          requestedTenant: null,
          claimTenant: claimTenant || null,
          candidateTenant: null,
        },
      };
    }
    if (validator && !validator(candidate)) {
      return {
        ok: false,
        failure: {
          reason: 'invalid_tenant',
          isSuperAdmin: identity.isSuperAdmin,
          requestedTenant: null,
          claimTenant: claimTenant || null,
          candidateTenant: candidate,
        },
      };
    }
    return { ok: true, tenantId: candidate, identity };
  }

  if (identity.isSuperAdmin) {
    const candidate = requestedTenant || claimTenant || superAdminFallbackTenantId || '';
    if (!candidate) {
      return {
        ok: false,
        failure: {
          reason: 'missing_tenant',
          isSuperAdmin: true,
          requestedTenant: requestedTenant || null,
          claimTenant: claimTenant || null,
          candidateTenant: null,
        },
      };
    }
    if (validator && !validator(candidate)) {
      return {
        ok: false,
        failure: {
          reason: 'invalid_tenant',
          isSuperAdmin: true,
          requestedTenant: requestedTenant || null,
          claimTenant: claimTenant || null,
          candidateTenant: candidate,
        },
      };
    }
    return { ok: true, tenantId: candidate, identity };
  }

  if (!claimTenant) {
    return {
      ok: false,
      failure: {
        reason: 'missing_tenant',
        isSuperAdmin: false,
        requestedTenant: requestedTenant || null,
        claimTenant: null,
        candidateTenant: null,
      },
    };
  }

  if (requestedTenant && requestedTenant !== claimTenant) {
    return {
      ok: false,
      failure: {
        reason: 'cross_tenant',
        isSuperAdmin: false,
        requestedTenant,
        claimTenant,
        candidateTenant: requestedTenant,
      },
    };
  }

  if (validator && !validator(claimTenant)) {
    return {
      ok: false,
      failure: {
        reason: 'invalid_tenant',
        isSuperAdmin: false,
        requestedTenant: requestedTenant || null,
        claimTenant,
        candidateTenant: claimTenant,
      },
    };
  }

  return { ok: true, tenantId: claimTenant, identity };
}

/**
 * Express middleware factory that resolves and authorizes the target tenant ID,
 * stores it on res.locals.authorizedTenantId, and calls next() on success.
 * On failure, writes the route-configured HTTP status and JSON body.
 */
export function createRequireAuthorizedTenant(
  options: RequireAuthorizedTenantOptions,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const identity = (req as Partial<AuthedRequest>).auth?.identity;
    const requestedTenantRaw = options.extractRequestedTenant(req);
    const result = resolveAuthorizedTenantCore(identity, requestedTenantRaw, options);

    if ('failure' in result) {
      const errorResponse = options.formatError(result.failure);
      res.status(errorResponse.status).json(errorResponse.body);
      return;
    }

    if (!res.locals) {
      (res as Response & { locals: Record<string, unknown> }).locals = {};
    }
    res.locals.authorizedTenantId = result.tenantId;
    next();
  };
}

/**
 * Reads the verified tenantId attached by createRequireAuthorizedTenant.
 */
export function getAuthorizedTenantId(res: Response): string {
  const tenantId = res.locals?.authorizedTenantId;
  if (typeof tenantId !== 'string' || !tenantId) {
    throw new Error(
      'authorizedTenantId missing from res.locals; mount createRequireAuthorizedTenant before this handler.',
    );
  }
  return tenantId;
}
