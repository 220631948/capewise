/**
 * ============================================================
 * FILE: src/server/entitlementGatekeeper.ts
 * PURPOSE:
 *   Unified server-side entitlement gatekeeper with a declarative commercial
 *   route policy registry, fail-closed Firestore availability/timeout checks,
 *   atomic monthly export quota reservation + compensation, and verified
 *   entitlement context propagation for permanent seal writes.
 *
 * RESPONSIBILITIES:
 *   - Register all commercial dossier, reassessment, and seal-minting routes
 *     in a single declarative policy map (COMMERCIAL_ROUTE_POLICIES).
 *   - Fail closed with HTTP 503 ENTITLEMENT_SERVICE_UNAVAILABLE whenever
 *     Firestore is unavailable or times out.
 *   - Delegate commercial entitlement verification to BillingEntitlementResolver
 *     and atomic quota reservation/release to SubscriptionStore.
 *   - Preserve existing HTTP 402 response payloads (QUOTA_EXHAUSTED,
 *     SUBSCRIPTION_INACTIVE, SUBSCRIPTION_REQUIRED, upgradeUrl) so existing
 *     client modals render upgrade prompts unchanged.
 *   - Skip paywall and quota checks for free tiers (e.g. Solar PLAIN) and
 *     skip quota deduction for super_admin and per_parcel_token unlocks.
 *   - Attach a verified entitlement context onto req.entitlementContext with
 *     idempotent commitQuota() and releaseQuota() helpers and a verified
 *     ReportSealStore write context builder.
 *
 * ARCHITECTURE ROLE:
 *   Replaces standalone dossierEntitlementMiddleware and
 *   objectionPackEntitlementMiddleware in server.ts and protects all five
 *   commercial routes consistently.
 *
 * KEY ELEMENTS:
 *   - CommercialRoutePolicyId, CommercialRoutePolicy, COMMERCIAL_ROUTE_POLICIES
 *   - VerifiedEntitlementContext, EntitlementGatekeeperDeps
 *   - createEntitlementGatekeeper, commitEntitlementQuota, releaseEntitlementQuota
 *
 * DEPENDENCIES:
 *   - express (Request, Response, NextFunction, RequestHandler)
 *   - ../services/billing/BillingEntitlementResolver.js
 *   - ../services/billing/SubscriptionStore.js
 *   - ../services/commercial/PaymentGatewayService.js
 *   - ../services/reports/ReportSealStore.js
 *
 * DATA FLOW:
 *   Input: Authenticated Express request + declarative policy ID
 *   Output: Verified req.entitlementContext on next(), or HTTP 402 / 503 JSON error
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unified entitlement gatekeeper with atomic quota
 *     reservation/compensation and fail-closed 503 protection across all five
 *     commercial routes.
 * ============================================================
 */

import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { BillingEntitlementResolver } from '../services/billing/BillingEntitlementResolver.js';
import { SubscriptionStore } from '../services/billing/SubscriptionStore.js';
import type {
  DossierProfile,
  PaymentGatewayService,
} from '../services/commercial/PaymentGatewayService.js';
import {
  ReportSealStore,
  type VerifiedSealEntitlementSource,
  type VerifiedSealWriteContext,
} from '../services/reports/ReportSealStore.js';
export {
  createRequireEntitlement,
  type EntitlementDeps,
  type EntitlementOptions,
} from './requireEntitlement.js';

export type CommercialRoutePolicyId =
  | 'planning_dossier'
  | 'permitwise_dossier_seal'
  | 'solar_sealed_dossier'
  | 'permitwise_reassessment'
  | 'valuation_objection_pack';

export interface CommercialRoutePolicy {
  readonly id: CommercialRoutePolicyId;
  readonly routePath: string;
  readonly featureKey: string;
  readonly reserveQuota: boolean;
  readonly resolveSg26FromSealId?: boolean;
  readonly shouldSkip?: (req: Request) => boolean;
  readonly extractSg26?: (req: Request) => string | undefined;
  readonly extractProfile?: (req: Request) => DossierProfile;
}

const UPGRADE_URL = '/app/settings?tab=billing';
const DEFAULT_FIRESTORE_TIMEOUT_MS = 5000;

function normalizeDossierProfile(raw: unknown, fallback: DossierProfile): DossierProfile {
  if (raw === 'TIER_1_FACTUAL' || raw === 'TIER_2_FEASIBILITY') {
    return raw;
  }
  return fallback;
}

export const COMMERCIAL_ROUTE_POLICIES: Readonly<
  Record<CommercialRoutePolicyId, CommercialRoutePolicy>
