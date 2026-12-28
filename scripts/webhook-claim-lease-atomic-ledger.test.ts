/**
 * ============================================================
 * FILE: scripts/webhook-claim-lease-atomic-ledger.test.ts
 * PURPOSE:
 *   Verify two-phase Firestore claim lease, concurrent webhook idempotency,
 *   stale lease crash recovery, empty reference rejection, and atomic
 *   canonical VAT-ready TransactionLedger settlement.
 *
 * RUN:
 *   npx tsx --test scripts/webhook-claim-lease-atomic-ledger.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROCESSING_LEASE_TTL_MS,
  MockPaymentProvider,
  PaymentGatewayService,
} from '../src/services/commercial/PaymentGatewayService.ts';
import {
  TransactionLedger,
  buildTransactionDocId,
} from '../src/services/billing/TransactionLedger.ts';
import { executeCommercialWebhookPayment } from '../src/server/commercial/commercialWebhookFlow.ts';
import type { PaymentTransactionRecord } from '../src/services/billing/types.ts';

/**
 * Serialized in-memory Firestore test double with atomic rollback on transaction error.
 * Models Firestore's transactional isolation so concurrent Promise.all callers
 * serialize their transaction bodies and never observe partial commits.
 */
function createTransactionalFirestore(options?: { failNextCommit?: boolean }) {
  const store = new Map<string, Record<string, any>>();
  let txQueue: Promise<unknown> = Promise.resolve();
  let reads = 0;
  let writes = 0;
  let failNextCommit = Boolean(options?.failNextCommit);

  const makeDocRef = (collName: string, docId: string) => {
    const key = `${collName}/${docId}`;
    return {
      id: docId,
      _key: key,
      get: async () => {
        reads += 1;
        return {
          exists: store.has(key),
          id: docId,
          data: () => (store.has(key) ? structuredClone(store.get(key)) : null),
        };
      },
      set: async (data: Record<string, any>) => {
        writes += 1;
        store.set(key, structuredClone(data));
      },
    };
  };

  const db = {
    collection: (collName: string) => ({
      doc: (docId: string) => makeDocRef(collName, docId),
      where: (field: string, _op: string, val: any) => ({
        limit: (n: number) => ({
          get: async () => {
            reads += 1;
            const matches: any[] = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.slice(collName.length + 1),
                  data: () => structuredClone(doc),
                });
                if (matches.length >= n) break;
              }
            }
            return { docs: matches, empty: matches.length === 0 };
          },
        }),
      }),
    }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      const execute = async (): Promise<T> => {
        const pendingWrites: Array<{ key: string; data: Record<string, any> }> = [];
        const tx = {
          get: async (ref: any) => {
            reads += 1;
            const key = ref._key as string;
            // Yield microtask to expose any non-atomic races if serialization were absent
            await Promise.resolve();
            return {
              exists: store.has(key),
              id: ref.id,
              data: () => (store.has(key) ? structuredClone(store.get(key)) : null),
            };
          },
          set: async (ref: any, data: Record<string, any>) => {
            pendingWrites.push({ key: ref._key as string, data: structuredClone(data) });
          },
        };

        const result = await updateFn(tx);

        if (failNextCommit) {
          failNextCommit = false;
          throw new Error('SIMULATED_FIRESTORE_COMMIT_FAILURE');
        }

        for (const w of pendingWrites) {
          writes += 1;
          store.set(w.key, w.data);
        }
        return result;
      };

      const next = txQueue.then(execute, execute);
      txQueue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    _store: store,
    getStats: () => ({ reads, writes }),
    setFailNextCommit: (val: boolean) => {
      failNextCommit = val;
    },
  };

  return db;
}

