/**
 * ============================================================
 * FILE: src/server/commercial/commercialWebhookStatus.test.ts
 * PURPOSE:
 *   Unit tests for terminal commercial payment webhook status
 *   normalization and Firestore persistence (FAILED and CANCELLED),
 *   verifying that settled PAID/COMPLETE records remain immutable.
 *
 * RESPONSIBILITIES:
 *   - Verify normalizeTerminalWebhookStatus maps FAILED, CANCELLED, and CANCELED
 *   - Verify FAILED and CANCELLED notices persist to commercial_transactions
 *   - Verify settled PAID and COMPLETE records are never overwritten by late
 *     FAILED or CANCELLED webhooks (both by docId and by sessionId)
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/commercial/commercialWebhookStatus.ts.
 *
 * KEY ELEMENTS:
 *   - In-memory mock Firestore DB supporting doc/get/set, where/limit, and runTransaction
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./commercialWebhookStatus.ts
 *
 * DATA FLOW:
 *   Input: Verified terminal webhook payloads against mock Firestore state
 *   Output: Assertions on persisted status and immutability of settled orders
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit test suite for terminal commercial webhook persistence.
 *   - 2026-12-27: Added route registration check verifying POST /api/commercial/webhook/payment
 *     is mounted with planningLimiter in server.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTerminalWebhookStatus,
  persistTerminalCommercialWebhookStatus,
} from './commercialWebhookStatus.ts';

function createMockFirestore(initial: Record<string, Record<string, any>> = {}) {
  const store: Record<string, Record<string, any>> = { ...initial };

  const makeQuery = (colName: string, filters: Array<[string, string, any]> = [], limitN?: number) => ({
    where: (field: string, op: string, val: any) => makeQuery(colName, [...filters, [field, op, val]], limitN),
    limit: (n: number) => makeQuery(colName, filters, n),
    get: async () => {
      let docs = Object.entries(store)
        .filter(([key]) => key.startsWith(`${colName}/`))
        .map(([key, value]) => ({
          id: key.slice(colName.length + 1),
          data: () => value,
        }))
        .filter((doc) =>
          filters.every(([field, op, val]) => (op === '==' ? doc.data()[field] === val : true))
        );
      if (typeof limitN === 'number') {
        docs = docs.slice(0, limitN);
      }
      return {
        empty: docs.length === 0,
        docs,
      };
    },
  });

  const db = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: Boolean(store[`${colName}/${docId}`]),
          data: () => store[`${colName}/${docId}`],
        }),
        set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
          const key = `${colName}/${docId}`;
          store[key] = opts?.merge ? { ...(store[key] || {}), ...data } : data;
        },
      }),
      where: (field: string, op: string, val: any) => makeQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: any, opts?: any) => docRef.set(data, opts),
      };
      return fn(tx);
    },
  };

  return { db, store };
}

describe('commercialWebhookStatus', () => {
  it('normalizes FAILED, CANCELLED, and CANCELED and ignores COMPLETE/PENDING', () => {
    assert.equal(normalizeTerminalWebhookStatus('FAILED'), 'FAILED');
    assert.equal(normalizeTerminalWebhookStatus(' failed '), 'FAILED');
    assert.equal(normalizeTerminalWebhookStatus('CANCELLED'), 'CANCELLED');
    assert.equal(normalizeTerminalWebhookStatus('CANCELED'), 'CANCELLED');
    assert.equal(normalizeTerminalWebhookStatus('COMPLETE'), null);
    assert.equal(normalizeTerminalWebhookStatus('PENDING'), null);
    assert.equal(normalizeTerminalWebhookStatus(''), null);
  });

  it('persists verified FAILED and CANCELLED statuses to commercial_transactions', async () => {
    const { db, store } = createMockFirestore();

    const failedResult = await persistTerminalCommercialWebhookStatus(db, {
      pspReference: 'pf_fail_101',
      sessionId: 'pf_ord_101',
      status: 'FAILED',
      amountZar: 199,
      buyerEmail: 'buyer@example.com',
      erfNumber: '1042',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(failedResult.persisted, true);
    assert.equal(failedResult.alreadySettled, false);
    assert.equal(failedResult.status, 'FAILED');
    assert.equal(store['commercial_transactions/pf_fail_101']?.status, 'FAILED');
    assert.equal(store['commercial_transactions/pf_fail_101']?.sessionId, 'pf_ord_101');

    const cancelledResult = await persistTerminalCommercialWebhookStatus(db, {
      pspReference: '',
      sessionId: 'pf_ord_102',
      status: 'CANCELLED',
      amountZar: 450,
      buyerEmail: 'buyer@example.com',
      erfNumber: '2048',
      suburb: 'Sea Point',
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.equal(cancelledResult.persisted, true);
    assert.equal(cancelledResult.status, 'CANCELLED');
    assert.equal(store['commercial_transactions/pf_ord_102']?.status, 'CANCELLED');
  });

  it('keeps settled PAID and COMPLETE transactions immutable against late FAILED/CANCELLED webhooks', async () => {
    const { db, store } = createMockFirestore({
      'commercial_transactions/pf_paid_200': {
        pspReference: 'pf_paid_200',
        sessionId: 'pf_ord_200',
        status: 'PAID',
        entitlementToken: 'tok-paid-200',
        sealId: 'seal-200',
      },
      'commercial_transactions/pf_complete_201': {
        pspReference: 'pf_complete_201',
        sessionId: 'pf_ord_201',
        status: 'COMPLETE',
        entitlementToken: 'tok-complete-201',
      },
    });

    // Direct docId collision against PAID
    const res1 = await persistTerminalCommercialWebhookStatus(db, {
      pspReference: 'pf_paid_200',
      sessionId: 'pf_ord_200',
      status: 'FAILED',
      amountZar: 199,
      buyerEmail: 'buyer@example.com',
      erfNumber: '1042',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(res1.persisted, false);
    assert.equal(res1.alreadySettled, true);
    assert.equal(res1.status, 'PAID');
    assert.equal(store['commercial_transactions/pf_paid_200']?.status, 'PAID');

    // Different pspReference but matching sessionId against COMPLETE
    const res2 = await persistTerminalCommercialWebhookStatus(db, {
      pspReference: 'pf_late_cancel_201',
      sessionId: 'pf_ord_201',
      status: 'CANCELLED',
      amountZar: 199,
      buyerEmail: 'buyer@example.com',
      erfNumber: '1042',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(res2.persisted, false);
    assert.equal(res2.alreadySettled, true);
    assert.equal(res2.status, 'COMPLETE');
    assert.equal(store['commercial_transactions/pf_complete_201']?.status, 'COMPLETE');
    assert.equal(store['commercial_transactions/pf_late_cancel_201'], undefined);
  });

  it('mounts POST /api/commercial/webhook/payment with rate limiting in server.ts', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSource,
      /app\.post\(\s*['"]\/api\/commercial\/webhook\/payment['"]\s*,\s*planningLimiter\s*,/,
      'POST /api/commercial/webhook/payment must be guarded with planningLimiter'
    );
  });
});
