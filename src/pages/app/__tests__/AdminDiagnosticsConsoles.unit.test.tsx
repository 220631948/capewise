/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AdminDiagnosticsConsoles.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying honest error handling, zero hardcoded fallback rows,
 *   and real diagnostic probes across ImpersonationLogsPage,
 *   FeatureVerificationPage, and AppScreensExplorer.
 *
 * RESPONSIBILITIES:
 *   - Verify ImpersonationLogsPage renders 0 rows + role="alert" + Retry on Firestore error
 *   - Verify no hardcoded personal email or fallback rows remain in ImpersonationLogsPage
 *   - Verify FeatureVerificationPage surfaces /api/gemini errors instead of verified: true
 *   - Verify FeatureVerificationPage runSyncChecks reflects real storage/Firestore/token probes
 *   - Verify FeatureVerificationPage handleCompileRole shows local bitmask preview only
 *   - Verify FeatureVerificationPage runImpersonationAudit queries Firestore directly with error recovery
 *   - Verify AppScreensExplorer links diagnostics card to /app/data-status with accurate copy
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationLogsPage, type ImpersonationLogEntry } from '../ImpersonationLogsPage';
import { FeatureVerificationPage } from '../FeatureVerificationPage';

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/verification',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    ResizeObserver: g.ResizeObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
    indexedDB: g.indexedDB,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.includes(text)) ?? null;
    },
    waitFor: async (predicate, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate() && Date.now() < deadline) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
      }
    },
  };

  try {
    await fn(h);
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.ResizeObserver = prev.ResizeObserver;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.fetch = prev.fetch;
    g.indexedDB = prev.indexedDB;
    dom.window.close();
  }
}

function makeAdminAuth(overrides: { superAdmin?: boolean; tenantId?: string; token?: string } = {}) {
  const { superAdmin = true, tenantId = 'tenant-admin-1', token = 'valid-admin-token' } = overrides;
  return {
    user: { uid: 'admin-uid-1', getIdToken: async () => token } as unknown as User,
    claims: { role: superAdmin ? 'super_admin' : 'tenant_admin', tenantId, superadmin: superAdmin },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => superAdmin,
    hasPermission: () => true,
    role: superAdmin ? 'super_admin' : 'tenant_admin',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

describe('ImpersonationLogsPage error handling & zero fabricated rows', () => {
  it('renders zero audit rows, an error banner, and retries cleanly on Firestore failure', async () => {
    let attempts = 0;
    const loadLogs = async (): Promise<ImpersonationLogEntry[]> => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Firestore permission-denied');
      }
      return [
        {
          id: 'audit-real-1',
          adminUid: 'admin-uid-1',
          targetUid: 'target-uid-2',
          timestamp: '2026-12-29T10:00:00.000Z',
          extra: {
            adminEmail: 'ops@example.org',
            targetEmail: 'analyst@example.org',
            mode: 'read-only',
          },
        },
      ];
    };

    await withDom(async (h) => {
      await h.mount(
        <AuthContext.Provider value={makeAdminAuth()}>
          <ImpersonationLogsPage loadLogs={loadLogs} />
        </AuthContext.Provider>
      );

      await h.waitFor(() => Boolean(h.container.querySelector('[role="alert"]')));
      assert.equal(attempts, 1);
      assert.ok(h.container.textContent?.includes('Firestore permission-denied'));
      assert.ok(!h.container.textContent?.includes('log-1'), 'must not render hardcoded log-1 row');
      assert.ok(!h.container.textContent?.includes('log-2'), 'must not render hardcoded log-2 row');

      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'expected Retry button inside error banner');

      await act(async () => {
        retryBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.textContent?.includes('audit-real-1')));
      assert.equal(attempts, 2);
      assert.equal(h.container.querySelector('[role="alert"]'), null);
      assert.ok(h.container.textContent?.includes('audit-real-1'));
    });
  });

  it('contains no hardcoded personal email address or fallback log rows in source', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ImpersonationLogsPage.tsx'),
      'utf8'
    );
    assert.ok(!src.includes('fdavids0214@gmail.com'), 'personal email must be removed');
    assert.ok(!src.includes("id: 'log-1'"), 'hardcoded fallback log-1 must be removed');
    assert.ok(!src.includes("id: 'log-2'"), 'hardcoded fallback log-2 must be removed');
  });
});

