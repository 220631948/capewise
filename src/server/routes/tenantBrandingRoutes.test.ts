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
  createUploadTenantBrandingLogoHandler,
} from './tenantBrandingRoutes.ts';
import {
  buildManagedBrandingLogoPath,
  isManagedBrandingLogoPathForTenant,
  type BrandingLogoBlobStore,
} from '../../services/branding/brandingLogoStore.ts';
import { MAX_BRANDING_LOGO_BYTES } from '../../services/branding/pdfBrandingAdapter.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_1X1_PNG_BYTES = new Uint8Array(Buffer.from(VALID_1X1_PNG_BASE64, 'base64'));
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_1X1_PNG_BASE64}`;

function createInMemoryLogoStore(): BrandingLogoBlobStore & { blobs: Map<string, Uint8Array> } {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    async uploadLogo(tenantId: string, pngBytes: Uint8Array): Promise<string> {
      const path = buildManagedBrandingLogoPath(tenantId);
      blobs.set(path, new Uint8Array(pngBytes));
      return path;
    },
    async downloadLogo(assetPath: string, expectedTenantId?: string): Promise<Uint8Array | null> {
      if (expectedTenantId && !isManagedBrandingLogoPathForTenant(assetPath, expectedTenantId)) {
        return null;
      }
      return blobs.get(assetPath) ?? null;
    },
  };
}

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
  logoStore?: BrandingLogoBlobStore | null;
  identity?: { uid?: string; tenantId?: string | null; role?: string; isSuperAdmin?: boolean } | null;
}) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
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
  const deps = {
    getDb: () => options.db,
    sanitizeAgentText,
    getLogoStore: () => options.logoStore ?? null,
  };
  app.get('/api/tenants/branding', createGetTenantBrandingHandler(deps));
  app.put('/api/tenants/branding', createSaveTenantBrandingHandler(deps));
  app.post('/api/tenants/branding/logo', createUploadTenantBrandingLogoHandler(deps));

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

    const managedLogoPath = 'branding-logos/tenant-ent/logo-001.png';
    const saveRes = await fetch(`${baseUrl}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        primaryColorHex: '#059669',
        logoUrl: managedLogoPath,
        whiteLabeling: true,
        customDisclaimer: 'Confidential valuation dossier for client use only.',
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedJson: any = await saveRes.json();
    assert.equal(savedJson.success, true);
    assert.equal(savedJson.enterpriseEligible, true);
    assert.equal(savedJson.branding.agencyName, 'Pam Golding Properties');
    assert.equal(savedJson.branding.logoUrl, managedLogoPath);
    assert.equal(savedJson.branding.logoAssetPath, managedLogoPath);
    assert.equal(savedJson.branding.whiteLabeling, true);

    // Reload via GET
    const getRes = await fetch(`${baseUrl}/api/tenants/branding`);
    assert.equal(getRes.status, 200);
    const loaded: any = await getRes.json();
    assert.equal(loaded.isDefault, false);
    assert.equal(loaded.branding.agencyName, 'Pam Golding Properties');
    assert.equal(loaded.branding.primaryColorHex, '#059669');
    assert.equal(loaded.branding.logoUrl, managedLogoPath);

    // Verify parent /tenants/{tenantId} doc sync
    const syncedTenant = db._state.tenants.get('tenant-ent');
    assert.equal(syncedTenant.logoUrl, managedLogoPath);
    assert.equal(syncedTenant.logoAssetPath, managedLogoPath);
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

    // External HTTP/HTTPS URLs, internal IPs, and cross-tenant paths must return 400
    for (const rejectedUrl of [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:8080/logo.png',
      'https://evil.example.com/logo.png',
      'branding-logos/other-tenant/logo-1.png',
    ]) {
      const res = await fetch(`${baseUrl}/api/tenants/branding`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agencyName: 'Agency',
          logoUrl: rejectedUrl,
        }),
      });
      assert.equal(res.status, 400, `Expected 400 for ${rejectedUrl}`);
      assert.equal(((await res.json()) as { code?: string }).code, 'INVALID_LOGO_URL');
    }
  });

  it('POST /api/tenants/branding/logo stores validated PNG in managed storage and rejects non-PNG or oversized payloads with 400', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent': { name: 'Atlantic Realty', tier: 'enterprise' } },
      subscriptions: { 'tenant-ent': { tenantId: 'tenant-ent', planId: 'enterprise', status: 'active' } },
    });
    const logoStore = createInMemoryLogoStore();
    const baseUrl = await startBrandingApp({ db, logoStore });

    // 1. Valid PNG multipart upload
    const form = new FormData();
    form.append('file', new Blob([VALID_1X1_PNG_BYTES], { type: 'image/png' }), 'logo.png');
    const uploadRes = await fetch(`${baseUrl}/api/tenants/branding/logo`, {
      method: 'POST',
      body: form,
    });
    assert.equal(uploadRes.status, 200);
    const uploaded = (await uploadRes.json()) as { success?: boolean; logoAssetPath?: string };
    assert.equal(uploaded.success, true);
    assert.ok(
      typeof uploaded.logoAssetPath === 'string' &&
        uploaded.logoAssetPath.startsWith('branding-logos/tenant-ent/') &&
        uploaded.logoAssetPath.endsWith('.png'),
      `Expected tenant-scoped managed path, got ${uploaded.logoAssetPath}`
    );
    assert.equal(logoStore.blobs.size, 1);
    assert.equal(db._state.tenants.get('tenant-ent').logoAssetPath, uploaded.logoAssetPath);

    // 2. Valid PNG via JSON data URL
    const jsonUploadRes = await fetch(`${baseUrl}/api/tenants/branding/logo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ logoDataUrl: VALID_PNG_DATA_URL }),
    });
    assert.equal(jsonUploadRes.status, 200);
    assert.equal(logoStore.blobs.size, 2);

    // 3. Non-PNG file (SVG/HTML masquerading as .png) must return 400 without writing to storage
    const badForm = new FormData();
    badForm.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/png' }), 'fake.png');
    const nonPngRes = await fetch(`${baseUrl}/api/tenants/branding/logo`, {
      method: 'POST',
      body: badForm,
    });
    assert.equal(nonPngRes.status, 400);
    assert.equal(((await nonPngRes.json()) as { code?: string }).code, 'INVALID_LOGO_FORMAT');
    assert.equal(logoStore.blobs.size, 2);

    // 4. Oversized payload (> MAX_BRANDING_LOGO_BYTES) must return 400 without writing to storage
    const oversizedBytes = new Uint8Array(MAX_BRANDING_LOGO_BYTES + 128);
    oversizedBytes.set(VALID_1X1_PNG_BYTES, 0);
    const bigForm = new FormData();
    bigForm.append('file', new Blob([oversizedBytes], { type: 'image/png' }), 'huge.png');
    const bigRes = await fetch(`${baseUrl}/api/tenants/branding/logo`, {
      method: 'POST',
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);
    assert.equal(((await bigRes.json()) as { code?: string }).code, 'LOGO_TOO_LARGE');
    assert.equal(logoStore.blobs.size, 2);
  });
});
