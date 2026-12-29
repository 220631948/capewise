/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantUserRolePage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantUserRolePage verifying canonical role resolution
 *   (tenant_admin, standard_user, and custom roles), effective permissions
 *   preview, hiding super_admin from tenant_admin callers, and calling
 *   saveMemberRole on submit.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { TenantRole } from '@/lib/tenancy';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement('div', { 'data-testid': 'location-probe' }, loc.pathname);
}

function makeProfileValue(role: string): ProfileContextValue {
  return {
    profile: {
      uid: 'admin-1',
      fullName: 'Workspace Admin',
      role,
      tenantId: 'tenant-1',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'streets',
      theme: 'light',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: role === 'tenant_admin' || role === 'super_admin',
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'tenant_admin',
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

async function withDom(
  options: {
    initialEntry: string;
    callerRole: string;
    users: any[];
    roles: TenantRole[];
    saveMemberRole: (userId: string, newRole: string, crudPermissions?: string[], tenantId?: string) => Promise<void>;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialEntry}`,
  });

  const saved: Record<string, unknown> = {};
  const keys = [
    'window', 'document', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event',
    'EventTarget', 'CustomEvent', 'MouseEvent', 'HTMLButtonElement',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  for (const k of keys) saved[k] = (globalThis as Record<string, unknown>)[k];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { TenantUserRolePage } = await import('../TenantUserRolePage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: makeProfileValue(options.callerRole) },
          React.createElement(
            MemoryRouter,
            { initialEntries: [options.initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/team/:uid/edit',
                element: React.createElement(TenantUserRolePage, {
                  loadUsers: async () => options.users,
                  loadRoles: async () => options.roles,
                  saveMemberRole: options.saveMemberRole,
                }),
              }),
              React.createElement(Route, {
                path: '/app/team',
                element: React.createElement(LocationProbe),
              })
            )
          )
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const k of keys) {
      if (saved[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = saved[k];
    }
    dom.window.close();
  }
}

describe('TenantUserRolePage', () => {
  it('resolves canonical standard_user role, previews effective permissions, and saves updated tenant_admin role', async () => {
    const calls: Array<{ userId: string; newRole: string; crud?: string[]; tenantId?: string }> = [];

    await withDom(
      {
        initialEntry: '/app/team/member-2/edit',
        callerRole: 'tenant_admin',
        users: [
          {
            uid: 'member-2',
            fullName: 'Ada Analyst',
            email: 'ada@acme.test',
            role: 'standard_user',
            tenantId: 'tenant-1',
            crudPermissions: ['read:parcels'],
          },
        ],
        roles: [
          // Legacy fallback roles from Firestore should be reconciled with canonical tiers
          {
            id: 'role-surveyor',
            name: 'Field Surveyor',
            description: 'Custom field survey access',
            permissions: ['read_map', 'create_annotations'],
            color: 'bg-primary-100',
            isSystem: false,
          },
        ],
        saveMemberRole: async (userId, newRole, crud, tenantId) => {
          calls.push({ userId, newRole, crud, tenantId });
        },
      },
      async ({ container }) => {
        const text = container.textContent || '';
        assert.match(text, /Ada Analyst/);
        // activeRoleConfig must resolve — no "Select a valid role" fallback
        assert.doesNotMatch(text, /Select a valid role to see permissions/);
        assert.match(text, /Standard User/);
        assert.match(text, /read_map/);
        // tenant_admin should not see Super Admin as an assignable option
        assert.doesNotMatch(text, /Super Admin/);

        const buttons = Array.from(container.querySelectorAll('button'));
        const tenantAdminBtn = buttons.find((b) => b.textContent?.includes('Tenant Admin'));
        assert.ok(tenantAdminBtn, 'Tenant Admin role option should be rendered');

        await act(async () => {
          tenantAdminBtn.click();
        });

        assert.match(container.textContent || '', /manage_users/);

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save Assignments')
        );
        assert.ok(saveBtn, 'Save Assignments button should render');

        await act(async () => {
          saveBtn.click();
        });

        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0], {
          userId: 'member-2',
          newRole: 'tenant_admin',
          crud: ['read:parcels'],
          tenantId: 'tenant-1',
        });
        assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/team');
      }
    );
  });
});
