/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantRbacPages.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying workspace RBAC UI alignment with Firestore rules and
 *   the canonical three-tier role taxonomy across TenantRoleEditPage,
 *   TenantUsersPage, TenantUserRolePage, and TenantPermissionsPage for both
 *   tenant_admin and super_admin roles.
 *
 * RESPONSIBILITIES:
 *   - Verify TenantRoleEditPage allows tenant_admin and super_admin to create
 *     and edit custom roles, renders "Create Role" on /app/roles/new, and keeps
 *     inputs editable after save errors while locking system roles.
 *   - Verify TenantUsersPage exposes /app/roles and invite controls to
 *     tenant_admin while gating Edit/Delete member actions to super_admin with
 *     an inline read-only notice for tenant_admin.
 *   - Verify TenantUserRolePage maps targetUser.role to canonical roles
 *     (super_admin, tenant_admin, standard_user), previews effective permissions
 *     without fallback errors, allows super_admin saves, and renders a read-only
 *     permission view for tenant_admin.
 *   - Verify TenantPermissionsPage renders all 24 canonical permissions with
 *     accurate per-role grant indicators and zero Spark Enterprise copy.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite protecting workspace RBAC UI behavior.
 *
 * KEY ELEMENTS:
 *   - withRbacDom() JSDOM test harness
 *   - Test suites for TenantRoleEditPage, TenantUsersPage, TenantUserRolePage,
 *     and TenantPermissionsPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - AuthContext, ProfileContext, ImpersonationProvider
 *   - TenantRoleEditPage, TenantUsersPage, TenantUserRolePage, TenantPermissionsPage
 *   - ALL_PERMISSIONS, PERMISSION_CATEGORIES, getCanonicalRolePermissions
 *
 * DATA FLOW:
 *   Input:  Mocked role/user loaders and Auth/Profile providers in JSDOM
 *   Output: Verified rendered controls, notices, and callback invocations
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite covering all four RBAC workspace pages.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import {
  ALL_PERMISSIONS,
  PERMISSION_CATEGORIES,
  getCanonicalRolePermissions,
  type Tenant,
  type TenantRole,
} from '@/lib/tenancy';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement('div', { 'data-testid': 'location-probe' }, `${loc.pathname}${loc.search}`);
}

