/**
 * ============================================================
 * FILE: src/pages/admin/__tests__/WorkspacesPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying role-scoped Firestore reads, canonical currentUsers/
 *   maxUsers seat fields, honest loading/empty/error states, status badges,
 *   optional metadata omission, and string-backed seat modal validation in
 *   WorkspacesPage.
 *
 * RESPONSIBILITIES:
 *   - Verify tenant_admin executes single-document getTenantById and never lists all tenants
 *   - Verify super_admin lists all tenants and renders empty state when none exist
 *   - Verify standard_user sees restricted notice with zero Firestore reads
 *   - Verify read errors show an error banner with a working Retry button and zero fake data
 *   - Verify seat modal allows clearing/retyping, validates >= currentUsers, writes maxUsers,
 *     and keeps modal open with unchanged table counts + destructive toast on write failure
 *   - Verify status badges distinguish active vs suspended and guard zero maxUsers math
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/pages/admin/WorkspacesPage.tsx (auto-discovered by
 *   npm run test:discover).
 *
 * KEY ELEMENTS:
 *   - WorkspacesPage, WorkspacesFirestoreAdapter, mapTenantDocToWorkspace,
 *     calculateUtilizationPercent
 *   - AuthContext, ProfileContext, useToast
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/pages/admin/WorkspacesPage, @/contexts/AuthContext, @/contexts/useProfile,
 *     @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: mocked AuthContext, ProfileContext, and injected WorkspacesFirestoreAdapter
 *   Output: DOM assertions and adapter call assertions across all admin scenarios
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive unit tests for role-scoped reads and canonical
 *     seat allocation persistence on WorkspacesPage.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { WorkspacesFirestoreAdapter } from '../WorkspacesPage';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { useToast } from '@/components/ui/useToast';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/workspaces',
  });
  const g = globalThis as Record<string, unknown>;
  const domGlobals = [
    'window',
    'document',
    'localStorage',
    'EventTarget',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'CustomEvent',
    'NodeFilter',
    'Element',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'SVGElement',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const prev: Record<string, unknown> = {
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    ResizeObserver: g.ResizeObserver,
  };

  for (const key of domGlobals) {
    prev[key] = g[key];
    g[key] = (dom.window as unknown as Record<string, unknown>)[key];
  }
  g.window = dom.window;
  g.document = dom.window.document;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ??
    ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  if (!dom.window.ResizeObserver) {
    const ResizeObserverStub = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    (dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub;
    g.ResizeObserver = ResizeObserverStub;
  }

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const key of domGlobals) {
        g[key] = prev[key];
      }
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      g.ResizeObserver = prev.ResizeObserver;
      dom.window.close();
    },
  };
}

function makeAuthValue(role: 'super_admin' | 'tenant_admin' | 'standard_user', tenantId?: string) {
  return {
    user: { uid: `uid-${role}` } as never,
    claims: { role, ...(tenantId ? { tenantId } : {}) },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as never),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => role === 'super_admin',
    hasPermission: () => role !== 'standard_user',
    role,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeProfileValue(
  role: 'super_admin' | 'tenant_admin' | 'standard_user',
  tenantId?: string
): ProfileContextValue {
  return {
    profile: {
      uid: `uid-${role}`,
      fullName: 'Test Operator',
      role,
      tenantId,
      tenantName: 'Test Org',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid',
      theme: 'analyst-neutral',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: role === 'super_admin' || role === 'tenant_admin',
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'tenant_admin',
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

interface CapturedToast {
  title?: unknown;
  description?: unknown;
  variant?: unknown;
}

const ToastObserver: React.FC<{ onChange: (toasts: CapturedToast[]) => void }> = ({ onChange }) => {
  const { toasts } = useToast();
  React.useEffect(() => {
    onChange(toasts.map((t) => ({ title: t.title, description: t.description, variant: t.variant })));
  }, [toasts, onChange]);
  return null;
};

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const win = input.ownerDocument.defaultView!;
  const descriptor = Object.getOwnPropertyDescriptor(
    win.HTMLInputElement.prototype,
    'value'
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
}

describe('WorkspacesPage helpers', () => {
  it('guards utilization percentage against zero or negative maxUsers', async () => {
    const domEnv = setupDom();
    try {
      const { calculateUtilizationPercent } = await import('../WorkspacesPage');
      assert.equal(calculateUtilizationPercent(0, 0), 0);
      assert.equal(calculateUtilizationPercent(4, 0), 0);
      assert.equal(calculateUtilizationPercent(4, -2), 0);
      assert.equal(calculateUtilizationPercent(3, 10), 30);
    } finally {
      domEnv.cleanup();
    }
  });

  it('maps canonical Tenant fields and omits absent optional tier/contactEmail', async () => {
    const domEnv = setupDom();
    try {
      const { mapTenantDocToWorkspace } = await import('../WorkspacesPage');
      const mapped = mapTenantDocToWorkspace('tenant-1', {
        name: 'Cape Spatial Lab',
        currentUsers: 4,
        maxUsers: 12,
        status: 'suspended',
      });

      assert.equal(mapped.id, 'tenant-1');
      assert.equal(mapped.name, 'Cape Spatial Lab');
      assert.equal(mapped.currentUsers, 4);
      assert.equal(mapped.maxUsers, 12);
      assert.equal(mapped.status, 'suspended');
      assert.equal('tier' in mapped, false);
      assert.equal('contactEmail' in mapped, false);
    } finally {
      domEnv.cleanup();
    }
  });
});

describe('WorkspacesPage — role-scoped reads and seat allocation', () => {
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

  async function renderPage(
    role: 'super_admin' | 'tenant_admin' | 'standard_user',
    tenantId: string | undefined,
    firestoreAdapter: WorkspacesFirestoreAdapter
  ) {
    env = setupDom();
    const capturedToasts: CapturedToast[] = [];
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

    await act(async () => {
      root.render(
        <AuthContext.Provider value={makeAuthValue(role, tenantId)}>
          <ProfileContext.Provider value={makeProfileValue(role, tenantId)}>
            <ToastObserver
              onChange={(items) => {
                capturedToasts.length = 0;
                capturedToasts.push(...items);
              }}
            />
            <WorkspacesPage firestoreAdapter={firestoreAdapter} />
          </ProfileContext.Provider>
        </AuthContext.Provider>
      );
    });

    // Flush microtasks for async loadWorkspaces
    await act(async () => {
      await Promise.resolve();
    });

    return {
      body: env.dom.window.document.body,
      capturedToasts,
    };
  }

  it('tenant_admin calls getTenantById only, never lists all tenants, and renders canonical seats', async () => {
    let listAllCalls = 0;
    const requestedIds: string[] = [];

    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        listAllCalls += 1;
        return [];
      },
      async getTenantById(id) {
        requestedIds.push(id);
        return {
          id,
          data: {
            name: 'False Bay Urban Planners',
            currentUsers: 6,
            maxUsers: 15,
            status: 'active',
          },
        };
      },
      async updateTenantSeatCap() {},
    };

    const { body } = await renderPage('tenant_admin', 'tenant-false-bay', adapter);
    const text = body.textContent ?? '';

    assert.equal(listAllCalls, 0, 'tenant_admin must never call listAllTenants');
    assert.deepEqual(requestedIds, ['tenant-false-bay']);
    assert.ok(text.includes('False Bay Urban Planners'));
    assert.ok(text.includes('6 / 15 seats'));
    assert.ok(text.includes('40%'));
    assert.ok(!text.includes('City of Cape Town - Spatial Planning Directorate'));
    assert.ok(!text.includes('admin@workspace.co.za'));
    assert.ok(!text.includes('Subscription Tier'), 'must omit tier column when absent');
    assert.ok(!text.includes('Contact Email'), 'must omit contact email column when absent');
  });

  it('super_admin lists all tenants, renders active and suspended badges, and guards 0 maxUsers', async () => {
    let listAllCalls = 0;
    let getByIdCalls = 0;

    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        listAllCalls += 1;
        return [
          {
            id: 't-active',
            data: {
              name: 'Atlantic Seaboard Advisory',
              currentUsers: 5,
              maxUsers: 10,
              status: 'active',
              tier: 'enterprise',
              contactEmail: 'ops@atlantic.co.za',
            },
          },
          {
            id: 't-suspended',
            data: {
              name: 'Helderberg Valuers',
              currentUsers: 0,
              maxUsers: 0,
              status: 'suspended',
            },
          },
        ];
      },
      async getTenantById() {
        getByIdCalls += 1;
        return null;
      },
      async updateTenantSeatCap() {},
    };

    const { body } = await renderPage('super_admin', 't-active', adapter);
    const text = body.textContent ?? '';

    assert.equal(listAllCalls, 1);
    assert.equal(getByIdCalls, 0);
    assert.ok(text.includes('Atlantic Seaboard Advisory'));
    assert.ok(text.includes('Helderberg Valuers'));
    assert.ok(text.includes('enterprise'));
    assert.ok(text.includes('ops@atlantic.co.za'));
    assert.ok(text.includes('Active'));
    assert.ok(text.includes('Suspended'));
    assert.ok(text.includes('0 / 0 seats'));
    assert.ok(text.includes('0%'));
    assert.ok(!text.includes('NaN'));
    assert.ok(!text.includes('Infinity'));
  });

  it('super_admin displays an empty state when the tenants collection has no documents', async () => {
    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        return [];
      },
      async getTenantById() {
        return null;
      },
      async updateTenantSeatCap() {},
    };

    const { body } = await renderPage('super_admin', undefined, adapter);
    const text = body.textContent ?? '';

    assert.ok(text.includes('No workspaces found'));
    assert.ok(!text.includes('City of Cape Town - Spatial Planning Directorate'));
    assert.ok(!text.includes('Apex Commercial Property Development'));
    assert.ok(!text.includes('Table Bay Chartered Property Valuers'));
  });

  it('standard_user is blocked and triggers zero Firestore reads', async () => {
    let readCalls = 0;
    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        readCalls += 1;
        return [];
      },
      async getTenantById() {
        readCalls += 1;
        return null;
      },
      async updateTenantSeatCap() {},
    };

    const { body } = await renderPage('standard_user', 't-1', adapter);
    const text = body.textContent ?? '';

    assert.equal(readCalls, 0);
    assert.ok(text.includes('Workspace Administration Restricted'));
  });

  it('read failure displays an error banner with working Retry and zero fake organizations', async () => {
    let attempts = 0;
    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        return [];
      },
      async getTenantById(id) {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Permission denied while reading tenant');
        }
        return {
          id,
          data: {
            name: 'Recovered Workspace',
            currentUsers: 2,
            maxUsers: 8,
            status: 'active',
          },
        };
      },
      async updateTenantSeatCap() {},
    };

    const { body } = await renderPage('tenant_admin', 't-recover', adapter);
    const alert = body.querySelector('[role="alert"]');
    assert.ok(alert, 'error banner with role="alert" must render on read failure');
    assert.ok((alert.textContent ?? '').includes('Permission denied while reading tenant'));
    assert.ok(!(body.textContent ?? '').includes('City of Cape Town - Spatial Planning Directorate'));

    const retryButton = Array.from(body.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find((b) =>
      (b.textContent ?? '').includes('Retry')
    );
    assert.ok(retryButton, 'Retry button must be present in error banner');

    await act(async () => {
      retryButton.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    assert.equal(attempts, 2);
    assert.ok((body.textContent ?? '').includes('Recovered Workspace'));
    assert.ok((body.textContent ?? '').includes('2 / 8 seats'));
  });

  it('seat modal allows clearing input cleanly, validates >= currentUsers, and persists maxUsers', async () => {
    const writes: Array<{ tenantId: string; payload: { maxUsers: number; updatedAt: Date } }> = [];

    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        return [];
      },
      async getTenantById(id) {
        return {
          id,
          data: {
            name: 'Stellenbosch Estates',
            currentUsers: 4,
            maxUsers: 10,
            status: 'active',
          },
        };
      },
      async updateTenantSeatCap(tenantId, payload) {
        writes.push({ tenantId, payload });
      },
    };

    const { body, capturedToasts } = await renderPage('tenant_admin', 't-stellies', adapter);

    const openBtn = Array.from(body.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find((b) =>
      (b.textContent ?? '').includes('Allocate Seats')
    );
    assert.ok(openBtn, 'Allocate Seats button must render');

    await act(async () => {
      openBtn.click();
    });

    const input = body.querySelector('#seat-count-input') as HTMLInputElement | null;
    assert.ok(input, 'seat input must render inside dialog');
    assert.equal(input.value, '10');

    // Clear input completely — must remain empty without snapping back to currentUsers
    await act(async () => {
      setNativeInputValue(input, '');
    });
    assert.equal(input.value, '');

    const saveBtn = Array.from(body.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find((b) =>
      (b.textContent ?? '').includes('Save Allocation')
    );
    assert.ok(saveBtn);
    assert.equal(saveBtn.disabled, true, 'Save must be disabled when input is empty');

    // Enter value below currentUsers (4)
    await act(async () => {
      setNativeInputValue(input, '3');
    });
    assert.equal(saveBtn.disabled, true, 'Save must be disabled when value < currentUsers');

    // Enter valid integer >= currentUsers
    await act(async () => {
      setNativeInputValue(input, '20');
    });
    assert.equal(saveBtn.disabled, false, 'Save must be enabled when value >= currentUsers');

    await act(async () => {
      saveBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    assert.equal(writes.length, 1);
    assert.equal(writes[0].tenantId, 't-stellies');
    assert.equal(writes[0].payload.maxUsers, 20);
    assert.ok(writes[0].payload.updatedAt instanceof Date);
    assert.equal('maxSeats' in writes[0].payload, false);

    assert.ok((body.textContent ?? '').includes('4 / 20 seats'));
    assert.equal(body.querySelector('#seat-count-input'), null, 'dialog must close after successful save');
    assert.ok(
      capturedToasts.some((t) => t.title === 'Seat Allocation Updated'),
      'success toast must appear after Firestore confirms update'
    );
  });

  it('write failure keeps seat modal open, leaves table seat count unchanged, and shows destructive toast', async () => {
    const adapter: WorkspacesFirestoreAdapter = {
      async listAllTenants() {
        return [];
      },
      async getTenantById(id) {
        return {
          id,
          data: {
            name: 'Paarl Civic GIS',
            currentUsers: 5,
            maxUsers: 12,
            status: 'active',
          },
        };
      },
      async updateTenantSeatCap() {
        throw new Error('Missing or insufficient permissions');
      },
    };

    const { body, capturedToasts } = await renderPage('tenant_admin', 't-paarl', adapter);

    const openBtn = Array.from(body.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find((b) =>
      (b.textContent ?? '').includes('Allocate Seats')
    );
    assert.ok(openBtn);
    await act(async () => {
      openBtn.click();
    });

    const input = body.querySelector('#seat-count-input') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(input, '25');
    });

    const saveBtn = Array.from(body.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find((b) =>
      (b.textContent ?? '').includes('Save Allocation')
    );
    assert.ok(saveBtn);

    await act(async () => {
      saveBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Dialog must stay open
    assert.ok(body.querySelector('#seat-count-input'), 'dialog must remain open on write failure');
    // Table seat counts must remain unchanged
    assert.ok((body.textContent ?? '').includes('5 / 12 seats'));
    assert.ok(!(body.textContent ?? '').includes('5 / 25 seats'));
    // Destructive toast must be shown (and never a fake local-save toast)
    assert.ok(
      capturedToasts.some(
        (t) => t.title === 'Failed to Update Seat Allocation' && t.variant === 'destructive'
      ),
      'destructive error toast must appear on write failure'
    );
    assert.ok(
      !capturedToasts.some((t) => String(t.title ?? '').includes('(Local)')),
      'must never emit a fake local-save toast'
    );
  });
});