describe('FeatureVerificationPage honest diagnostics probes', () => {
  it('surfaces /api/gemini failures in an error banner instead of fabricating verified: true', async () => {
    await withDom(async (h) => {
      const g = globalThis as Record<string, unknown>;
      g.fetch = async (input: RequestInfo | URL) => {
        if (String(input) === '/api/gemini') {
          return new Response(JSON.stringify({ error: 'Gemini quota exceeded' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
      };

      await h.mount(
        <AuthContext.Provider value={makeAdminAuth()}>
          <FeatureVerificationPage />
        </AuthContext.Provider>
      );

      const execBtn = h.findButtonByText('Execute AI Spatial Resolution');
      assert.ok(execBtn, 'expected Execute AI Spatial Resolution button');

      await act(async () => {
        execBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.textContent?.includes('AI OSINT verification failed')));
      assert.ok(h.container.textContent?.includes('HTTP 503'));
      assert.ok(h.container.textContent?.includes('Gemini quota exceeded'));
      assert.ok(
        !h.container.textContent?.includes('Foreshore Waterfront Precinct'),
        'must not render fabricated failover result'
      );
      assert.ok(
        !h.container.textContent?.includes('CONFIDENCE: 95%'),
        'must not fabricate 95% confidence'
      );
    });
  });

  it('runSyncChecks reflects real localStorage, IndexedDB, Firestore, and token probe results', async () => {
    await withDom(async (h) => {
      const g = globalThis as Record<string, unknown>;
      // Explicitly undefine indexedDB in JSDOM to verify honest failure reporting
      g.indexedDB = undefined;

      await h.mount(
        <AuthContext.Provider value={makeAdminAuth({ tenantId: 'tenant-sync-1' })}>
          <FeatureVerificationPage
            probeFirestore={async () => {
              throw new Error('Firestore offline');
            }}
          />
        </AuthContext.Provider>
      );

      const syncBtn = h.findButtonByText('Audit & Synchronize Map State');
      assert.ok(syncBtn, 'expected Audit & Synchronize Map State button');

      await act(async () => {
        syncBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.textContent?.includes('Firestore offline')));
      assert.ok(h.container.textContent?.includes('Read/write/delete probe succeeded.'));
      assert.ok(h.container.textContent?.includes('IndexedDB API is unavailable'));
      assert.ok(h.container.textContent?.includes('Firestore offline'));
      assert.ok(h.container.textContent?.includes('Verified token for tenant "tenant-sync-1"'));
      assert.ok(h.container.textContent?.includes('● Error'));
      assert.ok(h.container.textContent?.includes('● Pass'));
    });
  });

  it('handleCompileRole displays local bitmask preview without HSM signature claims and runImpersonationAudit queries Firestore directly', async () => {
    const fetchCalls: string[] = [];
    let auditAttempts = 0;

    await withDom(async (h) => {
      const g = globalThis as Record<string, unknown>;
      g.fetch = async (input: RequestInfo | URL) => {
        fetchCalls.push(String(input));
        return new Response('{}', { status: 404 });
      };

      await h.mount(
        <AuthContext.Provider value={makeAdminAuth()}>
          <FeatureVerificationPage
            loadImpersonationLogs={async () => {
              auditAttempts += 1;
              throw new Error('Firestore audit read failed');
            }}
          />
        </AuthContext.Provider>
      );

      const bitmaskBtn = h.findButtonByText('Preview Local Permission Bitmask');
      assert.ok(bitmaskBtn, 'expected Preview Local Permission Bitmask button');
      await act(async () => {
        bitmaskBtn.click();
      });
      assert.ok(h.container.textContent?.includes('mask=7 (0x07 / 0b00000111)'));
      assert.ok(!h.container.textContent?.includes('ZERO_TRUST_HSM_v1'));

      const auditBtn = h.findButtonByText('Audit Impersonation Ledger');
      assert.ok(auditBtn, 'expected Audit Impersonation Ledger button');
      await act(async () => {
        auditBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.textContent?.includes('Impersonation audit query failed')));
      assert.equal(auditAttempts, 1);
      assert.ok(
        !fetchCalls.some((u) => u.includes('/api/audit/impersonation-logs')),
        'must not call nonexistent /api/audit/impersonation-logs endpoint'
      );
    });
  });
});

describe('AppScreensExplorer diagnostics card accuracy', () => {
  it('links to /app/data-status and accurately describes the authenticated Source Health console', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/landing/AppScreensExplorer.tsx'),
      'utf8'
    );
    assert.ok(src.includes('route: "/app/data-status"'), 'diagnostics card should link to /app/data-status');
    assert.ok(!src.includes('route: "/app/verification"'), 'diagnostics card must not link to /app/verification');
    assert.ok(!src.includes('14 Upstream GIS Services'), 'must not advertise 14 Upstream GIS Services');
    assert.ok(!src.includes('200 OK (34ms)'), 'must not advertise fabricated 200 OK (34ms) telemetry');
  });
});
