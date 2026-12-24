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
import { TenantSettingsPage } from '@/pages/app/TenantSettingsPage';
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

async function withTenantSettingsDom(
  tenant: Tenant,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/settings',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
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
            { initialEntries: ['/app/settings'] },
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
    // Flush async loadTenant microtask
    await act(async () => {
      await Promise.resolve();
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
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

  it('shows the Billing & Plans tab for non-admin standard_user members', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/settings',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
    const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
    const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
    (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    (globalThis as Record<string, unknown>).requestAnimationFrame =
      dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
    (globalThis as Record<string, unknown>).cancelAnimationFrame =
      dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const standardUserProfile: ProfileContextValue = {
      ...mockProfileValue,
      profile: {
        ...mockProfileValue.profile!,
        role: 'standard_user',
      },
      isAdmin: false,
      isTenantAdmin: false,
      browseMode: 'general',
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: null, hasPermission: () => false } as any },
            React.createElement(
              ProfileContext.Provider,
              { value: standardUserProfile },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/settings'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/settings',
                    element: React.createElement(TenantSettingsPage, {
                      loadTenant: async () => ({
                        id: 'tenant-1',
                        name: 'Cape Analysts',
                        ownerId: 'owner-1',
                        createdAt: null,
                        maxUsers: 15,
                        currentUsers: 4,
                        status: 'active' as const,
                      }),
                    }),
                  })
                )
              )
            )
          )
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      const billingTab = container.querySelector('[data-testid="settings-tab-billing"]');
      assert.ok(billingTab, 'Non-admin standard_user must see the Billing & Plans tab');
      assert.ok(
        !(container.textContent ?? '').includes('manage_billing'),
        'Must not expose raw manage_billing text'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
      (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
      (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
      (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
