/**
 * ============================================================
 * FILE: src/server/routes/tenantBrandingRoutes.test.ts
 * PURPOSE:
 *   Integration tests for GET and PUT /api/tenants/branding verifying
 *   TenantBrandingStore persistence, Enterprise tier enforcement for
 *   white-label branding removal, input validation, and parent tenant sync.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import {
  createGetTenantBrandingHandler,
  createSaveTenantBrandingHandler,
} from './tenantBrandingRoutes.ts';
import {
  invalidateServerTenantBrandingCache,
  resolveServerTenantBranding,
} from '../../services/branding/enterpriseEligibility.ts';
import {
  invalidateLogoPngCache,
  tryFetchLogoPngBytes,
} from '../../services/branding/pdfBrandingAdapter.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const VALID_1X1_PNG_BYTES = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  )
);

function createInMemoryFirestore(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  branding?: Record<string, Record<string, unknown>>;
  readDelayMs?: number;
  failNextReads?: number;
}) {
  const tenants = new Map<string, Record<string, unknown>>(Object.entries(seed?.tenants ?? {}));
  const subscriptions = new Map<string, Record<string, unknown>>(Object.entries(seed?.subscriptions ?? {}));
  const branding = new Map<string, Record<string, unknown>>(Object.entries(seed?.branding ?? {}));
  const metrics = {
    reads: 0,
    subscriptionReads: 0,
    tenantReads: 0,
    brandingReads: 0,
  };
  let remainingFailures = seed?.failNextReads ?? 0;

  const maybeDelayAndFail = async () => {
    if (seed?.readDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, seed.readDelayMs));
    }
    if (remainingFailures > 0) {
      remainingFailures -= 1;
      throw new Error('Simulated transient Firestore read failure');
    }
  };

  const db: any = {
    collection(name: string) {
      if (name === 'subscriptions') {
        return {
          doc(id: string) {
            return {
              async get() {
                metrics.reads += 1;
                metrics.subscriptionReads += 1;
                await maybeDelayAndFail();
                const data = subscriptions.get(id);
                return { exists: Boolean(data), data: () => data };
              },
            };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                metrics.reads += 1;
                metrics.tenantReads += 1;
                await maybeDelayAndFail();
                const data = tenants.get(tenantId);
                return { exists: Boolean(data), data: () => data };
              },
              async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                const prev = opts?.merge ? tenants.get(tenantId) ?? {} : {};
                tenants.set(tenantId, { ...prev, ...patch });
              },
              collection(sub: string) {
                if (sub === 'settings') {
                  return {
                    doc(settingId: string) {
                      const key = `${tenantId}:${settingId}`;
                      return {
                        async get() {
                          metrics.reads += 1;
                          metrics.brandingReads += 1;
                          await maybeDelayAndFail();
                          const data = branding.get(key);
                          return { exists: Boolean(data), data: () => data };
                        },
                        async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                          const prev = opts?.merge ? branding.get(key) ?? {} : {};
                          branding.set(key, { ...prev, ...patch });
                        },
                      };
                    },
                  };
                }
                throw new Error(`Unexpected subcollection: ${sub}`);
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    _state: { tenants, subscriptions, branding },
    _metrics: metrics,
  };
  return db;
}

const openServers: Server[] = [];

async function startBrandingApp(options: {
  db: any;
  identity?: { uid?: string; tenantId?: string | null; role?: string; isSuperAdmin?: boolean } | null;
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options.identity !== null) {
      (req as any).auth = {
        identity: options.identity ?? {
          uid: 'admin-1',
          tenantId: 'tenant-ent',
          role: 'tenant_admin',
          isSuperAdmin: false,
        },
      };
    }
    next();
  });
  const deps = { getDb: () => options.db, sanitizeAgentText };
  app.get('/api/tenants/branding', createGetTenantBrandingHandler(deps));
  app.put('/api/tenants/branding', createSaveTenantBrandingHandler(deps));

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  openServers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No ephemeral port');
  return `http://127.0.0.1:${address.port}`;
}

after(() => {
  for (const s of openServers) {
    s.close();
  }
});

describe('Tenant Branding API Routes (/api/tenants/branding)', () => {
  it('GET returns default branding and enterpriseEligible=false for non-Enterprise tenant', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-std': { name: 'Standard Realty', tier: 'standard' } },
      subscriptions: { 'tenant-std': { tenantId: 'tenant-std', planId: 'team', status: 'active' } },
    });
    const baseUrl = await startBrandingApp({
      db,
      identity: { uid: 'user-1', tenantId: 'tenant-std', role: 'tenant_admin', isSuperAdmin: false },
    });

    const res = await fetch(`${baseUrl}/api/tenants/branding`);
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.isDefault, true);
    assert.equal(json.enterpriseEligible, false);
    assert.equal(json.branding.agencyName, 'CapeWise Urban Intelligence');
  });

  it('PUT rejects whiteLabeling=true for non-Enterprise tenants with 403 ENTERPRISE_REQUIRED', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-std': { name: 'Standard Realty', tier: 'standard' } },
      subscriptions: { 'tenant-std': { tenantId: 'tenant-std', planId: 'pro', status: 'active' } },
    });
    const baseUrl = await startBrandingApp({
      db,
      identity: { uid: 'user-1', tenantId: 'tenant-std', role: 'tenant_admin', isSuperAdmin: false },
    });

    const res = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Standard Realty',
        themeAccent: 'teal',
        whiteLabeling: true,
      }),
    });
    assert.equal(res.status, 403);
    const json: any = await res.json();
    assert.equal(json.code, 'ENTERPRISE_REQUIRED');
  });

  it('PUT persists Enterprise branding to TenantBrandingStore and syncs parent tenant doc', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent': { name: 'Pam Golding Properties', tier: 'enterprise' } },
      subscriptions: { 'tenant-ent': { tenantId: 'tenant-ent', planId: 'enterprise', status: 'active' } },
    });
    const baseUrl = await startBrandingApp({
      db,
      identity: { uid: 'admin-1', tenantId: 'tenant-ent', role: 'tenant_admin', isSuperAdmin: false },
    });

    const saveRes = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        primaryColorHex: '#059669',
        logoUrl: 'https://firebasestorage.googleapis.com/v0/b/test/o/logo.png',
        whiteLabeling: true,
        customDisclaimer: 'Confidential valuation dossier for client use only.',
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedJson: any = await saveRes.json();
    assert.equal(savedJson.success, true);
    assert.equal(savedJson.enterpriseEligible, true);
    assert.equal(savedJson.branding.agencyName, 'Pam Golding Properties');
    assert.equal(savedJson.branding.logoUrl, 'https://firebasestorage.googleapis.com/v0/b/test/o/logo.png');
    assert.equal(savedJson.branding.whiteLabeling, true);

    // Reload via GET
    const getRes = await fetch(`${baseUrl}/api/tenants/branding`);
    assert.equal(getRes.status, 200);
    const loaded: any = await getRes.json();
    assert.equal(loaded.isDefault, false);
    assert.equal(loaded.branding.agencyName, 'Pam Golding Properties');
    assert.equal(loaded.branding.primaryColorHex, '#059669');
    assert.equal(loaded.branding.logoUrl, 'https://firebasestorage.googleapis.com/v0/b/test/o/logo.png');

    // Verify parent /tenants/{tenantId} doc sync
    const syncedTenant = db._state.tenants.get('tenant-ent');
    assert.equal(syncedTenant.logoUrl, 'https://firebasestorage.googleapis.com/v0/b/test/o/logo.png');
    assert.equal(syncedTenant.whiteLabeling, true);
    assert.equal(syncedTenant.customDisclaimer, 'Confidential valuation dossier for client use only.');
  });

  it('PUT rejects invalid logo URLs and invalid hex colors with 400', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent': { name: 'Agency', tier: 'enterprise' } },
    });
    const baseUrl = await startBrandingApp({ db });

    const badLogoRes = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Agency',
        logoUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(badLogoRes.status, 400);
    assert.equal(((await badLogoRes.json()) as any).code, 'INVALID_LOGO_URL');

    const badHexRes = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Agency',
        primaryColorHex: 'not-a-hex',
      }),
    });
    assert.equal(badHexRes.status, 400);
    assert.equal(((await badHexRes.json()) as any).code, 'INVALID_PRIMARY_COLOR');
  });

  it('coalesces 10 concurrent server branding resolutions + logo fetches into 1 resolution and 1 HTTP fetch', async () => {
    invalidateLogoPngCache();
    const logoUrl = 'https://cdn.example.com/burst-ent-logo.png';
    const db = createInMemoryFirestore({
      tenants: { 'tenant-burst': { name: 'Burst Agency', tier: 'enterprise' } },
      subscriptions: {
        'tenant-burst': { tenantId: 'tenant-burst', planId: 'enterprise', status: 'active' },
      },
      branding: {
        'tenant-burst:branding': {
          tenantId: 'tenant-burst',
          agencyName: 'Burst Agency',
          primaryColorHex: '#059669',
          whiteLabeling: true,
          logoUrl,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      },
      readDelayMs: 10,
    });

    let logoFetchCalls = 0;
    const fetchImpl = (async () => {
      logoFetchCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(VALID_1X1_PNG_BYTES, { status: 200 });
    }) as typeof fetch;

    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, async () => {
          const branding = await resolveServerTenantBranding(db, 'tenant-burst');
          const logoBytes = await tryFetchLogoPngBytes(branding.logoUrl, { fetchImpl });
          return { branding, logoBytes };
        })
      );

      // Baseline without cache: 20 Firestore reads + 10 logo fetches.
      // Post-fix with single-flight + TTL cache: 2 Firestore reads (1 resolution) + 1 logo fetch.
      assert.equal(db._metrics.subscriptionReads, 1);
      assert.equal(db._metrics.brandingReads, 1);
      assert.equal(db._metrics.reads, 2);
      assert.equal(logoFetchCalls, 1);

      for (const { branding, logoBytes } of results) {
        assert.equal(branding.isWhiteLabeled, true);
        assert.equal(branding.displayName, 'Burst Agency');
        assert.ok(logoBytes && logoBytes.byteLength === VALID_1X1_PNG_BYTES.byteLength);
      }

      // Subsequent call within TTL hits both caches with zero additional I/O
      const cachedBranding = await resolveServerTenantBranding(db, 'tenant-burst');
      const cachedLogo = await tryFetchLogoPngBytes(cachedBranding.logoUrl, { fetchImpl });
      assert.equal(db._metrics.reads, 2);
      assert.equal(logoFetchCalls, 1);
      assert.ok(cachedLogo);
    } finally {
      invalidateServerTenantBrandingCache('tenant-burst', db);
      invalidateLogoPngCache();
    }
  });

  it('enforces 60s TTL expiration, 256-entry LRU eviction, WeakMap db isolation, and non-caching of Firestore errors', async () => {
    const realDateNow = Date.now;
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;

    try {
      // 1. TTL expiration & WeakMap isolation across db instances
      const db1 = createInMemoryFirestore({
        subscriptions: {
          'tenant-ttl': { tenantId: 'tenant-ttl', planId: 'enterprise', status: 'active' },
        },
        branding: {
          'tenant-ttl:branding': {
            tenantId: 'tenant-ttl',
            agencyName: 'DB1 Agency',
            primaryColorHex: '#059669',
            whiteLabeling: true,
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        },
      });
      const db2 = createInMemoryFirestore({
        subscriptions: {
          'tenant-ttl': { tenantId: 'tenant-ttl', planId: 'enterprise', status: 'active' },
        },
        branding: {
          'tenant-ttl:branding': {
            tenantId: 'tenant-ttl',
            agencyName: 'DB2 Agency',
            primaryColorHex: '#0d9488',
            whiteLabeling: true,
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        },
      });

      const r1 = await resolveServerTenantBranding(db1, 'tenant-ttl');
      const r2 = await resolveServerTenantBranding(db2, 'tenant-ttl');
      assert.equal(r1.displayName, 'DB1 Agency');
      assert.equal(r2.displayName, 'DB2 Agency');
      assert.equal(db1._metrics.reads, 2);
      assert.equal(db2._metrics.reads, 2);

      // Advance 59s -> still cached
      fakeNow += 59_000;
      await resolveServerTenantBranding(db1, 'tenant-ttl');
      assert.equal(db1._metrics.reads, 2);

      // Advance past 60s -> expires and re-reads
      fakeNow += 1_001;
      await resolveServerTenantBranding(db1, 'tenant-ttl');
      assert.equal(db1._metrics.reads, 4);

      // 2. Transient Firestore errors must NOT be cached
      const flakyDb = createInMemoryFirestore({
        subscriptions: {
          'tenant-flaky': { tenantId: 'tenant-flaky', planId: 'enterprise', status: 'active' },
        },
        branding: {
          'tenant-flaky:branding': {
            tenantId: 'tenant-flaky',
            agencyName: 'Recovered Agency',
            primaryColorHex: '#059669',
            whiteLabeling: true,
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        },
        failNextReads: 2,
      });

      const duringOutage = await resolveServerTenantBranding(flakyDb, 'tenant-flaky');
      assert.equal(duringOutage.isWhiteLabeled, false);

      const afterRecovery = await resolveServerTenantBranding(flakyDb, 'tenant-flaky');
      assert.equal(afterRecovery.isWhiteLabeled, true);
      assert.equal(afterRecovery.displayName, 'Recovered Agency');

      // 3. 256-entry LRU eviction
      const tenants: Record<string, Record<string, unknown>> = {};
      const subscriptions: Record<string, Record<string, unknown>> = {};
      const branding: Record<string, Record<string, unknown>> = {};
      for (let i = 0; i < 257; i += 1) {
        const tid = `tenant-lru-${i}`;
        tenants[tid] = { name: `Agency ${i}`, tier: 'enterprise' };
        subscriptions[tid] = { tenantId: tid, planId: 'enterprise', status: 'active' };
        branding[`${tid}:branding`] = {
          tenantId: tid,
          agencyName: `Agency ${i}`,
          primaryColorHex: '#059669',
          whiteLabeling: true,
          updatedAt: '2026-12-27T00:00:00.000Z',
        };
      }
      const lruDb = createInMemoryFirestore({ tenants, subscriptions, branding });

      for (let i = 0; i < 256; i += 1) {
        await resolveServerTenantBranding(lruDb, `tenant-lru-${i}`);
      }
      const readsAfterFill = lruDb._metrics.reads;
      assert.equal(readsAfterFill, 256 * 2);

      // Touch tenant-lru-0 so tenant-lru-1 becomes LRU
      await resolveServerTenantBranding(lruDb, 'tenant-lru-0');
      assert.equal(lruDb._metrics.reads, readsAfterFill);

      // Insert 257th tenant -> evicts tenant-lru-1
      await resolveServerTenantBranding(lruDb, 'tenant-lru-256');
      assert.equal(lruDb._metrics.reads, readsAfterFill + 2);

      // tenant-lru-0 is still cached; tenant-lru-1 triggers a fresh read
      await resolveServerTenantBranding(lruDb, 'tenant-lru-0');
      assert.equal(lruDb._metrics.reads, readsAfterFill + 2);
      await resolveServerTenantBranding(lruDb, 'tenant-lru-1');
      assert.equal(lruDb._metrics.reads, readsAfterFill + 4);
    } finally {
      Date.now = realDateNow;
    }
  });

  it('PUT /api/tenants/branding immediately invalidates cached server branding and both previous and saved logo URLs', async () => {
    invalidateLogoPngCache();
    const oldLogoUrl = 'https://cdn.example.com/old-agency-logo.png';
    const newLogoUrl = 'https://cdn.example.com/new-agency-logo.png';
    const db = createInMemoryFirestore({
      tenants: { 'tenant-inv': { name: 'Old Agency', tier: 'enterprise' } },
      subscriptions: {
        'tenant-inv': { tenantId: 'tenant-inv', planId: 'enterprise', status: 'active' },
      },
      branding: {
        'tenant-inv:branding': {
          tenantId: 'tenant-inv',
          agencyName: 'Old Agency',
          primaryColorHex: '#059669',
          whiteLabeling: true,
          logoUrl: oldLogoUrl,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      },
    });

    const baseUrl = await startBrandingApp({
      db,
      identity: { uid: 'admin-1', tenantId: 'tenant-inv', role: 'tenant_admin', isSuperAdmin: false },
    });

    const fetchCounts = new Map<string, number>();
    const countingFetch = (async (input: string | URL | Request) => {
      const key = String(input);
      fetchCounts.set(key, (fetchCounts.get(key) ?? 0) + 1);
      return new Response(VALID_1X1_PNG_BYTES, { status: 200 });
    }) as typeof fetch;

    try {
      // Prime server branding cache and both old + new logo URLs in logo cache
      const before = await resolveServerTenantBranding(db, 'tenant-inv');
      assert.equal(before.displayName, 'Old Agency');
      assert.equal(before.logoUrl, oldLogoUrl);
      await tryFetchLogoPngBytes(oldLogoUrl, { fetchImpl: countingFetch });
      await tryFetchLogoPngBytes(newLogoUrl, { fetchImpl: countingFetch });
      assert.equal(fetchCounts.get(oldLogoUrl), 1);
      assert.equal(fetchCounts.get(newLogoUrl), 1);

      // Update branding via PUT /api/tenants/branding
      const putRes = await fetch(`${baseUrl}/api/tenants/branding`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agencyName: 'Updated Agency',
          primaryColorHex: '#0d9488',
          logoUrl: newLogoUrl,
          whiteLabeling: true,
        }),
      });
      assert.equal(putRes.status, 200);

      // Immediately reflects updated branding without waiting for 60s TTL
      const after = await resolveServerTenantBranding(db, 'tenant-inv');
      assert.equal(after.displayName, 'Updated Agency');
      assert.equal(after.primaryColorHex, '#0d9488');
      assert.equal(after.logoUrl, newLogoUrl);

      // Both previous cached logo URL and saved logo URL were evicted from the logo cache
      await tryFetchLogoPngBytes(oldLogoUrl, { fetchImpl: countingFetch });
      await tryFetchLogoPngBytes(newLogoUrl, { fetchImpl: countingFetch });
      assert.equal(fetchCounts.get(oldLogoUrl), 2, 'Previous logo URL must be evicted after PUT save');
      assert.equal(fetchCounts.get(newLogoUrl), 2, 'Saved logo URL must be evicted after PUT save');
    } finally {
      invalidateServerTenantBrandingCache('tenant-inv', db);
      invalidateLogoPngCache();
    }
  });
});
