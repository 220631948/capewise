/**
 * ============================================================
 * FILE: scripts/commercial-async-fulfillment.test.ts
 * PURPOSE:
 *   End-to-end and unit regression suite for asynchronous commercial &
 *   single-parcel fulfillment with immediate atomic ledger commit:
 *   - Missing/empty payment reference rejection before state mutation
 *   - Atomic deduplication & canonical VAT-ready schema in TransactionLedger
 *   - Concurrent webhook idempotency (1 order, 1 receipt, 1 fulfillment job)
 *   - Background CommercialFulfillmentWorker single-winner sealing & matching token
 *   - Bounded exponential backoff retries, dead-lettering, and recovery
 *   - Static + live HTTP verification of webhook routes and status polling
 *
 * RUN:
 *   npx tsx --test scripts/commercial-async-fulfillment.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

import {
  TransactionLedger,
  buildTransactionDocId,
  normalizeCanonicalTransactionRecord,
} from '../src/services/billing/TransactionLedger.ts';
import {
  PaymentGatewayService,
  MockPaymentProvider,
  buildFulfillmentJobId,
  type WebhookPayload,
} from '../src/services/commercial/PaymentGatewayService.ts';
import {
  CommercialFulfillmentWorker,
  computeFulfillmentBackoffMs,
  type FulfillmentJobRecord,
} from '../src/server/commercial/CommercialFulfillmentWorker.ts';
import {
  fetchVerifiedSealedPdf,
  type ArtifactBlobMetadata,
  type ArtifactBlobStore,
} from '../src/server/commercial/commercialArtifactService.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';

/**
 * Serialized in-memory Firestore mock that enforces true transaction isolation
 * (no overlapping transactions, read-before-write semantics, atomic commits).
 */
function createTransactionalMockDb() {
  const store = new Map<string, Record<string, any>>();
  let txChain = Promise.resolve();
  let transactionCount = 0;

  const makeDocRef = (colName: string, docId: string) => {
    const key = `${colName}/${docId}`;
    return {
      id: docId,
      _key: key,
      get: async () => ({
        exists: store.has(key),
        id: docId,
        data: () => (store.has(key) ? structuredClone(store.get(key)!) : undefined),
      }),
      set: async (data: Record<string, any>) => {
        store.set(key, structuredClone(data));
      },
    };
  };

  const createQuery = (colName: string, filters: Array<[string, string, any]> = [], limitN?: number) => ({
    where: (field: string, op: string, val: any) =>
      createQuery(colName, [...filters, [field, op, val]], limitN),
    limit: (n: number) => createQuery(colName, filters, n),
    get: async () => {
      const matched: Array<{ id: string; data: () => Record<string, any> }> = [];
      for (const [key, val] of store.entries()) {
        if (!key.startsWith(`${colName}/`)) continue;
        const ok = filters.every(([f, op, v]) => (op === '==' ? val[f] === v : true));
        if (ok) {
          matched.push({
            id: key.slice(colName.length + 1),
            data: () => structuredClone(val),
          });
          if (limitN && matched.length >= limitN) break;
        }
      }
      return { empty: matched.length === 0, docs: matched };
    },
  });

  return {
    collection: (colName: string) => ({
      doc: (docId: string) => makeDocRef(colName, docId),
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      let release!: () => void;
      const prev = txChain;
      txChain = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      transactionCount += 1;

      try {
        const stagedWrites = new Map<string, Record<string, any>>();
        let hasWritten = false;

        const tx = {
          get: async (docRef: any) => {
            if (hasWritten) {
              throw new Error('FIRESTORE_READ_AFTER_WRITE_VIOLATION');
            }
            // Yield microtask to expose any non-transactional races
            await Promise.resolve();
            const key = docRef._key as string;
            return {
              exists: store.has(key),
              id: docRef.id,
              data: () => (store.has(key) ? structuredClone(store.get(key)!) : undefined),
            };
          },
          set: async (docRef: any, data: Record<string, any>) => {
            hasWritten = true;
            stagedWrites.set(docRef._key as string, structuredClone(data));
          },
        };

        const result = await updateFn(tx);
        for (const [k, v] of stagedWrites.entries()) {
          store.set(k, v);
        }
        return result;
      } finally {
        release();
      }
    },
    _store: store,
    _getTransactionCount: () => transactionCount,
    _countCollection: (colName: string) =>
      Array.from(store.keys()).filter((k) => k.startsWith(`${colName}/`)).length,
  };
}

function createInMemoryBlobStore(options?: { failCount?: number }): ArtifactBlobStore & {
  blobs: Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>;
  uploadCalls: number;
} {
  const blobs = new Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>();
  let remainingFailures = options?.failCount ?? 0;

  return {
    blobs,
    uploadCalls: 0,
    async uploadPdf(sealId: string, pdfBytes: Uint8Array, metadata: ArtifactBlobMetadata): Promise<string> {
      this.uploadCalls += 1;
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error('AZURE_BLOB_OUTAGE_503');
      }
      const blobPath = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      blobs.set(blobPath, { bytes: Buffer.from(pdfBytes), metadata });
      return blobPath;
    },
    async downloadPdf(sealId: string): Promise<Buffer | null> {
      const blobPath = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      return blobs.get(blobPath)?.bytes ?? null;
    },
  };
}

