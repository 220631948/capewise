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
import {
  buildHpozMetadataEntries,
  deriveStatutoryApprovalChecklist,
  evaluateNhraSection38,
} from '@/services/planning/heritageScreeningRules';
import { auth } from '@/lib/firebase';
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
    renderInRouter: (element: React.ReactElement, routePath?: string) => Promise<void>;
  }) => Promise<void>,
  options?: { authOverrides?: Partial<AuthContextValue> }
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
  globalThis.fetch = createFetchStub();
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

  async function renderInRouter(element: React.ReactElement, routePath = '/app/heritage') {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(options?.authOverrides) },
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

  it('exports HeritagePage PDF via downloadBlob with application/pdf Blob and 1000ms deferred URL.revokeObjectURL', async () => {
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
      await withDomEnv('/app/heritage', async ({ container, renderInRouter }) => {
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
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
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

  it('hides renovation deal-killer CTA for outside-HPOZ parcels with verified <60yr structures while keeping statutory + POPIA notices visible', async () => {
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
      await withDomEnv('/app/heritage?erf=1423', async ({ container, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));

        await waitForCondition(() =>
          Boolean(container.textContent?.includes('Outside Mapped HPOZ Extent (Not Heritage-Clear)'))
        );

        assert.equal(
          container.textContent?.includes('Order Sealed Dossier (R450)'),
          false,
          'Renovation deal-killer CTA should not appear when no HPOZ, buffer, Section 34, or unverified age warning is present'
        );
        assert.ok(
          container.textContent?.includes(HERITAGE_STATUTORY_DISCLAIMER),
          'HERITAGE_STATUTORY_DISCLAIMER must remain visible'
        );
        assert.ok(
          container.textContent?.includes(getPopiaWarrantyNotice()),
          'getPopiaWarrantyNotice() must remain visible'
        );
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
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

describe('HeritagePage HPOZ metadata, NHRA Section 38(1)(a)-(d), legacy hydration, and UDZ link', () => {
  it('renders all five live ODP_SPLIT_3 metadata fields and includes them in buildHpozMetadataEntries', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    const enrichedAssessment = buildMockAssessment({
      managementLevel: 'Level 2 Conservation',
      statementOfSignificance: 'Historic Cape Dutch and Georgian streetscape.',
      specialProvisions: 'Maintain roof pitch and timber fenestration.',
      planNumber: 'HPOZ-BK-014',
      fileNumber: 'HWC/CT/2025/088',
    });

    HeritageService.checkHeritageStatusLive = async () => enrichedAssessment;

    try {
      const entries = buildHpozMetadataEntries(enrichedAssessment);
      assert.equal(entries.length, 5);

      await withDomEnv('/app/heritage', async ({ container, renderInRouter }) => {
        await renderInRouter(React.createElement(HeritagePage));
        await waitForCondition(() =>
          (container.textContent ?? '').includes('Level 2 Conservation')
        );

        const text = container.textContent ?? '';
        assert.ok(text.includes('Level 2 Conservation'), 'should render managementLevel');
        assert.ok(
          text.includes('Historic Cape Dutch and Georgian streetscape.'),
          'should render statementOfSignificance'
        );
        assert.ok(
          text.includes('Maintain roof pitch and timber fenestration.'),
          'should render specialProvisions'
        );
        assert.ok(text.includes('HPOZ-BK-014'), 'should render planNumber');
        assert.ok(text.includes('HWC/CT/2025/088'), 'should render fileNumber');
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });

  it('updates Section 38 verdict, structured checklist, and saved dossier payload when toggling NHRA Section 38(1)(a)-(d) inputs', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    const origAuthDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    const evalAll = evaluateNhraSection38(312.7, {
      linearDevelopmentOver300m: true,
      bridgeOver50m: true,
      consolidationOrSubdivision3PlusErven: true,
      rezoningOver10000m2: true,
      siteExtentOver5000m2: true,
    });
    assert.equal(evalAll.triggered, true);
    assert.equal(evalAll.triggeredClauses.length, 5);
    const checklist = deriveStatutoryApprovalChecklist(buildMockAssessment(), evalAll);
    assert.ok(checklist.some((item) => item.id === 'hwc-section38-nid'));

    let capturedSaveBody: Record<string, unknown> | null = null;

    try {
      Object.defineProperty(auth, 'currentUser', {
        value: { getIdToken: async () => 'test-id-token' },
        configurable: true,
      });

      await withDomEnv('/app/heritage', async ({ container, renderInRouter }) => {
        const baseFetch = globalThis.fetch;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.includes('/statutory-dossiers') && init?.method === 'POST') {
            capturedSaveBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
            return new Response(
              JSON.stringify({
                dossier: {
                  id: 'dossier-s38-1',
                  projectId: 'proj-default-workspace',
                  version: 1,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return baseFetch(input, init);
        }) as typeof fetch;

        await renderInRouter(React.createElement(HeritagePage));
        await waitForCondition(() =>
          (container.textContent ?? '').includes('Bo-Kaap HPOZ')
        );

        const linearCheckbox = container.querySelector(
          'input[aria-label="Linear development > 300 m (NHRA §38(1)(a))"]'
        ) as HTMLInputElement | null;
        const rezoningCheckbox = container.querySelector(
          'input[aria-label="Rezoning > 10,000 m² (NHRA §38(1)(d))"]'
        ) as HTMLInputElement | null;

        assert.ok(linearCheckbox, 'linear development > 300 m checkbox must exist');
        assert.ok(rezoningCheckbox, 'rezoning > 10,000 m² checkbox must exist');

        await act(async () => {
          linearCheckbox.click();
        });
        await act(async () => {
          rezoningCheckbox.click();
        });

        await waitForCondition(() =>
          (container.textContent ?? '').includes('NID Triggered (2 clauses)')
        );

        const text = container.textContent ?? '';
        assert.ok(text.includes('NHRA §38(1)(a)'), 'should display NHRA §38(1)(a) badge');
        assert.ok(text.includes('NHRA §38(1)(d)'), 'should display NHRA §38(1)(d) badge');
        assert.ok(
          text.includes('Completed HWC Section 38(1) Notice of Intent to Develop (NID) Form'),
          'should render structured HWC NID checklist guidance'
        );

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save to Project')
        );
        assert.ok(saveBtn && !saveBtn.disabled, 'Save to Project button must be enabled');
        await act(async () => {
          saveBtn.click();
        });
        await waitForCondition(() => capturedSaveBody !== null);

        const payload = (capturedSaveBody as { payload?: Record<string, unknown> } | null)?.payload;
        assert.ok(payload, 'saved dossier request must include payload');
        assert.equal(payload.section38Trigger, true);
        assert.ok(Array.isArray(payload.approvalChecklist) && payload.approvalChecklist.length > 0);
        const savedScope = payload.section38Scope as Record<string, boolean>;
        assert.equal(savedScope.linearDevelopmentOver300m, true);
        assert.equal(savedScope.rezoningOver10000m2, true);
      },
      {
        authOverrides: {
          user: { uid: 'test-user', email: 'test@capewise.co.za' } as AuthContextValue['user'],
        },
      }
    );
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
      if (origAuthDesc) {
        Object.defineProperty(auth, 'currentUser', origAuthDesc);
      } else {
        Object.defineProperty(auth, 'currentUser', { value: null, configurable: true });
      }
    }
  });

  it('hydrates legacy saved heritage dossiers without new Section 38, checklist, or UDZ fields cleanly', async () => {
    const origAuthDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    try {
      Object.defineProperty(auth, 'currentUser', {
        value: { getIdToken: async () => 'test-id-token' },
        configurable: true,
      });

      await withDomEnv(
        '/app/heritage?projectId=proj-legacy&dossierId=dos-legacy-1',
        async ({ container, renderInRouter }) => {
          const baseFetch = globalThis.fetch;
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            if (url.includes('/api/projects/proj-legacy/statutory-dossiers/dos-legacy-1')) {
              return new Response(
                JSON.stringify({
                  dossier: {
                    id: 'dos-legacy-1',
                    projectId: 'proj-legacy',
                    version: 2,
                    payload: {
                      parcelId: 'legacy-1423',
                      erfNumber: '1423',
                      suburb: 'BO-KAAP',
                      extentM2: 450,
                      coordinates: [18.4125, -33.9215],
                      parcelProvenance: 'live-cadastre',
                      assessment: buildMockAssessment(),
                      section38Trigger: false,
                      requiredApprovals: ['Legacy approval string'],
                    },
                  },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
              );
            }
            return baseFetch(input, init);
          }) as typeof fetch;

          await renderInRouter(React.createElement(HeritagePage));
          await waitForCondition(() =>
            (container.textContent ?? '').includes('Saved Dossier v2')
          );

          const text = container.textContent ?? '';
          assert.ok(text.includes('Bo-Kaap HPOZ'), 'legacy dossier HPOZ verdict should render');
          assert.ok(
            text.includes('SARS Section 13quat Refurbishment Callout'),
            'UDZ card should safely compute eligibility for legacy dossier coordinates'
          );
          assert.equal(
            text.includes('Action Required'),
            false,
            'legacy dossier hydration must not emit runtime errors'
          );
        },
        {
          authOverrides: {
            user: { uid: 'test-user', email: 'test@capewise.co.za' } as AuthContextValue['user'],
          },
        }
      );
    } finally {
      if (origAuthDesc) {
        Object.defineProperty(auth, 'currentUser', origAuthDesc);
      } else {
        Object.defineProperty(auth, 'currentUser', { value: null, configurable: true });
      }
    }
  });

  it('renders UDZ eligibility status, Section 13quat callout, and navigates to tax_udz studio and cct-udz-boundary map layer', async () => {
    const origCheckLive = HeritageService.checkHeritageStatusLive;
    HeritageService.checkHeritageStatusLive = async () => buildMockAssessment();

    try {
      await withDomEnv('/app/heritage', async ({ container, dom }) => {
        let lastLocation: { pathname: string; search: string; state: unknown } = {
          pathname: '',
          search: '',
          state: null,
        };

        function LocationProbe() {
          const loc = useLocation();
          lastLocation = { pathname: loc.pathname, search: loc.search, state: loc.state };
          return null;
        }

        const root = createRoot(container);
        try {
          await act(async () => {
            root.render(
              React.createElement(
                AuthContext.Provider,
                { value: makeAuthValue() },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/heritage'] },
                  React.createElement(LocationProbe),
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/heritage',
                      element: React.createElement(HeritagePage),
                    }),
                    React.createElement(Route, {
                      path: '/app/planning',
                      element: React.createElement('div', null, 'Planning Route'),
                    }),
                    React.createElement(Route, {
                      path: '/app/map',
                      element: React.createElement('div', null, 'Map Route'),
                    })
                  )
                )
              )
            );
          });

          await waitForCondition(() =>
            (container.textContent ?? '').includes('SARS Section 13quat Refurbishment Callout')
          );

          const text = container.textContent ?? '';
          assert.ok(
            text.includes('5-year, 20%/year'),
            'should display 5-year 20%/year SARS Section 13quat refurbishment callout'
          );
          assert.ok(
            text.includes('UDZ Eligible') || text.includes('Outside Mapped UDZ'),
            'should display UdzTaxService spatial eligibility badge'
          );

          const simulatorBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Open UDZ Tax Simulator')
          );
          assert.ok(simulatorBtn, 'Open UDZ Tax Simulator button must exist');
          await act(async () => {
            simulatorBtn.click();
          });
          assert.equal(lastLocation.pathname, '/app/planning');
          assert.equal(lastLocation.search, '?tab=tax_udz');
        } finally {
          await act(async () => {
            root.unmount();
          });
        }

        // Verify map navigation with cct-udz-boundary layer state
        const root2 = createRoot(container);
        try {
          await act(async () => {
            root2.render(
              React.createElement(
                AuthContext.Provider,
                { value: makeAuthValue() },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/heritage'] },
                  React.createElement(LocationProbe),
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/heritage',
                      element: React.createElement(HeritagePage),
                    }),
                    React.createElement(Route, {
                      path: '/app/map',
                      element: React.createElement('div', null, 'Map Route'),
                    })
                  )
                )
              )
            );
          });

          await waitForCondition(() =>
            (container.textContent ?? '').includes('View UDZ Layer on Map')
          );

          const mapBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('View UDZ Layer on Map')
          );
          assert.ok(mapBtn, 'View UDZ Layer on Map button must exist');
          await act(async () => {
            mapBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
          });
          assert.equal(lastLocation.pathname, '/app/map');
          assert.deepEqual(lastLocation.state, { activateLayers: ['cct-udz-boundary'] });
        } finally {
          await act(async () => {
            root2.unmount();
          });
        }
      });
    } finally {
      HeritageService.checkHeritageStatusLive = origCheckLive;
    }
  });
});