> = Object.freeze({
  planning_dossier: {
    id: 'planning_dossier',
    routePath: 'POST /api/planning/dossier/generate',
    featureKey: 'dossier-export',
    reserveQuota: true,
    extractSg26: (req) =>
      typeof req.body?.sg26 === 'string' && req.body.sg26.trim()
        ? req.body.sg26.trim()
        : undefined,
    extractProfile: (req) =>
      normalizeDossierProfile(req.body?.profile ?? req.body?.dossierProfile, 'TIER_1_FACTUAL'),
  },
  permitwise_dossier_seal: {
    id: 'permitwise_dossier_seal',
    routePath: 'POST /api/permitwise/parcels/:sg26/dossier',
    featureKey: 'dossier-export',
    reserveQuota: true,
    extractSg26: (req) => {
      const paramSg26 = typeof req.params?.sg26 === 'string' ? req.params.sg26.trim() : '';
      const payloadSg26 =
        typeof req.body?.dossierPayload?.property?.sg26Code === 'string'
          ? req.body.dossierPayload.property.sg26Code.trim()
          : '';
      const resolved = (paramSg26 || payloadSg26).toUpperCase();
      return resolved || undefined;
    },
    extractProfile: (req) =>
      normalizeDossierProfile(
        req.body?.dossierPayload?.dossierProfile ?? req.body?.profile,
        'TIER_2_FEASIBILITY'
      ),
  },
  solar_sealed_dossier: {
    id: 'solar_sealed_dossier',
    routePath: 'POST /api/solar/reports/dossier',
    featureKey: 'dossier-export',
    reserveQuota: true,
    shouldSkip: (req) => String(req.body?.tier || 'PLAIN').trim().toUpperCase() !== 'SEALED',
    extractSg26: (req) => {
      const rawSg26 = typeof req.body?.sg26 === 'string' ? req.body.sg26.trim() : '';
      const rawSiteId = typeof req.body?.siteId === 'string' ? req.body.siteId.trim() : '';
      return rawSg26 || rawSiteId || undefined;
    },
    extractProfile: (req) =>
      normalizeDossierProfile(req.body?.profile, 'TIER_2_FEASIBILITY'),
  },
  permitwise_reassessment: {
    id: 'permitwise_reassessment',
    routePath: 'POST /api/permitwise/dossiers/:sealId/reassess',
    featureKey: 'dossier-reassessment',
    reserveQuota: true,
    resolveSg26FromSealId: true,
    extractSg26: (req) =>
      typeof req.body?.sg26 === 'string' && req.body.sg26.trim()
        ? req.body.sg26.trim()
        : undefined,
    extractProfile: (req) =>
      normalizeDossierProfile(req.body?.profile, 'TIER_1_FACTUAL'),
  },
  valuation_objection_pack: {
    id: 'valuation_objection_pack',
    routePath: 'POST /api/valuation/appeal/generate-packet',
    featureKey: 'objection-pack',
    reserveQuota: true,
    extractSg26: (req) => {
      const rawSg26 = typeof req.body?.sg26 === 'string' ? req.body.sg26.trim() : '';
      const rawParcelId = typeof req.body?.parcelId === 'string' ? req.body.parcelId.trim() : '';
      return rawSg26 || rawParcelId || undefined;
    },
    extractProfile: (req) =>
      normalizeDossierProfile(req.body?.profile, 'TIER_2_FEASIBILITY'),
  },
});

export interface VerifiedEntitlementContext {
  readonly verified: true;
  readonly policyId: CommercialRoutePolicyId;
  readonly tenantId: string;
  readonly uid: string;
  readonly isSuperAdmin: boolean;
  readonly entitlementSource: VerifiedSealEntitlementSource;
  readonly quotaReserved: boolean;
  readonly quotaCommitted: boolean;
  readonly token?: string;
  toSealWriteContext: (overrideTenantIdForSuperAdmin?: string) => VerifiedSealWriteContext;
  commitQuota: () => void;
  releaseQuota: () => Promise<void>;
}

export interface EntitlementGatekeeperDeps {
  getDb: () => unknown;
  getPaymentGatewayService?: (db: unknown) => PaymentGatewayService | null;
  firestoreTimeoutMs?: number;
}

interface AuthedGatekeeperRequest extends Request {
  auth?: {
    uid?: unknown;
    email?: unknown;
    decodedToken?: { uid?: unknown; email?: unknown };
    identity?: {
      uid?: unknown;
      email?: unknown;
      tenantId?: unknown;
      role?: unknown;
      isSuperAdmin?: unknown;
    };
  };
  entitlementContext?: VerifiedEntitlementContext;
  entitlementSource?: string;
  entitlementToken?: string;
  isTokenEntitled?: boolean;
}

function withFirestoreTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), timeoutMs);
    }),
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function isStorageUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = String((err as { message?: unknown }).message || '');
  const code = String((err as { code?: unknown }).code || '');
  return (
    message.includes('FIRESTORE_TIMEOUT') ||
    message.includes('UNAVAILABLE') ||
    message.includes('ECONNREFUSED') ||
    message.includes('DEADLINE_EXCEEDED') ||
    code === '14' ||
    code === '4' ||
    code === 'UNAVAILABLE' ||
    code === 'DEADLINE_EXCEEDED' ||
    code === 'ECONNREFUSED'
  );
}

