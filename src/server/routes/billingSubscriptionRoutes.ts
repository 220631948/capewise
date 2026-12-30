/**
 * ============================================================
 * FILE: src/server/routes/billingSubscriptionRoutes.ts
 * PURPOSE:
 *   Express route handlers and lifecycle cleanup for tenant
 *   subscription cancel (PayFast pause), resume (PayFast unpause),
 *   and plan change (Path A deferred downgrade / Path B replacement checkout).
 *
 * RESPONSIBILITIES:
 *   - Pause PayFast recurring mandates on period-end cancel instead of permanent cancellation
 *   - Finalize expired paused mandates after currentPeriodEnd by permanently canceling at PayFast
 *   - Reject /resume with HTTP 409 MISSING_GATEWAY_MANDATE when gatewaySubscriptionToken is empty
 *   - Route all paid-to-paid upgrades and post-cancel plan changes through Path B replacement checkout
 *   - Defer Path A downgrade entitlement reductions via pendingPlanId until next COMPLETE renewal ITN
 *
 * ARCHITECTURE ROLE:
 *   Shared route execution module mounted by server.ts and exercised directly
 *   over HTTP in automated billing route tests.
 *
 * KEY ELEMENTS:
 *   - executeBillingCancelRequest / createBillingCancelHandler
 *   - executeBillingResumeRequest / createBillingResumeHandler
 *   - executeBillingChangePlanRequest / createBillingChangePlanHandler
 *   - finalizeExpiredCanceledMandate / cleanupExpiredCanceledSubscriptions
 *
 * DEPENDENCIES:
 *   - express (Request, RequestHandler, Response)
 *   - src/services/billing/SubscriptionStore.ts
 *   - src/services/billing/planCatalog.ts
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/server/http/checkoutUrls.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Authenticated tenant admin HTTP request + injected DB/PSP/audit dependencies
 *   Output: HTTP status + sanitized JSON payload + atomic Firestore updates
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts to enforce checkout-gated upgrades,
 *     deferred Path A downgrades, pause/unpause cancel/resume alignment,
 *     409 MISSING_GATEWAY_MANDATE guard, and period-end mandate cleanup.
 *
 * AI AGENT NOTES:
 *   - Never grant higher plan entitlements in Firestore before a verified COMPLETE ITN.
 *   - Always sanitize subscription payloads via sanitizeSubscriptionForClient before HTTP responses.
 * ============================================================
 */

import type { Request, RequestHandler, Response } from 'express';
import {
  SubscriptionStore,
  sanitizeSubscriptionForClient,
  type SubscriptionStoreDeps,
} from '../../services/billing/SubscriptionStore.ts';
import {
  PLAN_CATALOG,
  isPaidPlanTier,
} from '../../services/billing/planCatalog.ts';
import { isPlanTier, type SubscriptionRecord } from '../../services/billing/types.ts';
import type {
  IPaymentProvider,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  INVALID_REDIRECT_URL_CODE,
  getCheckoutUrlConfigFromEnv,
  resolveCheckoutNotifyUrl,
  resolveOptionalCheckoutRedirectUrl,
} from '../http/checkoutUrls.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

interface BillingAuthRequest extends Request {
  auth?: {
    decodedToken?: {
      uid?: string;
      email?: string;
    };
    identity?: {
      role?: string | null;
    };
  };
}

export interface BillingAuditLogPayload {
  tenantId: string;
  action: string;
  outcome: 'success' | 'failure';
  actor: {
    uid: string;
    email?: string;
    role?: string;
    rawIp?: string;
  };
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}

export interface BillingSubscriptionRouteDeps {
  getDb: () => SubscriptionStoreDeps['db'];
  getAuthorizedTenantId: (res: Response) => string;
  resolveProvider: () => IPaymentProvider | null;
  getPaymentGatewayService: (db: SubscriptionStoreDeps['db']) => PaymentGatewayService | null;
  logAuditEvent?: (event: BillingAuditLogPayload) => Promise<unknown>;
  port?: number;
  now?: () => Date;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '';
}

export interface BillingRouteExecutionResult {
  status: number;
  body: Record<string, unknown>;
  subscription?: SubscriptionRecord | null;
}

