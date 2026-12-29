/**
 * ============================================================
 * FILE: src/server/routes/billingSubscriptionRoutes.ts
 * PURPOSE:
 *   Shared Express route logic for tenant subscription lifecycle mutations:
 *   - POST /api/billing/subscription/cancel (permanent PayFast mandate cancellation)
 *   - POST /api/billing/subscription/resume (Path B re-checkout; never calls unpause)
 *   - POST /api/billing/subscription/change-plan (deferred Path A in-place update or Path B re-checkout)
 *
 * RESPONSIBILITIES:
 *   - Keep PayFast mandate cancellation permanent so canceled mandates are never billed again
 *   - Defer all in-place plan changes by recording pendingPlanId until verified COMPLETE ITN payment
 *   - Route canceled or tokenless subscriptions to Path B replacement checkout for resume & plan changes
 *   - Never clear cancelAtPeriodEnd or grant upgraded entitlements before verified payment
 *
 * ARCHITECTURE ROLE:
 *   Called by server.ts billing subscription routes and mounted directly by
 *   scripts/billing-routes.test.ts for real Express HTTP verification.
 *
 * KEY ELEMENTS:
 *   - executeCancelSubscription, executeResumeSubscription, executeChangeSubscriptionPlan
 *   - registerBillingSubscriptionRoutes
 *
 * DEPENDENCIES:
 *   - express
 *   - ../../services/billing/SubscriptionStore.js
 *   - ../../services/billing/planCatalog.js
 *   - ../../services/billing/types.js
 *   - ../../services/commercial/PaymentGatewayService.js
 *   - ../http/checkoutUrls.js
 *
 * DATA FLOW:
 *   Input: Authenticated tenant request context, Firestore handle, payment provider/service
 *   Output: Structured HTTP status + sanitized JSON response (or checkout redirect URL)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted billing subscription lifecycle handlers to defer in-place plan
 *     changes until COMPLETE ITN and replace /resume unpause with Path B replacement checkout.
 * ============================================================
 */

