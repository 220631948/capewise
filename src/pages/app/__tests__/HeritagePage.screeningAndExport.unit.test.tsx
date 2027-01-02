/**
 * ============================================================
 * FILE: src/pages/app/__tests__/HeritagePage.screeningAndExport.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying single-call live heritage screening on manual Erf
 *   submit, automatic screening on default load and `?erf=` deep-link,
 *   failure toast gating (no completion toast when screening rejects),
 *   and 1000ms deferred PDF object URL revocation via shared
 *   `downloadPdfBytes` / `downloadBlob` across `HeritagePage` and
 *   `RezoningWizard`.
 *
 * RESPONSIBILITIES:
 *   - Verify initial default load and `?erf=` deep-link on `HeritagePage`
 *     trigger exactly one live heritage screening call.
 *   - Verify manual Erf form submission on `HeritagePage` triggers exactly
 *     one live heritage screening call and emits `Heritage Screening Complete`
 *     only on success.
 *   - Verify rejected live heritage screening emits only the destructive
 *     `Heritage Screening Failed` toast and never `Heritage Screening Complete`.
 *   - Verify `HeritagePage` PDF export delegates to `downloadPdfBytes` /
 *     `downloadBlob` with an `application/pdf` Blob and defers
 *     `URL.revokeObjectURL` by 1000ms.
 *   - Verify `HeritagePage.tsx` and `RezoningWizard.tsx` no longer define
 *     `triggerPdfDownload` or call `URL.revokeObjectURL` directly, and that
 *     `src/utils/blobDownload.ts` remains free of internal/PDF imports.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via `tsx --test` and auto-discovered by
 *   `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';

import { AuthContext } from '@/contexts/AuthContext';
import {
  HERITAGE_STATUTORY_DISCLAIMER,
  HeritagePage,
} from '@/pages/app/HeritagePage';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';
import {
  HeritageService,
  type HeritageStatusResult,
} from '@/services/planning/HeritageService';
import { useToast } from '@/components/ui/useToast';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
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
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
    ...overrides,
  };
}

function buildMockAssessment(overrides: Partial<HeritageStatusResult> = {}): HeritageStatusResult {
  return {
    verdict: 'INSIDE_MAPPED_HPOZ',
    status: 'inside',
    zoneId: 'hpoz-bo-kaap',
    zoneName: 'Bo-Kaap HPOZ',
    grade: 'Grade II',
    protectionTier: 'Local',
    distanceMeters: 0,
    proclamationGazette: 'PG 8120',
    permitRequired: true,
    advisoryReview: true,
    dataSource: 'cct-odp-split3-live',
    datasetId: 'coct-hpoz-live',
    datasetVersionDate: '2026-01-01',
    retrievedAt: '2026-12-26T00:00:00.000Z',
    provenanceNote: 'Live CoCT HPOZ overlay screening result.',
    isStructureAge60Plus: null,
    structureAgeYears: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      section34Triggered: false,
      source: 'unverified',
      advisoryNotice: 'Confirm structure age under NHRA Section 34.',
    },
    ...overrides,
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3000,
  stepMs = 20
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeoutMs) {
      break;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    });
  }
}

function createFetchStub(): typeof fetch {
  const liveCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 987654,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.412, -33.922],
              [18.413, -33.922],
              [18.413, -33.921],
              [18.412, -33.921],
              [18.412, -33.922],
            ],
          ],
        },
        properties: {
          OBJECTID: 987654,
          SG26_CODE: 'C0160007000142300000',
          SL_LAND_PRCL_KEY: 55123,
          ADR_NO: 42,
          ADR_NO_SFX: 'A',
          STR_NAME: 'WALE',
          LU_STR_NAME_TYPE: 'STREET',
          OFC_SBRB_NAME: 'BO-KAAP',
          ALT_NAME: 'CAPE TOWN',
          WARD_NAME: 'Ward 77',
          PRTY_NMBR: '1423',
          ZONING: 'Single Residential 1 (SR1)',
          Shape__Area: 312.7,
        },
      },
    ],
  };

  return (async () =>
    new Response(JSON.stringify(liveCollection), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
}

interface ToastSnapshot {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: string;
}

async function withDomEnv(
  initialUrl: string,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    getToasts: () => ToastSnapshot[];
    dismissToasts: () => void;
    getSignInNavigation: () => { pathname: string; state: unknown } | null;
    renderInRouter: (
      element: React.ReactElement,
      routePath?: string,
      authOverrides?: Partial<AuthContextValue>
    ) => Promise<void>;
  }) => Promise<void>,
  options?: { user?: AuthContextValue['user']; fetchImpl?: typeof fetch }
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialUrl}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLInputElement = globalThis.HTMLInputElement;
  const prevHTMLFormElement = globalThis.HTMLFormElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEventTarget = globalThis.EventTarget;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevNodeFilter = globalThis.NodeFilter;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).HTMLFormElement = dom.window.HTMLFormElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  globalThis.fetch = options?.fetchImpl ?? createFetchStub();
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  let latestToasts: ToastSnapshot[] = [];
  let dismissAll: () => void = () => {};
  let signInNavigation: { pathname: string; state: unknown } | null = null;

  function SignInProbe() {
    const loc = useLocation();
    signInNavigation = { pathname: loc.pathname, state: loc.state };
    return React.createElement('div', { 'data-testid': 'sign-in-probe' }, 'Sign In Page');
  }

  function ToastObserver() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts.map((t) => ({
      title: t.title,
      description: t.description,
      variant: t.variant ?? undefined,
    }));
    dismissAll = () => dismiss();
    return null;
  }

  async function renderInRouter(
    element: React.ReactElement,
    routePath = '/app/heritage',
    authOverrides: Partial<AuthContextValue> = {}
  ) {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue({ user: options?.user ?? null, ...authOverrides }) },
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialUrl] },
            React.createElement(ToastObserver),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: routePath,
                element,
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
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }

  try {
    await fn({
      dom,
      container,
      getToasts: () => latestToasts,
      dismissToasts: () => {
        dismissAll();
      },
      getSignInNavigation: () => signInNavigation,
      renderInRouter,
    });
  } finally {
    await act(async () => {
      dismissAll();
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    (globalThis as Record<string, unknown>).HTMLFormElement = prevHTMLFormElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('HeritagePage screening deduplication, failure toast gating, and PDF export', () => {
  it('runs one automatic screening on initial default load and one screening on manual submit with success toast', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    let screeningCalls = 0;

    HeritageService.checkHeritageStatusLive = async () => {
      screeningCalls += 1;
      return buildMockAssessment();
    };

    try {
      await withDomEnv('/app/heritage', async ({ dom, container, getToasts, dismissToasts, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));
        await waitForCondition(() => screeningCalls >= 1);

        assert.equal(
          screeningCalls,
          1,
          'initial default load should trigger exactly one automatic heritage screening'
        );

        await act(async () => {
          dismissToasts();
        });

        const form = container.querySelector('form');
        assert.ok(form, 'HeritagePage should render the Erf screening form');

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await waitForCondition(() =>
          getToasts().some((t) => String(t.title ?? '') === 'Heritage Screening Complete')
        );
        // Allow any stray duplicate screening call to settle before asserting count
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 60));
        });

        assert.equal(
          screeningCalls,
          2,
          'manual form submit should invoke live heritage screening exactly once (total 1 auto + 1 manual)'
        );

        const titles = getToasts().map((t) => String(t.title ?? ''));
        assert.ok(
          titles.includes('Heritage Screening Complete'),
          `expected Heritage Screening Complete toast on success, got: ${JSON.stringify(titles)}`
        );
        assert.equal(
          titles.includes('Heritage Screening Failed'),
          false,
          'must not emit failure toast when screening succeeds'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('automatically runs one heritage screening when navigated with ?erf= deep-link', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    let screeningCalls = 0;

    HeritageService.checkHeritageStatusLive = async () => {
      screeningCalls += 1;
      return buildMockAssessment();
    };

    try {
      await withDomEnv('/app/heritage?erf=1423', async ({ renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));
        await waitForCondition(() => screeningCalls >= 1);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 60));
        });

        assert.equal(
          screeningCalls,
          1,
          '?erf= deep-link should trigger exactly one automatic heritage screening'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('emits only Heritage Screening Failed (destructive) and never Heritage Screening Complete when screening rejects', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    let screeningCalls = 0;
    let shouldFail = false;

    HeritageService.checkHeritageStatusLive = async () => {
      screeningCalls += 1;
      if (shouldFail) {
        throw new Error('HPOZ service unavailable');
      }
      return buildMockAssessment();
    };

    try {
      await withDomEnv('/app/heritage', async ({ dom, container, getToasts, dismissToasts, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));
        await waitForCondition(() => screeningCalls >= 1);
        assert.equal(screeningCalls, 1);

        await act(async () => {
          dismissToasts();
        });

        shouldFail = true;
        const form = container.querySelector('form');
        assert.ok(form, 'HeritagePage should render the Erf screening form');

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await waitForCondition(() =>
          getToasts().some((t) => String(t.title ?? '') === 'Heritage Screening Failed')
        );
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 60));
        });

        assert.equal(
          screeningCalls,
          2,
          'manual submit should call screening exactly once even when it rejects'
        );

        const toasts = getToasts();
        const failedToast = toasts.find((t) => String(t.title ?? '') === 'Heritage Screening Failed');
        const completeToast = toasts.find((t) => String(t.title ?? '') === 'Heritage Screening Complete');

        assert.ok(failedToast, `expected Heritage Screening Failed toast, got: ${JSON.stringify(toasts)}`);
        assert.equal(failedToast.variant, 'destructive');
        assert.equal(
          completeToast,
          undefined,
          'must NEVER emit Heritage Screening Complete when screening rejects'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('exports HeritagePage PDF directly for signed-in users via downloadBlob with application/pdf Blob and 1000ms deferred URL.revokeObjectURL', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    const createdBlobs: Blob[] = [];
    const revokedUrls: string[] = [];
    const scheduledRevocations: Array<{ fn: () => void; delay: number | undefined }> = [];

    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      createdBlobs.push(obj as Blob);
      return 'blob:heritage-pdf-test-1';
    }) as typeof URL.createObjectURL;

    URL.revokeObjectURL = ((url: string) => {
      revokedUrls.push(url);
    }) as typeof URL.revokeObjectURL;

    try {
      await withDomEnv(
        '/app/heritage',
        async ({ container, renderInRouter }) => {
          await renderInRouter(React.createElement(HeritagePage));

          await waitForCondition(() => {
            const btn = Array.from(container.querySelectorAll('button')).find((b) =>
              b.textContent?.includes('Export PDF')
            );
            return Boolean(btn && !btn.disabled);
          });

          const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Export PDF')
          );
          assert.ok(exportBtn, 'Export PDF button must be present');
          assert.equal(exportBtn.disabled, false, 'Export PDF button must be enabled after screening');

          // Spy on setTimeout only around the click to capture downloadBlob's 1000ms revocation timer
          const origSetTimeout = globalThis.setTimeout;
          globalThis.setTimeout = ((cb: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
            if (delay === 1000) {
              scheduledRevocations.push({ fn: () => cb(...args), delay });
              return 9999 as unknown as ReturnType<typeof setTimeout>;
            }
            return origSetTimeout(cb, delay, ...args);
          }) as typeof setTimeout;

          try {
            await act(async () => {
              exportBtn.click();
            });
            await waitForCondition(() => createdBlobs.length >= 1, 3000, 25);
          } finally {
            globalThis.setTimeout = origSetTimeout;
          }

          assert.equal(createdBlobs.length, 1, 'should create one PDF Blob via downloadBlob');
          assert.equal(createdBlobs[0].type, 'application/pdf', 'exported Blob must have type application/pdf');
          assert.equal(revokedUrls.length, 0, 'URL.revokeObjectURL must NOT be called synchronously');
          assert.equal(
            scheduledRevocations.length,
            1,
            'URL.revokeObjectURL must be scheduled with 1000ms delay via downloadBlob'
          );
          assert.equal(scheduledRevocations[0].delay, 1000);

          scheduledRevocations[0].fn();
          assert.deepEqual(revokedUrls, ['blob:heritage-pdf-test-1']);
        },
        {
          user: {
            uid: 'signed-in-planner-1',
            email: 'planner@capewise.test',
          } as AuthContextValue['user'],
        }
      );
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('gates guest PDF export behind sign-in or R450 sealed dossier prompt without downloading a PDF', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    const origCreateObjectURL = URL.createObjectURL;

    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    const createdBlobs: Blob[] = [];
    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      createdBlobs.push(obj as Blob);
      return 'blob:unexpected-guest-pdf';
    }) as typeof URL.createObjectURL;

    try {
      await withDomEnv('/app/heritage?erf=1423', async ({ container, getSignInNavigation, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() => {
          const btn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Export PDF')
          );
          return Boolean(btn && !btn.disabled);
        });

        const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Export PDF')
        );
        assert.ok(exportBtn, 'Export PDF button must be present');

        await act(async () => {
          exportBtn.click();
        });

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('Sign in to export the branded PDF summary'))
        );

        assert.equal(createdBlobs.length, 0, 'Guest clicking Export PDF must NOT download a branded PDF');
        assert.ok(
          container.textContent?.includes('Order Sealed Dossier (R450)'),
          'Guest export gate must offer an Order Sealed Dossier (R450) action'
        );

        const signInExportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Sign in to Export PDF')
        );
        assert.ok(signInExportBtn, 'Expected Sign in to Export PDF button in guest prompt');

        await act(async () => {
          signInExportBtn.click();
        });

        const nav = getSignInNavigation();
        assert.ok(nav, 'Expected navigation to /sign-in from guest PDF export prompt');
        assert.equal(nav.pathname, '/sign-in');
        assert.deepEqual((nav.state as { from?: unknown })?.from, {
          pathname: '/app/heritage',
          search: '?erf=1423',
          hash: '',
        });
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
      URL.createObjectURL = origCreateObjectURL;
    }
  });

  it('gates guest project persistence behind a sign-in CTA redirecting to /sign-in with ?erf= return path', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    try {
      await withDomEnv('/app/heritage?erf=1423', async ({ container, getSignInNavigation, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('Order Sealed Dossier (R450)'))
        );

        assert.equal(
          container.querySelector('select'),
          null,
          'Guest view should not render authenticated project selector'
        );
        assert.equal(
          container.querySelector('[role="alert"]'),
          null,
          'Guest view must not display raw persistence or 401 errors'
        );

        const signInSaveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Sign in to Save to Project')
        );
        assert.ok(signInSaveBtn, 'Expected Sign in to Save to Project button for guest users');

        await act(async () => {
          signInSaveBtn.click();
        });

        const nav = getSignInNavigation();
        assert.ok(nav, 'Expected navigation to /sign-in');
        assert.equal(nav.pathname, '/sign-in');
        assert.deepEqual((nav.state as { from?: unknown })?.from, {
          pathname: '/app/heritage',
          search: '?erf=1423',
          hash: '',
        });
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('suppresses getStatutoryDossier 401 errors for guests on ?projectId=&dossierId= and renders sign-in prompt', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    try {
      await withDomEnv(
        '/app/heritage?projectId=proj-1&dossierId=dos-9',
        async ({ container, getSignInNavigation, renderInRouter }) => {
          await renderInRouter(React.createElement(HeritagePage));

          await waitForCondition(() =>
            Boolean(container.textContent?.includes('Sign in to open saved project dossier'))
          );

          assert.equal(
            container.querySelector('[role="alert"]'),
            null,
            'Guest visiting saved dossier link must not see a raw error alert'
          );

          const openSignInBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Sign in to Open Dossier')
          );
          assert.ok(openSignInBtn, 'Expected Sign in to Open Dossier CTA');

          await act(async () => {
            openSignInBtn.click();
          });

          const nav = getSignInNavigation();
          assert.ok(nav, 'Expected navigation to /sign-in');
          assert.equal(nav.pathname, '/sign-in');
          assert.deepEqual((nav.state as { from?: unknown })?.from, {
            pathname: '/app/heritage',
            search: '?projectId=proj-1&dossierId=dos-9',
            hash: '',
          });
        }
      );
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('renders renovation deal-killer CTA with statutory + POPIA notices and opens R450 Tier 2 modal prefilled with Erf and suburb', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    try {
      await withDomEnv('/app/heritage?erf=1423', async ({ dom, container, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('Order Sealed Dossier (R450)'))
        );

        assert.ok(
          container.textContent?.includes(HERITAGE_STATUTORY_DISCLAIMER),
          'HERITAGE_STATUTORY_DISCLAIMER must remain visible'
        );
        assert.ok(
          container.textContent?.includes(getPopiaWarrantyNotice()),
          'getPopiaWarrantyNotice() must remain visible'
        );
        assert.equal(
          container.textContent?.includes('Live ODP_SPLIT_3 unavailable'),
          false,
          'Live proxied screening must not show static fallback warning above the R450 CTA'
        );
        assert.ok(
          container.textContent?.includes('cct-odp-split3-live'),
          'Provenance badge should display live cct-odp-split3-live dataSource'
        );

        const ctaBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Order Sealed Dossier (R450)')
        );
        assert.ok(ctaBtn, 'Expected R450 Tier 2 PermitWise CTA button');

        await act(async () => {
          ctaBtn.click();
        });

        // Allow lazy CommercialSnapshotCheckoutModal to resolve and render into Radix portal
        await waitForCondition(
          () => Boolean(dom.window.document.body.textContent?.includes('Commercial Checkout')),
          3000,
          25
        );

        const bodyText = dom.window.document.body.textContent ?? '';
        assert.ok(
          bodyText.includes('Commercial Checkout'),
          'CommercialSnapshotCheckoutModal should open when clicking the R450 CTA'
        );
        assert.ok(
          bodyText.includes('1423') && bodyText.includes('BO-KAAP'),
          'Checkout modal should be prefilled with screened Erf and suburb'
        );
        assert.ok(
          bodyText.includes('Pay R450') || bodyText.includes('R450'),
          'Checkout modal should be pre-selected to TIER_2_FEASIBILITY (R450)'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('renders verification-focused R450 PermitWise CTA for outside-HPOZ parcels with verified <60yr structures while keeping statutory + POPIA notices visible', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    HeritageService.checkHeritageStatusLive = async () =>
      buildMockAssessment({
        verdict: 'OUTSIDE_MAPPED_EXTENT',
        status: 'clear',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        section34: {
          yearBuilt: 2015,
          ageYears: 11,
          isStructureAge60Plus: false,
          section34Triggered: false,
          source: 'user-entered',
          advisoryNotice: 'Structure built 2015 (11 years) is below the 60-year NHRA Section 34 threshold.',
        },
      });

    try {
      await withDomEnv('/app/heritage?erf=1423', async ({ dom, container, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('Outside Mapped HPOZ Extent (Not Heritage-Clear)'))
        );

        assert.ok(
          container.textContent?.includes('Pre-Renovation Statutory Due Diligence'),
          'Outside-HPOZ screening should render verification-focused due-diligence badge'
        );
        assert.ok(
          container.textContent?.includes('Verify Full Permit & Zoning Constraints'),
          'Outside-HPOZ screening should render verification-focused R450 CTA heading'
        );
        assert.ok(
          container.textContent?.includes('Order Sealed Dossier (R450)'),
          'R450 PermitWise CTA must remain visible for every completed screening including OUTSIDE_MAPPED_EXTENT'
        );
        assert.equal(
          container.textContent?.includes('Flagged Heritage Risk on Erf'),
          false,
          'Outside-HPOZ screening with verified <60yr structure should not show risk-flagged heading'
        );
        assert.equal(
          container.textContent?.includes('Live ODP_SPLIT_3 unavailable'),
          false,
          'Live outside-HPOZ screening must not display a static fallback warning'
        );
        assert.ok(
          container.textContent?.includes(HERITAGE_STATUTORY_DISCLAIMER),
          'HERITAGE_STATUTORY_DISCLAIMER must remain visible'
        );
        assert.ok(
          container.textContent?.includes(getPopiaWarrantyNotice()),
          'getPopiaWarrantyNotice() must remain visible'
        );

        const ctaBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Order Sealed Dossier (R450)')
        );
        assert.ok(ctaBtn, 'Expected R450 due-diligence CTA button');
        await act(async () => {
          ctaBtn.click();
        });
        await waitForCondition(
          () => Boolean(dom.window.document.body.textContent?.includes('Commercial Checkout')),
          3000,
          25
        );
        assert.ok(
          dom.window.document.body.textContent?.includes('Commercial Checkout'),
          'Clicking outside-HPOZ due-diligence R450 CTA should open CommercialSnapshotCheckoutModal'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('uses public Express GET /api/planning/heritage/:parcelId for guests with live provenance and zero fallback warning', async () => {
    const requestedUrls: string[] = [];
    const baseStub = createFetchStub();
    const liveAssessment = buildMockAssessment({
      dataSource: 'cct-odp-split3-live',
    });

    const apiFetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/planning/heritage/')) {
        return new Response(
          JSON.stringify({
            success: true,
            timestamp: '2026-12-30T00:00:00.000Z',
            parcelId: 'cct-987654',
            data: liveAssessment,
            assessment: liveAssessment,
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      return baseStub(input, init);
    }) as typeof fetch;

    await withDomEnv(
      '/app/heritage?erf=1423',
      async ({ container, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('HPOZ Source: cct-odp-split3-live'))
        );

        assert.ok(
          requestedUrls.some((u) => u.includes('/api/planning/heritage/')),
          `Expected guest to call Express heritage API, got: ${JSON.stringify(requestedUrls)}`
        );
        assert.equal(
          requestedUrls.some((u) => u.includes('esapqa.capetown.gov.za')),
          false,
          `Guest browser must NOT call esapqa.capetown.gov.za directly, got: ${JSON.stringify(requestedUrls)}`
        );
        assert.equal(
          container.textContent?.includes('Live ODP_SPLIT_3 unavailable'),
          false,
          'Live server screening must display zero static fallback warning'
        );
        assert.ok(
          container.textContent?.includes('Order Sealed Dossier (R450)'),
          'Live guest screening must render R450 PermitWise CTA'
        );
      },
      { fetchImpl: apiFetchStub }
    );
  });
});

describe('Statutory PDF export static guardrails', () => {
  it('removes local triggerPdfDownload and direct URL.revokeObjectURL from HeritagePage and RezoningWizard', () => {
    const heritageSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/HeritagePage.tsx'),
      'utf8'
    );
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8'
    );
    const blobUtilSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/utils/blobDownload.ts'),
      'utf8'
    );

    for (const [name, src] of [
      ['HeritagePage.tsx', heritageSrc],
      ['RezoningWizard.tsx', wizardSrc],
    ] as const) {
      assert.equal(
        src.includes('triggerPdfDownload'),
        false,
        `${name} must not define or call triggerPdfDownload`
      );
      assert.equal(
        src.includes('URL.revokeObjectURL'),
        false,
        `${name} must not call URL.revokeObjectURL directly`
      );
      assert.ok(
        src.includes("from '@/utils/blobDownload'"),
        `${name} must import shared download helper from @/utils/blobDownload`
      );
      assert.ok(
        src.includes('downloadPdfBytes(') || src.includes('downloadBlob('),
        `${name} must delegate PDF downloads to downloadPdfBytes or downloadBlob`
      );
    }

    assert.equal(
      blobUtilSrc.includes('pdf-lib'),
      false,
      'blobDownload.ts must remain free of PDF library imports'
    );
    assert.equal(
      blobUtilSrc.includes('@/services/'),
      false,
      'blobDownload.ts must remain free of internal service imports'
    );
  });
});