export interface FinalizeExpiredMandateResult {
  finalized: boolean;
  gatewayCanceled: boolean;
  reason?: string;
  subscription?: SubscriptionRecord | null;
}

/**
 * Permanently cancel an expired paused PayFast mandate after currentPeriodEnd
 * and atomically transition Firestore subscription + tenant records to canceled/free.
 */
export async function finalizeExpiredCanceledMandate(params: {
  db: SubscriptionStoreDeps['db'];
  provider: IPaymentProvider | null;
  tenantId: string;
  now?: Date;
}): Promise<FinalizeExpiredMandateResult> {
  const subStore = new SubscriptionStore({ db: params.db });
  const existing = await subStore.getSubscription(params.tenantId);
  const now = params.now ?? new Date();

  if (
    !existing ||
    existing.status !== 'active' ||
    !existing.cancelAtPeriodEnd ||
    !existing.currentPeriodEnd ||
    new Date(existing.currentPeriodEnd).getTime() > now.getTime()
  ) {
    return { finalized: false, gatewayCanceled: false, reason: 'NOT_EXPIRED' };
  }

  const token = existing.gatewaySubscriptionToken?.trim() || '';
  let gatewayCanceled = false;

  if (token) {
    if (!params.provider || typeof params.provider.cancelSubscription !== 'function') {
      return { finalized: false, gatewayCanceled: false, reason: 'PSP_NOT_CONFIGURED' };
    }
    try {
      const pspRes = await params.provider.cancelSubscription({ token });
      if (!pspRes.success) {
        return {
          finalized: false,
          gatewayCanceled: false,
          reason: pspRes.message || 'PSP_CANCEL_FAILED',
        };
      }
      gatewayCanceled = true;
    } catch (err: unknown) {
      return {
        finalized: false,
        gatewayCanceled: false,
        reason: getErrorMessage(err) || 'PSP_CANCEL_FAILED',
      };
    }
  }

  const updated = await subStore.finalizeExpiredCanceledSubscription(params.tenantId, now);
  return {
    finalized: Boolean(updated),
    gatewayCanceled,
    subscription: updated,
  };
}

/**
 * Sweep all active cancelAtPeriodEnd subscriptions whose currentPeriodEnd has elapsed,
 * permanently canceling their paused PayFast mandates and finalizing Firestore state.
 */
export async function cleanupExpiredCanceledSubscriptions(params: {
  db: SubscriptionStoreDeps['db'];
  provider: IPaymentProvider | null;
  now?: Date;
}): Promise<{
  scanned: number;
  finalized: number;
  failed: number;
  results: Array<{ tenantId: string } & FinalizeExpiredMandateResult>;
}> {
  const now = params.now ?? new Date();
  const subStore = new SubscriptionStore({ db: params.db });
  const expired = await subStore.listExpiredCanceledSubscriptions(now);

  const results: Array<{ tenantId: string } & FinalizeExpiredMandateResult> = [];
  let finalized = 0;
  let failed = 0;

  for (const sub of expired) {
    const res = await finalizeExpiredCanceledMandate({
      db: params.db,
      provider: params.provider,
      tenantId: sub.tenantId,
      now,
    });
    results.push({ tenantId: sub.tenantId, ...res });
    if (res.finalized) {
      finalized += 1;
    } else {
      failed += 1;
    }
  }

  return {
    scanned: expired.length,
    finalized,
    failed,
    results,
  };
}

