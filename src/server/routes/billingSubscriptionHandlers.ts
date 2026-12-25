/**
 * ============================================================
 * FILE: src/server/routes/billingSubscriptionHandlers.ts
 * PURPOSE:
 *   Testable Express route handler factories for tenant subscription
 *   cancellation, in-place plan switching, checkout double-billing guards,
 *   tenant billing profile updates, and server-generated PDF tax invoices.
 *
 * RESPONSIBILITIES:
 *   - Fail closed on PayFast cancel/update API errors before mutating Firestore
 *   - Block legacy subscriptions missing gatewaySubscriptionToken with audit trail
 *   - Enforce server-authoritative pricing & quotas from PLAN_CATALOG
 *   - Guard POST /api/billing/create-checkout-session against duplicate recurring tokens
 *   - Serve tenant-scoped A4 PDF tax invoices via GET /api/billing/invoices/:invoiceId/pdf
 *   - Persist optional buyer company/VAT billing profile on /tenants/{tenantId}
 *
 * ARCHITECTURE ROLE:
 *   Mounted by server.ts behind adminRequireRole(["tenant_admin", "owner"]) and
 *   resolveAuthorizedBillingTenant(req, res). Dependencies are injectable for
 *   deterministic unit and integration testing.
 *
 * KEY ELEMENTS:
 *   - checkActiveSubscriptionCheckoutGuard
 *   - createCancelSubscriptionHandler
 *   - createChangePlanHandler
 *   - createInvoicePdfHandler
 *   - createUpdateBillingProfileHandler
 *
 * DEPENDENCIES:
 *   - ../../services/billing/SubscriptionStore.js
 *   - ../../services/billing/TransactionLedger.js
 *   - ../../services/billing/planCatalog.js
 *   - ../../services/billing/invoicePdfService.js
 *   - ../../services/commercial/PaymentGatewayService.js
 *
 * DATA FLOW:
 *   Input: Authenticated tenant admin HTTP requests + Firestore + PaymentProvider
 *   Output: Verified PayFast API mutations, atomic Firestore updates, PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial implementation of PayFast cancel/update wiring and PDF invoices.
 * ============================================================
 */

import { SubscriptionStore } from '../../services/billing/SubscriptionStore.js';
import { TransactionLedger } from '../../services/billing/TransactionLedger.js';
import { PLAN_CATALOG, isPaidPlanTier } from '../../services/billing/planCatalog.js';
import {
  generateTaxInvoicePdf,
  resolveSupplierBillingConfig,
  sanitizeInvoiceFilename,
} from '../../services/billing/invoicePdfService.js';
import type { IPaymentProvider } from '../../services/commercial/PaymentGatewayService.js';
import type { TenantBillingProfile } from '../../services/billing/types.js';

export interface BillingAuditActor {
  uid: string;
  email?: string;
  role?: string;
  rawIp?: string;
}

export interface BillingAuditEvent {
  tenantId: string;
  action: string;
  outcome: 'success' | 'failure';
  actor: BillingAuditActor;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}

export interface BillingHandlerDeps {
  getDb: () => any;
  resolveAuthorizedTenant: (req: any, res: any) => string | null;
  resolveProvider: () => IPaymentProvider | null;
  logAuditEvent: (event: BillingAuditEvent) => Promise<void>;
  sendSafeError: (res: any, err: unknown, opts?: { message?: string }) => any;
  env?: Record<string, string | undefined>;
}

function extractActor(req: any): BillingAuditActor {
  const decodedToken = req.auth?.decodedToken;
  const identity = req.auth?.identity;
  return {
    uid: String(decodedToken?.uid || identity?.uid || req.auth?.uid || 'unknown'),
    email: decodedToken?.email || identity?.email || undefined,
    role: identity?.role || undefined,
    rawIp: req.ip,
  };
}

async function safeAudit(
  deps: Pick<BillingHandlerDeps, 'logAuditEvent'>,
  event: BillingAuditEvent
): Promise<void> {
  try {
    await deps.logAuditEvent(event);
  } catch (err) {
    console.warn(`[Billing] Failed to log audit event ${event.action}:`, err);
  }
}

/**
 * Guard for POST /api/billing/create-checkout-session when body.planId is set.
 * Returns true if the request was rejected (response already sent), false if checkout may proceed.
 */