describe('1. TransactionLedger canonical schema & atomic deduplication', () => {
  test('enforces canonical status, required gatewayId, VAT fields, and atomic concurrent deduplication', async () => {
    const db = createTransactionalMockDb();
    const ledger = new TransactionLedger({ db: db as any });

    // Rejects non-canonical status ('COMPLETE')
    await assert.rejects(
      () =>
        ledger.recordTransaction({
          id: 'tx_bad_status',
          gatewayPaymentId: 'pf_bad_status',
          tenantId: 'tenant-1',
          amountZar: 199,
          status: 'COMPLETE' as any,
          gatewayId: 'payfast',
          createdAt: '2026-12-28T00:00:00.000Z',
        }),
      /INVALID_TRANSACTION_STATUS/
    );

    // Rejects missing gatewayId
    await assert.rejects(
      () =>
        ledger.recordTransaction({
          id: 'tx_no_gw',
          gatewayPaymentId: 'pf_no_gw',
          tenantId: 'tenant-1',
          amountZar: 199,
          status: 'succeeded',
          gatewayId: '',
          createdAt: '2026-12-28T00:00:00.000Z',
        }),
      /MISSING_GATEWAY_ID/
    );

    // Rejects empty gatewayPaymentId
    assert.throws(
      () =>
        normalizeCanonicalTransactionRecord({
          id: 'tx_empty',
          gatewayPaymentId: '   ',
          tenantId: 'tenant-1',
          amountZar: 199,
          status: 'succeeded',
          gatewayId: 'payfast',
          createdAt: '2026-12-28T00:00:00.000Z',
        }),
      /MISSING_GATEWAY_PAYMENT_ID/
    );

    // Concurrent calls for the same gatewayPaymentId write exactly once inside transactions
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        ledger.recordTransaction({
          id: `tx_variant_${i}`,
          gatewayPaymentId: 'pf_concurrent_ledger_1',
          tenantId: 'tenant-ledger',
          amountZar: 450,
          status: 'succeeded',
          gatewayId: 'payfast',
          createdAt: '2026-12-28T00:00:00.000Z',
        })
      )
    );

    const storedCount = results.filter((r) => r.stored).length;
    const duplicateCount = results.filter((r) => r.alreadyProcessed).length;
    assert.equal(storedCount, 1, 'exactly one concurrent write must succeed');
    assert.equal(duplicateCount, 4, 'all other concurrent writes must short-circuit as duplicates');
    assert.equal(db._countCollection('transactions'), 1);

    const saved = await ledger.getTransaction('pf_concurrent_ledger_1');
    assert.ok(saved);
    assert.equal(saved.status, 'succeeded');
    assert.equal(saved.gatewayId, 'payfast');
    assert.equal(saved.currency, 'ZAR');
    assert.equal(saved.subtotalZar, 391.3);
    assert.equal(saved.vatZar, 58.7);
    assert.match(saved.invoiceNumber || '', /^CW-\d{6}-[A-Z0-9]+$/);
  });
});