function buildProfileValue(role: 'super_admin' | 'tenant_admin' | 'standard_user', uid = 'actor-1'): ProfileContextValue {
  return {
    profile: {
      uid,
      fullName: role === 'super_admin' ? 'Platform Super Admin' : role === 'tenant_admin' ? 'Workspace Admin' : 'Standard Analyst',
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
    isAdmin: role === 'super_admin' || role === 'tenant_admin',
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'tenant_admin',
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

function buildAuthValue(role: 'super_admin' | 'tenant_admin' | 'standard_user', uid = 'actor-1') {
  return {
    user: { uid, email: `${role}@capewise.test`, role },
    claims: { role, tenantId: 'tenant-1' },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as any),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => role === 'super_admin',
    hasPermission: () => true,
    role,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  } as any;
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function withRbacDom(
  options: {
    role: 'super_admin' | 'tenant_admin' | 'standard_user';
    initialEntry: string;
    element: React.ReactElement;
    routePath: string;
    actorUid?: string;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialEntry}`,
  });

  const globalsToRestore: Array<[string, unknown]> = [];
  const setGlobal = (key: string, value: unknown) => {
    globalsToRestore.push([key, (globalThis as Record<string, unknown>)[key]]);
    (globalThis as Record<string, unknown>)[key] = value;
  };

  dom.window.scrollTo = () => {};
  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('localStorage', dom.window.localStorage);
  setGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('Element', dom.window.Element);
  setGlobal('Node', dom.window.Node);
  setGlobal('NodeFilter', dom.window.NodeFilter);
  setGlobal('MutationObserver', dom.window.MutationObserver);
  setGlobal('Event', dom.window.Event);
  setGlobal('EventTarget', dom.window.EventTarget);
  setGlobal('CustomEvent', dom.window.CustomEvent);
  setGlobal('MouseEvent', dom.window.MouseEvent);
  setGlobal('KeyboardEvent', dom.window.KeyboardEvent);
  setGlobal('HTMLInputElement', dom.window.HTMLInputElement);
  setGlobal('HTMLButtonElement', dom.window.HTMLButtonElement);
  setGlobal('HTMLFormElement', dom.window.HTMLFormElement);
  setGlobal(
    'requestAnimationFrame',
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0))
  );
  setGlobal(
    'cancelAnimationFrame',
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id))
  );
  setGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const profileValue = buildProfileValue(options.role, options.actorUid);
  const authValue = buildAuthValue(options.role, options.actorUid);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: authValue },
          React.createElement(
            ProfileContext.Provider,
            { value: profileValue },
            React.createElement(
              ImpersonationProvider,
              null,
              React.createElement(
                MemoryRouter,
                { initialEntries: [options.initialEntry] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: options.routePath,
                    element: React.createElement(
                      React.Fragment,
                      null,
                      options.element,
                      React.createElement(LocationProbe)
                    ),
                  }),
                  React.createElement(Route, {
                    path: '*',
                    element: React.createElement(LocationProbe),
                  })
                )
              )
            )
          )
        )
      );
    });
    await flushMicrotasks();
    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (let i = globalsToRestore.length - 1; i >= 0; i -= 1) {
      const [key, prev] = globalsToRestore[i];
      (globalThis as Record<string, unknown>)[key] = prev;
    }
    dom.window.close();
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

describe('TenantRoleEditPage RBAC behavior', () => {
  it('allows tenant_admin to create a custom role on /app/roles/new, renders Create Role, and keeps inputs unlocked after error', async () => {
    const { TenantRoleEditPage } = await import('@/pages/app/TenantRoleEditPage');
    const createdPayloads: Array<{ tenantId: string; role: Omit<TenantRole, 'id'> }> = [];
    let shouldFailFirst = true;

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/roles/new',
        routePath: '/app/roles/new',
        element: React.createElement(TenantRoleEditPage, {
          createRole: async (tenantId, role) => {
            if (shouldFailFirst) {
              shouldFailFirst = false;
              throw new Error('Transient network error');
            }
            createdPayloads.push({ tenantId, role });
            return 'role-custom-1';
          },
        }),
      },
      async ({ container }) => {
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement | null;
        assert.ok(submitBtn, 'Expected submit button');
        assert.equal(submitBtn.textContent?.trim(), 'Create Role');
        assert.equal(submitBtn.disabled, false);

        const nameInput = container.querySelector('#role-name-input') as HTMLInputElement;
        const descInput = container.querySelector('#role-desc-input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(nameInput, 'Field Surveyor');
          setNativeInputValue(descInput, 'Collects field observations');
        });

        // First submit triggers transient error; inputs and submit button must remain enabled
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await flushMicrotasks();

        assert.match(container.textContent ?? '', /Transient network error/);
        assert.equal(nameInput.disabled, false, 'Role name input must remain editable after error on /app/roles/new');
        assert.equal(descInput.disabled, false, 'Role description input must remain editable after error on /app/roles/new');
        assert.equal(submitBtn.disabled, false, 'Submit button must remain enabled after error on /app/roles/new');

        // Second submit succeeds and navigates to /app/roles
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await flushMicrotasks();

        assert.equal(createdPayloads.length, 1);
        assert.equal(createdPayloads[0].tenantId, 'tenant-1');
        assert.equal(createdPayloads[0].role.name, 'Field Surveyor');
        assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/roles');
      }
    );
  });

  it('allows tenant_admin and super_admin to edit an existing custom role on /app/roles/:roleId/edit', async () => {
    const { TenantRoleEditPage } = await import('@/pages/app/TenantRoleEditPage');
    const existingRoles: TenantRole[] = [
      {
        id: 'role-surveyor',
        name: 'Field Surveyor',
        description: 'Field team',
        permissions: ['read_map', 'create_annotations'],
        color: 'bg-primary-100 text-primary-700 border-primary-200',
        isSystem: false,
      },
    ];

    for (const actorRole of ['tenant_admin', 'super_admin'] as const) {
      const updatedPayloads: Array<{ tenantId: string; roleId: string; data: Partial<TenantRole> }> = [];
      await withRbacDom(
        {
          role: actorRole,
          initialEntry: '/app/roles/role-surveyor/edit',
          routePath: '/app/roles/:roleId/edit',
          element: React.createElement(TenantRoleEditPage, {
            loadRoles: async () => existingRoles,
            updateRole: async (tenantId, roleId, data) => {
              updatedPayloads.push({ tenantId, roleId, data });
            },
          }),
        },
        async ({ container }) => {
          const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement | null;
          assert.ok(submitBtn, `Expected submit button for ${actorRole}`);
          assert.equal(submitBtn.textContent?.trim(), 'Save Changes');

          const nameInput = container.querySelector('#role-name-input') as HTMLInputElement;
          assert.equal(nameInput.value, 'Field Surveyor');
          assert.equal(nameInput.disabled, false);

          await act(async () => {
            setNativeInputValue(nameInput, 'Senior Field Surveyor');
          });
          const form = container.querySelector('form') as HTMLFormElement;
          await act(async () => {
            form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
          });
          await flushMicrotasks();

          assert.equal(updatedPayloads.length, 1);
          assert.equal(updatedPayloads[0].roleId, 'role-surveyor');
          assert.equal(updatedPayloads[0].data.name, 'Senior Field Surveyor');
          assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/roles');
        }
      );
    }
  });
});

describe('TenantUsersPage RBAC behavior', () => {
  const sampleTenant: Tenant = {
    id: 'tenant-1',
    name: 'Cape Town Spatial Org',
    ownerId: 'actor-1',
    createdAt: null,
    maxUsers: 10,
    currentUsers: 2,
    status: 'active',
  };

  const sampleUsers = [
    { uid: 'actor-1', fullName: 'Workspace Admin', email: 'admin@org.test', role: 'tenant_admin', tenantId: 'tenant-1' },
    { uid: 'member-2', fullName: 'Jane Analyst', email: 'jane@org.test', role: 'standard_user', tenantId: 'tenant-1' },
  ];

  it('shows roles link, invite controls, View As, and Edit (without Delete) for tenant_admin', async () => {
    const { TenantUsersPage } = await import('@/pages/app/TenantUsersPage');

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team',
        routePath: '/app/team',
        element: React.createElement(TenantUsersPage, {
          loadTenant: async () => sampleTenant,
          loadUsers: async () => sampleUsers,
        }),
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.match(text, /Define Roles & Access Models/, 'tenant_admin must see /app/roles link');
        assert.match(text, /Invite Member/, 'tenant_admin must see Invite Member button');
        assert.doesNotMatch(text, /Member Role Changes Restricted/, 'tenant_admin must not see stale read-only role notice');

        const buttons = Array.from(container.querySelectorAll('button'));
        const buttonTexts = buttons.map((b) => b.textContent?.trim() ?? '');
        assert.ok(buttonTexts.some((t) => t.startsWith('View As')), 'tenant_admin keeps View As button');
        assert.ok(buttonTexts.some((t) => t.startsWith('Edit')), 'tenant_admin must see member Edit button for same-tenant teammates');
        assert.equal(buttonTexts.some((t) => t.startsWith('Delete')), false, 'tenant_admin must not see member Delete button');
      }
    );
  });

  it('exposes Edit and Delete member actions to super_admin without the tenant_admin restriction notice', async () => {
    const { TenantUsersPage } = await import('@/pages/app/TenantUsersPage');

    await withRbacDom(
      {
        role: 'super_admin',
        initialEntry: '/app/team',
        routePath: '/app/team',
        element: React.createElement(TenantUsersPage, {
          loadTenant: async () => sampleTenant,
          loadUsers: async () => sampleUsers,
        }),
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.match(text, /Define Roles & Access Models/);
        assert.doesNotMatch(text, /Member Role Changes Restricted/);

        const buttons = Array.from(container.querySelectorAll('button'));
        const buttonTexts = buttons.map((b) => b.textContent?.trim() ?? '');
        assert.ok(buttonTexts.some((t) => t.startsWith('Edit')), 'super_admin must see member Edit button');
        assert.ok(buttonTexts.some((t) => t.startsWith('Delete')), 'super_admin must see member Delete button');
      }
    );
  });
});

describe('TenantUserRolePage RBAC behavior', () => {
  const sampleUsers = [
    {
      uid: 'member-2',
      fullName: 'Jane Analyst',
      email: 'jane@org.test',
      role: 'tenant_admin',
      tenantId: 'tenant-1',
      crudPermissions: ['read:parcels'],
    },
  ];

  it('pre-selects canonical role, previews effective permissions without fallback warning, and saves for super_admin', async () => {
    const { TenantUserRolePage } = await import('@/pages/app/TenantUserRolePage');
    const savedCalls: Array<{ uid: string; role: string; crud?: string[] }> = [];

    await withRbacDom(
      {
        role: 'super_admin',
        initialEntry: '/app/team/member-2/edit',
        routePath: '/app/team/:uid/edit',
        element: React.createElement(TenantUserRolePage, {
          loadUsers: async () => sampleUsers,
          saveMemberRole: async (uid, role, crud) => {
            savedCalls.push({ uid, role, crud });
          },
        }),
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.doesNotMatch(text, /Select a valid role to see permissions/);
        assert.match(text, /Preview of access rights granted by the Tenant Admin role/);

        const roleButtons = Array.from(container.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
        assert.equal(roleButtons.length, 3, 'Should display the 3 canonical roles');
        const tenantAdminBtn = roleButtons.find((b) => b.textContent?.includes('Tenant Admin'));
        const standardUserBtn = roleButtons.find((b) => b.textContent?.includes('Standard User'));
        assert.equal(tenantAdminBtn?.getAttribute('aria-pressed'), 'true');
        assert.equal(tenantAdminBtn?.disabled, false);

        // Switch role to Standard User and save
        await act(async () => {
          standardUserBtn?.click();
        });
        assert.equal(standardUserBtn?.getAttribute('aria-pressed'), 'true');
        assert.match(container.textContent ?? '', /Preview of access rights granted by the Standard User role/);

        const saveBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Save Assignments'
        ) as HTMLButtonElement | undefined;
        assert.ok(saveBtn, 'super_admin must see Save Assignments button');

        await act(async () => {
          saveBtn.click();
        });
        await flushMicrotasks();

        assert.equal(savedCalls.length, 1);
        assert.equal(savedCalls[0].uid, 'member-2');
        assert.equal(savedCalls[0].role, 'standard_user');
        assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/team');
      }
    );
  });

  it('allows tenant_admin to promote a same-tenant teammate while hiding the super_admin role option', async () => {
    const { TenantUserRolePage } = await import('@/pages/app/TenantUserRolePage');
    const savedCalls: Array<{ uid: string; role: string; crud?: string[] }> = [];
    const loadedTenantIds: Array<string | null | undefined> = [];

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team/member-2/edit',
        routePath: '/app/team/:uid/edit',
        element: React.createElement(TenantUserRolePage, {
          loadUsers: async (tenantId) => {
            loadedTenantIds.push(tenantId);
            return [
              {
                uid: 'member-2',
                fullName: 'Jane Analyst',
                email: 'jane@org.test',
                role: 'standard_user',
                tenantId: 'tenant-1',
                crudPermissions: ['read:parcels'],
              },
            ];
          },
          saveMemberRole: async (uid, role, crud) => {
            savedCalls.push({ uid, role, crud });
          },
        }),
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.doesNotMatch(text, /Read-Only Permission View/);
        assert.deepEqual(loadedTenantIds, ['tenant-1'], 'tenant_admin must only load same-tenant users');

        const roleButtons = Array.from(container.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
        assert.equal(roleButtons.length, 2, 'tenant_admin must see only Tenant Admin and Standard User canonical roles');
        assert.equal(
          roleButtons.some((b) => b.textContent?.includes('Super Admin')),
          false,
          'super_admin option must be hidden for tenant_admin'
        );

        const tenantAdminBtn = roleButtons.find((b) => b.textContent?.includes('Tenant Admin'));
        assert.ok(tenantAdminBtn, 'Tenant Admin role button must be visible');
        assert.equal(tenantAdminBtn.disabled, false);

        await act(async () => {
          tenantAdminBtn.click();
        });
        assert.equal(tenantAdminBtn.getAttribute('aria-pressed'), 'true');

        const saveBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Save Assignments'
        ) as HTMLButtonElement | undefined;
        assert.ok(saveBtn, 'tenant_admin must see Save Assignments button');

        await act(async () => {
          saveBtn.click();
        });
        await flushMicrotasks();

        assert.equal(savedCalls.length, 1);
        assert.equal(savedCalls[0].uid, 'member-2');
        assert.equal(savedCalls[0].role, 'tenant_admin');
        assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/team');
      }
    );
  });

  it('renders a read-only view when tenant_admin inspects a super_admin account', async () => {
    const { TenantUserRolePage } = await import('@/pages/app/TenantUserRolePage');

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team/super-1/edit',
        routePath: '/app/team/:uid/edit',
        element: React.createElement(TenantUserRolePage, {
          loadUsers: async () => [
            {
              uid: 'super-1',
              fullName: 'Platform Super Admin',
              email: 'super@org.test',
              role: 'super_admin',
              tenantId: 'tenant-1',
            },
          ],
        }),
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.match(text, /Read-Only Permission View/);
        assert.doesNotMatch(text, /Save Assignments/);

        const roleButtons = Array.from(container.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
        for (const btn of roleButtons) {
          assert.equal(btn.disabled, true, 'Role buttons must be disabled when tenant_admin views a super_admin');
        }
      }
    );
  });
});

describe('TenantPermissionsPage catalog and grant indicators', () => {
  it('renders all 24 canonical permissions with accurate grant counts and zero Spark Enterprise copy across roles', async () => {
    const { TenantPermissionsPage } = await import('@/pages/app/TenantPermissionsPage');
    assert.equal(ALL_PERMISSIONS.length, 24, 'Shared catalog must contain exactly 24 canonical permissions');
    assert.equal(
      PERMISSION_CATEGORIES.reduce((sum, cat) => sum + cat.permissions.length, 0),
      24
    );

    for (const role of ['standard_user', 'tenant_admin', 'super_admin'] as const) {
      const expectedGranted = getCanonicalRolePermissions(role).length;
      const expectedNotGranted = ALL_PERMISSIONS.length - expectedGranted;

      await withRbacDom(
        {
          role,
          initialEntry: '/app/permissions',
          routePath: '/app/permissions',
          element: React.createElement(TenantPermissionsPage),
        },
        async ({ container }) => {
          const text = container.textContent ?? '';
          assert.doesNotMatch(text, /Spark Enterprise/i, 'Spark Enterprise copy must be removed');
          assert.match(text, new RegExp(`${expectedGranted} / 24 granted`));

          for (const perm of ALL_PERMISSIONS) {
            assert.ok(text.includes(perm.id), `Missing canonical permission id ${perm.id}`);
          }

          const badges = Array.from(container.querySelectorAll('span')).map((el) => el.textContent?.trim());
          const grantedCount = badges.filter((t) => t === 'Granted').length;
          const notGrantedCount = badges.filter((t) => t === 'Not granted').length;
          assert.equal(grantedCount, expectedGranted, `Unexpected Granted badge count for ${role}`);
          assert.equal(notGrantedCount, expectedNotGranted, `Unexpected Not granted badge count for ${role}`);
        }
      );
    }
  });
});

describe('Canonical and custom role merging & resilient error recovery', () => {
  const customSurveyorRole: TenantRole = {
    id: 'role-surveyor',
    name: 'Field Surveyor',
    description: 'Collects cadastral observations in the field',
    permissions: ['read_map', 'create_annotations', 'read:parcels'],
    color: 'bg-primary-tint-strong text-fg-primary-tint border-primary-tint',
    isSystem: false,
  };

  it('mergeCanonicalAndCustomRoles returns canonical system roles merged with custom roles and excludes legacy fallbacks', async () => {
    const { buildCanonicalSystemTenantRoles, mergeCanonicalAndCustomRoles } = await import('@/lib/tenancy');
    const canonical = buildCanonicalSystemTenantRoles();
    assert.deepEqual(
      canonical.map((r) => r.id),
      ['super_admin', 'tenant_admin', 'standard_user']
    );

    const merged = mergeCanonicalAndCustomRoles([
      {
        id: 'owner',
        name: 'Owner',
        description: 'Legacy system owner',
        permissions: ['read_map'],
        color: '',
        isSystem: true,
      },
      customSurveyorRole,
    ]);
    assert.deepEqual(
      merged.map((r) => r.id),
      ['super_admin', 'tenant_admin', 'standard_user', 'role-surveyor']
    );
    assert.equal(merged.find((r) => r.id === 'role-surveyor')?.isSystem, false);
  });

  it('TenantRolesPage reports accurate member counts for canonical and custom roles and recovers via Retry on fetch failure', async () => {
    const { TenantRolesPage } = await import('@/pages/app/TenantRolesPage');
    const { mergeCanonicalAndCustomRoles } = await import('@/lib/tenancy');
    let failFirst = true;

    const rolesFixture = mergeCanonicalAndCustomRoles([customSurveyorRole]);
    const usersFixture = [
      { uid: 'u-1', fullName: 'Admin One', email: 'admin@org.test', role: 'tenant_admin' },
      { uid: 'u-2', fullName: 'Analyst One', email: 'analyst@org.test', role: 'standard_user' },
      { uid: 'u-3', fullName: 'Analyst Two', email: 'analyst2@org.test', role: 'standard_user' },
      {
        uid: 'u-4',
        fullName: 'Surveyor One',
        email: 'surveyor@org.test',
        role: 'standard_user',
        customRoleId: 'role-surveyor',
        customRoleName: 'Field Surveyor',
      },
    ];

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/roles',
        routePath: '/app/roles',
        element: React.createElement(TenantRolesPage, {
          loadRoles: async () => {
            if (failFirst) {
              failFirst = false;
              throw new Error('Firestore roles read failed');
            }
            return rolesFixture;
          },
          loadUsers: async () => usersFixture,
        }),
      },
      async ({ container }) => {
        // Spinner must clear and show inline error with Retry button
        assert.equal(container.querySelector('#roles-loading'), null, 'Loading spinner must clear on error');
        assert.match(container.textContent ?? '', /Firestore roles read failed/);

        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry'
        ) as HTMLButtonElement | undefined;
        assert.ok(retryBtn, 'Expected Retry button on load failure');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        const text = container.textContent ?? '';
        assert.doesNotMatch(text, /Firestore roles read failed/);
        assert.match(text, /Tenant Admin\s*1 assigned/);
        assert.match(text, /Standard User\s*2 assigned/);
        assert.match(text, /Field Surveyor\s*1 assigned/);
      }
    );
  });

  it('TenantUsersPage clears loading spinner on fetch error and recovers via Retry', async () => {
    const { TenantUsersPage } = await import('@/pages/app/TenantUsersPage');
    let failFirst = true;

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team',
        routePath: '/app/team',
        element: React.createElement(TenantUsersPage, {
          loadTenant: async () => ({
            id: 'tenant-1',
            name: 'Cape Town Org',
            ownerId: 'actor-1',
            createdAt: null,
            maxUsers: 10,
            currentUsers: 1,
            status: 'active' as const,
          }),
          loadUsers: async () => {
            if (failFirst) {
              failFirst = false;
              throw new Error('Network unreachable');
            }
            return [
              {
                uid: 'member-custom',
                fullName: 'Field Rep',
                email: 'field@org.test',
                role: 'standard_user',
                customRoleId: 'role-surveyor',
                customRoleName: 'Field Surveyor',
              },
            ];
          },
        }),
      },
      async ({ container }) => {
        assert.equal(container.querySelector('#tenant-users-loading'), null, 'Loading spinner must clear on error');
        assert.match(container.textContent ?? '', /Network unreachable/);

        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry'
        ) as HTMLButtonElement | undefined;
        assert.ok(retryBtn, 'Expected Retry button on TenantUsersPage error');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        const text = container.textContent ?? '';
        assert.doesNotMatch(text, /Network unreachable/);
        assert.match(text, /Field Rep/);
        assert.match(text, /Field Surveyor/);
      }
    );
  });

  it('TenantAddUserPage preselects standard_user, hides super_admin for tenant_admin, supports custom roles, confirms server role name, and recovers from role load errors', async () => {
    const { TenantAddUserPage } = await import('@/pages/app/TenantAddUserPage');
    const { mergeCanonicalAndCustomRoles } = await import('@/lib/tenancy');
    let failFirst = true;
    const submitted: Array<{ tenantId: string; email: string; role: string }> = [];

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team/invite',
        routePath: '/app/team/invite',
        element: React.createElement(TenantAddUserPage, {
          loadRoles: async () => {
            if (failFirst) {
              failFirst = false;
              throw new Error('Roles subcollection offline');
            }
            return mergeCanonicalAndCustomRoles([customSurveyorRole]);
          },
          inviteMember: async (tenantId, email, role) => {
            submitted.push({ tenantId, email, role });
            return {
              success: true,
              inviteCode: 'INV-CUSTOM123456',
              claimUrl: 'https://capewise.test/join?invite=INV-CUSTOM123456',
              emailDispatched: true,
              role: 'standard_user',
              roleName: 'Field Surveyor',
              customRoleId: 'role-surveyor',
              customRoleName: 'Field Surveyor',
            };
          },
        }),
      },
      async ({ container }) => {
        // Error recovery via Retry
        assert.match(container.textContent ?? '', /Roles subcollection offline/);
        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry'
        ) as HTMLButtonElement | undefined;
        assert.ok(retryBtn, 'Expected Retry button on role fetch error');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        const radios = Array.from(container.querySelectorAll('input[type="radio"][name="role"]')) as HTMLInputElement[];
        const radioValues = radios.map((r) => r.value);
        assert.equal(radioValues.includes('super_admin'), false, 'tenant_admin must not see super_admin option');
        assert.equal(radioValues.includes('tenant_admin'), true);
        assert.equal(radioValues.includes('standard_user'), true);
        assert.equal(radioValues.includes('role-surveyor'), true);

        const standardRadio = radios.find((r) => r.value === 'standard_user')!;
        assert.equal(standardRadio.checked, true, 'Standard User must be preselected by default');

        // Select custom role and submit invite
        const surveyorRadio = radios.find((r) => r.value === 'role-surveyor')!;
        const emailInput = container.querySelector('input[type="email"]') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          surveyorRadio.click();
          setNativeInputValue(emailInput, 'new.surveyor@org.test');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await flushMicrotasks();

        assert.equal(submitted.length, 1);
        assert.equal(submitted[0].role, 'role-surveyor');
        const banner = container.querySelector('[data-testid="invite-sent-banner"]');
        assert.ok(banner, 'Expected invite success banner');
        assert.match(banner.textContent ?? '', /as Field Surveyor/);
        assert.match(banner.textContent ?? '', /INV-CUSTOM123456/);
      }
    );
  });

  it('TenantUserRolePage loads and assigns custom roles, warns on deleted custom roles, and recovers via Retry on load error', async () => {
    const { TenantUserRolePage } = await import('@/pages/app/TenantUserRolePage');
    const { mergeCanonicalAndCustomRoles } = await import('@/lib/tenancy');
    let failFirst = true;
    const savedCalls: Array<{ uid: string; role: string; crud?: string[]; customRole?: any }> = [];

    await withRbacDom(
      {
        role: 'super_admin',
        initialEntry: '/app/team/member-3/edit',
        routePath: '/app/team/:uid/edit',
        element: React.createElement(TenantUserRolePage, {
          loadUsers: async () => {
            if (failFirst) {
              failFirst = false;
              throw new Error('User directory temporarily unavailable');
            }
            return [
              {
                uid: 'member-3',
                fullName: 'Deleted Custom Member',
                email: 'member3@org.test',
                role: 'standard_user',
                tenantId: 'tenant-1',
                customRoleId: 'role-deleted-old',
                customRoleName: 'Old Surveyor',
                crudPermissions: ['read:parcels'],
              },
            ];
          },
          loadRoles: async () => mergeCanonicalAndCustomRoles([customSurveyorRole]),
          saveMemberRole: async (uid, role, crud, customRole) => {
            savedCalls.push({ uid, role, crud, customRole });
          },
        }),
      },
      async ({ container }) => {
        // Initial load error shows Retry button
        assert.match(container.textContent ?? '', /User directory temporarily unavailable/);
        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry'
        ) as HTMLButtonElement | undefined;
        assert.ok(retryBtn, 'Expected Retry button on TenantUserRolePage load error');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        // Deleted custom role fallback notice should be visible
        assert.match(container.textContent ?? '', /Custom Role No Longer Active/);
        assert.match(container.textContent ?? '', /Old Surveyor/);

        // Select active custom role Field Surveyor and verify effective permissions preview
        const roleButtons = Array.from(container.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
        const surveyorBtn = roleButtons.find((b) => b.textContent?.includes('Field Surveyor'));
        assert.ok(surveyorBtn, 'Expected Field Surveyor custom role button');

        await act(async () => {
          surveyorBtn.click();
        });
        assert.equal(surveyorBtn.getAttribute('aria-pressed'), 'true');
        assert.match(container.textContent ?? '', /Preview of access rights granted by the Field Surveyor role/);

        const saveBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Save Assignments'
        ) as HTMLButtonElement;
        await act(async () => {
          saveBtn.click();
        });
        await flushMicrotasks();

        assert.equal(savedCalls.length, 1);
        assert.equal(savedCalls[0].uid, 'member-3');
        assert.equal(savedCalls[0].role, 'standard_user');
        assert.deepEqual(savedCalls[0].customRole, {
          customRoleId: 'role-surveyor',
          customRoleName: 'Field Surveyor',
        });
        assert.ok(savedCalls[0].crud?.includes('read_map'));
        assert.ok(savedCalls[0].crud?.includes('create_annotations'));
        assert.ok(savedCalls[0].crud?.includes('read:parcels'));
      }
    );
  });

  it('TenantInviteManager lists canonical and custom roles and hides super_admin for tenant_admin', async () => {
    const { TenantInviteManager } = await import('@/components/admin/TenantInviteManager');
    const { mergeCanonicalAndCustomRoles } = await import('@/lib/tenancy');

    await withRbacDom(
      {
        role: 'tenant_admin',
        initialEntry: '/app/team',
        routePath: '/app/team',
        element: React.createElement(TenantInviteManager, {
          loadRoles: async () => mergeCanonicalAndCustomRoles([customSurveyorRole]),
        }),
      },
      async ({ container }) => {
        const select = container.querySelector('#invite-role-select') as HTMLSelectElement | null;
        assert.ok(select, 'Expected #invite-role-select');
        const optionValues = Array.from(select.querySelectorAll('option')).map((o) => o.value);
        assert.equal(optionValues.includes('super_admin'), false, 'tenant_admin must not see super_admin');
        assert.equal(optionValues.includes('tenant_admin'), true);
        assert.equal(optionValues.includes('standard_user'), true);
        assert.equal(optionValues.includes('role-surveyor'), true);
      }
    );
  });
});