export async function checkActiveSubscriptionCheckoutGuard(
  req: any,
  res: any,
  tenantId: string,
  deps: Pick<BillingHandlerDeps, 'getDb' | 'logAuditEvent'>
): Promise<boolean> {
  const db = deps.getDb();
  if (!db) return false;

  const subStore = new SubscriptionStore({ db });
  const existing = await subStore.getSubscription(tenantId);

  if (existing && existing.planId !== 'free' && existing.status === 'active' && !existing.cancelAtPeriodEnd) {
    const hasToken = Boolean(existing.gatewaySubscriptionToken && existing.gatewaySubscriptionToken.trim());
    if (hasToken) {
      res.status(409).json({
        error:
          'This workspace already has an active paid subscription. Use the in-place plan change option to switch tiers without opening a duplicate recurring checkout.',
        code: 'ACTIVE_SUBSCRIPTION_EXISTS',
        currentPlanId: existing.planId,
      });
      return true;
    }

    await safeAudit(deps, {
      tenantId,
      action: 'billing.subscription.checkout_blocked_missing_token',
      outcome: 'failure',
      actor: extractActor(req),
      resourceType: 'subscription',
      resourceId: tenantId,
      metadata: {
        currentPlanId: existing.planId,
        requestedPlanId: req.body?.planId ?? null,
      },
    });

    res.status(409).json({
      error:
        'Your active paid subscription is missing a PayFast subscription token. Contact support to switch plans or cancel recurring billing safely without double-billing.',
      code: 'MISSING_SUBSCRIPTION_TOKEN',
      currentPlanId: existing.planId,
    });
    return true;
  }

  return false;
}

/**
 * POST /api/billing/subscription/cancel
 * Calls PayFast Subscriptions Cancel API first; only updates Firestore on confirmed cancellation
 * (or idempotent already-canceled response). Fails closed on missing token or gateway errors.
 */
export function createCancelSubscriptionHandler(deps: BillingHandlerDeps) {
  return async (req: any, res: any) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }
    const tenantId = deps.resolveAuthorizedTenant(req, res);
    if (!tenantId) return;

    const actor = extractActor(req);

    try {
      const subStore = new SubscriptionStore({ db });
      const existing = await subStore.getSubscription(tenantId);
      if (!existing || existing.planId === 'free') {
        return res.status(400).json({
          error: 'No active paid subscription to cancel.',
          code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
        });
      }

      const token = existing.gatewaySubscriptionToken?.trim() || '';
      if (!token) {
        await safeAudit(deps, {
          tenantId,
          action: 'billing.subscription.cancel_blocked_missing_token',
          outcome: 'failure',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            planId: existing.planId,
            reason: 'missing_gateway_subscription_token',
          },
        });
        return res.status(409).json({
          error:
            'This legacy subscription does not have a stored PayFast subscription token and cannot be canceled automatically. Please contact support to stop recurring billing safely.',
          code: 'MISSING_SUBSCRIPTION_TOKEN',
        });
      }

      const provider = deps.resolveProvider();
      if (!provider || !provider.cancelSubscription) {
        return res.status(503).json({
          error: 'Payment gateway is not configured for subscription cancellation.',
          code: 'PSP_NOT_CONFIGURED',
        });
      }

      const gatewayResult = await provider.cancelSubscription({ token });
      if (!gatewayResult.success) {
        await safeAudit(deps, {
          tenantId,
          action: 'billing.subscription.cancel_failed',
          outcome: 'failure',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            planId: existing.planId,
            gatewayStatusCode: gatewayResult.statusCode,
          },
        });
        const status = gatewayResult.statusCode === 504 ? 504 : 502;
        return res.status(status).json({
          error:
            'PayFast could not confirm cancellation of your recurring subscription. Your billing state has not been changed. Please retry or contact support.',
          code: 'GATEWAY_CANCEL_FAILED',
        });
      }

      const updated = await subStore.cancelSubscriptionAtPeriodEnd(tenantId);
      const safeUpdated = updated
        ? (() => {
            const { gatewaySubscriptionToken: _tok, ...rest } = updated;
            return { ...rest, hasGatewayToken: Boolean(_tok && _tok.trim()) };
          })()
        : null;

      await safeAudit(deps, {
        tenantId,
        action: 'billing.subscription.cancel_scheduled',
        outcome: 'success',
        actor,
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          planId: existing.planId,
          currentPeriodEnd: existing.currentPeriodEnd,
          gatewayAlreadyCanceled: Boolean(gatewayResult.alreadyCanceled),
        },
      });

      return res.json({
        success: true,
        subscription: safeUpdated,
        alreadyCanceled: Boolean(gatewayResult.alreadyCanceled),
        message: gatewayResult.alreadyCanceled
          ? 'Auto-renewal was already canceled at PayFast. Your plan remains active until the end of the current billing period.'
          : 'Auto-renewal canceled at PayFast. Your plan remains active until the end of the current billing period.',
      });
    } catch (err: any) {
      if (err?.message === 'PSP_NOT_CONFIGURED') {
        return res.status(503).json({
          error: 'PayFast merchant credentials are incomplete. Cancellation aborted to prevent billing drift.',
          code: 'PSP_NOT_CONFIGURED',
        });
      }
      return deps.sendSafeError(res, err, { message: 'Failed to cancel subscription' });
    }
  };
}

