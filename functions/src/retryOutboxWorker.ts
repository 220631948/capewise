/**
 * ============================================================
 * FILE: functions/src/retryOutboxWorker.ts
 * PURPOSE:
 *   Scheduled Firebase Cloud Function worker that drains durable retry
 *   outbox queues for:
 *   1. Failed PayFast prior-mandate subscription cancellations
 *      (`billing_retry_outbox`), clearing `requiresManualReconciliation`
 *      and `previousGatewaySubscriptionToken` on `subscriptions/{tenantId}`
 *      once PayFast confirms cancellation.
 *   2. Queued commercial dossier recovery email requests
 *      (`commercial_recovery_requests`), minting a fresh short-lived
 *      HMAC-SHA256 entitlement token on each attempt and delivering via
 *      Resend or the configured email webhook.
 *
 * RESPONSIBILITIES:
 *   - Claim due jobs via Firestore transaction lease locks so concurrent
 *     runs never send duplicate emails or cancellation requests
 *   - Enforce 10-second `AbortSignal.timeout(10000)` on all outbound HTTP calls
 *   - Reschedule transient failures with exponential backoff
 *   - Transition jobs that exhaust max attempts to `dead_letter`, emitting
 *     a structured error alert and notifying `OPS_ALERT_WEBHOOK_URL`
 *
 * ARCHITECTURE ROLE:
 *   Scheduled background worker re-exported from `functions/src/index.ts`.
 *   Shares environment secrets (`PAYFAST_*`, `PAYMENT_HMAC_SECRET`,
 *   `RESEND_API_KEY`, `RECOVERY_EMAIL_*`, `API_BASE_URL`,
 *   `OPS_ALERT_WEBHOOK_URL`) with the Express runtime (`server.ts`).
 *
 * KEY ELEMENTS:
 *   - processRetryOutbox — `onSchedule('every 5 minutes')` Cloud Function
 *   - processRetryOutboxBatch — testable batch processor with injectable deps
 *   - computeExponentialBackoffMs, buildPayFastSubscriptionSignature,
 *     mintRecoveryEntitlementToken
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - firebase-functions/v2/scheduler (`onSchedule`)
 *   - firebase-functions/logger
 *   - firebase-admin/firestore (`Firestore`)
 *   - ./admin (`getAdminDb`)
 *
 * DATA FLOW:
 *   Input:
 *     Due documents in `billing_retry_outbox` and `commercial_recovery_requests`
 *   Output:
 *     PayFast cancellation calls, recovery emails with fresh tokens,
 *     reconciled `subscriptions/{tenantId}` docs, dead-letter transitions,
 *     structured error alerts, and ops webhook notifications.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial scheduled retry outbox worker with transactional
 *     lease locking, exponential backoff, fresh entitlement token minting,
 *     and dead-letter escalation.
 *
 * AI AGENT NOTES:
 *   - Keep `functions/` self-contained: do not import from root `src/`.
 *   - Never persist raw entitlement tokens or `downloadUrl` in Firestore or logs.
 * ============================================================
 */
import crypto from 'node:crypto';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as functionsLogger from 'firebase-functions/logger';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';

export const BILLING_RETRY_OUTBOX_COLLECTION = 'billing_retry_outbox';
export const COMMERCIAL_RECOVERY_REQUESTS_COLLECTION = 'commercial_recovery_requests';
export const SUBSCRIPTIONS_COLLECTION = 'subscriptions';
export const REPORT_SEALS_COLLECTION = 'report_seals';
export const COMMERCIAL_TRANSACTIONS_COLLECTION = 'commercial_transactions';

export const OUTBOUND_HTTP_TIMEOUT_MS = 10_000;
export const DEFAULT_LEASE_DURATION_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 60_000;
export const DEFAULT_MAX_DELAY_MS = 60 * 60 * 1000;
export const DEFAULT_BATCH_LIMIT = 25;

