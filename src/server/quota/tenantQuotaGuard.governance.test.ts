/**
 * ============================================================
 * FILE: src/server/quota/tenantQuotaGuard.governance.test.ts
 * PURPOSE:
 *   Unit tests for the extended Firestore `tenantQuotas` cent and planner
 *   token ledger in tenantQuotaGuard.ts (`createFirestoreGovernanceAdapter`,
 *   `checkTenantSpendQuota`, `recordTenantSpendUsage`).
 *
 * RESPONSIBILITIES:
 *   - Verify repeated agent runs and MCP calls from one tenant decrement the
 *     shared Firestore `tenantQuotas` cent ledger.
 *   - Verify fail-closed rejection when daily cent or token cap is reached.
 *   - Verify fail-closed rejection when Firestore is unavailable or throws.
 *   - Verify durable write failures return recorded: false.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable offline test suite verifying unified tenant quota
 *   governance without requiring a live Firestore emulator.
 *
 * KEY ELEMENTS:
 *   - makeInMemoryFirestoreDb() simulating FieldValue.increment
 *   - Shared tenant ledger tests across agent + MCP operations
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./tenantQuotaGuard.ts
 *
 * DATA FLOW:
 *   Input: GovernanceCheckRequest / GovernanceUsageRecord calls
 *   Output: Verified fail-closed quota decisions and Firestore mutations
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified tenant quota and governance gateway.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline via tsx --test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTenantQuotaKey,
  createFirestoreGovernanceAdapter,
  QUOTA_RESPONSES,
} from './tenantQuotaGuard.ts';

interface IncrementSentinel {
  __inc: number;
}

function isIncrement(v: unknown): v is IncrementSentinel {
  return Boolean(v && typeof v === 'object' && '__inc' in (v as Record<string, unknown>));
}

function makeFakeFirestore(opts: { failGet?: boolean; failSet?: boolean } = {}) {
  const docs = new Map<string, Record<string, unknown>>();
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (opts.failGet) throw new Error('firestore read unavailable');
          const key = `${name}/${id}`;
          if (!docs.has(key)) return { exists: false, data: () => undefined };
          return { exists: true, data: () => ({ ...docs.get(key) }) };
        },
        set: async (payload: Record<string, unknown>, _setOpts?: { merge?: boolean }) => {
          if (opts.failSet) throw new Error('firestore write rejected');
          const key = `${name}/${id}`;
          const existing = docs.get(key) ?? {};
          const next: Record<string, unknown> = { ...existing };
          for (const [k, v] of Object.entries(payload)) {
            if (isIncrement(v)) {
              const prev = typeof existing[k] === 'number' ? (existing[k] as number) : 0;
              next[k] = prev + v.__inc;
            } else {
              next[k] = v;
            }
          }
          docs.set(key, next);
        },
      }),
    }),
  };

  return {
    db: db as never,
    docs,
    increment: (n: number): IncrementSentinel => ({ __inc: n }),
  };
}

describe('Firestore GovernanceAdapter shared tenantQuotas ledger', () => {
  const fixedNow = () => new Date('2026-12-28T10:00:00.000Z');

  it('decrements shared Firestore tenantQuotas cent ledger across repeated agent runs and MCP calls and fails closed at cap', async () => {
    const { db, docs, increment } = makeFakeFirestore();
    const adapter = createFirestoreGovernanceAdapter({
      getDb: () => db,
      increment,
      dailySpendLimitCent: 60,
      dailyPlannerTokenLimit: 5000,
      now: fixedNow,
    });

    // 1. Agent LLM planner call (15 cents, 1200 tokens)
    const check1 = await adapter.checkQuota({
      tenantId: 'tenant-1',
      operation: 'llm_plan',
      toolName: 'llm_planner',
      estimatedCostCent: 15,
      estimatedTokens: 1200,
    });
    assert.equal(check1.allowed, true);
    assert.equal(check1.remainingCent, 60);

    const rec1 = await adapter.recordUsage({
      tenantId: 'tenant-1',
      operation: 'llm_plan',
      toolName: 'llm_planner',
      actualCostCent: 15,
      promptTokens: 800,
      completionTokens: 400,
      totalTokens: 1200,
    });
    assert.equal(rec1.recorded, true);

    // 2. MCP property dossier call (35 cents)
    const check2 = await adapter.checkQuota({
      tenantId: 'tenant-1',
      operation: 'mcp_dossier_fanout',
      toolName: 'get_property_dossier',
      estimatedCostCent: 35,
      fanOutCount: 5,
    });
    assert.equal(check2.allowed, true);
    assert.equal(check2.remainingCent, 45);

    const rec2 = await adapter.recordUsage({
      tenantId: 'tenant-1',
      operation: 'mcp_dossier_fanout',
      toolName: 'get_property_dossier',
      actualCostCent: 35,
      fanOutCount: 5,
    });
    assert.equal(rec2.recorded, true);

    // Ledger now has 50 cents spent (10 remaining)
    const docKey = `tenantQuotas/${buildTenantQuotaKey('tenant-1', fixedNow())}`;
    const stored = docs.get(docKey);
    assert.ok(stored);
    assert.equal(stored.spentCent, 50);
    assert.equal(stored.plannerTokens, 1200);
    assert.equal(stored.geminiCalls, 1);
    assert.equal(stored.mcpToolCalls, 1);

    // 3. Another billed agent tool requiring 15 cents exceeds 60-cent daily cap -> denied
    const check3 = await adapter.checkQuota({
      tenantId: 'tenant-1',
      operation: 'agent_tool',
      toolName: 'env_solar',
      estimatedCostCent: 15,
    });
    assert.equal(check3.allowed, false);
    assert.equal(check3.status, 'exceeded');
    assert.equal(check3.remainingCent, 10);
    assert.equal(check3.usedCent, 50);
  });

  it('fails closed when Firestore is unavailable or read throws', async () => {
    const nullDbAdapter = createFirestoreGovernanceAdapter({
      getDb: () => null,
      increment: (n) => ({ __inc: n }),
      now: fixedNow,
    });

    const nullCheck = await nullDbAdapter.checkQuota({
      tenantId: 'tenant-1',
      operation: 'llm_plan',
      estimatedCostCent: 15,
    });
    assert.equal(nullCheck.allowed, false);
    assert.equal(nullCheck.status, 'unavailable');
    assert.equal(nullCheck.code, QUOTA_RESPONSES.lookupUnavailable.code);

    const { db, increment } = makeFakeFirestore({ failGet: true });
    const failingAdapter = createFirestoreGovernanceAdapter({
      getDb: () => db,
      increment,
      now: fixedNow,
    });

    const readErrCheck = await failingAdapter.checkQuota({
      tenantId: 'tenant-1',
      operation: 'mcp_tool',
      toolName: 'get_satellite_ndvi',
      estimatedCostCent: 15,
    });
    assert.equal(readErrCheck.allowed, false);
    assert.equal(readErrCheck.status, 'unavailable');
    assert.match(readErrCheck.reason ?? '', /firestore read unavailable/);
  });

  it('reports write failure when durable usage recording fails', async () => {
    const { db, increment } = makeFakeFirestore({ failSet: true });
    const adapter = createFirestoreGovernanceAdapter({
      getDb: () => db,
      increment,
      now: fixedNow,
    });

    const rec = await adapter.recordUsage({
      tenantId: 'tenant-1',
      operation: 'agent_tool',
      toolName: 'cct_parcels',
      actualCostCent: 5,
    });
    assert.equal(rec.recorded, false);
    assert.equal(rec.reason, QUOTA_RESPONSES.recordFailed.error);
  });
});
