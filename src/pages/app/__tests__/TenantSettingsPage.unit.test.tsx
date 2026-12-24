/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantSettingsPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantSettingsPage verifying removal of the fabricated
 *   240MB/1GB GeoJSON Buffer meter, conditional rendering of optional
 *   tenant.tier, and Upgrade Workspace navigation to the Billing & Plans tab.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { Tenant } from '@/lib/tenancy';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement('div', { 'data-testid': 'location-probe' }, `${loc.pathname}${loc.search}`);
}

const mockProfileValue: ProfileContextValue = {
  profile: {
    uid: 'user-1',
    fullName: 'Tenant Admin',
    role: 'tenant_admin',
    tenantId: 'tenant-1',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'streets',
    theme: 'light',
  },
  loading: false,
  error: null,
  updateProfile: async () => {},
  isAdmin: true,
  isSuperAdmin: false,
  isTenantAdmin: true,
  browseMode: 'admin',
  toggleBrowseMode: () => {},
  setBrowseMode: () => {},
};

interface DomOptions {
  initialPath?: string;
  saveTenant?: (tenantId: string, data: Partial<Tenant>) => Promise<void>;
  uploadLogo?: (tenantId: string, file: File) => Promise<{ logoUrl: string; logoPath: string }>;
  getIdToken?: () => Promise<string | null>;
}

