/**
 * FILE: scripts/pbi-vq004-tenant-quota-failclosed.test.ts
 * PURPOSE: VQ-004 regression tests. The tenant quota gate must fail CLOSED.
 *          On trunk the lookup and increment both swallowed errors in empty
 *          catch blocks, so a Firestore fault let a billed Gemini call proceed
 *          (unbounded spend) and never recorded the usage (no accounting).
 * Run: npx tsx --test scripts/pbi-vq004-tenant-quota-failclosed.test.ts
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkTenantQuota,
  recordTenantQuotaCall,
  QUOTA_RESPONSES,
  TENANT_DAILY_GEMINI_LIMIT,
} from '../src/server/quota/tenantQuotaGuard.ts';

/** Minimal Firestore stand-in: a doc map plus injectable failures. */
function makeDb(opts: {
  docs?: Record<string, unknown>;
  failGet?: boolean;
  failSet?: boolean;
  sets?: Array<Record<string, unknown>>;
}) {
  const docs = opts.docs ?? {};
  const sets = opts.sets ?? [];
  const calls = { get: 0, set: 0 };
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          calls.get++;
          if (opts.failGet) throw new Error('firestore read timeout');
          if (!(id in docs)) return { exists: false, data: () => undefined };
          return { exists: true, data: () => docs[id] };
        },
        set: async (payload: Record<string, unknown>) => {
          calls.set++;
          sets.push(payload);
          if (opts.failSet) throw new Error('firestore write rejected');
        },
      }),
    }),
  };
  return { db: db as never, calls, sets };
}

const KEY = 'tenant-abc_2026-12-05';

describe('VQ-004 - quota lookup fails closed', () => {
  it('allows the call when the counter is absent', async () => {
    const { db } = makeDb({});
    assert.deepEqual(await checkTenantQuota(db, 'tenant-abc', KEY), { status: 'ok' });
  });

  it('allows the call when usage is below the cap', async () => {
    const { db } = makeDb({ docs: { [KEY]: { tenantId: 'tenant-abc', geminiCalls: 49 } } });
    assert.deepEqual(await checkTenantQuota(db, 'tenant-abc', KEY), { status: 'ok' });
  });

  it('blocks the call at exactly the cap', async () => {
    const { db } = makeDb({ docs: { [KEY]: { tenantId: 'tenant-abc', geminiCalls: 50 } } });
    const out = await checkTenantQuota(db, 'tenant-abc', KEY);
    assert.equal(out.status, 'exceeded');
    if (out.status === 'exceeded') {
      assert.equal(out.limit, TENANT_DAILY_GEMINI_LIMIT);
      assert.equal(out.used, 50);
    }
  });

  it('blocks the call when the counter is unreadable - the regression', async () => {
    // Before the fix this path fell through and the billed call proceeded.
    const { db, calls } = makeDb({ failGet: true });
    const out = await checkTenantQuota(db, 'tenant-abc', KEY);
    assert.equal(out.status, 'unavailable');
    assert.ok(out.status === 'unavailable' && out.reason.length > 0, 'reason must be captured');
    assert.equal(calls.get, 1, 'the read was attempted exactly once');
  });

  it('treats a corrupt non-numeric counter as usable rather than blocking all traffic', async () => {
    const { db } = makeDb({ docs: { [KEY]: { tenantId: 't', geminiCalls: 'not-a-number' } } });
    assert.deepEqual(await checkTenantQuota(db, 'tenant-abc', KEY), { status: 'ok' });
  });
});

describe('VQ-004 - quota increment reports failure instead of swallowing it', () => {
  it('returns true when the increment lands', async () => {
    const { db, sets } = makeDb({});
    const ok = await recordTenantQuotaCall(db, 'tenant-abc', KEY, (n) => ({ __inc: n }));
    assert.equal(ok, true);
    assert.equal(sets.length, 1);
    assert.equal(sets[0].tenantId, 'tenant-abc');
    assert.equal(sets[0].googleSolarCalls, 0);
    assert.ok('updatedAt' in sets[0], 'updatedAt is recorded for reconciliation');
  });

  it('returns false when the write fails - the regression', async () => {
    // Before the fix this was `catch { /* non-blocking */ }`, so usage was
    // silently lost and the tenant could exceed the cap indefinitely.
    const { db } = makeDb({ failSet: true });
    assert.equal(await recordTenantQuotaCall(db, 'tenant-abc', KEY, (n) => ({ __inc: n })), false);
  });
});

describe('VQ-004 - response bodies', () => {
  it('distinguishes exceeded from unavailable so a client never retries a 503 as if it were a 429', () => {
    const exceeded = QUOTA_RESPONSES.exceeded(50, 50);
    const unavailable = QUOTA_RESPONSES.lookupUnavailable;
    assert.equal(exceeded.quotaExceeded, true);
    assert.equal('code' in unavailable, true);
    assert.notEqual(exceeded.error, unavailable.error);
  });

  it('uses a distinct code for an unrecorded increment', () => {
    assert.notEqual(
      QUOTA_RESPONSES.recordFailed.code,
      QUOTA_RESPONSES.lookupUnavailable.code,
    );
  });
});