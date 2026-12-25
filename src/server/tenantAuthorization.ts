/**
 * ============================================================
 * FILE: src/server/tenantAuthorization.ts
 * PURPOSE:
 *   Pure, side-effect-free tenant authorization helper shared across
 *   Express route modules and server.ts handlers to resolve the
 *   authorized tenantId from verified identity claims and optional
 *   caller-supplied tenant overrides.
 *
 * RESPONSIBILITIES:
 *   - Validate Firestore/path-safe tenant ID segments via isValidTenantSegment
 *   - Resolve target tenantId for super-admin and standard callers via
 *     resolveTenantAccess with explicit validation, trimming, and fallback flags
 *   - Return a typed discriminated union so each route preserves its own
 *     HTTP status codes and JSON error envelopes
 *
 * ARCHITECTURE ROLE:
 *   Shared pure authorization primitive consumed by apiKeysRoutes.ts,
 *   quotaUsageRoutes.ts, tenantOverlayRoutes.ts, surveyRoutes.ts, and
 *   server.ts. Contains no Express runtime imports or Firebase Admin
 *   initialization so unit tests execute with zero side effects.
 *
 * KEY ELEMENTS:
 *   - isValidTenantSegment
 *   - TenantAccessFailureReason, TenantAccessResult, ResolveTenantAccessOptions
 *   - resolveTenantAccess
 *
 * DEPENDENCIES:
 *   - ./authGuard.ts (RequesterIdentity type import only; erased at runtime)
 *
 * DATA FLOW:
 *   Input: verified RequesterIdentity (or null/undefined), raw requestedTenantId,
 *          and route-specific ResolveTenantAccessOptions
 *   Output: { ok: true, tenantId } or { ok: false, reason }
 *
 * AI AGENT NOTES:
 *   - Keep this module free of Express runtime imports and Firebase Admin SDK
 *     initialization.
 *   - Do not hardcode a default super-admin fallback tenant here; callers that
 *     require a fallback must pass superAdminFallbackTenantId explicitly.
 * ============================================================
 */

import type { RequesterIdentity } from './authGuard.ts';

export type TenantAccessFailureReason =
  | 'missing_identity'
  | 'missing_tenant'
  | 'invalid_requested_tenant'
  | 'invalid_tenant'
  | 'cross_tenant';

export type TenantAccessResult =
  { ok: true; tenantId: string } | { ok: false; reason: TenantAccessFailureReason };

export interface ResolveTenantAccessOptions {
  /** Optional route-specific format validator for resolved/requested tenant IDs. */
  validator?: (tenantId: string) => boolean;
  /** Optional fallback tenantId used only for super-admins when requested and claim tenants are absent. */
  superAdminFallbackTenantId?: string | null;
  /** Trim identity.tenantId before comparison/validation (defaults to true). */
  trimClaimTenant?: boolean;
  /** Trim requestedTenantId before comparison/validation (defaults to true). */
  trimRequestedTenant?: boolean;
  /**
   * When true, a non-empty requestedTenantId is validated before cross-tenant
   * comparison and before falling back to identity.tenantId.
   */
  validateRequestedBeforeCrossTenant?: boolean;
}

/**
 * Validates a single path/document ID segment: non-empty, at most 128 characters,
 * and free of forward slashes.
 */
export function isValidTenantSegment(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !value.includes('/');
}

/**
 * Resolves the authorized tenantId for a verified requester identity and an
 * optional caller-supplied requestedTenantId.
 */
export function resolveTenantAccess(
  identity: Pick<RequesterIdentity, 'isSuperAdmin' | 'tenantId'> | null | undefined,
  requestedTenantId: unknown,
  options: ResolveTenantAccessOptions = {}
): TenantAccessResult {
  if (!identity) {
    return { ok: false, reason: 'missing_identity' };
  }

  const {
    validator,
    superAdminFallbackTenantId,
    trimClaimTenant = true,
    trimRequestedTenant = true,
    validateRequestedBeforeCrossTenant = false,
  } = options;

  const requestedTenant =
    typeof requestedTenantId === 'string'
      ? trimRequestedTenant
        ? requestedTenantId.trim()
        : requestedTenantId
      : '';

  const claimTenant =
    typeof identity.tenantId === 'string'
      ? trimClaimTenant
        ? identity.tenantId.trim()
        : identity.tenantId
      : '';

  if (validateRequestedBeforeCrossTenant && requestedTenant) {
    if (validator && !validator(requestedTenant)) {
      return { ok: false, reason: 'invalid_requested_tenant' };
    }
    if (!identity.isSuperAdmin && requestedTenant !== claimTenant) {
      return { ok: false, reason: 'cross_tenant' };
    }
    return { ok: true, tenantId: requestedTenant };
  }

  if (identity.isSuperAdmin) {
    const fallback =
      typeof superAdminFallbackTenantId === 'string' ? superAdminFallbackTenantId : '';
    const candidate = requestedTenant || claimTenant || fallback;
    if (!candidate) {
      return { ok: false, reason: 'missing_tenant' };
    }
    if (validator && !validator(candidate)) {
      return {
        ok: false,
        reason: requestedTenant ? 'invalid_requested_tenant' : 'invalid_tenant',
      };
    }
    return { ok: true, tenantId: candidate };
  }

  if (!claimTenant) {
    return { ok: false, reason: 'missing_tenant' };
  }

  if (requestedTenant && requestedTenant !== claimTenant) {
    return { ok: false, reason: 'cross_tenant' };
  }

  if (validator && !validator(claimTenant)) {
    return { ok: false, reason: 'invalid_tenant' };
  }

  return { ok: true, tenantId: claimTenant };
}
