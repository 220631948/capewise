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
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

function createInMemoryFirestore(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  branding?: Record<string, Record<string, unknown>>;
}) {
  const tenants = new Map<string, Record<string, unknown>>(Object.entries(seed?.tenants ?? {}));
  const subscriptions = new Map<string, Record<string, unknown>>(Object.entries(seed?.subscriptions ?? {}));
  const branding = new Map<string, Record<string, unknown>>(Object.entries(seed?.branding ?? {}));

  const db: any = {
    collection(name: string) {
      if (name === 'subscriptions') {
        return {
          doc(id: string) {
            return {
              async get() {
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

    const rejectedLogoUrls = [
      'javascript:alert(1)',
      'http://cdn.example.com/logo.png',
      'http://127.0.0.1:8080/redirect-logo',
      'https://127.0.0.1/logo.png',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/logo.png',
      'https://[::ffff:127.0.0.1]/logo.png',
      'https://user:pass@cdn.example.com/logo.png',
      'https://cdn.example.com:8443/logo.png',
      'https://app.localhost/logo.png',
      'https://metadata.google.internal/logo.png',
    ];
    for (const logoUrl of rejectedLogoUrls) {
      const badLogoRes = await fetch(`${baseUrl}/api/tenants/branding`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agencyName: 'Agency',
          logoUrl,
        }),
      });
      assert.equal(badLogoRes.status, 400, `Expected 400 for logoUrl=${logoUrl}`);
      assert.equal(((await badLogoRes.json()) as any).code, 'INVALID_LOGO_URL');
    }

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
});
