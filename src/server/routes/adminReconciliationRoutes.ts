/**
 * ============================================================
 * FILE: src/server/routes/adminReconciliationRoutes.ts
 * PURPOSE:
 *   Super-admin HTTP handlers for triaging, retrying, and resolving:
 *   1. Pending billing prior-mandate reconciliations (/subscriptions where requiresManualReconciliation == true)
 *   2. Queued commercial dossier recovery requests (/commercial_recovery_requests)
 *
 * RESPONSIBILITIES:
 *   - List pending billing reconciliations with gateway mandate tokens stripped
 *   - Idempotently retry prior-mandate cancellation via PaymentProvider.cancelSubscription
 *   - Idempotently mark billing reconciliation items resolved with operator metadata and audit log
 *   - List queued commercial recovery requests without exposing plaintext tokens
 *   - Idempotently issue a fresh short-lived download token and resend recovery email
 *   - Idempotently mark recovery requests resolved with operator metadata and audit log
 *
 * ARCHITECTURE ROLE:
 *   Route handler factory mounted in server.ts behind adminWriteLimiter and
 *   adminRequireRole(['super_admin']).
 *
 * KEY ELEMENTS:
 *   - AdminReconciliationRouteDeps
 *   - createAdminReconciliationHandlers
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ../../services/billing/SubscriptionStore.ts (sanitizeSubscriptionForClient)
 *   - ../../services/billing/types.ts (SubscriptionRecord)
 *   - ../../services/commercial/CommercialRecoveryEmailService.ts (CommercialRecoveryEmailService)
 *   - ../../services/commercial/PaymentGatewayService.ts (PaymentGatewayService, DossierProfile)
 *   - ../../services/audit/AuditLogService.ts (AuditLogService)
 *   - ../authGuard.ts (AuthedRequest)
 *
 * DATA FLOW:
 *   Input: Super-admin authenticated Express requests
 *   Output: Sanitized JSON responses, Firestore updates, outbound PSP/email retries, audit log entries
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created super-admin reconciliation and recovery queue handlers.
 * ============================================================
 */