describe('2. Atomic webhook settlement, empty reference guard & concurrent deduplication', () => {
  test('rejects missing or whitespace-only pspReference before touching Firestore', async () => {
    const db = createTransactionalMockDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'test-hmac-signing-key-async-1',
    });

    const emptyRes = await gateway.processWebhookPayment({
      pspReference: '   ',
      sessionId: 'pf_ord_0123456789abcdef0123456789abcdef',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '1029',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
      asyncFulfillment: true,
    });

    assert.equal(emptyRes.success, false);
    assert.equal(emptyRes.message, 'MISSING_PAYMENT_REFERENCE');
    assert.equal(db._getTransactionCount(), 0, 'must not start a Firestore transaction for empty reference');
    assert.equal(db._store.size, 0, 'must not write any documents');
  });

  test('concurrent async webhooks create exactly 1 order, 1 canonical VAT receipt, and 1 fulfillment job', async () => {
    const db = createTransactionalMockDb();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'test-hmac-signing-key-async-2',
    });

    const payload: WebhookPayload = {
      pspReference: 'pf_atomic_race_001',
      sessionId: 'pf_ord_abcdef0123456789abcdef0123456789',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
      gatewayId: 'payfast',
      asyncFulfillment: true,
    };

    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => gateway.processWebhookPayment(payload))
    );

    const winners = outcomes.filter((r) => r.success && !r.alreadyProcessed);
    const duplicates = outcomes.filter((r) => r.success && r.alreadyProcessed);
    assert.equal(winners.length, 1, 'exactly one delivery must win atomic settlement');
    assert.equal(duplicates.length, 5, 'all concurrent duplicates must short-circuit');

    assert.equal(db._countCollection('commercial_transactions'), 1);
    assert.equal(db._countCollection('transactions'), 1);
    assert.equal(db._countCollection('fulfillment_jobs'), 1);

    const txDoc = db._store.get(`transactions/${buildTransactionDocId('pf_atomic_race_001')}`);
    assert.ok(txDoc, 'canonical VAT-ready receipt must exist in /transactions');
    assert.equal(txDoc.status, 'succeeded');
    assert.equal(txDoc.gatewayId, 'payfast');
    assert.equal(txDoc.currency, 'ZAR');
    assert.equal(txDoc.subtotalZar, 173.04);
    assert.equal(txDoc.vatZar, 25.96);
    assert.match(txDoc.invoiceNumber, /^CW-\d{6}-[A-Z0-9]+$/);

    const orderDoc = db._store.get('commercial_transactions/pf_atomic_race_001');
    assert.ok(orderDoc);
    assert.equal(orderDoc.status, 'PROCESSING');
    assert.equal(orderDoc.paymentStatus, 'PAID');
    assert.equal(orderDoc.fulfillmentStatus, 'PENDING');
    assert.equal(orderDoc.sealId, null);
    assert.equal(orderDoc.entitlementToken, null);

    const jobDoc = db._store.get(`fulfillment_jobs/${buildFulfillmentJobId('pf_atomic_race_001')}`);
    assert.ok(jobDoc);
    assert.equal(jobDoc.status, 'PENDING');
    assert.equal(jobDoc.attempts, 0);
  });
});

