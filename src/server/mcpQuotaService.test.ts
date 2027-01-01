/**
 * ============================================================
 * FILE: src/server/mcpQuotaService.test.ts
 * PURPOSE:
 *   Unit and HTTP handler tests for per-tenant MCP plan tier resolution,
 *   atomic monthly MCP quota metering, cw_live_* tenant API key verification,
 *   tenant-scoped MCP session ownership, and GET /api/mcp/usage.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { PLAN_CATALOG } from '../services/billing/planCatalog.ts';
import { getActiveMcpTier } from '../mcp/capewiseMcpServer.ts';
import {
  clearApiKeyAuthCaches,
  hashApiKey,
  invalidateApiKeyCacheByHash,
  verifyTenantApiKey,
} from './apiKeyAuth.ts';
import { extractMcpCallerPrincipal, isMcpSessionOwner } from './mcpSessionOwnership.ts';
import { createRequireAuth, type RequesterIdentity } from './authGuard.ts';
import {
  buildMcpQuotaExceededRpcError,
  checkAndIncrementTenantMcpQuota,
  clearTenantMcpPlanCache,
  createGetMcpUsageHandler,
  getTenantMcpQuotaStatus,
  getUtcMonthKey,
  invalidateTenantMcpPlanCache,
  isMcpToolCallPayload,
  resolveTenantMcpPlan,
} from './mcpQuotaService.ts';

interface InMemoryStore {
  subscriptions: Map<string, Record<string, unknown>>;
  quotaDocs: Map<string, Record<string, unknown>>;
  apiKeyHashes: Map<string, Record<string, unknown>>;
  tenantApiKeys: Map<string, Record<string, unknown>>;
  incrementCalls: number[];
}

function createFakeDb(store: InMemoryStore) {
  const applyIncrement = (current: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
    const next = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && '__inc' in (v as Record<string, unknown>)) {
        const delta = Number((v as Record<string, unknown>).__inc);
        const prev = typeof next[k] === 'number' ? (next[k] as number) : 0;
        next[k] = prev + delta;
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const existingObj =
          next[k] && typeof next[k] === 'object' && !Array.isArray(next[k])
            ? (next[k] as Record<string, unknown>)
            : {};
        next[k] = applyIncrement(existingObj, v as Record<string, unknown>);
      } else {
        next[k] = v;
      }
    }
    return next;
  };

  const db = {
    collection(name: string) {
      if (name === 'subscriptions') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                const data = store.subscriptions.get(tenantId);
                return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
              },
            };
          },
        };
      }
      if (name === 'api_key_hashes') {
        return {
          doc(hash: string) {
            return {
              async get() {
                const data = store.apiKeyHashes.get(hash);
                return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
              },
            };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              collection(sub: string) {
                return {
                  doc(docId: string) {
                    const key = `${tenantId}/${sub}/${docId}`;
                    return {
                      async get() {
                        const map = sub === 'system_internal' ? store.quotaDocs : store.tenantApiKeys;
                        const data = map.get(key);
                        return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
                      },
                      async set(payload: Record<string, unknown>) {
                        const map = sub === 'system_internal' ? store.quotaDocs : store.tenantApiKeys;
                        const prev = map.get(key) ?? {};
                        map.set(key, applyIncrement(prev, payload));
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const increment = (n: number) => {
    store.incrementCalls.push(n);
    return { __inc: n };
  };

  return { db, increment };
}

describe('PLAN_CATALOG MCP quotas & per-tenant tier resolution', () => {
  test('PLAN_CATALOG defines server-authoritative mcpMonthlyQuota and mcpToolTier across all 4 ZAR tiers', () => {
    assert.equal(PLAN_CATALOG.free.mcpMonthlyQuota, 100);
    assert.equal(PLAN_CATALOG.free.mcpToolTier, 'core');
    assert.equal(PLAN_CATALOG.pro.mcpMonthlyQuota, 2500);
    assert.equal(PLAN_CATALOG.pro.mcpToolTier, 'all');
    assert.equal(PLAN_CATALOG.team.mcpMonthlyQuota, 10000);
    assert.equal(PLAN_CATALOG.team.mcpToolTier, 'all');
    assert.equal(PLAN_CATALOG.enterprise.mcpMonthlyQuota, 50000);
    assert.equal(PLAN_CATALOG.enterprise.mcpToolTier, 'all');
  });

  test('getActiveMcpTier resolves per-tenant plan tier while preserving CAPEWISE_MCP_TIER env fallback', () => {
    assert.equal(getActiveMcpTier({ planTier: 'free', env: { CAPEWISE_MCP_TIER: 'all' } }), 'core');
    assert.equal(getActiveMcpTier({ planTier: 'pro', env: { CAPEWISE_MCP_TIER: 'core' } }), 'all');
    assert.equal(getActiveMcpTier({ mcpToolTier: 'core', env: { CAPEWISE_MCP_TIER: 'all' } }), 'core');
    // Local stdio / env-only fallback
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'core' }), 'core');
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'all' }), 'all');
    assert.equal(getActiveMcpTier({}), 'all');
  });
});

describe('Tenant cw_live_* API key verification & session isolation', () => {
  test('verifyTenantApiKey validates active cw_live_* key, binds tenantId, and records lastUsedAt', async () => {
    const rawKey = `cw_live_${'a'.repeat(32)}`;
    const keyHash = hashApiKey(rawKey);
    const fixedNow = new Date('2026-12-30T10:00:00.000Z');
    const store: InMemoryStore = {
      subscriptions: new Map(),
      quotaDocs: new Map(),
      apiKeyHashes: new Map([
        [
          keyHash,
          {
            keyId: 'key-1',
            tenantId: 'tenant-alpha',
            keyPrefix: 'cw_live_0123',
            name: 'Claude Desktop Key',
            status: 'active',
            createdBy: 'uid-admin',
            revokedAt: null,
          },
        ],
      ]),
      tenantApiKeys: new Map(),
      incrementCalls: [],
    };
    const { db } = createFakeDb(store);

    const verified = await verifyTenantApiKey(rawKey, { getDb: () => db, now: () => fixedNow });
    assert.equal(verified.valid, true);
    if (verified.valid) {
      assert.equal(verified.tenantId, 'tenant-alpha');
      assert.equal(verified.keyId, 'key-1');
    }
    const updatedDoc = store.tenantApiKeys.get('tenant-alpha/api_keys/key-1');
    assert.equal(updatedDoc?.lastUsedAt, fixedNow.toISOString());
  });

  test('verifyTenantApiKey fails closed on malformed or revoked cw_live_* keys', async () => {
    const revokedKey = `cw_live_${'b'.repeat(32)}`;
    const store: InMemoryStore = {
      subscriptions: new Map(),
      quotaDocs: new Map(),
      apiKeyHashes: new Map([
        [
          hashApiKey(revokedKey),
          {
            keyId: 'key-revoked',
            tenantId: 'tenant-alpha',
            status: 'revoked',
            revokedAt: '2026-12-29T00:00:00.000Z',
          },
        ],
      ]),
      tenantApiKeys: new Map(),
      incrementCalls: [],
    };
    const { db } = createFakeDb(store);

    const malformed = await verifyTenantApiKey('cw_live_short', { getDb: () => db });
    assert.equal(malformed.valid, false);

    const revoked = await verifyTenantApiKey(revokedKey, { getDb: () => db });
    assert.equal(revoked.valid, false);

    const unknown = await verifyTenantApiKey('cw_live_unknown0123456789abcdef0123456789', { getDb: () => db });
    assert.equal(unknown.valid, false);
  });

  test('isMcpSessionOwner isolates tenant-bound API key sessions across tenants', () => {
    const sessionA = extractMcpCallerPrincipal(
      { uid: 'apikey:key-alpha-1', tenantId: 'tenant-alpha', role: 'api_key' },
      'tenant-alpha',
    );
    const callerA = extractMcpCallerPrincipal(
      { uid: 'apikey:key-alpha-1', tenantId: 'tenant-alpha', role: 'api_key' },
      'tenant-alpha',
    );
    const callerOtherKeySameTenant = extractMcpCallerPrincipal(
      { uid: 'apikey:key-alpha-2', tenantId: 'tenant-alpha', role: 'api_key' },
      'tenant-alpha',
    );
    const callerB = extractMcpCallerPrincipal(
      { uid: 'apikey:key-beta-1', tenantId: 'tenant-beta', role: 'api_key' },
      'tenant-beta',
    );
    const staticKeyCaller = extractMcpCallerPrincipal(undefined, null);

    assert.equal(isMcpSessionOwner(sessionA, callerA), true);
    assert.equal(isMcpSessionOwner(sessionA, callerOtherKeySameTenant), false);
    assert.equal(isMcpSessionOwner(sessionA, callerB), false);
    assert.equal(isMcpSessionOwner(sessionA, staticKeyCaller), false);
  });
});

describe('Monthly MCP quota metering & HTTP 429 JSON-RPC error', () => {
  test('checkAndIncrementTenantMcpQuota increments atomically and blocks once limit is reached', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    const month = getUtcMonthKey(fixedNow);
    assert.equal(month, '2026-12');

    const store: InMemoryStore = {
      subscriptions: new Map(), // defaults to free (limit: 100, tier: core)
      quotaDocs: new Map([
        ['tenant-free/system_internal/quotaUsage', { mcpCalls: { [month]: 99 } }],
      ]),
      apiKeyHashes: new Map(),
      tenantApiKeys: new Map(),
      incrementCalls: [],
    };
    const { db, increment } = createFakeDb(store);
    const deps = { getDb: () => db, increment, now: () => fixedNow };

    // 100th call succeeds and increments atomically
    const allowedRes = await checkAndIncrementTenantMcpQuota('tenant-free', deps);
    assert.equal(allowedRes.allowed, true);
    assert.equal(allowedRes.status.used, 100);
    assert.equal(allowedRes.status.limit, 100);
    assert.equal(allowedRes.status.remaining, 0);
    assert.equal(allowedRes.status.mcpToolTier, 'core');
    assert.deepEqual(store.incrementCalls, [1]);

    // 101st call is rejected with deterministic upgrade metadata
    const blockedRes = await checkAndIncrementTenantMcpQuota('tenant-free', deps);
    assert.equal(blockedRes.allowed, false);
    assert.equal(blockedRes.status.used, 100);
    assert.deepEqual(store.incrementCalls, [1]); // not incremented when over quota

    const rpcError = buildMcpQuotaExceededRpcError(blockedRes.status, 42);
    assert.equal(rpcError.jsonrpc, '2.0');
    assert.equal(rpcError.id, 42);
    assert.equal(rpcError.error.code, -32029);
    assert.equal(rpcError.error.data.code, 'MCP_QUOTA_EXCEEDED');
    assert.equal(rpcError.error.data.upgradeUrl, '/app/settings?tab=billing');
    assert.match(rpcError.error.message, /100\/100/);
  });

  test('active Pro subscription resolves 2,500 monthly quota and all tool tier', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    const store: InMemoryStore = {
      subscriptions: new Map([
        [
          'tenant-pro',
          {
            tenantId: 'tenant-pro',
            planId: 'pro',
            status: 'active',
            currentPeriodEnd: '2027-01-30T00:00:00.000Z',
          },
        ],
      ]),
      quotaDocs: new Map(),
      apiKeyHashes: new Map(),
      tenantApiKeys: new Map(),
      incrementCalls: [],
    };
    const { db } = createFakeDb(store);
    const status = await getTenantMcpQuotaStatus('tenant-pro', { getDb: () => db, now: () => fixedNow });
    assert.equal(status.planId, 'pro');
    assert.equal(status.limit, 2500);
    assert.equal(status.mcpToolTier, 'all');
    assert.equal(status.used, 0);
    assert.equal(status.remaining, 2500);
  });

  test('isMcpToolCallPayload detects single and batched tools/call RPC payloads', () => {
    assert.equal(isMcpToolCallPayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }), true);
    assert.equal(isMcpToolCallPayload({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), false);
    assert.equal(isMcpToolCallPayload([{ method: 'ping' }, { method: 'tools/call' }]), true);
  });

  test('GET /api/mcp/usage returns tenant usage and rejects cross-tenant access with 403', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    const month = getUtcMonthKey(fixedNow);
    const store: InMemoryStore = {
      subscriptions: new Map([
        ['tenant-a', { tenantId: 'tenant-a', planId: 'team', status: 'active', currentPeriodEnd: '2027-01-30T00:00:00.000Z' }],
      ]),
      quotaDocs: new Map([
        ['tenant-a/system_internal/quotaUsage', { mcpCalls: { [month]: 125 } }],
      ]),
      apiKeyHashes: new Map(),
      tenantApiKeys: new Map(),
      incrementCalls: [],
    };
    const { db, increment } = createFakeDb(store);

    const identities: Record<string, RequesterIdentity> = {
      'token-a': { uid: 'u-a', email: 'a@example.com', role: 'tenant_admin', tenantId: 'tenant-a', isSuperAdmin: false },
    };
    const app = express();
    const requireAuth = createRequireAuth({
      verifyToken: async (t) => {
        const id = identities[t];
        if (!id) throw new Error('bad token');
        return { uid: id.uid, email: id.email ?? undefined, role: id.role ?? undefined, tenantId: id.tenantId ?? undefined } as any;
      },
      resolveIdentity: async (decoded) => identities['token-a'] ?? { uid: decoded.uid, email: null, role: null, tenantId: null, isSuperAdmin: false },
    });
    app.get(
      '/api/mcp/usage',
      rateLimit({ windowMs: 60_000, max: 100 }),
      requireAuth,
      createGetMcpUsageHandler({ getDb: () => db, getAdminApp: () => ({}), increment, now: () => fixedNow }),
    );

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const okRes = await fetch(`${baseUrl}/api/mcp/usage`, {
        headers: { Authorization: 'Bearer token-a' },
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { usage: { planId: string; used: number; limit: number } };
      assert.equal(okJson.usage.planId, 'team');
      assert.equal(okJson.usage.used, 125);
      assert.equal(okJson.usage.limit, 10000);

      const crossRes = await fetch(`${baseUrl}/api/mcp/usage?tenantId=tenant-b`, {
        headers: { Authorization: 'Bearer token-a' },
      });
      assert.equal(crossRes.status, 403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('API-key auth cache, lastUsedAt throttling, and parallel quota reads', () => {
  test('getTenantMcpQuotaStatus executes subscriptions and quotaUsage reads in parallel via Promise.all', async () => {
    clearTenantMcpPlanCache();
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    const month = getUtcMonthKey(fixedNow);
    let inFlight = 0;
    let maxConcurrent = 0;
    let subReads = 0;
    let quotaReads = 0;

    const withDelay = async <T>(fn: () => T): Promise<T> => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      try {
        return fn();
      } finally {
        inFlight -= 1;
      }
    };

    const db = {
      collection(name: string) {
        if (name === 'subscriptions') {
          return {
            doc() {
              return {
                get: () =>
                  withDelay(() => {
                    subReads += 1;
                    return {
                      exists: true,
                      data: () => ({
                        tenantId: 'tenant-parallel',
                        planId: 'pro',
                        status: 'active',
                        currentPeriodEnd: '2027-01-30T00:00:00.000Z',
                      }),
                    };
                  }),
              };
            },
          };
        }
        if (name === 'tenants') {
          return {
            doc() {
              return {
                collection() {
                  return {
                    doc() {
                      return {
                        get: () =>
                          withDelay(() => {
                            quotaReads += 1;
                            return {
                              exists: true,
                              data: () => ({ mcpCalls: { [month]: 12 } }),
                            };
                          }),
                      };
                    },
                  };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    };

    const coldStatus = await getTenantMcpQuotaStatus('tenant-parallel', {
      getDb: () => db,
      now: () => fixedNow,
    });
    assert.equal(coldStatus.planId, 'pro');
    assert.equal(coldStatus.used, 12);
    assert.equal(subReads, 1);
    assert.equal(quotaReads, 1);
    assert.ok(maxConcurrent >= 2, `expected parallel Firestore reads (maxConcurrent >= 2), got ${maxConcurrent}`);

    // Warm call hits plan cache (0 extra subscription reads) but still reads fresh quotaUsage
    const warmStatus = await getTenantMcpQuotaStatus('tenant-parallel', {
      getDb: () => db,
      now: () => fixedNow,
    });
    assert.equal(warmStatus.planId, 'pro');
    assert.equal(warmStatus.used, 12);
    assert.equal(subReads, 1, 'warm call must hit plan cache without re-reading subscriptions');
    assert.equal(quotaReads, 2, 'warm call must still read fresh quotaUsage');
    clearTenantMcpPlanCache();
  });

  test('resolveTenantMcpPlan caches with TTL expiration, bounded eviction, isSuperAdmin fast path, and does not cache errors', async () => {
    clearTenantMcpPlanCache();
    let nowMs = new Date('2026-12-30T12:00:00.000Z').getTime();
    let subReads = 0;
    let shouldThrow = false;
    const plans = new Map<string, string>([
      ['tenant-1', 'pro'],
      ['tenant-2', 'team'],
      ['tenant-3', 'enterprise'],
    ]);

    const db = {
      collection(name: string) {
        assert.equal(name, 'subscriptions');
        return {
          doc(tenantId: string) {
            return {
              async get() {
                subReads += 1;
                if (shouldThrow) {
                  throw new Error('transient firestore error');
                }
                const planId = plans.get(tenantId);
                if (!planId) return { exists: false, data: () => undefined };
                return {
                  exists: true,
                  data: () => ({
                    tenantId,
                    planId,
                    status: 'active',
                    currentPeriodEnd: '2027-06-01T00:00:00.000Z',
                  }),
                };
              },
            };
          },
        };
      },
    };

    const deps = {
      getDb: () => db,
      now: () => new Date(nowMs),
      planCacheTtlMs: 30_000,
      planCacheMaxEntries: 2,
    };

    // Super admin fast path skips Firestore completely
    const superPlan = await resolveTenantMcpPlan('tenant-1', deps, { isSuperAdmin: true });
    assert.equal(superPlan.id, 'enterprise');
    assert.equal(subReads, 0);

    // Transient Firestore error falls back to free and is NOT cached
    shouldThrow = true;
    const errPlan = await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(errPlan.id, 'free');
    assert.equal(subReads, 1);

    shouldThrow = false;
    const recoveredPlan = await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(recoveredPlan.id, 'pro');
    assert.equal(subReads, 2);

    // Warm hit within TTL
    nowMs += 29_999;
    const cachedPlan = await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(cachedPlan.id, 'pro');
    assert.equal(subReads, 2);

    // Expired at TTL boundary (nowMs >= expiresAtMs) forces fresh read
    nowMs += 1;
    plans.set('tenant-1', 'team');
    const refreshedPlan = await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(refreshedPlan.id, 'team');
    assert.equal(subReads, 3);

    // Bounded eviction: maxEntries=2, inserting tenant-2 and tenant-3 evicts tenant-1
    await resolveTenantMcpPlan('tenant-2', deps);
    await resolveTenantMcpPlan('tenant-3', deps);
    assert.equal(subReads, 5);
    await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(subReads, 6, 'oldest tenant entry must be evicted when plan cache exceeds maxEntries');

    // Explicit invalidation evicts entry immediately
    invalidateTenantMcpPlanCache('tenant-1');
    await resolveTenantMcpPlan('tenant-1', deps);
    assert.equal(subReads, 7);
    clearTenantMcpPlanCache();
  });

  test('verifyTenantApiKey caches active keys with TTL + bounded eviction, never caches invalid/unavailable, and throttles fire-and-forget lastUsedAt writes', async () => {
    clearApiKeyAuthCaches();
    let nowMs = new Date('2026-12-30T10:00:00.000Z').getTime();
    let hashReads = 0;
    let lastUsedWrites = 0;
    let lastUsedDelayMs = 0;
    let rejectLastUsedWrite = false;

    const key1 = `cw_live_${'1'.repeat(40)}`;
    const key2 = `cw_live_${'2'.repeat(40)}`;
    const key3 = `cw_live_${'3'.repeat(40)}`;
    const missingKey = `cw_live_${'9'.repeat(40)}`;

    const hashMap = new Map<string, Record<string, unknown>>([
      [
        hashApiKey(key1),
        { keyId: 'k1', tenantId: 't1', keyPrefix: 'cw_live_1111', name: 'Key 1', status: 'active', revokedAt: null },
      ],
      [
        hashApiKey(key2),
        { keyId: 'k2', tenantId: 't1', keyPrefix: 'cw_live_2222', name: 'Key 2', status: 'active', revokedAt: null },
      ],
      [
        hashApiKey(key3),
        { keyId: 'k3', tenantId: 't1', keyPrefix: 'cw_live_3333', name: 'Key 3', status: 'active', revokedAt: null },
      ],
    ]);

    const db = {
      collection(name: string) {
        if (name === 'api_key_hashes') {
          return {
            doc(digest: string) {
              return {
                async get() {
                  hashReads += 1;
                  const data = hashMap.get(digest);
                  return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
                },
              };
            },
          };
        }
        if (name === 'tenants') {
          return {
            doc() {
              return {
                collection(sub: string) {
                  assert.equal(sub, 'api_keys');
                  return {
                    doc() {
                      return {
                        async set() {
                          lastUsedWrites += 1;
                          if (lastUsedDelayMs > 0) {
                            await new Promise((resolve) => setTimeout(resolve, lastUsedDelayMs));
                          }
                          if (rejectLastUsedWrite) {
                            throw new Error('simulated telemetry write failure');
                          }
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    };

    const deps = {
      getDb: () => db,
      now: () => new Date(nowMs),
      cacheTtlMs: 30_000,
      cacheMaxEntries: 2,
      lastUsedAtThrottleMs: 60_000,
    };

    // 1. Fire-and-forget: slow + failing lastUsedAt write must not block or fail verification
    lastUsedDelayMs = 40;
    rejectLastUsedWrite = true;
    const t0 = performance.now();
    const first = await verifyTenantApiKey(key1, deps);
    const elapsedMs = performance.now() - t0;
    assert.equal(first.valid, true);
    assert.equal(hashReads, 1);
    assert.equal(lastUsedWrites, 1);
    assert.ok(elapsedMs < 30, `expected non-blocking fire-and-forget lastUsedAt write, took ${elapsedMs.toFixed(1)}ms`);

    // 2. Burst of 5 concurrent calls on the same key hits cache (0 extra hash reads) and throttles lastUsedAt (0 extra writes)
    lastUsedDelayMs = 0;
    rejectLastUsedWrite = false;
    const burst = await Promise.all(Array.from({ length: 5 }, () => verifyTenantApiKey(key1, deps)));
    assert.ok(burst.every((r) => r.valid));
    assert.equal(hashReads, 1, 'warm burst must hit key-hash cache with 0 Firestore reads');
    assert.equal(lastUsedWrites, 1, 'burst within throttle window must emit at most 1 lastUsedAt write');

    // 3. Fail closed when DB is unavailable even if key is warm in cache
    const unavailable = await verifyTenantApiKey(key1, { ...deps, getDb: () => null });
    assert.deepEqual(unavailable, { valid: false, reason: 'unavailable' });

    // 4. Missing keys are never cached
    assert.deepEqual(await verifyTenantApiKey(missingKey, deps), { valid: false, reason: 'not_found' });
    assert.deepEqual(await verifyTenantApiKey(missingKey, deps), { valid: false, reason: 'not_found' });
    assert.equal(hashReads, 3, 'missing key lookups must not be cached');

    // 5. TTL expiration forces fresh read; lastUsedAt still throttled at +30s (< 60s), then writes at +60s
    nowMs += 30_000;
    const afterTtl = await verifyTenantApiKey(key1, deps);
    assert.equal(afterTtl.valid, true);
    assert.equal(hashReads, 4, 'expired key-hash entry must re-read Firestore');
    assert.equal(lastUsedWrites, 1, 'lastUsedAt must remain throttled before 60s interval elapses');

    nowMs += 30_000; // total +60s since initial write
    const afterThrottle = await verifyTenantApiKey(key1, deps);
    assert.equal(afterThrottle.valid, true);
    assert.equal(hashReads, 5);
    assert.equal(lastUsedWrites, 2, 'lastUsedAt must write again once throttle interval elapses');

    // 6. Bounded eviction: maxEntries=2, inserting key2 and key3 evicts key1
    await verifyTenantApiKey(key2, deps);
    await verifyTenantApiKey(key3, deps);
    assert.equal(hashReads, 7);
    await verifyTenantApiKey(key1, deps);
    assert.equal(hashReads, 8, 'oldest key must be evicted when cache exceeds cacheMaxEntries');

    // 7. Explicit hash invalidation evicts immediately
    invalidateApiKeyCacheByHash(hashApiKey(key1));
    await verifyTenantApiKey(key1, deps);
    assert.equal(hashReads, 9);
    clearApiKeyAuthCaches();
  });
});