/**
 * POST /api/billing/subscription/change-plan
 * Server-authoritative in-place plan change on the active PayFast subscription token.
 */
export function createChangePlanHandler(deps: BillingHandlerDeps) {
  return async (req: any, res: any) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }
    const tenantId = deps.resolveAuthorizedTenant(req, res);
    if (!tenantId) return;

    const actor = extractActor(req);
    const requestedPlanId = req.body?.planId;
    if (!isPaidPlanTier(requestedPlanId)) {
      return res.status(400).json({
        error: 'Invalid target plan tier. Choose pro, team, or enterprise.',
        code: 'INVALID_PLAN_TIER',
      });
    }

    const targetPlan = PLAN_CATALOG[requestedPlanId];

    try {
      const subStore = new SubscriptionStore({ db });
      const [existing, tenantSnap] = await Promise.all([
        subStore.getSubscription(tenantId),
        db.collection('tenants').doc(tenantId).get(),
      ]);

      if (!existing || existing.planId === 'free' || existing.status !== 'active') {
        return res.status(400).json({
          error: 'An active paid subscription is required for in-place plan changes. Start a new subscription checkout instead.',
          code: 'NO_ACTIVE_PAID_SUBSCRIPTION',
        });
      }

      if (existing.cancelAtPeriodEnd) {
        return res.status(409).json({
          error: 'This subscription is scheduled for cancellation at period end and cannot be modified in place.',
          code: 'SUBSCRIPTION_CANCELING',
        });
      }

      if (existing.planId === targetPlan.id) {
        return res.status(400).json({
          error: `Workspace is already subscribed to the ${targetPlan.name} plan.`,
          code: 'SAME_PLAN_TIER',
        });
      }

      const token = existing.gatewaySubscriptionToken?.trim() || '';
      if (!token) {
        await safeAudit(deps, {
          tenantId,
          action: 'billing.subscription.plan_change_blocked_missing_token',
          outcome: 'failure',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            previousPlanId: existing.planId,
            targetPlanId: targetPlan.id,
          },
        });
        return res.status(409).json({
          error:
            'This legacy subscription is missing a stored PayFast subscription token and cannot be changed in place. Contact support to migrate safely without duplicate billing.',
          code: 'MISSING_SUBSCRIPTION_TOKEN',
        });
      }

      const tenantData = tenantSnap.exists ? tenantSnap.data() || {} : {};
      const currentUsers = Number(tenantData.currentUsers ?? 1);
      if (currentUsers > targetPlan.maxUsers) {
        return res.status(409).json({
          error: `Your workspace currently has ${currentUsers} active seats, which exceeds the ${targetPlan.maxUsers}-seat limit on the ${targetPlan.name} plan. Remove excess seats before switching.`,
          code: 'SEAT_COUNT_EXCEEDS_TARGET_PLAN',
          currentUsers,
          targetMaxUsers: targetPlan.maxUsers,
        });
      }

      const provider = deps.resolveProvider();
      if (!provider || !provider.updateSubscription) {
        return res.status(503).json({
          error: 'Payment gateway is not configured for in-place plan updates.',
          code: 'PSP_NOT_CONFIGURED',
        });
      }

      const gatewayResult = await provider.updateSubscription({
        token,
        amountZar: targetPlan.monthlyPriceZar,
      });

      if (!gatewayResult.success) {
        await safeAudit(deps, {
          tenantId,
          action: 'billing.subscription.plan_change_failed',
          outcome: 'failure',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            previousPlanId: existing.planId,
            targetPlanId: targetPlan.id,
            gatewayStatusCode: gatewayResult.statusCode,
          },
        });
        const status = gatewayResult.statusCode === 504 ? 504 : 502;
        return res.status(status).json({
          error:
            'PayFast could not update your recurring subscription amount. Your workspace plan has not been changed. Please retry or contact support.',
          code: 'GATEWAY_UPDATE_FAILED',
        });
      }

      const updated = await subStore.updateSubscriptionPlan(tenantId, {
        planId: targetPlan.id,
        exportQuota: targetPlan.exportQuota,
        maxUsers: targetPlan.maxUsers,
        monthlyPriceZar: targetPlan.monthlyPriceZar,
      });
      const safeUpdated = updated
        ? (() => {
            const { gatewaySubscriptionToken: _tok, ...rest } = updated;
            return { ...rest, hasGatewayToken: Boolean(_tok && _tok.trim()) };
          })()
        : null;

      await safeAudit(deps, {
        tenantId,
        action: 'billing.subscription.plan_changed',
        outcome: 'success',
        actor,
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          previousPlanId: existing.planId,
          newPlanId: targetPlan.id,
          newMonthlyPriceZar: targetPlan.monthlyPriceZar,
          newMaxUsers: targetPlan.maxUsers,
          newExportQuota: targetPlan.exportQuota,
        },
      });

      const direction: 'upgrade' | 'downgrade' =
        targetPlan.monthlyPriceZar < (PLAN_CATALOG[existing.planId]?.monthlyPriceZar ?? 0)
          ? 'downgrade'
          : 'upgrade';

      return res.json({
        success: true,
        mode: 'in_place',
        direction,
        subscription: safeUpdated,
        seatUsage: {
          currentUsers,
          maxUsers: targetPlan.maxUsers,
        },
        message: `Workspace switched to ${targetPlan.name} (R${targetPlan.monthlyPriceZar}/mo). Your existing PayFast subscription was updated in place.`,
      });
    } catch (err: any) {
      if (err?.message === 'PSP_NOT_CONFIGURED') {
        return res.status(503).json({
          error: 'PayFast merchant credentials are incomplete.',
          code: 'PSP_NOT_CONFIGURED',
        });
      }
      return deps.sendSafeError(res, err, { message: 'Failed to change subscription plan' });
    }
  };
}

