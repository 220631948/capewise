/**
 * ============================================================
 * FILE: src/pages/app/__tests__/InlineRetryRecovery.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM regression tests verifying inline error recovery and retry
 *   controls across MapPage, ProjectsPage, DashboardPage, BookmarksPage,
 *   ParcelDetailPage, and DataStatusDashboard.
 *
 * RESPONSIBILITIES:
 *   - Verify ParcelLookupErrorAlert renders role="alert", Retry, and Dismiss
 *     controls and disables Retry while a lookup is in flight
 *   - Verify ErrorState renders an inline Retry button when onRetry is passed
 *   - Verify DataStatusDashboard renders the Failed badge for openaerialmap
 *     using state-error tokens and updates validation timestamps + fires toast
 *     when Run Validations is clicked
 *   - Verify ProjectsPage, DashboardPage, BookmarksPage, ParcelDetailPage, and
 *     MapPage wire inline retry callbacks (and ParcelDetailPage no longer calls
 *     window.location.reload on ErrorState retry)
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite covering inline retry recovery across workspace pages.
 *
 * KEY ELEMENTS:
 *   - jsdom + createRoot + act harness for ParcelLookupErrorAlert, ErrorState,
 *     and DataStatusDashboard
 *   - Source contract checks for workspace page retry wiring
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/pages/app/map/ParcelLookupErrorAlert
 *   - @/components/ui/ErrorState
 *   - @/components/ui/useToast
 *   - @/pages/app/DataStatusDashboard
 *   - @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: Rendered components and simulated user clicks
 *   Output: DOM and state assertions confirming inline retry behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Updated ParcelDetailPage inline retry contract check to verify
 *     retryTick ownership in ParcelDetailContext and onRetry={retry} wiring in
 *     ParcelDetailPage after ParcelDetailProvider extraction.
 *   - 2026-12-21: Created to verify inline retry recovery across map and
 *     workspace pages.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ParcelLookupErrorAlert } from '@/pages/app/map/ParcelLookupErrorAlert';
import { ErrorState } from '@/components/ui/ErrorState';
import { useToast } from '@/components/ui/useToast';
import { DataStatusDashboard } from '@/pages/app/DataStatusDashboard';
import { AuthContext } from '@/contexts/AuthContext';

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/data-status',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    dom.window.close();
  }
}

function readSource(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Inline retry recovery UI components', () => {
  it('ParcelLookupErrorAlert renders error message with working Retry and Dismiss buttons', async () => {
    await withDom(async ({ container, mount }) => {
      let retried = 0;
      let dismissed = 0;

      await mount(
        React.createElement(ParcelLookupErrorAlert, {
          error: { message: 'Cadastre gateway returned 503', lng: 18.4241, lat: -33.9249 },
          isRetrying: false,
          onRetry: () => { retried += 1; },
          onDismiss: () => { dismissed += 1; },
        })
      );

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'expected role="alert" container');
      assert.ok(container.textContent?.includes('Cadastre gateway returned 503'));

      const buttons = Array.from(container.querySelectorAll('button'));
      const retryBtn = buttons.find((b) => b.textContent?.includes('Retry'));
      const dismissBtn = buttons.find((b) => b.getAttribute('aria-label')?.includes('Dismiss'));
      assert.ok(retryBtn, 'expected Retry button');
      assert.ok(dismissBtn, 'expected Dismiss button');
      assert.strictEqual(retryBtn.disabled, false);

      await act(async () => {
        retryBtn.click();
        dismissBtn.click();
      });

      assert.strictEqual(retried, 1);
      assert.strictEqual(dismissed, 1);

      // Re-render with isRetrying=true to verify double-click protection
      await mount(
        React.createElement(ParcelLookupErrorAlert, {
          error: { message: 'Cadastre gateway returned 503', lng: 18.4241, lat: -33.9249 },
          isRetrying: true,
          onRetry: () => { retried += 1; },
          onDismiss: () => { dismissed += 1; },
        })
      );

      const retryBtnWhileBusy = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry')
      );
      assert.ok(retryBtnWhileBusy?.disabled, 'expected Retry button to be disabled while fetching');
    });
  });

  it('ErrorState renders inline Retry button and triggers callback', async () => {
    await withDom(async ({ container, mount }) => {
      let retryCalls = 0;

      await mount(
        React.createElement(ErrorState, {
          title: 'Failed to load projects',
          description: 'Network timeout',
          onRetry: () => { retryCalls += 1; },
        })
      );

      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry')
      );
      assert.ok(retryBtn, 'expected Retry button on ErrorState');

      await act(async () => {
        retryBtn.click();
      });

      assert.strictEqual(retryCalls, 1);
    });
  });

  it('DataStatusDashboard runs live probes, renders Failed badge for failed sources, and provides inline Retry on probe error', async () => {
    await withDom(async ({ container, mount }) => {
      const observedToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode }> = [];
      const g = globalThis as Record<string, unknown>;
      const prevFetch = g.fetch;
      let shouldFail = true;

      g.fetch = async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/health') {
          return new Response(
            JSON.stringify({ status: 'ok', timestamp: '2026-12-29T12:00:00.000Z', mode: 'test', hasAdmin: true }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url === '/api/admin/source-health') {
          if (shouldFail) {
            return new Response(JSON.stringify({ error: 'Probe service unavailable' }), {
              status: 503,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              checkedAt: '2026-12-29T12:00:05.000Z',
              sources: [
                {
                  id: 'cct_land_parcels',
                  name: 'City of Cape Town Land Parcels',
                  type: 'live',
                  status: 'healthy',
                  httpStatus: 200,
                  latencyMs: 35,
                  lastValidation: '2026-12-29T12:00:05.000Z',
                  message: 'HTTP 200 (35ms)',
                },
                {
                  id: 'openaerialmap',
                  name: 'OpenAerialMap Community Index',
                  type: 'live',
                  status: 'failed',
                  httpStatus: 502,
                  latencyMs: 110,
                  lastValidation: '2026-12-29T12:00:05.000Z',
                  message: 'Upstream returned HTTP 502',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      };

      const ToastObserver: React.FC = () => {
        const { toasts } = useToast();
        observedToasts.length = 0;
        for (const t of toasts) {
          observedToasts.push({ title: t.title, description: t.description });
        }
        return null;
      };

      const mockAuth = {
        user: { uid: 'admin-user', getIdToken: async () => 'test-token' } as any,
        claims: { tenantId: 'tenant-1', role: 'tenant_admin' },
        loading: false,
        isAuthReady: true,
        authInitialized: true,
        signInWithGoogle: async () => {},
        signInWithEmail: async () => {},
        signUpWithEmail: async () => {},
        logout: async () => {},
        getGoogleAccessToken: () => null,
        hasPermission: () => true,
        isSuperAdmin: () => false,
      };

      try {
        await mount(
          React.createElement(
            AuthContext.Provider,
            { value: mockAuth as any },
            React.createElement(
              React.Fragment,
              null,
              React.createElement(DataStatusDashboard),
              React.createElement(ToastObserver)
            )
          )
        );

        const openAerialText = container.textContent ?? '';
        assert.ok(openAerialText.includes('OpenAerialMap Community Index'), 'expected OpenAerialMap row');

        const runValidationsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run Validations')
        );
        assert.ok(runValidationsBtn, 'expected Run Validations button');

        await act(async () => {
          runValidationsBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.ok(container.querySelector('[role="alert"]'), 'expected role="alert" banner on probe failure');
        const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry')
        );
        assert.ok(retryBtn, 'expected inline Retry button on probe failure');

        shouldFail = false;
        await act(async () => {
          retryBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        const failedBadges = Array.from(container.querySelectorAll('span')).filter(
          (el) => el.textContent?.trim() === 'Failed' && el.className.includes('bg-state-error-bg')
        );
        assert.strictEqual(failedBadges.length, 1, 'expected exactly one Failed status badge using state-error tokens');
        assert.ok(
          observedToasts.some((t) => String(t.title).includes('Validations Completed')),
          `expected Validations Completed toast, got: ${JSON.stringify(observedToasts)}`
        );
      } finally {
        g.fetch = prevFetch;
      }
    });
  });
});

describe('Workspace page inline retry wiring contracts', () => {
  it('ProjectsPage wires fetchProjects to ErrorState onRetry', () => {
    const src = readSource('src/pages/app/ProjectsPage.tsx');
    assert.match(src, /fetchProjects/, 'ProjectsPage must destructure fetchProjects');
    assert.match(src, /onRetry=\{\(\) => void fetchProjects\(\)\}/, 'ProjectsPage must pass onRetry to ErrorState');
  });

  it('DashboardPage wires fetchProjects to ErrorState onRetry', () => {
    const src = readSource('src/pages/app/DashboardPage.tsx');
    assert.match(src, /fetchProjects/, 'DashboardPage must destructure fetchProjects');
    assert.match(src, /onRetry=\{\(\) => void fetchProjects\(\)\}/, 'DashboardPage must pass onRetry to ErrorState');
  });

  it('BookmarksPage wires fetchBookmarks to ErrorState onRetry', () => {
    const src = readSource('src/pages/app/BookmarksPage.tsx');
    assert.match(src, /fetchBookmarks/, 'BookmarksPage must destructure fetchBookmarks');
    assert.match(src, /onRetry=\{\(\) => void fetchBookmarks\(\)\}/, 'BookmarksPage must pass onRetry to ErrorState');
  });

  it('ParcelDetailPage uses retryTick state via ParcelDetailContext instead of window.location.reload', () => {
    const pageSrc = readSource('src/pages/app/ParcelDetailPage.tsx');
    const contextSrc = readSource('src/contexts/ParcelDetailContext.tsx');
    assert.match(contextSrc, /const \[retryTick, setRetryTick\] = useState\(0\)/, 'ParcelDetailContext must declare retryTick state');
    assert.match(contextSrc, /\[parcelId, retryTick\b/, 'ParcelDetailContext fetch effect must depend on retryTick');
    assert.match(contextSrc, /setRetryTick\(\(n\) => n \+ 1\)/, 'ParcelDetailContext retry callback must increment retryTick');
    assert.match(pageSrc, /<ParcelDetailProvider\b/, 'ParcelDetailPage must wrap content in ParcelDetailProvider');
    assert.match(pageSrc, /onRetry=\{retry\}/, 'ParcelDetailPage ErrorState must wire onRetry={retry} from useParcelDetail');
    assert.doesNotMatch(pageSrc, /onRetry=\{\(\) => window\.location\.reload\(\)\}/, 'ParcelDetailPage must not reload window on retry');
  });

  it('MapPage extracts parcel fetching with double-click guard, draw-mode clearing, and inline alert', () => {
    const src = readSource('src/pages/app/MapPage.tsx');
    assert.match(src, /fetchParcelAtCoordinates/, 'MapPage must extract fetchParcelAtCoordinates helper');
    assert.match(src, /isFetchingFeatureRef\.current/, 'MapPage must guard rapid double clicks with ref');
    assert.match(src, /setParcelLookupError\(null\)/, 'MapPage must clear parcelLookupError on start and draw mode changes');
    assert.match(src, /<ParcelLookupErrorAlert/, 'MapPage must render ParcelLookupErrorAlert in status overlay');
  });
});
