/**
 * ============================================================
 * FILE: src/components/__tests__/TenantSwitcher.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantSwitcher read-only badge behavior for standard_user
 *   and tenant_admin (expanded and collapsed), removal of SYSTEM_TENANTS, and
 *   super_admin live switching with ADM-003 claim verification and rollback.
 *
 * RESPONSIBILITIES:
 *   - Verify standard_user and tenant_admin render a read-only workspace badge
 *     with verified tenant name and no interactive button/dropdown
 *   - Verify collapsed read-only badge renders without any button/listbox
 *   - Verify zero SYSTEM_TENANTS hubs appear for any role
 *   - Verify super_admin switches via requestSwitchWorkspace (not /api/onboard),
 *     verifies settled claims, and rolls back profile on claim mismatch
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite for src/components/TenantSwitcher.tsx.
 *   Runs under node:test + jsdom + react-dom/client.
 *
 * KEY ELEMENTS:
 *   - renderSwitcher helper with AuthContext + ProfileContext + WorkspaceProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/TenantSwitcher
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { TenantSwitcher, type TenantSwitcherProps } from '../TenantSwitcher';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue, type UserProfile } from '@/contexts/useProfile';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';

interface DomEnv {
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.Element = prev.Element;
      g.HTMLElement = prev.HTMLElement;
      g.SVGElement = prev.SVGElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeFakeUser(): User {
  return {
    uid: 'user-switch-1',
    email: 'operator@acme.co.za',
    displayName: 'Operator',
    getIdToken: async () => 'fake-id-token',
  } as unknown as User;
}

describe('TenantSwitcher', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  async function renderSwitcher(options: {
    role: 'super_admin' | 'tenant_admin' | 'standard_user';
    tenantId: string;
    tenantName: string;
    isCollapsed?: boolean;
    onUpdateProfile?: (updates: Partial<UserProfile>) => Promise<void>;
    props?: Omit<TenantSwitcherProps, 'isCollapsed'>;
  }) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const isSuper = options.role === 'super_admin';
    const isTenantAdmin = options.role === 'tenant_admin';

    const authValue = {
      user: makeFakeUser(),
      claims: {
        role: options.role,
        tenantId: options.tenantId,
        isSuperAdmin: isSuper,
      },
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => makeFakeUser(),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => isSuper,
      hasPermission: () => isSuper || isTenantAdmin,
      role: options.role,
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    const profileValue: ProfileContextValue = {
      profile: {
        uid: 'user-switch-1',
        fullName: 'Operator',
        role: options.role,
        tenantId: options.tenantId,
        tenantName: options.tenantName,
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 14,
        defaultBasemap: 'hybrid',
        theme: 'analyst-neutral',
      },
      loading: false,
      error: null,
      updateProfile: options.onUpdateProfile ?? (async () => {}),
      isAdmin: isSuper || isTenantAdmin,
      isSuperAdmin: isSuper,
      isTenantAdmin,
      browseMode: 'general',
      toggleBrowseMode: () => {},
      setBrowseMode: () => {},
    };

    await act(async () => {
      root.render(
        <AuthContext.Provider value={authValue}>
          <ProfileContext.Provider value={profileValue}>
            <WorkspaceProvider>
              <TenantSwitcher isCollapsed={options.isCollapsed} {...options.props} />
            </WorkspaceProvider>
          </ProfileContext.Provider>
        </AuthContext.Provider>,
      );
    });

    return env.container;
  }

  for (const role of ['standard_user', 'tenant_admin'] as const) {
    it(`renders a read-only workspace badge for ${role} in expanded sidebar without interactive dropdown`, async () => {
      let fetchedPlatformTenants = false;
      const container = await renderSwitcher({
        role,
        tenantId: 'tenant_acme_01',
        tenantName: 'Acme Property Advisory',
        isCollapsed: false,
        props: {
          fetchPlatformTenants: async () => {
            fetchedPlatformTenants = true;
            return [];
          },
        },
      });

      assert.equal(fetchedPlatformTenants, false, 'non-super-admin must not fetch platform tenants');
      assert.ok(container.querySelector('[data-testid="workspace-badge-readonly"]'));
      assert.equal(container.querySelectorAll('button').length, 0, 'read-only badge must not render buttons');
      assert.equal(container.querySelector('[aria-haspopup="listbox"]'), null);

      const text = container.textContent ?? '';
      assert.ok(text.includes('Acme Property Advisory'));
      assert.ok(text.includes('tenant_acme_01'));
      assert.ok(!text.includes('CoCT Statutory Valuation'));
      assert.ok(!text.includes('TygerValley Planning Hub'));
      assert.ok(!text.includes('Milnerton Logistics District'));
    });

    it(`renders a read-only icon badge for ${role} in collapsed sidebar`, async () => {
      const container = await renderSwitcher({
        role,
        tenantId: 'tenant_acme_01',
        tenantName: 'Acme Property Advisory',
        isCollapsed: true,
      });

      assert.ok(container.querySelector('[data-testid="workspace-badge-readonly"]'));
      assert.equal(container.querySelectorAll('button').length, 0);
      const group = container.querySelector('[role="group"]');
      assert.ok(group?.getAttribute('aria-label')?.includes('Acme Property Advisory'));
    });
  }

  it('super_admin switches workspace via dedicated switch handler and verifies settled claim', async () => {
    const switchCalls: Array<{ tenantId: string; idToken: string }> = [];
    const profileUpdates: Array<Partial<UserProfile>> = [];
    const signedTokens: string[] = [];

    const container = await renderSwitcher({
      role: 'super_admin',
      tenantId: 'tenant_alpha',
      tenantName: 'Alpha Valuers',
      onUpdateProfile: async (updates) => {
        profileUpdates.push(updates);
      },
      props: {
        fetchPlatformTenants: async () => [
          { id: 'tenant_alpha', name: 'Alpha Valuers', desc: 'Alpha workspace' },
          { id: 'tenant_beta', name: 'Beta Planners', desc: 'Beta workspace' },
        ],
        requestSwitchWorkspace: async (tenantId, idToken) => {
          switchCalls.push({ tenantId, idToken });
          return {
            success: true,
            tenantId: 'tenant_beta',
            tenantName: 'Beta Planners',
            customToken: 'minted-super-token',
          };
        },
        signInWithToken: async (token) => {
          signedTokens.push(token);
        },
        readSettledTenantClaim: async () => 'tenant_beta',
        logSwitchAudit: async () => ({ success: true }),
      },
    });

    const trigger = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    assert.ok(trigger, 'super_admin should see interactive switcher button');

    await act(async () => {
      trigger.click();
    });

    const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
    assert.equal(options.length, 2);
    assert.ok(!(container.textContent ?? '').includes('CoCT Statutory Valuation'));

    const betaOption = options.find((el) => el.textContent?.includes('Beta Planners'));
    assert.ok(betaOption);

    await act(async () => {
      betaOption.click();
    });

    assert.deepEqual(switchCalls, [{ tenantId: 'tenant_beta', idToken: 'fake-id-token' }]);
    assert.deepEqual(signedTokens, ['minted-super-token']);
    assert.deepEqual(profileUpdates, [{ tenantId: 'tenant_beta', tenantName: 'Beta Planners' }]);
    assert.equal(container.querySelector('[role="status"]'), null, 'no error card on successful switch');
  });

  it('ADM-003: rolls back profile and renders persistent error card when settled claim disagrees', async () => {
    const profileUpdates: Array<Partial<UserProfile>> = [];

    const container = await renderSwitcher({
      role: 'super_admin',
      tenantId: 'tenant_alpha',
      tenantName: 'Alpha Valuers',
      onUpdateProfile: async (updates) => {
        profileUpdates.push(updates);
      },
      props: {
        fetchPlatformTenants: async () => [
          { id: 'tenant_alpha', name: 'Alpha Valuers', desc: 'Alpha workspace' },
          { id: 'tenant_beta', name: 'Beta Planners', desc: 'Beta workspace' },
        ],
        requestSwitchWorkspace: async () => ({
          success: true,
          tenantId: 'tenant_beta',
          tenantName: 'Beta Planners',
          customToken: 'minted-super-token',
        }),
        signInWithToken: async () => {},
        // Simulate stale claim remaining on tenant_alpha
        readSettledTenantClaim: async () => 'tenant_alpha',
        logSwitchAudit: async () => ({ success: true }),
      },
    });

    const trigger = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    const betaOption = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Beta Planners'),
    ) as HTMLButtonElement;
    assert.ok(betaOption);

    await act(async () => {
      betaOption.click();
    });

    // First write moved to tenant_beta; rollback restored tenant_alpha
    assert.deepEqual(profileUpdates, [
      { tenantId: 'tenant_beta', tenantName: 'Beta Planners' },
      { tenantId: 'tenant_alpha', tenantName: 'Alpha Valuers' },
    ]);

    const errorCard = container.querySelector('[role="status"]');
    assert.ok(errorCard, 'expected persistent ADM-003 failure card');
    assert.ok((errorCard.textContent ?? '').includes('Workspace switch did not take effect'));
    assert.ok((errorCard.textContent ?? '').includes('Retry switch'));
  });
});
