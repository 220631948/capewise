/**
 * ============================================================
 * FILE: scripts/retry-outbox-worker.test.ts
 * PURPOSE:
 *   Unit and integration tests for the automated retry outbox pipeline:
 *   - SubscriptionWebhookProcessor prior-mandate reconciliation & outbox enqueueing
 *   - CommercialRecoveryEmailService 10s AbortSignal timeout & retry metadata
 *   - Scheduled Cloud Function worker (`processRetryOutboxBatch`) lease locking,
 *     exponential backoff, PayFast cancellation reconciliation, fresh HMAC
 *     entitlement token minting, and dead-letter escalation + ops webhook alerts
 *
 * RESPONSIBILITIES:
 *   - Verify failed/throwing prior-mandate cancellations preserve
 *     previousGatewaySubscriptionToken and requiresManualReconciliation: true
 *   - Verify concurrent worker runs cannot claim the same job twice
 *   - Verify freshly minted tokens verify against PaymentGatewayService
 *   - Verify dead-lettered jobs emit structured error alerts and ops webhook POSTs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial comprehensive test suite for retry outbox & scheduled worker.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BILLING_RETRY_OUTBOX_COLLECTION,
  SubscriptionWebhookProcessor,
} from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { CommercialRecoveryEmailService } from '../src/services/commercial/CommercialRecoveryEmailService.ts';
import { PaymentGatewayService } from '../src/services/commercial/PaymentGatewayService.ts';
import {
  COMMERCIAL_RECOVERY_REQUESTS_COLLECTION,
  computeExponentialBackoffMs,
  processRetryOutboxBatch,
} from '../functions/src/retryOutboxWorker.ts';

function createInMemoryFirestore() {
  const collections = new Map<string, Map<string, Record<string, any>>>();
  let txChain = Promise.resolve();

  function getColMap(name: string): Map<string, Record<string, any>> {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  }

  function makeDocRef(colName: string, docId: string) {
    return {
      id: docId,
      __col: colName,
      get: async () => {
        const data = getColMap(colName).get(docId);
        return {
          id: docId,
          exists: Boolean(data),
          data: () => (data ? { ...data } : undefined),
        };
      },
      set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
        const col = getColMap(colName);
        if (opts?.merge) {
          const existing = col.get(docId) ?? {};
          col.set(docId, { ...existing, ...data });
        } else {
          col.set(docId, { ...data });
        }
      },
    };
  }

  function makeQuery(
    colName: string,
    filters: Array<{ field: string; op: string; val: any }> = [],
    maxLimit?: number
  ) {
    return {
      where: (field: string, op: string, val: any) =>
        makeQuery(colName, [...filters, { field, op, val }], maxLimit),
      limit: (n: number) => makeQuery(colName, filters, n),
      get: async () => {
        const col = getColMap(colName);
        const docs: Array<{ id: string; data: () => Record<string, any> }> = [];
        for (const [id, data] of col.entries()) {
          const matches = filters.every((f) => {
            if (f.op === '==') return data[f.field] === f.val;
            if (f.op === '<=') return data[f.field] <= f.val;
            return true;
          });
          if (matches) {
            docs.push({ id, data: () => ({ ...data }) });
          }
          if (maxLimit !== undefined && docs.length >= maxLimit) break;
        }
        return { docs, empty: docs.length === 0 };
      },
    };
  }

  return {
    collections,
    collection: (name: string) => ({
      doc: (id: string) => makeDocRef(name, id),
      where: (field: string, op: string, val: any) =>
        makeQuery(name, [{ field, op, val }]),
      limit: (n: number) => makeQuery(name, [], n),
    }),
    // Serialize transactions to accurately model Firestore optimistic concurrency / single-writer isolation
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      let release!: () => void;
      const prev = txChain;
      txChain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const tx = {
          get: async (ref: any) => ref.get(),
          set: (ref: any, data: Record<string, any>, opts?: { merge?: boolean }) => {
            const col = getColMap(ref.__col);
            if (opts?.merge) {
              const existing = col.get(ref.id) ?? {};
              col.set(ref.id, { ...existing, ...data });
            } else {
              col.set(ref.id, { ...data });
            }
          },
        };
        return await fn(tx);
      } finally {
        release();
      }
    },
  };
}

describe('SubscriptionWebhookProcessor retry outbox integration', () => {
  test('preserves previousGatewaySubscriptionToken and requiresManualReconciliation: true and enqueues outbox job on cancel failure', async () => {
    const db = createInMemoryFirestore();
    const subStore = new SubscriptionStore({ db: db as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-retry-1',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-11-01T00:00:00.000Z',
      currentPeriodEnd: '2026-12-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 4,
      maxUsers: 5,
      monthlyPriceZar: 299,
      gatewaySubscriptionToken: 'tok_old_pro_1',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    await subStore.recordPendingPlanReplacement('tenant-retry-1', 'team', 'tok_old_pro_1');

    const processor = new SubscriptionWebhookProcessor({
      db: db as any,
      cancelPriorSubscription: async () => ({
        success: false,
        message: 'PAYFAST_503_TEMPORARY',
      }),
    });

    const fixedNow = new Date('2026-12-28T10:00:00.000Z');
    const result = await processor.process({
      tenantId: 'tenant-retry-1',
      planId: 'team',
      gatewayPaymentId: 'pf_pay_retry_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_new_team_1',
      now: fixedNow,
    });

    assert.equal(result.success, true);
    assert.equal(result.alreadyProcessed, false);
    assert.equal(result.priorTokenCanceled, false);
    assert.equal(result.priorTokenCancelError, 'PAYFAST_503_TEMPORARY');
    assert.ok(result.retryOutboxJobId, 'expected retryOutboxJobId on cancel failure');

    const storedSub = await subStore.getSubscription('tenant-retry-1');
    assert.equal(storedSub?.planId, 'team');
    assert.equal(storedSub?.gatewaySubscriptionToken, 'tok_new_team_1');
    assert.equal(storedSub?.previousGatewaySubscriptionToken, 'tok_old_pro_1');
    assert.equal(storedSub?.requiresManualReconciliation, true);

    const outboxSnap = await db
      .collection(BILLING_RETRY_OUTBOX_COLLECTION)
      .doc(result.retryOutboxJobId!)
      .get();
    assert.equal(outboxSnap.exists, true);
    const job = outboxSnap.data()!;
    assert.equal(job.status, 'pending');
    assert.equal(job.jobType, 'cancel_prior_subscription');
    assert.equal(job.tenantId, 'tenant-retry-1');
    assert.equal(job.priorSubscriptionToken, 'tok_old_pro_1');
    assert.equal(job.attempts, 0);
    assert.equal(job.maxAttempts, 5);
    assert.equal(job.lastError, 'PAYFAST_503_TEMPORARY');
    assert.equal(job.nextRetryAt, '2026-12-28T10:01:00.000Z');
  });

  test('enqueues outbox job and preserves reconciliation flag when cancelPriorSubscription throws', async () => {
    const db = createInMemoryFirestore();
    const subStore = new SubscriptionStore({ db: db as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-throw-1',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-11-01T00:00:00.000Z',
      currentPeriodEnd: '2026-12-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 0,
      maxUsers: 5,
      monthlyPriceZar: 299,
      gatewaySubscriptionToken: 'tok_old_throw',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({
      db: db as any,
      cancelPriorSubscription: async () => {
        throw new Error('ECONNRESET');
      },
    });

    const result = await processor.process({
      tenantId: 'tenant-throw-1',
      planId: 'enterprise',
      gatewayPaymentId: 'pf_pay_throw_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_new_ent',
      now: new Date('2026-12-28T10:00:00.000Z'),
    });

    assert.equal(result.success, true);
    assert.equal(result.priorTokenCanceled, false);
    assert.equal(result.priorTokenCancelError, 'ECONNRESET');
    assert.ok(result.retryOutboxJobId);

    const storedSub = await subStore.getSubscription('tenant-throw-1');
    assert.equal(storedSub?.previousGatewaySubscriptionToken, 'tok_old_throw');
    assert.equal(storedSub?.requiresManualReconciliation, true);
  });
});

describe('CommercialRecoveryEmailService timeout and retry metadata', () => {
  test('passes AbortSignal timeout on Resend and webhook calls and stores retryable metadata without leaking tokens', async () => {
    const db = createInMemoryFirestore();
    const observedSignals: Array<AbortSignal | null | undefined> = [];

    const resendSvc = new CommercialRecoveryEmailService({
      db: db as any,
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async (_url, init) => {
        observedSignals.push(init?.signal);
        throw new Error('fetch failed for https://capewise.co.za/download?token=super_secret_tok');
      }) as typeof fetch,
      logger: { warn: () => {}, error: () => {} },
      now: () => new Date('2026-12-28T12:00:00.000Z'),
    });

    const resendResult = await resendSvc.deliverRecoveryLink({
      toEmail: 'buyer@example.com',
      sealId: 'seal_abc_123',
      shortCode: 'CW-ABC123',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal_abc_123/download?token=super_secret_tok',
      expiresInMinutes: 60,
      sg26: 'C01600070000104200000',
      profile: 'TIER_2_FEASIBILITY',
      uid: 'uid_buyer_1',
    });

    assert.equal(resendResult.dispatched, false);
    assert.equal(resendResult.fallbackQueued, true);
    assert.equal(observedSignals.length, 1);
    assert.ok(observedSignals[0] instanceof AbortSignal, 'Resend fetch must receive AbortSignal.timeout(10000)');

    const queuedDocs = Array.from(
      db.collections.get(COMMERCIAL_RECOVERY_REQUESTS_COLLECTION)?.values() ?? []
    );
    assert.equal(queuedDocs.length, 1);
    const rec = queuedDocs[0];
    assert.equal(rec.status, 'queued_for_support');
    assert.equal(rec.attempts, 0);
    assert.equal(rec.maxAttempts, 5);
    assert.equal(rec.nextRetryAt, '2026-12-28T12:01:00.000Z');
    assert.equal(rec.sg26, 'C01600070000104200000');
    assert.equal(rec.profile, 'TIER_2_FEASIBILITY');
    assert.equal(rec.uid, 'uid_buyer_1');
    assert.equal(rec.leaseOwner, null);
    assert.equal(rec.leaseExpiresAt, null);
    assert.equal('downloadUrl' in rec, false);
    assert.equal(String(rec.lastError).includes('super_secret_tok'), false, 'lastError must redact raw tokens');

    // Also verify webhook path passes AbortSignal
    const webhookSignals: Array<AbortSignal | null | undefined> = [];
    const webhookSvc = new CommercialRecoveryEmailService({
      db: db as any,
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://mail-hook.example.test/send',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'mail-hook.example.test',
      },
      fetchImpl: (async (_url, init) => {
        webhookSignals.push(init?.signal);
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: { warn: () => {}, error: () => {} },
    });

    const webhookResult = await webhookSvc.deliverRecoveryLink({
      toEmail: 'buyer@example.com',
      sealId: 'seal_abc_123',
      shortCode: 'CW-ABC123',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal_abc_123/download?token=abc',
      expiresInMinutes: 60,
    });
    assert.equal(webhookResult.dispatched, true);
    assert.equal(webhookResult.channel, 'webhook');
    assert.ok(webhookSignals[0] instanceof AbortSignal, 'Webhook fetch must receive AbortSignal.timeout(10000)');
  });
});

describe('processRetryOutboxBatch scheduled worker', () => {
  test('lease locking prevents duplicate execution across concurrent worker runs and reclaims expired leases', async () => {
    const db = createInMemoryFirestore();
    await db.collection('subscriptions').doc('tenant-lease').set({
      tenantId: 'tenant-lease',
      planId: 'team',
      status: 'active',
      previousGatewaySubscriptionToken: 'tok_prior_lease',
      requiresManualReconciliation: true,
    });
    await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_lease_1').set({
      jobId: 'job_lease_1',
      jobType: 'cancel_prior_subscription',
      status: 'pending',
      tenantId: 'tenant-lease',
      gatewayId: 'payfast',
      gatewayPaymentId: 'pf_lease_1',
      priorSubscriptionToken: 'tok_prior_lease',
      attempts: 0,
      maxAttempts: 5,
      nextRetryAt: '2026-12-28T10:00:00.000Z',
      leaseOwner: null,
      leaseExpiresAt: null,
    });

    let outboundCalls = 0;
    const fetchImpl = (async () => {
      outboundCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    }) as typeof fetch;

    const env = {
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: '46f0cd694581a',
      PAYFAST_PASSPHRASE: 'test-passphrase',
      PAYFAST_SANDBOX: 'true',
    };
    const now = () => new Date('2026-12-28T10:05:00.000Z');
    const logger = { info: () => {}, warn: () => {}, error: () => {} };

    const [runA, runB] = await Promise.all([
      processRetryOutboxBatch({ db, env, fetchImpl, logger, now, workerId: 'worker-A' }),
      processRetryOutboxBatch({ db, env, fetchImpl, logger, now, workerId: 'worker-B' }),
    ]);

    assert.equal(outboundCalls, 1, 'concurrent workers must never invoke PayFast twice for the same job');
    assert.equal(runA.billingSucceeded + runB.billingSucceeded, 1);
    assert.equal(runA.skippedByLease + runB.skippedByLease, 1);

    // Expired lease reclamation check
    await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_stale_lease').set({
      jobId: 'job_stale_lease',
      jobType: 'cancel_prior_subscription',
      status: 'processing',
      tenantId: 'tenant-lease',
      gatewayId: 'payfast',
      gatewayPaymentId: 'pf_stale_1',
      priorSubscriptionToken: 'tok_prior_stale',
      attempts: 1,
      maxAttempts: 5,
      nextRetryAt: '2026-12-28T09:50:00.000Z',
      leaseOwner: 'crashed-worker',
      leaseExpiresAt: '2026-12-28T10:00:00.000Z', // expired before 10:05
    });

    const reclaimRun = await processRetryOutboxBatch({
      db,
      env,
      fetchImpl,
      logger,
      now,
      workerId: 'worker-C',
    });
    assert.equal(reclaimRun.billingSucceeded, 1);
    const reclaimedDoc = (await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_stale_lease').get()).data()!;
    assert.equal(reclaimedDoc.status, 'completed');
    assert.equal(reclaimedDoc.attempts, 2);
  });

  test('cancels prior PayFast mandate on retry, clears requiresManualReconciliation, and avoids clobbering newer plan tokens', async () => {
    const db = createInMemoryFirestore();
    await db.collection('subscriptions').doc('tenant-reconcile').set({
      tenantId: 'tenant-reconcile',
      planId: 'team',
      status: 'active',
      gatewaySubscriptionToken: 'tok_current_team',
      previousGatewaySubscriptionToken: 'tok_old_pro',
      requiresManualReconciliation: true,
    });
    await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_rec_1').set({
      jobId: 'job_rec_1',
      jobType: 'cancel_prior_subscription',
      status: 'pending',
      tenantId: 'tenant-reconcile',
      gatewayId: 'payfast',
      gatewayPaymentId: 'pf_rec_1',
      priorSubscriptionToken: 'tok_old_pro',
      attempts: 0,
      maxAttempts: 5,
      nextRetryAt: '2026-12-28T10:00:00.000Z',
    });

    const capturedCalls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedCalls.push({ url: String(url), init });
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    }) as typeof fetch;

    const summary = await processRetryOutboxBatch({
      db,
      env: {
        PAYFAST_MERCHANT_ID: '10000100',
        PAYFAST_MERCHANT_KEY: '46f0cd694581a',
        PAYFAST_PASSPHRASE: 'test-passphrase',
        PAYFAST_SANDBOX: 'true',
      },
      fetchImpl,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      now: () => new Date('2026-12-28T10:05:00.000Z'),
    });

    assert.equal(summary.billingSucceeded, 1);
    assert.equal(capturedCalls.length, 1);
    assert.equal(
      capturedCalls[0].url,
      'https://api.payfast.co.za/subscriptions/tok_old_pro/cancel?testing=true'
    );
    assert.equal(capturedCalls[0].init?.method, 'PUT');
    assert.ok(capturedCalls[0].init?.signal instanceof AbortSignal);

    const sub = (await db.collection('subscriptions').doc('tenant-reconcile').get()).data()!;
    assert.equal(sub.previousGatewaySubscriptionToken, null);
    assert.equal(sub.requiresManualReconciliation, false);
    assert.equal(sub.gatewaySubscriptionToken, 'tok_current_team');

    const job = (await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_rec_1').get()).data()!;
    assert.equal(job.status, 'completed');
    assert.ok(job.completedAt);
    assert.equal(job.leaseOwner, null);
  });

  test('mints a fresh verifiable short-lived entitlement token on recovery email retry and marks request delivered', async () => {
    const db = createInMemoryFirestore();
    const sharedSecret = 'shared-test-hmac-secret-for-worker';
    await db.collection(COMMERCIAL_RECOVERY_REQUESTS_COLLECTION).doc('rec_job_1').set({
      requestId: 'rec_job_1',
      sealId: 'seal_9999',
      shortCode: 'CW-9999',
      buyerEmail: 'buyer@capewise.test',
      sg26: 'C01600070000999900000',
      profile: 'TIER_2_FEASIBILITY',
      uid: 'uid_999',
      expiresInMinutes: 60,
      status: 'queued_for_support',
      reason: 'email_delivery_failed',
      attempts: 0,
      maxAttempts: 5,
      nextRetryAt: '2026-12-28T11:00:00.000Z',
    });

    const sentPayloads: Array<{ url: string; body: any; signal?: AbortSignal | null }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      sentPayloads.push({
        url: String(url),
        body: init?.body ? JSON.parse(String(init.body)) : null,
        signal: init?.signal,
      });
      return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
    }) as typeof fetch;

    const nowMs = Date.now();
    const summary = await processRetryOutboxBatch({
      db,
      env: {
        PAYMENT_HMAC_SECRET: sharedSecret,
        RESEND_API_KEY: 're_worker_key',
        API_BASE_URL: 'https://api.capewise.co.za',
      },
      fetchImpl,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      now: () => new Date(nowMs),
    });

    assert.equal(summary.recoverySucceeded, 1);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].url, 'https://api.resend.com/emails');
    assert.ok(sentPayloads[0].signal instanceof AbortSignal);
    assert.deepEqual(sentPayloads[0].body.to, ['buyer@capewise.test']);

    // Extract minted token from email body and verify with Express PaymentGatewayService
    const tokenMatch = String(sentPayloads[0].body.text).match(/token=([^\s]+)/);
    assert.ok(tokenMatch, 'email text must contain fresh download link token');
    const mintedToken = decodeURIComponent(tokenMatch[1]);

    const expressGateway = new PaymentGatewayService({
      db: db as any,
      secretKey: sharedSecret,
    });
    const verified = expressGateway.verifyEntitlementToken(mintedToken);
    assert.equal(verified.valid, true, 'worker-minted token must verify in Express PaymentGatewayService');
    assert.equal(verified.sealId, 'seal_9999');
    assert.equal(verified.buyerEmail, 'buyer@capewise.test');
    assert.equal(verified.sg26, 'C01600070000999900000');
    assert.equal(verified.profile, 'TIER_2_FEASIBILITY');
    assert.equal(verified.uid, 'uid_999');

    const storedRec = (
      await db.collection(COMMERCIAL_RECOVERY_REQUESTS_COLLECTION).doc('rec_job_1').get()
    ).data()!;
    assert.equal(storedRec.status, 'delivered');
    assert.equal(storedRec.deliveredChannel, 'resend');
    assert.ok(storedRec.deliveredAt);
    assert.equal('downloadUrl' in storedRec, false, 'delivered record must never persist downloadUrl');
  });

  test('applies exponential backoff on transient failures and transitions to dead_letter with structured alert and ops webhook after maxAttempts', async () => {
    assert.equal(computeExponentialBackoffMs(1, 60_000, 3_600_000), 60_000);
    assert.equal(computeExponentialBackoffMs(2, 60_000, 3_600_000), 120_000);
    assert.equal(computeExponentialBackoffMs(3, 60_000, 3_600_000), 240_000);

    const db = createInMemoryFirestore();
    await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_dlq_1').set({
      jobId: 'job_dlq_1',
      jobType: 'cancel_prior_subscription',
      status: 'pending',
      tenantId: 'tenant-dlq',
      gatewayId: 'payfast',
      gatewayPaymentId: 'pf_dlq_1',
      priorSubscriptionToken: 'tok_dlq_old',
      attempts: 0,
      maxAttempts: 2,
      nextRetryAt: '2026-12-28T10:00:00.000Z',
    });

    const alertWebhookCalls: Array<{ url: string; body: any; signal?: AbortSignal | null }> = [];
    const errorLogs: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('ops-alerts.example.test')) {
        alertWebhookCalls.push({
          url: target,
          body: JSON.parse(String(init?.body)),
          signal: init?.signal,
        });
        return new Response('accepted', { status: 202 });
      }
      return new Response(JSON.stringify({ status: 'failed', data: { message: 'GATEWAY_DOWN' } }), {
        status: 502,
      });
    }) as typeof fetch;

    const env = {
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: '46f0cd694581a',
      PAYFAST_PASSPHRASE: 'test-passphrase',
      PAYFAST_SANDBOX: 'true',
      OPS_ALERT_WEBHOOK_URL: 'https://ops-alerts.example.test/webhook',
    };
    const logger = {
      info: () => {},
      warn: () => {},
      error: (msg: string) => errorLogs.push(msg),
    };

    // Attempt 1 (1 < 2): rescheduled with 60s backoff, no dead-letter alert yet
    const t1 = new Date('2026-12-28T10:00:00.000Z');
    const run1 = await processRetryOutboxBatch(
      { db, env, fetchImpl, logger, now: () => t1 },
      { baseDelayMs: 60_000 }
    );
    assert.equal(run1.billingRescheduled, 1);
    assert.equal(run1.billingDeadLettered, 0);
    assert.equal(alertWebhookCalls.length, 0);

    const afterRun1 = (await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_dlq_1').get()).data()!;
    assert.equal(afterRun1.status, 'pending');
    assert.equal(afterRun1.attempts, 1);
    assert.equal(afterRun1.nextRetryAt, '2026-12-28T10:01:00.000Z');
    assert.equal(afterRun1.lastError, 'GATEWAY_DOWN');

    // Attempt 2 at t1 + 60s (2 >= 2): transitions to dead_letter and fires alert + webhook
    const t2 = new Date('2026-12-28T10:01:00.000Z');
    const run2 = await processRetryOutboxBatch(
      { db, env, fetchImpl, logger, now: () => t2 },
      { baseDelayMs: 60_000 }
    );
    assert.equal(run2.billingDeadLettered, 1);

    const afterRun2 = (await db.collection(BILLING_RETRY_OUTBOX_COLLECTION).doc('job_dlq_1').get()).data()!;
    assert.equal(afterRun2.status, 'dead_letter');
    assert.equal(afterRun2.attempts, 2);
    assert.ok(afterRun2.deadLetteredAt);
    assert.equal(afterRun2.leaseOwner, null);

    assert.equal(alertWebhookCalls.length, 1);
    assert.ok(alertWebhookCalls[0].signal instanceof AbortSignal);
    assert.equal(alertWebhookCalls[0].body.alertType, 'RETRY_OUTBOX_DEAD_LETTER');
    assert.equal(alertWebhookCalls[0].body.jobId, 'job_dlq_1');
    assert.equal(alertWebhookCalls[0].body.tenantId, 'tenant-dlq');
    assert.equal(alertWebhookCalls[0].body.attempts, 2);

    assert.ok(
      errorLogs.some((line) => line.includes('RETRY_OUTBOX_DEAD_LETTER') && line.includes('job_dlq_1')),
      'must emit structured error alert log on dead-letter transition'
    );
  });
});