function sendQuotaExhausted(
  res: Response,
  details: {
    planId?: string;
    exportsUsed?: number;
    exportQuota?: number;
    currentPeriodEnd?: string;
  }
) {
  return res.status(402).json({
    error: `Monthly dossier export quota (${details.exportQuota}) has been exhausted. Upgrade your workspace plan in Billing & Plans or purchase a single-parcel unlock.`,
    code: 'QUOTA_EXHAUSTED',
    ...(details.planId !== undefined ? { planId: details.planId } : {}),
    ...(details.exportsUsed !== undefined ? { exportsUsed: details.exportsUsed } : {}),
    ...(details.exportQuota !== undefined ? { exportQuota: details.exportQuota } : {}),
    ...(details.currentPeriodEnd !== undefined
      ? { currentPeriodEnd: details.currentPeriodEnd }
      : {}),
    upgradeUrl: UPGRADE_URL,
  });
}

function sendSubscriptionInactive(
  res: Response,
  details: { subscriptionStatus?: string }
) {
  return res.status(402).json({
    error: `Workspace subscription is ${details.subscriptionStatus || 'inactive'}. Reactivate your plan in Billing & Plans to export dossiers.`,
    code: 'SUBSCRIPTION_INACTIVE',
    status: details.subscriptionStatus,
    upgradeUrl: UPGRADE_URL,
  });
}

function sendSubscriptionRequired(res: Response, featureKey: string) {
  return res.status(402).json({
    error: `Feature '${featureKey}' requires an active workspace subscription or per-parcel unlock.`,
    code: 'SUBSCRIPTION_REQUIRED',
    feature: featureKey,
    upgradeUrl: UPGRADE_URL,
  });
}

export function getVerifiedEntitlementContext(req: unknown): VerifiedEntitlementContext | null {
  const ctx = (req as { entitlementContext?: VerifiedEntitlementContext } | null | undefined)
    ?.entitlementContext;
  if (!ctx || ctx.verified !== true) {
    return null;
  }
  return ctx;
}

export function commitEntitlementQuota(req: unknown): void {
  const ctx = getVerifiedEntitlementContext(req);
  ctx?.commitQuota();
}

export async function releaseEntitlementQuota(req: unknown): Promise<void> {
  const ctx = getVerifiedEntitlementContext(req);
  if (ctx) {
    await ctx.releaseQuota();
  }
}

