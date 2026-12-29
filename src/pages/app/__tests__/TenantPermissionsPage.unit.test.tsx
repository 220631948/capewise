/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantPermissionsPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantPermissionsPage verifying that all 24 canonical
 *   permissions render with accurate per-role grant indicators for
 *   standard_user and tenant_admin, zero references to Spark Enterprise,
 *   and conditional rendering of tenant.tier only when present.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { CANONICAL_PERMISSIONS } from '@/lib/permissions';
import type { Tenant } from '@/lib/tenancy';

function makeProfileValue(role: string): ProfileContextValue {
  return {
    profile: {
      uid: 'user-1',
      fullName: 'Test User',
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
  options: { role: string; tenant: Tenant | null },
  fn: (ctx: { container: HTMLElement }) => Promise<void>
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/permissions',
  });

  const saved: Record<string, unknown> = {};
  const keys = [
    'window', 'document', 'localStorage', 'HTMLElement', 'Element', 'Node',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  for (const k of keys) saved[k] = (globalThis as Record<string, unknown>)[k];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { TenantPermissionsPage } = await import('../TenantPermissionsPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: makeProfileValue(options.role) },
          React.createElement(TenantPermissionsPage, {
            loadTenant: async () => options.tenant,
          })
        )
      );
    });
    await fn({ container });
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

describe('TenantPermissionsPage', () => {
  it('shows all 24 canonical permissions with accurate grant states for standard_user and omits Spark Enterprise', async () => {
    await withDom(
      {
        role: 'standard_user',
        tenant: {
          id: 'tenant-1',
          name: 'Acme',
          ownerId: 'owner-1',
          createdAt: null,
          maxUsers: 10,
          currentUsers: 2,
          status: 'active',
        },
      },
      async ({ container }) => {
        const rows = container.querySelectorAll('[data-permission-id]');
        assert.equal(rows.length, 24);
        assert.equal(rows.length, CANONICAL_PERMISSIONS.length);

        const text = container.textContent || '';
        assert.doesNotMatch(text, /Spark Enterprise/i);
        assert.equal(
          container.querySelector('[data-testid="tenant-tier-badge"]'),
          null,
          'Should not display fabricated tier badge when tenant.tier is absent'
        );

        const readMapRow = container.querySelector('[data-permission-id="read_map"]');
        const manageUsersRow = container.querySelector('[data-permission-id="manage_users"]');
        const manageBillingRow = container.querySelector('[data-permission-id="manage_billing"]');
        const deleteParcelsRow = container.querySelector('[data-permission-id="delete:parcels"]');

        assert.equal(readMapRow?.getAttribute('data-granted'), 'true');
        assert.equal(manageUsersRow?.getAttribute('data-granted'), 'false');
        assert.equal(manageBillingRow?.getAttribute('data-granted'), 'false');
        assert.equal(deleteParcelsRow?.getAttribute('data-granted'), 'false');
      }
    );
  });

  it('shows all 24 canonical permissions as granted for tenant_admin and displays tenant.tier only when provided', async () => {
    await withDom(
      {
        role: 'tenant_admin',
        tenant: {
          id: 'tenant-1',
          name: 'Acme',
          ownerId: 'owner-1',
          createdAt: null,
          maxUsers: 25,
          currentUsers: 5,
          status: 'active',
          tier: 'enterprise',
        },
      },
      async ({ container }) => {
        const rows = container.querySelectorAll('[data-permission-id]');
        assert.equal(rows.length, 24);

        const grantedRows = container.querySelectorAll('[data-permission-id][data-granted="true"]');
        assert.equal(grantedRows.length, 24);

        const text = container.textContent || '';
        assert.doesNotMatch(text, /Spark Enterprise/i);
        assert.match(text, /enterprise tier/i);
      }
    );
  });
});
