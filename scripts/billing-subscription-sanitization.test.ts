/**
 * ============================================================
 * FILE: scripts/billing-subscription-sanitization.test.ts
 * PURPOSE:
 *   Unit, store-lifecycle, and route regression tests ensuring
 *   gatewaySubscriptionToken and previousGatewaySubscriptionToken are
 *   stripped from all client-facing billing subscription responses.
 *
 * RESPONSIBILITIES:
 *   - Verify sanitizeSubscriptionForClient strips both sensitive token keys
 *     and computes hasGatewayMandate accurately (including whitespace/empty/null).
 *   - Verify null/undefined inputs return null safely for portal responses.
 *   - Verify SubscriptionStore retains raw tokens internally while sanitized
 *     payloads across get/cancel/resume/change-plan omit both token keys.
 *   - Verify all five billing subscription routes in server.ts invoke
 *     sanitizeSubscriptionForClient before sending JSON responses.
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate for CWE-200 billing token disclosure.
 *
 * KEY ELEMENTS:
 *   - sanitizeSubscriptionForClient unit test matrix
 *   - SubscriptionStore lifecycle + canary token sanitization tests
 *   - server.ts route handler contract assertions across all 5 billing endpoints
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../src/services/billing/SubscriptionStore.ts
 *   - ../src/services/billing/types.ts
 *
 * DATA FLOW:
 *   Seeded SubscriptionRecord with inert canary tokens -> SubscriptionStore /
 *   sanitizeSubscriptionForClient -> JSON serialization assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to prevent regression of CWE-200 gateway token leaks
 *     across /api/billing/subscription, /cancel, /resume, /change-plan, and
 *     /create-customer-portal.
 *
 * AI AGENT NOTES:
 *   - Uses inert canary strings only; never use real payment tokens.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SubscriptionStore,
  sanitizeSubscriptionForClient,
} from '../src/services/billing/SubscriptionStore.ts';
import type { SubscriptionRecord } from '../src/services/billing/types.ts';

const CANARY_TOKEN = 'canary-gw-sub-token-001';
const CANARY_PREV_TOKEN = 'canary-prev-gw-token-002';

function makeSeededRecord(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    tenantId: 'tenant-alpha',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    exportQuota: 50,
    exportsUsed: 3,
    maxUsers: 5,
    monthlyPriceZar: 299,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    gatewaySubscriptionToken: CANARY_TOKEN,
    previousGatewaySubscriptionToken: CANARY_PREV_TOKEN,
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

function createFakeFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  const makeDocRef = (collPath: string, docId: string) => {
    const key = `${collPath}/${docId}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : null),
      }),
      set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: (subColl: string) => ({
        doc: (subDocId: string) => makeDocRef(`${key}/${subColl}`, subDocId),
      }),
    };
  };

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => makeDocRef(collName, docId),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const writes: Array<{ ref: any; data: Record<string, unknown>; options?: { merge?: boolean } }> = [];
      const tx = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) => {
          writes.push({ ref, data, options });
        },
        update: (ref: any, data: Record<string, unknown>) => {
          writes.push({ ref, data, options: { merge: true } });
        },
      };
      const result = await fn(tx);
      for (const w of writes) {
        await w.ref.set(w.data, w.options);
      }
      return result;
    },
    _store: store,
  };
}

function assertSanitizedJsonPayload(
  payload: unknown,
  expectedHasGatewayMandate: boolean,
  label: string
) {
  const serialized = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
  assert.strictEqual(
    'gatewaySubscriptionToken' in serialized,
    false,
    `${label}: gatewaySubscriptionToken must be absent from serialized response`
  );
  assert.strictEqual(
    'previousGatewaySubscriptionToken' in serialized,
    false,
    `${label}: previousGatewaySubscriptionToken must be absent from serialized response`
  );
  assert.strictEqual(
    serialized.hasGatewayMandate,
    expectedHasGatewayMandate,
    `${label}: hasGatewayMandate mismatch`
  );
  const rawText = JSON.stringify(payload);
  assert.strictEqual(rawText.includes(CANARY_TOKEN), false, `${label}: canary token leaked in JSON`);
  assert.strictEqual(rawText.includes(CANARY_PREV_TOKEN), false, `${label}: previous canary token leaked in JSON`);
}

describe('sanitizeSubscriptionForClient — unit behavior', () => {
  test('strips gatewaySubscriptionToken and previousGatewaySubscriptionToken while preserving safe fields', () => {
    const raw = makeSeededRecord();
    const sanitized = sanitizeSubscriptionForClient(raw);

    assert.ok(sanitized);
    assertSanitizedJsonPayload(sanitized, true, 'active paid record');
    assert.strictEqual(sanitized.tenantId, 'tenant-alpha');
    assert.strictEqual(sanitized.planId, 'pro');
    assert.strictEqual(sanitized.status, 'active');
    assert.strictEqual(sanitized.exportQuota, 50);
    assert.strictEqual(sanitized.exportsUsed, 3);

    // Must not mutate the original internal record
    assert.strictEqual(raw.gatewaySubscriptionToken, CANARY_TOKEN);
    assert.strictEqual(raw.previousGatewaySubscriptionToken, CANARY_PREV_TOKEN);
  });

  test('returns null safely for null and undefined inputs', () => {
    assert.strictEqual(sanitizeSubscriptionForClient(null), null);
    assert.strictEqual(sanitizeSubscriptionForClient(undefined), null);
  });

  test('sets hasGatewayMandate to false when gatewaySubscriptionToken is null, undefined, empty, or whitespace-only', () => {
    for (const tokenValue of [null, undefined, '', '   ', '\t\n ']) {
      const record = makeSeededRecord({
        gatewaySubscriptionToken: tokenValue,
        previousGatewaySubscriptionToken: CANARY_PREV_TOKEN,
      });
      const sanitized = sanitizeSubscriptionForClient(record);
      assertSanitizedJsonPayload(
        sanitized,
        false,
        `token=${JSON.stringify(tokenValue)}`
      );
    }
  });
});

describe('SubscriptionStore lifecycle + sanitizeSubscriptionForClient integration', () => {
  test('cancel, resume, change-plan, and portal read strip canary tokens while preserving Firestore tokens internally', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription(makeSeededRecord());

    // Portal / GET subscription read
    const fetched = await subStore.getSubscription('tenant-alpha');
    assert.ok(fetched);
    assert.strictEqual(fetched.gatewaySubscriptionToken, undefined, 'Main subscription doc must not store raw token');
    assert.strictEqual(fetched.previousGatewaySubscriptionToken, undefined, 'Main subscription doc must not store previous token');
    assert.strictEqual(fetched.hasGatewayMandate, true, 'Main subscription doc must track hasGatewayMandate');
    const mandate = await subStore.getMandate('tenant-alpha');
    assert.strictEqual(mandate.gatewaySubscriptionToken, CANARY_TOKEN, 'Private mandate subcollection must retain token internally');
    assert.strictEqual(mandate.previousGatewaySubscriptionToken, CANARY_PREV_TOKEN, 'Private mandate subcollection must retain previous token internally');
    assertSanitizedJsonPayload(sanitizeSubscriptionForClient(fetched), true, 'GET /api/billing/subscription & portal');

    // Cancel at period end
    const canceled = await subStore.cancelSubscriptionAtPeriodEnd('tenant-alpha', {
      requiresManualReconciliation: false,
    });
    assert.ok(canceled);
    assert.strictEqual(canceled.cancelAtPeriodEnd, true);
    assertSanitizedJsonPayload(sanitizeSubscriptionForClient(canceled), true, 'POST /api/billing/subscription/cancel');

    // Resume auto-renewal
    const resumed = await subStore.resumeSubscription('tenant-alpha');
    assert.ok(resumed);
    assert.strictEqual(resumed.cancelAtPeriodEnd, false);
    assertSanitizedJsonPayload(sanitizeSubscriptionForClient(resumed), true, 'POST /api/billing/subscription/resume');

    // In-place plan change
    const upgraded = await subStore.updateSubscriptionPlan('tenant-alpha', 'team');
    assert.ok(upgraded);
    assert.strictEqual(upgraded.planId, 'team');
    assert.strictEqual(upgraded.gatewaySubscriptionToken, undefined, 'Main subscription doc must not expose raw mandate token');
    assert.strictEqual((await subStore.getMandate('tenant-alpha')).gatewaySubscriptionToken, CANARY_TOKEN, 'In-place plan change must keep internal mandate token');
    assertSanitizedJsonPayload(sanitizeSubscriptionForClient(upgraded), true, 'POST /api/billing/subscription/change-plan');

    // Portal with no subscription document yet
    const missing = await subStore.getSubscription('tenant-no-sub');
    assert.strictEqual(missing, null);
    assert.strictEqual(sanitizeSubscriptionForClient(missing), null);
  });
});

describe('Billing route handlers in server.ts — sanitization regression contract', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  function extractRouteBlock(routeLiteral: string): string {
    const start = serverSrc.indexOf(routeLiteral);
    assert.notStrictEqual(start, -1, `server.ts must contain route ${routeLiteral}`);
    const nextRoute = serverSrc.indexOf('\n  app.', start + routeLiteral.length);
    return serverSrc.slice(start, nextRoute === -1 ? undefined : nextRoute);
  }

  test('server.ts imports sanitizeSubscriptionForClient and removes the inline duplicate sanitizer', () => {
    assert.ok(
      serverSrc.includes('sanitizeSubscriptionForClient'),
      'server.ts must import and use sanitizeSubscriptionForClient'
    );
    assert.strictEqual(
      serverSrc.includes('const sanitizeSubscription ='),
      false,
      'server.ts must not retain the inline sanitizeSubscription duplicate'
    );
  });

  test('route "/api/billing/subscription" sanitizes storedSub via sanitizeSubscriptionForClient', () => {
    const block = extractRouteBlock('"/api/billing/subscription"');
    assert.match(
      block,
      /const\s+subscription\s*=\s*storedSub\s*\?\s*sanitizeSubscriptionForClient\(/,
      'GET /api/billing/subscription must sanitize storedSub via sanitizeSubscriptionForClient'
    );
    assert.ok(
      block.includes('hasGatewayMandate: false'),
      'GET /api/billing/subscription fallback free object must set hasGatewayMandate: false'
    );
  });

  for (const routePath of [
    '"/api/billing/subscription/cancel"',
    '"/api/billing/subscription/resume"',
    '"/api/billing/subscription/change-plan"',
    '"/api/billing/create-customer-portal"',
  ]) {
    test(`route ${routePath} sanitizes subscription payload before calling res.json`, () => {
      const block = extractRouteBlock(routePath);
      assert.match(
        block,
        /subscription:\s*sanitizeSubscriptionForClient\(/,
        `${routePath} must pass subscription through sanitizeSubscriptionForClient in res.json`
      );
      assert.strictEqual(
        /subscription:\s*updated\s*,/.test(block),
        false,
        `${routePath} must never serialize raw 'updated' SubscriptionRecord`
      );
      assert.strictEqual(
        /res\.json\(\{[^}]*\bsubscription\s*,/s.test(block),
        false,
        `${routePath} must never serialize raw shorthand 'subscription,' SubscriptionRecord`
      );
    });
  }
});