async function withTenantSettingsDom(
  tenant: Tenant,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  options: DomOptions = {}
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialPath ?? '/app/settings'}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevFileReader = (globalThis as Record<string, unknown>).FileReader;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevHTMLFormElement = (globalThis as Record<string, unknown>).HTMLFormElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevNodeFilter = (globalThis as Record<string, unknown>).NodeFilter;
  const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
  const prevKeyboardEvent = (globalThis as Record<string, unknown>).KeyboardEvent;
  const prevHTMLInputElement = (globalThis as Record<string, unknown>).HTMLInputElement;
  const prevHTMLButtonElement = (globalThis as Record<string, unknown>).HTMLButtonElement;
  const prevScrollTo = dom.window.scrollTo;

  dom.window.scrollTo = () => {};
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).FileReader = dom.window.FileReader;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLFormElement = dom.window.HTMLFormElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { TenantSettingsPage } = await import('@/pages/app/TenantSettingsPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, hasPermission: () => true } as any },
          React.createElement(
            ProfileContext.Provider,
            { value: mockProfileValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: [options.initialPath ?? '/app/settings'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/settings',
                  element: React.createElement(
                    React.Fragment,
                    null,
                    React.createElement(TenantSettingsPage, {
                      loadTenant: async () => tenant,
                      saveTenant: options.saveTenant,
                      uploadLogo: options.uploadLogo,
                      getIdToken: options.getIdToken,
                    }),
                    React.createElement(LocationProbe)
                  ),
                })
              )
            )
          )
        )
      );
    });
    // Flush async loadTenant / loadApiKeys microtasks
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.scrollTo = prevScrollTo;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    (globalThis as Record<string, unknown>).FileReader = prevFileReader;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).HTMLFormElement = prevHTMLFormElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    (globalThis as Record<string, unknown>).HTMLButtonElement = prevHTMLButtonElement;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('TenantSettingsPage', () => {
  it('omits hardcoded 240MB/1GB GeoJSON Buffer bar and omits tier when absent', async () => {
    const tenantWithoutTier: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    await withTenantSettingsDom(tenantWithoutTier, async ({ container }) => {
      const text = container.textContent ?? '';
      assert.ok(text.includes('Active Seats'), 'must render active seats');
      assert.ok(text.includes('4 / 50'), 'must render real tenant seat counts');
      assert.ok(!text.includes('240MB'), 'must not render hardcoded 240MB metric');
      assert.ok(!text.includes('GeoJSON Buffer'), 'must not render hardcoded GeoJSON Buffer bar');
      assert.ok(!text.includes('Workspace Tier'), 'must not synthesize tier when tenant.tier is absent');
    });
  });

  it('renders tenant.tier when present and opens the Billing & Plans tab on Upgrade Workspace click', async () => {
    const tenantWithTier: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
      tier: 'pilot',
    };

    await withTenantSettingsDom(tenantWithTier, async ({ dom, container }) => {
      const text = container.textContent ?? '';
      assert.ok(text.includes('Workspace Tier'), 'must render tier row when tenant.tier is present');
      assert.ok(text.toLowerCase().includes('pilot'), 'must display the tenant tier value');

      const upgradeButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upgrade Workspace')
      );
      assert.ok(upgradeButton, 'Upgrade Workspace button must render');

      await act(async () => {
        upgradeButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const probe = container.querySelector('[data-testid="location-probe"]');
      assert.strictEqual(
        probe?.textContent,
        '/app/settings?tab=billing',
        'Upgrade Workspace must open the Billing & Plans tab via ?tab=billing'
      );
    });
  });

  it('hydrates all 11 settings and logoUrl from Firestore and resets discarded edits to saved tenant values', async () => {
    const hydratedTenant: Tenant = {
      id: 'tenant-1',
      name: 'Table Mountain Advisory',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
      primaryDomain: 'tma.co.za',
      currency: 'USD',
      language: 'Afrikaans',
      timezone: 'UTC+0 (GMT)',
      mfaEnabled: false,
      passwordExpiration: '180',
      sessionTimeout: '120',
      auditLogEnabled: false,
      themeAccent: 'teal',
      whiteLabeling: true,
      defaultZoom: '17',
      logoUrl: 'https://storage.googleapis.com/bucket/tenants/tenant-1/branding/logo.png',
      logoPath: 'tenants/tenant-1/branding/logo.png',
    };

    await withTenantSettingsDom(hydratedTenant, async ({ dom, container }) => {
      const domainInput = container.querySelector('#tenant-primary-domain') as HTMLInputElement;
      const currencySelect = container.querySelector('#tenant-primary-currency') as HTMLSelectElement;
      const languageSelect = container.querySelector('#tenant-platform-language') as HTMLSelectElement;
      const timezoneSelect = container.querySelector('#tenant-timezone') as HTMLSelectElement;

      assert.equal(domainInput.value, 'tma.co.za');
      assert.equal(currencySelect.value, 'USD');
      assert.equal(languageSelect.value, 'Afrikaans');
      assert.equal(timezoneSelect.value, 'UTC+0 (GMT)');

      // Mutate primaryDomain then click Cancel -> Discard
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )!.set!;
      await act(async () => {
        nativeValueSetter.call(domainInput, 'unsaved-edit.example');
        domainInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      assert.equal(domainInput.value, 'unsaved-edit.example');

      const cancelBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Cancel'
      );
      assert.ok(cancelBtn, 'Cancel button must render');
      await act(async () => {
        cancelBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const discardBtn = Array.from(
        dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
      ).find((b) => b.textContent?.trim() === 'Discard');
      assert.ok(discardBtn, 'Discard confirmation button must render');
      await act(async () => {
        discardBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      assert.equal(
        domainInput.value,
        'tma.co.za',
        'Discard must restore the saved tenant primaryDomain instead of hardcoded defaults'
      );
    });

    // Verify Security tab hydrates false booleans and selects
    await withTenantSettingsDom(
      hydratedTenant,
      async ({ container }) => {
        const mfaSwitch = container.querySelector('#security-mfa-toggle') as HTMLButtonElement;
        const auditSwitch = container.querySelector('#security-audit-log-toggle') as HTMLButtonElement;
        const passExp = container.querySelector('#security-password-expiration') as HTMLSelectElement;
        const sessTimeout = container.querySelector('#security-session-timeout') as HTMLSelectElement;
        assert.equal(mfaSwitch.getAttribute('aria-checked'), 'false');
        assert.equal(auditSwitch.getAttribute('aria-checked'), 'false');
        assert.equal(passExp.value, '180');
        assert.equal(sessTimeout.value, '120');
      },
      { initialPath: '/app/settings?tab=security' }
    );

    // Verify Customization tab hydrates defaultZoom, whiteLabeling, and persisted logoUrl
    await withTenantSettingsDom(
      hydratedTenant,
      async ({ container }) => {
        const zoomSelect = container.querySelector('#tenant-default-zoom') as HTMLSelectElement;
        const logoImg = container.querySelector('img[alt="Organization brand logo"]') as HTMLImageElement;
        assert.equal(zoomSelect.value, '17');
        assert.ok(logoImg, 'Persisted logo image must render');
        assert.equal(logoImg.src, hydratedTenant.logoUrl);
      },
      { initialPath: '/app/settings?tab=customization' }
    );
  });

  it('rejects non-PNG and oversized (>200KB) logos and uploads valid PNG on save', async () => {
    const baseTenant: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    const uploadedFiles: Array<{ tenantId: string; name: string }> = [];
    const savedPayloads: Array<{ tenantId: string; data: Partial<Tenant> }> = [];

    await withTenantSettingsDom(
      baseTenant,
      async ({ dom, container }) => {
        const fileInput = container.querySelector(
          'input[aria-label="Upload PNG Brand Icon"]'
        ) as HTMLInputElement;
        assert.ok(fileInput, 'Logo file input must render on customization tab');

        // 1. Reject non-PNG
        const jpegFile = new dom.window.File(['fake-jpeg'], 'logo.jpg', { type: 'image/jpeg' });
        Object.defineProperty(fileInput, 'files', { value: [jpegFile], configurable: true });
        await act(async () => {
          fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });
        assert.ok(
          (container.textContent ?? '').includes('Only PNG images'),
          'Must show PNG validation error for non-PNG files'
        );

        // 2. Reject PNG > 200KB
        const largeBytes = new Uint8Array(200 * 1024 + 10);
        const oversizedPng = new dom.window.File([largeBytes], 'huge.png', { type: 'image/png' });
        Object.defineProperty(fileInput, 'files', { value: [oversizedPng], configurable: true });
        await act(async () => {
          fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });
        assert.ok(
          (container.textContent ?? '').includes('200KB'),
          'Must show 200KB validation error for oversized PNGs'
        );

        // 3. Accept valid PNG and upload on Save
        const validPng = new dom.window.File([new Uint8Array(128)], 'brand.png', { type: 'image/png' });
        Object.defineProperty(fileInput, 'files', { value: [validPng], configurable: true });
        await act(async () => {
          fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save Configurations')
        );
        assert.ok(saveBtn, 'Save Configurations button must render');
        await act(async () => {
          saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(uploadedFiles.length, 1);
        assert.equal(uploadedFiles[0].tenantId, 'tenant-1');
        assert.equal(uploadedFiles[0].name, 'brand.png');
        assert.equal(savedPayloads.length, 1);
        assert.equal(
          savedPayloads[0].data.logoUrl,
          'https://storage.googleapis.com/bucket/tenants/tenant-1/branding/logo-1.png'
        );
        assert.equal(
          savedPayloads[0].data.logoPath,
          'tenants/tenant-1/branding/logo-1.png'
        );
      },
      {
        initialPath: '/app/settings?tab=customization',
        uploadLogo: async (tenantId, file) => {
          uploadedFiles.push({ tenantId, name: file.name });
          return {
            logoUrl: `https://storage.googleapis.com/bucket/tenants/${tenantId}/branding/logo-1.png`,
            logoPath: `tenants/${tenantId}/branding/logo-1.png`,
          };
        },
        saveTenant: async (tenantId, data) => {
          savedPayloads.push({ tenantId, data });
        },
      }
    );
  });

  it('loads, creates (with one-time copy dialog), and revokes API keys with Firebase Bearer auth', async () => {
    const baseTenant: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    const fetchCalls: Array<{ url: string; method: string; authHeader: string | null }> = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      fetchCalls.push({ url, method, authHeader: headers.get('Authorization') });

      if (url === '/api/keys' && method === 'GET') {
        return new Response(
          JSON.stringify({
            keys: [
              {
                id: 'key-existing',
                name: 'Existing Webhook',
                keyPrefix: 'cw_live_11112222...',
                createdAt: '2026-12-20T10:00:00.000Z',
                lastUsedAt: null,
                status: 'active',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === '/api/keys' && method === 'POST') {
        return new Response(
          JSON.stringify({
            key: {
              id: 'key-new',
              name: 'GIS Portal Sync',
              token: 'cw_live_secret_once_abcdef0123456789',
              keyPrefix: 'cw_live_secret_o...',
              createdAt: '2026-12-24T12:00:00.000Z',
              lastUsedAt: null,
              status: 'active',
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === '/api/keys/key-existing' && method === 'DELETE') {
        return new Response(
          JSON.stringify({ success: true, id: 'key-existing', status: 'revoked' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        baseTenant,
        async ({ dom, container }) => {
          // 1. Mounted GET /api/keys loaded the existing key with Bearer token
          assert.ok(
            (container.textContent ?? '').includes('Existing Webhook'),
            'Persisted API key must render on mount'
          );
          assert.ok(
            (container.textContent ?? '').includes('cw_live_11112222...'),
            'Masked key prefix must render'
          );

          // 2. Create new API key
          const nameInput = container.querySelector('#new-api-key-name') as HTMLInputElement;
          const nativeValueSetter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLInputElement.prototype,
            'value'
          )!.set!;
          await act(async () => {
            nativeValueSetter.call(nameInput, 'GIS Portal Sync');
            nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          });

          const createBtn = Array.from(
            container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
          ).find((b) => b.textContent?.includes('Create Token'));
          assert.ok(createBtn, 'Create Token submit button must render');
          await act(async () => {
            createBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await Promise.resolve();
            await Promise.resolve();
          });

          // Verify one-time copy dialog displays plaintext secret
          const tokenInput = dom.window.document.querySelector(
            '[data-testid="one-time-api-token-value"]'
          ) as HTMLInputElement;
          assert.ok(tokenInput, 'One-time copy dialog must display newly created plaintext token');
          assert.equal(tokenInput.value, 'cw_live_secret_once_abcdef0123456789');

          // Close dialog
          const doneBtn = Array.from(
            dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
          ).find((b) => b.textContent?.trim() === 'Done');
          assert.ok(doneBtn, 'Done button must close one-time dialog');
          await act(async () => {
            doneBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          });

          // 3. Revoke existing API key -> calls DELETE /api/keys/key-existing
          const revokeBtn = container.querySelector(
            'button[aria-label="Revoke API token Existing Webhook"]'
          ) as HTMLButtonElement;
          assert.ok(revokeBtn, 'Revoke button must render for Existing Webhook');
          await act(async () => {
            revokeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          });

          const alertDialog = dom.window.document.querySelector('[role="alertdialog"]');
          assert.ok(alertDialog, 'Revoke confirmation AlertDialog must open');
          const confirmRevokeBtn = Array.from(
            alertDialog.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
          ).find((b) => b.textContent?.trim() === 'Revoke');
          assert.ok(confirmRevokeBtn, 'Confirm Revoke button must render');
          await act(async () => {
            confirmRevokeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await Promise.resolve();
            await Promise.resolve();
          });

          assert.ok(
            !(container.textContent ?? '').includes('Existing Webhook'),
            'Revoked API key must be removed from the active list'
          );

          // Verify all 3 calls sent Authorization: Bearer test-id-token
          assert.deepEqual(fetchCalls, [
            { url: '/api/keys', method: 'GET', authHeader: 'Bearer test-id-token' },
            { url: '/api/keys', method: 'POST', authHeader: 'Bearer test-id-token' },
            { url: '/api/keys/key-existing', method: 'DELETE', authHeader: 'Bearer test-id-token' },
          ]);
        },
        {
          initialPath: '/app/settings?tab=api',
          getIdToken: async () => 'test-id-token',
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
