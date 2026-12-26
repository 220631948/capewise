/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TenantDashboard.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying TenantDashboard loads live Firestore stats for all
 *   four headline cards with zero DEMO badges, accurate open-task subtitle,
 *   and refresh behavior when Sync Workspace is clicked.
 *
 * RESPONSIBILITIES:
 *   - Verify zero DEMO badges render on /app/tenant-dashboard
 *   - Verify all four stat cards display live counts from statsLoader
 *   - Verify Active Tasks & Checklists shows "Your open checklist items"
 *   - Verify clicking Sync Workspace reloads both the team table and live counts
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for TenantDashboard live stat loading.
 *
 * KEY ELEMENTS:
 *   - TenantDashboard, TenantDashboardSnapshot
 *   - ProfileContext, ImpersonationProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/TenantDashboard, @/contexts/useProfile, @/contexts/ImpersonationContext
 *
 * DATA FLOW:
 *   Input: injected statsLoader and ProfileContext value
 *   Output: DOM assertions on stat cards, team table, and Sync Workspace refresh
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for live TenantDashboard stat card coverage.
 *
 * AI AGENT NOTES:
 *   - Uses isTenantAdmin: false in ProfileContext so embedded AuditTrail does not
 *     initiate unmocked Firestore reads during unit tests.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { TenantDashboard, type TenantDashboardSnapshot } from '../TenantDashboard';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/tenant-dashboard',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeProfileValue(): ProfileContextValue {
  return {
    profile: {
      uid: 'admin-uid-1',
      fullName: 'Amina Patel',
      role: 'super_admin',
      tenantId: 'tenant-cape-1',
      tenantName: 'Cape Urban Advisory',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid',
      theme: 'analyst-neutral',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: true,
    isSuperAdmin: true,
    isTenantAdmin: false,
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

describe('TenantDashboard — live Firestore workspace stats', () => {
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

  it('renders live stat counts with zero DEMO badges and refreshes on Sync Workspace', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const snapshots: TenantDashboardSnapshot[] = [
      {
        users: [
          { id: 'u-1', fullName: 'Amina Patel', email: 'amina@capeurban.co.za', role: 'tenant_admin' },
          { id: 'u-2', fullName: 'Thabo Mokoena', email: 'thabo@capeurban.co.za', role: 'standard_user' },
        ],
        stats: {
          memberCount: 2,
          projectCount: 11,
          drawingsCount: 27,
          activeTasks: 5,
        },
      },
      {
        users: [
          { id: 'u-1', fullName: 'Amina Patel', email: 'amina@capeurban.co.za', role: 'tenant_admin' },
          { id: 'u-2', fullName: 'Thabo Mokoena', email: 'thabo@capeurban.co.za', role: 'standard_user' },
          { id: 'u-3', fullName: 'Naledi Jacobs', email: 'naledi@capeurban.co.za', role: 'standard_user' },
        ],
        stats: {
          memberCount: 3,
          projectCount: 15,
          drawingsCount: 31,
          activeTasks: 7,
        },
      },
    ];

    const calls: Array<{ tenantId: string; ownerUid?: string }> = [];
    const statsLoader = async (tenantId: string, ownerUid?: string) => {
      calls.push({ tenantId, ownerUid });
      return snapshots[Math.min(calls.length - 1, snapshots.length - 1)];
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/tenant-dashboard']}>
          <ProfileContext.Provider value={makeProfileValue()}>
            <ImpersonationProvider>
              <TenantDashboard statsLoader={statsLoader} />
            </ImpersonationProvider>
          </ProfileContext.Provider>
        </MemoryRouter>,
      );
    });

    const initialText = env.container.textContent ?? '';
    assert.equal(initialText.includes('DEMO'), false, 'TenantDashboard must render zero DEMO badges');
    assert.ok(initialText.includes('Your open checklist items'), 'expected accurate owner-scoped task subtitle');
    assert.ok(initialText.includes('11'));
    assert.ok(initialText.includes('27'));
    assert.ok(initialText.includes('5'));
    assert.ok(initialText.includes('Thabo Mokoena'));
    assert.deepEqual(calls, [{ tenantId: 'tenant-cape-1', ownerUid: 'admin-uid-1' }]);

    const syncBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sync Workspace'),
    );
    assert.ok(syncBtn, 'expected Sync Workspace button');

    await act(async () => {
      syncBtn.click();
    });

    const refreshedText = env.container.textContent ?? '';
    assert.equal(calls.length, 2, 'Sync Workspace should re-invoke statsLoader');
    assert.ok(refreshedText.includes('15'));
    assert.ok(refreshedText.includes('31'));
    assert.ok(refreshedText.includes('7'));
    assert.ok(refreshedText.includes('Naledi Jacobs'));
  });
});