export interface RetryWorkerLogger {
  info: (message: string, ...args: unknown[]) => void;
  warn: (message: string, ...args: unknown[]) => void;
  error: (message: string, ...args: unknown[]) => void;
}

export interface RetryWorkerDocSnapshot {
  exists: boolean;
  id?: string;
  data: () => Record<string, unknown> | undefined;
}

export interface RetryWorkerQueryDocSnapshot {
  id: string;
  data: () => Record<string, unknown>;
}

export interface RetryWorkerQuerySnapshot {
  docs: RetryWorkerQueryDocSnapshot[];
}

export interface RetryWorkerDocRef {
  get: () => Promise<RetryWorkerDocSnapshot>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

export interface RetryWorkerQuery {
  where: (field: string, op: '==', value: unknown) => RetryWorkerQuery;
  limit: (limit: number) => RetryWorkerQuery;
  get: () => Promise<RetryWorkerQuerySnapshot>;
}

export interface RetryWorkerCollectionRef {
  doc: (id: string) => RetryWorkerDocRef;
  where: (field: string, op: '==', value: unknown) => RetryWorkerQuery;
}

export interface RetryWorkerTransaction {
  get: (ref: RetryWorkerDocRef) => Promise<RetryWorkerDocSnapshot>;
  set: (ref: RetryWorkerDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
}

export interface RetryWorkerDb {
  collection: (name: string) => RetryWorkerCollectionRef;
  runTransaction: <T>(updateFunction: (transaction: RetryWorkerTransaction) => Promise<T>) => Promise<T>;
}

export interface RetryWorkerDeps {
  db: RetryWorkerDb;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: RetryWorkerLogger;
  now?: () => Date;
  workerId?: string;
}

export interface RetryWorkerOptions {
  batchLimit?: number;
  leaseDurationMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  defaultMaxAttempts?: number;
}

export interface RetryOutboxBatchSummary {
  billingProcessed: number;
  billingSucceeded: number;
  billingRescheduled: number;
  billingDeadLettered: number;
  recoveryProcessed: number;
  recoverySucceeded: number;
  recoveryRescheduled: number;
  recoveryDeadLettered: number;
  skippedByLease: number;
}

export interface DeadLetterAlertPayload {
  severity: 'ERROR';
  alertType: 'RETRY_OUTBOX_DEAD_LETTER';
  collection: string;
  jobId: string;
  jobType: 'cancel_prior_subscription' | 'commercial_recovery_email';
  attempts: number;
  maxAttempts: number;
  lastError: string;
  deadLetteredAt: string;
  tenantId?: string;
  gatewayPaymentId?: string;
  sealId?: string;
}

function sanitizeErrorMessage(value: string): string {
  return value
    .replace(/token=[^&\s"']+/gi, 'token=[REDACTED]')
    .slice(0, 500);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeExponentialBackoffMs(
  attempts: number,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS
): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(baseDelayMs * Math.pow(2, exponent), maxDelayMs);
}

/**
 * Build MD5 signature for PayFast Subscriptions API v1 requests.
 * Matches `PayFastPaymentProvider.buildSubscriptionApiSignature` in Express runtime.
 */
export function buildPayFastSubscriptionSignature(
  params: Record<string, string | number | undefined>,
  passphrase: string
): string {
  const cleanPassphrase = passphrase.trim();
  if (!cleanPassphrase) {
    throw new Error('PSP_NOT_CONFIGURED');
  }

  const signedEntries: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      signedEntries[key] = String(value).trim();
    }
  }
  signedEntries.passphrase = cleanPassphrase;

  const paramString = Object.keys(signedEntries)
    .sort()
    .map(
      (key) =>
        `${key}=${encodeURIComponent(signedEntries[key]).replace(/%20/g, '+')}`
    )
    .join('&');

  return crypto.createHash('md5').update(paramString).digest('hex');
}

/**
 * Mint an HMAC-SHA256 signed short-lived entitlement token compatible with
 * `PaymentGatewayService.verifyEntitlementToken` in Express runtime.
 */
export function mintRecoveryEntitlementToken(
  params: {
    sealId: string;
    buyerEmail: string;
    durationHours?: number;
    uid?: string;
    sg26?: string;
    profile?: string;
  },
  secretKey: string,
  nowMs = Date.now()
): string {
  const cleanSecret = secretKey.trim();
  if (!cleanSecret) {
    throw new Error('ENTITLEMENT_SECRET_NOT_CONFIGURED');
  }

  const durationHours = params.durationHours ?? 1;
  const expiresAt = nowMs + durationHours * 3600 * 1000;
  const payload = JSON.stringify({
    sealId: params.sealId,
    buyerEmail: params.buyerEmail.toLowerCase().trim(),
    expiresAt,
    uid: params.uid,
    sg26: params.sg26,
    profile: params.profile,
  });

  const encodedPayload = Buffer.from(payload).toString('base64url');
  const signature = crypto
    .createHmac('sha256', cleanSecret)
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${signature}`;
}

async function cancelPayFastSubscription(
  token: string,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
  nowDate: Date
): Promise<{ success: boolean; message?: string }> {
  const merchantId = env.PAYFAST_MERCHANT_ID?.trim();
  const merchantKey = env.PAYFAST_MERCHANT_KEY?.trim();
  const passphrase = env.PAYFAST_PASSPHRASE?.trim();

  if (!merchantId || !merchantKey || !passphrase) {
    return { success: false, message: 'PSP_NOT_CONFIGURED' };
  }

  const cleanToken = token.trim();
  if (!cleanToken) {
    return { success: false, message: 'MISSING_SUBSCRIPTION_TOKEN' };
  }

  const version = 'v1';
  const timestamp = nowDate.toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const signature = buildPayFastSubscriptionSignature(
    {
      'merchant-id': merchantId,
      version,
      timestamp,
    },
    passphrase
  );

  const isSandbox = env.PAYFAST_SANDBOX !== 'false';
  const testingQuery = isSandbox ? '?testing=true' : '';
  const url = `https://api.payfast.co.za/subscriptions/${encodeURIComponent(cleanToken)}/cancel${testingQuery}`;

  try {
    const response = await fetchImpl(url, {
      method: 'PUT',
      headers: {
        'merchant-id': merchantId,
        version,
        timestamp,
        signature,
      },
      signal: AbortSignal.timeout(OUTBOUND_HTTP_TIMEOUT_MS),
    });

    let parsedBody: unknown = null;
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = await response.text().catch(() => null);
    }

    const parsedRecord =
      typeof parsedBody === 'object' && parsedBody !== null
        ? (parsedBody as Record<string, unknown>)
        : null;

    const apiSuccess =
      response.ok &&
      (parsedRecord === null ||
        parsedRecord.status === undefined ||
        String(parsedRecord.status).toLowerCase() === 'success');

    if (apiSuccess) {
      return { success: true };
    }

    const parsedData =
      parsedRecord && typeof parsedRecord.data === 'object' && parsedRecord.data !== null
        ? (parsedRecord.data as Record<string, unknown>)
        : null;
    const detail = parsedRecord
      ? String(parsedData?.response || parsedData?.message || parsedRecord.status || '')
      : typeof parsedBody === 'string'
        ? parsedBody
        : '';
    return {
      success: false,
      message: detail || `PAYFAST_HTTP_${response.status}`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, message: sanitizeErrorMessage(msg) };
  }
}

async function dispatchRecoveryEmail(
  params: {
    toEmail: string;
    sealId: string;
    shortCode: string;
    downloadUrl: string;
    expiresInMinutes: number;
  },
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch
): Promise<{ dispatched: boolean; channel?: 'resend' | 'webhook'; error?: string }> {
  const safeCode = params.shortCode || params.sealId;
  const subject = `Your CapeWise dossier download link (${safeCode})`;
  const text = [
    'Hello,',
    '',
    `A fresh download link was requested for your CapeWise sealed dossier (${safeCode}).`,
    '',
    'Download your sealed PDF using the link below:',
    params.downloadUrl,
    '',
    `This link expires in ${params.expiresInMinutes} minutes. If you did not request this link, you can safely ignore this email.`,
  ].join('\n');

  const html = [
    '<p>Hello,</p>',
    `<p>A fresh download link was requested for your CapeWise sealed dossier (<strong>${escapeHtml(safeCode)}</strong>).</p>`,
    `<p><a href="${escapeHtml(params.downloadUrl)}">Download your sealed PDF</a></p>`,
    `<p>This link expires in ${params.expiresInMinutes} minutes. If you did not request this link, you can safely ignore this email.</p>`,
  ].join('');

  const fromEmail =
    env.RECOVERY_EMAIL_FROM || env.INVITE_EMAIL_FROM || 'no-reply@capewise.co.za';
  const resendApiKey = env.RESEND_API_KEY?.trim();
  const webhookUrl =
    env.RECOVERY_EMAIL_WEBHOOK_URL?.trim() || env.INVITE_EMAIL_WEBHOOK_URL?.trim();

  if (resendApiKey) {
    try {
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.toEmail],
          subject,
          text,
          html,
        }),
        signal: AbortSignal.timeout(OUTBOUND_HTTP_TIMEOUT_MS),
      });

      if (response.ok) {
        return { dispatched: true, channel: 'resend' };
      }
      return { dispatched: false, error: `RESEND_HTTP_${response.status}` };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { dispatched: false, error: sanitizeErrorMessage(msg) };
    }
  }

  if (webhookUrl) {
    try {
      const response = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: params.toEmail,
          subject,
          text,
          html,
          sealId: params.sealId,
          shortCode: params.shortCode,
          downloadUrl: params.downloadUrl,
          expiresInMinutes: params.expiresInMinutes,
        }),
        signal: AbortSignal.timeout(OUTBOUND_HTTP_TIMEOUT_MS),
      });

      if (response.ok) {
        return { dispatched: true, channel: 'webhook' };
      }
      return { dispatched: false, error: `WEBHOOK_HTTP_${response.status}` };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { dispatched: false, error: sanitizeErrorMessage(msg) };
    }
  }

  return { dispatched: false, error: 'OUTBOUND_MAIL_UNCONFIGURED' };
}

