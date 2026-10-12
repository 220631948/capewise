/**
 * ============================================================
 * FILE: scripts/transaction-ledger.test.ts
 * PURPOSE:
 *   Test suite for Task 3: TransactionLedger idempotency and recording.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TransactionLedger } from '../src/services/billing/TransactionLedger.js';
import type { PaymentTransactionRecord } from '../src/services/billing/types.js';

function createFakeFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => {
        const key = `${collName}/${docId}`;
        return {
          get: async () => ({
            exists: store.has(key),
            data: () => store.get(key) || null,
          }),
          set: async (data: Record<string, unknown>) => {
            store.set(key, { ...data });
          },
        };
      },
      where: (field: string, op: string, val: any) => ({
        limit: (n: number) => ({
          get: async () => {
            const matches: any[] = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.replace(`${collName}/`, ''),
                  data: () => doc,
                });
                if (matches.length >= n) break;
              }
            }
            return {
              docs: matches,
              empty: matches.length === 0,
            };
          },
        }),
      }),
    }),
    _rawStore: store,
  };
}

test('TransactionLedger: records a transaction and retrieves it', async () => {
  const fakeDb = createFakeFirestore();
  const ledger = new TransactionLedger({ db: fakeDb as any });

  const tx: PaymentTransactionRecord = {
    id: 'tx_local_001',
    gatewayPaymentId: 'gw_pay_999',
    tenantId: 'tenant-ledger-1',
    amountZar: 499,
    status: 'succeeded',
    gatewayId: 'payfast',
    createdAt: new Date().toISOString(),
  };

  const res = await ledger.recordTransaction(tx);
  assert.equal(res.stored, true);
  assert.equal(res.alreadyProcessed, false);

  const fetched = await ledger.getTransaction('gw_pay_999');
  assert.ok(fetched);
  assert.equal(fetched.amountZar, 499);
  assert.equal(fetched.tenantId, 'tenant-ledger-1');
});

test('TransactionLedger: duplicate gatewayPaymentId returns alreadyProcessed: true', async () => {
  const fakeDb = createFakeFirestore();
  const ledger = new TransactionLedger({ db: fakeDb as any });

  const tx: PaymentTransactionRecord = {
    id: 'tx_local_002',
    gatewayPaymentId: 'gw_pay_idempotent_1',
    tenantId: 'tenant-ledger-1',
    amountZar: 499,
    status: 'succeeded',
    gatewayId: 'payfast',
    createdAt: new Date().toISOString(),
  };

  // First time
  const res1 = await ledger.recordTransaction(tx);
  assert.equal(res1.stored, true);
  assert.equal(res1.alreadyProcessed, false);

  // Duplicate webhook attempt
  const res2 = await ledger.recordTransaction(tx);
  assert.equal(res2.stored, false);
  assert.equal(res2.alreadyProcessed, true);
});

test('TransactionLedger: listByTenant filters properly', async () => {
  const fakeDb = createFakeFirestore();
  const ledger = new TransactionLedger({ db: fakeDb as any });

  await ledger.recordTransaction({
    id: 'tx_01',
    gatewayPaymentId: 'gw_01',
    tenantId: 'tenant-A',
    amountZar: 200,
    status: 'succeeded',
    gatewayId: 'stripe',
    createdAt: '2026-10-10T00:00:00Z',
  });

  await ledger.recordTransaction({
    id: 'tx_02',
    gatewayPaymentId: 'gw_02',
    tenantId: 'tenant-B',
    amountZar: 400,
    status: 'succeeded',
    gatewayId: 'stripe',
    createdAt: '2026-10-10T00:00:00Z',
  });

  const listA = await ledger.listByTenant('tenant-A');
  assert.equal(listA.length, 1);
  assert.equal(listA[0].tenantId, 'tenant-A');
});
