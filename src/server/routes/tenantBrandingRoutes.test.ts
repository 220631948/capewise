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
import { getConfiguredBrandingStorageBucket } from '../../services/branding/pdfBrandingAdapter.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const VALID_1X1_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const ALLOWED_STORAGE_LOGO_URL = `https://firebasestorage.googleapis.com/v0/b/${getConfiguredBrandingStorageBucket()}/o/tenants%2Ftenant-ent%2Fbranding%2Flogo.png?alt=media`;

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
        logoUrl: ALLOWED_STORAGE_LOGO_URL,
        whiteLabeling: true,
        customDisclaimer: 'Confidential valuation dossier for client use only.',
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedJson: any = await saveRes.json();
    assert.equal(savedJson.success, true);
    assert.equal(savedJson.enterpriseEligible, true);
    assert.equal(savedJson.branding.agencyName, 'Pam Golding Properties');
    assert.equal(savedJson.branding.logoUrl, ALLOWED_STORAGE_LOGO_URL);
    assert.equal(savedJson.branding.whiteLabeling, true);

    // Reload via GET
    const getRes = await fetch(`${baseUrl}/api/tenants/branding`);
    assert.equal(getRes.status, 200);
    const loaded: any = await getRes.json();
    assert.equal(loaded.isDefault, false);
    assert.equal(loaded.branding.agencyName, 'Pam Golding Properties');
    assert.equal(loaded.branding.primaryColorHex, '#059669');
    assert.equal(loaded.branding.logoUrl, ALLOWED_STORAGE_LOGO_URL);

    // Verify parent /tenants/{tenantId} doc sync
    const syncedTenant = db._state.tenants.get('tenant-ent');
    assert.equal(syncedTenant.logoUrl, ALLOWED_STORAGE_LOGO_URL);
    assert.equal(syncedTenant.whiteLabeling, true);
    assert.equal(syncedTenant.customDisclaimer, 'Confidential valuation dossier for client use only.');
  });

  it('PUT accepts valid inline PNG data URLs up to 200KB', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent': { name: 'Data URL Agency', tier: 'enterprise' } },
      subscriptions: { 'tenant-ent': { tenantId: 'tenant-ent', planId: 'enterprise', status: 'active' } },
    });
    const baseUrl = await startBrandingApp({ db });

    const saveRes = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Data URL Agency',
        logoUrl: VALID_1X1_PNG_DATA_URL,
        whiteLabeling: true,
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedJson = (await saveRes.json()) as { branding?: { logoUrl?: string } };
    assert.equal(savedJson.branding?.logoUrl, VALID_1X1_PNG_DATA_URL);
  });

  it('PUT rejects invalid logo URLs (http, IP literals, non-allowlisted hosts, wrong bucket) and invalid hex colors with 400', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent': { name: 'Agency', tier: 'enterprise' } },
    });
    const baseUrl = await startBrandingApp({ db });

    const invalidLogos = [
      'javascript:alert(1)',
      'http://127.0.0.1:8080/redirect-logo',
      'https://169.254.169.254/latest/meta-data/',
      'https://evil.example.com/logo.png',
      'https://firebasestorage.googleapis.com/v0/b/other-bucket/o/logo.png',
      'https://evil.firebasestorage.googleapis.com/v0/b/capewise-fd-dev.firebasestorage.app/o/logo.png',
      `data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`,
    ];

    for (const logoUrl of invalidLogos) {
      const badLogoRes = await fetch(`${baseUrl}/api/tenants/branding`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agencyName: 'Agency',
          logoUrl,
        }),
      });
      assert.equal(badLogoRes.status, 400, `Expected 400 for logoUrl=${logoUrl}`);
      const payload = (await badLogoRes.json()) as { code?: string; error?: string };
      assert.equal(payload.code, 'INVALID_LOGO_URL');
      assert.ok(
        payload.error?.toLowerCase().includes('png') && payload.error?.toLowerCase().includes('storage'),
        `Expected actionable guidance in error message, got: ${payload.error}`
      );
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

  it('blocks loopback SSRF logo URLs on PUT /api/tenants/branding and prevents outbound fetches during POST /api/solar/reports/dossier', async () => {
    const http = await import('node:http');
    const { createSolarDossierHandler } = await import('../../services/solar/solarReportHandlers.ts');

    const receivedRequests: string[] = [];
    const canaryServer = http.createServer((req, res) => {
      receivedRequests.push(`${req.method} ${req.url}`);
      if (req.url === '/redirect-logo') {
        res.statusCode = 302;
        res.setHeader('Location', '/internal-canary-target');
        res.end();
        return;
      }
      res.statusCode = 200;
      res.end('canary');
    });
    await new Promise<void>((resolve) => canaryServer.listen(0, '127.0.0.1', () => resolve()));
    openServers.push(canaryServer);
    const canaryAddress = canaryServer.address();
    if (!canaryAddress || typeof canaryAddress === 'string') {
      throw new Error('Canary listener missing ephemeral port');
    }
    const loopbackLogoUrl = `http://127.0.0.1:${canaryAddress.port}/redirect-logo`;

    const db = createInMemoryFirestore({
      tenants: { 'tenant-ssrf': { name: 'Test Enterprise Agency', tier: 'enterprise' } },
      subscriptions: { 'tenant-ssrf': { tenantId: 'tenant-ssrf', planId: 'enterprise', status: 'active' } },
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as express.Request & { auth?: unknown }).auth = {
        decodedToken: { uid: 'admin-ssrf' },
        identity: {
          uid: 'admin-ssrf',
          tenantId: 'tenant-ssrf',
          role: 'tenant_admin',
          isSuperAdmin: false,
        },
      };
      next();
    });
    app.put('/api/tenants/branding', createSaveTenantBrandingHandler({ getDb: () => db, sanitizeAgentText }));
    app.post(
      '/api/solar/reports/dossier',
      createSolarDossierHandler({
        getSealStoreDb: () => db,
        errorHandler: (res, err) => res.status(500).json({ error: String(err) }),
      })
    );
    const apiServer = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    openServers.push(apiServer);
    const apiAddress = apiServer.address();
    if (!apiAddress || typeof apiAddress === 'string') {
      throw new Error('API server missing ephemeral port');
    }
    const apiBaseUrl = `http://127.0.0.1:${apiAddress.port}`;

    // 1. PUT /api/tenants/branding must reject the loopback redirect URL with HTTP 400
    const putRes = await fetch(`${apiBaseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Test Enterprise Agency',
        whiteLabeling: true,
        logoUrl: loopbackLogoUrl,
      }),
    });
    assert.equal(putRes.status, 400);
    assert.equal(((await putRes.json()) as { code?: string }).code, 'INVALID_LOGO_URL');

    // 2. Even if a legacy Firestore document directly contains the loopback URL,
    //    POST /api/solar/reports/dossier must generate the PDF with zero requests to the loopback listener
    db._state.branding.set('tenant-ssrf:branding', {
      tenantId: 'tenant-ssrf',
      agencyName: 'Test Enterprise Agency',
      primaryColorHex: '#0284c7',
      whiteLabeling: true,
      logoUrl: loopbackLogoUrl,
      updatedAt: new Date().toISOString(),
    });

    const dossierRes = await fetch(`${apiBaseUrl}/api/solar/reports/dossier`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tier: 'PLAIN',
        siteId: 'test-site-1',
        pv: { systemCapacityKwp: 5 },
      }),
    });
    assert.equal(dossierRes.status, 200);
    const dossierJson = (await dossierRes.json()) as { status?: string; pdfBase64?: string };
    assert.equal(dossierJson.status, 'ok');
    assert.ok(dossierJson.pdfBase64 && dossierJson.pdfBase64.length > 100);
    assert.equal(
      receivedRequests.length,
      0,
      `Expected zero requests to loopback listener, got: ${JSON.stringify(receivedRequests)}`
    );
  });
});
