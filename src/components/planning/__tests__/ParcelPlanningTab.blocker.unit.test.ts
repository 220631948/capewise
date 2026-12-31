/**
 * ============================================================
 * FILE: src/components/planning/__tests__/ParcelPlanningTab.blocker.unit.test.ts
 * PURPOSE:
 *   Integration unit test suite verifying StatutoryBlockerAlertCard mounted
 *   inside ParcelPlanningTab via StatutoryBlockerSection:
 *   - Authenticated POST /api/permitwise/parcels/:sg26/blockers with Bearer token
 *   - Loading, Success (fatal blocker + INSUFFICIENT_EVIDENCE), Empty (missing SG26),
 *     Unauthorized (401 / guest), Offline, Error, and Retry UI states
 *   - Non-mounting of usePermitwiseJob / AssessmentJobProgressCard and zero
 *     governance leakage in JSX
 *
 * HARNESS: jsdom + MemoryRouter + AuthContext.Provider + createRoot + act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import type { ErfRecord } from '@/types/spatial';
import { StatutoryHardBlockerService } from '@/services/permitwise/StatutoryHardBlockerService';
import type { ParcelPlanningTab as ParcelPlanningTabComponent } from '../ParcelPlanningTab';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(user: AuthContextValue['user']): AuthContextValue {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented in test');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: user ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

const VALID_PARCEL: ErfRecord = {
  id: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    sg26Code: 'C01600070000102900000',
  },
};

const PARTIAL_NO_SG26_PARCEL: ErfRecord = {
  id: 'cct-999',
  erfNumber: '999',
  suburb: 'Observatory',
  zoning: 'SR1',
  areaSqm: 420,
  center: { lng: 18.47, lat: -33.94 },
  properties: {},
};

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement, authValue: AuthContextValue) => Promise<void>;
    flush: () => Promise<void>;
    ParcelPlanningTab: typeof ParcelPlanningTabComponent;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevSVGElement = (globalThis as Record<string, unknown>).SVGElement;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
  const prevEventTarget = (globalThis as Record<string, unknown>).EventTarget;
  const prevNodeFilter = (globalThis as Record<string, unknown>).NodeFilter;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevFetch = globalThis.fetch;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  // Stub global fetch for sibling sections (e.g. DevelopmentPrecedentSection)
  globalThis.fetch = (async () => ({
    status: 401,
    json: async () => ({ error: 'unauthenticated' }),
  })) as unknown as typeof fetch;

  const [{ createRoot }, { ParcelPlanningTab }] = await Promise.all([
    import('react-dom/client'),
    import('../ParcelPlanningTab'),
  ]);
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  };

  const mount = async (element: React.ReactElement, authValue: AuthContextValue) => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(AuthContext.Provider, { value: authValue }, element)
        )
      );
    });
    await flush();
  };

  try {
    await fn({ container, mount, flush, ParcelPlanningTab });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ParcelPlanningTab StatutoryBlockerAlertCard Integration', () => {
  test('1. Authenticated request sends Bearer token and renders real StatutoryBlockerAlertCard assessment', async () => {
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      isHeritageGrade1Or2: true,
      heritageGrade: 'Grade 1',
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });

    const requests: Array<{ url: string; method?: string; auth?: string }> = [];
    const mockFetch = (async (url: string, init?: RequestInit) => {
      requests.push({
        url: String(url),
        method: init?.method,
        auth: (init?.headers as Record<string, string>)?.Authorization,
      });
      return {
        status: 200,
        json: async () => ({ success: true, assessment }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const authedUser = {
      uid: 'user-123',
      getIdToken: async () => 'firebase-id-token-123',
    } as unknown as AuthContextValue['user'];

    await withDom(async ({ container, mount, ParcelPlanningTab }) => {
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: mockFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(authedUser)
      );

      assert.strictEqual(requests.length, 1);
      assert.ok(requests[0].url.endsWith('/api/permitwise/parcels/C01600070000102900000/blockers'));
      assert.strictEqual(requests[0].method, 'POST');
      assert.strictEqual(requests[0].auth, 'Bearer firebase-id-token-123');

      const card = container.querySelector('[data-testid="statutory-blocker-alert-card"]');
      assert.ok(card, 'StatutoryBlockerAlertCard must be mounted in ParcelPlanningTab');
      const text = card.textContent || '';
      assert.ok(text.includes('Authoritative Fatal Statutory Blocker'));
      assert.ok(text.includes('25/100'));
      assert.ok(text.includes('Provincial / National Heritage Site (Grade 1/2)'));
      assert.strictEqual(text.includes('CLEAR'), false);
    });
  });

  test('2. Loading state renders aria-busy skeleton until request settles', async () => {
    let resolveResponse!: (val: Response) => void;
    const deferredFetch = (() =>
      new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      })) as unknown as typeof fetch;

    const authedUser = {
      uid: 'user-123',
      getIdToken: async () => 'tok-loading',
    } as unknown as AuthContextValue['user'];

    const insufficientAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});

    await withDom(async ({ container, mount, flush, ParcelPlanningTab }) => {
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: deferredFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(authedUser)
      );

      const loadingEl = container.querySelector('[data-testid="statutory-blocker-loading"]');
      assert.ok(loadingEl, 'Loading skeleton must render while request is in flight');
      assert.strictEqual(loadingEl.getAttribute('aria-busy'), 'true');

      resolveResponse({
        status: 200,
        json: async () => ({ success: true, assessment: insufficientAssessment }),
      } as unknown as Response);

      await flush();

      assert.strictEqual(container.querySelector('[data-testid="statutory-blocker-loading"]'), null);
      const card = container.querySelector('[data-testid="statutory-blocker-alert-card"]');
      assert.ok(card);
      assert.ok((card.textContent || '').includes('Insufficient Evidence (Fail-Closed)'));
    });
  });

  test('3. Unauthenticated guest and 401 response render Unauthorized state cleanly', async () => {
    let fetchCalled = false;
    const spyFetch = (async () => {
      fetchCalled = true;
      return {
        status: 401,
        json: async () => ({ error: 'Authentication required' }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    await withDom(async ({ container, mount, ParcelPlanningTab }) => {
      // Guest user (no token)
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: spyFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(null)
      );

      assert.strictEqual(fetchCalled, false, 'Must not fire unauthenticated POST when user is signed out');
      const unauthEl = container.querySelector('[data-testid="statutory-blocker-unauthorized"]');
      assert.ok(unauthEl, 'Unauthorized prompt must render for guests');
      assert.ok((unauthEl.textContent || '').includes('Sign in'));

      // Signed-in user whose token is rejected with HTTP 401
      const staleUser = {
        uid: 'user-stale',
        getIdToken: async () => 'expired-token',
      } as unknown as AuthContextValue['user'];

      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: spyFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(staleUser)
      );

      assert.strictEqual(fetchCalled, true);
      const unauthAfter401 = container.querySelector('[data-testid="statutory-blocker-unauthorized"]');
      assert.ok(unauthAfter401, '401 response must render Unauthorized prompt');
    });
  });

  test('4. Error state supports Retry recovery and partial parcel preserves fail-closed INSUFFICIENT_EVIDENCE', async () => {
    let attempt = 0;
    const cleanAdvisory = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});
    const flakyFetch = (async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          status: 500,
          json: async () => ({ error: 'Upstream screening error' }),
        } as unknown as Response;
      }
      return {
        status: 200,
        json: async () => ({ success: true, assessment: cleanAdvisory }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const authedUser = {
      uid: 'user-retry',
      getIdToken: async () => 'valid-token',
    } as unknown as AuthContextValue['user'];

    await withDom(async ({ container, mount, flush, ParcelPlanningTab }) => {
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: flakyFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(authedUser)
      );

      const errorEl = container.querySelector('[data-testid="statutory-blocker-error"]');
      assert.ok(errorEl, 'Error alert must render on HTTP 500');
      assert.strictEqual(errorEl.getAttribute('role'), 'alert');
      assert.ok((errorEl.textContent || '').includes('Upstream screening error'));

      const retryBtn = errorEl.querySelector('button');
      assert.ok(retryBtn, 'Retry button must be present');

      await act(async () => {
        retryBtn.click();
      });
      await flush();

      assert.strictEqual(attempt, 2);
      const card = container.querySelector('[data-testid="statutory-blocker-alert-card"]');
      assert.ok(card, 'Retry must recover into StatutoryBlockerAlertCard');
      assert.ok((card.textContent || '').includes('Insufficient Evidence (Fail-Closed)'));

      // Partial parcel without valid SG26 must stay fail-closed without calling fetch
      const callsBeforePartial = attempt;
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: PARTIAL_NO_SG26_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            fetchImpl: flakyFetch,
            isOnline: () => true,
          },
        }),
        makeAuthValue(authedUser)
      );
      assert.strictEqual(attempt, callsBeforePartial);
      const emptyWrap = container.querySelector('[data-testid="statutory-blocker-empty"]');
      assert.ok(emptyWrap);
      assert.ok((emptyWrap.textContent || '').includes('Insufficient Evidence (Fail-Closed)'));
    });
  });

  test('5. Offline state renders cleanly when browser is offline', async () => {
    const authedUser = {
      uid: 'user-offline',
      getIdToken: async () => 'valid-token',
    } as unknown as AuthContextValue['user'];

    await withDom(async ({ container, mount, ParcelPlanningTab }) => {
      await mount(
        React.createElement(ParcelPlanningTab, {
          feature: VALID_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: {
            isOnline: () => false,
          },
        }),
        makeAuthValue(authedUser)
      );

      const offlineEl = container.querySelector('[data-testid="statutory-blocker-offline"]');
      assert.ok(offlineEl, 'Offline state must render when offline');
      assert.ok((offlineEl.textContent || '').includes('offline'));
    });
  });

  test('6. Exclusions & hygiene: no usePermitwiseJob/AssessmentJobProgressCard, no calculateValuation, no governance leaks', () => {
    const tabSource = fs.readFileSync(path.resolve(__dirname, '../ParcelPlanningTab.tsx'), 'utf8');
    const sectionSource = fs.readFileSync(
      path.resolve(__dirname, '../permitwise/StatutoryBlockerSection.tsx'),
      'utf8'
    );
    const clientSource = fs.readFileSync(
      path.resolve(__dirname, '../../../services/permitwise/statutoryBlockerClient.ts'),
      'utf8'
    );

    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

    const forbiddenSurfaceToken = `surface-${'950'}`;
    for (const src of [tabSource, sectionSource, clientSource]) {
      const code = stripComments(src);
      assert.strictEqual(code.includes('usePermitwiseJob'), false);
      assert.strictEqual(code.includes('AssessmentJobProgressCard'), false);
      assert.strictEqual(code.includes('calculateValuation'), false);
      assert.strictEqual(code.includes(forbiddenSurfaceToken), false);
    }
    const sectionCode = stripComments(sectionSource);
    assert.strictEqual(sectionCode.includes('§'), false);
    assert.strictEqual(sectionCode.includes('AGENTS.md'), false);
  });

  test('7. Guest Sign in trigger from StatutoryBlockerSection preserves active parcel route via returnTo and state.from', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map?erf=1029',
    });
    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, unknown>();
    for (const key of [
      'window',
      'document',
      'Node',
      'Element',
      'HTMLElement',
      'SVGElement',
      'Event',
      'CustomEvent',
      'EventTarget',
      'NodeFilter',
      'MutationObserver',
      'localStorage',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'IS_REACT_ACT_ENVIRONMENT',
      'fetch',
    ]) {
      saved.set(key, g[key]);
    }
    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.SVGElement = dom.window.SVGElement;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.EventTarget = dom.window.EventTarget;
    g.NodeFilter = dom.window.NodeFilter;
    g.MutationObserver = dom.window.MutationObserver;
    g.localStorage = dom.window.localStorage;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame =
      dom.window.requestAnimationFrame?.bind(dom.window) ??
      ((cb: FrameRequestCallback) => setTimeout(cb, 0));
    g.cancelAnimationFrame =
      dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.fetch = (async () => ({
      status: 401,
      json: async () => ({ error: 'unauthenticated' }),
    })) as unknown as typeof fetch;

    function SignInProbe() {
      const loc = useLocation();
      return React.createElement(
        'div',
        { 'data-testid': 'signin-probe' },
        JSON.stringify({ pathname: loc.pathname, search: loc.search, state: loc.state })
      );
    }

    try {
      const [{ createRoot }, { ParcelPlanningTab }] = await Promise.all([
        import('react-dom/client'),
        import('../ParcelPlanningTab'),
      ]);
      const container = dom.window.document.getElementById('app')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(ParcelPlanningTab, {
                    feature: VALID_PARCEL,
                    blockerDebounceMs: 0,
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(SignInProbe),
                })
              )
            )
          )
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const unauthWrap = container.querySelector('[data-testid="statutory-blocker-unauthorized"]');
      assert.ok(unauthWrap, 'Unauthorized blocker card must render for guest');
      const signInBtn = Array.from<Element>(unauthWrap.querySelectorAll('button')).find((b) =>
        /sign in/i.test(b.textContent || '')
      ) as HTMLButtonElement | undefined;
      assert.ok(signInBtn, 'Sign in button must render inside unauthorized blocker card');

      await act(async () => {
        signInBtn.click();
      });

      const probe = container.querySelector('[data-testid="signin-probe"]');
      assert.ok(probe?.textContent, 'Must navigate to canonical /sign-in route');
      const nav = JSON.parse(probe.textContent) as {
        pathname: string;
        search: string;
        state: { from?: { pathname?: string; search?: string } };
      };
      assert.strictEqual(nav.pathname, '/sign-in');
      assert.strictEqual(
        new URLSearchParams(nav.search).get('returnTo'),
        '/app/map?erf=1029'
      );
      assert.strictEqual(nav.state?.from?.pathname, '/app/map');
      assert.strictEqual(nav.state?.from?.search, '?erf=1029');

      await act(async () => {
        root.unmount();
      });
    } finally {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
