import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TenantBrandingStore,
  DEFAULT_BRANDING_CONFIG,
} from '../src/services/branding/TenantBrandingStore.ts';
import type { TenantBrandingConfig } from '../src/services/branding/types.ts';

describe('Tenant White-Label Branding Store (PBI-017)', () => {
  it('converts hex codes to RGB 0-1 ratio accurately for pdf-lib', () => {
    const cyan = TenantBrandingStore.hexToRgbRatio('#0284c7');
    assert.ok(Math.abs(cyan.r - 2 / 255) < 0.01);
    assert.ok(Math.abs(cyan.g - 132 / 255) < 0.01);
    assert.ok(Math.abs(cyan.b - 199 / 255) < 0.01);

    const gold = TenantBrandingStore.hexToRgbRatio('#d97706');
    assert.ok(gold.r > 0.8);
    assert.ok(gold.g > 0.4);
    assert.ok(gold.b < 0.1);
  });

  it('provides default CapeWise branding when tenant branding is unconfigured', async () => {
    const mockDb: any = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            doc: () => ({
              get: async () => ({ exists: false, data: () => null }),
            }),
          }),
        }),
      }),
    };

    const store = new TenantBrandingStore({ db: mockDb });
    const branding = await store.getBranding('tenant_rawson_123');

    assert.equal(branding.config.agencyName, DEFAULT_BRANDING_CONFIG.agencyName);
    assert.equal(branding.config.primaryColorHex, '#0284c7');
    assert.equal(branding.config.tenantId, 'tenant_rawson_123');
    assert.equal(branding.isDefault, true);
  });

  it('persists and loads custom tenant branding', async () => {
    let savedData: any = null;

    const mockDb: any = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            doc: () => ({
              get: async () => ({ exists: true, data: () => savedData }),
              set: async (d: any) => {
                savedData = d;
              },
            }),
          }),
        }),
      }),
    };

    const store = new TenantBrandingStore({ db: mockDb });
    const customConfig: TenantBrandingConfig = {
      tenantId: 'tenant_pam_golding',
      agencyName: 'Pam Golding Properties',
      primaryColorHex: '#1e3a8a',
      customDisclaimer:
        'Confidential client memorandum. All rights reserved by Pam Golding Properties.',
      updatedAt: new Date().toISOString(),
    };

    await store.saveBranding(customConfig);
    assert.equal(savedData.agencyName, 'Pam Golding Properties');

    const loaded = await store.getBranding('tenant_pam_golding');
    assert.equal(loaded.config.agencyName, 'Pam Golding Properties');
    assert.equal(loaded.config.primaryColorHex, '#1e3a8a');
    assert.equal(loaded.isDefault, false);
  });
});
