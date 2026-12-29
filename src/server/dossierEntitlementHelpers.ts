/**
 * ============================================================
 * FILE: src/server/dossierEntitlementHelpers.ts
 * PURPOSE:
 *   Shared pure helpers for extracting dossier entitlement targets across
 *   Planning, PermitWise, and Solar routes, gating Solar SEALED requests,
 *   and verifying atomic subscription export quota deduction.
 *
 * RESPONSIBILITIES:
 *   - Extract canonical parcel/site identifiers (sg26) from route params,
 *     nested PermitWise payloads, and top-level request bodies without allowing
 *     body fields to override authoritative route params.
 *   - Extract dossierProfile from top-level or nested PermitWise payloads.
 *   - Conditionally invoke entitlement middleware on Solar SEALED tier while
 *     leaving PLAIN tier accessible to free authenticated users.
 *   - Enforce SubscriptionStore.recordExportUsage({ allowed }) for
 *     subscription-entitled non-super-admin callers.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts (`dossierEntitlementMiddleware`, PermitWise seal
 *   registration, Solar dossier route) and unit-tested directly without
 *   booting Express or Firebase.
 *
 * KEY ELEMENTS:
 *   - extractDossierEntitlementTarget(req)
 *   - createConditionalSolarEntitlementMiddleware(entitlementMiddleware)
 *   - consumeSubscriptionExportQuota(params)
 *
 * DEPENDENCIES:
 *   - express (RequestHandler type only)
 *   - src/services/commercial/PaymentGatewayService (DossierProfile type only)
 *
 * DATA FLOW:
 *   Input:  Express req (params, body, auth, entitlement flags) and injected
 *           recordExportUsage callback.
 *   Output: Normalized { sg26, profile }, conditional Express middleware, or
 *           quota deduction outcome { allowed, remaining, deducted }.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial extraction to reuse and harden dossierEntitlementMiddleware
 *     across PermitWise seal registration, PermitWise reassessment, and Solar SEALED routes.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { DossierProfile } from '../services/commercial/PaymentGatewayService.js';

export interface DossierEntitlementTarget {
  sg26?: string;
  profile: DossierProfile;
}

function firstNonEmptyString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return undefined;
}

/**
 * Extracts parcel identifier and dossier profile for entitlement resolution.
 * Route parameter `:sg26` takes precedence over body fields so a caller cannot
 * spoof `req.body.sg26` to match a per-parcel token for a different parcel.
 */
export function extractDossierEntitlementTarget(req: {
  params?: Record<string, unknown>;
  body?: Record<string, any>;
}): DossierEntitlementTarget {
  const sg26 = firstNonEmptyString(
    req.params?.sg26,
    req.body?.dossierPayload?.property?.sg26Code,
    req.body?.sg26,
    req.body?.parcelId,
    req.body?.siteId,
  );

  const profile = (firstNonEmptyString(
    req.body?.profile,
    req.body?.dossierProfile,
    req.body?.dossierPayload?.dossierProfile,
  ) || 'TIER_1_FACTUAL') as DossierProfile;

  return { sg26, profile };
}

/**
 * Normalizes a Solar dossier request tier. Only explicit 'SEALED' (case-insensitive)
 * triggers paywall/sealing; all other values (including omitted) resolve to 'PLAIN'.
 */
export function normalizeSolarDossierTier(rawTier: unknown): 'PLAIN' | 'SEALED' {
  if (typeof rawTier === 'string' && rawTier.trim().toUpperCase() === 'SEALED') {
    return 'SEALED';
  }
  return 'PLAIN';
}

/**
 * Conditionally runs `entitlementMiddleware` on POST /api/solar/reports/dossier
 * when `req.body.tier === 'SEALED'`, allowing `tier: 'PLAIN'` for free users.
 */
export function createConditionalSolarEntitlementMiddleware(
  entitlementMiddleware: RequestHandler,
): RequestHandler {
  return (req, res, next) => {
    if (normalizeSolarDossierTier(req.body?.tier) === 'SEALED') {
      return entitlementMiddleware(req, res, next);
    }
    return next();
  };
}

export interface ConsumeExportQuotaParams {
  isSuperAdmin: boolean;
  isTokenEntitled: boolean;
  tenantId: string | null;
  recordExportUsage: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
}

export interface ConsumeExportQuotaResult {
  allowed: boolean;
  remaining: number;
  deducted: boolean;
}

/**
 * Atomically consumes one export credit for subscription-entitled non-super-admin
 * callers and surfaces `{ allowed: false }` when the quota is exhausted.
 */
export async function consumeSubscriptionExportQuota(
  params: ConsumeExportQuotaParams,
): Promise<ConsumeExportQuotaResult> {
  if (params.isSuperAdmin || params.isTokenEntitled) {
    return { allowed: true, remaining: Number.POSITIVE_INFINITY, deducted: false };
  }
  const cleanTenantId = typeof params.tenantId === 'string' ? params.tenantId.trim() : '';
  if (!cleanTenantId) {
    return { allowed: false, remaining: 0, deducted: false };
  }
  const usage = await params.recordExportUsage(cleanTenantId);
  return {
    allowed: usage.allowed,
    remaining: usage.remaining,
    deducted: usage.allowed,
  };
}
