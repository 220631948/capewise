/**
 * ============================================================
 * FILE: src/components/map/__tests__/SpatialSuitabilityStudioDrawer.debounceAndGates.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM tests verifying 300ms debouncing of override inputs and MCDA
 *   weight sliders, AbortController cancellation and monotonic out-of-order
 *   response discarding, unmount/close cancellation, guest 401 ProgressiveAuthGateCard
 *   routing via useAuthRedirect, and HTTP 402 inline entitlement recovery gates.
 *
 * RESPONSIBILITIES:
 *   - Verify rapid typing and slider drags fire at most one evaluation after 300ms
 *   - Verify earlier slow evaluation responses never overwrite newer scoreData
 *   - Verify aborted evaluations rethrow without falling back to HousingSuitabilityService
 *     or emitting warning toasts
 *   - Verify closing or unmounting aborts in-flight evaluations cleanly
 *   - Verify guest dossier attempts render ProgressiveAuthGateCard with return-path
 *     preservation via useAuthRedirect and fire zero HTTP 401 requests
 *   - Verify HTTP 402 QUOTA_EXHAUSTED, SUBSCRIPTION_INACTIVE, and SUBSCRIPTION_REQUIRED
 *     render plain-language inline recovery cards targeting /app/settings?tab=billing
 *     with zero raw JSON in toasts
 *
 * ARCHITECTURE ROLE:
 *   Component and service regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + MemoryRouter + AuthContext.Provider harness
 *   - SuitabilityDossierService.evaluateSuitability & generateCryptographicDossier checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../SpatialSuitabilityStudioDrawer.tsx
 *   - ../../../services/suitabilityDossierService.ts
 *   - ../../../contexts/AuthContext.tsx
 *   - ../../ui/useToast.tsx
 *
 * DATA FLOW:
 *   Input: Simulated input/slider events, deferred fetch mocks, auth context states
 *   Output: DOM, routing, fetch call count, and toast assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to verify debounced studio evaluations, abort/sequence
 *     guards, and inline 401/402 dossier recovery gates.
 *
 * AI AGENT NOTES:
 *   - Keep JSDOM global setup clean and restore fetch/globals after tests.
 * ============================================================
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import type { HousingSuitabilityScore } from '../../../types/planning.ts';

let dom: JSDOM;
let createRoot: typeof import('react-dom/client').createRoot;
let SpatialSuitabilityStudioDrawer: typeof import('../SpatialSuitabilityStudioDrawer.tsx').SpatialSuitabilityStudioDrawer;
let SuitabilityDossierService: typeof import('../../../services/suitabilityDossierService.ts').SuitabilityDossierService;
let DossierGenerationError: typeof import('../../../services/suitabilityDossierService.ts').DossierGenerationError;
let AuthContext: typeof import('../../../contexts/AuthContext.tsx').AuthContext;
let useToast: typeof import('../../ui/useToast.tsx').useToast;

let originalFetch: typeof globalThis.fetch;

const SAMPLE_PARCEL = {
  erfNumber: '4821',
  suburb: 'Kenilworth',
  zoningCode: 'GR2',
  extentM2: 850,
  valuationZar: 4500000,
};

const INCOMPLETE_PARCEL = {
  erfNumber: '4821',
  suburb: 'Kenilworth',
};

const SAMPLE_COORDS: [number, number] = [18.4742, -33.9912];

function makeScore(compositeScore: number, tier: HousingSuitabilityScore['tier'] = 'High Priority'): HousingSuitabilityScore {
  return {
    parcelId: 'erf-4821',
    erfNumber: '4821',
    address: '4821 Kenilworth',
    suburb: 'Kenilworth',
    coordinates: SAMPLE_COORDS,
    extentM2: 850,
    compositeScore,
    tier,
    estimatedHousingYieldUnits: Math.max(1, Math.round(compositeScore / 5)),
    evaluatedAt: '2027-01-01T00:00:00.000Z',
    breakdown: [
      {
        criterion: 'transportProximity',
        rawScore: compositeScore,
        weight: 8,
        weightedScore: compositeScore * 0.25,
        status: compositeScore >= 70 ? 'favourable' : 'neutral',
        contributionNote: `Score ${compositeScore}`,
      },
    ],
  };
}

function makeAuthValue(isAuthenticated: boolean): React.ContextType<typeof AuthContext> {
  return {
    user: isAuthenticated
      ? ({ uid: 'user-123', email: 'analyst@capewise.test' } as never)
      : null,
    claims: null,
    loading: false,
    isProvisioningWorkspace: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({ uid: 'user-123' } as never),
    requestGoogleMeetAccess: async () => null,
    signUpWithEmail: async () => ({ uid: 'user-123' } as never),
    signInWithEmail: async () => ({ uid: 'user-123' } as never),
    provisionPersonalWorkspace: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: isAuthenticated ? 'standard_user' : null,
    refreshCustomClaims: async () => null,
    logPermissionDeniedError: () => {},
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

before(async () => {
  originalFetch = globalThis.fetch;
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map?erf=4821',
  });

  const g = globalThis as Record<string, unknown>;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.NodeFilter = dom.window.NodeFilter;
  g.DOMException = dom.window.DOMException;
  g.sessionStorage = dom.window.sessionStorage;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.MutationObserver = dom.window.MutationObserver;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });

  const reactDomClient = await import('react-dom/client');
  createRoot = reactDomClient.createRoot;

  const drawerMod = await import('../SpatialSuitabilityStudioDrawer.tsx');
  SpatialSuitabilityStudioDrawer = drawerMod.SpatialSuitabilityStudioDrawer;

  const serviceMod = await import('../../../services/suitabilityDossierService.ts');
  SuitabilityDossierService = serviceMod.SuitabilityDossierService;
  DossierGenerationError = serviceMod.DossierGenerationError;

  const authMod = await import('../../../contexts/AuthContext.tsx');
  AuthContext = authMod.AuthContext;

  const toastMod = await import('../../ui/useToast.tsx');
  useToast = toastMod.useToast;
});

after(() => {
  globalThis.fetch = originalFetch;
  dom?.window.close();
});

beforeEach(() => {
  dom.window.sessionStorage.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

interface RenderHarnessOptions {
  props: React.ComponentProps<typeof SpatialSuitabilityStudioDrawer>;
  isAuthenticated?: boolean;
  initialEntry?: string;
}

async function renderStudio(options: RenderHarnessOptions) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  let latestLocation = { pathname: '', search: '', hash: '' };
  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAllToasts: (() => void) | null = null;

  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    latestLocation = { pathname: loc.pathname, search: loc.search, hash: loc.hash };
    return null;
  };

  const ToastProbe: React.FC = () => {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts.map((t) => ({
      title: t.title,
      description: t.description,
      variant: t.variant,
    }));
    dismissAllToasts = () => dismiss();
    return null;
  };

  const renderWithProps = async (nextProps: React.ComponentProps<typeof SpatialSuitabilityStudioDrawer>) => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [options.initialEntry || '/app/map?erf=4821'] },
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(Boolean(options.isAuthenticated)) },
            React.createElement(LocationProbe),
            React.createElement(ToastProbe),
            React.createElement(SpatialSuitabilityStudioDrawer, nextProps)
          )
        )
      );
    });
  };

  await renderWithProps(options.props);

  return {
    container,
    getLocation: () => latestLocation,
    getToasts: () => latestToasts,
    clearToasts: async () => {
      await act(async () => {
        dismissAllToasts?.();
      });
    },
    rerender: renderWithProps,
    unmount: async () => {
      await act(async () => {
        dismissAllToasts?.();
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('SuitabilityDossierService abort & structured error handling', () => {
  it('evaluateSuitability forwards AbortSignal and rethrows AbortError without local fallback', async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new dom.window.DOMException('Aborted', 'AbortError'));
        });
      });
    }) as typeof globalThis.fetch;

    const promise = SuitabilityDossierService.evaluateSuitability(
      {
        parcelId: 'erf-4821',
        erfNumber: '4821',
        suburb: 'Kenilworth',
        zoningCode: 'GR2',
        extentM2: 850,
        valuationZar: 4500000,
        coordinates: SAMPLE_COORDS,
      },
      { signal: controller.signal }
    );

    controller.abort();

    await assert.rejects(
      promise,
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
      'aborted evaluateSuitability must rethrow AbortError instead of returning local score'
    );
    assert.equal(capturedSignal, controller.signal, 'must forward AbortSignal to fetch');
  });

  it('generateCryptographicDossier parses 402 JSON into DossierGenerationError without raw JSON strings', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: 'Monthly dossier export quota (5) has been exhausted.',
          code: 'QUOTA_EXHAUSTED',
          exportsUsed: 5,
          exportQuota: 5,
          upgradeUrl: '/app/settings?tab=billing',
        }),
        { status: 402, headers: { 'Content-Type': 'application/json' } }
      )) as typeof globalThis.fetch;

    await assert.rejects(
      () =>
        SuitabilityDossierService.generateCryptographicDossier({
          parcelId: 'erf-4821',
          erfNumber: '4821',
          suburb: 'Kenilworth',
          zoningCode: 'GR2',
          extentM2: 850,
          valuationZar: 4500000,
          coordinates: SAMPLE_COORDS,
        }),
      (err: unknown) => {
        assert.ok(err instanceof DossierGenerationError, 'must throw DossierGenerationError');
        assert.equal(err.status, 402);
        assert.equal(err.code, 'QUOTA_EXHAUSTED');
        assert.equal(err.upgradeUrl, '/app/settings?tab=billing');
        assert.equal(err.exportsUsed, 5);
        assert.equal(err.exportQuota, 5);
        assert.equal(err.message.includes('{'), false, 'error message must not contain raw JSON');
        return true;
      }
    );
  });
});

describe('SpatialSuitabilityStudioDrawer debounce, abort, and inline dossier recovery gates', () => {
  it('debounces rapid override typing and MCDA slider drags by 300ms while keeping controls responsive', async () => {
    let evaluateCalls = 0;
    let lastPayload: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/suitability/evaluate')) {
        evaluateCalls += 1;
        lastPayload = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({ success: true, score: makeScore(84), metadata: {} }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof globalThis.fetch;

    const view = await renderStudio({
      props: {
        isOpen: true,
        onClose: () => {},
        selectedParcel: INCOMPLETE_PARCEL,
        coordinates: SAMPLE_COORDS,
      },
      isAuthenticated: true,
    });

    try {
      const zoningInput = view.container.querySelector('#suitability-override-zoning') as HTMLInputElement;
      const extentInput = view.container.querySelector('#suitability-override-extent') as HTMLInputElement;
      const valuationInput = view.container.querySelector('#suitability-override-valuation') as HTMLInputElement;

      // Rapidly type all three override inputs within < 300ms
      await act(async () => {
        setNativeInputValue(zoningInput, 'G');
        setNativeInputValue(zoningInput, 'GR');
        setNativeInputValue(zoningInput, 'GR2');
        setNativeInputValue(extentInput, '850');
        setNativeInputValue(valuationInput, '4500000');
      });

      // Immediate visual state must reflect typed values right away
      assert.equal(zoningInput.value, 'GR2');
      assert.equal(extentInput.value, '850');
      assert.equal(valuationInput.value, '4500000');
      assert.equal(evaluateCalls, 0, 'must not fire evaluation before 300ms debounce window');

      // Wait past 300ms debounce window
      await act(async () => {
        await sleep(360);
      });

      assert.equal(evaluateCalls, 1, 'rapid override typing must fire at most one evaluation after 300ms');
      assert.equal(lastPayload?.zoningCode, 'GR2');

      // Now rapidly drag the first MCDA weight slider 4 times within < 300ms
      const slider = view.container.querySelector('input[type="range"]') as HTMLInputElement;
      assert.ok(slider, 'MCDA weight slider must exist');

      await act(async () => {
        setNativeInputValue(slider, '3');
        setNativeInputValue(slider, '5');
        setNativeInputValue(slider, '7');
        setNativeInputValue(slider, '4');
      });

      // Slider reflects latest value immediately without waiting for debounce
      assert.equal(slider.value, '4');
      assert.equal(evaluateCalls, 1, 'rapid slider ticks must not fire before 300ms');

      await act(async () => {
        await sleep(360);
      });

      assert.equal(evaluateCalls, 2, 'rapid slider drags must fire at most one evaluation after 300ms');
      assert.equal((lastPayload?.weights as Record<string, number>)?.transportProximity, 4);
    } finally {
      await view.unmount();
    }
  });

  it('discards out-of-order earlier evaluation responses and shows zero warning toasts', async () => {
    const deferredResolvers: Array<{
      resolve: (res: Response) => void;
      signal?: AbortSignal;
    }> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/suitability/evaluate')) {
        return new Promise<Response>((resolve) => {
          // Intentionally ignore abort to test monotonic request-sequence discarding
          deferredResolvers.push({ resolve, signal: init?.signal ?? undefined });
        });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }) as typeof globalThis.fetch;

    const view = await renderStudio({
      props: {
        isOpen: true,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      },
      isAuthenticated: true,
    });

    try {
      // Request 1 fires on initial open for complete parcel
      assert.equal(deferredResolvers.length, 1, 'initial evaluation request must start');

      // Trigger Request 2 via slider change + 300ms debounce while Request 1 is still pending
      const slider = view.container.querySelector('input[type="range"]') as HTMLInputElement;
      await act(async () => {
        setNativeInputValue(slider, '9');
      });
      await act(async () => {
        await sleep(360);
      });

      assert.equal(deferredResolvers.length, 2, 'second evaluation request must start after debounce');
      assert.equal(deferredResolvers[0].signal?.aborted, true, 'request 1 AbortSignal must be aborted when request 2 starts');

      // Resolve Request 2 first with score 91
      await act(async () => {
        deferredResolvers[1].resolve(
          new Response(JSON.stringify({ success: true, score: makeScore(91, 'High Priority'), metadata: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
        await sleep(20);
      });

      assert.ok((view.container.textContent || '').includes('91'), 'must display request 2 score (91)');

      // Now resolve stale Request 1 later with score 42
      await act(async () => {
        deferredResolvers[0].resolve(
          new Response(JSON.stringify({ success: true, score: makeScore(42, 'Constrained'), metadata: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
        await sleep(20);
      });

      const finalText = view.container.textContent || '';
      assert.ok(finalText.includes('91'), 'must retain newer request 2 score (91)');
      assert.equal(finalText.includes('42'), false, 'stale request 1 score (42) must be discarded');
      assert.equal(
        view.getToasts().filter((t) => t.variant === 'warning').length,
        0,
        'aborted/stale evaluations must emit zero warning toasts'
      );
    } finally {
      await view.unmount();
    }
  });

  it('aborts in-flight evaluation on drawer close and on unmount without state updates or unhandled rejections', async () => {
    const signals: AbortSignal[] = [];
    let unhandledCount = 0;
    const onUnhandled = () => {
      unhandledCount += 1;
    };
    process.on('unhandledRejection', onUnhandled);

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/suitability/evaluate')) {
        if (init?.signal) signals.push(init.signal);
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new dom.window.DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }) as typeof globalThis.fetch;

    const view = await renderStudio({
      props: {
        isOpen: true,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      },
      isAuthenticated: true,
    });

    try {
      assert.equal(signals.length, 1);
      assert.equal(signals[0].aborted, false);

      // Closing the drawer aborts request 1
      await view.rerender({
        isOpen: false,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      });
      await sleep(20);
      assert.equal(signals[0].aborted, true, 'closing drawer must abort in-flight evaluation');

      // Re-open to start request 2, then unmount
      await view.rerender({
        isOpen: true,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      });
      assert.equal(signals.length, 2);
      assert.equal(signals[1].aborted, false);

      await view.unmount();
      await sleep(20);
      assert.equal(signals[1].aborted, true, 'unmounting drawer must abort in-flight evaluation');
      assert.equal(unhandledCount, 0, 'aborting on close/unmount must produce zero unhandled rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('shows inline ProgressiveAuthGateCard for guests with return-path preservation and zero HTTP 401 dossier requests', async () => {
    let dossierFetchCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/dossier/generate')) {
        dossierFetchCalls += 1;
        return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
      }
      if (String(input).includes('/suitability/evaluate')) {
        return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof globalThis.fetch;

    const view = await renderStudio({
      props: {
        isOpen: true,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      },
      isAuthenticated: false,
      initialEntry: '/app/map?erf=4821',
    });

    try {
      await act(async () => {
        await sleep(30);
      });

      const buttons = Array.from(view.container.querySelectorAll('button'));
      const generateBtn = buttons.find((b) => (b.textContent || '').includes('Generate Certified Dossier'));
      assert.ok(generateBtn, 'Generate Certified Dossier button must exist');
      assert.equal(generateBtn.disabled, false);

      await act(async () => {
        generateBtn.click();
      });

      assert.equal(dossierFetchCalls, 0, 'guest clicking Generate Certified Dossier must fire zero HTTP 401 dossier requests');

      const gate = view.container.querySelector('[data-testid="suitability-dossier-auth-gate"]');
      assert.ok(gate, 'ProgressiveAuthGateCard must render on Dossier tab for guest');

      const signInBtn = view.container.querySelector('[data-testid="suitability-dossier-auth-gate-sign-in"]') as HTMLButtonElement | null;
      const signUpBtn = view.container.querySelector('[data-testid="suitability-dossier-auth-gate-sign-up"]') as HTMLButtonElement | null;
      assert.ok(signInBtn, 'Sign in CTA must render');
      assert.ok(signUpBtn, 'Create free account CTA must render');

      await act(async () => {
        signInBtn.click();
      });

      const loc = view.getLocation();
      assert.equal(loc.pathname, '/sign-in', 'Sign in must navigate to /sign-in via useAuthRedirect');
      assert.ok(
        loc.search.includes('returnTo=%2Fapp%2Fmap%3Ferf%3D4821'),
        `must preserve current map route in returnTo query (got: ${loc.search})`
      );
      assert.equal(view.getToasts().filter((t) => t.variant === 'destructive').length, 0);
    } finally {
      await view.unmount();
    }
  });

  for (const scenario of [
    {
      code: 'QUOTA_EXHAUSTED',
      error: 'Monthly dossier export quota (5) has been exhausted. Upgrade your workspace plan in Billing & Plans or purchase a single-parcel unlock.',
      expectedTitle: 'Monthly Dossier Quota Reached',
      extra: { exportsUsed: 5, exportQuota: 5 },
    },
    {
      code: 'SUBSCRIPTION_INACTIVE',
      error: 'Workspace subscription is canceled. Reactivate your plan in Billing & Plans to export dossiers.',
      expectedTitle: 'Workspace Subscription Inactive',
      extra: { status: 'canceled' },
    },
    {
      code: 'SUBSCRIPTION_REQUIRED',
      error: "Feature 'dossier-export' requires an active workspace subscription or per-parcel unlock.",
      expectedTitle: 'Workspace Plan Required',
      extra: { feature: 'dossier-export' },
    },
  ]) {
    it(`renders inline entitlement recovery panel for HTTP 402 ${scenario.code} with zero raw JSON toasts`, async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input).includes('/suitability/evaluate')) {
          return new Response(
            JSON.stringify({ success: true, score: makeScore(80), metadata: {} }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (String(input).includes('/dossier/generate')) {
          return new Response(
            JSON.stringify({
              error: scenario.error,
              code: scenario.code,
              upgradeUrl: '/app/settings?tab=billing',
              ...scenario.extra,
            }),
            { status: 402, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      }) as typeof globalThis.fetch;

      const view = await renderStudio({
        props: {
          isOpen: true,
          onClose: () => {},
          selectedParcel: SAMPLE_PARCEL,
          coordinates: SAMPLE_COORDS,
        },
        isAuthenticated: true,
      });

      try {
        await act(async () => {
          await sleep(30);
        });

        const buttons = Array.from(view.container.querySelectorAll('button'));
        const generateBtn = buttons.find((b) => (b.textContent || '').includes('Generate Certified Dossier'));
        assert.ok(generateBtn, 'Generate Certified Dossier button must exist');

        await act(async () => {
          generateBtn.click();
          await sleep(20);
        });

        const panel = view.container.querySelector('[data-testid="suitability-dossier-entitlement-gate"]');
        assert.ok(panel, `inline entitlement recovery panel must render for ${scenario.code}`);
        assert.ok(
          (panel.textContent || '').includes(scenario.expectedTitle),
          `panel must include title "${scenario.expectedTitle}"`
        );
        assert.ok(
          (panel.textContent || '').includes(scenario.error),
          'panel must display plain-language server error message'
        );

        const upgradeLink = view.container.querySelector('[data-testid="suitability-dossier-upgrade-link"]') as HTMLAnchorElement | null;
        assert.ok(upgradeLink, 'upgrade link must render');
        assert.equal(
          upgradeLink.getAttribute('href'),
          '/app/settings?tab=billing',
          'upgrade link must target /app/settings?tab=billing'
        );

        const destructiveToasts = view.getToasts().filter((t) => t.variant === 'destructive');
        assert.equal(destructiveToasts.length, 0, '402 recovery must not emit destructive toasts');
      } finally {
        await view.unmount();
      }
    });
  }

  it('switches to inline ProgressiveAuthGateCard if an authenticated user receives HTTP 401 from dossier endpoint', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/suitability/evaluate')) {
        return new Response(
          JSON.stringify({ success: true, score: makeScore(78), metadata: {} }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(input).includes('/dossier/generate')) {
        return new Response(
          JSON.stringify({ error: 'Session expired. Please sign in again.' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof globalThis.fetch;

    const view = await renderStudio({
      props: {
        isOpen: true,
        onClose: () => {},
        selectedParcel: SAMPLE_PARCEL,
        coordinates: SAMPLE_COORDS,
      },
      isAuthenticated: true,
    });

    try {
      await act(async () => {
        await sleep(30);
      });

      const buttons = Array.from(view.container.querySelectorAll('button'));
      const generateBtn = buttons.find((b) => (b.textContent || '').includes('Generate Certified Dossier'));
      assert.ok(generateBtn);

      await act(async () => {
        generateBtn.click();
        await sleep(20);
      });

      const gate = view.container.querySelector('[data-testid="suitability-dossier-auth-gate"]');
      assert.ok(gate, 'HTTP 401 response must display inline ProgressiveAuthGateCard');
      assert.ok((gate.textContent || '').includes('Session expired. Please sign in again.'));
      assert.equal(view.getToasts().filter((t) => t.variant === 'destructive').length, 0);
    } finally {
      await view.unmount();
    }
  });
});