import type express from 'express';
import {
  SubscriptionStore,
  sanitizeSubscriptionForClient,
  type SubscriptionStoreDeps,
} from '../../services/billing/SubscriptionStore.js';
import {
  PLAN_CATALOG,
  isPaidPlanTier,
  type PaidPlanTier,
} from '../../services/billing/planCatalog.js';
import { isPlanTier, type SubscriptionRecord } from '../../services/billing/types.js';
import type {
  IPaymentProvider,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.js';
import {
  INVALID_REDIRECT_URL_CODE,
  getCheckoutUrlConfigFromEnv,
  resolveCheckoutNotifyUrl,
  resolveOptionalCheckoutRedirectUrl,
  type CheckoutUrlConfig,
} from '../http/checkoutUrls.js';

export interface BillingActorContext {
  uid: string;
  email?: string;
  role?: string;
  rawIp?: string;
}

export interface BillingAuditEvent {
  tenantId: string;
  action: string;
  outcome: 'success';
  actor: BillingActorContext;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

export interface BillingAuditLogger {
  logEvent: (event: BillingAuditEvent) => Promise<unknown>;
}

export interface BillingSubscriptionDeps {
  db: SubscriptionStoreDeps['db'];
  resolveProvider: () => IPaymentProvider | null;
  getPaymentService: () => Pick<PaymentGatewayService, 'createSubscriptionCheckoutSession'> | null;
  getCheckoutUrlConfig: () => CheckoutUrlConfig;
  auditLog?: BillingAuditLogger;
}

export type BillingRouteErrorOutcome = {
  ok: false;
  status: number;
  body: Record<string, unknown>;
};

export type CancelSubscriptionOutcome =
  | BillingRouteErrorOutcome
  | {
      ok: true;
      subscription: SubscriptionRecord | null;
      requiresManualReconciliation: boolean;
      message: string;
    };

export type ResumeSubscriptionOutcome =
  | BillingRouteErrorOutcome
  | {
      ok: true;
      mode: 'checkout';
      subscription: SubscriptionRecord;
      session: Record<string, unknown>;
      message: string;
    };

export type ChangePlanOutcome =
  | BillingRouteErrorOutcome
  | {
      ok: true;
      mode: 'in_place';
      direction: 'upgrade' | 'downgrade';
      scheduled: true;
      pendingPlanId: PaidPlanTier;
      effectiveAt: string | null;
      subscription: SubscriptionRecord | null;
      message: string;
    }
  | {
      ok: true;
      mode: 'checkout';
      direction: 'upgrade' | 'downgrade';
      session: Record<string, unknown>;
    };

export async function executeCancelSubscription(params: {
  tenantId: string;
  actor: BillingActorContext;
  deps: BillingSubscriptionDeps;
}): Promise<CancelSubscriptionOutcome> {
  const { tenantId, actor, deps } = params;
  const subStore = new SubscriptionStore({ db: deps.db });
  const existing = await subStore.getSubscription(tenantId);
  if (!existing || existing.planId === 'free') {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'No active paid subscription to cancel.',
        code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
      },
    };
  }

  const token = existing.gatewaySubscriptionToken?.trim() || '';
  let requiresManualReconciliation = false;

  if (token) {
    const provider = deps.resolveProvider();
    if (!provider || typeof provider.cancelSubscription !== 'function') {
      return {
        ok: false,
        status: 503,
        body: {
          error: 'Payment gateway is not configured to cancel recurring mandates.',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }

    let pspRes;
    try {
      pspRes = await provider.cancelSubscription({ token });
    } catch (pspErr: unknown) {
      if ((pspErr as { message?: string })?.message === 'PSP_NOT_CONFIGURED') {
        return {
          ok: false,
          status: 503,
          body: {
            error: 'PayFast merchant credentials are incomplete. Cancellation aborted to prevent billing drift.',
            code: 'PSP_NOT_CONFIGURED',
          },
        };
      }
      console.error('[Billing] Upstream PayFast cancel error:', pspErr);
      return {
        ok: false,
        status: 502,
        body: {
          error: 'Could not reach PayFast to cancel recurring billing. Your subscription was not modified; please retry.',
          code: 'PSP_CANCEL_FAILED',
        },
      };
    }

    if (!pspRes.success) {
      return {
        ok: false,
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

  if (deps.auditLog) {
    try {
      await deps.auditLog.logEvent({
        tenantId,
        action: 'billing.subscription.cancel_scheduled',
        outcome: 'success',
        actor: {
          uid: actor.uid,
          email: actor.email,
          role: actor.role || undefined,
          rawIp: actor.rawIp,
        },
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          planId: existing.planId,
          currentPeriodEnd: existing.currentPeriodEnd,
          gatewayPropagated: Boolean(token),
          requiresManualReconciliation,
        },
      });
    } catch (auditErr) {
      console.warn('[Billing] Failed to log cancellation audit event:', auditErr);
    }
  }

  return {
    ok: true,
    subscription: updated,
    requiresManualReconciliation,
    message: 'Auto-renewal canceled. Your plan remains active until the end of the current billing period.',
  };
}

export async function executeResumeSubscription(params: {
  tenantId: string;
  body: Record<string, unknown>;
  actor: BillingActorContext;
  deps: BillingSubscriptionDeps;
}): Promise<ResumeSubscriptionOutcome> {
  const { tenantId, body, actor, deps } = params;
  const subStore = new SubscriptionStore({ db: deps.db });
  const existing = await subStore.getSubscription(tenantId);

  if (!existing || !isPaidPlanTier(existing.planId)) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'No paid subscription found to resume.',
        code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
      },
    };
  }

  if (!existing.cancelAtPeriodEnd) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'Auto-renewal is already active for this workspace.',
        code: 'ALREADY_ACTIVE',
      },
    };
  }

  if (existing.currentPeriodEnd && new Date(existing.currentPeriodEnd).getTime() <= Date.now()) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'The current billing period has already ended. Please start a new subscription.',
        code: 'PERIOD_ENDED',
      },
    };
  }

  const paymentService = deps.getPaymentService();
  if (!paymentService) {
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Payment gateway not configured',
        code: 'PSP_NOT_CONFIGURED',
      },
    };
  }

  const checkoutUrlConfig = deps.getCheckoutUrlConfig();
  const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
    body.returnUrl,
    '/app/settings?tab=billing&billing=success',
    checkoutUrlConfig
  );
  if (!validatedReturnUrl.ok) {
    return {
      ok: false,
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
      ok: false,
      status: 400,
      body: {
        error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
        code: INVALID_REDIRECT_URL_CODE,
      },
    };
  }

  const targetPlanId: PaidPlanTier = existing.planId;
  const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

  let session;
  try {
    session = await paymentService.createSubscriptionCheckoutSession({
      planId: targetPlanId,
      tenantId,
      userId: String(actor.uid || ''),
      buyerEmail: String(actor.email || body.buyerEmail || 'buyer@capewise.co.za'),
      returnUrl: validatedReturnUrl.url,
      cancelUrl: validatedCancelUrl.url,
      notifyUrl,
    });
  } catch (err: unknown) {
    if ((err as { message?: string })?.message === 'PSP_NOT_CONFIGURED') {
      return {
        ok: false,
        status: 503,
        body: {
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }
    throw err;
  }

  const existingToken = existing.gatewaySubscriptionToken?.trim() || '';
  if (deps.auditLog) {
    try {
      await deps.auditLog.logEvent({
        tenantId,
        action: 'billing.subscription.resume_checkout_initiated',
        outcome: 'success',
        actor: {
          uid: actor.uid,
          email: actor.email,
          role: actor.role || undefined,
          rawIp: actor.rawIp,
        },
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          planId: existing.planId,
          currentPeriodEnd: existing.currentPeriodEnd,
          mode: 'checkout',
          hasPriorToken: Boolean(existingToken),
        },
      });
    } catch (auditErr) {
      console.warn('[Billing] Failed to log resume checkout audit event:', auditErr);
    }
  }

  return {
    ok: true,
    mode: 'checkout',
    subscription: existing,
    session: session as unknown as Record<string, unknown>,
    message: 'Complete PayFast checkout to activate a new recurring mandate and resume auto-renewal.',
  };
}

