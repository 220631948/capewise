/**
 * ============================================================
 * FILE: src/pages/admin/__tests__/WorkspacesPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for WorkspacesPage verifying:
 *   - Zero hardcoded Cape Town organizations on initial load or API failure
 *   - Retryable server error banner when GET /api/admin/workspaces fails
 *   - Empty state when GET /api/admin/workspaces returns []
 *   - Real active and suspended status badges and absent-by-default tier/contactEmail
 *   - String-controlled seat modal input (clearing input does not snap back to currentUsers)
 *   - Failed PATCH keeps seat modal open, preserves existing table values, and shows server error
 *   - Successful PATCH updates table from authoritative server response and closes modal
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';

function makeProfileValue(role: 'tenant_admin' | 'super_admin' | 'standard_user'): ProfileContextValue {
  return {
    profile: {
      uid: 'admin-1',
      fullName: 'Workspace Admin',
      role,
      tenantId: 'tenant-alpha',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'streets',
      theme: 'light',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: role === 'super_admin',
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'tenant_admin',
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

type AuthContextValue = NonNullable<React.ContextType<typeof AuthContext>>;

function makeAuthValue(isSuperAdmin: boolean): AuthContextValue {
  return {
    user: { uid: 'admin-1', email: 'admin@alpha.co.za' } as unknown as AuthContextValue['user'],
    claims: { role: isSuperAdmin ? 'super_admin' : 'tenant_admin', tenantId: 'tenant-alpha', superadmin: isSuperAdmin },
    loading: false,
    isAuthReady: true,
    isSuperAdmin,
    googleAccessToken: null,
    hasPermission: () => true,
    signInWithEmail: async () => {},
    signUpWithEmail: async () => {},
    signInWithGoogle: async () => {},
    logout: async () => {},
    refreshCustomClaims: async () => {},
    setGoogleAccessToken: () => {},
  } as unknown as AuthContextValue;
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function withWorkspacesDom(
  options: {
    role?: 'tenant_admin' | 'super_admin' | 'standard_user';
    mockFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/workspaces',
  });

  const globals = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: globals.window,
    document: globals.document,
    localStorage: globals.localStorage,
    IS_REACT_ACT_ENVIRONMENT: globals.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: globals.getComputedStyle,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    ResizeObserver: globals.ResizeObserver,
    NodeFilter: globals.NodeFilter,
    HTMLElement: globals.HTMLElement,
    SVGElement: globals.SVGElement,
    Element: globals.Element,
    Node: globals.Node,
    Event: globals.Event,
    EventTarget: globals.EventTarget,
    CustomEvent: globals.CustomEvent,
    MouseEvent: globals.MouseEvent,
    KeyboardEvent: globals.KeyboardEvent,
    MutationObserver: globals.MutationObserver,
    HTMLInputElement: globals.HTMLInputElement,
    HTMLButtonElement: globals.HTMLButtonElement,
    fetch: globals.fetch,
  };

  dom.window.scrollTo = () => {};
  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.localStorage = dom.window.localStorage;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  globals.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globals.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  globals.cancelAnimationFrame = (id: number) => clearTimeout(id);
  globals.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globals.NodeFilter = dom.window.NodeFilter;
  globals.HTMLElement = dom.window.HTMLElement;
  globals.SVGElement = dom.window.SVGElement;
  globals.Element = dom.window.Element;
  globals.Node = dom.window.Node;
  globals.Event = dom.window.Event;
  globals.EventTarget = dom.window.EventTarget;
  globals.CustomEvent = dom.window.CustomEvent;
  globals.MouseEvent = dom.window.MouseEvent;
  globals.KeyboardEvent = dom.window.KeyboardEvent;
  globals.MutationObserver = dom.window.MutationObserver;
  globals.HTMLInputElement = dom.window.HTMLInputElement;
  globals.HTMLButtonElement = dom.window.HTMLButtonElement;
  globals.fetch = options.mockFetch;

  const { createRoot } = await import('react-dom/client');
  const { ToastProvider } = await import('@/components/ui/Toast');
  const { WorkspacesPage } = await import('../WorkspacesPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);
  const role = options.role ?? 'tenant_admin';

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(role === 'super_admin') },
          React.createElement(
            ProfileContext.Provider,
            { value: makeProfileValue(role) },
            React.createElement(ToastProvider, null, React.createElement(WorkspacesPage)),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [k, v] of Object.entries(saved)) {
      globals[k] = v;
    }
    dom.window.close();
  }
}

function setNativeInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('WorkspacesPage', () => {
  it('renders zero hardcoded Cape Town organizations and shows retryable error banner on GET failure', async () => {
    let fetchCount = 0;
    await withWorkspacesDom(
      {
        role: 'tenant_admin',
        mockFetch: async () => {
          fetchCount += 1;
          if (fetchCount === 1) {
            return new Response(JSON.stringify({ error: 'Workspace registry unavailable' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              success: true,
              workspaces: [
                {
                  id: 'tenant-alpha',
                  name: 'Alpha Urban Planners',
                  currentUsers: 4,
                  maxUsers: 10,
                  status: 'active',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      },
      async ({ container }) => {
        await flushMicrotasks();

        const text = container.textContent ?? '';
        assert.equal(text.includes('City of Cape Town - Spatial Planning Directorate'), false);
        assert.equal(text.includes('Apex Commercial Property Development'), false);
        assert.equal(text.includes('Table Bay Chartered Property Valuers'), false);
        assert.ok(text.includes('Workspace registry unavailable'), 'Should display server error message');

        const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry'),
        );
        assert.ok(retryBtn, 'Should render a Retry button');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        assert.equal(fetchCount, 2);
        assert.ok(container.textContent?.includes('Alpha Urban Planners'));
      },
    );
  });

  it('renders empty state when GET /api/admin/workspaces returns empty list', async () => {
    await withWorkspacesDom(
      {
        role: 'tenant_admin',
        mockFetch: async () =>
          new Response(JSON.stringify({ success: true, workspaces: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      },
      async ({ container }) => {
        await flushMicrotasks();
        const text = container.textContent ?? '';
        assert.ok(text.includes('No workspaces found'));
        assert.equal(text.includes('City of Cape Town'), false);
      },
    );
  });

  it('renders real active and suspended badges, supports clearing seat input, and handles PATCH errors and success', async () => {
    let patchCalls = 0;
    await withWorkspacesDom(
      {
        role: 'super_admin',
        mockFetch: async (input, init) => {
          const url = String(input);
          if (url.endsWith('/api/admin/workspaces') && (!init?.method || init.method === 'GET')) {
            return new Response(
              JSON.stringify({
                success: true,
                workspaces: [
                  {
                    id: 'tenant-alpha',
                    name: 'Alpha Urban Planners',
                    currentUsers: 4,
                    maxUsers: 10,
                    status: 'active',
                    tier: 'enterprise',
                    contactEmail: 'ops@alpha.co.za',
                  },
                  {
                    id: 'tenant-beta',
                    name: 'Beta Valuers',
                    currentUsers: 2,
                    maxUsers: 5,
                    status: 'suspended',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          if (url.includes('/api/admin/workspaces/tenant-alpha/seats') && init?.method === 'PATCH') {
            patchCalls += 1;
            if (patchCalls === 1) {
              return new Response(
                JSON.stringify({
                  error: 'Cannot set maximum seats (4) below currently active members (5).',
                  code: 'SEAT_COUNT_BELOW_ACTIVE',
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return new Response(
              JSON.stringify({
                success: true,
                workspace: {
                  id: 'tenant-alpha',
                  name: 'Alpha Urban Planners',
                  currentUsers: 4,
                  maxUsers: 18,
                  status: 'active',
                  tier: 'enterprise',
                  contactEmail: 'ops@alpha.co.za',
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        },
      },
      async ({ dom, container }) => {
        await flushMicrotasks();

        const tableText = container.textContent ?? '';
        assert.ok(tableText.includes('Active'), 'Should show Active badge');
        assert.ok(tableText.includes('Suspended'), 'Should show Suspended badge');
        assert.equal(tableText.includes('admin@workspace.co.za'), false, 'Must not fabricate email');

        // Open seat modal for tenant-alpha
        const allocateButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
          b.textContent?.includes('Allocate Seats'),
        );
        assert.equal(allocateButtons.length, 2);

        await act(async () => {
          allocateButtons[0].click();
        });
        await flushMicrotasks();

        const input = dom.window.document.getElementById('seat-count-input') as HTMLInputElement | null;
        assert.ok(input, 'Seat count input should be visible in modal');
        assert.equal(input.value, '10');

        // Clearing input must stay '' and NOT snap back to currentUsers (4)
        await act(async () => {
          setNativeInputValue(dom, input, '');
        });
        assert.equal(input.value, '', 'Clearing seat input must not snap back to currentUsers');

        // Retype 4 and submit -> server rejects with 409 (concurrent invite)
        await act(async () => {
          setNativeInputValue(dom, input, '4');
        });
        const saveBtn = Array.from(
          dom.window.document.querySelectorAll('button') as Iterable<HTMLButtonElement>,
        ).find((b) => b.textContent?.includes('Save Allocation'));
        assert.ok(saveBtn, 'Save Allocation button should exist');

        await act(async () => {
          saveBtn.click();
        });
        await flushMicrotasks();

        // Modal must stay open, show exact server error, and preserve 4 / 10 seats in table
        assert.ok(
          dom.window.document.getElementById('seat-count-input'),
          'Modal must remain open after failed PATCH',
        );
        assert.ok(
          dom.window.document.body.textContent?.includes(
            'Cannot set maximum seats (4) below currently active members (5).',
          ),
          'Modal must display exact server error message',
        );
        assert.ok(
          container.textContent?.includes('4 / 10 seats'),
          'Table values must remain unchanged after failed PATCH',
        );

        // Retype 18 and submit -> succeeds, updates table, closes modal
        const inputAfterErr = dom.window.document.getElementById('seat-count-input') as HTMLInputElement;
        await act(async () => {
          setNativeInputValue(dom, inputAfterErr, '18');
        });
        const saveBtn2 = Array.from(
          dom.window.document.querySelectorAll('button') as Iterable<HTMLButtonElement>,
        ).find((b) => b.textContent?.includes('Save Allocation'))!;
        await act(async () => {
          saveBtn2.click();
        });
        await flushMicrotasks();

        assert.equal(
          dom.window.document.getElementById('seat-count-input'),
          null,
          'Modal should close on successful PATCH',
        );
        assert.ok(
          container.textContent?.includes('4 / 18 seats'),
          'Table should reflect authoritative updated maxUsers from server',
        );
      },
    );
  });
});
