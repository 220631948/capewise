/**
 * ============================================================
 * FILE: src/pages/app/__tests__/DataStatusDashboard.recompute.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying DataStatusDashboard removes the simulated badge,
 *   sends authenticated POST /api/recompute-tiles requests, and displays
 *   queued job status returned by the backend.
 *
 * RESPONSIBILITIES:
 *   - Verify "Simulated" badge is no longer rendered in Background Processing
 *   - Verify clicking "Recompute wcgp_cadastre tiles" calls /api/recompute-tiles
 *     with Authorization Bearer token and renders the Queued badge + jobId
 *
 * ARCHITECTURE ROLE:
 *   Component unit test for the real Cloud Functions recompute queueing flow
 *   in `src/pages/app/DataStatusDashboard.tsx`.
 *
 * KEY ELEMENTS:
 *   - DataStatusDashboard recompute queueing test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - ../DataStatusDashboard
 *
 * DATA FLOW:
 *   Input: Mocked fetch returning HTTP 202 with { jobId, status: 'pending' }
 *   Output: Verified Queued badge and job confirmation text in DOM
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cover removal of simulated recompute badge.
 *
 * AI AGENT NOTES:
 *   - Follows JSDOM + dynamic react-dom/client setup conventions for tsx --test.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';

import { AuthContext } from '@/contexts/AuthContext';
import { DataStatusDashboard } from '../DataStatusDashboard';

async function withDom<T>(fn: (doc: Document, win: Window) => Promise<T>): Promise<T> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/data-status',
  });
  const win = dom.window as unknown as Window & typeof globalThis;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevLocalStorage = globalThis.localStorage;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevSVGElement = globalThis.SVGElement;
  const prevEvent = globalThis.Event;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevFetch = globalThis.fetch;

  (globalThis as any).window = win;
  (globalThis as any).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });
  (globalThis as any).localStorage = dom.window.localStorage;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Element = dom.window.Element;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).SVGElement = dom.window.SVGElement;
  (globalThis as any).Event = dom.window.Event;
  (globalThis as any).MouseEvent = dom.window.MouseEvent;
  (globalThis as any).CustomEvent = dom.window.CustomEvent;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    return await fn(dom.window.document, win);
  } finally {
    (globalThis as any).fetch = prevFetch;
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
    if (prevNavigator) {
      Object.defineProperty(globalThis, 'navigator', prevNavigator);
    }
    (globalThis as any).localStorage = prevLocalStorage;
    (globalThis as any).HTMLElement = prevHTMLElement;
    (globalThis as any).Element = prevElement;
    (globalThis as any).Node = prevNode;
    (globalThis as any).SVGElement = prevSVGElement;
    (globalThis as any).Event = prevEvent;
    (globalThis as any).MouseEvent = prevMouseEvent;
    (globalThis as any).CustomEvent = prevCustomEvent;
    dom.window.close();
  }
}

describe('DataStatusDashboard real tile recomputation queueing', () => {
  it('omits the Simulated badge and displays Queued status with jobId after POST /api/recompute-tiles', async () => {
    await withDom(async (doc) => {
      const { createRoot } = await import('react-dom/client');
      const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init });
        return {
          ok: true,
          status: 202,
          json: async () => ({
            success: true,
            jobId: 'job-overlay-42',
            tenantId: 'tenant-1',
            status: 'pending',
            message: 'Tile recomputation queued for background processing.',
          }),
        };
      };

      const container = doc.getElementById('root')!;
      const root = createRoot(container);
      const mockAuth = {
        user: {
          uid: 'test-user',
          tenantId: 'tenant-1',
          getIdToken: async () => 'mock-id-token-value',
        } as any,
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

      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/app/data-status']}>
            <AuthContext.Provider value={mockAuth as any}>
              <DataStatusDashboard />
            </AuthContext.Provider>
          </MemoryRouter>,
        );
      });

      assert.ok(
        !doc.body.textContent?.includes('Simulated'),
        'DataStatusDashboard must not display a Simulated badge',
      );
      assert.ok(
        doc.body.textContent?.includes('Event-Driven'),
        'DataStatusDashboard should display Event-Driven badge before queueing',
      );

      const recomputeBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Recompute wcgp_cadastre tiles'),
      );
      assert.ok(recomputeBtn, 'expected Recompute wcgp_cadastre tiles button');

      await act(async () => {
        recomputeBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      assert.equal(fetchCalls.length, 1);
      assert.ok(fetchCalls[0].url.endsWith('/api/recompute-tiles'));
      assert.equal(fetchCalls[0].init?.method, 'POST');
      assert.equal(
        (fetchCalls[0].init?.headers as Record<string, string>)?.Authorization,
        'Bearer mock-id-token-value',
      );

      assert.ok(
        doc.body.textContent?.includes('Queued'),
        'DataStatusDashboard should display Queued badge after 202 response',
      );
      assert.ok(
        doc.body.textContent?.includes('job-overlay-42'),
        'DataStatusDashboard should display the queued jobId',
      );

      await act(async () => {
        root.unmount();
      });
    });
  });
});