export async function executeChangeSubscriptionPlan(params: {
  tenantId: string;
  body: Record<string, unknown>;
  actor: BillingActorContext;
  deps: BillingSubscriptionDeps;
}): Promise<ChangePlanOutcome> {
  const { tenantId, body, actor, deps } = params;

  if (!isPaidPlanTier(body.planId)) {
    return {
      ok: false,
      status: 400,
      body: {
        error: 'Invalid target plan tier. Choose pro, team, or enterprise.',
        code: 'INVALID_PLAN_TIER',
      },
    };
  }

  const targetPlanId: PaidPlanTier = body.planId;
  const targetPlan = PLAN_CATALOG[targetPlanId];
  const subStore = new SubscriptionStore({ db: deps.db });
  const [existing, tenantSnap] = await Promise.all([
    subStore.getSubscription(tenantId),
    deps.db.collection('tenants').doc(tenantId).get(),
  ]);

  const currentPlanId = existing?.planId && isPlanTier(existing.planId) ? existing.planId : 'free';
  if (
    currentPlanId === targetPlan.id &&
    existing?.status === 'active' &&
    !existing.cancelAtPeriodEnd &&
    !existing.pendingPlanId
  ) {
    return {
      ok: false,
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
      ok: false,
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
      ok: false,
      status: 503,
      body: {
        error: 'Payment gateway not configured',
        code: 'PSP_NOT_CONFIGURED',
      },
    };
  }

  const existingToken = existing?.gatewaySubscriptionToken?.trim() || '';

  // Path A: Deferred in-place PayFast recurring mandate update when an active,
  // non-canceled paid mandate token exists. Entitlements stay unchanged until
  // PayFast collects the target amount and sends a COMPLETE renewal ITN.
  if (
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
      if ((pspErr as { message?: string })?.message === 'PSP_NOT_CONFIGURED') {
        return {
          ok: false,
          status: 503,
          body: {
            error: 'PayFast merchant credentials are incomplete.',
            code: 'PSP_NOT_CONFIGURED',
          },
        };
      }
      console.error('[Billing] Upstream PayFast update error:', pspErr);
      return {
        ok: false,
        status: 502,
        body: {
          error: 'Could not reach PayFast to update your recurring mandate. Your plan was not changed.',
          code: 'PSP_UPDATE_FAILED',
        },
      };
    }

    if (!pspRes.success) {
      return {
        ok: false,
        status: 502,
        body: {
          error: pspRes.message || 'PayFast rejected the recurring plan update.',
          code: 'PSP_UPDATE_FAILED',
        },
      };
    }

    const updated = await subStore.schedulePendingPlanChange(tenantId, targetPlanId);

    if (deps.auditLog) {
      try {
        await deps.auditLog.logEvent({
          tenantId,
          action: 'billing.subscription.plan_change_scheduled',
          outcome: 'success',
          actor: {
            uid: actor.uid,
            email: actor.email,
            role: actor.role || undefined,
            rawIp: actor.rawIp,
          },
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            fromPlanId: currentPlanId,
            toPlanId: targetPlanId,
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
      ok: true,
      mode: 'in_place',
      direction,
      scheduled: true,
      pendingPlanId: targetPlanId,
      effectiveAt: updated?.currentPeriodEnd ?? existing.currentPeriodEnd ?? null,
      subscription: updated,
      message: `Plan ${direction === 'downgrade' ? 'downgrade' : 'upgrade'} to ${targetPlan.name} (R${targetPlan.monthlyPriceZar}/mo) scheduled for your next billing date. Your current plan remains active until payment is confirmed.`,
    };
  }

  // Path B: Replacement checkout session (for canceled mandates, free tier, or missing tokens)
  const paymentService = deps.getPaymentService();
  if (!paymentService) {
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Payment gateway not configured',
        code: 'PSP_NOT_CONFIGURED',
      },
    };
  }

  const checkoutUrlConfig = deps.getCheckoutUrlConfig();
  const validatedReturnUrl = resolveOptionalCheckoutRedirectUrl(
    body.returnUrl,
    '/app/settings?tab=billing&billing=success',
    checkoutUrlConfig
  );
  if (!validatedReturnUrl.ok) {
    return {
      ok: false,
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
      ok: false,
      status: 400,
      body: {
        error: 'Invalid cancelUrl: redirect URL must use an allowlisted application origin.',
        code: INVALID_REDIRECT_URL_CODE,
      },
    };
  }

  if (existing) {
    const priorTokenForCleanup = existing.cancelAtPeriodEnd ? null : (existingToken || null);
    await subStore.recordPendingPlanReplacement(tenantId, targetPlanId, priorTokenForCleanup);
  }

  const notifyUrl = resolveCheckoutNotifyUrl('/api/billing/webhook', checkoutUrlConfig);

  let session;
  try {
    session = await paymentService.createSubscriptionCheckoutSession({
      planId: targetPlanId,
      tenantId,
      userId: String(actor.uid || ''),
      buyerEmail: String(actor.email || body.buyerEmail || 'buyer@capewise.co.za'),
      returnUrl: validatedReturnUrl.url,
      cancelUrl: validatedCancelUrl.url,
      notifyUrl,
    });
  } catch (err: unknown) {
    if ((err as { message?: string })?.message === 'PSP_NOT_CONFIGURED') {
      return {
        ok: false,
        status: 503,
        body: {
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        },
      };
    }
    throw err;
  }

  if (deps.auditLog) {
    try {
      await deps.auditLog.logEvent({
        tenantId,
        action: 'billing.subscription.plan_change_initiated',
        outcome: 'success',
        actor: {
          uid: actor.uid,
          email: actor.email,
          role: actor.role || undefined,
          rawIp: actor.rawIp,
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
    ok: true,
    mode: 'checkout',
    direction,
    session: session as unknown as Record<string, unknown>,
  };
}

export interface RegisterBillingSubscriptionRoutesDeps {
  middlewares?: express.RequestHandler[];
  getTenantId: (req: express.Request, res: express.Response) => string;
  getActor: (req: express.Request) => BillingActorContext;
  getDeps: () => BillingSubscriptionDeps;
  port?: number;
}

export function registerBillingSubscriptionRoutes(
  app: express.Express,
  config: RegisterBillingSubscriptionRoutesDeps
): void {
  const mws = config.middlewares ?? [];

  app.post('/api/billing/subscription/cancel', ...mws, async (req, res) => {
    try {
      const outcome = await executeCancelSubscription({
        tenantId: config.getTenantId(req, res),
        actor: config.getActor(req),
        deps: config.getDeps(),
      });
      if (outcome.ok === false) {
        return res.status(outcome.status).json(outcome.body);
      }
      return res.json({
        success: true,
        subscription: sanitizeSubscriptionForClient(outcome.subscription),
        requiresManualReconciliation: outcome.requiresManualReconciliation,
        message: outcome.message,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message || 'Failed to cancel subscription' });
    }
  });

  app.post('/api/billing/subscription/resume', ...mws, async (req, res) => {
    try {
      const outcome = await executeResumeSubscription({
        tenantId: config.getTenantId(req, res),
        body: (req.body || {}) as Record<string, unknown>,
        actor: config.getActor(req),
        deps: config.getDeps(),
      });
      if (outcome.ok === false) {
        return res.status(outcome.status).json(outcome.body);
      }
      return res.json({
        success: true,
        mode: outcome.mode,
        subscription: sanitizeSubscriptionForClient(outcome.subscription),
        ...outcome.session,
        message: outcome.message,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message || 'Failed to resume subscription' });
    }
  });

  app.post('/api/billing/subscription/change-plan', ...mws, async (req, res) => {
    try {
      const outcome = await executeChangeSubscriptionPlan({
        tenantId: config.getTenantId(req, res),
        body: (req.body || {}) as Record<string, unknown>,
        actor: config.getActor(req),
        deps: config.getDeps(),
      });
      if (outcome.ok === false) {
        return res.status(outcome.status).json(outcome.body);
      }
      if (outcome.mode === 'in_place') {
        return res.json({
          success: true,
          mode: 'in_place',
          direction: outcome.direction,
          scheduled: outcome.scheduled,
          pendingPlanId: outcome.pendingPlanId,
          effectiveAt: outcome.effectiveAt,
          subscription: sanitizeSubscriptionForClient(outcome.subscription),
          message: outcome.message,
        });
      }
      return res.json({
        success: true,
        mode: 'checkout',
        direction: outcome.direction,
        ...outcome.session,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error)?.message || 'Failed to change subscription plan' });
    }
  });
}

export function getDefaultBillingCheckoutUrlConfig(port: number): CheckoutUrlConfig {
  return getCheckoutUrlConfigFromEnv(port);
}