describe('3. CommercialFulfillmentWorker single-winner sealing, retries & dead-lettering', () => {
  test('processes queued job once under concurrent workers, produces 1 sealed PDF and matching token', async () => {
    const db = createTransactionalMockDb();
    const blobStore = createInMemoryBlobStore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'test-hmac-signing-key-worker-1',
    });

    const settled = await gateway.processWebhookPayment({
      pspReference: 'pf_worker_happy_001',
      sessionId: 'pf_ord_11112222333344445555666677778888',
      amountZar: 450,
      status: 'COMPLETE',
      buyerEmail: 'investor@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
      gatewayId: 'payfast',
      asyncFulfillment: true,
    });
    assert.equal(settled.success, true);
    assert.ok(settled.fulfillmentJobId);

    let lookupCalls = 0;
    const workerA = new CommercialFulfillmentWorker({
      getDb: () => db as any,
      getBlobStore: () => blobStore,
      getTokenIssuer: () => gateway,
      workerId: 'worker-A',
      lookupParcel: async () => {
        lookupCalls += 1;
        return {
          status: 'found',
          parcel: {
            erfNumber: '55443',
            suburb: 'Claremont',
            sg26Code: 'C01600070005544300000',
            extentM2: 812,
            zoning: 'GR2',
            address: '12 Grove Avenue, Claremont',
            coordinates: [18.461, -33.981],
          },
        } as any;
      },
    });
    const workerB = new CommercialFulfillmentWorker({
      getDb: () => db as any,
      getBlobStore: () => blobStore,
      getTokenIssuer: () => gateway,
      workerId: 'worker-B',
      lookupParcel: async () => {
        lookupCalls += 1;
        return { status: 'not_found' } as any;
      },
    });

    // Two workers race to claim the same job simultaneously
    const [resA, resB] = await Promise.all([
      workerA.processJob(settled.fulfillmentJobId!),
      workerB.processJob(settled.fulfillmentJobId!),
    ]);

    const outcomes = [resA.outcome, resB.outcome].sort();
    assert.deepEqual(outcomes, ['completed', 'skipped'], 'only one worker may claim and fulfill the job');
    assert.equal(lookupCalls, 1, 'parcel enrichment must execute once');
    assert.equal(blobStore.uploadCalls, 1, 'exactly one sealed PDF blob must be uploaded');
    assert.equal(db._countCollection('transactions'), 1, 'ledger receipt must not be duplicated');

    const orderDoc = db._store.get('commercial_transactions/pf_worker_happy_001');
    assert.ok(orderDoc);
    assert.equal(orderDoc.status, 'PAID');
    assert.equal(orderDoc.fulfillmentStatus, 'COMPLETED');
    assert.ok(orderDoc.sealId);
    assert.ok(orderDoc.entitlementToken);

    // Token verification must match the authoritative sealId (zero 403 TOKEN_SEAL_MISMATCH)
    const verified = gateway.verifyEntitlementToken(orderDoc.entitlementToken);
    assert.equal(verified.valid, true);
    assert.equal(verified.sealId, orderDoc.sealId);

    // Stored PDF must pass cryptographic integrity check
    const sealStore = new ReportSealStore({ db: db as any });
    const storedSeal = await sealStore.getSealById(orderDoc.sealId);
    assert.ok(storedSeal);
    const fetched = await fetchVerifiedSealedPdf(storedSeal, blobStore);
    assert.equal(fetched.ok, true);
    if (fetched.ok) {
      assert.equal(Buffer.from(fetched.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    }
  });

  test('retries transient blob storage outage with backoff and recovers without duplicating receipts', async () => {
    const db = createTransactionalMockDb();
    const blobStore = createInMemoryBlobStore({ failCount: 2 });
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'test-hmac-signing-key-worker-2',
    });

    let currentMs = Date.parse('2026-12-28T10:00:00.000Z');
    const settled = await gateway.processWebhookPayment({
      pspReference: 'pf_worker_retry_001',
      sessionId: 'pf_ord_aaaa1111bbbb2222cccc3333dddd4444',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'retry@example.com',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_1_FACTUAL',
      gatewayId: 'payfast',
      asyncFulfillment: true,
    });

    const worker = new CommercialFulfillmentWorker({
      getDb: () => db as any,
      getBlobStore: () => blobStore,
      getTokenIssuer: () => gateway,
      lookupParcel: async () => ({ status: 'not_found' } as any),
      baseBackoffMs: 5_000,
      maxBackoffMs: 60_000,
      now: () => new Date(currentMs),
    });

    // Attempt 1 fails (blob outage) -> RETRYING with 5s backoff
    const attempt1 = await worker.processJob(settled.fulfillmentJobId!);
    assert.equal(attempt1.outcome, 'retrying');
    if (attempt1.outcome === 'retrying') {
      assert.equal(attempt1.attempts, 1);
      assert.equal(Date.parse(attempt1.nextAttemptAt), currentMs + computeFulfillmentBackoffMs(1, 5_000, 60_000));
    }
    assert.equal(db._countCollection('transactions'), 1, 'receipt remains intact on failure');

    // Immediate retry before backoff expires is skipped
    const tooEarly = await worker.processJob(settled.fulfillmentJobId!);
    assert.equal(tooEarly.outcome, 'skipped');

    // Advance clock past 5s backoff -> Attempt 2 fails -> RETRYING with 10s backoff
    currentMs += 6_000;
    const attempt2 = await worker.processJob(settled.fulfillmentJobId!);
    assert.equal(attempt2.outcome, 'retrying');
    if (attempt2.outcome === 'retrying') {
      assert.equal(attempt2.attempts, 2);
      assert.equal(Date.parse(attempt2.nextAttemptAt), currentMs + computeFulfillmentBackoffMs(2, 5_000, 60_000));
    }

    // Advance clock past 10s backoff -> blob storage recovered -> Attempt 3 succeeds!
    currentMs += 11_000;
    const attempt3 = await worker.drainDueJobs();
    assert.equal(attempt3.length, 1);
    assert.equal(attempt3[0].outcome, 'completed');
    assert.equal(db._countCollection('transactions'), 1, 'receipt still not duplicated after recovery');

    const orderDoc = db._store.get('commercial_transactions/pf_worker_retry_001');
    assert.equal(orderDoc?.status, 'PAID');
    assert.equal(orderDoc?.fulfillmentStatus, 'COMPLETED');
  });

  test('moves repeatedly failing job to DEAD_LETTER, triggers alert, preserves receipt, and supports requeue', async () => {
    const db = createTransactionalMockDb();
    const failingBlobStore = createInMemoryBlobStore({ failCount: 10 });
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey: 'test-hmac-signing-key-worker-3',
    });

    const settled = await gateway.processWebhookPayment({
      pspReference: 'pf_worker_dlq_001',
      sessionId: 'pf_ord_99998888777766665555444433332222',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'dlq@example.com',
      erfNumber: '1029',
      suburb: 'Sea Point',
      profile: 'TIER_1_FACTUAL',
      gatewayId: 'payfast',
      asyncFulfillment: true,
    });

    // Lower maxAttempts to 3 for fast deterministic test
    const jobKey = `fulfillment_jobs/${settled.fulfillmentJobId}`;
    const job = db._store.get(jobKey) as FulfillmentJobRecord;
    job.maxAttempts = 3;
    db._store.set(jobKey, job);

    const deadLetterAlerts: Array<{ jobId: string; error: string }> = [];
    const worker = new CommercialFulfillmentWorker({
      getDb: () => db as any,
      getBlobStore: () => failingBlobStore,
      getTokenIssuer: () => gateway,
      lookupParcel: async () => ({ status: 'not_found' } as any),
      onDeadLetter: (dlqJob, err) => {
        deadLetterAlerts.push({ jobId: dlqJob.id, error: err.message });
      },
    });

    const r1 = await worker.processJob(settled.fulfillmentJobId!, { ignoreSchedule: true });
    const r2 = await worker.processJob(settled.fulfillmentJobId!, { ignoreSchedule: true });
    const r3 = await worker.processJob(settled.fulfillmentJobId!, { ignoreSchedule: true });

    assert.equal(r1.outcome, 'retrying');
    assert.equal(r2.outcome, 'retrying');
    assert.equal(r3.outcome, 'dead_letter');
    assert.equal(deadLetterAlerts.length, 1);
    assert.equal(deadLetterAlerts[0].jobId, settled.fulfillmentJobId);

    const dlqJob = db._store.get(jobKey) as FulfillmentJobRecord;
    assert.equal(dlqJob.status, 'DEAD_LETTER');
    assert.ok(dlqJob.deadLetteredAt);

    // Financial receipt must remain intact
    const receipt = db._store.get(`transactions/${buildTransactionDocId('pf_worker_dlq_001')}`);
    assert.ok(receipt);
    assert.equal(receipt.status, 'succeeded');

    // Operational recovery requeues the job back to PENDING
    const requeued = await worker.requeueDeadLetterJob(settled.fulfillmentJobId!);
    assert.ok(requeued);
    assert.equal(requeued.status, 'PENDING');
    assert.equal(requeued.attempts, 0);
  });
});

