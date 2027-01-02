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
import { hashApiKey, verifyTenantApiKey } from './apiKeyAuth.ts';
import { extractMcpCallerPrincipal, isMcpSessionOwner } from './mcpSessionOwnership.ts';
import { createRequireAuth, type RequesterIdentity } from './authGuard.ts';
import {
  buildMcpQuotaExceededRpcError,
  checkAndIncrementTenantMcpQuota,
  createGetMcpUsageHandler,
  getTenantMcpQuotaStatus,
  getUtcMonthKey,
  isMcpToolCallPayload,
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
    // Local stdio / env-only fallback fails closed to 'core' unless CAPEWISE_MCP_TIER=all
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'core' }), 'core');
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'all' }), 'all');
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: '' }), 'core');
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'invalid' }), 'core');
    assert.equal(getActiveMcpTier({}), 'core');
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
