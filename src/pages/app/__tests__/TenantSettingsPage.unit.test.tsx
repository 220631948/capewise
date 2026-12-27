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
import {
  fetchActiveTenantBranding,
  invalidateTenantBrandingCache,
} from '@/services/branding/clientBranding';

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

interface TestHarnessOptions {
  loadTenant?: (tenantId: string) => Promise<Tenant | null>;
  saveTenant?: (tenantId: string, data: Partial<Tenant>) => Promise<void>;
  updateProfile?: ProfileContextValue['updateProfile'];
  getIdToken?: () => Promise<string | null>;
  uploadLogo?: (tenantId: string, file: File) => Promise<string>;
  initialEntry?: string;
  profileOverrides?: Partial<NonNullable<ProfileContextValue['profile']>>;
}

async function withTenantSettingsDom(
  tenant: Tenant,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  options: TestHarnessOptions = {}
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialEntry ?? '/app/settings'}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevEventTarget = (globalThis as Record<string, unknown>).EventTarget;
  const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
  const prevMouseEvent = (globalThis as Record<string, unknown>).MouseEvent;
  const prevNode = (globalThis as Record<string, unknown>).Node;

  const prevScrollTo = dom.window.scrollTo;
  const prevFileReader = (globalThis as Record<string, unknown>).FileReader;
  const prevHTMLFormElement = (globalThis as Record<string, unknown>).HTMLFormElement;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const prevNodeFilter = (globalThis as Record<string, unknown>).NodeFilter;
  const prevKeyboardEvent = (globalThis as Record<string, unknown>).KeyboardEvent;
  const prevHTMLInputElement = (globalThis as Record<string, unknown>).HTMLInputElement;
  const prevHTMLButtonElement = (globalThis as Record<string, unknown>).HTMLButtonElement;

  dom.window.scrollTo = () => {};
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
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
  dom.window.scrollTo = () => {};

  const { createRoot } = await import('react-dom/client');
  const { TenantSettingsPage } = await import('@/pages/app/TenantSettingsPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const profileValue: ProfileContextValue = {
    ...mockProfileValue,
    profile: {
      ...mockProfileValue.profile!,
      ...(options.profileOverrides ?? {}),
    },
    updateProfile: options.updateProfile ?? mockProfileValue.updateProfile,
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, hasPermission: () => true } as any },
          React.createElement(
            ProfileContext.Provider,
            { value: profileValue },
            React.createElement(
              MemoryRouter,
            { initialEntries: [options.initialEntry ?? '/app/settings'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/settings',
                element: React.createElement(
                  React.Fragment,
                  null,
                  React.createElement(TenantSettingsPage, {
                    loadTenant: options.loadTenant ?? (async () => tenant),
                    saveTenant: options.saveTenant,
                    getIdToken: options.getIdToken,
                    uploadLogo: options.uploadLogo,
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
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).Node = prevNode;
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

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

function getDialogButton(dom: JSDOM, label: string): HTMLButtonElement | undefined {
  const dialog = dom.window.document.querySelector('[role="alertdialog"]');
  if (!dialog) return undefined;
  const buttons = Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[];
  return buttons.find((b) => b.textContent?.trim() === label);
}

function setReactInputValue(
  dom: JSDOM,
  el: HTMLInputElement | HTMLSelectElement,
  value: string
) {
  const proto =
    el instanceof dom.window.HTMLSelectElement
      ? dom.window.HTMLSelectElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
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

  it('hydrates all 12 persisted settings, preserves them on orgName save, and restores saved state on discard', async () => {
    const persistedTenant: Tenant = {
      id: 'tenant-1',
      name: 'Table Mountain GIS',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
      primaryDomain: 'tablemountain.co.za',
      currency: 'USD',
      language: 'Afrikaans',
      timezone: 'UTC+0 (GMT)',
      mfaEnabled: false,
      passwordExpiration: '180',
      sessionTimeout: '60',
      auditLogEnabled: false,
      themeAccent: 'teal',
      whiteLabeling: true,
      defaultZoom: '14',
    };

    const savedPayloads: Array<{ tenantId: string; data: Partial<Tenant> }> = [];

    await withTenantSettingsDom(
      persistedTenant,
      async ({ dom, container }) => {
        // Verify general tab fields hydrated from tenant (not hardcoded defaults)
        const orgInput = container.querySelector('#tenant-org-name') as HTMLInputElement;
        const domainInput = container.querySelector('#tenant-primary-domain') as HTMLInputElement;
        const currencySelect = container.querySelector('#tenant-primary-currency') as HTMLSelectElement;
        const languageSelect = container.querySelector('#tenant-platform-language') as HTMLSelectElement;
        const timezoneSelect = container.querySelector('#tenant-timezone') as HTMLSelectElement;

        assert.equal(orgInput.value, 'Table Mountain GIS');
        assert.equal(domainInput.value, 'tablemountain.co.za');
        assert.equal(currencySelect.value, 'USD');
        assert.equal(languageSelect.value, 'Afrikaans');
        assert.equal(timezoneSelect.value, 'UTC+0 (GMT)');

        // Edit only orgName and click Save
        await act(async () => {
          setReactInputValue(dom, orgInput, 'Table Mountain Spatial');
        });

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save Configurations')
        );
        assert.ok(saveBtn, 'Save Configurations button must render');

        await act(async () => {
          saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await flushMicrotasks();
        });

        assert.equal(savedPayloads.length, 1);
        assert.deepEqual(savedPayloads[0].data, {
          name: 'Table Mountain Spatial',
          primaryDomain: 'tablemountain.co.za',
          currency: 'USD',
          language: 'Afrikaans',
          timezone: 'UTC+0 (GMT)',
          mfaEnabled: false,
          passwordExpiration: '180',
          sessionTimeout: '60',
          auditLogEnabled: false,
          themeAccent: 'teal',
          whiteLabeling: true,
          defaultZoom: '14',
        });

        // Mutate form fields and then Discard — must restore the latest saved snapshot, not hardcoded defaults
        await act(async () => {
          setReactInputValue(dom, orgInput, 'Unsaved Draft Name');
          setReactInputValue(dom, domainInput, 'unsaved.example');
          setReactInputValue(dom, currencySelect, 'GBP');
        });
        assert.equal(orgInput.value, 'Unsaved Draft Name');
        assert.equal(domainInput.value, 'unsaved.example');
        assert.equal(currencySelect.value, 'GBP');

        const cancelBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Cancel'
        );
        assert.ok(cancelBtn, 'Cancel button must render');
        await act(async () => {
          cancelBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await flushMicrotasks();
        });

        const confirmDiscardBtn = getDialogButton(dom, 'Discard');
        assert.ok(confirmDiscardBtn, 'Confirm Discard button must render');
        await act(async () => {
          confirmDiscardBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await flushMicrotasks();
        });

        assert.equal(orgInput.value, 'Table Mountain Spatial');
        assert.equal(domainInput.value, 'tablemountain.co.za');
        assert.equal(currencySelect.value, 'USD');
        assert.equal(languageSelect.value, 'Afrikaans');
        assert.equal(timezoneSelect.value, 'UTC+0 (GMT)');
      },
      {
        saveTenant: async (tenantId, data) => {
          savedPayloads.push({ tenantId, data });
        },
      }
    );
  });

  it('shows partial-success warning with working retry when updateProfile fails during save', async () => {
    const tenant: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    let profileCalls = 0;
    const updateProfileMock: ProfileContextValue['updateProfile'] = async () => {
      profileCalls += 1;
      if (profileCalls === 1) {
        throw new Error('Network timeout');
      }
    };

    await withTenantSettingsDom(
      tenant,
      async ({ dom, container }) => {
        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save Configurations')
        );
        assert.ok(saveBtn);

        await act(async () => {
          saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await Promise.resolve();
        });

        const warning = container.querySelector('[data-testid="profile-sync-warning"]');
        assert.ok(warning, 'partial-success profile sync warning banner must render');
        assert.ok(
          container.textContent?.includes('Workspace configurations saved successfully.'),
          'tenant save confirmation must still be shown'
        );

        const retryBtn = container.querySelector('[data-testid="retry-profile-sync-btn"]') as HTMLButtonElement;
        assert.ok(retryBtn, 'Retry Profile Sync button must render');

        await act(async () => {
          retryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await Promise.resolve();
        });

        assert.equal(profileCalls, 2);
        assert.equal(
          container.querySelector('[data-testid="profile-sync-warning"]'),
          null,
          'warning banner must clear after retry succeeds'
        );
      },
      {
        saveTenant: async () => {},
        updateProfile: updateProfileMock,
      }
    );
  });

  it('shows partial-success warning with working retry when updateProfile fails during workspace upgrade', async () => {
    const personalTenant: Tenant = {
      id: 'tenant-personal-1',
      name: 'Solo Analyst',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 1,
      currentUsers: 1,
      status: 'active',
      workspaceType: 'personal',
    };

    let profileCalls = 0;
    const receivedPayloads: Array<Record<string, unknown>> = [];
    const updateProfileMock: ProfileContextValue['updateProfile'] = async (patch) => {
      profileCalls += 1;
      receivedPayloads.push(patch as Record<string, unknown>);
      if (profileCalls === 1) {
        throw new Error('Profile write failed');
      }
    };

    await withTenantSettingsDom(
      personalTenant,
      async ({ dom, container }) => {
        const upgradeBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Upgrade to Organization'
        );
        assert.ok(upgradeBtn, 'Upgrade to Organization button must render for personal workspace');

        await act(async () => {
          upgradeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await Promise.resolve();
        });

        const warning = container.querySelector('[data-testid="profile-sync-warning"]');
        assert.ok(warning, 'profile sync warning banner must render on upgrade profile sync failure');

        const retryBtn = container.querySelector('[data-testid="retry-profile-sync-btn"]') as HTMLButtonElement;
        assert.ok(retryBtn);

        await act(async () => {
          retryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          await Promise.resolve();
        });

        assert.equal(profileCalls, 2);
        assert.deepEqual(receivedPayloads[1], {
          tenantName: 'Solo Analyst',
          workspaceType: 'organization',
        });
        assert.equal(container.querySelector('[data-testid="profile-sync-warning"]'), null);
      },
      {
        saveTenant: async () => {},
        updateProfile: updateProfileMock,
        profileOverrides: { workspaceType: 'personal' },
      }
    );
  });

  it('loads, creates, and revokes API keys through authenticated /api/keys calls', async () => {
    const tenant: Tenant = {
      id: 'tenant-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    const calls: Array<{ url: string; method: string; authHeader: string | null }> = [];
    let failNextDelete = true;
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      calls.push({ url, method, authHeader: headers.get('Authorization') });

      if (url === '/api/keys' && method === 'GET') {
        return new Response(
          JSON.stringify({
            keys: [
              {
                id: 'key-existing',
                name: 'Existing Integration',
                keyPrefix: 'cw_live_abcd',
                last4: '9876',
                createdAt: '2026-12-20T10:00:00.000Z',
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
              name: 'Portal Webhook',
              token: 'cw_live_secret_once_token_1234',
              keyPrefix: 'cw_live_secr',
              last4: '1234',
              createdAt: '2026-12-24T12:00:00.000Z',
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/keys/key-existing' && method === 'DELETE') {
        if (failNextDelete) {
          failNextDelete = false;
          return new Response(JSON.stringify({ error: 'Server error revoking key' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ success: true, id: 'key-existing' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        tenant,
        async ({ dom, container }) => {
          // Verify GET /api/keys ran with Bearer token and rendered metadata without plaintext
          assert.equal(calls[0]?.url, '/api/keys');
          assert.equal(calls[0]?.method, 'GET');
          assert.equal(calls[0]?.authHeader, 'Bearer test-id-token');
          assert.ok(container.textContent?.includes('Existing Integration'));
          assert.ok(container.textContent?.includes('cw_live_abcd••••••••9876'));

          // Create a new API key
          const keyNameInput = container.querySelector('#new-api-key-name') as HTMLInputElement;
          assert.ok(keyNameInput);
          await act(async () => {
            setReactInputValue(dom, keyNameInput, 'Portal Webhook');
          });
          const form = keyNameInput.closest('form')!;
          await act(async () => {
            form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
            await flushMicrotasks();
          });

          const postCall = calls.find((c) => c.method === 'POST' && c.url === '/api/keys');
          assert.ok(postCall, 'POST /api/keys must be called');
          assert.equal(postCall.authHeader, 'Bearer test-id-token');
          const tokenInput = container.querySelector('#api-token-key-new') as HTMLInputElement;
          assert.ok(tokenInput, 'newly created token input must render once');
          assert.equal(tokenInput.value, 'cw_live_secret_once_token_1234');

          // First revocation attempt fails -> key must remain in UI
          const revokeBtn = container.querySelector(
            'button[aria-label="Revoke API token Existing Integration"]'
          ) as HTMLButtonElement;
          assert.ok(revokeBtn);
          await act(async () => {
            revokeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });
          const confirmRevoke1 = getDialogButton(dom, 'Revoke');
          assert.ok(confirmRevoke1, 'Confirm Revoke button must render in alertdialog');
          await act(async () => {
            confirmRevoke1.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.ok(
            container.textContent?.includes('Existing Integration'),
            'key must stay in UI when server revocation fails'
          );

          // Second revocation attempt succeeds -> key is removed from UI
          const revokeBtn2 = container.querySelector(
            'button[aria-label="Revoke API token Existing Integration"]'
          ) as HTMLButtonElement;
          await act(async () => {
            revokeBtn2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });
          const confirmRevoke2 = getDialogButton(dom, 'Revoke');
          assert.ok(confirmRevoke2, 'Confirm Revoke button must render in alertdialog');
          await act(async () => {
            confirmRevoke2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.ok(
            !container.textContent?.includes('Existing Integration'),
            'key must be removed from UI after server confirms revocation'
          );
        },
        {
          initialEntry: '/app/settings?tab=api',
          getIdToken: async () => 'test-id-token',
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('uploads PNG logo, syncs branding via PUT /api/tenants/branding, and displays persisted logo after reload', async () => {
    const persistedTenant: Tenant = {
      id: 'tenant-brand-1',
      name: 'Broll Cape Valuations',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 25,
      currentUsers: 5,
      status: 'active',
      tier: 'enterprise',
      themeAccent: 'emerald',
      whiteLabeling: true,
    };
    const brandingRecord: {
      agencyName: string;
      primaryColorHex: string;
      logoUrl?: string;
      customDisclaimer?: string;
      whiteLabeling?: boolean;
      themeAccent?: string;
    } = {
      agencyName: 'Broll Cape Valuations',
      primaryColorHex: '#10b981',
      whiteLabeling: true,
      themeAccent: 'emerald',
    };

    const uploadedFiles: Array<{ tenantId: string; name: string; size: number; type: string }> = [];
    const putBrandingBodies: Array<Record<string, unknown>> = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/keys' && method === 'GET') {
        return new Response(JSON.stringify({ keys: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url === '/api/tenants/branding' && method === 'GET') {
        return new Response(
          JSON.stringify({
            branding: { ...brandingRecord },
            enterpriseEligible: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/tenants/branding' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        putBrandingBodies.push(body);
        if (typeof body.agencyName === 'string') brandingRecord.agencyName = body.agencyName;
        if (typeof body.primaryColorHex === 'string') brandingRecord.primaryColorHex = body.primaryColorHex;
        if (typeof body.logoUrl === 'string') brandingRecord.logoUrl = body.logoUrl;
        if (typeof body.customDisclaimer === 'string') brandingRecord.customDisclaimer = body.customDisclaimer;
        if (typeof body.whiteLabeling === 'boolean') brandingRecord.whiteLabeling = body.whiteLabeling;
        return new Response(
          JSON.stringify({
            branding: { ...brandingRecord },
            enterpriseEligible: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    const uploadedUrl = 'https://firebasestorage.googleapis.com/v0/b/capewise/o/tenants%2Ftenant-brand-1%2Fbranding%2Flogo.png?alt=media';
    const uploadLogo = async (tenantId: string, file: File) => {
      uploadedFiles.push({ tenantId, name: file.name, size: file.size, type: file.type });
      return uploadedUrl;
    };

    const saveTenant = async (_tenantId: string, data: Partial<Tenant>) => {
      Object.assign(persistedTenant, data);
    };

    try {
      await withTenantSettingsDom(
        persistedTenant,
        async ({ dom, container }) => {
          const fileInput = container.querySelector('input[aria-label="Upload PNG Brand Icon"]') as HTMLInputElement;
          assert.ok(fileInput, 'logo file input must exist');

          // 1. Reject non-PNG file without uploading
          const badFile = new dom.window.File(['not-a-png'], 'bad.jpg', { type: 'image/jpeg' });
          Object.defineProperty(fileInput, 'files', { value: [badFile], configurable: true });
          await act(async () => {
            fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.ok(
            container.querySelector('[role="alert"]')?.textContent?.toLowerCase().includes('png'),
            'non-PNG file must show PNG validation error'
          );

          // 2. Reject oversized PNG (>200KB)
          const bigFile = new dom.window.File([new Uint8Array(205 * 1024)], 'huge.png', { type: 'image/png' });
          Object.defineProperty(fileInput, 'files', { value: [bigFile], configurable: true });
          await act(async () => {
            fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.ok(
            container.querySelector('[role="alert"]')?.textContent?.includes('200KB'),
            'oversized PNG must show 200KB validation error'
          );

          // 3. Select a valid PNG (<=200KB)
          const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
          const goodFile = new dom.window.File([pngBytes], 'broll-logo.png', { type: 'image/png' });
          Object.defineProperty(fileInput, 'files', { value: [goodFile], configurable: true });
          await act(async () => {
            fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flushMicrotasks();
          });

          // Enter custom disclaimer
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.ok(disclaimerEl, 'custom disclaimer textarea must exist');
          const nativeTextAreaSetter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLTextAreaElement.prototype,
            'value'
          )?.set;
          await act(async () => {
            nativeTextAreaSetter?.call(disclaimerEl, 'Prepared by Broll Cape Valuations.');
            disclaimerEl.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          });

          // Click Save Configurations
          const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Save Configurations')
          ) as HTMLButtonElement | undefined;
          assert.ok(saveBtn, 'Save Configurations button must exist');
          await act(async () => {
            saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(uploadedFiles.length, 1, 'uploadLogo must be called once on save');
          assert.equal(uploadedFiles[0].tenantId, 'tenant-brand-1');
          assert.equal(uploadedFiles[0].type, 'image/png');
          assert.equal(putBrandingBodies.length, 1, 'PUT /api/tenants/branding must be called once');
          assert.equal(putBrandingBodies[0].logoUrl, uploadedUrl);
          assert.equal(putBrandingBodies[0].customDisclaimer, 'Prepared by Broll Cape Valuations.');
          assert.equal(putBrandingBodies[0].whiteLabeling, true);
          assert.equal(persistedTenant.logoUrl, uploadedUrl);
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          uploadLogo,
          saveTenant,
          profileOverrides: { tenantId: 'tenant-brand-1' },
        }
      );

      // 4. Reload (remount) and confirm persisted logo <img> and disclaimer are displayed
      await withTenantSettingsDom(
        persistedTenant,
        async ({ container }) => {
          const img = container.querySelector('img[alt="Organization brand logo"]') as HTMLImageElement | null;
          assert.ok(img, 'persisted logo preview <img> must render after reload');
          assert.equal(img.getAttribute('src'), uploadedUrl);
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.equal(disclaimerEl.value, 'Prepared by Broll Cape Valuations.');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          uploadLogo,
          saveTenant,
          profileOverrides: { tenantId: 'tenant-brand-1' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('preserves branding and subscription-derived enterpriseEligible when GET /api/tenants/branding resolves before loadTenant', async () => {
    // Stale Firestore tenant document has tier: 'standard' and default/empty branding
    const staleTenantDoc: Tenant = {
      id: 'tenant-race-1',
      name: 'Cape Metro Valuers',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 50,
      currentUsers: 8,
      status: 'active',
      tier: 'standard',
      themeAccent: 'indigo',
      whiteLabeling: false,
      logoUrl: '',
      customDisclaimer: '',
    };

    let resolveSlowTenant!: (value: Tenant | null) => void;
    const slowTenantPromise = new Promise<Tenant | null>((resolve) => {
      resolveSlowTenant = resolve;
    });

    const apiLogoUrl = 'https://firebasestorage.googleapis.com/v0/b/capewise/o/tenants%2Ftenant-race-1%2Fbranding%2Flogo.png?alt=media';
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/keys' && method === 'GET') {
        return new Response(JSON.stringify({ keys: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/tenants/branding' && method === 'GET') {
        return new Response(
          JSON.stringify({
            success: true,
            isDefault: false,
            enterpriseEligible: true,
            branding: {
              agencyName: 'Cape Metro Valuers',
              themeAccent: 'teal',
              primaryColorHex: '#0d9488',
              logoUrl: apiLogoUrl,
              whiteLabeling: true,
              customDisclaimer: 'Authoritative API disclaimer.',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        staleTenantDoc,
        async ({ container }) => {
          // GET /api/tenants/branding has already resolved; now resolve slow Firestore loadTenant
          await act(async () => {
            resolveSlowTenant(staleTenantDoc);
            await flushMicrotasks();
          });

          const img = container.querySelector('img[alt="Organization brand logo"]') as HTMLImageElement | null;
          assert.ok(img, 'saved API logo must not be overwritten by slow loadTenant');
          assert.equal(img.getAttribute('src'), apiLogoUrl);

          const whiteLabelSwitch = container.querySelector(
            'button[role="switch"][aria-label="Remove CapeWise Branding"]'
          ) as HTMLButtonElement | null;
          assert.ok(whiteLabelSwitch, 'Remove CapeWise Branding switch must render');
          assert.equal(whiteLabelSwitch.disabled, false, 'subscription-derived enterpriseEligible=true must survive slow tenant.tier=standard');
          assert.equal(whiteLabelSwitch.getAttribute('aria-checked'), 'true');

          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.ok(disclaimerEl, 'custom disclaimer textarea must render');
          assert.equal(disclaimerEl.disabled, false);
          assert.equal(disclaimerEl.value, 'Authoritative API disclaimer.');

          const tealBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Teal Lagoon')
          );
          assert.ok(tealBtn?.className.includes('border-primary-600'), 'Teal Lagoon accent must remain selected');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          loadTenant: () => slowTenantPromise,
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-race-1' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('removes unsaved pending logo locally and removes saved logo via PUT /api/tenants/branding while clearing branding cache', async () => {
    const savedLogoUrl = 'https://firebasestorage.googleapis.com/v0/b/capewise/o/tenants%2Ftenant-rm-1%2Fbranding%2Flogo.png?alt=media';
    const tenant: Tenant = {
      id: 'tenant-rm-1',
      name: 'Table Bay Estates',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 25,
      currentUsers: 3,
      status: 'active',
      tier: 'enterprise',
      themeAccent: 'emerald',
      whiteLabeling: true,
      logoUrl: savedLogoUrl,
    };

    let currentLogoUrl = savedLogoUrl;
    let getBrandingCount = 0;
    const putBodies: Array<Record<string, unknown>> = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/keys' && method === 'GET') {
        return new Response(JSON.stringify({ keys: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/tenants/branding' && method === 'GET') {
        getBrandingCount += 1;
        return new Response(
          JSON.stringify({
            success: true,
            isDefault: false,
            enterpriseEligible: true,
            branding: {
              agencyName: 'Table Bay Estates',
              themeAccent: 'emerald',
              primaryColorHex: '#059669',
              logoUrl: currentLogoUrl,
              whiteLabeling: true,
              customDisclaimer: '',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === '/api/tenants/branding' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        putBodies.push(body);
        if (typeof body.logoUrl === 'string') {
          currentLogoUrl = body.logoUrl;
        }
        return new Response(
          JSON.stringify({
            success: true,
            enterpriseEligible: true,
            branding: {
              agencyName: 'Table Bay Estates',
              themeAccent: 'emerald',
              primaryColorHex: '#059669',
              logoUrl: currentLogoUrl,
              whiteLabeling: true,
              customDisclaimer: '',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      invalidateTenantBrandingCache();
      // Prime client branding cache so we can verify Remove logo invalidates it
      const cachedBefore = await fetchActiveTenantBranding({
        getIdToken: async () => 'test-id-token',
      });
      assert.equal(cachedBefore.logoUrl, savedLogoUrl);
      const getCountAfterPrime = getBrandingCount;

      await withTenantSettingsDom(
        tenant,
        async ({ dom, container }) => {
          // 1. Upload an unsaved pending PNG, then click Remove logo -> clears locally without PUT
          const fileInput = container.querySelector('input[aria-label="Upload PNG Brand Icon"]') as HTMLInputElement;
          const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
          const pendingFile = new dom.window.File([pngBytes], 'draft.png', { type: 'image/png' });
          Object.defineProperty(fileInput, 'files', { value: [pendingFile], configurable: true });
          await act(async () => {
            fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.ok(container.textContent?.includes('Ready to upload: draft.png'));

          const removeBtn1 = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Remove logo')
          ) as HTMLButtonElement | undefined;
          assert.ok(removeBtn1, 'Remove logo button must render when pending logo exists');

          await act(async () => {
            removeBtn1.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });
          assert.equal(putBodies.length, 0, 'removing unsaved pending logo must not call PUT /api/tenants/branding');
          assert.ok(!container.textContent?.includes('Ready to upload: draft.png'));
          const restoredImg = container.querySelector('img[alt="Organization brand logo"]') as HTMLImageElement | null;
          assert.equal(restoredImg?.getAttribute('src'), savedLogoUrl, 'removing pending logo restores saved logo preview');

          // 2. Click Remove logo again to remove the saved logo -> calls PUT with logoUrl: ""
          const removeBtn2 = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Remove logo')
          ) as HTMLButtonElement | undefined;
          assert.ok(removeBtn2, 'Remove logo button must render when saved logo exists');

          await act(async () => {
            removeBtn2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(putBodies.length, 1, 'removing saved logo must call PUT /api/tenants/branding once');
          assert.equal(putBodies[0].logoUrl, '', 'PUT payload must clear logoUrl to empty string');
          assert.equal(
            Boolean(container.querySelector('img[alt="Organization brand logo"]')),
            false,
            'logo preview <img> must be cleared after removal'
          );
          const removeBtnAfter = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Remove logo')
          );
          assert.equal(Boolean(removeBtnAfter), false, 'Remove logo button must hide once no logo exists');

          // 3. Verify client branding cache was invalidated and re-fetches empty logoUrl
          const afterRemoveCount = getBrandingCount;
          const refetched = await fetchActiveTenantBranding({
            getIdToken: async () => 'test-id-token',
          });
          assert.ok(
            getBrandingCount > afterRemoveCount && getBrandingCount > getCountAfterPrime,
            'fetchActiveTenantBranding must re-fetch after cache invalidation'
          );
          assert.equal(refetched.logoUrl, undefined, 'refetched branding must have no logoUrl');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-rm-1' },
        }
      );
    } finally {
      invalidateTenantBrandingCache();
      globalThis.fetch = prevFetch;
    }
  });

  it('disables #tenant-custom-disclaimer when enterpriseEligible is false or whiteLabeling is false, and enables it when both are true', async () => {
    const baseTenant: Tenant = {
      id: 'tenant-gate-1',
      name: 'Peninsula Valuations',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 10,
      currentUsers: 2,
      status: 'active',
      tier: 'standard',
    };

    const prevFetch = globalThis.fetch;
    let mockEnterpriseEligible = false;
    let mockWhiteLabeling = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/keys' && method === 'GET') {
        return new Response(JSON.stringify({ keys: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/tenants/branding' && method === 'GET') {
        return new Response(
          JSON.stringify({
            success: true,
            isDefault: false,
            enterpriseEligible: mockEnterpriseEligible,
            branding: {
              agencyName: 'Peninsula Valuations',
              themeAccent: 'indigo',
              primaryColorHex: '#0284c7',
              logoUrl: '',
              whiteLabeling: mockWhiteLabeling,
              customDisclaimer: '',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      // Case 1: enterpriseEligible === false -> disabled
      mockEnterpriseEligible = false;
      mockWhiteLabeling = false;
      await withTenantSettingsDom(
        baseTenant,
        async ({ container }) => {
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.ok(disclaimerEl);
          assert.equal(disclaimerEl.disabled, true, 'must be disabled when enterpriseEligible === false');
          assert.ok(
            container.textContent?.includes('Requires an active Enterprise plan'),
            'must show Enterprise plan requirement helper copy'
          );
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-gate-1' },
        }
      );

      // Case 2: enterpriseEligible === true, whiteLabeling === false -> disabled; toggling on enables it
      mockEnterpriseEligible = true;
      mockWhiteLabeling = false;
      await withTenantSettingsDom(
        { ...baseTenant, tier: 'enterprise' },
        async ({ dom, container }) => {
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.ok(disclaimerEl);
          assert.equal(disclaimerEl.disabled, true, 'must be disabled when whiteLabeling === false');

          const switchBtn = container.querySelector(
            'button[role="switch"][aria-label="Remove CapeWise Branding"]'
          ) as HTMLButtonElement;
          assert.ok(switchBtn);
          assert.equal(switchBtn.disabled, false);

          await act(async () => {
            switchBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(disclaimerEl.disabled, false, 'must be enabled when both enterpriseEligible and whiteLabeling are true');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-gate-1' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('renders distinct semantic brand preset swatch classes for Teal Lagoon and Bio Emerald', async () => {
    const tenant: Tenant = {
      id: 'tenant-swatch-1',
      name: 'Cape Analysts',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 50,
      currentUsers: 4,
      status: 'active',
    };

    await withTenantSettingsDom(
      tenant,
      async ({ container }) => {
        const findSwatchClass = (label: string): string => {
          const btn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes(label)
          );
          assert.ok(btn, `${label} button must render`);
          const swatch = btn.querySelector('div');
          assert.ok(swatch, `${label} swatch circle must render`);
          return swatch.className;
        };

        const indigoClass = findSwatchClass('Indigo Core');
        const tealClass = findSwatchClass('Teal Lagoon');
        const emeraldClass = findSwatchClass('Bio Emerald');
        const slateClass = findSwatchClass('Raw Slate');

        assert.ok(indigoClass.includes('bg-brand-preset-indigo'));
        assert.ok(tealClass.includes('bg-brand-preset-teal'));
        assert.ok(emeraldClass.includes('bg-brand-preset-emerald'));
        assert.ok(slateClass.includes('bg-brand-preset-slate'));
        assert.notEqual(tealClass, emeraldClass, 'Teal Lagoon and Bio Emerald must have distinct swatch classes');
      },
      {
        initialEntry: '/app/settings?tab=customization',
      }
    );
  });
});
