/**
 * ============================================================
 * FILE: src/components/planning/__tests__/ParcelPlanningTab.consolidation.unit.test.tsx
 * PURPOSE:
 *   Unit and JSDOM integration tests verifying:
 *   - IndustrialScorecardSection zoning gating via getZoningDetails (auto-fetch
 *     for Industrial/Mixed Use/Commercial; zero requests + on-demand trigger for SR1)
 *   - ParcelPlanningTab drawer compaction (DevelopmentRightsCard and
 *     StatutoryBlockerSection visible above segmented sub-tabs; secondary cards
 *     inside collapsed Additional Planning Signals disclosure)
 *   - Open Full District Planning Studio passing state.selectedErf and
 *     PlanningPage supporting locationState?.selectedErf ?? locationState?.focusErf
 *
 * RESPONSIBILITIES:
 *   - Verify shouldAutoFetchIndustrialScorecard across residential, industrial, mixed-use, and business codes
 *   - Verify SR1 parcel triggers zero industrial-scorecard fetches until manual opt-in
 *   - Verify GI1, GI2, RI parcels automatically fetch industrial scorecard
 *   - Verify Additional Planning Signals disclosure is collapsed by default
 *   - Verify District Planning Studio navigation passes selectedErf
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for drawer compaction and industrial gating.
 *
 * KEY ELEMENTS:
 *   - shouldAutoFetchIndustrialScorecard unit tests
 *   - JSDOM integration tests for IndustrialScorecardSection & ParcelPlanningTab
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-router
 *   - @/components/planning/IndustrialScorecardSection
 *   - @/components/planning/ParcelPlanningTab
 *
 * DATA FLOW:
 *   Input: synthetic SR1 / GI1 / GI2 / RI ErfRecords
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created alongside drawer compaction & industrial scorecard gating.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { AuthContext } from '@/contexts/AuthContext';
import type { ErfRecord } from '@/types/spatial';
import { shouldAutoFetchIndustrialScorecard } from '../IndustrialScorecardSection';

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

const AUTHED_USER = {
  uid: 'user-test-1',
  getIdToken: async () => 'test-bearer-token',
} as unknown as AuthContextValue['user'];

function makeParcel(zoning: string, id = `cct-${zoning.toLowerCase()}-100`): ErfRecord {
  return {
    id,
    erfNumber: '1029',
    suburb: 'Claremont',
    allotmentArea: 'Claremont',
    zoning,
    areaSqm: 850,
    center: { lng: 18.465, lat: -33.985 },
    properties: {
      sg26Code: 'C01600070000102900000',
    },
  };
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const domGlobalKeys = [
    'window',
    'document',
    'localStorage',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'CustomEvent',
    'EventTarget',
    'Node',
    'NodeFilter',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Document',
    'DocumentFragment',
    'MutationObserver',
    'getComputedStyle',
  ] as const;

  const prevGlobals = new Map<string, unknown>();
  for (const key of domGlobalKeys) {
    prevGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    (globalThis as Record<string, unknown>)[key] =
      key === 'window'
        ? dom.window
        : (dom.window as unknown as Record<string, unknown>)[key];
  }
  const prevRAF = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCAF = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  };

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
    await flush();
  };

  try {
    await fn({ container, render, flush });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of domGlobalKeys) {
      (globalThis as Record<string, unknown>)[key] = prevGlobals.get(key);
    }
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('IndustrialScorecardSection zoning gating & ParcelPlanningTab compaction', () => {
  it('classifies auto-fetch eligibility via getZoningDetails', () => {
    // Auto-fetch for Industrial, Mixed Use, and Commercial/Business
    for (const code of ['GI1', 'GI2', 'RI', 'MU1', 'GB1', 'GB3', 'LB1']) {
      assert.equal(
        shouldAutoFetchIndustrialScorecard(code),
        true,
        `expected ${code} to auto-fetch industrial scorecard`,
      );
    }
    // Gated on-demand for Residential, Community, Open Space, and empty/unknown
    for (const code of ['SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'CO1', 'OS1', '', null, undefined]) {
      assert.equal(
        shouldAutoFetchIndustrialScorecard(code),
        false,
        `expected ${String(code)} to gate industrial scorecard`,
      );
    }
  });

  it('issues zero industrial-scorecard requests on SR1 until user opts in, and auto-fetches on GI1/GI2/RI', async () => {
    await withDom(async ({ container, render, flush }) => {
      const { IndustrialScorecardSection } = await import('../IndustrialScorecardSection');
      const fetchedUrls: string[] = [];
      const mockFetch = (async (input: RequestInfo | URL) => {
        fetchedUrls.push(String(input));
        return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      // 1. SR1 parcel -> zero requests, compact on-demand card shown
      await render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(AUTHED_USER) },
          React.createElement(IndustrialScorecardSection, {
            feature: makeParcel('SR1'),
            clientDeps: {
              fetchImpl: mockFetch,
              getToken: async () => 'test-token',
            },
          }),
        ),
      );

      assert.equal(fetchedUrls.length, 0, 'SR1 parcel must trigger zero automatic scorecard fetches');
      const gatedCard = container.querySelector('[data-testid="industrial-scorecard-gated"]');
      assert.ok(gatedCard, 'SR1 parcel must render compact on-demand trigger');

      // Opt-in button triggers fetch on demand
      const optInBtn = gatedCard.querySelector('button') as HTMLButtonElement | null;
      assert.ok(optInBtn, 'on-demand trigger button must exist');
      await act(async () => {
        optInBtn.click();
      });
      await flush();
      assert.equal(fetchedUrls.length, 1, 'clicking Load Scorecard must trigger industrial scorecard fetch');
      assert.ok(fetchedUrls[0].includes('/industrial-scorecard'));

      // 2. Industrial parcels (GI1, GI2, RI) -> auto-fetch immediately
      for (const zone of ['GI1', 'GI2', 'RI']) {
        const beforeCount = fetchedUrls.length;
        await render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(AUTHED_USER) },
            React.createElement(IndustrialScorecardSection, {
              feature: makeParcel(zone),
              clientDeps: {
                fetchImpl: mockFetch,
                getToken: async () => 'test-token',
              },
            }),
          ),
        );
        assert.equal(
          fetchedUrls.length,
          beforeCount + 1,
          `${zone} parcel must automatically fetch industrial scorecard`,
        );
      }
    });
  });

  it('compacts ParcelPlanningTab with collapsed Additional Planning Signals, zero SR1 industrial fetches, and selectedErf handoff to /app/planning', async () => {
    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ error: 'unauthenticated' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ container, render, flush }) => {
        const { ParcelPlanningTab } = await import('../ParcelPlanningTab');
        const sr1Parcel = makeParcel('SR1');
        let planningNav: { pathname: string; state: unknown } | null = null;

        const PlanningProbe = () => {
          const loc = useLocation();
          planningNav = { pathname: loc.pathname, state: loc.state };
          return React.createElement('div', { 'data-testid': 'planning-probe' }, 'Planning');
        };

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(ParcelPlanningTab, {
                    feature: sr1Parcel,
                    blockerDebounceMs: 0,
                  }),
                }),
                React.createElement(Route, {
                  path: '/app/planning',
                  element: React.createElement(PlanningProbe),
                }),
              ),
            ),
          ),
        );

        // Zero industrial-scorecard requests on SR1 parcel
        assert.equal(
          requestedUrls.some((u) => u.includes('/industrial-scorecard')),
          false,
          'SR1 parcel in ParcelPlanningTab must not request /industrial-scorecard',
        );

        // Additional Planning Signals disclosure exists and is collapsed by default
        const detailsEl = container.querySelector(
          '[data-testid="additional-planning-signals"]',
        ) as HTMLDetailsElement | null;
        assert.ok(detailsEl, 'Additional Planning Signals disclosure must render');
        assert.equal(detailsEl.open, false, 'Additional Planning Signals must start collapsed');

        // Activate Dossier sub-tab (Radix TabsTrigger responds to mousedown) and click Open Full District Planning Studio
        const dossierTrigger = Array.from<Element>(container.querySelectorAll('[role="tab"]')).find(
          (el) => el.textContent?.trim() === 'Dossier',
        );
        assert.ok(dossierTrigger, 'Dossier sub-tab trigger must render');
        await act(async () => {
          dossierTrigger.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
          );
        });
        await flush();

        const studioBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Open Full District Planning Studio'),
        ) as HTMLButtonElement | null;
        assert.ok(studioBtn, 'Open Full District Planning Studio button must render');

        await act(async () => {
          studioBtn.click();
        });
        await flush();

        assert.ok(planningNav, 'must navigate to /app/planning');
        assert.equal(planningNav.pathname, '/app/planning');
        const state = planningNav.state as { selectedErf?: ErfRecord };
        assert.equal(state?.selectedErf?.id, sr1Parcel.id, 'must pass selectedErf in navigation state');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('verifies PlanningPage reads both selectedErf and focusErf location state keys', () => {
    const planningPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/app/PlanningPage.tsx'),
      'utf8',
    );
    assert.ok(
      planningPageSrc.includes('locationState?.selectedErf ?? locationState?.focusErf'),
      'PlanningPage.tsx must read locationState?.selectedErf ?? locationState?.focusErf',
    );
  });
});