import type { Request, Response } from 'express';
import { sanitizeSubscriptionForClient } from '../../services/billing/SubscriptionStore.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';
import { CommercialRecoveryEmailService } from '../../services/commercial/CommercialRecoveryEmailService.ts';
import type {
  DossierProfile,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import type { AuditLogService } from '../../services/audit/AuditLogService.ts';
import type { AuthedRequest } from '../authGuard.ts';

interface ReconciliationDbDocSnap {
  exists: boolean;
  id?: string;
  data: () => Record<string, unknown> | undefined;
}

interface ReconciliationDbDocRef {
  get: () => Promise<ReconciliationDbDocSnap>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

interface ReconciliationDbQuery {
  where: (field: string, op: string, value: unknown) => ReconciliationDbQuery;
  limit: (n: number) => ReconciliationDbQuery;
  get: () => Promise<{ docs: Array<{ id: string; data: () => Record<string, unknown> }> }>;
}

export interface ReconciliationDbLike {
  collection: (name: string) => {
    doc: (id: string) => ReconciliationDbDocRef;
    where: (field: string, op: string, value: unknown) => ReconciliationDbQuery;
    limit: (n: number) => ReconciliationDbQuery;
  };
}

export interface AdminReconciliationRouteDeps {
  getDb: () => ReconciliationDbLike | null;
  resolvePaymentProvider: () => {
    name?: string;
    cancelSubscription?: (params: { token: string }) => Promise<{ success: boolean; message?: string }>;
  } | null;
  getPaymentGateway: () => PaymentGatewayService | null;
  getAuditLogService: () => AuditLogService;
  createRecoveryEmailService?: (db: ReconciliationDbLike) => CommercialRecoveryEmailService;
  env?: Record<string, string | undefined>;
}

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

function sanitizeNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeDocId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return SAFE_DOC_ID_RE.test(trimmed) ? trimmed : null;
}

function serializeReconciliationSubscription(sub: SubscriptionRecord) {
  const sanitized = sanitizeSubscriptionForClient(sub);
  return {
    ...sanitized,
    hasPreviousGatewayMandate:
      typeof sub.previousGatewaySubscriptionToken === 'string' &&
      sub.previousGatewaySubscriptionToken.trim().length > 0,
  };
}

function stripSensitiveRecoveryFields(raw: Record<string, unknown>): Record<string, unknown> {
  const {
    downloadUrl: _downloadUrl,
    entitlementToken: _entitlementToken,
    token: _token,
    ...safe
  } = raw;
  return safe;
}

function getActorInfo(req: Request): {
  uid: string;
  email?: string;
  role?: string;
  rawIp?: string;
} {
  const authed = req as Partial<AuthedRequest>;
  return {
    uid: authed.auth?.decodedToken?.uid || 'super_admin',
    email: authed.auth?.decodedToken?.email,
    role: authed.auth?.identity?.role || 'super_admin',
    rawIp: req.ip,
  };
}

async function safeAuditLog(
  deps: AdminReconciliationRouteDeps,
  entry: Parameters<AuditLogService['logEvent']>[0]
): Promise<void> {
  try {
    await deps.getAuditLogService().logEvent(entry, { strict: false });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[AdminReconciliation] Audit log skipped for ${entry.action}: ${msg}`);
  }
}

export function createAdminReconciliationHandlers(deps: AdminReconciliationRouteDeps) {
  const env = deps.env ?? process.env;
  const buildRecoveryService = (db: ReconciliationDbLike) =>
    deps.createRecoveryEmailService
      ? deps.createRecoveryEmailService(db)
      : new CommercialRecoveryEmailService({ db, env });

  // 1. GET /api/admin/billing/reconciliations
  const listBillingReconciliations = async (_req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    try {
      const snap = await db
        .collection('subscriptions')
        .where('requiresManualReconciliation', '==', true)
        .limit(200)
        .get();

      const items = snap.docs
        .map((doc) => {
          const data = doc.data() as unknown as SubscriptionRecord;
          return serializeReconciliationSubscription({
            ...data,
            tenantId: data.tenantId || doc.id,
          });
        })
        .sort((a: { updatedAt?: string }, b: { updatedAt?: string }) =>
          String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
        );

      return res.status(200).json({
        count: items.length,
        items,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to list billing reconciliations:', msg);
      return res.status(500).json({
        error: 'Failed to list pending billing reconciliations',
        code: 'RECONCILIATION_LIST_FAILED',
      });
    }
  };

  // 2. POST /api/admin/billing/reconciliations/:tenantId/retry
  const retryBillingReconciliation = async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    const tenantId = sanitizeDocId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ error: 'Invalid tenantId', code: 'INVALID_TENANT_ID' });
    }

    try {
      const subRef = db.collection('subscriptions').doc(tenantId);
      const snap = await subRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Subscription not found', code: 'SUBSCRIPTION_NOT_FOUND' });
      }

      const existing = snap.data() as unknown as SubscriptionRecord;
      const priorToken = existing.previousGatewaySubscriptionToken?.trim() || '';

      if (!existing.requiresManualReconciliation && !priorToken) {
        return res.status(200).json({
          success: true,
          alreadyResolved: true,
          tenantId,
          subscription: serializeReconciliationSubscription(existing),
        });
      }

      if (!priorToken) {
        return res.status(409).json({
          error: 'No previous gateway mandate token is stored; verify with the payment gateway and mark resolved manually.',
          code: 'NO_PRIOR_MANDATE_TOKEN',
        });
      }

      const provider = deps.resolvePaymentProvider();
      if (!provider || typeof provider.cancelSubscription !== 'function') {
        return res.status(503).json({
          error: 'Payment gateway is not configured to cancel recurring mandates.',
          code: 'PSP_NOT_CONFIGURED',
        });
      }

      const actor = getActorInfo(req);
      const nowIso = new Date().toISOString();

      let cancelResult: { success: boolean; message?: string };
      try {
        cancelResult = await provider.cancelSubscription({ token: priorToken });
      } catch (cancelErr: unknown) {
        const errMsg = cancelErr instanceof Error ? cancelErr.message : String(cancelErr);
        const failedFields = {
          previousGatewaySubscriptionToken: priorToken,
          requiresManualReconciliation: true,
          priorTokenCancelError: errMsg.slice(0, 500),
          priorTokenCancelFailedAt: nowIso,
          updatedAt: nowIso,
        };
        await subRef.set(failedFields, { merge: true });
        await safeAuditLog(deps, {
          tenantId,
          action: 'billing.reconciliation.retried',
          outcome: 'error',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            resolved: false,
            error: errMsg.slice(0, 500),
          },
        });
        return res.status(502).json({
          success: false,
          resolved: false,
          tenantId,
          error: errMsg,
          code: 'PSP_CANCEL_FAILED',
          subscription: serializeReconciliationSubscription({ ...existing, ...failedFields }),
        });
      }

      if (!cancelResult.success) {
        const errMsg = cancelResult.message || 'PRIOR_TOKEN_CANCEL_FAILED';
        const failedFields = {
          previousGatewaySubscriptionToken: priorToken,
          requiresManualReconciliation: true,
          priorTokenCancelError: errMsg.slice(0, 500),
          priorTokenCancelFailedAt: nowIso,
          updatedAt: nowIso,
        };
        await subRef.set(failedFields, { merge: true });
        await safeAuditLog(deps, {
          tenantId,
          action: 'billing.reconciliation.retried',
          outcome: 'error',
          actor,
          resourceType: 'subscription',
          resourceId: tenantId,
          metadata: {
            resolved: false,
            error: errMsg.slice(0, 500),
          },
        });
        return res.status(502).json({
          success: false,
          resolved: false,
          tenantId,
          error: errMsg,
          code: 'PSP_CANCEL_FAILED',
          subscription: serializeReconciliationSubscription({ ...existing, ...failedFields }),
        });
      }

      const resolvedFields = {
        previousGatewaySubscriptionToken: null,
        requiresManualReconciliation: false,
        priorTokenCancelError: null,
        priorTokenCancelFailedAt: null,
        reconciliationResolvedAt: nowIso,
        reconciliationResolvedBy: actor.uid,
        reconciliationNote: 'Prior mandate canceled via super-admin retry',
        updatedAt: nowIso,
      };
      await subRef.set(resolvedFields, { merge: true });

      await safeAuditLog(deps, {
        tenantId,
        action: 'billing.reconciliation.retried',
        outcome: 'success',
        actor,
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          resolved: true,
          planId: existing.planId,
        },
      });

      return res.status(200).json({
        success: true,
        resolved: true,
        alreadyResolved: false,
        tenantId,
        subscription: serializeReconciliationSubscription({ ...existing, ...resolvedFields }),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to retry billing reconciliation:', msg);
      return res.status(500).json({
        error: 'Failed to retry billing reconciliation',
        code: 'RECONCILIATION_RETRY_FAILED',
      });
    }
  };

  // 3. POST /api/admin/billing/reconciliations/:tenantId/resolve
  const resolveBillingReconciliation = async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    const tenantId = sanitizeDocId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ error: 'Invalid tenantId', code: 'INVALID_TENANT_ID' });
    }

    try {
      const subRef = db.collection('subscriptions').doc(tenantId);
      const snap = await subRef.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'Subscription not found', code: 'SUBSCRIPTION_NOT_FOUND' });
      }

      const existing = snap.data() as unknown as SubscriptionRecord;
      if (!existing.requiresManualReconciliation && !existing.previousGatewaySubscriptionToken) {
        return res.status(200).json({
          success: true,
          resolved: true,
          alreadyResolved: true,
          tenantId,
          subscription: serializeReconciliationSubscription(existing),
        });
      }

      const actor = getActorInfo(req);
      const nowIso = new Date().toISOString();
      const note = sanitizeNote(req.body?.note) || 'Marked resolved by super-admin';

      const resolvedFields = {
        previousGatewaySubscriptionToken: null,
        requiresManualReconciliation: false,
        priorTokenCancelError: null,
        reconciliationResolvedAt: nowIso,
        reconciliationResolvedBy: actor.uid,
        reconciliationNote: note,
        updatedAt: nowIso,
      };
      await subRef.set(resolvedFields, { merge: true });

      await safeAuditLog(deps, {
        tenantId,
        action: 'billing.reconciliation.resolved',
        outcome: 'success',
        actor,
        resourceType: 'subscription',
        resourceId: tenantId,
        metadata: {
          planId: existing.planId,
          note,
        },
      });

      return res.status(200).json({
        success: true,
        resolved: true,
        alreadyResolved: false,
        tenantId,
        subscription: serializeReconciliationSubscription({ ...existing, ...resolvedFields }),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to resolve billing reconciliation:', msg);
      return res.status(500).json({
        error: 'Failed to resolve billing reconciliation',
        code: 'RECONCILIATION_RESOLVE_FAILED',
      });
    }
  };

  // 4. GET /api/admin/commercial/recovery-requests
  const listRecoveryRequests = async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : 'queued_for_support';
    const allowedStatuses = new Set(['queued_for_support', 'resent', 'resolved', 'all']);
    const statusFilter = allowedStatuses.has(rawStatus) ? rawStatus : 'queued_for_support';

    try {
      const coll = db.collection('commercial_recovery_requests');
      const query =
        statusFilter === 'all'
          ? coll.limit(200)
          : coll.where('status', '==', statusFilter).limit(200);
      const snap = await query.get();

      const items: Array<Record<string, unknown>> = snap.docs
        .map((doc) => {
          const data = stripSensitiveRecoveryFields(doc.data() || {});
          return {
            ...data,
            requestId: String(data.requestId || doc.id),
          } as Record<string, unknown>;
        })
        .sort((a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
        );

      return res.status(200).json({
        count: items.length,
        items,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to list recovery requests:', msg);
      return res.status(500).json({
        error: 'Failed to list commercial recovery requests',
        code: 'RECOVERY_QUEUE_LIST_FAILED',
      });
    }
  };

  // 5. POST /api/admin/commercial/recovery-requests/:requestId/retry
  const retryRecoveryRequest = async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    const requestId = sanitizeDocId(req.params.requestId);
    if (!requestId) {
      return res.status(400).json({ error: 'Invalid requestId', code: 'INVALID_REQUEST_ID' });
    }

    const gateway = deps.getPaymentGateway();
    if (!gateway) {
      return res.status(503).json({
        error: 'Payment gateway is not configured to issue recovery tokens.',
        code: 'PAYMENT_GATEWAY_UNAVAILABLE',
      });
    }

    try {
      const reqRef = db.collection('commercial_recovery_requests').doc(requestId);
      const reqSnap = await reqRef.get();
      if (!reqSnap.exists) {
        return res.status(404).json({ error: 'Recovery request not found', code: 'RECOVERY_REQUEST_NOT_FOUND' });
      }

      const existing = stripSensitiveRecoveryFields(reqSnap.data() || {});
      if (existing.status === 'resolved' || existing.status === 'resent') {
        return res.status(200).json({
          success: true,
          alreadyResolved: true,
          requestId,
          request: existing,
        });
      }

      const sealId = String(existing.sealId || '').trim();
      const buyerEmail = String(existing.buyerEmail || '').trim().toLowerCase();
      if (!sealId || !buyerEmail) {
        return res.status(422).json({
          error: 'Recovery request is missing sealId or buyerEmail.',
          code: 'INVALID_RECOVERY_RECORD',
        });
      }

      // Verify seal and paid transaction before issuing a fresh short-lived token
      const sealDoc = await db.collection('report_seals').doc(sealId).get();
      if (!sealDoc.exists) {
        return res.status(404).json({
          error: 'Dossier seal not found for recovery request.',
          code: 'SEAL_NOT_FOUND',
        });
      }
      const seal = sealDoc.data() as { id?: string; shortCode?: string; parcelId?: string };

      const txSnap = await db
        .collection('commercial_transactions')
        .where('sealId', '==', sealId)
        .where('status', '==', 'PAID')
        .get();

      const matchedTx = txSnap.docs
        .map((d: { data: () => Record<string, unknown> }) => d.data())
        .find(
          (tx: Record<string, unknown>) =>
            String(tx.buyerEmail || '').trim().toLowerCase() === buyerEmail
        );

      if (!matchedTx) {
        return res.status(404).json({
          error: 'No paid commercial transaction found for this buyer and seal.',
          code: 'PURCHASE_NOT_FOUND',
        });
      }

      const freshToken = gateway.issueEntitlementToken({
        sealId: seal.id || sealId,
        buyerEmail,
        sg26: String(seal.parcelId || ''),
        profile: matchedTx.profile as DossierProfile,
        durationHours: 1,
      });

      const apiBaseUrl = (
        env.API_BASE_URL ||
        env.APP_BASE_URL ||
        'https://capewise.co.za'
      ).replace(/\/$/, '');
      const downloadUrl = `${apiBaseUrl}/api/commercial/artifacts/${encodeURIComponent(seal.id || sealId)}/download?token=${encodeURIComponent(freshToken)}`;

      const recoveryEmailService = buildRecoveryService(db);
      const dispatchResult = await recoveryEmailService.deliverRecoveryLinkDetailed(
        {
          toEmail: buyerEmail,
          sealId: seal.id || sealId,
          shortCode: String(seal.shortCode || existing.shortCode || sealId),
          downloadUrl,
          expiresInMinutes: 60,
        },
        { skipEnqueue: true }
      );

      const actor = getActorInfo(req);
      const nowIso = new Date().toISOString();
      const nextAttemptCount = (Number(existing.attemptCount) || 1) + 1;

      if (dispatchResult.dispatched) {
        const updatedFields = {
          status: 'resent',
          dispatchedChannel: dispatchResult.channel,
          attemptCount: nextAttemptCount,
          lastError: null,
          lastAttemptedAt: nowIso,
          lastAttemptedBy: actor.uid,
          resolvedAt: nowIso,
          resolvedBy: actor.uid,
          updatedAt: nowIso,
        };
        await reqRef.set(updatedFields, { merge: true });

        await safeAuditLog(deps, {
          tenantId: 'platform',
          action: 'commercial.recovery.retried',
          outcome: 'success',
          actor,
          resourceType: 'commercial_recovery_request',
          resourceId: requestId,
          metadata: {
            sealId: seal.id || sealId,
            channel: dispatchResult.channel,
            attemptCount: nextAttemptCount,
          },
        });

        return res.status(200).json({
          success: true,
          dispatched: true,
          alreadyResolved: false,
          channel: dispatchResult.channel,
          requestId,
          request: { ...existing, ...updatedFields },
        });
      }

      const failedFields = {
        status: 'queued_for_support',
        reason: dispatchResult.reason || 'email_delivery_failed',
        attemptCount: nextAttemptCount,
        lastError: dispatchResult.error || 'Recovery email delivery failed',
        lastAttemptedAt: nowIso,
        lastAttemptedBy: actor.uid,
        updatedAt: nowIso,
      };
      await reqRef.set(failedFields, { merge: true });

      await safeAuditLog(deps, {
        tenantId: 'platform',
        action: 'commercial.recovery.retried',
        outcome: 'error',
        actor,
        resourceType: 'commercial_recovery_request',
        resourceId: requestId,
        metadata: {
          sealId: seal.id || sealId,
          reason: failedFields.reason,
          attemptCount: nextAttemptCount,
          error: failedFields.lastError,
        },
      });

      return res.status(502).json({
        success: false,
        dispatched: false,
        requestId,
        error: failedFields.lastError,
        code: 'RECOVERY_EMAIL_FAILED',
        request: { ...existing, ...failedFields },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to retry recovery request:', msg);
      return res.status(500).json({
        error: 'Failed to retry recovery request',
        code: 'RECOVERY_RETRY_FAILED',
      });
    }
  };

  // 6. POST /api/admin/commercial/recovery-requests/:requestId/resolve
  const resolveRecoveryRequest = async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
    }

    const requestId = sanitizeDocId(req.params.requestId);
    if (!requestId) {
      return res.status(400).json({ error: 'Invalid requestId', code: 'INVALID_REQUEST_ID' });
    }

    try {
      const reqRef = db.collection('commercial_recovery_requests').doc(requestId);
      const reqSnap = await reqRef.get();
      if (!reqSnap.exists) {
        return res.status(404).json({ error: 'Recovery request not found', code: 'RECOVERY_REQUEST_NOT_FOUND' });
      }

      const existing = stripSensitiveRecoveryFields(reqSnap.data() || {});
      if (existing.status === 'resolved') {
        return res.status(200).json({
          success: true,
          resolved: true,
          alreadyResolved: true,
          requestId,
          request: existing,
        });
      }

      const actor = getActorInfo(req);
      const nowIso = new Date().toISOString();
      const note = sanitizeNote(req.body?.note) || 'Marked resolved by super-admin';

      const resolvedFields = {
        status: 'resolved',
        resolvedAt: nowIso,
        resolvedBy: actor.uid,
        resolutionNote: note,
        updatedAt: nowIso,
      };
      await reqRef.set(resolvedFields, { merge: true });

      await safeAuditLog(deps, {
        tenantId: 'platform',
        action: 'commercial.recovery.resolved',
        outcome: 'success',
        actor,
        resourceType: 'commercial_recovery_request',
        resourceId: requestId,
        metadata: {
          sealId: String(existing.sealId || ''),
          note,
        },
      });

      return res.status(200).json({
        success: true,
        resolved: true,
        alreadyResolved: false,
        requestId,
        request: { ...existing, ...resolvedFields },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[AdminReconciliation] Failed to resolve recovery request:', msg);
      return res.status(500).json({
        error: 'Failed to resolve recovery request',
        code: 'RECOVERY_RESOLVE_FAILED',
      });
    }
  };

  return {
    listBillingReconciliations,
    retryBillingReconciliation,
    resolveBillingReconciliation,
    listRecoveryRequests,
    retryRecoveryRequest,
    resolveRecoveryRequest,
  };
}
