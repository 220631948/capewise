/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SuperAdminUsersPage.diagnostics.unit.test.tsx
 * PURPOSE:
 *   Verifies that SuperAdminUsersPage eliminates client-side Firestore
 *   user_profiles getDocs scans, fetches /api/admin/user-mismatch-report
 *   once and shares the report with UserAuthSqlMismatchPanel, and that
 *   UserAuthSqlMismatchPanel retains standalone self-fetching on
 *   SuperAdminDashboard when props are omitted.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import {
  UserAuthSqlMismatchPanel,
  type MismatchReportResponse,
} from '@/components/admin/UserAuthSqlMismatchPanel';

const mockSuperAdminProfile: ProfileContextValue = {
  profile: {
    uid: 'sa-1',
    fullName: 'Super Admin',
    role: 'super_admin',
    tenantId: null,
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'streets',
    theme: 'light',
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

const sampleReport: MismatchReportResponse = {
  summary: {
    totalAuthUsers: 2,
    totalSqlUsers: 2,
    totalFirestoreProfiles: 2,
    totalMismatches: 0,
    usr3ErrorDetected: false,
    sqlActive: true,
    timestamp: '2026-12-24T00:00:00.000Z',
  },
  mismatches: [],
  authUsers: [
    { uid: 'sa-1', email: 'sa@capewise.test', role: 'super_admin', tenantId: null },
    { uid: 'u-2', email: 'u2@capewise.test', role: 'standard_user', tenantId: 'tenant_a' },
  ],
  sqlUsers: [
    { id: 1, uid: 'sa-1', email: 'sa@capewise.test' },
    { id: 2, uid: 'u-2', email: 'u2@capewise.test' },
  ],
  firestoreUsers: [
    {
      id: 'sa-1',
      uid: 'sa-1',
      email: 'sa@capewise.test',
      fullName: 'Super Admin',
      role: 'super_admin',
      tenantId: null,
    },
    {
      id: 'u-2',
      uid: 'u-2',
      email: 'u2@capewise.test',
      fullName: 'User Two',
      role: 'standard_user',
      tenantId: 'tenant_a',
    },
  ],
};

async function withDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement; fetchCalls: string[] }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/admin-users',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ??
    ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const fetchCalls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    fetchCalls.push(url);
    return new Response(JSON.stringify(sampleReport), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const container = dom.window.document.getElementById('app')!;
  try {
    await fn({ dom, container, fetchCalls });
  } finally {
    Object.assign(g, prev);
    globalThis.fetch = prev.fetch;
    dom.window.close();
  }
}

describe('SuperAdminUsersPage and UserAuthSqlMismatchPanel shared diagnostics', () => {
  it('SuperAdminUsersPage removes client-side getDocs(user_profiles) and shares report with UserAuthSqlMismatchPanel', () => {
    const pageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/SuperAdminUsersPage.tsx'),
      'utf8'
    );
    const pageCode = pageSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(
      !/getDocs\s*\(/.test(pageCode),
      'SuperAdminUsersPage must not execute client-side getDocs() calls'
    );
    assert.ok(
      !/collection\s*\(\s*db\s*,\s*['"]user_profiles['"]\s*\)/.test(pageCode),
      'SuperAdminUsersPage must not scan Firestore user_profiles client-side'
    );
    assert.match(
      pageSource,
      /reportData\.firestoreUsers/,
      'SuperAdminUsersPage must populate users from reportData.firestoreUsers'
    );
    assert.match(
      pageSource,
      /<UserAuthSqlMismatchPanel[\s\S]*?report=\{mismatchReport\}[\s\S]*?loading=\{loading\}[\s\S]*?onRefresh=\{fetchUsersAndDiagnostics\}/,
      'SuperAdminUsersPage must pass report, loading, and onRefresh props to UserAuthSqlMismatchPanel'
    );

    const dashboardSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/SuperAdminDashboard.tsx'),
      'utf8'
    );
    assert.match(
      dashboardSource,
      /<UserAuthSqlMismatchPanel\s*\/>/,
      'SuperAdminDashboard must continue mounting UserAuthSqlMismatchPanel standalone without props'
    );
  });

  it('UserAuthSqlMismatchPanel does not self-fetch when report and onRefresh props are provided', async () => {
    await withDom(async ({ container, fetchCalls }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let refreshCount = 0;

      try {
        await act(async () => {
          root.render(
            React.createElement(
              ProfileContext.Provider,
              { value: mockSuperAdminProfile },
              React.createElement(UserAuthSqlMismatchPanel, {
                report: sampleReport,
                loading: false,
                onRefresh: () => {
                  refreshCount += 1;
                },
              })
            )
          );
        });

        assert.equal(
          fetchCalls.length,
          0,
          'Controlled panel must not trigger a duplicate network request on mount'
        );
        assert.match(container.textContent || '', /No User Identity Mismatches Found/);

        const refreshButton = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run Auth/SQL Audit')
        );
        assert.ok(refreshButton, 'Run Auth/SQL Audit button should be rendered');

        await act(async () => {
          refreshButton.click();
        });
        assert.equal(
          refreshCount,
          1,
          'Clicking audit button in controlled mode must invoke parent onRefresh'
        );
        assert.equal(fetchCalls.length, 0, 'Controlled refresh must delegate to parent onRefresh');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('UserAuthSqlMismatchPanel self-fetches /api/admin/user-mismatch-report when mounted standalone without props', async () => {
    await withDom(async ({ container, fetchCalls }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            React.createElement(
              ProfileContext.Provider,
              { value: mockSuperAdminProfile },
              React.createElement(UserAuthSqlMismatchPanel)
            )
          );
        });

        // Allow microtasks from fetch() + res.json() to settle
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.equal(
          fetchCalls.filter((u) => u.includes('/api/admin/user-mismatch-report')).length,
          1,
          'Standalone panel must self-fetch /api/admin/user-mismatch-report once on mount'
        );
        assert.match(container.textContent || '', /No User Identity Mismatches Found/);
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