/**
 * PUT /api/billing/profile
 * Persists optional buyer company name, VAT registration number, billing address, and billing email.
 */
export function createUpdateBillingProfileHandler(deps: BillingHandlerDeps) {
  return async (req: any, res: any) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }
    const tenantId = deps.resolveAuthorizedTenant(req, res);
    if (!tenantId) return;

    const body = req.body || {};
    const sanitizeField = (val: unknown, maxLen: number): string | null => {
      if (typeof val !== 'string') return null;
      const trimmed = val.trim();
      return trimmed ? trimmed.slice(0, maxLen) : null;
    };

    const companyName = sanitizeField(body.companyName, 120);
    const vatNumber = sanitizeField(body.vatNumber, 32);
    const billingAddress = sanitizeField(body.billingAddress, 240);
    const billingEmail = sanitizeField(body.billingEmail, 120);

    if (billingEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billingEmail)) {
      return res.status(400).json({
        error: 'Please enter a valid billing email address.',
        code: 'INVALID_BILLING_EMAIL',
      });
    }

    if (vatNumber && !/^[A-Za-z0-9\-\s]{6,32}$/.test(vatNumber)) {
      return res.status(400).json({
        error: 'VAT number must be between 6 and 32 alphanumeric characters.',
        code: 'INVALID_VAT_NUMBER',
      });
    }

    try {
      const nowIso = new Date().toISOString();
      const billingProfile: TenantBillingProfile = {
        companyName,
        vatNumber,
        billingAddress,
        billingEmail,
        updatedAt: nowIso,
      };

      await db.collection('tenants').doc(tenantId).set(
        {
          billingProfile,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      return res.json({
        success: true,
        billingProfile,
      });
    } catch (err) {
      return deps.sendSafeError(res, err, { message: 'Failed to update billing profile' });
    }
  };
}

/**
 * GET /api/billing/invoices/:invoiceId/pdf
 * Generates and streams a tenant-scoped SARS-ready A4 PDF tax invoice.
 */
export function createInvoicePdfHandler(deps: BillingHandlerDeps) {
  return async (req: any, res: any) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }
    const tenantId = deps.resolveAuthorizedTenant(req, res);
    if (!tenantId) return;

    const invoiceId = typeof req.params?.invoiceId === 'string' ? req.params.invoiceId.trim() : '';
    if (!invoiceId) {
      return res.status(400).json({ error: 'Invoice ID is required', code: 'INVALID_INVOICE_ID' });
    }

    try {
      const ledger = new TransactionLedger({ db });
      const tx = await ledger.getTransactionByIdOrInvoiceNumber(tenantId, invoiceId);
      if (!tx || tx.tenantId !== tenantId) {
        return res.status(404).json({
          error: 'Invoice not found for this workspace.',
          code: 'INVOICE_NOT_FOUND',
        });
      }

      const tenantSnap = await db.collection('tenants').doc(tenantId).get();
      const tenantData = tenantSnap.exists ? tenantSnap.data() || {} : {};
      const workspaceName = typeof tenantData.name === 'string' && tenantData.name.trim()
        ? tenantData.name.trim()
        : tenantId;
      const billingProfile = (tenantData.billingProfile || null) as TenantBillingProfile | null;

      const pdfBytes = await generateTaxInvoicePdf({
        transaction: tx,
        workspaceName,
        billingProfile,
        supplier: resolveSupplierBillingConfig(deps.env ?? process.env),
      });

      const filename = sanitizeInvoiceFilename(tx.invoiceNumber || tx.id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(Buffer.from(pdfBytes));
    } catch (err) {
      return deps.sendSafeError(res, err, { message: 'Failed to generate tax invoice PDF' });
    }
  };
}