export function createEntitlementGatekeeper(deps: EntitlementGatekeeperDeps) {
  const timeoutMs = deps.firestoreTimeoutMs ?? DEFAULT_FIRESTORE_TIMEOUT_MS;

  function requirePolicy(policyId: CommercialRoutePolicyId): RequestHandler {
    const policy = COMMERCIAL_ROUTE_POLICIES[policyId];
    if (!policy) {
      throw new Error(`Unknown commercial entitlement policy: ${String(policyId)}`);
    }

    return async (req: Request, res: Response, next: NextFunction) => {
      if (policy.shouldSkip?.(req)) {
        return next();
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Entitlement service unavailable',
          code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
        });
      }

      const gateReq = req as AuthedGatekeeperRequest;
      const identity = gateReq.auth?.identity;
      if (!identity) {
        return next();
      }

      const uid = String(
        identity.uid || gateReq.auth?.uid || gateReq.auth?.decodedToken?.uid || ''
      ).trim();
      const rawEmail = identity.email || gateReq.auth?.email;
      const buyerEmail = typeof rawEmail === 'string' ? rawEmail.trim() : undefined;
      const tenantId = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
      const isSuperAdmin = Boolean(identity.isSuperAdmin || identity.role === 'super_admin');
      const rawToken = req.headers['x-capewise-entitlement-token'] ?? req.body?.entitlementToken;
      const token = typeof rawToken === 'string' ? rawToken.trim() : '';
      const requestedProfile = policy.extractProfile
        ? policy.extractProfile(req)
        : ('TIER_1_FACTUAL' as DossierProfile);

      const paymentService = deps.getPaymentGatewayService ? deps.getPaymentGatewayService(db) : null;
      const subStore = new SubscriptionStore({ db: db as ConstructorParameters<typeof SubscriptionStore>[0]['db'] });

      try {
        let requestedSg26 = policy.extractSg26 ? policy.extractSg26(req) : undefined;

        if (!requestedSg26 && policy.resolveSg26FromSealId) {
          const sealId = typeof req.params?.sealId === 'string' ? req.params.sealId.trim() : '';
          if (sealId) {
            const sealStore = new ReportSealStore({
              db: db as ConstructorParameters<typeof ReportSealStore>[0]['db'],
            });
            const historicalSeal = await withFirestoreTimeout(
              sealStore.getSealByIdOrShortCode(sealId),
              timeoutMs
            );
            if (historicalSeal?.parcelId) {
              requestedSg26 = String(historicalSeal.parcelId).trim();
            }
          }
        }

        const resolver = new BillingEntitlementResolver({
          ...(paymentService
            ? {
                verifyEntitlementToken: (t) => paymentService.verifyEntitlementToken(t),
                checkCommercialTransaction: (params) =>
                  withFirestoreTimeout(paymentService.checkEntitlement(params), timeoutMs),
              }
            : {}),
          getSubscription: (tId) => withFirestoreTimeout(subStore.getSubscription(tId), timeoutMs),
        });

        const resolved = await resolver.resolve({
          ...(uid ? { uid } : {}),
          ...(buyerEmail ? { buyerEmail } : {}),
          ...(tenantId ? { tenantId } : {}),
          isSuperAdmin,
          ...(requestedSg26 ? { sg26: requestedSg26 } : {}),
          profile: requestedProfile,
          ...(token ? { token } : {}),
        });

        if (!resolved.entitled) {
          if (resolved.reason === 'QUOTA_EXHAUSTED') {
            return sendQuotaExhausted(res, resolved);
          }
          if (resolved.reason === 'SUBSCRIPTION_INACTIVE') {
            return sendSubscriptionInactive(res, resolved);
          }
          return sendSubscriptionRequired(res, policy.featureKey);
        }

        const effectiveSource: VerifiedSealEntitlementSource =
          resolved.entitlementSource === 'per_parcel_token'
            ? 'per_parcel_token'
            : isSuperAdmin
              ? 'super_admin'
              : 'subscription';

        let quotaReserved = false;
        let quotaCommitted = false;
        let quotaReleased = false;

        if (policy.reserveQuota && effectiveSource === 'subscription') {
          if (!tenantId) {
            return sendSubscriptionRequired(res, policy.featureKey);
          }
          const reservation = await withFirestoreTimeout(
            subStore.reserveExportQuota(tenantId),
            timeoutMs
          );
          if (reservation.reserved === false) {
            if (reservation.reason === 'QUOTA_EXHAUSTED') {
              return sendQuotaExhausted(res, reservation);
            }
            if (reservation.reason === 'SUBSCRIPTION_INACTIVE') {
              return sendSubscriptionInactive(res, reservation);
            }
            return sendSubscriptionRequired(res, policy.featureKey);
          }
          quotaReserved = true;
        }

        const releaseQuota = async (): Promise<void> => {
          if (!quotaReserved || quotaCommitted || quotaReleased || !tenantId) {
            return;
          }
          quotaReleased = true;
          try {
            await withFirestoreTimeout(subStore.releaseExportQuota(tenantId), timeoutMs);
          } catch (releaseErr) {
            console.warn('[EntitlementGatekeeper] Failed to release reserved quota:', releaseErr);
          }
        };

        const context: VerifiedEntitlementContext = {
          verified: true,
          policyId: policy.id,
          tenantId,
          uid,
          isSuperAdmin,
          entitlementSource: effectiveSource,
          get quotaReserved() {
            return quotaReserved;
          },
          get quotaCommitted() {
            return quotaCommitted;
          },
          ...(resolved.token || token ? { token: resolved.token || token } : {}),
          toSealWriteContext: (overrideTenantIdForSuperAdmin?: string): VerifiedSealWriteContext => {
            const resolvedTenantId =
              tenantId ||
              (isSuperAdmin && typeof overrideTenantIdForSuperAdmin === 'string'
                ? overrideTenantIdForSuperAdmin.trim()
                : '');
            return {
              verified: true,
              tenantId: resolvedTenantId,
              entitlementSource: effectiveSource,
              ...(uid ? { uid } : {}),
            };
          },
          commitQuota: () => {
            if (quotaReserved && !quotaReleased) {
              quotaCommitted = true;
            }
          },
          releaseQuota,
        };

        gateReq.entitlementContext = context;
        gateReq.entitlementSource = resolved.entitlementSource;
        if (effectiveSource === 'per_parcel_token') {
          gateReq.entitlementToken = resolved.token || token;
          gateReq.isTokenEntitled = true;
        }

        return next();
      } catch (err) {
        if (isStorageUnavailableError(err)) {
          return res.status(503).json({
            error: 'Entitlement service unavailable',
            code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
          });
        }
        return res.status(500).json({
          error: 'Failed to verify commercial entitlement',
          code: 'ENTITLEMENT_CHECK_FAILED',
        });
      }
    };
  }

  return {
    policies: COMMERCIAL_ROUTE_POLICIES,
    requirePolicy,
  };
}