async function emitDeadLetterAlert(
  alert: DeadLetterAlertPayload,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
  logger: RetryWorkerLogger
): Promise<void> {
  logger.error(JSON.stringify(alert));

  const webhookUrl =
    env.OPS_ALERT_WEBHOOK_URL?.trim() || env.ALERT_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return;
  }

  try {
    const response = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alert),
      signal: AbortSignal.timeout(OUTBOUND_HTTP_TIMEOUT_MS),
    });
    if (!response.ok) {
      logger.error(
        JSON.stringify({
          severity: 'ERROR',
          event: 'retry_outbox.ops_alert_webhook_failed',
          jobId: alert.jobId,
          status: response.status,
        })
      );
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error(
      JSON.stringify({
        severity: 'ERROR',
        event: 'retry_outbox.ops_alert_webhook_error',
        jobId: alert.jobId,
        error: sanitizeErrorMessage(msg),
      })
    );
  }
}

async function queryCandidateDocIds(
  db: RetryWorkerDb,
  collectionName: string,
  pendingStatus: string,
  nowIso: string,
  batchLimit: number
): Promise<string[]> {
  const ids = new Set<string>();
  const col = db.collection(collectionName);

  // 1. Fetch pending/queued jobs
  const pendingSnap = await col
    .where('status', '==', pendingStatus)
    .limit(batchLimit)
    .get();
  for (const doc of pendingSnap.docs ?? []) {
    const data = doc.data() as Record<string, unknown> | undefined;
    if (!data) continue;
    const nextRetryAt = typeof data.nextRetryAt === 'string' ? data.nextRetryAt : null;
    if (!nextRetryAt || nextRetryAt <= nowIso) {
      ids.add(doc.id);
    }
  }

  // 2. Fetch stale processing jobs whose lease has expired
  if (ids.size < batchLimit) {
    const processingSnap = await col
      .where('status', '==', 'processing')
      .limit(batchLimit - ids.size)
      .get();
    for (const doc of processingSnap.docs ?? []) {
      const data = doc.data() as Record<string, unknown> | undefined;
      if (!data) continue;
      const leaseExpiresAt =
        typeof data.leaseExpiresAt === 'string' ? data.leaseExpiresAt : null;
      if (leaseExpiresAt && leaseExpiresAt <= nowIso) {
        ids.add(doc.id);
      }
    }
  }

  return Array.from(ids).slice(0, batchLimit);
}

