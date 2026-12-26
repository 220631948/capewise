/**
 * ============================================================
 * FILE: src/pages/admin/__tests__/WorkspacesPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for WorkspacesPage role-scoped reads, PLAN_CATALOG/maxUsers
 *   alignment, tenant_admin billing link, super_admin audited seat override,
 *   and real loading/empty/error/restricted states.
 *
 * RESPONSIBILITIES:
 *   - Verify zero fabricated organizations render for any role
 *   - Verify tenant_admin fetches only their own tenants/{tenantId} document
 *     and sees a direct link to /app/settings?tab=billing (no seat modal)
 *   - Verify super_admin lists live workspaces, persists maxUsers overrides,
 *     and surfaces real failure messages (never "Seat Allocation Saved (Local)")
 *   - Verify standard_user sees restricted notice with zero DB reads
 *   - Verify PLAN_CATALOG and maxUsers normalization across all plan tiers
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite for src/pages/admin/WorkspacesPage.tsx.
 *   Runs under node:test + jsdom + react-dom/client.
 *
 * KEY ELEMENTS:
 *   - renderWorkspacesPage helper with MemoryRouter + AuthContext + ProfileContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/admin/WorkspacesPage
 *   - @/services/billing/planCatalog
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import type { User } from 'firebase/auth';
import type {
  WorkspaceRecord,
  WorkspacesPageProps,
} from '../WorkspacesPage';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

interface DomEnv {
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/workspaces',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.EventTarget = prev.EventTarget;
      g.NodeFilter = prev.NodeFilter;
      g.Element = prev.Element;
      g.HTMLElement = prev.HTMLElement;
      g.HTMLInputElement = prev.HTMLInputElement;
      g.SVGElement = prev.SVGElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.CustomEvent = prev.CustomEvent;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.MutationObserver = prev.MutationObserver;
      g.ResizeObserver = prev.ResizeObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeFakeUser(): User {
  return {
    uid: 'user-123',
    email: 'admin@acme.co.za',
    displayName: 'Acme Admin',
    getIdToken: async () => 'fake-id-token',
  } as unknown as User;
}

describe('WorkspacesPage', () => {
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

  async function renderPage(options: {
    role: 'super_admin' | 'tenant_admin' | 'standard_user';
    tenantId?: string;
    props?: WorkspacesPageProps;
  }) {
    env = setupDom();
    const [{ createRoot }, { WorkspacesPage }] = await Promise.all([
      import('react-dom/client'),
      import('../WorkspacesPage'),
    ]);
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
        tenantId: options.tenantId ?? null,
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
        uid: 'user-123',
        fullName: 'Acme Admin',
        role: options.role,
        tenantId: options.tenantId,
        tenantName: 'Acme Property Advisory',
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 14,
        defaultBasemap: 'hybrid',
        theme: 'analyst-neutral',
      },
      loading: false,
      error: null,
      updateProfile: async () => {},
      isAdmin: isSuper || isTenantAdmin,
      isSuperAdmin: isSuper,
      isTenantAdmin,
      browseMode: 'admin',
      toggleBrowseMode: () => {},
      setBrowseMode: () => {},
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/workspaces']}>
          <AuthContext.Provider value={authValue}>
            <ProfileContext.Provider value={profileValue}>
              <WorkspacesPage {...options.props} />
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    return env.container;
  }

  it('normalizes maxUsers, currentUsers, and PLAN_CATALOG limits across all plan tiers', async () => {
    env = setupDom();
    const { normalizeWorkspaceDoc } = await import('../WorkspacesPage');
    for (const tier of ['free', 'pro', 'team', 'enterprise'] as const) {
      const normalized = normalizeWorkspaceDoc(`tenant_${tier}`, {
        name: `Workspace ${tier}`,
        planId: tier,
        currentUsers: 2,
      });
      assert.equal(normalized.planId, tier);
      assert.equal(normalized.planName, PLAN_CATALOG[tier].name);
      assert.equal(normalized.maxUsers, PLAN_CATALOG[tier].maxUsers);
      assert.equal(normalized.currentUsers, 2);
    }

    const overridden = normalizeWorkspaceDoc('tenant_custom', {
      name: 'Enterprise Override',
      planId: 'enterprise',
      maxUsers: 75,
      currentUsers: 42,
    });
    assert.equal(overridden.maxUsers, 75);
    assert.equal(overridden.currentUsers, 42);
  });

  it('tenant_admin fetches only their own tenant document, sees zero fake orgs, and gets a billing upgrade link', async () => {
    const fetchedById: string[] = [];
    let allCalled = false;

    const liveWorkspace: WorkspaceRecord = {
      id: 'tenant_acme',
      name: 'Acme Property Advisory',
      planId: 'team',
      planName: PLAN_CATALOG.team.name,
      currentUsers: 6,
      maxUsers: PLAN_CATALOG.team.maxUsers,
      adminEmail: 'admin@acme.co.za',
      createdAt: '2026-01-10T00:00:00.000Z',
      status: 'active',
    };

    const container = await renderPage({
      role: 'tenant_admin',
      tenantId: 'tenant_acme',
      props: {
        fetchWorkspaceById: async (id) => {
          fetchedById.push(id);
          return liveWorkspace;
        },
        fetchAllWorkspaces: async () => {
          allCalled = true;
          return [];
        },
      },
    });

    assert.deepEqual(fetchedById, ['tenant_acme']);
    assert.equal(allCalled, false, 'tenant_admin must never trigger a collection-wide tenant scan');

    const text = container.textContent ?? '';
    assert.ok(text.includes('Acme Property Advisory'));
    assert.ok(text.includes('6 / 15 seats'));
    assert.ok(text.includes('Team'));

    // Zero fabricated Cape Town organizations
    assert.ok(!text.includes('City of Cape Town - Spatial Planning Directorate'));
    assert.ok(!text.includes('Apex Commercial Property Development'));
    assert.ok(!text.includes('Table Bay Chartered Property Valuers'));

    // Direct upgrade link to /app/settings?tab=billing, no Allocate Seats button
    const billingLinks = Array.from(container.querySelectorAll('a')).filter(
      (a) => a.getAttribute('href') === '/app/settings?tab=billing',
    );
    assert.ok(billingLinks.length >= 1, 'expected link to /app/settings?tab=billing');
    assert.ok(!text.includes('Allocate Seats'));
    assert.ok(!text.includes('Adjust Seat Limit'));
  });

  it('standard_user sees restricted notice and triggers zero workspace fetches', async () => {
    let anyFetchCalled = false;
    const container = await renderPage({
      role: 'standard_user',
      tenantId: 'tenant_acme',
      props: {
        fetchWorkspaceById: async () => {
          anyFetchCalled = true;
          return null;
        },
        fetchAllWorkspaces: async () => {
          anyFetchCalled = true;
          return [];
        },
      },
    });

    assert.equal(anyFetchCalled, false);
    assert.ok((container.textContent ?? '').includes('Workspace Administration Restricted'));
  });

  it('renders real error state with retry when loading fails (never falls back to fake orgs)', async () => {
    let attempts = 0;
    const container = await renderPage({
      role: 'tenant_admin',
      tenantId: 'tenant_acme',
      props: {
        fetchWorkspaceById: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('Permission denied reading workspace');
          }
          return {
            id: 'tenant_acme',
            name: 'Recovered Workspace',
            planId: 'pro',
            planName: PLAN_CATALOG.pro.name,
            currentUsers: 2,
            maxUsers: PLAN_CATALOG.pro.maxUsers,
            adminEmail: 'admin@acme.co.za',
            createdAt: '',
            status: 'active',
          };
        },
      },
    });

    assert.ok((container.textContent ?? '').includes('Failed to load workspaces'));
    assert.ok((container.textContent ?? '').includes('Permission denied reading workspace'));
    assert.ok(!(container.textContent ?? '').includes('Table Bay Chartered Property Valuers'));

    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on error state');
    await act(async () => {
      retryBtn.click();
    });

    assert.equal(attempts, 2);
    assert.ok((container.textContent ?? '').includes('Recovered Workspace'));
  });

  it('super_admin lists live workspaces, persists seat overrides, and surfaces real error on failure', async () => {
    const savedCalls: Array<{ tenantId: string; maxUsers: number }> = [];
    let shouldFail = true;

    const liveWorkspaces: WorkspaceRecord[] = [
      {
        id: 'tenant_alpha',
        name: 'Alpha Valuers',
        planId: 'pro',
        planName: PLAN_CATALOG.pro.name,
        currentUsers: 3,
        maxUsers: 5,
        adminEmail: 'ops@alpha.co.za',
        createdAt: '',
        status: 'active',
      },
      {
        id: 'tenant_beta',
        name: 'Beta Planners',
        planId: 'enterprise',
        planName: PLAN_CATALOG.enterprise.name,
        currentUsers: 20,
        maxUsers: 50,
        adminEmail: 'ops@beta.co.za',
        createdAt: '',
        status: 'active',
      },
    ];

    const container = await renderPage({
      role: 'super_admin',
      tenantId: 'tenant_alpha',
      props: {
        fetchAllWorkspaces: async () => liveWorkspaces,
        saveWorkspaceSeatLimit: async (tenantId, maxUsers) => {
          savedCalls.push({ tenantId, maxUsers });
          if (shouldFail) {
            throw new Error('Server rejected seat override');
          }
          return { maxUsers };
        },
      },
    });

    assert.ok((container.textContent ?? '').includes('Alpha Valuers'));
    assert.ok((container.textContent ?? '').includes('Beta Planners'));

    const adjustButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Adjust Seat Limit'),
    );
    assert.equal(adjustButtons.length, 2);

    await act(async () => {
      adjustButtons[0].click();
    });

    const saveBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save Seat Limit'),
    );
    assert.ok(saveBtn, 'expected Save Seat Limit button in dialog');

    // First attempt fails: must surface real error and NOT fake local save
    await act(async () => {
      saveBtn.click();
    });
    assert.equal(savedCalls.length, 1);
    assert.ok((document.body.textContent ?? '').includes('Server rejected seat override'));
    assert.ok(!(document.body.textContent ?? '').includes('Seat Allocation Saved (Local)'));

    // Second attempt succeeds
    shouldFail = false;
    await act(async () => {
      saveBtn.click();
    });
    assert.equal(savedCalls.length, 2);
    assert.equal(savedCalls[1].tenantId, 'tenant_alpha');
  });
});