describe('Two-phase Firestore claim lease & atomic ledger settlement', () => {
  const secretKey = 'test-secret-key-claim-lease-atomic-ledger';

  test('1. Concurrent commercial webhooks build at most one sealed PDF and never mismatch sealId/token', async () => {
    const db = createTransactionalFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey,
    });

    let pdfBuilds = 0;
    let blobUploads = 0;
    let releaseFulfillment!: () => void;
    const fulfillmentGate = new Promise<void>((resolve) => {
      releaseFulfillment = resolve;
    });

    const input = {
      pspReference: 'pf_concurrent_001',
      sessionId: 'pf_ord_0123456789abcdef0123456789abcdef',
      amountZar: 450,
      buyerEmail: 'buyer@capewise.co.za',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY' as const,
      uid: 'user_42',
      tenantId: 'tenant_acme',
    };

    const fulfillDossier = async () => {
      pdfBuilds += 1;
      await fulfillmentGate;
      blobUploads += 1;
      const sealId = `seal_authoritative_${pdfBuilds}`;
      return {
        sealRecord: {
          id: sealId,
          shortCode: `CW-SEAL0${pdfBuilds}`,
          erfNumber: '55443',
          allotmentArea: 'Claremont',
          parcelId: 'C01600010005544300000',
        },
      };
    };

    const req1Promise = executeCommercialWebhookPayment(input, { gateway, fulfillDossier });
    // Let req1 acquire the lease and block inside fulfillDossier
    await new Promise((r) => setTimeout(r, 15));

    const req2Result = await executeCommercialWebhookPayment(input, { gateway, fulfillDossier });

    // Concurrent second request must get retryable 503 with Retry-After and not trigger a PDF build
    assert.equal(req2Result.httpStatus, 503);
    assert.equal(req2Result.body.code, 'PAYMENT_FULFILLMENT_IN_PROGRESS');
    assert.equal(req2Result.body.retryable, true);
    assert.ok(Number(req2Result.headers?.['Retry-After']) >= 1);
    assert.equal(pdfBuilds, 1);

    // Finish req1
    releaseFulfillment();
    const req1Result = await req1Promise;

    assert.equal(req1Result.httpStatus, 200);
    assert.equal(req1Result.body.success, true);
    assert.equal(req1Result.body.alreadyProcessed, false);
    assert.equal(req1Result.body.sealId, 'seal_authoritative_1');
    assert.equal(req1Result.body.downloadUrl, '/api/commercial/artifacts/seal_authoritative_1/download');
    assert.equal(pdfBuilds, 1);
    assert.equal(blobUploads, 1);

    // Token sealId must match response sealId and downloadUrl (zero TOKEN_SEAL_MISMATCH)
    const verified1 = gateway.verifyEntitlementToken(String(req1Result.body.entitlementToken));
    assert.equal(verified1.valid, true);
    assert.equal(verified1.sealId, req1Result.body.sealId);

    // Duplicate delivery after settlement returns the exact winning sealId, token, and downloadUrl
    const req3Result = await executeCommercialWebhookPayment(input, { gateway, fulfillDossier });
    assert.equal(req3Result.httpStatus, 200);
    assert.equal(req3Result.body.success, true);
    assert.equal(req3Result.body.alreadyProcessed, true);
    assert.equal(req3Result.body.sealId, req1Result.body.sealId);
    assert.equal(req3Result.body.downloadUrl, req1Result.body.downloadUrl);
    assert.equal(req3Result.body.entitlementToken, req1Result.body.entitlementToken);
    assert.equal(pdfBuilds, 1);
    assert.equal(blobUploads, 1);

    const verified3 = gateway.verifyEntitlementToken(String(req3Result.body.entitlementToken));
    assert.equal(verified3.valid, true);
    assert.equal(verified3.sealId, req3Result.body.sealId);
  });

  test('2. Empty or whitespace payment reference returns 400 and performs zero database writes', async () => {
    const db = createTransactionalFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey,
    });

    let fulfillCalled = false;
    const commercialResult = await executeCommercialWebhookPayment(
      {
        pspReference: '   ',
        sessionId: 'sess_empty',
        amountZar: 199,
        buyerEmail: 'buyer@example.com',
        erfNumber: '100',
        suburb: 'Claremont',
        profile: 'TIER_1_FACTUAL',
      },
      {
        gateway,
        fulfillDossier: async () => {
          fulfillCalled = true;
          throw new Error('must not be called');
        },
      }
    );

    assert.equal(commercialResult.httpStatus, 400);
    assert.equal(commercialResult.body.code, 'MISSING_PAYMENT_REFERENCE');
    assert.equal(fulfillCalled, false);

    const directResult = await gateway.processWebhookPayment({
      pspReference: '',
      sessionId: 'sess_empty',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '100',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(directResult.success, false);
    assert.equal(directResult.message, 'MISSING_PAYMENT_REFERENCE');
    assert.deepEqual(db.getStats(), { reads: 0, writes: 0 });
    assert.equal(db._store.size, 0);
  });

  test('3. Both commercial and single-parcel webhooks atomically write canonical VAT-ready receipts', async () => {
    const db = createTransactionalFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey,
    });

    const fixedNow = new Date('2026-12-28T10:00:00.000Z');

    // (a) Commercial webhook flow
    const commercialRes = await executeCommercialWebhookPayment(
      {
        pspReference: 'pf_comm_vat_001',
        sessionId: 'sess_comm_vat_001',
        amountZar: 450,
        buyerEmail: 'dev@firm.co.za',
        erfNumber: '1029',
        suburb: 'Camps Bay',
        profile: 'TIER_2_FEASIBILITY',
        tenantId: 'tenant_firm_1',
        now: fixedNow,
      },
      {
        gateway,
        fulfillDossier: async () => ({
          sealRecord: {
            id: 'seal_comm_vat_001',
            shortCode: 'CW-VAT001',
            erfNumber: '1029',
            allotmentArea: 'Camps Bay',
            parcelId: 'C01600010000102900000',
          },
        }),
      }
    );

    assert.equal(commercialRes.httpStatus, 200);
    const commReceipt = db._store.get(`transactions/${buildTransactionDocId('pf_comm_vat_001')}`);
    assert.ok(commReceipt, 'commercial webhook must write canonical receipt in /transactions');
    assert.equal(commReceipt.status, 'succeeded');
    assert.equal(commReceipt.gatewayId, 'mock');
    assert.equal(commReceipt.tenantId, 'tenant_firm_1');
    assert.equal(commReceipt.amountZar, 450);
    assert.equal(commReceipt.subtotalZar, 391.3);
    assert.equal(commReceipt.vatZar, 58.7);
    assert.equal(commReceipt.currency, 'ZAR');
    assert.match(commReceipt.invoiceNumber, /^CW-202612-/);
    assert.equal(commReceipt.sealId, 'seal_comm_vat_001');

    // (b) Single-parcel billing webhook (processWebhookPayment)
    const singleParcelRes = await gateway.processWebhookPayment({
      pspReference: 'pf_single_vat_002',
      sessionId: 'sess_single_vat_002',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'analyst@firm.co.za',
      uid: 'uid_analyst_2',
      tenantId: 'tenant_firm_2',
      gatewayId: 'payfast',
      sg26: 'C01600010000999900000',
      erfNumber: '9999',
      suburb: 'Cape Town',
      profile: 'TIER_1_FACTUAL',
      now: fixedNow,
    });

    assert.equal(singleParcelRes.success, true);
    assert.ok(singleParcelRes.invoiceNumber);
    const singleReceipt = db._store.get(`transactions/${buildTransactionDocId('pf_single_vat_002')}`);
    assert.ok(singleReceipt, 'single-parcel webhook must write canonical receipt in /transactions');
    assert.equal(singleReceipt.status, 'succeeded');
    assert.equal(singleReceipt.gatewayId, 'payfast');
    assert.equal(singleReceipt.tenantId, 'tenant_firm_2');
    assert.equal(singleReceipt.amountZar, 199);
    assert.equal(singleReceipt.subtotalZar, 173.04);
    assert.equal(singleReceipt.vatZar, 25.96);
    assert.equal(singleReceipt.currency, 'ZAR');
    assert.equal(singleReceipt.invoiceNumber, singleParcelRes.invoiceNumber);

    // (c) Atomicity: if commit fails, neither commercial_transactions nor transactions is marked paid
    db.setFailNextCommit(true);
    await assert.rejects(
      () =>
        gateway.processWebhookPayment({
          pspReference: 'pf_atomic_fail_003',
          sessionId: 'sess_atomic_fail_003',
          amountZar: 199,
          status: 'COMPLETE',
          buyerEmail: 'fail@firm.co.za',
          erfNumber: '111',
          suburb: 'Cape Town',
          profile: 'TIER_1_FACTUAL',
          gatewayId: 'payfast',
        }),
      /SIMULATED_FIRESTORE_COMMIT_FAILURE/
    );
    assert.equal(db._store.get('commercial_transactions/pf_atomic_fail_003'), undefined);
    assert.equal(db._store.get(`transactions/${buildTransactionDocId('pf_atomic_fail_003')}`), undefined);
  });

  test('4. Concurrent TransactionLedger.recordTransaction never overwrites an existing immutable receipt and enforces canonical fields', async () => {
    const db = createTransactionalFirestore();
    const ledger = new TransactionLedger({ db: db as any });

    const firstPayload: PaymentTransactionRecord = {
      id: 'tx_ignored_custom_1',
      gatewayPaymentId: 'gw_race_123',
      tenantId: 'tenant_original',
      amountZar: 299,
      status: 'succeeded',
      gatewayId: 'payfast',
      createdAt: '2026-12-28T10:00:00.000Z',
    };

    const conflictingPayload: PaymentTransactionRecord = {
      id: 'tx_ignored_custom_2',
      gatewayPaymentId: 'gw_race_123',
      tenantId: 'tenant_overwriter',
      amountZar: 9999,
      status: 'succeeded',
      gatewayId: 'stripe',
      createdAt: '2026-12-28T10:05:00.000Z',
    };

    const [r1, r2, r3] = await Promise.all([
      ledger.recordTransaction(firstPayload),
      ledger.recordTransaction(conflictingPayload),
      ledger.recordTransaction(conflictingPayload),
    ]);

    const storedCount = [r1, r2, r3].filter((r) => r.stored).length;
    const dupCount = [r1, r2, r3].filter((r) => r.alreadyProcessed).length;
    assert.equal(storedCount, 1);
    assert.equal(dupCount, 2);

    const saved = await ledger.getTransaction('gw_race_123');
    assert.ok(saved);
    assert.equal(saved.id, buildTransactionDocId('gw_race_123'));
    assert.equal(saved.tenantId, 'tenant_original');
    assert.equal(saved.amountZar, 299);
    assert.equal(saved.subtotalZar, 260);
    assert.equal(saved.vatZar, 39);
    assert.equal(saved.currency, 'ZAR');
    assert.equal(saved.gatewayId, 'payfast');
    assert.match(String(saved.invoiceNumber), /^CW-202612-/);

    // Rejects non-canonical status ('COMPLETE') and missing gatewayId
    await assert.rejects(
      () =>
        ledger.recordTransaction({
          ...firstPayload,
          gatewayPaymentId: 'gw_bad_status',
          status: 'COMPLETE' as any,
        }),
      /INVALID_TRANSACTION_STATUS/
    );
    await assert.rejects(
      () =>
        ledger.recordTransaction({
          ...firstPayload,
          gatewayPaymentId: 'gw_missing_gateway',
          gatewayId: '',
        }),
      /MISSING_GATEWAY_ID/
    );
  });

  test('5. Simulated crash during PDF generation leaves timed-out lease that a retry reclaims and settles', async () => {
    const db = createTransactionalFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: db as any,
      secretKey,
    });

    assert.ok(
      DEFAULT_PROCESSING_LEASE_TTL_MS >= 15_000 && DEFAULT_PROCESSING_LEASE_TTL_MS <= 60_000,
      'default lease TTL must exceed normal PDF latency and stay under standard gateway retry backoff'
    );

    const t0 = new Date('2026-12-28T10:00:00.000Z');
    const leaseTtlMs = 30_000;

    // Worker 1 claims the lease, starts PDF generation, and crashes (never settles or releases)
    const crashedLease = await gateway.claimWebhookProcessingLease({
      pspReference: 'pf_crash_recovery_001',
      sessionId: 'sess_crash_001',
      amountZar: 199,
      buyerEmail: 'buyer@capewise.co.za',
      erfNumber: '777',
      suburb: 'Sea Point',
      profile: 'TIER_1_FACTUAL',
      leaseTtlMs,
      now: t0,
    });
    assert.equal(crashedLease.outcome, 'CLAIMED');
    assert.equal(crashedLease.reclaimed, false);

    // Retry arriving 10s later (lease still active) receives 503 retryable and builds zero PDFs
    let retryBuilds = 0;
    const tActive = new Date(t0.getTime() + 10_000);
    const activeRetry = await executeCommercialWebhookPayment(
      {
        pspReference: 'pf_crash_recovery_001',
        sessionId: 'sess_crash_001',
        amountZar: 199,
        buyerEmail: 'buyer@capewise.co.za',
        erfNumber: '777',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
        leaseTtlMs,
        now: tActive,
      },
      {
        gateway,
        fulfillDossier: async () => {
          retryBuilds += 1;
          throw new Error('must not run while lease is active');
        },
      }
    );
    assert.equal(activeRetry.httpStatus, 503);
    assert.equal(activeRetry.body.code, 'PAYMENT_FULFILLMENT_IN_PROGRESS');
    assert.equal(retryBuilds, 0);

    // Retry arriving 31s later (lease expired) reclaims the lease, builds PDF, and settles atomically
    const tExpired = new Date(t0.getTime() + 31_000);
    const recovered = await executeCommercialWebhookPayment(
      {
        pspReference: 'pf_crash_recovery_001',
        sessionId: 'sess_crash_001',
        amountZar: 199,
        buyerEmail: 'buyer@capewise.co.za',
        erfNumber: '777',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
        leaseTtlMs,
        now: tExpired,
      },
      {
        gateway,
        fulfillDossier: async () => {
          retryBuilds += 1;
          return {
            sealRecord: {
              id: 'seal_recovered_777',
              shortCode: 'CW-REC777',
              erfNumber: '777',
              allotmentArea: 'Sea Point',
              parcelId: 'C01600010000077700000',
            },
          };
        },
      }
    );

    assert.equal(recovered.httpStatus, 200);
    assert.equal(recovered.body.success, true);
    assert.equal(recovered.body.alreadyProcessed, false);
    assert.equal(recovered.body.sealId, 'seal_recovered_777');
    assert.equal(recovered.body.downloadUrl, '/api/commercial/artifacts/seal_recovered_777/download');
    assert.equal(retryBuilds, 1);

    const verified = gateway.verifyEntitlementToken(String(recovered.body.entitlementToken));
    assert.equal(verified.valid, true);
    assert.equal(verified.sealId, 'seal_recovered_777');

    // Canonical VAT receipt exists in /transactions
    const receipt = db._store.get(`transactions/${buildTransactionDocId('pf_crash_recovery_001')}`);
    assert.ok(receipt);
    assert.equal(receipt.status, 'succeeded');
    assert.equal(receipt.sealId, 'seal_recovered_777');

    // If the zombie Worker 1 later wakes up and attempts Phase 2 settlement with its stale leaseToken,
    // it receives the winning settled sealId and never overwrites the settled order.
    const zombieSettle = await gateway.processWebhookPayment({
      pspReference: 'pf_crash_recovery_001',
      sessionId: 'sess_crash_001',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@capewise.co.za',
      erfNumber: '777',
      suburb: 'Sea Point',
      profile: 'TIER_1_FACTUAL',
      sealId: 'seal_zombie_orphan',
      leaseToken: crashedLease.leaseToken,
      now: new Date(t0.getTime() + 40_000),
    });
    assert.equal(zombieSettle.success, true);
    assert.equal(zombieSettle.alreadyProcessed, true);
    assert.equal(zombieSettle.sealId, 'seal_recovered_777');
    assert.equal(zombieSettle.entitlementToken, recovered.body.entitlementToken);
  });
});
