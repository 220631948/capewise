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

  it('does not overwrite branding fields or enterpriseEligible when loadTenantData resolves after loadTenantBranding', async () => {
    const staleFirestoreTenant: Tenant = {
      id: 'tenant-race-1',
      name: 'Cape Spatial Partners',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 25,
      currentUsers: 3,
      status: 'active',
      tier: 'pilot',
      themeAccent: 'indigo',
      whiteLabeling: false,
      defaultZoom: '14',
      logoUrl: '',
      customDisclaimer: 'Stale Firestore disclaimer',
    };

    const authoritativeLogoUrl =
      'https://firebasestorage.googleapis.com/v0/b/capewise/o/tenants%2Ftenant-race-1%2Fbranding%2Flogo.png?alt=media';

    let resolveTenantRead!: (value: Tenant | null) => void;
    const delayedLoadTenant = () =>
      new Promise<Tenant | null>((resolve) => {
        resolveTenantRead = resolve;
      });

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
            branding: {
              agencyName: 'Cape Spatial Partners',
              themeAccent: 'teal',
              primaryColorHex: '#0d9488',
              logoUrl: authoritativeLogoUrl,
              whiteLabeling: true,
              customDisclaimer: 'Authoritative branding API disclaimer.',
            },
            isDefault: false,
            enterpriseEligible: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        staleFirestoreTenant,
        async ({ container }) => {
          // Resolve Firestore tenant read AFTER /api/tenants/branding has already resolved
          await act(async () => {
            resolveTenantRead(staleFirestoreTenant);
            await flushMicrotasks();
          });

          const img = container.querySelector('img[alt="Organization brand logo"]') as HTMLImageElement | null;
          assert.ok(img, 'authoritative logo preview from /api/tenants/branding must not be overwritten');
          assert.equal(img.getAttribute('src'), authoritativeLogoUrl);

          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.equal(
            disclaimerEl.value,
            'Authoritative branding API disclaimer.',
            'customDisclaimer from /api/tenants/branding must not be overwritten by Firestore read'
          );
          assert.equal(
            disclaimerEl.disabled,
            false,
            'enterpriseEligible=true and whiteLabeling=true from /api/tenants/branding must keep disclaimer enabled'
          );

          const whiteLabelSwitch = container.querySelector(
            'button[aria-label="Remove CapeWise Branding"]'
          ) as HTMLButtonElement | null;
          assert.ok(whiteLabelSwitch, 'Remove CapeWise Branding switch must render');
          assert.equal(whiteLabelSwitch.getAttribute('aria-checked'), 'true');
          assert.equal(whiteLabelSwitch.disabled, false);

          const zoomSelect = container.querySelector('#tenant-default-zoom') as HTMLSelectElement;
          assert.equal(zoomSelect.value, '14', 'non-branding Firestore fields must still hydrate');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          loadTenant: delayedLoadTenant,
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-race-1' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('removes a saved logo via Remove logo and persists logoUrl: "" on Save Configurations', async () => {
    const existingLogoUrl =
      'https://firebasestorage.googleapis.com/v0/b/capewise/o/tenants%2Ftenant-remove-1%2Fbranding%2Flogo.png?alt=media';
    const tenantWithLogo: Tenant = {
      id: 'tenant-remove-1',
      name: 'Atlantic Property Group',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 25,
      currentUsers: 3,
      status: 'active',
      tier: 'enterprise',
      themeAccent: 'teal',
      whiteLabeling: true,
      logoUrl: existingLogoUrl,
    };

    const savedTenantPayloads: Array<Partial<Tenant>> = [];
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
            branding: {
              agencyName: 'Atlantic Property Group',
              themeAccent: 'teal',
              primaryColorHex: '#0d9488',
              logoUrl: existingLogoUrl,
              whiteLabeling: true,
            },
            isDefault: false,
            enterpriseEligible: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/tenants/branding' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        putBrandingBodies.push(body);
        return new Response(
          JSON.stringify({
            branding: body,
            enterpriseEligible: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        tenantWithLogo,
        async ({ dom, container }) => {
          assert.ok(
            container.querySelector('img[alt="Organization brand logo"]'),
            'saved logo preview must render initially'
          );

          const removeBtn = Array.from(container.querySelectorAll('button')).find(
            (b) => b.textContent?.trim() === 'Remove logo'
          ) as HTMLButtonElement | undefined;
          assert.ok(removeBtn, 'Remove logo button must render when a logo is present');

          await act(async () => {
            removeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(
            container.querySelector('img[alt="Organization brand logo"]'),
            null,
            'logo preview must clear immediately after clicking Remove logo'
          );

          const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Save Configurations')
          ) as HTMLButtonElement | undefined;
          assert.ok(saveBtn, 'Save Configurations button must render');

          await act(async () => {
            saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(savedTenantPayloads.length, 1);
          assert.equal(savedTenantPayloads[0].logoUrl, '', 'saveTenant must receive logoUrl: ""');
          assert.equal(putBrandingBodies.length, 1);
          assert.equal(putBrandingBodies[0].logoUrl, '', 'PUT /api/tenants/branding must receive logoUrl: ""');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          saveTenant: async (_tenantId, data) => {
            savedTenantPayloads.push(data);
          },
          profileOverrides: { tenantId: 'tenant-remove-1' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('disables #tenant-custom-disclaimer for non-Enterprise plans or when whiteLabeling is false, and renders distinct Teal Lagoon vs Bio Emerald swatches', async () => {
    const nonEnterpriseTenant: Tenant = {
      id: 'tenant-starter-1',
      name: 'Starter Valuers',
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      maxUsers: 5,
      currentUsers: 1,
      status: 'active',
      tier: 'pilot',
      themeAccent: 'teal',
      whiteLabeling: false,
    };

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
            branding: {
              agencyName: 'Starter Valuers',
              themeAccent: 'teal',
              primaryColorHex: '#0d9488',
              whiteLabeling: false,
            },
            isDefault: false,
            enterpriseEligible: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
    }) as typeof fetch;

    try {
      await withTenantSettingsDom(
        nonEnterpriseTenant,
        async ({ container }) => {
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.ok(disclaimerEl, '#tenant-custom-disclaimer must render');
          assert.equal(disclaimerEl.disabled, true, 'disclaimer must be disabled when enterpriseEligible is false');
          assert.ok(
            container.textContent?.includes('Requires an active Enterprise plan'),
            'must show Enterprise plan requirement helper text'
          );

          const presetButtons = Array.from(container.querySelectorAll('button'));
          const tealBtn = presetButtons.find((b) => b.textContent?.includes('Teal Lagoon'));
          const emeraldBtn = presetButtons.find((b) => b.textContent?.includes('Bio Emerald'));
          assert.ok(tealBtn, 'Teal Lagoon preset button must render');
          assert.ok(emeraldBtn, 'Bio Emerald preset button must render');

          const tealSwatch = tealBtn.querySelector('div');
          const emeraldSwatch = emeraldBtn.querySelector('div');
          assert.ok(tealSwatch?.className.includes('bg-layer-environment'), 'Teal Lagoon must use bg-layer-environment');
          assert.ok(tealSwatch?.className.includes('border-border-default'), 'Teal Lagoon must use border-border-default');
          assert.ok(emeraldSwatch?.className.includes('bg-state-success-solid'), 'Bio Emerald must use bg-state-success-solid');
          assert.ok(emeraldSwatch?.className.includes('border-state-success-border'), 'Bio Emerald must use border-state-success-border');
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-starter-1' },
        }
      );

      // Enterprise tenant with whiteLabeling === false must also disable #tenant-custom-disclaimer until toggled on
      const enterpriseWhiteLabelOff: Tenant = {
        ...nonEnterpriseTenant,
        id: 'tenant-ent-off',
        tier: 'enterprise',
        whiteLabeling: false,
      };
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
              branding: {
                agencyName: 'Enterprise Valuers',
                themeAccent: 'teal',
                primaryColorHex: '#0d9488',
                whiteLabeling: false,
              },
              isDefault: false,
              enterpriseEligible: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
      }) as typeof fetch;

      await withTenantSettingsDom(
        enterpriseWhiteLabelOff,
        async ({ dom, container }) => {
          const disclaimerEl = container.querySelector('#tenant-custom-disclaimer') as HTMLTextAreaElement;
          assert.equal(disclaimerEl.disabled, true, 'disclaimer must be disabled when whiteLabeling is false');
          assert.ok(
            container.textContent?.includes('Enable Remove CapeWise Branding above'),
            'must show white-label enablement helper text'
          );

          const whiteLabelSwitch = container.querySelector(
            'button[aria-label="Remove CapeWise Branding"]'
          ) as HTMLButtonElement;
          await act(async () => {
            whiteLabelSwitch.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await flushMicrotasks();
          });

          assert.equal(
            disclaimerEl.disabled,
            false,
            'disclaimer must become enabled when Enterprise admin enables whiteLabeling'
          );
        },
        {
          initialEntry: '/app/settings?tab=customization',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-ent-off' },
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('persists Billing Profile fields (billingLegalName, billingVatNumber, billingAddress) on save', async () => {
    const savedPatches: Array<{ tenantId: string; data: Partial<Tenant> }> = [];
    const baseTenant: Tenant = {
      id: 'tenant-1',
      name: 'Cape Spatial',
      ownerId: 'user-1',
      createdAt: null,
      maxUsers: 10,
      currentUsers: 2,
      status: 'active',
      workspaceType: 'organization',
    };

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, keys: [], branding: {}, isDefault: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      await withTenantSettingsDom(
        baseTenant,
        async ({ dom, container }) => {
          const legalInput = container.querySelector('#tenant-billing-legal-name') as HTMLInputElement;
          const vatInput = container.querySelector('#tenant-billing-vat-number') as HTMLInputElement;
          const addressInput = container.querySelector('#tenant-billing-address') as HTMLTextAreaElement;
          assert.ok(legalInput && vatInput && addressInput, 'Billing profile inputs must render');

          const setInputValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
            const proto =
              el instanceof dom.window.HTMLTextAreaElement
                ? dom.window.HTMLTextAreaElement.prototype
                : dom.window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            setter?.call(el, value);
            el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
          };

          await act(async () => {
            setInputValue(legalInput, 'Cape Spatial Advisory (Pty) Ltd');
            setInputValue(vatInput, '4123456789');
            setInputValue(addressInput, '22 Loop Street, Cape Town, 8001');
          });

          const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Save Configurations')
          );
          assert.ok(saveBtn, 'Save Configurations button must be present');

          await act(async () => {
            saveBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
          });

          assert.equal(savedPatches.length, 1);
          assert.equal(savedPatches[0].data.billingLegalName, 'Cape Spatial Advisory (Pty) Ltd');
          assert.equal(savedPatches[0].data.billingVatNumber, '4123456789');
          assert.equal(savedPatches[0].data.billingAddress, '22 Loop Street, Cape Town, 8001');
        },
        {
          saveTenant: async (tenantId, data) => {
            savedPatches.push({ tenantId, data });
          },
          getIdToken: async () => null,
        }
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('passes erf and source query params to BillingPlansTab, highlights default Pro plan, and renders Return to parcel link', async () => {
    const prevFetch = globalThis.fetch;
    const { auth } = await import('@/lib/firebase');
    const prevUser = auth.currentUser;
    const tenant: Tenant = {
      id: 'tenant-billing-ctx',
      name: 'Sea Point Analysts',
      ownerId: 'user-1',
      maxUsers: 2,
      currentUsers: 1,
      status: 'active',
      createdAt: new Date().toISOString(),
    };

    try {
      (auth as any).currentUser = {
        uid: 'user-1',
        email: 'admin@firm.co.za',
        getIdToken: async () => 'test-id-token',
      };
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/billing/subscription')) {
          return new Response(
            JSON.stringify({
              subscription: {
                tenantId: 'tenant-billing-ctx',
                planId: 'free',
                status: 'active',
                currentPeriodStart: null,
                currentPeriodEnd: null,
                exportQuota: 5,
                exportsUsed: 0,
                maxUsers: 2,
                monthlyPriceZar: 0,
                cancelAtPeriodEnd: false,
              },
              seatUsage: { currentUsers: 1, maxUsers: 2 },
              pspConfigured: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.includes('/api/billing/invoices')) {
          return new Response(JSON.stringify({ invoices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ keys: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      await withTenantSettingsDom(
        tenant,
        async ({ container }) => {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
          });

          const banner = container.querySelector('[data-testid="billing-upgrade-context-banner"]');
          assert.ok(banner, 'Billing tab must display parcel and feature upgrade context banner');
          assert.match(banner.textContent || '', /Sectional Units Roster/);
          assert.match(banner.textContent || '', /Erf 1029/);

          const returnLink = container.querySelector(
            '[data-testid="billing-return-to-parcel-link"]'
          ) as HTMLAnchorElement | null;
          assert.ok(returnLink, 'Return to parcel link must render');
          assert.equal(returnLink.getAttribute('href'), '/app/map?erf=1029');

          const proCard = container.querySelector('[data-testid="plan-card-pro"]');
          assert.equal(
            proCard?.getAttribute('data-highlighted'),
            'true',
            'Known sectional-units source must default-highlight the Pro plan when ?plan= is absent'
          );
        },
        {
          initialEntry: '/app/settings?tab=billing&erf=1029&source=sectional-units',
          getIdToken: async () => 'test-id-token',
          profileOverrides: { tenantId: 'tenant-billing-ctx' },
        }
      );
    } finally {
      (auth as any).currentUser = prevUser;
      globalThis.fetch = prevFetch;
    }
  });

  it('sets autocomplete="organization" on #tenant-org-name and omits autocomplete on #tenant-primary-domain', async () => {
    const tenant: Tenant = {
      id: 'tenant-autocomplete-1',
      name: 'Cape Town Property Analysts',
      primaryDomain: 'analysts.example.com',
      tier: 'standard',
      ownerId: 'user-1',
      createdAt: new Date(),
      maxUsers: 10,
      currentUsers: 1,
      status: 'active',
    };

    await withTenantSettingsDom(tenant, async ({ container }) => {
      const orgNameInput = container.querySelector<HTMLInputElement>('#tenant-org-name');
      assert.ok(orgNameInput, 'Organization Name input (#tenant-org-name) must render');
      assert.equal(
        orgNameInput.getAttribute('autocomplete'),
        'organization',
        '#tenant-org-name must emit autocomplete="organization" for WCAG 2.2 SC 1.3.5'
      );

      const primaryDomainInput = container.querySelector<HTMLInputElement>('#tenant-primary-domain');
      assert.ok(primaryDomainInput, 'Primary Sub-domain input (#tenant-primary-domain) must render');
      assert.equal(
        primaryDomainInput.getAttribute('autocomplete'),
        null,
        '#tenant-primary-domain must not emit a personal autocomplete token'
      );
    });
  });
});
