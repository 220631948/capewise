/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantRoleEditPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantRoleEditPage verifying that tenant_admin can open
 *   /app/roles/new, sees the "Create Role" submit label, sees all 24 canonical
 *   permissions from PERMISSION_CATEGORIES, recovers from a simulated submit
 *   error without locked fields, and creates a custom role successfully.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { CANONICAL_PERMISSIONS } from '@/lib/permissions';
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
    role: string;
    createRole?: (tenantId: string, role: Omit<TenantRole, 'id'>) => Promise<string>;
    loadRoles?: (tenantId: string) => Promise<TenantRole[]>;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialEntry}`,
  });

  const saved: Record<string, unknown> = {};
  const keys = [
    'window', 'document', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event',
    'EventTarget', 'CustomEvent', 'MouseEvent', 'HTMLInputElement',
    'HTMLButtonElement', 'HTMLFormElement', 'IS_REACT_ACT_ENVIRONMENT',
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
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).HTMLFormElement = dom.window.HTMLFormElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { TenantRoleEditPage } = await import('../TenantRoleEditPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: makeProfileValue(options.role) },
          React.createElement(
            MemoryRouter,
            { initialEntries: [options.initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/roles/new',
                element: React.createElement(TenantRoleEditPage, {
                  createRole: options.createRole,
                  loadRoles: options.loadRoles,
                }),
              }),
              React.createElement(Route, {
                path: '/app/roles/:roleId/edit',
                element: React.createElement(TenantRoleEditPage, {
                  createRole: options.createRole,
                  loadRoles: options.loadRoles,
                }),
              }),
              React.createElement(Route, {
                path: '/app/roles',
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

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('TenantRoleEditPage', () => {
  it('allows tenant_admin on /app/roles/new to see Create Role, recover from a submit error without locked inputs, and succeed on retry', async () => {
    let attempts = 0;
    let createdPayload: Omit<TenantRole, 'id'> | null = null;

    await withDom(
      {
        initialEntry: '/app/roles/new',
        role: 'tenant_admin',
        createRole: async (_tenantId, role) => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('Simulated network failure');
          }
          createdPayload = role;
          return 'role-field-surveyor';
        },
      },
      async ({ dom, container }) => {
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
        assert.ok(submitBtn, 'Submit button should render');
        assert.equal(submitBtn.textContent?.trim(), 'Create Role');

        // All 24 canonical permissions rendered as checkboxes
        const checkboxes = container.querySelectorAll('input[type="checkbox"]');
        assert.equal(checkboxes.length, CANONICAL_PERMISSIONS.length);
        assert.equal(checkboxes.length, 24);

        const nameInput = container.querySelector('#role-name-input') as HTMLInputElement;
        const descInput = container.querySelector('#role-desc-input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setInputValue(dom, nameInput, 'Field Surveyor');
          setInputValue(dom, descInput, 'Collects site observations');
          (checkboxes[0] as HTMLInputElement).click();
        });

        // First submit triggers simulated error
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.match(container.textContent || '', /Simulated network failure/);
        assert.equal(nameInput.disabled, false, 'Role name input must stay editable after error on /app/roles/new');
        assert.equal(descInput.disabled, false, 'Role description input must stay editable after error on /app/roles/new');
        assert.equal(submitBtn.disabled, false, 'Submit button must stay enabled after error on /app/roles/new');

        // Retry succeeds and navigates to /app/roles
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.equal(attempts, 2);
        assert.ok(createdPayload);
        assert.equal((createdPayload as Omit<TenantRole, 'id'>).name, 'Field Surveyor');
        assert.equal(container.querySelector('[data-testid="location-probe"]')?.textContent, '/app/roles');
      }
    );
  });

  it('blocks standard_user from submitting custom role changes', async () => {
    let called = false;
    await withDom(
      {
        initialEntry: '/app/roles/new',
        role: 'standard_user',
        createRole: async () => {
          called = true;
          return 'should-not-create';
        },
      },
      async ({ dom, container }) => {
        const form = container.querySelector('form') as HTMLFormElement;
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        assert.equal(called, false);
        assert.match(container.textContent || '', /Only a tenant admin or super admin can modify roles/i);
      }
    );
  });
});