async function claimJobWithLease(
  db: RetryWorkerDb,
  collectionName: string,
  docId: string,
  pendingStatus: string,
  workerId: string,
  nowMs: number,
  leaseDurationMs: number
): Promise<{ claimed: boolean; data?: Record<string, unknown> }> {
  const docRef = db.collection(collectionName).doc(docId);
  const nowIso = new Date(nowMs).toISOString();
  const leaseExpiresAt = new Date(nowMs + leaseDurationMs).toISOString();

  return db.runTransaction(async (transaction: RetryWorkerTransaction) => {
    const snap = await transaction.get(docRef);
    if (!snap.exists) {
      return { claimed: false };
    }
    const data = (snap.data() || {}) as Record<string, unknown>;
    const status = String(data.status || '');

    const isEligiblePending =
      status === pendingStatus &&
      (!data.nextRetryAt || String(data.nextRetryAt) <= nowIso);
    const isExpiredLease =
      status === 'processing' &&
      typeof data.leaseExpiresAt === 'string' &&
      data.leaseExpiresAt <= nowIso;

    if (!isEligiblePending && !isExpiredLease) {
      return { claimed: false };
    }

    const nextAttempts = (typeof data.attempts === 'number' ? data.attempts : 0) + 1;
    const claimedPatch = {
      status: 'processing',
      leaseOwner: workerId,
      leaseExpiresAt,
      attempts: nextAttempts,
      lastAttemptAt: nowIso,
      updatedAt: nowIso,
    };

    transaction.set(docRef, claimedPatch, { merge: true });
    return {
      claimed: true,
      data: { ...data, ...claimedPatch },
    };
  });
}