export async function executeBillingCancelRequest(
  req: Request,
  res: Response,
  deps: BillingSubscriptionRouteDeps
): Promise<BillingRouteExecutionResult | null> {
  const db = deps.getDb();
  const tenantId = deps.getAuthorizedTenantId(res);

  try {
    const subStore = new SubscriptionStore({ db });
    const existing = await subStore.getSubscription(tenantId);
    if (!existing || existing.planId === 'free') {
      return {
        status: 400,
        body: {
          error: 'No active paid subscription to cancel.',
          code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
        },
      };
    }

    if (existing.cancelAtPeriodEnd) {
      return {
        status: 400,
        body: {
          error: 'Auto-renewal is already scheduled for cancellation at period end.',
          code: 'ALREADY_CANCELED',
        },
      };
    }

    const token = existing.gatewaySubscriptionToken?.trim() || '';
    let requiresManualReconciliation = false;

    if (token) {
      const provider = deps.resolveProvider();
      if (!provider || typeof provider.pauseSubscription !== 'function') {
        return {
          status: 503,
          body: {
            error: 'Payment gateway is not configured to pause recurring mandates.',
            code: 'PSP_NOT_CONFIGURED',
          },
        };
      }

      let pspRes;
      try {
        pspRes = await provider.pauseSubscription({ token });
      } catch (pspErr: unknown) {
        if (getErrorMessage(pspErr) === 'PSP_NOT_CONFIGURED') {
          return {
            status: 503,
            body: {
              error: 'PayFast merchant credentials are incomplete. Cancellation aborted to prevent billing drift.',
              code: 'PSP_NOT_CONFIGURED',
            },
          };
        }
        console.error('[Billing] Upstream PayFast pause error:', pspErr);
        return {
          status: 502,
          body: {
            error: 'Could not reach PayFast to pause recurring billing. Your subscription was not modified; please retry.',
            code: 'PSP_CANCEL_FAILED',
          },
        };
      }

      if (!pspRes.success) {
        return {
          status: 502,
          body: {
            error: pspRes.message || 'PayFast rejected the cancellation request. Your subscription was not modified.',
            code: 'PSP_CANCEL_FAILED',
          },
        };
      }
    } else {
      // No gateway token stored on tenant record — flag for manual reconciliation
      requiresManualReconciliation = true;
    }

    const updated = await subStore.cancelSubscriptionAtPeriodEnd(tenantId, {
      requiresManualReconciliation,
    });
    const authData = (req as BillingAuthRequest).auth;

    if (deps.logAuditEvent && authData?.decodedToken?.uid) {
      try {
        await deps.logAuditEvent({
          tenantId,
          action: 'billing.subscription.cancel_scheduled',
          outcome: 'success',
          actor: {
            uid: authData.decodedToken.uid,
            email: authData.decodedToken.email,
            role: authData.identity?.role || undefined,
            rawIp: req.ip,
          },
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            planId: existing.planId,
            currentPeriodEnd: existing.currentPeriodEnd,
            gatewayPropagated: Boolean(token),
            gatewayAction: token ? 'pause' : 'none',
            requiresManualReconciliation,
          },
        });
      } catch (auditErr) {
        console.warn('[Billing] Failed to log cancellation audit event:', auditErr);
      }
    }

    return {
      status: 200,
      subscription: updated,
      body: {
        success: true,
        requiresManualReconciliation,
        message: 'Auto-renewal canceled. Your plan remains active until the end of the current billing period.',
      },
    };
  } catch (err) {
    sendSafeError(res, err, { message: 'Failed to cancel subscription' });
    return null;
  }
}