describe('4. Webhook handler static contract & live HTTP order status polling', () => {
  test('webhook handlers in server.ts do not call lookupLiveCoctErf or fulfillAndStoreSealedDossier inline', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const commercialStart = serverSrc.indexOf("app.post('/api/commercial/webhook/payment'");
    const conciergeStart = serverSrc.indexOf("app.post('/api/commercial/admin/fulfill-concierge'");
    assert.ok(commercialStart > 0 && conciergeStart > commercialStart);
    const commercialHandler = serverSrc.slice(commercialStart, conciergeStart);

    assert.equal(
      commercialHandler.includes('lookupLiveCoctErf'),
      false,
      'POST /api/commercial/webhook/payment must not call lookupLiveCoctErf inline'
    );
    assert.equal(
      commercialHandler.includes('fulfillAndStoreSealedDossier'),
      false,
      'POST /api/commercial/webhook/payment must not call fulfillAndStoreSealedDossier inline'
    );
    assert.equal(
      commercialHandler.includes('asyncFulfillment: true'),
      true,
      'POST /api/commercial/webhook/payment must enqueue async fulfillment'
    );
    assert.equal(
      commercialHandler.includes('MISSING_PAYMENT_REFERENCE'),
      true,
      'POST /api/commercial/webhook/payment must reject missing payment references'
    );

    const billingStart = serverSrc.indexOf('app.post("/api/billing/webhook"');
    const entitlementsStart = serverSrc.indexOf('app.get("/api/billing/entitlements/status"');
    assert.ok(billingStart > 0 && entitlementsStart > billingStart);
    const billingHandler = serverSrc.slice(billingStart, entitlementsStart);

    assert.equal(
      billingHandler.includes('`pf_${Date.now()}`'),
      false,
      'POST /api/billing/webhook must never fabricate timestamp payment references'
    );
    assert.equal(
      billingHandler.includes('MISSING_PAYMENT_REFERENCE'),
      true,
      'POST /api/billing/webhook must reject missing payment references'
    );
    assert.equal(
      billingHandler.includes('asyncFulfillment: true'),
      true,
      'POST /api/billing/webhook single-parcel branch must enqueue async fulfillment'
    );
  });

  test('GET /api/commercial/orders/:reference/status reports PENDING while PROCESSING and PAID with downloadUrl once completed', { timeout: 45000 }, async () => {
    const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
      projectId: string;
    };
    const projectId = firebaseConfig.projectId;
    const sessionRef = 'pf_ord_abcdefabcdefabcdefabcdefabcdef01';
    const protoRoot = path.resolve(process.cwd(), 'node_modules/@google-cloud/firestore/build/protos');
    const firestoreProtoPath = path.join(protoRoot, 'google/firestore/v1/firestore.proto');
    const packageDef = protoLoader.loadSync(firestoreProtoPath, {
      keepCase: false,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
      includeDirs: [protoRoot],
    });
    const protoDescriptor = grpc.loadPackageDefinition(packageDef) as any;
    const firestoreService = protoDescriptor.google.firestore.v1.Firestore.service;

    const toVal = (v: unknown): Record<string, unknown> => {
      if (typeof v === 'string') return { stringValue: v };
      if (typeof v === 'boolean') return { booleanValue: v };
      if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
      return { nullValue: 0 };
    };
    const toFields = (obj: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toVal(v)]));

    let orderRecord: Record<string, unknown> = {
      pspReference: 'pf_status_transition_1',
      sessionId: sessionRef,
      status: 'PROCESSING',
      paymentStatus: 'PAID',
      fulfillmentStatus: 'PENDING',
      sealId: null,
      shortCode: null,
      entitlementToken: null,
      erfNumber: '1042',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    };

    const dbPrefix = `projects/${projectId}/databases/(default)/documents`;
    const nowTs = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };
    const grpcServer = new grpc.Server();
    grpcServer.addService(firestoreService, {
      RunQuery: (call: any) => {
        const colId = call.request?.structuredQuery?.from?.[0]?.collectionId || '';
        const filterVal = call.request?.structuredQuery?.where?.fieldFilter?.value?.stringValue || '';
        if (colId === 'commercial_transactions' && filterVal === sessionRef) {
          call.write({
            document: {
              name: `${dbPrefix}/commercial_transactions/pf_status_transition_1`,
              fields: toFields(orderRecord),
              createTime: nowTs,
              updateTime: nowTs,
            },
            readTime: nowTs,
          });
        } else {
          call.write({ readTime: nowTs });
        }
        call.end();
      },
      BatchGetDocuments: (call: any) => {
        for (const fullName of call.request?.documents || []) {
          call.write({ missing: fullName, readTime: nowTs });
        }
        call.end();
      },
    });

    const grpcPort = await new Promise<number>((resolve, reject) => {
      grpcServer.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, p) =>
        err ? reject(err) : resolve(p)
      );
    });

    const srv = createServer();
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const addr = srv.address();
    assert.ok(addr && typeof addr !== 'string');
    const httpPort = addr.port;
    await new Promise<void>((r, rej) => srv.close((e) => (e ? rej(e) : r())));

    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        GOOGLE_CLOUD_PROJECT: projectId,
        GCLOUD_PROJECT: projectId,
        FIRESTORE_EMULATOR_HOST: `127.0.0.1:${grpcPort}`,
        GCE_METADATA_HOST: '127.0.0.1:1',
        PAYMENT_HMAC_SECRET: 'test-hmac-signing-key-status-polling',
        APP_BASE_URL: 'https://capewise.co.za',
        PORT: String(httpPort),
      },
      stdio: 'ignore',
    });

    const base = `http://127.0.0.1:${httpPort}`;
    try {
      let ready = false;
      for (let i = 0; i < 150; i += 1) {
        if (child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`server exited before startup: ${child.signalCode || child.exitCode}`);
        }
        try {
          await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
          ready = true;
          break;
        } catch {
          await delay(200);
        }
      }
      assert.ok(ready, 'server must start');

      // 1. While worker is still running (PROCESSING, no sealId/token), status endpoint reports PENDING
      const pendingRes = await fetch(`${base}/api/commercial/orders/${encodeURIComponent(sessionRef)}/status`);
      assert.equal(pendingRes.status, 200);
      const pendingBody = (await pendingRes.json()) as Record<string, unknown>;
      assert.equal(pendingBody.status, 'PENDING');
      assert.equal(pendingBody.fulfillmentStatus, 'PENDING');
      assert.equal(pendingBody.downloadUrl, undefined);
      assert.equal(pendingBody.sealId, undefined);
      assert.equal(pendingBody.entitlementToken, undefined);

      // 2. Once worker attaches winning sealId + entitlementToken and marks PAID, status returns downloadUrl
      orderRecord = {
        ...orderRecord,
        status: 'PAID',
        fulfillmentStatus: 'COMPLETED',
        sealId: 'seal_winning_abc123',
        shortCode: 'CW-WIN12345',
        entitlementToken: 'sample-entitlement-claim-abc123',
      };

      const paidRes = await fetch(`${base}/api/commercial/orders/${encodeURIComponent(sessionRef)}/status`);
      assert.equal(paidRes.status, 200);
      const paidBody = (await paidRes.json()) as Record<string, unknown>;
      assert.equal(paidBody.status, 'PAID');
      assert.equal(paidBody.fulfillmentStatus, 'COMPLETED');
      assert.equal(paidBody.sealId, 'seal_winning_abc123');
      assert.equal(paidBody.shortCode, 'CW-WIN12345');
      assert.equal(
        paidBody.downloadUrl,
        '/api/commercial/artifacts/seal_winning_abc123/download?token=sample-entitlement-claim-abc123'
      );
    } finally {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
      await new Promise<void>((resolve) => grpcServer.tryShutdown(() => resolve()));
    }
  });
});