async function processBillingCancelJob(
  docId: string,
  job: Record<string, unknown>,
  deps: {
    db: RetryWorkerDb;
    env: Record<string, string | undefined>;
    fetchImpl: typeof fetch;
    logger: RetryWorkerLogger;
    nowDate: Date;
    baseDelayMs: number;
    maxDelayMs: number;
    defaultMaxAttempts: number;
  }
): Promise<'succeeded' | 'rescheduled' | 'dead_letter'> {
  const { db, env, fetchImpl, logger, nowDate, baseDelayMs, maxDelayMs, defaultMaxAttempts } = deps;
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const jobRef = db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc(docId);
  const priorToken = String(job.priorSubscriptionToken || '').trim();
  const tenantId = String(job.tenantId || '').trim();
  const attempts = typeof job.attempts === 'number' ? job.attempts : 1;
  const maxAttempts =
    typeof job.maxAttempts === 'number' && job.maxAttempts > 0
      ? job.maxAttempts
      : defaultMaxAttempts;

  const cancelRes = await cancelPayFastSubscription(priorToken, env, fetchImpl, nowDate);

  if (cancelRes.success) {
    if (tenantId) {
      const subRef = db.collection(SUBSCRIPTIONS_COLLECTION).doc(tenantId);
      await db.runTransaction(async (transaction: RetryWorkerTransaction) => {
        const subSnap = await transaction.get(subRef);
        if (subSnap.exists) {
          const subData = (subSnap.data() || {}) as Record<string, unknown>;
          const currentPriorToken = String(subData.previousGatewaySubscriptionToken || '').trim();
          if (!currentPriorToken || currentPriorToken === priorToken) {
            transaction.set(
              subRef,
              {
                previousGatewaySubscriptionToken: null,
                requiresManualReconciliation: false,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        }
        transaction.set(
          jobRef,
          {
            status: 'completed',
            completedAt: nowIso,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: null,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });
    } else {
      await jobRef.set(
        {
          status: 'completed',
          completedAt: nowIso,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: null,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }
    return 'succeeded';
  }

  const errorMessage = sanitizeErrorMessage(cancelRes.message || 'PRIOR_TOKEN_CANCEL_FAILED');
  if (attempts >= maxAttempts) {
    await jobRef.set(
      {
        status: 'dead_letter',
        deadLetteredAt: nowIso,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: errorMessage,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    await emitDeadLetterAlert(
      {
        severity: 'ERROR',
        alertType: 'RETRY_OUTBOX_DEAD_LETTER',
        collection: BILLING_RETRY_OUTBOX_COLLECTION,
        jobId: docId,
        jobType: 'cancel_prior_subscription',
        attempts,
        maxAttempts,
        lastError: errorMessage,
        deadLetteredAt: nowIso,
        tenantId: tenantId || undefined,
        gatewayPaymentId:
          typeof job.gatewayPaymentId === 'string' ? job.gatewayPaymentId : undefined,
      },
      env,
      fetchImpl,
      logger
    );
    return 'dead_letter';
  }

  const delayMs = computeExponentialBackoffMs(attempts, baseDelayMs, maxDelayMs);
  const nextRetryAt = new Date(nowMs + delayMs).toISOString();
  await jobRef.set(
    {
      status: 'pending',
      nextRetryAt,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: errorMessage,
      updatedAt: nowIso,
    },
    { merge: true }
  );
  return 'rescheduled';
}

async function resolveRecoveryEntitlementMetadata(
  db: RetryWorkerDb,
  job: Record<string, unknown>
): Promise<{ sg26?: string; profile?: string; uid?: string }> {
  let sg26 = typeof job.sg26 === 'string' && job.sg26.trim() ? job.sg26.trim() : undefined;
  let profile =
    typeof job.profile === 'string' && job.profile.trim() ? job.profile.trim() : undefined;
  let uid = typeof job.uid === 'string' && job.uid.trim() ? job.uid.trim() : undefined;

  if (sg26 && profile) {
    return { sg26, profile, uid };
  }

  const sealId = String(job.sealId || '').trim();
  const buyerEmail = String(job.buyerEmail || '').trim().toLowerCase();
  if (!sealId) {
    return { sg26, profile, uid };
  }

  try {
    if (!sg26) {
      const sealSnap = await db.collection(REPORT_SEALS_COLLECTION).doc(sealId).get();
      if (sealSnap.exists) {
        const sealData = sealSnap.data() as Record<string, unknown> | undefined;
        if (typeof sealData?.parcelId === 'string' && sealData.parcelId.trim()) {
          sg26 = sealData.parcelId.trim();
        }
      }
    }

    if (!profile) {
      const txSnap = await db
        .collection(COMMERCIAL_TRANSACTIONS_COLLECTION)
        .where('sealId', '==', sealId)
        .where('status', '==', 'PAID')
        .limit(5)
        .get();
      const matchedTx = (txSnap.docs ?? [])
        .map((d: { data: () => Record<string, unknown> }) => d.data())
        .find(
          (tx: Record<string, unknown>) =>
            String(tx.buyerEmail || '').trim().toLowerCase() === buyerEmail
        );
      if (matchedTx) {
        if (typeof matchedTx.profile === 'string' && matchedTx.profile.trim()) {
          profile = matchedTx.profile.trim();
        }
        if (!uid && typeof matchedTx.uid === 'string' && matchedTx.uid.trim()) {
          uid = matchedTx.uid.trim();
        }
      }
    }
  } catch {
    // Non-fatal fallback lookup failure; proceed with whatever metadata is present
  }

  return { sg26, profile, uid };
}

async function processRecoveryEmailJob(
  docId: string,
  job: Record<string, unknown>,
  deps: {
    db: RetryWorkerDb;
    env: Record<string, string | undefined>;
    fetchImpl: typeof fetch;
    logger: RetryWorkerLogger;
    nowDate: Date;
    baseDelayMs: number;
    maxDelayMs: number;
    defaultMaxAttempts: number;
  }
): Promise<'succeeded' | 'rescheduled' | 'dead_letter'> {
  const { db, env, fetchImpl, logger, nowDate, baseDelayMs, maxDelayMs, defaultMaxAttempts } = deps;
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const jobRef = db.collection(COMMERCIAL_RECOVERY_REQUESTS_COLLECTION).doc(docId);

  const sealId = String(job.sealId || '').trim();
  const shortCode = String(job.shortCode || sealId).trim();
  const buyerEmail = String(job.buyerEmail || '').trim().toLowerCase();
  const expiresInMinutes =
    typeof job.expiresInMinutes === 'number' && job.expiresInMinutes > 0
      ? job.expiresInMinutes
      : 60;
  const attempts = typeof job.attempts === 'number' ? job.attempts : 1;
  const maxAttempts =
    typeof job.maxAttempts === 'number' && job.maxAttempts > 0
      ? job.maxAttempts
      : defaultMaxAttempts;

  let dispatchError = 'RECOVERY_EMAIL_DELIVERY_FAILED';

  if (!sealId || !buyerEmail) {
    dispatchError = 'INVALID_RECOVERY_REQUEST_PAYLOAD';
  } else {
    const secretKey = env.PAYMENT_HMAC_SECRET || env.COMMERCIAL_SECRET_KEY || '';
    if (!secretKey.trim()) {
      dispatchError = 'ENTITLEMENT_SECRET_NOT_CONFIGURED';
    } else {
      const metadata = await resolveRecoveryEntitlementMetadata(db, job);
      const freshToken = mintRecoveryEntitlementToken(
        {
          sealId,
          buyerEmail,
          sg26: metadata.sg26,
          profile: metadata.profile,
          uid: metadata.uid,
          durationHours: expiresInMinutes / 60,
        },
        secretKey,
        nowMs
      );
      const apiBaseUrl = (
        env.API_BASE_URL ||
        env.APP_BASE_URL ||
        'https://capewise.co.za'
      ).replace(/\/$/, '');
      const downloadUrl = `${apiBaseUrl}/api/commercial/artifacts/${encodeURIComponent(sealId)}/download?token=${encodeURIComponent(freshToken)}`;

      const sendResult = await dispatchRecoveryEmail(
        {
          toEmail: buyerEmail,
          sealId,
          shortCode,
          downloadUrl,
          expiresInMinutes,
        },
        env,
        fetchImpl
      );

      if (sendResult.dispatched) {
        await jobRef.set(
          {
            status: 'delivered',
            deliveredAt: nowIso,
            deliveredChannel: sendResult.channel ?? 'resend',
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: null,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        return 'succeeded';
      }

      dispatchError = sanitizeErrorMessage(sendResult.error || 'RECOVERY_EMAIL_DELIVERY_FAILED');
    }
  }

  if (attempts >= maxAttempts) {
    await jobRef.set(
      {
        status: 'dead_letter',
        deadLetteredAt: nowIso,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: dispatchError,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    await emitDeadLetterAlert(
      {
        severity: 'ERROR',
        alertType: 'RETRY_OUTBOX_DEAD_LETTER',
        collection: COMMERCIAL_RECOVERY_REQUESTS_COLLECTION,
        jobId: docId,
        jobType: 'commercial_recovery_email',
        attempts,
        maxAttempts,
        lastError: dispatchError,
        deadLetteredAt: nowIso,
        sealId: sealId || undefined,
      },
      env,
      fetchImpl,
      logger
    );
    return 'dead_letter';
  }

  const delayMs = computeExponentialBackoffMs(attempts, baseDelayMs, maxDelayMs);
  const nextRetryAt = new Date(nowMs + delayMs).toISOString();
  await jobRef.set(
    {
      status: 'queued_for_support',
      nextRetryAt,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: dispatchError,
      updatedAt: nowIso,
    },
    { merge: true }
  );
  return 'rescheduled';
}

export async function processRetryOutboxBatch(
  deps: RetryWorkerDeps,
  options: RetryWorkerOptions = {}
): Promise<RetryOutboxBatchSummary> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger: RetryWorkerLogger = deps.logger ?? {
    info: (msg, ...args) => functionsLogger.info(msg, ...args),
    warn: (msg, ...args) => functionsLogger.warn(msg, ...args),
    error: (msg, ...args) => functionsLogger.error(msg, ...args),
  };
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const workerId =
    deps.workerId ?? `retry_worker_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;

  const batchLimit = options.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const defaultMaxAttempts = options.defaultMaxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  const summary: RetryOutboxBatchSummary = {
    billingProcessed: 0,
    billingSucceeded: 0,
    billingRescheduled: 0,
    billingDeadLettered: 0,
    recoveryProcessed: 0,
    recoverySucceeded: 0,
    recoveryRescheduled: 0,
    recoveryDeadLettered: 0,
    skippedByLease: 0,
  };

  // 1. Drain due billing prior-mandate cancellation jobs
  const billingCandidateIds = await queryCandidateDocIds(
    deps.db,
    BILLING_RETRY_OUTBOX_COLLECTION,
    'pending',
    nowIso,
    batchLimit
  );

  for (const docId of billingCandidateIds) {
    const claim = await claimJobWithLease(
      deps.db,
      BILLING_RETRY_OUTBOX_COLLECTION,
      docId,
      'pending',
      workerId,
      nowMs,
      leaseDurationMs
    );
    if (!claim.claimed || !claim.data) {
      summary.skippedByLease += 1;
      continue;
    }

    summary.billingProcessed += 1;
    const outcome = await processBillingCancelJob(docId, claim.data, {
      db: deps.db,
      env,
      fetchImpl,
      logger,
      nowDate,
      baseDelayMs,
      maxDelayMs,
      defaultMaxAttempts,
    });
    if (outcome === 'succeeded') summary.billingSucceeded += 1;
    else if (outcome === 'rescheduled') summary.billingRescheduled += 1;
    else summary.billingDeadLettered += 1;
  }

  // 2. Drain due commercial recovery email requests
  const recoveryCandidateIds = await queryCandidateDocIds(
    deps.db,
    COMMERCIAL_RECOVERY_REQUESTS_COLLECTION,
    'queued_for_support',
    nowIso,
    batchLimit
  );

  for (const docId of recoveryCandidateIds) {
    const claim = await claimJobWithLease(
      deps.db,
      COMMERCIAL_RECOVERY_REQUESTS_COLLECTION,
      docId,
      'queued_for_support',
      workerId,
      nowMs,
      leaseDurationMs
    );
    if (!claim.claimed || !claim.data) {
      summary.skippedByLease += 1;
      continue;
    }

    summary.recoveryProcessed += 1;
    const outcome = await processRecoveryEmailJob(docId, claim.data, {
      db: deps.db,
      env,
      fetchImpl,
      logger,
      nowDate,
      baseDelayMs,
      maxDelayMs,
      defaultMaxAttempts,
    });
    if (outcome === 'succeeded') summary.recoverySucceeded += 1;
    else if (outcome === 'rescheduled') summary.recoveryRescheduled += 1;
    else summary.recoveryDeadLettered += 1;
  }

  return summary;
}

export const processRetryOutbox = onSchedule(
  {
    schedule: 'every 5 minutes',
    timeZone: 'Africa/Johannesburg',
    timeoutSeconds: 300,
    retryCount: 0,
  },
  async () => {
    const db: Firestore = getAdminDb();
    const summary = await processRetryOutboxBatch({ db: db as unknown as RetryWorkerDb });
    functionsLogger.info('retry_outbox.batch_complete', summary);
  }
);