export async function executeBillingResumeRequest(
  req: Request,
  res: Response,
  deps: BillingSubscriptionRouteDeps
): Promise<BillingRouteExecutionResult | null> {
  const db = deps.getDb();
  const tenantId = deps.getAuthorizedTenantId(res);
  const now = deps.now ? deps.now() : new Date();

  try {
    const subStore = new SubscriptionStore({ db });
    const existing = await subStore.getSubscription(tenantId);
    if (!existing || existing.planId === 'free') {
      return {
        status: 400,
        body: {
          error: 'No paid subscription found to resume.',
          code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
        },
      };
    }

    if (existing.status === 'canceled') {
      return {
        status: 409,
        body: {
          error:
            'This subscription mandate was permanently canceled at PayFast and cannot be resumed in place. Start a new checkout session to resubscribe.',
          code: 'SUBSCRIPTION_CANCELED_RESUBSCRIBE_REQUIRED',
          action: 'resubscribe',
          checkoutEndpoint: '/api/billing/create-checkout-session',
          planId: existing.planId,
        },
      };
    }

    if (!existing.cancelAtPeriodEnd) {
      return {
        status: 400,
        body: {
          error: 'Auto-renewal is already active for this workspace.',
          code: 'ALREADY_ACTIVE',
        },
      };
    }

    if (existing.currentPeriodEnd && new Date(existing.currentPeriodEnd).getTime() <= now.getTime()) {
      // Period has ended — finalize the expired paused mandate by permanently canceling at PayFast
      await finalizeExpiredCanceledMandate({
        db,
        provider: deps.resolveProvider(),
        tenantId,
        now,
      });
      return {
        status: 400,
        body: {
          error: 'The current billing period has already ended. Please start a new subscription.',
          code: 'PERIOD_ENDED',
        },
      };
    }

    const token = existing.gatewaySubscriptionToken?.trim() || '';
    if (!token) {
      return {
        status: 409,
        body: {
          error: 'No payment gateway mandate is linked to this subscription. Please start a new checkout session to reactivate auto-renewal.',
          code: 'MISSING_GATEWAY_MANDATE',
        },
      };
    }

    const provider = deps.resolveProvider();
    if (!provider || typeof provider.unpauseSubscription !== 'function') {
      return {
        status: 503,
        body: {
          error: 'Payment gateway is not configured to resume recurring mandates.',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }

    let pspRes;
    try {
      pspRes = await provider.unpauseSubscription({ token });
    } catch (pspErr: unknown) {
      if (getErrorMessage(pspErr) === 'PSP_NOT_CONFIGURED') {
        return {
          status: 503,
          body: {
            error: 'PayFast merchant credentials are incomplete.',
            code: 'PSP_NOT_CONFIGURED',
          },
        };
      }
      console.error('[Billing] Upstream PayFast resume error:', pspErr);
      return {
        status: 502,
        body: {
          error: 'Could not reach PayFast to resume auto-renewal. Please retry.',
          code: 'PSP_RESUME_FAILED',
        },
      };
    }

    if (!pspRes.success) {
      return {
        status: 502,
        body: {
          error: pspRes.message || 'PayFast rejected the resume request.',
          code: 'PSP_RESUME_FAILED',
        },
      };
    }

    const updated = await subStore.resumeSubscription(tenantId);
    const authData = (req as BillingAuthRequest).auth;

    if (deps.logAuditEvent && authData?.decodedToken?.uid) {
      try {
        await deps.logAuditEvent({
          tenantId,
          action: 'billing.subscription.resumed',
          outcome: 'success',
          actor: {
            uid: authData.decodedToken.uid,
            email: authData.decodedToken.email,
            role: authData.identity?.role || undefined,
            rawIp: req.ip,
          },
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            planId: existing.planId,
            currentPeriodEnd: existing.currentPeriodEnd,
            gatewayPropagated: true,
          },
        });
      } catch (auditErr) {
        console.warn('[Billing] Failed to log resume audit event:', auditErr);
      }
    }

    return {
      status: 200,
      subscription: updated,
      body: {
        success: true,
        message: 'Auto-renewal resumed. Your workspace plan will renew automatically at the next billing date.',
      },
    };
  } catch (err) {
    sendSafeError(res, err, { message: 'Failed to resume subscription' });
    return null;
  }
}

export async function executeBillingChangePlanRequest(
  req: Request,
  res: Response,
  deps: BillingSubscriptionRouteDeps
): Promise<BillingRouteExecutionResult | null> {
  const db = deps.getDb();
  const tenantId = deps.getAuthorizedTenantId(res);

  const body = req.body || {};
  if (!isPaidPlanTier(body.planId)) {
    return {
      status: 400,
      body: {
        error: 'Invalid target plan tier. Choose pro, team, or enterprise.',
        code: 'INVALID_PLAN_TIER',
      },
    };
  }

  const targetPlan = PLAN_CATALOG[body.planId];

  try {
    const subStore = new SubscriptionStore({ db });
    const [existing, tenantSnap] = await Promise.all([
      subStore.getSubscription(tenantId),
      db.collection('tenants').doc(tenantId).get(),
    ]);

    const currentPlanId = existing?.planId && isPlanTier(existing.planId) ? existing.planId : 'free';
    if (
      currentPlanId === targetPlan.id &&
      existing?.status === 'active' &&
      !existing?.cancelAtPeriodEnd
    ) {
      return {
        status: 400,
        body: {
          error: `Workspace is already on the ${targetPlan.name} plan.`,
          code: 'SAME_PLAN',
        },
      };
    }

    const currentPlan = PLAN_CATALOG[currentPlanId];
    const direction: 'upgrade' | 'downgrade' =
      targetPlan.monthlyPriceZar < currentPlan.monthlyPriceZar ? 'downgrade' : 'upgrade';

    // Enforce active workspace seat limit before downgrading
    const tenantData = tenantSnap.exists ? (tenantSnap.data() || {}) : {};
    const currentUsers = Number(tenantData.currentUsers ?? 1);
    if (currentUsers > targetPlan.maxUsers) {
      const seatsToFree = currentUsers - targetPlan.maxUsers;
      return {
        status: 409,
        body: {
          error: `Cannot switch to ${targetPlan.name} (${targetPlan.maxUsers} seats max) while ${currentUsers} workspace seats are active. Remove at least ${seatsToFree} member${seatsToFree === 1 ? '' : 's'} first.`,
          code: 'SEAT_LIMIT_EXCEEDED',
          currentUsers,
          targetMaxUsers: targetPlan.maxUsers,
          seatsToFree,
        },
      };
    }

    const provider = deps.resolveProvider();
    if (!provider) {
      return {
        status: 503,
        body: {
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }

    const authData = (req as BillingAuthRequest).auth;
    const existingToken = existing?.gatewaySubscriptionToken?.trim() || '';

    // Path A: In-place PayFast recurring mandate update ONLY for downgrades on active,
    // non-canceled subscriptions with a valid gateway mandate token. Entitlement reductions
    // are deferred via pendingPlanId until the next verified COMPLETE renewal ITN.
    if (
      direction === 'downgrade' &&
      existing &&
      existing.planId !== 'free' &&
      existing.status === 'active' &&
      !existing.cancelAtPeriodEnd &&
      existingToken &&
      typeof provider.updateSubscriptionAmount === 'function'
    ) {
      let pspRes;
      try {
        pspRes = await provider.updateSubscriptionAmount({
          token: existingToken,
          amountZar: targetPlan.monthlyPriceZar,
        });
      } catch (pspErr: unknown) {
        if (getErrorMessage(pspErr) === 'PSP_NOT_CONFIGURED') {
          return {
            status: 503,
            body: {
              error: 'PayFast merchant credentials are incomplete.',
              code: 'PSP_NOT_CONFIGURED',
            },
          };
        }
        console.error('[Billing] Upstream PayFast update error:', pspErr);
        return {
          status: 502,
          body: {
            error: 'Could not reach PayFast to update your recurring mandate. Your plan was not changed.',
            code: 'PSP_UPDATE_FAILED',
          },
        };
      }

      if (!pspRes.success) {
        return {
          status: 502,
          body: {
            error: pspRes.message || 'PayFast rejected the recurring plan update.',
            code: 'PSP_UPDATE_FAILED',
          },
        };
      }

      const updated = await subStore.schedulePendingPlanChange(tenantId, targetPlan.id);

      if (deps.logAuditEvent && authData?.decodedToken?.uid) {
        try {
          await deps.logAuditEvent({
            tenantId,
            action: 'billing.subscription.plan_change_scheduled',
            outcome: 'success',
            actor: {
              uid: authData.decodedToken.uid,
              email: authData.decodedToken.email,
              role: authData.identity?.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'subscription',
            resourceId: tenantId,
            metadata: {
              fromPlanId: currentPlanId,
              toPlanId: targetPlan.id,
              pendingPlanId: targetPlan.id,
              direction,
              mode: 'in_place',
              deferred: true,
              monthlyPriceZar: targetPlan.monthlyPriceZar,
              maxUsers: targetPlan.maxUsers,
              exportQuota: targetPlan.exportQuota,
            },
          });
        } catch (auditErr) {
          console.warn('[Billing] Failed to log plan change audit event:', auditErr);
        }
      }

      return {
        status: 200,
        subscription: updated,
        body: {
          success: true,
          mode: 'in_place',
          direction,
          deferred: true,
          message: `Downgrade to ${targetPlan.name} (R${targetPlan.monthlyPriceZar}/mo) scheduled for your next billing renewal. Your current ${currentPlan.name} plan remains active until then.`,
        },
      };
    }

    // Path B: Replacement checkout session (all upgrades, canceled-at-period-end plans,
    // or subscriptions without a gateway mandate token). Records prior token for automatic
    // cleanup once PayFast sends a verified COMPLETE ITN.
    const paymentService = deps.getPaymentGatewayService(db);
    if (!paymentService) {
      return {
        status: 503,
        body: {
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }

    const checkoutUrlConfig = getCheckoutUrlConfigFromEnv(deps.port);
    const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
      body.returnUrl,
      '/app/settings?tab=billing&billing=success',
      checkoutUrlConfig
    );
    if (!validatedReturnUrl.ok) {
      return {
        status: 400,
        body: {
          error: 'Invalid returnUrl: redirect URL must use an allowlisted application origin.',
          code: INVALID_REDIRECT_URL_CODE,
        },
      };
    }
    const validatedCancelUrl = resolveOptionalCheckoutRedirectUrl(
      body.cancelUrl,
      '/app/settings?tab=billing&billing=cancelled',
      checkoutUrlConfig
    );
    if (!validatedCancelUrl.ok) {
      return {
        status: 400,
        body: {
          error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
          code: INVALID_REDIRECT_URL_CODE,
        },
      };
    }

    if (existing) {
      await subStore.recordPendingPlanReplacement(tenantId, targetPlan.id, existingToken || null);
    }

    const returnUrl = validatedReturnUrl.url;
    const cancelUrl = validatedCancelUrl.url;
    const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

    const session = await paymentService.createSubscriptionCheckoutSession({
      planId: targetPlan.id,
      tenantId,
      userId: String(authData?.decodedToken?.uid || ''),
      buyerEmail: String(authData?.decodedToken?.email || body.buyerEmail || 'buyer@capewise.co.za'),
      returnUrl,
      cancelUrl,
      notifyUrl,
    });

    if (deps.logAuditEvent && authData?.decodedToken?.uid) {
      try {
        await deps.logAuditEvent({
          tenantId,
          action: 'billing.subscription.plan_change_initiated',
          outcome: 'success',
          actor: {
            uid: authData.decodedToken.uid,
            email: authData.decodedToken.email,
            role: authData.identity?.role || undefined,
            rawIp: req.ip,
          },
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            fromPlanId: currentPlanId,
            toPlanId: targetPlan.id,
            direction,
            mode: 'checkout',
            hasPriorToken: Boolean(existingToken),
          },
        });
      } catch (auditErr) {
        console.warn('[Billing] Failed to log plan change initiation audit event:', auditErr);
      }
    }

    return {
      status: 200,
      body: {
        success: true,
        mode: 'checkout',
        direction,
        ...session,
      },
    };
  } catch (err: unknown) {
    if (getErrorMessage(err) === 'PSP_NOT_CONFIGURED') {
      return {
        status: 503,
        body: { error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' },
      };
    }
    sendSafeError(res, err, { message: 'Failed to change subscription plan' });
    return null;
  }
}

function sendExecutionResult(res: Response, result: BillingRouteExecutionResult | null): void {
  if (!result) return;
  if (result.subscription !== undefined) {
    res.status(result.status).json({
      ...result.body,
      subscription: sanitizeSubscriptionForClient(result.subscription),
    });
    return;
  }
  res.status(result.status).json(result.body);
}

export function createBillingCancelHandler(deps: BillingSubscriptionRouteDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const result = await executeBillingCancelRequest(req, res, deps);
    sendExecutionResult(res, result);
  };
}

export function createBillingResumeHandler(deps: BillingSubscriptionRouteDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const result = await executeBillingResumeRequest(req, res, deps);
    sendExecutionResult(res, result);
  };
}

export function createBillingChangePlanHandler(deps: BillingSubscriptionRouteDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    const result = await executeBillingChangePlanRequest(req, res, deps);
    sendExecutionResult(res, result);
  };
}
